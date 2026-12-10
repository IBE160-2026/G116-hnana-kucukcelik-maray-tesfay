import { AppHeader } from "@/components/app-header";
import { Button } from "@/components/ui/button";
import { getCourse } from "@/features/courses";
import {
  DocumentList,
  failStaleExtracting,
  listDocuments,
} from "@/features/documents";
import { countCourseFlashcardsOrZero } from "@/features/generation";
import { QuizHistory, listCourseQuizHistoryOrEmpty } from "@/features/quiz";
import { StartCourseReviewLink } from "@/features/review";
import {
  CoursePageFrame,
  HideWhileSourceView,
  WeakPointsList,
  listWeakPoints,
} from "@/features/weak-points";
import { createClient } from "@/lib/supabase/server";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

type Params = Promise<{ courseId: string }>;

// Unknown, foreign (RLS hides them) and malformed ids all end in notFound().
async function CourseContent({ params }: { params: Params }) {
  const { courseId } = await params;
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims) {
    redirect("/auth/login");
  }

  const course = await getCourse(supabase, courseId);
  if (!course) notFound();

  // Best effort (never throws): a Document cut off while being read is
  // written as failed first, so its card shows "Slett".
  await failStaleExtracting(supabase);
  // Story 3.4: the Weak Points (from the weak_points view) next to the
  // Documents; both are per-request reads inside the page's Suspense.
  // Story 5.2: the list also carries "Øv på svake punkter" (courseId).
  // Story 5.3: the Course's finished quiz attempts and their trend
  // ("Tidligere quizer", spec 5.3 decision 18), with the same client. A
  // failed history read never fails the page (review B4 = E3): it is
  // logged and the page is shown without the section; the other reads
  // keep failing to the error boundary as before.
  // Story 5.4 (spec decisions 3, 4, 19): the Course's card count for
  // "Start repetisjon", with the same client and the same soft failure as
  // the history: a failed count is logged and gives 0 (no button).
  const [documents, weakPoints, quizHistory, courseCardCount] = await Promise.all([
    listDocuments(supabase, course.id),
    listWeakPoints(supabase, course.id),
    listCourseQuizHistoryOrEmpty(supabase, course.id),
    countCourseFlashcardsOrZero(supabase, course.id),
  ]);
  // The source view of each Weak Point group: "Side N av M" and the source
  // text's lang come from the Document list read above.
  const pageCounts = Object.fromEntries(
    documents.map((document) => [document.id, document.page_count]),
  );
  const detectedLanguages = Object.fromEntries(
    documents.map((document) => [document.id, document.detected_language]),
  );

  // While a Weak Point group's desktop source view is open, everything
  // else on the page is hidden (HideWhileSourceView, CoursePageFrame).
  // Story 5.3: "Tidligere quizer" (QuizHistory, nothing without a finished
  // attempt) sits between the Weak Points and the Documents, hidden with them.
  return (
    <>
      <HideWhileSourceView>
        <h1 className="break-words text-2xl font-bold">{course.name}</h1>
        <Button asChild className="self-start">
          <Link href={`/courses/${course.id}/upload`}>Last opp</Link>
        </Button>
        <StartCourseReviewLink courseId={course.id} cardCount={courseCardCount} />
      </HideWhileSourceView>
      <WeakPointsList
        courseId={course.id}
        data={weakPoints}
        pageCounts={pageCounts}
        detectedLanguages={detectedLanguages}
        title={course.name}
      />
      <HideWhileSourceView>
        <QuizHistory entries={quizHistory} />
        <DocumentList courseId={course.id} documents={documents} />
      </HideWhileSourceView>
    </>
  );
}

export default function CoursePage({ params }: { params: Params }) {
  return (
    <main className="min-h-svh flex flex-col">
      <AppHeader />
      <CoursePageFrame>
        <HideWhileSourceView>
          <Link
            href="/courses"
            className="inline-flex items-center gap-1 text-sm underline-offset-4 hover:underline"
          >
            <ChevronLeft aria-hidden="true" className="h-4 w-4 shrink-0" />
            Tilbake til kursene
          </Link>
        </HideWhileSourceView>
        <Suspense
          fallback={<p className="text-muted-foreground">Laster …</p>}
        >
          <CourseContent params={params} />
        </Suspense>
      </CoursePageFrame>
    </main>
  );
}
