import { QuizSession, loadCourseQuiz } from "@/features/quiz";
import { createClient } from "@/lib/supabase/server";

// The per-request part of /courses/[courseId]/quiz/[attemptId] (Story 5.2),
// rendered inside the page's <Suspense> boundary: params, the session
// cookies (createClient) and loadCourseQuiz (session check → /auth/login,
// Course and attempt checks → notFound(), the snapshot's Questions in
// position order with their Documents and without their answer key, the
// attempt's answered and skipped Questions) all run per request. Its own
// module (a page file may only export the page) so the wiring is tested.
// QuizSession gets documentId null: it draws the h1 "Øv på svake punkter"
// with the Course name under it and one source view per Document of the
// shown Question; a finished attempt passes its stored score (the generic
// score screen with "Tilbake til kurset", spec decision 2).
// Story 5.3: the score also carries the trend's Y (weakPointCountAfter) and
// X (previousWeakPointCount, from loadCourseQuiz), and the session is keyed
// by the attempt (spec 5.3 decision 16): "Øv på svake punkter" on this
// route's score screen opens a new attempt on the same route, which must
// start from question 1 with nothing of the previous attempt's state.

export type CourseQuizParams = Promise<{ courseId: string; attemptId: string }>;

export const SECTION_CLASS = "mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-10";

export async function CourseQuizContent({ params }: { params: CourseQuizParams }) {
  const { courseId, attemptId } = await params;
  const supabase = await createClient();
  const { course, attempt, questions, answeredIds, skippedIds, previousWeakPointCount } =
    await loadCourseQuiz(supabase, courseId, attemptId);
  const finished =
    attempt.finishedAt !== null
      ? {
          score: attempt.score ?? 0,
          total: attempt.total ?? 0,
          weakPointCountAfter: attempt.weakPointCountAfter,
          previousWeakPointCount,
        }
      : null;

  return (
    <QuizSession
      key={attempt.id}
      attemptId={attempt.id}
      courseId={course.id}
      documentId={null}
      courseName={course.name}
      questions={questions}
      answeredIds={answeredIds}
      skippedIds={skippedIds}
      finished={finished}
    />
  );
}
