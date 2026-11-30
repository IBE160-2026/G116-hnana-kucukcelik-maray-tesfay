import { EMPTY_FLASHCARDS } from "@/features/generation";
import { sourceDocumentOf, type SourceDocument } from "@/features/material";
import { ReviewSession, loadCourseReview, type CourseReviewCard } from "@/features/review";
import { createClient } from "@/lib/supabase/server";

// The per-request part of /courses/[courseId]/repetisjon (Story 5.4),
// rendered inside the page's <Suspense> boundary: params, the session
// cookies (createClient) and loadCourseReview (session check →
// /auth/login, Course check → notFound(), the Course's Documents, every
// card in the Course's order and their marks) all run per request. Its own
// module (a page file may only export the page) so the wiring is tested.
// Every card gets its own Document (sourceDocumentOf, from the Document
// list) and ReviewSession runs in Course mode: it draws the h1
// "Repetisjon" with the Course name and one source view per shown card's
// Document, and "Avslutt repetisjon" goes to the Course page. A Course with
// no cards shows the same empty text as the Document review
// (EMPTY_FLASHCARDS, decision 20).

export type CourseReviewParams = Promise<{ courseId: string }>;

export const SECTION_CLASS = "mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-10";

export async function CourseReviewContent({ params }: { params: CourseReviewParams }) {
  const { courseId } = await params;
  const supabase = await createClient();
  const { course, documents, cards, marks } = await loadCourseReview(supabase, courseId);
  const documentsById = new Map<string, SourceDocument>(
    documents.map((document) => [document.id, sourceDocumentOf(document)]),
  );
  // Every card's Document is in the list by construction: the cards were
  // read with .in("document_id", …) from exactly this Document list
  // (review B3 = E2 = V3), so the lookup never misses; the type still
  // needs the check, and a card without its Document would be left out.
  const reviewCards: CourseReviewCard[] = cards.flatMap(({ documentId, ...card }) => {
    const document = documentsById.get(documentId);
    return document ? [{ ...card, document }] : [];
  });

  return (
    <ReviewSession
      course={{ id: course.id, name: course.name }}
      cards={reviewCards}
      marks={marks}
      emptyText={EMPTY_FLASHCARDS}
    />
  );
}
