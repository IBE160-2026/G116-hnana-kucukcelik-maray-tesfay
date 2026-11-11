import { AppHeader } from "@/components/app-header";
import { Button } from "@/components/ui/button";
import { getCourse } from "@/features/courses";
import {
  DocumentList,
  failStaleExtracting,
  listDocuments,
} from "@/features/documents";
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
  const documents = await listDocuments(supabase, course.id);

  return (
    <>
      <h1 className="break-words text-2xl font-bold">{course.name}</h1>
      <Button asChild className="self-start">
        <Link href={`/courses/${course.id}/upload`}>Last opp</Link>
      </Button>
      <DocumentList courseId={course.id} documents={documents} />
    </>
  );
}

export default function CoursePage({ params }: { params: Params }) {
  return (
    <main className="min-h-svh flex flex-col">
      <AppHeader />
      <section className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-10">
        <Link
          href="/courses"
          className="text-sm underline-offset-4 hover:underline"
        >
          Tilbake til kursene
        </Link>
        <Suspense
          fallback={<p className="text-muted-foreground">Laster …</p>}
        >
          <CourseContent params={params} />
        </Suspense>
      </section>
    </main>
  );
}
