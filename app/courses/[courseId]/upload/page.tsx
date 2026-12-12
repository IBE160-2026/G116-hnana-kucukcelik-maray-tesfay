import { AppHeader } from "@/components/app-header";
import { getNoticeAck } from "@/features/account";
import { getCourse } from "@/features/courses";
import { UploadArea, runDocumentCleanup } from "@/features/documents";
import { createClient } from "@/lib/supabase/server";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

// Also the timeout of the Server Actions on this page (registerDocument:
// download, extraction and page inserts of up to 150 pages). A Document
// still "extracting" after STALE_EXTRACTING_MS (10 min) is treated as failed.
export const maxDuration = 60;

type Params = Promise<{ courseId: string }>;

// Unknown, foreign (RLS hides them) and malformed ids all end in notFound(),
// before the notice is shown.
async function UploadContent({ params }: { params: Params }) {
  const { courseId } = await params;
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims) {
    redirect("/auth/login");
  }

  const course = await getCourse(supabase, courseId);
  if (!course) notFound();

  // The browser builds Storage keys under this prefix (<user_id>/…); the
  // Storage policies and registerDocument check it again.
  const userId = data.claims.sub;
  // The Document cleanup (stale "extracting" rows, Storage objects with no
  // row) runs alongside; it never throws, so it cannot break the page.
  const [acknowledgedAt] = await Promise.all([
    getNoticeAck(supabase),
    runDocumentCleanup(supabase, new Date(), userId),
  ]);

  return (
    <>
      <Link
        href={`/courses/${course.id}`}
        className="inline-flex items-center gap-1 text-sm underline-offset-4 hover:underline"
      >
        <ChevronLeft aria-hidden="true" className="h-4 w-4 shrink-0" />
        Tilbake til kurset
      </Link>
      <h1 className="break-words text-2xl font-bold">
        Last opp pensum for kurset {course.name}
      </h1>
      <UploadArea
        acknowledged={acknowledgedAt !== null}
        courseId={course.id}
        userId={userId}
      />
    </>
  );
}

export default function UploadPage({ params }: { params: Params }) {
  return (
    <main className="min-h-svh flex flex-col">
      <AppHeader />
      <section className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-10">
        <Suspense
          fallback={<p className="text-muted-foreground">Laster …</p>}
        >
          <UploadContent params={params} />
        </Suspense>
      </section>
    </main>
  );
}
