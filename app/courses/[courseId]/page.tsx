import { AppHeader } from "@/components/app-header";
import { Button } from "@/components/ui/button";
import { getCourse } from "@/features/courses";
import {
  DocumentList,
  failStaleExtracting,
  listDocuments,
} from "@/features/documents";
import {
  CoursePageFrame,
  HideWhileSourceView,
  WeakPointsList,
  listWeakPoints,
} from "@/features/weak-points";
import { createClient } from "@/lib/supabase/server";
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
  const [documents, weakPoints] = await Promise.all([
    listDocuments(supabase, course.id),
    listWeakPoints(supabase, course.id),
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
  return (
    <>
      <HideWhileSourceView>
        <h1 className="break-words text-2xl font-bold">{course.name}</h1>
        <Button asChild className="self-start">
          <Link href={`/courses/${course.id}/upload`}>Last opp</Link>
        </Button>
      </HideWhileSourceView>
      <WeakPointsList
        courseId={course.id}
        data={weakPoints}
        pageCounts={pageCounts}
        detectedLanguages={detectedLanguages}
        title={course.name}
      />
      <HideWhileSourceView>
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
            className="text-sm underline-offset-4 hover:underline"
          >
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
