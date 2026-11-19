import { AppHeader } from "@/components/app-header";
import { QuizSkeleton } from "@/features/quiz";
import { Suspense } from "react";
import { QuizContent, SECTION_CLASS, type QuizParams } from "./quiz-content";

// One quiz attempt of the Document's multiple-choice and short-answer
// Questions (Story 3.2, FR22, FR23; Story 3.3, FR24), opened by "Ta quiz" on the Document page, which creates the
// attempt (this route never does). A static shell (AppHeader and a
// Question-shaped Skeleton) with everything per request inside <Suspense>:
// QuizContent calls loadQuiz, which does the session check (→ /auth/login),
// the ownership check (unknown, foreign and malformed Document ids →
// notFound()) and the attempt check (malformed, unknown, foreign or
// another Document's attempt → notFound()), and wraps the session in its
// own SourceViewProvider titled "Quiz".

// The timeout of the Server Actions on this page (Story 3.3, Decision 7):
// a short answer's evaluation has a hard 15 s server limit for the Claude
// call, the client gives up after 20 s.
export const maxDuration = 30;

export default function QuizPage({ params }: { params: QuizParams }) {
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
        <QuizContent params={params} />
      </Suspense>
    </main>
  );
}
