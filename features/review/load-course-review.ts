import { notFound, redirect } from "next/navigation";
import { getCourse, type Course } from "@/features/courses";
import { listDocuments, type DocumentSummary } from "@/features/documents";
import { listCourseFlashcards, type CourseFlashcardView } from "@/features/generation";
import { listFlashcardMarks, type ReviewClient } from "./queries";
import type { StoredMark } from "./queue";

// The guard and the reads of /courses/[courseId]/repetisjon, the review of
// a whole Course (Story 5.4, FR20, FR21, spec decisions 2, 8, 17, 18, 21),
// kept out of the page file so they can be tested, like loadReview and
// loadCourseQuiz: the session check (getClaims → /auth/login), the Course
// (getCourse → notFound() for unknown, foreign and malformed ids), then the
// Course's Documents (listDocuments, created_at desc), every card of those
// Documents grouped in that order and in position order inside each
// (listCourseFlashcards; a Document without cards is simply absent) and the
// stored marks of exactly those cards (listFlashcardMarks, in chunks). All
// reads take the caller's user-session client (RLS); never the admin
// client. redirect() and notFound() throw, so they are never called inside
// a try block.

export type CourseReviewData = {
  course: Course;
  /** The Course's Documents (for each card's source view, sourceDocumentOf). */
  documents: DocumentSummary[];
  /** Every card of the Course in course order, each with its Document id. */
  cards: CourseFlashcardView[];
  marks: StoredMark[];
};

export async function loadCourseReview(
  client: ReviewClient,
  courseId: string,
): Promise<CourseReviewData> {
  const { data, error } = await client.auth.getClaims();
  if (error || !data?.claims) {
    redirect("/auth/login");
  }
  const course = await getCourse(client, courseId);
  if (!course) notFound();
  const documents = await listDocuments(client, course.id);
  const cards = await listCourseFlashcards(client, documents);
  const marks = await listFlashcardMarks(
    client,
    cards.map((card) => card.id),
  );
  return { course, documents, cards, marks };
}
