import type { GenerationClient } from "./start";
import type { MaterialCounts } from "./steps";

// Reads for the Document page and the material pages. They take the
// caller's user-session client, so RLS limits them to the caller's own
// rows. Never pass the admin client here. They throw on a database error;
// pages let the error boundary handle it (except getMaterialCounts, which
// logs and returns null).

export type JobStatus = (typeof JOB_STATUSES)[number];

export type GenerationJob = {
  id: string;
  status: JobStatus;
  failure_reason: string | null;
  failure_code: string | null;
  heartbeat_at: string;
  steps_done: string[];
  /** The steps this job was created to run (Story 2.3). */
  planned_steps: string[];
  created_at: string;
  retry_count: number;
};

/** The Output Language of the job that wrote an item. */
export type ContentLanguage = "nb" | "en";

export type SummarySectionView = {
  index: number;
  title: string;
  firstPage: number;
  lastPage: number;
  /** The Output Language of the job that wrote the points. */
  lang: ContentLanguage;
  points: { id: string; text: string; sourcePages: number[] }[];
};

export type KeyConceptView = {
  id: string;
  term: string;
  definition: string;
  sourcePages: number[];
  lang: ContentLanguage;
};

export type FlashcardView = {
  id: string;
  front: string;
  back: string;
  sourcePages: number[];
  lang: ContentLanguage;
};

const JOB_STATUSES = ["queued", "running", "completed", "failed"] as const;

function isJobStatus(value: string): value is JobStatus {
  return JOB_STATUSES.some((status) => status === value);
}

// An unknown value cannot happen (check constraint); show it as failed.
function toJobStatus(value: string): JobStatus {
  return isJobStatus(value) ? value : "failed";
}

/** The Document's newest job, or null. */
export async function getLatestJob(
  client: GenerationClient,
  documentId: string,
): Promise<GenerationJob | null> {
  const { data, error } = await client
    .from("generation_jobs")
    .select(
      "id, status, failure_reason, failure_code, heartbeat_at, created_at, steps_done, planned_steps, retry_count",
    )
    .eq("document_id", documentId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`getLatestJob failed: ${error.code}`);
  if (!data) return null;
  return { ...data, status: toJobStatus(data.status) };
}

/**
 * The Output Language of each job that wrote the items, not the Document's
 * current settings.
 */
async function jobLanguages(
  client: GenerationClient,
  jobIds: readonly string[],
  what: string,
): Promise<Map<string, ContentLanguage>> {
  const languages = new Map<string, ContentLanguage>();
  const unique = [...new Set(jobIds)];
  if (unique.length === 0) return languages;
  const jobs = await client
    .from("generation_jobs")
    .select("id, output_language")
    .in("id", unique);
  if (jobs.error) throw new Error(`${what} failed: ${jobs.error.code}`);
  for (const job of jobs.data ?? []) {
    languages.set(job.id, job.output_language === "en" ? "en" : "nb");
  }
  return languages;
}

/** The Document's summary points grouped by Section, in Document order. */
export async function listSummarySections(
  client: GenerationClient,
  documentId: string,
): Promise<SummarySectionView[]> {
  const { data, error } = await client
    .from("summary_points")
    .select(
      "id, generation_job_id, section_index, section_title, section_first_page, section_last_page, point_index, text, source_pages",
    )
    .eq("document_id", documentId)
    .order("section_index")
    .order("point_index");
  if (error) throw new Error(`listSummarySections failed: ${error.code}`);

  const rows = data ?? [];
  const languages = await jobLanguages(
    client,
    rows.map((row) => row.generation_job_id),
    "listSummarySections",
  );

  const sections: SummarySectionView[] = [];
  for (const row of rows) {
    let section = sections.at(-1);
    if (!section || section.index !== row.section_index) {
      section = {
        index: row.section_index,
        title: row.section_title,
        firstPage: row.section_first_page,
        lastPage: row.section_last_page,
        lang: languages.get(row.generation_job_id) ?? "nb",
        points: [],
      };
      sections.push(section);
    }
    section.points.push({ id: row.id, text: row.text, sourcePages: row.source_pages });
  }
  return sections;
}

/** The material kinds with their table, in AD-6 order. */
const MATERIAL_TABLES = [
  ["summaries", "summary_points"],
  ["key_concepts", "key_concepts"],
  ["flashcards", "flashcards"],
] as const;

export type StoredMaterialKind = (typeof MATERIAL_TABLES)[number][0];

/**
 * The material kinds that have rows for this Document, whichever job wrote
 * them, so existing material stays reachable while a newer job is queued,
 * running or failed (ids only; one row looked at per kind).
 */
export async function listMaterialKinds(
  client: GenerationClient,
  documentId: string,
): Promise<StoredMaterialKind[]> {
  const found = await Promise.all(
    MATERIAL_TABLES.map(async ([kind, table]) => {
      const { data, error } = await client
        .from(table)
        .select("id")
        .eq("document_id", documentId)
        .limit(1);
      if (error) throw new Error(`listMaterialKinds failed: ${error.code}`);
      return (data ?? []).length > 0 ? kind : null;
    }),
  );
  return found.filter((kind): kind is StoredMaterialKind => kind !== null);
}

/**
 * The flashcard and question counts written by one completed job, for the
 * completion message (Story 2.4). Both counts are filtered on the job, so a
 * newer job replacing the material cannot make them stale. Head counts
 * only: no rows are read, and for questions only the id column is named,
 * since the answer columns are not selectable by the authenticated role
 * (decision 1). Unlike the other reads here it does not throw: on a
 * database error it logs the ids and returns null, and the page shows the
 * generic completion text instead.
 */
export async function getMaterialCounts(
  client: GenerationClient,
  ids: { documentId: string; jobId: string; userId?: string },
): Promise<MaterialCounts | null> {
  const [flashcards, questions] = await Promise.all([
    client
      .from("flashcards")
      .select("id", { count: "exact", head: true })
      .eq("document_id", ids.documentId)
      .eq("generation_job_id", ids.jobId),
    client
      .from("questions")
      .select("id", { count: "exact", head: true })
      .eq("document_id", ids.documentId)
      .eq("generation_job_id", ids.jobId),
  ]);
  if (flashcards.error || questions.error) {
    console.info(
      JSON.stringify({
        event: "material_counts_failed",
        userId: ids.userId ?? null,
        documentId: ids.documentId,
        jobId: ids.jobId,
      }),
    );
    return null;
  }
  return { flashcards: flashcards.count ?? 0, questions: questions.count ?? 0 };
}

/** The Document's Key Concepts in stored order (first appearance). */
export async function listKeyConcepts(
  client: GenerationClient,
  documentId: string,
): Promise<KeyConceptView[]> {
  const { data, error } = await client
    .from("key_concepts")
    .select("id, generation_job_id, position, term, definition, source_pages")
    .eq("document_id", documentId)
    .order("position");
  if (error) throw new Error(`listKeyConcepts failed: ${error.code}`);
  const rows = data ?? [];
  const languages = await jobLanguages(
    client,
    rows.map((row) => row.generation_job_id),
    "listKeyConcepts",
  );
  return rows.map((row) => ({
    id: row.id,
    term: row.term,
    definition: row.definition,
    sourcePages: row.source_pages,
    lang: languages.get(row.generation_job_id) ?? "nb",
  }));
}

/** The Document's Flashcards in stored order. */
export async function listFlashcards(
  client: GenerationClient,
  documentId: string,
): Promise<FlashcardView[]> {
  const { data, error } = await client
    .from("flashcards")
    .select("id, generation_job_id, position, front, back, source_pages")
    .eq("document_id", documentId)
    .order("position");
  if (error) throw new Error(`listFlashcards failed: ${error.code}`);
  const rows = data ?? [];
  const languages = await jobLanguages(
    client,
    rows.map((row) => row.generation_job_id),
    "listFlashcards",
  );
  return rows.map((row) => ({
    id: row.id,
    front: row.front,
    back: row.back,
    sourcePages: row.source_pages,
    lang: languages.get(row.generation_job_id) ?? "nb",
  }));
}
