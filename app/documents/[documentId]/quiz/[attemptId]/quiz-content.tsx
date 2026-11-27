import { SourceViewProvider, sourceDocumentOf } from "@/features/material";
import { QUIZ_TITLE, QuizSession, loadQuiz } from "@/features/quiz";
import { createClient } from "@/lib/supabase/server";

// The per-request part of /documents/[documentId]/quiz/[attemptId] (Story
// 3.2), rendered inside the page's <Suspense> boundary: params, the session
// cookies (createClient) and loadQuiz (session check → /auth/login,
// ownership and attempt checks → notFound(), the Questions without their
// answer key and the attempt's answered and skipped Questions) all run per
// request.
// Its own module (a page file may only export the page) so the wiring is
// tested. The session is wrapped in its own SourceViewProvider titled
// "Quiz"; a finished attempt passes its stored score (Decision 9).
// Story 5.3: the score also carries the trend's Y (weakPointCountAfter) and
// X (previousWeakPointCount, from loadQuiz), and the session is keyed by
// the attempt (spec 5.3 decision 16), so a new attempt on this route never
// keeps the previous attempt's client state.

export type QuizParams = Promise<{ documentId: string; attemptId: string }>;

export const SECTION_CLASS = "mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-10";

export async function QuizContent({ params }: { params: QuizParams }) {
  const { documentId, attemptId } = await params;
  const supabase = await createClient();
  const { document, attempt, questions, answeredIds, skippedIds, previousWeakPointCount } =
    await loadQuiz(supabase, documentId, attemptId);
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
    <SourceViewProvider document={sourceDocumentOf(document)} title={QUIZ_TITLE}>
      <section className={SECTION_CLASS}>
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold">{QUIZ_TITLE}</h1>
          <p className="break-words text-sm text-muted-foreground">{document.file_name}</p>
        </div>
        <QuizSession
          key={attempt.id}
          attemptId={attempt.id}
          courseId={document.course_id}
          documentId={document.id}
          questions={questions}
          answeredIds={answeredIds}
          skippedIds={skippedIds}
          finished={finished}
        />
      </section>
    </SourceViewProvider>
  );
}
