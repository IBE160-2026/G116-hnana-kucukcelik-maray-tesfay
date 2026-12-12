import { Skeleton } from "@/components/ui/skeleton";
import { QUIZ_TEXT } from "./messages";

// The quiz route's loading state (Story 3.2, UX-DR15, Standardvalg): shaped
// like a Question (the title, the "Spørsmål N av M" heading, the Question
// text and four option rows, then "Svar"), not a "Laster …" line. The
// shapes are hidden from assistive technology; one visually hidden line
// says what is loading. No user data: it is part of the static shell.

export function QuizSkeleton() {
  return (
    <div data-quiz-skeleton="" aria-busy="true" className="flex flex-col gap-4">
      <p className="sr-only">{QUIZ_TEXT.loading}</p>
      <div aria-hidden="true" className="flex flex-col gap-4">
        <Skeleton className="h-8 w-24" />
        <Skeleton className="h-5 w-36" />
        <div className="flex flex-col gap-4 rounded-lg border p-4">
          <Skeleton className="h-5 w-3/4" />
          {[0, 1, 2, 3].map((row) => (
            <Skeleton key={row} data-skeleton-option="" className="h-10 w-full" />
          ))}
        </div>
        <Skeleton className="h-9 w-20" />
      </div>
    </div>
  );
}
