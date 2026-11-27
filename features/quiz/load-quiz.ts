import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { getDocument, type DocumentDetails } from "@/features/documents";
import { listQuizQuestions, type QuizQuestionView } from "@/features/generation";
import {
  getQuizAttempt,
  listAnsweredQuestionIds,
  listSkippedQuestionIds,
  previousWeakPointCountOrNull,
  warnIfWeakPointCountMissing,
  type QuizAttempt,
  type QuizClient,
} from "./queries";

// The guard and the reads of /documents/[documentId]/quiz/[attemptId]
// (Story 3.2), kept out of the page file so they can be unit tested, like
// loadReview (Story 3.1): the session check (getClaims → /auth/login), the
// ownership check (getDocument → notFound() for unknown, foreign and
// malformed Document ids), then the attempt: a malformed attemptId is
// notFound() before any query (PostgREST would answer 22P02, which would
// reach the error boundary instead), and an attempt that does not exist, is
// another student's or belongs to another Document is notFound() too. Then
// the Document's Questions of both types (listQuizQuestions, no answer key,
// Story 3.3), the Questions this attempt has already answered and the ones
// it has skipped (the reload rebuild counts both as handled, Decision 9).
// redirect() and notFound() throw, so they are never called inside a try
// block.
// Story 5.3 (spec decisions 13, 14): a finished attempt also gets
// previousWeakPointCount (X of the score screen's trend), read with the
// same client; a failed read gives null (no trend) and is logged, so the
// stored score is still shown. An unfinished attempt never reads it.

export type QuizData = {
  document: DocumentDetails;
  attempt: QuizAttempt;
  questions: QuizQuestionView[];
  answeredIds: string[];
  skippedIds: string[];
  /** Story 5.3: X of the trend for a finished attempt; null otherwise. */
  previousWeakPointCount: number | null;
};

const attemptIdSchema = z.guid();

export async function loadQuiz(
  client: QuizClient,
  documentId: string,
  attemptId: string,
): Promise<QuizData> {
  const { data, error } = await client.auth.getClaims();
  if (error || !data?.claims) {
    redirect("/auth/login");
  }
  const document = await getDocument(client, documentId);
  if (!document) notFound();
  if (!attemptIdSchema.safeParse(attemptId).success) notFound();
  const attempt = await getQuizAttempt(client, document.id, attemptId);
  if (!attempt) notFound();
  // Review B6 = E4 = V3: a finished attempt without its count is logged.
  warnIfWeakPointCountMissing(attempt.finishedAt !== null, attempt.weakPointCountAfter, {
    attemptId: attempt.id,
  });
  const [questions, answeredIds, skippedIds, previousWeakPointCount] = await Promise.all([
    listQuizQuestions(client, document.id),
    listAnsweredQuestionIds(client, attempt.id),
    listSkippedQuestionIds(client, attempt.id),
    attempt.finishedAt !== null ? previousWeakPointCountOrNull(client, attempt.id) : null,
  ]);
  return { document, attempt, questions, answeredIds, skippedIds, previousWeakPointCount };
}
