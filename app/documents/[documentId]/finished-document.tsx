import {
  GenerationForm,
  JobProgress,
  STEP_LABELS,
  SummaryPointPreview,
  completionText,
  stepHref,
  type ExamplePoint,
  type FormState,
  type GenerationJob,
  type GroundingSummary,
  type MaterialCounts,
  type StoredMaterialKind,
} from "@/features/generation";
import { StartQuizButton } from "@/features/quiz";
import Link from "next/link";

// The Document page once the latest job has completed (Minimal+, 2026-12-11;
// EXPERIENCE.md): the completion sentence (unchanged text) and a large
// "Ta quiz" at the top, then "Studiemateriell" as a list next to two example
// summary points ("Fra sammendraget"), and "Fremdrift" and the "Lag på nytt"
// form at the bottom. A running or failed job keeps the page's old layout
// (page.tsx). Not a route file (no special name).

const ROW =
  "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t py-3";

function MaterialRow({
  href,
  label,
  detail,
}: {
  href: string;
  label: string;
  detail?: string;
}) {
  return (
    <li className={ROW}>
      <Link href={href} className="font-medium underline underline-offset-4">
        {label}
      </Link>
      {detail && <span className="text-sm text-muted-foreground">{detail}</span>}
    </li>
  );
}

export function FinishedDocument({
  documentId,
  job,
  counts,
  grounding,
  kinds,
  quizQuestionCount,
  examples,
  form,
  serverNow,
}: {
  documentId: string;
  job: GenerationJob;
  counts: MaterialCounts | null;
  grounding: GroundingSummary | null;
  kinds: StoredMaterialKind[];
  quizQuestionCount: number;
  examples: ExamplePoint[];
  form: FormState;
  serverNow: number;
}) {
  // Counts only where the page already has them: the job's flashcards
  // (getMaterialCounts) and the Document's questions (countQuizQuestions).
  const detailOf = (kind: StoredMaterialKind) =>
    kind === "flashcards" && counts ? `${counts.flashcards} kort` : undefined;

  return (
    <div className="flex flex-col gap-10">
      <section
        aria-label="Neste steg"
        className="flex flex-col items-start gap-4 border-b pb-8"
      >
        <p className="text-xl font-semibold tracking-tight text-balance">
          {completionText(job.planned_steps, counts, grounding)}
        </p>
        <StartQuizButton documentId={documentId} questionCount={quizQuestionCount} />
      </section>

      <div className="grid items-start gap-10 md:grid-cols-2 md:gap-12">
        <nav aria-labelledby="material-heading" className="flex flex-col gap-3">
          <h2 id="material-heading" className="text-lg font-semibold">
            Studiemateriell
          </h2>
          <ul className="flex flex-col border-b">
            {kinds.map((kind) => {
              const href = stepHref(documentId, kind);
              return (
                href && (
                  <MaterialRow
                    key={kind}
                    href={href}
                    label={`Åpne ${STEP_LABELS[kind].toLowerCase()}`}
                    detail={detailOf(kind)}
                  />
                )
              );
            })}
            {quizQuestionCount > 0 && (
              <MaterialRow
                href={`/documents/${documentId}/sporsmal`}
                label="Åpne spørsmålene"
                detail={`${quizQuestionCount} spørsmål`}
              />
            )}
            {/* Spec 6, Decision 4: Q&A works for every ready Document. */}
            <MaterialRow
              href={`/documents/${documentId}/spor-dokumentet`}
              label="Spør dokumentet"
              detail="Still spørsmål om teksten"
            />
          </ul>
        </nav>

        {examples.length > 0 && (
          <section aria-labelledby="examples-heading" className="flex flex-col gap-3">
            <h2 id="examples-heading" className="text-lg font-semibold">
              Fra sammendraget
            </h2>
            <ul className="flex flex-col gap-3">
              {examples.map((example) => (
                <SummaryPointPreview key={example.point.id} {...example} />
              ))}
            </ul>
          </section>
        )}
      </div>

      <div className="grid items-start gap-10 md:grid-cols-2 md:gap-12">
        <JobProgress
          key={job.id}
          job={job}
          documentId={documentId}
          serverNow={serverNow}
          counts={counts}
          grounding={grounding}
          completionShownAbove
        />
        {form.showForm && (
          <GenerationForm
            documentId={documentId}
            defaultDetailLevel={form.detailLevel}
            defaultOutputLanguage={form.outputLanguage}
            storedOutputLanguage={form.storedOutputLanguage}
          />
        )}
      </div>
    </div>
  );
}
