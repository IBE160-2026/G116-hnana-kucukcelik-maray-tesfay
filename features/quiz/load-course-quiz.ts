import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { getCourse, type Course } from "@/features/courses";
import { listQuizQuestionsByIds, type QuizQuestionWithDocument } from "@/features/generation";
import {
  getCourseQuizAttempt,
  listAllAnsweredQuestionIds,
  listAllSkippedQuestionIds,
  listAttemptQuestionIds,
  previousWeakPointCountOrNull,
  warnIfWeakPointCountMissing,
  type QuizAttempt,
  type QuizClient,
} from "./queries";

// The guard and the reads of /courses/[courseId]/quiz/[attemptId], the
// weak-points quiz (Story 5.2, FR27, spec decisions 6, 8, 10), kept out of
// the page file so they can be tested, like loadQuiz: the session check
// (getClaims → /auth/login), the Course (getCourse → notFound() for
// unknown, foreign and malformed ids), then the attempt: a malformed
// attemptId is notFound() before any query, and an attempt that does not
// exist, is another student's, belongs to another Course or has a Document
// (a Document's quiz has its own route) is notFound() too. Then the
// attempt's snapshot (quiz_attempt_questions, in position order), the
// Questions in it with their own Document (listQuizQuestionsByIds: no
// answer key, no source pages, no unverified reason), and the Questions
// this attempt has answered or skipped — all read in pages, so nothing is
// cut by PostgREST's max_rows. A Question deleted since the start is gone
// from the snapshot (cascade). redirect() and notFound() throw, so they are
// never called inside a try block.
// Story 5.3 (spec decisions 13, 14): a finished attempt also gets
// previousWeakPointCount (X of the score screen's trend), as in loadQuiz;
// a failed read gives null (no trend) and is logged.

export type CourseQuizData = {
  course: Course;
  attempt: QuizAttempt;
  /** The snapshot's Questions in position order, each with its Document. */
  questions: QuizQuestionWithDocument[];
  answeredIds: string[];
  skippedIds: string[];
  /** Story 5.3: X of the trend for a finished attempt; null otherwise. */
  previousWeakPointCount: number | null;
};

const attemptIdSchema = z.guid();

export async function loadCourseQuiz(
  client: QuizClient,
  courseId: string,
  attemptId: string,
): Promise<CourseQuizData> {
  const { data, error } = await client.auth.getClaims();
  if (error || !data?.claims) {
    redirect("/auth/login");
  }
  const course = await getCourse(client, courseId);
  if (!course) notFound();
  if (!attemptIdSchema.safeParse(attemptId).success) notFound();
  const attempt = await getCourseQuizAttempt(client, course.id, attemptId);
  if (!attempt) notFound();
  // Review B6 = E4 = V3: a finished attempt without its count is logged.
  warnIfWeakPointCountMissing(attempt.finishedAt !== null, attempt.weakPointCountAfter, {
    attemptId: attempt.id,
  });
  const [questionIds, answeredIds, skippedIds, previousWeakPointCount] = await Promise.all([
    listAttemptQuestionIds(client, attempt.id),
    listAllAnsweredQuestionIds(client, attempt.id),
    listAllSkippedQuestionIds(client, attempt.id),
    attempt.finishedAt !== null ? previousWeakPointCountOrNull(client, attempt.id) : null,
  ]);
  const questions = await listQuizQuestionsByIds(client, questionIds);
  return { course, attempt, questions, answeredIds, skippedIds, previousWeakPointCount };
}
