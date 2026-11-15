import { AppHeader } from "@/components/app-header";
import { Badge } from "@/components/ui/badge";
import { getDocument } from "@/features/documents";
import {
  GenerationForm,
  JobProgress,
  STEP_LABELS,
  formState,
  getLatestJob,
  getMaterialCounts,
  listMaterialKinds,
  stepHref,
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
// The material itself lives on its own routes (Story 2.3), opened from each
// finished step's "Åpne" link.
async function DocumentContent({ params }: { params: Params }) {
  const { documentId } = await params;
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims) {
    redirect("/auth/login");
  }
  const userId = data.claims.sub;

  const document = await getDocument(supabase, documentId);
  if (!document) notFound();

  // The completion message's counts (Story 2.4): read only once a job that
  // planned quiz has completed, so they are never shown for a running job,
  // and only for that job's rows. null on a failed read (the generic text
  // is shown then).
  const [{ job, counts }, kinds] = await Promise.all([
    getLatestJob(supabase, document.id).then(async (job) => ({
      job,
      counts:
        job && job.status === "completed" && job.planned_steps.includes("quiz")
          ? await getMaterialCounts(supabase, {
              documentId: document.id,
              jobId: job.id,
              userId,
            })
          : null,
    })),
    listMaterialKinds(supabase, document.id),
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
          {job && (
            <JobProgress
              key={job.id}
              job={job}
              documentId={document.id}
              serverNow={now.getTime()}
              counts={counts}
            />
          )}
          {form.showForm && (
            <GenerationForm
              documentId={document.id}
              defaultDetailLevel={form.detailLevel}
              defaultOutputLanguage={form.outputLanguage}
            />
          )}
          {!job && kinds.length === 0 && (
            <Badge variant="outline" className="self-start">
              Ingen studiemateriell ennå
            </Badge>
          )}
        </>
      )}

      {kinds.length > 0 && (
        <nav aria-labelledby="material-heading" className="flex flex-col gap-2 text-sm">
          <h2 id="material-heading" className="text-base font-medium">
            Studiemateriell
          </h2>
          <ul className="flex flex-col gap-1">
            {kinds.map((kind) => {
              const href = stepHref(document.id, kind);
              return (
                href && (
                  <li key={kind}>
                    <Link href={href} className="underline underline-offset-4">
                      Åpne {STEP_LABELS[kind].toLowerCase()}
                    </Link>
                  </li>
                )
              );
            })}
          </ul>
        </nav>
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
