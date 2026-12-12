import { AppHeader } from "@/components/app-header";
import { Badge } from "@/components/ui/badge";
import { getDocument } from "@/features/documents";
import {
  GenerationForm,
  JobProgress,
  STEP_LABELS,
  countQuizQuestions,
  formState,
  getGroundingSummary,
  getLatestJob,
  getMaterialCounts,
  listMaterialKinds,
  listSummarySections,
  pickExamplePoints,
  stepHref,
} from "@/features/generation";
import { SourceViewProvider, sourceDocumentOf } from "@/features/material";
import { StartQuizItem } from "@/features/quiz";
import { createClient } from "@/lib/supabase/server";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { FinishedDocument } from "./finished-document";

const SECTION_CLASS = "mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-10";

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
  // planned flashcards and quiz (a full generation, Story 5.1 decision 11)
  // has completed, so they are never shown for a running job,
  // and only for that job's rows. Story 2.5: also once grounding, the last
  // step, is in steps_done (the material is final then), with the job's
  // unverified count for the combined sentence (null when the language gate
  // skipped grounding). null on a failed read (the text without it is shown
  // then).
  // "Ta quiz" (Story 3.2, Decision 3) depends only on whether the Document
  // has Questions of either type now (Story 3.3), not on the job-driven
  // material kinds.
  const [{ job, counts, grounding }, kinds, quizQuestionCount] = await Promise.all([
    getLatestJob(supabase, document.id).then(async (job) => {
      const final =
        job !== null &&
        (job.status === "completed" || job.steps_done.includes("grounding"));
      const ids = job ? { documentId: document.id, jobId: job.id, userId } : null;
      const [counts, grounding] = await Promise.all([
        final &&
        ids &&
        job.planned_steps.includes("flashcards") &&
        job.planned_steps.includes("quiz")
          ? getMaterialCounts(supabase, ids)
          : null,
        final && ids && job.planned_steps.includes("grounding")
          ? getGroundingSummary(supabase, ids)
          : null,
      ]);
      return { job, counts, grounding };
    }),
    listMaterialKinds(supabase, document.id),
    countQuizQuestions(supabase, document.id),
  ]);
  const now = new Date();
  const form = formState(document, job, now);
  // Minimal+ (2026-12-11): a completed job gets the finished layout
  // (finished-document.tsx), with up to two example summary points read
  // with the summary page's own query. Running and failed jobs keep the
  // layout below.
  const finished = document.status === "ready" && job !== null && job.status === "completed";
  const examples =
    finished && kinds.includes("summaries")
      ? pickExamplePoints(await listSummarySections(supabase, document.id))
      : [];

  // The source view (Story 2.6) for the example points' source chips: on
  // >= lg it replaces the page with the split view while open, as on the
  // material pages; on < lg it opens a Sheet.
  return (
    <SourceViewProvider document={sourceDocumentOf(document)} title={document.file_name}>
      <section className={SECTION_CLASS}>
        <Link
          href={`/courses/${document.course_id}`}
          className="inline-flex items-center gap-1 text-sm underline-offset-4 hover:underline"
        >
          <ChevronLeft aria-hidden="true" className="h-4 w-4 shrink-0" />
          Tilbake til kurset
        </Link>
        <div className="flex flex-col gap-1">
          <h1 className="break-words text-3xl font-bold tracking-tight">{document.file_name}</h1>
          {document.page_count != null && (
            <p className="text-sm text-muted-foreground">
              {formatPageCount(document.page_count)}
            </p>
          )}
        </div>

        {finished && job ? (
          <FinishedDocument
            documentId={document.id}
            job={job}
            counts={counts}
            grounding={grounding}
            kinds={kinds}
            quizQuestionCount={quizQuestionCount}
            examples={examples}
            form={form}
            serverNow={now.getTime()}
          />
        ) : document.status !== "ready" ? (
          <p>Dokumentet er ikke klart ennå.</p>
        ) : (
          <>
            {/* Spec 6, Decision 4: Q&A works for every ready Document, with or
                without Study Material, so the link is outside that nav. */}
            <Link
              href={`/documents/${document.id}/spor-dokumentet`}
              className="self-start text-sm font-medium underline underline-offset-4"
            >
              Spør dokumentet
            </Link>
            {job && (
              <JobProgress
                key={job.id}
                job={job}
                documentId={document.id}
                serverNow={now.getTime()}
                counts={counts}
                grounding={grounding}
              />
            )}
            {form.showForm && (
              <GenerationForm
                documentId={document.id}
                defaultDetailLevel={form.detailLevel}
                defaultOutputLanguage={form.outputLanguage}
                storedOutputLanguage={form.storedOutputLanguage}
              />
            )}
            {!job && kinds.length === 0 && (
              <Badge variant="outline" className="self-start">
                Ingen studiemateriell ennå
              </Badge>
            )}
          </>
        )}

        {!finished && (kinds.length > 0 || quizQuestionCount > 0) && (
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
              {quizQuestionCount > 0 && (
                <li>
                  <Link
                    href={`/documents/${document.id}/sporsmal`}
                    className="underline underline-offset-4"
                  >
                    Åpne spørsmålene
                  </Link>
                </li>
              )}
              <StartQuizItem documentId={document.id} questionCount={quizQuestionCount} />
            </ul>
          </nav>
        )}
      </section>
    </SourceViewProvider>
  );
}

export default function DocumentPage({ params }: { params: Params }) {
  return (
    <main className="min-h-svh flex flex-col">
      <AppHeader />
      <Suspense
        fallback={
          <section className={SECTION_CLASS}>
            <p className="text-muted-foreground">Laster …</p>
          </section>
        }
      >
        <DocumentContent params={params} />
      </Suspense>
    </main>
  );
}
