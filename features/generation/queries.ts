import type { GenerationClient } from "./start";

// Reads for the Document page. They take the caller's user-session client,
// so RLS limits them to the caller's own rows. Never pass the admin client
// here. They throw on a database error; pages let the error boundary
// handle it.

export type JobStatus = (typeof JOB_STATUSES)[number];

export type GenerationJob = {
  id: string;
  status: JobStatus;
  failure_reason: string | null;
  heartbeat_at: string;
  steps_done: string[];
  created_at: string;
  retry_count: number;
};

export type SummarySectionView = {
  index: number;
  title: string;
  firstPage: number;
  lastPage: number;
  /** The Output Language of the job that wrote the points. */
  lang: "nb" | "en";
  points: { id: string; text: string; sourcePages: number[] }[];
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
    .select("id, status, failure_reason, heartbeat_at, created_at, steps_done, retry_count")
    .eq("document_id", documentId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`getLatestJob failed: ${error.code}`);
  if (!data) return null;
  return { ...data, status: toJobStatus(data.status) };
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

  // The language comes from the job that wrote the points, not from the
  // Document's current settings.
  const jobIds = [...new Set((data ?? []).map((row) => row.generation_job_id))];
  const languages = new Map<string, "nb" | "en">();
  if (jobIds.length > 0) {
    const jobs = await client
      .from("generation_jobs")
      .select("id, output_language")
      .in("id", jobIds);
    if (jobs.error) throw new Error(`listSummarySections failed: ${jobs.error.code}`);
    for (const job of jobs.data ?? []) {
      languages.set(job.id, job.output_language === "en" ? "en" : "nb");
    }
  }

  const sections: SummarySectionView[] = [];
  for (const row of data ?? []) {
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
