"use server";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { getDocument } from "@/features/documents";
import { countQuizQuestions } from "@/features/generation";
import { createClient } from "@/lib/supabase/server";
import {
  MESSAGE_GENERIC,
  MESSAGE_START_DOCUMENT_NOT_FOUND,
  MESSAGE_START_NO_QUESTIONS,
  MESSAGE_START_SESSION_GONE,
} from "./messages";

// "Ta quiz" (Story 3.2, Decision 2): creates one quiz_attempts row for the
// Document with the caller's user-session client (never the service role),
// then navigates to /documents/[documentId]/quiz/[attemptId]. course_id
// always comes from the Document (getDocument), never from the client; the
// composite FK (document_id, course_id, user_id) refuses any mismatch
// anyway. A Document without Questions of either type (multiple choice or
// short answer, Story 3.3) is refused without creating anything (the button
// is hidden then too). Only the columns the
// authenticated role may insert are sent (user_id, course_id, document_id).
// Every click creates a new attempt; earlier ones are left as they are.
// Never throws to the client except redirect(), which is called outside the
// try block. Logs ids only.

export type StartQuizResult = { ok: false; error: string };

function log(event: string, ids: { userId?: string; documentId?: string }): void {
  console.info(JSON.stringify({ event, ...ids }));
}

export async function startQuiz(documentId: string): Promise<StartQuizResult> {
  let attemptId: string;
  try {
    const client = await createClient();
    const { data, error } = await client.auth.getUser();
    if (error && isAuthRetryableFetchError(error)) {
      return { ok: false, error: MESSAGE_GENERIC };
    }
    if (error || !data.user) return { ok: false, error: MESSAGE_START_SESSION_GONE };
    const userId = data.user.id;

    const document = await getDocument(client, documentId);
    if (!document) return { ok: false, error: MESSAGE_START_DOCUMENT_NOT_FOUND };
    if ((await countQuizQuestions(client, document.id)) === 0) {
      return { ok: false, error: MESSAGE_START_NO_QUESTIONS };
    }

    const inserted = await client
      .from("quiz_attempts")
      .insert({ user_id: userId, course_id: document.course_id, document_id: document.id })
      .select("id")
      .single();
    if (inserted.error || !inserted.data) {
      log("quiz_start_failed", { userId, documentId: document.id });
      return { ok: false, error: MESSAGE_GENERIC };
    }
    attemptId = inserted.data.id;
  } catch {
    log("quiz_start_failed", { documentId });
    return { ok: false, error: MESSAGE_GENERIC };
  }
  redirect(`/documents/${documentId}/quiz/${attemptId}`);
}
