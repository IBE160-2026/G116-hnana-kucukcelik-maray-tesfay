"use server";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { z } from "zod";
import { requireNoticeAck } from "@/features/account";
import { getDocument } from "@/features/documents";
import {
  QA_ANSWER_MAX,
  QA_HISTORY_MAX_TURNS,
  QA_QUESTION_MAX,
  askDocument as askDocumentAi,
  groundItems,
  groundingLanguageOf,
} from "@/lib/ai";
import { createClient } from "@/lib/supabase/server";
import type { AskResult } from "./answer";
import { qaCallLog } from "./call-log";
import {
  MESSAGE_DOCUMENT_NOT_FOUND,
  MESSAGE_GENERIC,
  MESSAGE_QA_BUSY,
  MESSAGE_QA_CAPPED,
  MESSAGE_QA_TIMEOUT,
  MESSAGE_SESSION_GONE,
} from "./messages";
import { listDocumentPages } from "./queries";

// "Spør" in Document Q&A (Story 6.1 + 6.2, FR30-FR32, AD-5, AD-7, AD-12;
// spec 6, 5.4). The client sends the Document id, the question and the
// session history; nothing is stored except the ai_calls row, written
// through reserve_qa_call / finish_qa_call with the user's own session (no
// admin client, Decision 3). In this order:
// 1. zod: uuid, question 1..QA_QUESTION_MAX after trim, at most
//    QA_HISTORY_MAX_TURNS earlier pairs within the length limits; no U+0000
//    or lone surrogates — else nothing runs;
// 2. the user (session gone → its message), then the Processing Notice;
// 3. the Document with RLS, status ready (else "Fant ikke dokumentet.");
// 4. its document_pages in page order;
// 5. the Claude call (lib/ai askDocument; the daily cap is enforced inside
//    reserve_qa_call — "capped" means no call was made);
// 6. a found Answer is grounded with groundItems() in the Document's detected
//    language (Decision 2); a not-found Answer has no pages and no verdict.
// Logs carry ids, the outcome and the history length only, never the
// question, history or Answer text (Decision 13).

const textSchema = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes("\u0000") && value.isWellFormed(), "invalid characters");

const inputSchema = z.object({
  documentId: z.guid(),
  question: textSchema(QA_QUESTION_MAX),
  history: z
    .array(z.object({ question: textSchema(QA_QUESTION_MAX), answer: textSchema(QA_ANSWER_MAX) }))
    .max(QA_HISTORY_MAX_TURNS),
});

function logQa(event: string, fields: Record<string, unknown>) {
  console.info(JSON.stringify({ event, ...fields }));
}

export async function askDocument(
  documentId: string,
  question: string,
  history: readonly { question: string; answer: string }[],
): Promise<AskResult> {
  const input = inputSchema.safeParse({ documentId, question, history });
  if (!input.success) return { ok: false, error: MESSAGE_GENERIC };
  const ids = { documentId, historyTurns: input.data.history.length };
  try {
    const client = await createClient();
    const { data, error } = await client.auth.getUser();
    if (error && isAuthRetryableFetchError(error)) return { ok: false, error: MESSAGE_GENERIC };
    if (error || !data.user) return { ok: false, error: MESSAGE_SESSION_GONE };
    const userId = data.user.id;

    const notice = await requireNoticeAck(client);
    if (!notice.ok) return { ok: false, error: notice.error };

    const document = await getDocument(client, input.data.documentId);
    if (!document || document.status !== "ready") {
      logQa("qa_document_not_found", { userId, ...ids });
      return { ok: false, error: MESSAGE_DOCUMENT_NOT_FOUND };
    }
    const pages = await listDocumentPages(client, document.id);
    if (pages.length === 0) {
      logQa("qa_no_pages", { userId, ...ids });
      return { ok: false, error: MESSAGE_GENERIC };
    }
    const language = groundingLanguageOf(document.detected_language);
    const pageCount = Math.max(document.page_count ?? 0, pages.at(-1)?.page_number ?? 0);

    const result = await askDocumentAi(
      { userId, documentId: document.id, callLog: qaCallLog(client) },
      {
        pages,
        pageCount,
        language,
        question: input.data.question,
        history: input.data.history,
      },
    );
    if (!result.ok) {
      logQa("qa_failed", { userId, ...ids, reason: result.reason });
      if (result.reason === "capped") return { ok: false, error: MESSAGE_QA_CAPPED, capped: true };
      if (result.reason === "timeout") return { ok: false, error: MESSAGE_QA_TIMEOUT };
      if (result.reason === "busy") return { ok: false, error: MESSAGE_QA_BUSY };
      return { ok: false, error: MESSAGE_GENERIC };
    }

    const answer = result.rows;
    if (!answer.found) {
      logQa("qa_answered", { userId, ...ids, found: false });
      return { ok: true, answer: { found: false, text: answer.answer, sourcePages: [], status: null, reason: null } };
    }
    const cited = new Set(answer.sourcePages);
    const [verdict] = groundItems(
      [{ id: "answer", text: answer.answer, sourcePages: answer.sourcePages }],
      pages.filter((page) => cited.has(page.page_number)),
      language,
    );
    logQa("qa_answered", { userId, ...ids, found: true, status: verdict.status });
    return {
      ok: true,
      answer: {
        found: true,
        text: answer.answer,
        sourcePages: answer.sourcePages,
        status: verdict.status,
        reason: verdict.reason,
      },
    };
  } catch {
    logQa("qa_error", ids);
    return { ok: false, error: MESSAGE_GENERIC };
  }
}
