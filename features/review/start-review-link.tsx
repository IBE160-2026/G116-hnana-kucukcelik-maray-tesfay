import { Button } from "@/components/ui/button";
import Link from "next/link";
import { REVIEW_TEXT } from "./messages";

// "Start repetisjon" at the top of the flashcard list (Story 3.1, Decision
// 1): a link to the Document's review, shown only when the Document has at
// least one card (Standardvalg "Tomt dokument"). Its own component so the
// rule is tested without rendering the page.

export function reviewHref(documentId: string): string {
  return `/documents/${documentId}/repetisjon`;
}

export function StartReviewLink({
  documentId,
  cardCount,
}: {
  documentId: string;
  cardCount: number;
}) {
  if (cardCount <= 0) return null;
  return (
    <Button asChild className="self-start">
      <Link href={reviewHref(documentId)}>{REVIEW_TEXT.start}</Link>
    </Button>
  );
}
