"use server";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { MESSAGE_GENERIC, MESSAGE_SESSION_GONE, answerErrorMessage } from "./messages";
import {
  logQuiz,
  toShortAnswerData,
  withPreviousWeakPointCount,
  type ShortAnswerActionResult,
} from "./short-answer-result";

// "Hopp over" for a short answer (Story 3.3, Decisions 2, 4, 5, 13, AD-9).
// The user comes from supabase.auth.getUser() (AD-4); skip_question runs
// through the admin client with user.id as p_user_id (the RPC is
// service_role only, so a student cannot skip directly). Under the
// attempt's row lock the RPC replays a stored answer (alreadyAnswered: the
// client then shows that stored feedback) or an earlier skip, refuses a
// finished attempt (55000), or stores a question_skips row (never a
// question_answers row, so the Question is left out of total and is never a
// Weak Point) and finishes the attempt after its last Question. "Hopp over"
// is offered only after a failed evaluation or at the feedback cap; the UI
// enforces that (Decision 4). No AI call. The admin client is used only for
// this RPC (AD-3 extension). Never throws to the client; logs ids and codes.
// Story 5.3 (spec decisions 13, 14): a finished result also carries
// previousWeakPointCount, read afterwards with the user's own session.

const idSchema = z.guid();

export async function skipQuestion(
  attemptId: string,
  questionId: string,
): Promise<ShortAnswerActionResult> {
  if (!idSchema.safeParse(attemptId).success || !idSchema.safeParse(questionId).success) {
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

    const result = await createAdminClient().rpc("skip_question", {
      p_user_id: userId,
      p_attempt_id: attemptId,
      p_question_id: questionId,
    });
    if (result.error) {
      const code = result.error.code ?? undefined;
      logQuiz("quiz_skip_failed", { userId, ...ids, code });
      return { ok: false, error: answerErrorMessage(code) };
    }
    const skipped = toShortAnswerData(questionId, result.data);
    if (!skipped) {
      logQuiz("quiz_skip_invalid_result", { userId, ...ids });
      return { ok: false, error: MESSAGE_GENERIC };
    }
    return { ok: true, data: await withPreviousWeakPointCount(client, skipped, { userId, attemptId }) };
  } catch {
    logQuiz("quiz_skip_failed", ids);
    return { ok: false, error: MESSAGE_GENERIC };
  }
}
