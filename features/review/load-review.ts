import { notFound, redirect } from "next/navigation";
import { getDocument, type DocumentDetails } from "@/features/documents";
import { listFlashcards, type FlashcardView } from "@/features/generation";
import { listFlashcardMarks, type ReviewClient } from "./queries";
import type { StoredMark } from "./queue";

// The guard and the reads of /documents/[documentId]/repetisjon (Story
// 3.1), kept out of the page file so they can be unit tested: the same
// session check (getClaims → /auth/login) and ownership check (getDocument
// → notFound() for unknown, foreign and malformed ids) as the other
// material pages (MaterialShell), then the cards (listFlashcards, reused
// unchanged) and their stored marks. redirect() and notFound() throw, so
// they are never called inside a try block.

export type ReviewData = {
  document: DocumentDetails;
  cards: FlashcardView[];
  marks: StoredMark[];
};

export async function loadReview(
  client: ReviewClient,
  documentId: string,
): Promise<ReviewData> {
  const { data, error } = await client.auth.getClaims();
  if (error || !data?.claims) {
    redirect("/auth/login");
  }
  const document = await getDocument(client, documentId);
  if (!document) notFound();
  const cards = await listFlashcards(client, document.id);
  const marks = await listFlashcardMarks(
    client,
    cards.map((card) => card.id),
  );
  return { document, cards, marks };
}
