import { z } from "zod";
import type { Verdict } from "./messages";

// The jsonb shape every short-answer RPC returns (Story 3.3, Decisions 1c
// and 5): short_answer_context's replay, submit_short_answer and
// skip_question all answer { alreadyAnswered, alreadySkipped, verdict,
// feedback, answerText, sourcePages, unverifiedReason, finished, score,
// total, weakPointCountAfter } (never model_answer). Validated with zod in
// the two Server Actions; a stored answer has its verdict, feedback and
// answer text, a skip has them null. Shared by short-answer-action.ts and
// skip-action.ts ("use server" files may export only async functions).

export const shortAnswerResultSchema = z
  .object({
    alreadyAnswered: z.boolean(),
    alreadySkipped: z.boolean(),
    verdict: z.enum(["correct", "partly_correct", "incorrect"]).nullable(),
    feedback: z.string().nullable(),
    answerText: z.string().nullable(),
    sourcePages: z.array(z.number().int()).nullable(),
    unverifiedReason: z.string().nullable(),
    finished: z.boolean(),
    score: z.number().nullable(),
    total: z.number().int().nullable(),
    weakPointCountAfter: z.number().int().nullable(),
  })
  .refine(
    (result) =>
      result.verdict === null
        ? result.feedback === null && result.answerText === null
        : result.feedback !== null && result.answerText !== null,
    "an answer has its verdict, feedback and text; a skip has none",
  );

/** short_answer_context's answer for a Question without an answer or a skip. */
export const shortAnswerFreshSchema = z.object({
  modelAnswer: z.string().min(1),
  alreadyAnswered: z.literal(false),
  alreadySkipped: z.literal(false),
});

/**
 * One short-answer Question's result. With a verdict it is an answer (just
 * stored, or the stored one when alreadyAnswered); without one a skip (just
 * stored, or an earlier one when alreadySkipped).
 */
export type ShortAnswerData = {
  questionId: string;
  verdict: Verdict | null;
  feedback: string | null;
  answerText: string | null;
  sourcePages: number[];
  unverifiedReason: string | null;
  alreadyAnswered: boolean;
  alreadySkipped: boolean;
  finished: boolean;
  score: number | null;
  total: number | null;
  weakPointCountAfter: number | null;
};

export type ShortAnswerActionResult =
  | { ok: true; data: ShortAnswerData }
  | { ok: false; error: string };

/** The validated result as ShortAnswerData, or null when it fails validation. */
export function toShortAnswerData(questionId: string, value: unknown): ShortAnswerData | null {
  const parsed = shortAnswerResultSchema.safeParse(value);
  if (!parsed.success) return null;
  return { questionId, ...parsed.data, sourcePages: parsed.data.sourcePages ?? [] };
}

/** Ids, codes and reasons only: never the answer text or any feedback. */
export function logQuiz(
  event: string,
  ids: {
    userId?: string;
    attemptId: string;
    questionId: string;
    code?: string;
    reason?: string;
  },
): void {
  console.info(JSON.stringify({ event, ...ids }));
}
