import { canGround } from "@/lib/ai/grounding";
import { isStaleJob } from "./cap";
import type { GenerationClient } from "./start";
import type { GroundingSummary, MaterialCounts } from "./steps";

// Reads for the Document page and the material pages. They take the
// caller's user-session client, so RLS limits them to the caller's own
// rows. Never pass the admin client here. They throw on a database error;
// pages let the error boundary handle it (except getMaterialCounts and
// getGroundingSummary, which log and return null).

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
  /** Confirmed retries after an edit conflict (Story 5.1 review H1). */
  conflict_retry_count: number;
};

/** The Output Language of the job that wrote an item. */
export type ContentLanguage = "nb" | "en";

/** An item's verification_status (AD-8). */
export type VerificationStatus = "pending" | "verified" | "unverified";

/**
 * The verification fields of one item (Story 2.5). `jobEnded` comes from
 * the job that wrote it (completed, failed or stale), not from the item.
 */
export type VerificationView = {
  verificationStatus: VerificationStatus;
  unverifiedReason: string | null;
  editedByUser: boolean;
  jobEnded: boolean;
};

export type SummaryPointView = VerificationView & {
  id: string;
  text: string;
  sourcePages: number[];
};

export type SummarySectionView = {
  index: number;
  title: string;
  firstPage: number;
  lastPage: number;
  /** The Output Language of the job that wrote the points. */
  lang: ContentLanguage;
  points: SummaryPointView[];
};

export type KeyConceptView = VerificationView & {
  id: string;
  term: string;
  definition: string;
  sourcePages: number[];
  lang: ContentLanguage;
};

export type FlashcardView = VerificationView & {
  id: string;
  front: string;
  back: string;
  sourcePages: number[];
  lang: ContentLanguage;
};

/** The two Question types a quiz takes (Story 3.3: both in one attempt). */
export type QuizQuestionType = "multiple_choice" | "short_answer";

const QUIZ_QUESTION_TYPES: QuizQuestionType[] = ["multiple_choice", "short_answer"];

/**
 * A Question as the quiz shows it before it is answered (Story 3.2,
 * Decision 5; Story 3.3, Decision 10): never the answer key (correct_option,
 * explanation, model_answer), the source pages or the unverified reason.
 * Those come only from the answer RPCs, for the answered Question.
 * `unverifiedReason` is therefore always null here, and `options` is empty
 * for a short-answer Question.
 */
export type QuizQuestionView = VerificationView & {
  id: string;
  type: QuizQuestionType;
  question: string;
  options: string[];
  lang: ContentLanguage;
};

function toVerificationStatus(value: string): VerificationStatus {
  return value === "verified" || value === "unverified" ? value : "pending";
}

/**
 * The verification fields of a row, with its job's ended flag. Also used by
 * the Weak Point list (Story 3.4), which shows the same badge.
 */
export function verificationOf(
  row: {
    generation_job_id: string;
    verification_status: string;
    unverified_reason: string | null;
    edited_by_user: boolean;
  },
  jobs: Map<string, JobInfo>,
): VerificationView {
  return {
    verificationStatus: toVerificationStatus(row.verification_status),
    unverifiedReason: row.unverified_reason,
    editedByUser: row.edited_by_user,
    // A job that is not found (cannot happen: same owner) counts as ended.
    jobEnded: jobs.get(row.generation_job_id)?.ended ?? true,
  };
}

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
      "id, status, failure_reason, failure_code, heartbeat_at, created_at, steps_done, planned_steps, retry_count, conflict_retry_count",
    )
    .eq("document_id", documentId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`getLatestJob failed: ${error.code}`);
  if (!data) return null;
  return { ...data, status: toJobStatus(data.status) };
}

/** What the item lists need from the job that wrote an item. */
export type JobInfo ={ lang: ContentLanguage; ended: boolean };

/** How many ids go into one `in` filter (the ids travel in the URL). */
export const IDS_PER_REQUEST = 100;

/**
 * The Output Language of each job that wrote the items (not the Document's
 * current settings) and whether the job has ended (completed, failed, or a
 * queued/running job that is stale), for the badge state (Story 2.5). One
 * read per IDS_PER_REQUEST distinct job ids (Story 5.2 review E5: a
 * weak-points quiz over many Documents must not build an over-long URL).
 * Also used by the Weak Point list (Story 3.4).
 */
export async function jobInfos(
  client: GenerationClient,
  jobIds: readonly string[],
  what: string,
): Promise<Map<string, JobInfo>> {
  const infos = new Map<string, JobInfo>();
  const unique = [...new Set(jobIds)];
  if (unique.length === 0) return infos;
  const rows = [];
  for (let start = 0; start < unique.length; start += IDS_PER_REQUEST) {
    const jobs = await client
      .from("generation_jobs")
      .select("id, output_language, status, heartbeat_at")
      .in("id", unique.slice(start, start + IDS_PER_REQUEST));
    if (jobs.error) throw new Error(`${what} failed: ${jobs.error.code}`);
    rows.push(...(jobs.data ?? []));
  }
  const now = new Date();
  for (const job of rows) {
    infos.set(job.id, {
      lang: job.output_language === "en" ? "en" : "nb",
      ended:
        (job.status !== "queued" && job.status !== "running") || isStaleJob(job, now),
    });
  }
  return infos;
}

/** The Document's summary points grouped by Section, in Document order. */
export async function listSummarySections(
  client: GenerationClient,
  documentId: string,
): Promise<SummarySectionView[]> {
  const { data, error } = await client
    .from("summary_points")
    .select(
      "id, generation_job_id, section_index, section_title, section_first_page, section_last_page, point_index, text, source_pages, verification_status, unverified_reason, edited_by_user",
    )
    .eq("document_id", documentId)
    .order("section_index")
    .order("point_index");
  if (error) throw new Error(`listSummarySections failed: ${error.code}`);

  const rows = data ?? [];
  const jobs = await jobInfos(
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
        lang: jobs.get(row.generation_job_id)?.lang ?? "nb",
        points: [],
      };
      sections.push(section);
    }
    section.points.push({
      id: row.id,
      text: row.text,
      sourcePages: row.source_pages,
      ...verificationOf(row, jobs),
    });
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
    .select(
      "id, generation_job_id, position, term, definition, source_pages, verification_status, unverified_reason, edited_by_user",
    )
    .eq("document_id", documentId)
    .order("position");
  if (error) throw new Error(`listKeyConcepts failed: ${error.code}`);
  const rows = data ?? [];
  const jobs = await jobInfos(
    client,
    rows.map((row) => row.generation_job_id),
    "listKeyConcepts",
  );
  return rows.map((row) => ({
    id: row.id,
    term: row.term,
    definition: row.definition,
    sourcePages: row.source_pages,
    lang: jobs.get(row.generation_job_id)?.lang ?? "nb",
    ...verificationOf(row, jobs),
  }));
}

/** The Document's Flashcards in stored order. */
export async function listFlashcards(
  client: GenerationClient,
  documentId: string,
): Promise<FlashcardView[]> {
  const { data, error } = await client
    .from("flashcards")
    .select(
      "id, generation_job_id, position, front, back, source_pages, verification_status, unverified_reason, edited_by_user",
    )
    .eq("document_id", documentId)
    .order("position");
  if (error) throw new Error(`listFlashcards failed: ${error.code}`);
  const rows = data ?? [];
  const jobs = await jobInfos(
    client,
    rows.map((row) => row.generation_job_id),
    "listFlashcards",
  );
  return rows.map((row) => ({
    id: row.id,
    front: row.front,
    back: row.back,
    sourcePages: row.source_pages,
    lang: jobs.get(row.generation_job_id)?.lang ?? "nb",
    ...verificationOf(row, jobs),
  }));
}

/**
 * The Document's multiple-choice and short-answer Questions in stored
 * (position) order, for the quiz (Story 3.2, Decisions 4 and 5; Story 3.3,
 * Decision 10: both types in one attempt). Only columns that cannot give
 * the answer away are named: no source_pages and no unverified_reason (both
 * shown only in the feedback, from the answer RPCs), and never the answer
 * columns.
 */
export async function listQuizQuestions(
  client: GenerationClient,
  documentId: string,
): Promise<QuizQuestionView[]> {
  const { data, error } = await client
    .from("questions")
    .select("id, generation_job_id, position, type, question, options, verification_status, edited_by_user")
    .eq("document_id", documentId)
    .in("type", QUIZ_QUESTION_TYPES)
    .order("position");
  if (error) throw new Error(`listQuizQuestions failed: ${error.code}`);
  const rows = data ?? [];
  const jobs = await jobInfos(
    client,
    rows.map((row) => row.generation_job_id),
    "listQuizQuestions",
  );
  return rows.map((row) => ({
    id: row.id,
    type: row.type === "short_answer" ? "short_answer" : "multiple_choice",
    question: row.question,
    options: row.type === "short_answer" ? [] : (row.options ?? []),
    lang: jobs.get(row.generation_job_id)?.lang ?? "nb",
    // unverified_reason is not read before an answer (Decision 5).
    ...verificationOf({ ...row, unverified_reason: null }, jobs),
  }));
}

/** The Document a Question belongs to, as the weak-points quiz needs it (Story 5.2). */
export type QuizQuestionDocument = {
  id: string;
  fileName: string;
  pageCount: number | null;
  detectedLanguage: string | null;
};

/**
 * A quiz Question with its own Document (Story 5.2, spec decision 7: the
 * weak-points quiz mixes Documents, so the source chip names the Document
 * and the source view opens that Document).
 */
export type QuizQuestionWithDocument = QuizQuestionView & { document: QuizQuestionDocument };

/** The columns listQuizQuestionsByIds names: listQuizQuestions' plus the Document. */
export const QUIZ_QUESTIONS_BY_IDS_SELECT =
  "id, generation_job_id, document_id, type, question, options, verification_status, edited_by_user, documents(id, file_name, page_count, detected_language)";

/**
 * The caller's quiz Questions with these ids, each with its Document, for
 * the weak-points quiz (Story 5.2, spec decisions 6 and 10). The same
 * columns as listQuizQuestions (never the answer key, the source pages or
 * the unverified reason) plus the Document's id, name, page count and
 * language. Read in chunks of IDS_PER_REQUEST ids (so never more rows than
 * PostgREST's max_rows per request); the order is the caller's (it keeps
 * the snapshot's position order). An id without a row (deleted meanwhile,
 * or not the caller's: RLS) is left out.
 */
export async function listQuizQuestionsByIds(
  client: GenerationClient,
  ids: readonly string[],
): Promise<QuizQuestionWithDocument[]> {
  const unique = [...new Set(ids)];
  const rows = [];
  for (let start = 0; start < unique.length; start += IDS_PER_REQUEST) {
    const { data, error } = await client
      .from("questions")
      .select(QUIZ_QUESTIONS_BY_IDS_SELECT)
      .in("id", unique.slice(start, start + IDS_PER_REQUEST))
      .in("type", QUIZ_QUESTION_TYPES);
    if (error) throw new Error(`listQuizQuestionsByIds failed: ${error.code}`);
    rows.push(...(data ?? []));
  }
  const jobs = await jobInfos(
    client,
    rows.map((row) => row.generation_job_id),
    "listQuizQuestionsByIds",
  );
  const byId = new Map<string, QuizQuestionWithDocument>();
  for (const row of rows) {
    byId.set(row.id, {
      id: row.id,
      type: row.type === "short_answer" ? "short_answer" : "multiple_choice",
      question: row.question,
      options: row.type === "short_answer" ? [] : (row.options ?? []),
      lang: jobs.get(row.generation_job_id)?.lang ?? "nb",
      // unverified_reason is not read before an answer (Story 3.2 Decision 5).
      ...verificationOf({ ...row, unverified_reason: null }, jobs),
      document: {
        id: row.documents?.id ?? row.document_id,
        fileName: row.documents?.file_name ?? "",
        pageCount: row.documents?.page_count ?? null,
        detectedLanguage: row.documents?.detected_language ?? null,
      },
    });
  }
  return ids.flatMap((id) => {
    const question = byId.get(id);
    return question ? [question] : [];
  });
}

/**
 * A Question as the Questions list shows it (Story 4.1 + 4.2, spec-4
 * decision 9): the text and the badge only. Like QuizQuestionView it never
 * carries the answer key, the options, the source pages or the unverified
 * reason (`unverifiedReason` is always null); the edit dialog loads those
 * itself. `hasAnswers`: the Question has at least one stored answer, so
 * "Rediger" is disabled (decision 12).
 */
export type QuestionListView = VerificationView & {
  id: string;
  type: QuizQuestionType;
  question: string;
  lang: ContentLanguage;
  hasAnswers: boolean;
};

/** The columns listQuestions names: none that gives the answer away. */
export const QUESTION_LIST_SELECT =
  "id, generation_job_id, position, type, question, verification_status, edited_by_user";

/**
 * The embedded count of each Question's answers (review B1/E4): one number
 * per Question row, so the read stays bounded by the Question count (never
 * one row per answer, which grew with every attempt and could be cut by
 * PostgREST's max_rows). Names no answer column.
 */
export const QUESTION_ANSWER_COUNT = "answers:question_answers(count)";

/**
 * The Document's Questions (both types) in stored order for the Questions
 * list, each with the embedded count of its answers: hasAnswers is a count
 * above zero.
 */
export async function listQuestions(
  client: GenerationClient,
  documentId: string,
): Promise<QuestionListView[]> {
  const { data, error } = await client
    .from("questions")
    .select(`${QUESTION_LIST_SELECT}, ${QUESTION_ANSWER_COUNT}`)
    .eq("document_id", documentId)
    .order("position");
  if (error) throw new Error(`listQuestions failed: ${error.code}`);
  const rows = data ?? [];
  const jobs = await jobInfos(
    client,
    rows.map((row) => row.generation_job_id),
    "listQuestions",
  );
  return rows.map(({ answers, ...row }) => ({
    id: row.id,
    type: row.type === "short_answer" ? "short_answer" : "multiple_choice",
    question: row.question,
    lang: jobs.get(row.generation_job_id)?.lang ?? "nb",
    hasAnswers: (answers[0]?.count ?? 0) > 0,
    // unverified_reason is not read for the list (decision 9).
    ...verificationOf({ ...row, unverified_reason: null }, jobs),
  }));
}

/**
 * How many quiz Questions (multiple choice or short answer) the Document
 * has now, for "Ta quiz" on the Document page and the startQuiz guard
 * (Story 3.2, Decision 3; Story 3.3, Decision 10). A head count on the id
 * column only; throws on a database error like the other page reads.
 */
export async function countQuizQuestions(
  client: GenerationClient,
  documentId: string,
): Promise<number> {
  const { count, error } = await client
    .from("questions")
    .select("id", { count: "exact", head: true })
    .eq("document_id", documentId)
    .in("type", QUIZ_QUESTION_TYPES);
  if (error) throw new Error(`countQuizQuestions failed: ${error.code}`);
  return count ?? 0;
}

/** The four material tables, for the unverified count (Story 2.5). */
const GROUNDED_TABLES = ["summary_points", "key_concepts", "flashcards", "questions"] as const;

/**
 * How many of one job's items grounding marked unverified, across the four
 * material tables (Story 2.5), for the combined completion sentence. Head
 * counts only, filtered on the job; for questions only the id column is
 * named (the answer columns are not selectable). null when the language
 * gate skipped grounding for this job (its Output Language differs from the
 * Document's detected language, decision 4), and, like getMaterialCounts,
 * null after logging the ids on a database error (never throws).
 */
export async function getGroundingSummary(
  client: GenerationClient,
  ids: { documentId: string; jobId: string; userId?: string },
): Promise<GroundingSummary | null> {
  const failed = () => {
    console.info(
      JSON.stringify({
        event: "grounding_summary_failed",
        userId: ids.userId ?? null,
        documentId: ids.documentId,
        jobId: ids.jobId,
      }),
    );
    return null;
  };
  const [job, document] = await Promise.all([
    client
      .from("generation_jobs")
      .select("output_language")
      .eq("id", ids.jobId)
      .eq("document_id", ids.documentId)
      .maybeSingle(),
    client
      .from("documents")
      .select("detected_language")
      .eq("id", ids.documentId)
      .maybeSingle(),
  ]);
  if (job.error || document.error || !job.data || !document.data) return failed();
  if (!canGround(job.data.output_language, document.data.detected_language)) return null;

  const counts = await Promise.all(
    GROUNDED_TABLES.map((table) =>
      client
        .from(table)
        .select("id", { count: "exact", head: true })
        .eq("document_id", ids.documentId)
        .eq("generation_job_id", ids.jobId)
        .eq("verification_status", "unverified"),
    ),
  );
  if (counts.some((result) => result.error)) return failed();
  return {
    unverified: counts.reduce((sum, result) => sum + (result.count ?? 0), 0),
  };
}
