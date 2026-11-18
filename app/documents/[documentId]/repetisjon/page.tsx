import { AppHeader } from "@/components/app-header";
import { Suspense } from "react";
import { ReviewContent, SECTION_CLASS, type ReviewParams } from "./review-content";

// Reviewing the Document's flashcards (Story 3.1, FR20, FR21), started from
// "Start repetisjon" on /documents/[id]/flashcards. Its own route, not
// MaterialShell, with the same AppHeader frame (the source view's
// full-width layer on desktop needs it). ReviewContent (inside Suspense,
// per request) calls loadReview, which does the same session check (→
// /auth/login) and ownership check (unknown, foreign and malformed ids →
// notFound()) as the other material pages, and wraps the session in its own
// SourceViewProvider titled "Repetisjon" (Decision 3).

export default function ReviewPage({ params }: { params: ReviewParams }) {
  return (
    <main className="min-h-svh flex flex-col">
      <AppHeader />
      <Suspense
        fallback={
          <section className={SECTION_CLASS}>
            <p className="text-muted-foreground">Laster …</p>
          </section>
        }
      >
        <ReviewContent params={params} />
      </Suspense>
    </main>
  );
}
