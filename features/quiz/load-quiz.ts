import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { getDocument, type DocumentDetails } from "@/features/documents";
import { listQuizQuestions, type QuizQuestionView } from "@/features/generation";
import {
  getQuizAttempt,
  listAnsweredQuestionIds,
  listSkippedQuestionIds,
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

export type QuizData = {
  document: DocumentDetails;
  attempt: QuizAttempt;
  questions: QuizQuestionView[];
  answeredIds: string[];
  skippedIds: string[];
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
  const [questions, answeredIds, skippedIds] = await Promise.all([
    listQuizQuestions(client, document.id),
    listAnsweredQuestionIds(client, attempt.id),
    listSkippedQuestionIds(client, attempt.id),
  ]);
  return { document, attempt, questions, answeredIds, skippedIds };
}
