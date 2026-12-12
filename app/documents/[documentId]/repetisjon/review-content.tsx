import { EMPTY_FLASHCARDS } from "@/features/generation";
import { SourceViewProvider, sourceDocumentOf } from "@/features/material";
import { REVIEW_TITLE, ReviewSession, loadReview } from "@/features/review";
import { createClient } from "@/lib/supabase/server";

// The per-request part of /documents/[documentId]/repetisjon (Story 3.1),
// rendered inside the page's <Suspense> boundary: params, the session
// cookies (createClient) and loadReview (session check → /auth/login,
// ownership check → notFound(), cards and marks) all run per request. Its
// own module (a page file may only export the page) so the wiring is
// tested: loadReview, the "Repetisjon" source view and the list's empty
// text. The session is wrapped in its own SourceViewProvider (Decision 3).

export type ReviewParams = Promise<{ documentId: string }>;

export const SECTION_CLASS = "mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-10";

export async function ReviewContent({ params }: { params: ReviewParams }) {
  const { documentId } = await params;
  const supabase = await createClient();
  const { document, cards, marks } = await loadReview(supabase, documentId);

  return (
    <SourceViewProvider document={sourceDocumentOf(document)} title={REVIEW_TITLE}>
      <section className={SECTION_CLASS}>
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold">{REVIEW_TITLE}</h1>
          <p className="break-words text-sm text-muted-foreground">{document.file_name}</p>
        </div>
        <ReviewSession
          documentId={document.id}
          cards={cards}
          marks={marks}
          emptyText={EMPTY_FLASHCARDS}
        />
      </section>
    </SourceViewProvider>
  );
}
