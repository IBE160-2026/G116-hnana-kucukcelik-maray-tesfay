import { AppHeader } from "@/components/app-header";
import { Badge } from "@/components/ui/badge";
import { getDocument } from "@/features/documents";
import {
  GenerationForm,
  JobProgress,
  SummaryList,
  formState,
  getLatestJob,
  listSummarySections,
} from "@/features/generation";
import { createClient } from "@/lib/supabase/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

// Also the timeout of startGeneration / retryGeneration on this page and of
// the job they run in after() (AD-6).
export const maxDuration = 300;

type Params = Promise<{ documentId: string }>;

function formatPageCount(count: number): string {
  return count === 1 ? "1 side" : `${count} sider`;
}

// Unknown, foreign (RLS hides them) and malformed ids all end in notFound().
async function DocumentContent({ params }: { params: Params }) {
  const { documentId } = await params;
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims) {
    redirect("/auth/login");
  }

  const document = await getDocument(supabase, documentId);
  if (!document) notFound();

  const [job, sections] = await Promise.all([
    getLatestJob(supabase, document.id),
    listSummarySections(supabase, document.id),
  ]);
  const now = new Date();
  const form = formState(document, job, now);

  return (
    <>
      <Link
        href={`/courses/${document.course_id}`}
        className="text-sm underline-offset-4 hover:underline"
      >
        Tilbake til kurset
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="break-words text-2xl font-bold">{document.file_name}</h1>
        {document.page_count != null && (
          <p className="text-sm text-muted-foreground">
            {formatPageCount(document.page_count)}
          </p>
        )}
      </div>

      {document.status !== "ready" ? (
        <p>Dokumentet er ikke klart ennå.</p>
      ) : (
        <>
          {job && <JobProgress key={job.id} job={job} serverNow={now.getTime()} />}
          {form.showForm && (
            <GenerationForm
              documentId={document.id}
              defaultDetailLevel={form.detailLevel}
              defaultOutputLanguage={form.outputLanguage}
            />
          )}
        </>
      )}

      {sections.length > 0 && <SummaryList sections={sections} />}
      {document.status === "ready" && sections.length === 0 && !job && (
        <Badge variant="outline" className="self-start">
          Ingen studiemateriell ennå
        </Badge>
      )}
    </>
  );
}

export default function DocumentPage({ params }: { params: Params }) {
  return (
    <main className="min-h-svh flex flex-col">
      <AppHeader />
      <section className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-10">
        <Suspense fallback={<p className="text-muted-foreground">Laster …</p>}>
          <DocumentContent params={params} />
        </Suspense>
      </section>
    </main>
  );
}
