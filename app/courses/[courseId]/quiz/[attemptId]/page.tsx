import { AppHeader } from "@/components/app-header";
import { QuizSkeleton } from "@/features/quiz";
import { Suspense } from "react";
import { CourseQuizContent, SECTION_CLASS, type CourseQuizParams } from "./quiz-content";

// The weak-points quiz of a Course (Story 5.2, FR27, spec decision 6),
// opened by "Øv på svake punkter" on the Course page, which creates the
// attempt and its snapshot (this route never does). The same shell as the
// Document quiz (/documents/[documentId]/quiz/[attemptId]): AppHeader and a
// Question-shaped Skeleton, with everything per request inside <Suspense>:
// CourseQuizContent calls loadCourseQuiz, which does the session check (→
// /auth/login), the Course check (unknown, foreign and malformed Course ids
// → notFound()) and the attempt check (malformed, unknown, foreign, another
// Course's or a Document's attempt → notFound()). The session draws the h1
// "Øv på svake punkter" with the Course name and the source view of the
// shown Question's Document itself (QuizSession with documentId null).

// The timeout of the Server Actions on this page, as on the Document quiz
// (Story 3.3, Decision 7): a short answer's evaluation has a hard 15 s
// server limit for the Claude call, the client gives up after 20 s.
export const maxDuration = 30;

export default function CourseQuizPage({ params }: { params: CourseQuizParams }) {
  return (
    <main className="min-h-svh flex flex-col">
      <AppHeader />
      <Suspense
        fallback={
          <section className={SECTION_CLASS}>
            <QuizSkeleton />
          </section>
        }
      >
        <CourseQuizContent params={params} />
      </Suspense>
    </main>
  );
}
