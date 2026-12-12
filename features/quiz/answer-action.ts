"use server";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { MESSAGE_GENERIC, MESSAGE_SESSION_GONE, answerErrorMessage } from "./messages";
import { previousWeakPointCountOrNull, warnIfWeakPointCountMissing } from "./queries";

// "Svar" (Story 3.2, Decisions 1, 7, 8, AD-9): the only caller of the
// answer_question RPC, with the caller's user-session client (never the
// service role). Only the chosen option is sent, never a verdict. The RPC
// checks ownership of the attempt and the Question, computes the verdict,
// stores the question_answers row, finishes the attempt after its last
// Question and returns the answer key for this Question only. Its jsonb
// answer is validated with zod. A repeated call for an answered Question
// returns the stored result (alreadyAnswered when the option differs).
// Failures become one safe Norwegian message (messages.ts decides between
// retry, reload and login). Never throws to the client. Logs ids and the
// SQLSTATE only, never the chosen option or any answer content.
// Story 5.3 (spec decisions 13, 14): when the attempt is finished, the
// result also carries previousWeakPointCount (X of the score screen's
// trend), read afterwards from quiz_attempts with the same user-session
// client (the RPC is unchanged and does not return it). A failed read
// gives null (no trend) and is logged; the answer itself still succeeds.

const idSchema = z.guid();
const optionSchema = z.number().int().min(0).max(1000);

const resultSchema = z.object({
  verdict: z.enum(["correct", "partly_correct", "incorrect"]),
  chosenOption: z.number().int().nullable(),
  correctOption: z.number().int().nullable(),
  explanation: z.string().nullable(),
  sourcePages: z.array(z.number().int()).nullable(),
  unverifiedReason: z.string().nullable(),
  alreadyAnswered: z.boolean(),
  finished: z.boolean(),
  score: z.number().nullable(),
  total: z.number().int().nullable(),
  weakPointCountAfter: z.number().int().nullable(),
});

export type AnswerData = {
  questionId: string;
  verdict: "correct" | "partly_correct" | "incorrect";
  /** The stored choice: the one just sent, or the earlier one when alreadyAnswered. */
  chosenOption: number | null;
  correctOption: number | null;
  explanation: string | null;
  sourcePages: number[];
  unverifiedReason: string | null;
  /** The Question had a stored answer with another option (Decision 8). */
  alreadyAnswered: boolean;
  /** The attempt is finished; score, total and weakPointCountAfter are set then. */
  finished: boolean;
  score: number | null;
  total: number | null;
  weakPointCountAfter: number | null;
  /**
   * Story 5.3: the previous finished attempt's weak_point_count_after in
   * the Course (X of "Svake punkter: X → Y"); null when not finished, for
   * the first finished attempt, or when the read failed (decision 14).
   */
  previousWeakPointCount: number | null;
};

export type AnswerResult = { ok: true; data: AnswerData } | { ok: false; error: string };

function log(
  event: string,
  ids: { userId?: string; attemptId: string; questionId: string; code?: string },
): void {
  console.info(JSON.stringify({ event, ...ids }));
}

export async function answerQuestion(
  attemptId: string,
  questionId: string,
  chosenOption: number,
): Promise<AnswerResult> {
  if (
    !idSchema.safeParse(attemptId).success ||
    !idSchema.safeParse(questionId).success ||
    !optionSchema.safeParse(chosenOption).success
  ) {
    return { ok: false, error: MESSAGE_GENERIC };
  }
  try {
    const client = await createClient();
    const { data, error } = await client.auth.getUser();
    if (error && isAuthRetryableFetchError(error)) {
      return { ok: false, error: MESSAGE_GENERIC };
    }
    if (error || !data.user) return { ok: false, error: MESSAGE_SESSION_GONE };
    const userId = data.user.id;

    const result = await client.rpc("answer_question", {
      p_attempt_id: attemptId,
      p_question_id: questionId,
      p_chosen_option: chosenOption,
    });
    if (result.error) {
      const code = result.error.code ?? undefined;
      log("quiz_answer_failed", { userId, attemptId, questionId, code });
      return { ok: false, error: answerErrorMessage(code) };
    }
    const parsed = resultSchema.safeParse(result.data);
    if (!parsed.success) {
      log("quiz_answer_invalid_result", { userId, attemptId, questionId });
      return { ok: false, error: MESSAGE_GENERIC };
    }
    // Review B6 = E4 = V3: a finished attempt without its count is logged.
    warnIfWeakPointCountMissing(parsed.data.finished, parsed.data.weakPointCountAfter, {
      userId,
      attemptId,
      questionId,
    });
    const previousWeakPointCount = parsed.data.finished
      ? await previousWeakPointCountOrNull(client, attemptId, { userId, questionId })
      : null;
    return {
      ok: true,
      data: {
        questionId,
        ...parsed.data,
        sourcePages: parsed.data.sourcePages ?? [],
        previousWeakPointCount,
      },
    };
  } catch {
    log("quiz_answer_failed", { attemptId, questionId });
    return { ok: false, error: MESSAGE_GENERIC };
  }
}
