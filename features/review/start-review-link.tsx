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

// Story 5.4 (spec decisions 3, 4, 19): "Start repetisjon" for a whole
// Course, on its own line right under "Last opp" on the Course page. The
// same link pattern (no Server Action) and the same rule: nothing for a
// Course without cards (a failed count also gives 0, so no button).

export function courseReviewHref(courseId: string): string {
  return `/courses/${courseId}/repetisjon`;
}

export function StartCourseReviewLink({
  courseId,
  cardCount,
}: {
  courseId: string;
  cardCount: number;
}) {
  if (cardCount <= 0) return null;
  return (
    <Button asChild className="self-start">
      <Link href={courseReviewHref(courseId)}>{REVIEW_TEXT.start}</Link>
    </Button>
  );
}
