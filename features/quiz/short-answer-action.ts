"use server";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { z } from "zod";
import { FEEDBACK_TIMEOUT_MS, evaluateShortAnswer } from "@/lib/ai";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { osloDayStart } from "@/lib/time";
import { ANSWER_MAX_LENGTH, admittedAtRank, feedbackCapReached } from "./cap";
import {
  MESSAGE_EVALUATION_FAILED,
  MESSAGE_FEEDBACK_CAPPED,
  MESSAGE_GENERIC,
  MESSAGE_QUESTION_NOT_FOUND,
  MESSAGE_SESSION_GONE,
  answerErrorMessage,
} from "./messages";
import {
  logQuiz,
  shortAnswerFreshSchema,
  toShortAnswerData,
  withPreviousWeakPointCount,
  type ShortAnswerActionResult,
} from "./short-answer-result";

// "Svar" for a short answer (Story 3.3, Decisions 1, 3, 7, 9, 13, 14, AD-3,
// AD-7, AD-9). The client sends only the answer text, never a verdict. In
// this order:
// 1. ids and the text (zod: trimmed, 1–4000 characters, no U+0000 or lone
//    surrogates) — else nothing runs;
// 2. the user (supabase.auth.getUser(), AD-4); user.id is p_user_id below;
// 3. short_answer_context through the admin client: ownership (P0002), a
//    stored answer or skip is replayed (returned as is: no cap check, no
//    Claude call), a finished attempt is 55000; otherwise the model answer,
//    which stays in this action and never reaches the client;
// 4. the day's feedback cap: ai_calls rows with kind 'feedback' since the
//    start of the Europe/Oslo day, counted with the user's own session — a
//    cheap pre-check (200 used → capped, nothing reserved);
// 5. the Question's text and source pages, their document_pages text and
//    the Output Language of the job that wrote the Question, all read with
//    the user's own session (no answer column);
// 6. evaluateShortAnswer (lib/ai): effort low, 15 s, no retry, an
//    AbortSignal.timeout(15 s); lib/ai reserves the ai_calls row (kind
//    'feedback', job_id null) through the admin client as ctx.db BEFORE the
//    Claude call, then calls `admit` below, which ranks that reservation
//    among today's feedback rows by (created_at, id) with the user's own
//    session (Decision 13: the cap count runs on the user session; RLS
//    shows exactly the user's rows); rank > 200 → lib/ai deletes the
//    reservation and makes no call (capped). Parallel submissions all see
//    each other's reservations, so the cap holds strictly (review E1/B2).
//    The row is updated with the final outcome for success and failure; a
//    failure stores nothing in question_answers (AD-9);
// 7. submit_short_answer through the admin client: under the attempt's row
//    lock it replays a stored answer or skip (a concurrent submit wins), or
//    stores this one and finishes the attempt after its last Question.
// The admin client is used here only for the two RPCs and as ctx.db for
// ai_calls (AD-3 extension, enforced by tests/security). Failures become
// one safe Norwegian message (messages.ts: retry, capped, reload or login).
// Never throws to the client. Logs ids, codes and reasons only, never the
// answer text, the model answer or the feedback.
// Story 5.3 (spec decisions 13, 14): a finished result (fresh or a replay)
// also carries previousWeakPointCount, read afterwards with the user's own
// session (withPreviousWeakPointCount); the RPCs are unchanged.

const idSchema = z.guid();
// U+0000 and lone surrogates can never be stored in a text column (22P05),
// so they are refused before any RPC or Claude call (review B4/E4).
const answerSchema = z
  .string()
  .trim()
  .min(1)
  .max(ANSWER_MAX_LENGTH)
  .refine((value) => !value.includes("\u0000") && value.isWellFormed(), "invalid characters");

const LANGUAGES = ["nb", "en"] as const;

export async function submitShortAnswer(
  attemptId: string,
  questionId: string,
  answerText: string,
): Promise<ShortAnswerActionResult> {
  const text = answerSchema.safeParse(answerText);
  if (
    !idSchema.safeParse(attemptId).success ||
    !idSchema.safeParse(questionId).success ||
    !text.success
  ) {
    return { ok: false, error: MESSAGE_GENERIC };
  }
  const ids = { attemptId, questionId };
  try {
    const client = await createClient();
    const { data, error } = await client.auth.getUser();
    if (error && isAuthRetryableFetchError(error)) {
      return { ok: false, error: MESSAGE_GENERIC };
    }
    if (error || !data.user) return { ok: false, error: MESSAGE_SESSION_GONE };
    const userId = data.user.id;
    const admin = createAdminClient();

    // 3. Context: ownership, replay, finished, else the model answer.
    const context = await admin.rpc("short_answer_context", {
      p_user_id: userId,
      p_attempt_id: attemptId,
      p_question_id: questionId,
    });
    if (context.error) {
      const code = context.error.code ?? undefined;
      logQuiz("quiz_short_answer_failed", { userId, ...ids, code });
      return { ok: false, error: answerErrorMessage(code) };
    }
    const fresh = shortAnswerFreshSchema.safeParse(context.data);
    if (!fresh.success) {
      const replay = toShortAnswerData(questionId, context.data);
      if (!replay) {
        logQuiz("quiz_short_answer_invalid_result", { userId, ...ids });
        return { ok: false, error: MESSAGE_GENERIC };
      }
      return { ok: true, data: await withPreviousWeakPointCount(client, replay, { userId, attemptId }) };
    }

    // 4. The day's feedback cap, with the user's own session (fast path).
    const dayStart = osloDayStart(new Date()).toISOString();
    const used = await client
      .from("ai_calls")
      .select("id", { count: "exact", head: true })
      .eq("kind", "feedback")
      .gte("created_at", dayStart);
    if (used.error) {
      logQuiz("quiz_short_answer_failed", { userId, ...ids, code: used.error.code });
      return { ok: false, error: MESSAGE_GENERIC };
    }
    if (feedbackCapReached(used.count ?? 0)) {
      logQuiz("quiz_feedback_capped", { userId, ...ids });
      return { ok: false, error: MESSAGE_FEEDBACK_CAPPED };
    }

    // 5. The Question (no answer column), its pages' text and the job's language.
    const question = await client
      .from("questions")
      .select("id, document_id, generation_job_id, question, source_pages")
      .eq("id", questionId)
      .maybeSingle();
    if (question.error) {
      logQuiz("quiz_short_answer_failed", { userId, ...ids, code: question.error.code });
      return { ok: false, error: MESSAGE_GENERIC };
    }
    if (!question.data) return { ok: false, error: MESSAGE_QUESTION_NOT_FOUND };
    const [pages, job] = await Promise.all([
      client
        .from("document_pages")
        .select("page_number, text")
        .eq("document_id", question.data.document_id)
        .in("page_number", question.data.source_pages)
        .order("page_number"),
      client
        .from("generation_jobs")
        .select("output_language")
        .eq("id", question.data.generation_job_id)
        .maybeSingle(),
    ]);
    if (pages.error || job.error) {
      const code = pages.error?.code ?? job.error?.code;
      logQuiz("quiz_short_answer_failed", { userId, ...ids, code });
      return { ok: false, error: MESSAGE_GENERIC };
    }
    const outputLanguage = LANGUAGES.find((lang) => lang === job.data?.output_language) ?? "nb";

    // 6. The evaluation; lib/ai reserves and finishes the ai_calls row
    // (kind 'feedback'); `admit` ranks the reservation (user session).
    const admit = async (reserved: { id: string; createdAt: string }) => {
      const at = JSON.stringify(reserved.createdAt);
      const rank = await client
        .from("ai_calls")
        .select("id", { count: "exact", head: true })
        .eq("kind", "feedback")
        .gte("created_at", dayStart)
        .or(`created_at.lt.${at},and(created_at.eq.${at},id.lte.${reserved.id})`);
      if (rank.error) throw new Error(`rank failed: ${rank.error.code}`);
      return admittedAtRank(rank.count ?? Number.POSITIVE_INFINITY);
    };
    const evaluation = await evaluateShortAnswer(
      { userId, documentId: question.data.document_id, db: admin, admit },
      {
        question: question.data.question,
        modelAnswer: fresh.data.modelAnswer,
        answerText: text.data,
        pages: pages.data ?? [],
        outputLanguage,
        signal: AbortSignal.timeout(FEEDBACK_TIMEOUT_MS),
      },
    );
    if (!evaluation.ok && evaluation.reason === "capped") {
      logQuiz("quiz_feedback_capped", { userId, ...ids });
      return { ok: false, error: MESSAGE_FEEDBACK_CAPPED };
    }
    if (!evaluation.ok) {
      logQuiz("quiz_short_answer_evaluation_failed", {
        userId,
        ...ids,
        reason: evaluation.reason,
      });
      return { ok: false, error: MESSAGE_EVALUATION_FAILED };
    }

    // 7. Store it (or replay what a concurrent call stored first).
    const submitted = await admin.rpc("submit_short_answer", {
      p_user_id: userId,
      p_attempt_id: attemptId,
      p_question_id: questionId,
      p_answer_text: text.data,
      p_verdict: evaluation.rows.verdict,
      p_feedback: evaluation.rows.feedback,
    });
    if (submitted.error) {
      const code = submitted.error.code ?? undefined;
      logQuiz("quiz_short_answer_failed", { userId, ...ids, code });
      return { ok: false, error: answerErrorMessage(code) };
    }
    const result = toShortAnswerData(questionId, submitted.data);
    if (!result) {
      logQuiz("quiz_short_answer_invalid_result", { userId, ...ids });
      return { ok: false, error: MESSAGE_GENERIC };
    }
    return { ok: true, data: await withPreviousWeakPointCount(client, result, { userId, attemptId }) };
  } catch {
    logQuiz("quiz_short_answer_failed", ids);
    return { ok: false, error: MESSAGE_GENERIC };
  }
}
