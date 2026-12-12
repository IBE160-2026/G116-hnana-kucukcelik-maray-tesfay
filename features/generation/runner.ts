import {
  DETAIL_LEVELS,
  OUTPUT_LANGUAGES,
  canGround,
  generateFlashcards,
  generateKeyConcepts,
  generateQuiz,
  generateSummaries,
  groundItems,
  type AiCallContext,
  type AiFailureReason,
  type DetailLevel,
  type DocumentPageText,
  type GroundingItem,
  type GroundingVerdict,
  type OutputLanguage,
} from "@/lib/ai";
import { createAdminClient, type AdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";
import { logEvent } from "./start";
import {
  REASON_EDIT_CONFLICT,
  REASON_GENERIC,
  REASON_SAVE_FAILED,
  REASON_TIME_BUDGET,
  reasonText,
  type FailureCode,
} from "./messages";
import { orderedSteps, type MaterialStep } from "./steps";

// The job runner (AD-6). Runs in after() once startGeneration or
// retryGeneration has answered, so there is no user session: it is the only
// code that uses the admin client (AD-3). It reads user_id from the
// generation_jobs row and stamps it on every row it writes (ai_calls through
// lib/ai, material through replace_material). The job goes queued → running
// → completed | failed; it never stays running after an error this code can
// catch. It runs the job's planned_steps (frozen on the row when the job was
// created, Story 2.3) in the canonical AD-6 order; steps already in
// steps_done are skipped, so a retried job resumes at its first unfinished
// step. Every failure writes failure_code with failure_reason: time_budget
// for the two time-budget stops, edit_conflict when an item of the step's
// kind was edited after the job's edit_baseline_at (Story 5.1: a pre-check
// before the Claude call, and AS104 from replace_material), error for
// everything else. The last step, grounding (Story 2.5), makes no Claude
// call: it updates the verification columns of the job's material directly
// and appends its own steps_done.

/** The function's time budget (maxDuration of /documents/[documentId]). */
export const FUNCTION_BUDGET_MS = 300_000;
/** No step is started with less than this left (AD-6). */
export const MIN_TIME_FOR_STEP_MS = 90_000;
/** No Claude call is started with less than this left. */
export const MIN_TIME_FOR_CALL_MS = 90_000;
/**
 * The grounding step makes no network call and takes well under a second,
 * so it has its own, much smaller guard in place of MIN_TIME_FOR_STEP_MS
 * (Story 2.5).
 */
export const MIN_TIME_FOR_GROUNDING_MS = 5_000;
/** Ids per conditional grounding update (keeps the request URL short). */
const GROUNDING_UPDATE_CHUNK = 100;
/** Grounding updates of one kind that run at the same time. */
const GROUNDING_UPDATE_CONCURRENCY = 4;

export type RunOptions = {
  /** When the request started (Date.now()), for the time budget. */
  startedAt: number;
  db?: AdminClient;
  /** The summaries call (tests pass a mock). */
  generate?: typeof generateSummaries;
  generateKeyConcepts?: typeof generateKeyConcepts;
  generateFlashcards?: typeof generateFlashcards;
  generateQuiz?: typeof generateQuiz;
  now?: () => number;
};

type Ids = { userId: string; documentId: string; jobId: string };

type LoadedDocument = {
  pages: DocumentPageText[];
  pageCount: number;
  /** documents.detected_language ('nb' | 'en' | null), for grounding. */
  detectedLanguage: string | null;
};

type StepContext = {
  db: AdminClient;
  ids: Ids;
  detailLevel: DetailLevel;
  outputLanguage: OutputLanguage;
  /**
   * generation_jobs.edit_baseline_at (Story 5.1): a row of a step's kind
   * with edited_at after it was edited after the job (or its last confirmed
   * retry). null when unknown (the pre-check is then skipped;
   * replace_material still guards).
   */
  editBaselineAt: string | null;
  deadline: number;
  now: () => number;
  generate: typeof generateSummaries;
  generateKeyConcepts: typeof generateKeyConcepts;
  generateFlashcards: typeof generateFlashcards;
  generateQuiz: typeof generateQuiz;
  /** The Document's pages, read once by the first step that needs them. */
  document?: LoadedDocument;
};

/** ok: saved; failed: end the job with the reason; cancelled: stop silently. */
type StepResult =
  | { kind: "ok" }
  | { kind: "failed"; reason: string; code: FailureCode }
  | { kind: "cancelled" };

/** What one step's Claude call returns (rows for replace_material). */
type StepCallResult =
  | { ok: true; rows: Json }
  | { ok: false; reason: AiFailureReason; timeoutShortened?: boolean };

type StepCall = (
  ctx: StepContext,
  document: LoadedDocument,
  aiCtx: AiCallContext,
) => Promise<StepCallResult>;

function isDetailLevel(value: string): value is DetailLevel {
  return DETAIL_LEVELS.some((level) => level === value);
}
function isOutputLanguage(value: string): value is OutputLanguage {
  return OUTPUT_LANGUAGES.some((language) => language === value);
}

/** The Document's pages and page count; null if it is gone. */
async function loadDocument(ctx: StepContext): Promise<LoadedDocument | null> {
  if (ctx.document) return ctx.document;
  const { db, ids } = ctx;
  const pages = await db
    .from("document_pages")
    .select("page_number, text")
    .eq("document_id", ids.documentId)
    .eq("user_id", ids.userId)
    .order("page_number");
  if (pages.error) throw new Error(`pages read failed: ${pages.error.code}`);
  const document = await db
    .from("documents")
    .select("page_count, detected_language")
    .eq("id", ids.documentId)
    .eq("user_id", ids.userId)
    .maybeSingle();
  if (document.error) throw new Error(`document read failed: ${document.error.code}`);
  if (!document.data) return null;
  ctx.document = {
    pages: pages.data ?? [],
    pageCount: document.data.page_count ?? 0,
    detectedLanguage: document.data.detected_language ?? null,
  };
  return ctx.document;
}

// Every step reads the Document's page text (AD-5), not earlier material.
const STEP_CALLS: Partial<Record<MaterialStep, StepCall>> = {
  summaries: (ctx, document, aiCtx) =>
    ctx.generate(
      {
        pages: document.pages,
        pageCount: document.pageCount,
        detailLevel: ctx.detailLevel,
        outputLanguage: ctx.outputLanguage,
      },
      aiCtx,
    ),
  // Detail Level applies to summaries only.
  key_concepts: (ctx, document, aiCtx) =>
    ctx.generateKeyConcepts(
      {
        pages: document.pages,
        pageCount: document.pageCount,
        outputLanguage: ctx.outputLanguage,
      },
      aiCtx,
    ),
  flashcards: (ctx, document, aiCtx) =>
    ctx.generateFlashcards(
      {
        pages: document.pages,
        pageCount: document.pageCount,
        outputLanguage: ctx.outputLanguage,
      },
      aiCtx,
    ),
  quiz: (ctx, document, aiCtx) =>
    ctx.generateQuiz(
      {
        pages: document.pages,
        pageCount: document.pageCount,
        outputLanguage: ctx.outputLanguage,
      },
      aiCtx,
    ),
};

// ---- Grounding (Story 2.5, AD-8) -------------------------------------------

/** The four material tables grounding checks, in AD-6 order. */
const GROUNDING_TABLES = ["summary_points", "key_concepts", "flashcards", "questions"] as const;
type GroundingTable = (typeof GROUNDING_TABLES)[number];

/** A grounding read or write failed; the step fails with REASON_SAVE_FAILED. */
class GroundingWriteError extends Error {}

/**
 * The job's still-pending, never-edited rows of one table, as the text a
 * student reads for that kind. For questions only the question text is
 * read, never correct_option, explanation or model_answer (decision 2).
 */
async function readPendingItems(
  ctx: StepContext,
  table: GroundingTable,
): Promise<GroundingItem[]> {
  const { db, ids } = ctx;
  switch (table) {
    case "summary_points": {
      const { data, error } = await db
        .from("summary_points")
        .select("id, text, source_pages")
        .eq("generation_job_id", ids.jobId)
        .eq("user_id", ids.userId)
        .eq("verification_status", "pending")
        .eq("edited_by_user", false);
      if (error) throw new GroundingWriteError(error.code);
      return (data ?? []).map((row) => ({
        id: row.id,
        text: row.text,
        sourcePages: row.source_pages,
      }));
    }
    case "key_concepts": {
      const { data, error } = await db
        .from("key_concepts")
        .select("id, term, definition, source_pages")
        .eq("generation_job_id", ids.jobId)
        .eq("user_id", ids.userId)
        .eq("verification_status", "pending")
        .eq("edited_by_user", false);
      if (error) throw new GroundingWriteError(error.code);
      return (data ?? []).map((row) => ({
        id: row.id,
        text: `${row.term}. ${row.definition}`,
        sourcePages: row.source_pages,
      }));
    }
    case "flashcards": {
      const { data, error } = await db
        .from("flashcards")
        .select("id, front, back, source_pages")
        .eq("generation_job_id", ids.jobId)
        .eq("user_id", ids.userId)
        .eq("verification_status", "pending")
        .eq("edited_by_user", false);
      if (error) throw new GroundingWriteError(error.code);
      return (data ?? []).map((row) => ({
        id: row.id,
        text: `${row.front} ${row.back}`,
        sourcePages: row.source_pages,
      }));
    }
    case "questions": {
      // Decision 2: id, question and source_pages only.
      const { data, error } = await db
        .from("questions")
        .select("id, question, source_pages")
        .eq("generation_job_id", ids.jobId)
        .eq("user_id", ids.userId)
        .eq("verification_status", "pending")
        .eq("edited_by_user", false);
      if (error) throw new GroundingWriteError(error.code);
      return (data ?? []).map((row) => ({
        id: row.id,
        text: row.question,
        sourcePages: row.source_pages,
      }));
    }
  }
}

function chunks<T>(values: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size));
  return out;
}

/**
 * Writes the verdicts in batches: one update for the verified ids, one per
 * distinct reason for the unverified ones. Every update matches only rows
 * that are still pending and not edited, so a row a student edited after
 * the read is left alone (AD-11). Returns how many rows were written as
 * verified and as unverified.
 */
async function writeVerdicts(
  ctx: StepContext,
  table: GroundingTable,
  verdicts: readonly GroundingVerdict[],
): Promise<{ written: number; flagged: number }> {
  const { db, ids } = ctx;
  const groups = new Map<string | null, string[]>();
  for (const verdict of verdicts) {
    const key = verdict.status === "verified" ? null : (verdict.reason ?? "");
    const group = groups.get(key) ?? [];
    group.push(verdict.id);
    groups.set(key, group);
  }
  const updates: { reason: string | null; chunk: string[] }[] = [];
  for (const [reason, groupIds] of groups) {
    for (const chunk of chunks(groupIds, GROUNDING_UPDATE_CHUNK)) updates.push({ reason, chunk });
  }
  const writeOne = async ({ reason, chunk }: { reason: string | null; chunk: string[] }) => {
    const { data, error } = await db
      .from(table)
      .update(
        reason === null
          ? { verification_status: "verified", unverified_reason: null }
          : { verification_status: "unverified", unverified_reason: reason },
      )
      .in("id", chunk)
      .eq("generation_job_id", ids.jobId)
      .eq("user_id", ids.userId)
      .eq("verification_status", "pending")
      .eq("edited_by_user", false)
      .select("id");
    if (error) throw new GroundingWriteError(error.code);
    return { flagged: reason !== null, count: (data ?? []).length };
  };
  let written = 0;
  let flagged = 0;
  // Each group's update is independent: run them a few at a time, so a job
  // with many distinct page sets does not need one round trip after another.
  for (const batch of chunks(updates, GROUNDING_UPDATE_CONCURRENCY)) {
    for (const result of await Promise.all(batch.map(writeOne))) {
      written += result.count;
      if (result.flagged) flagged += result.count;
    }
  }
  return { written, flagged };
}

/** How many of a job's items grounding has checked, and how many it flagged. */
export type GroundingCounts = { checked: number; flagged: number };

/**
 * Story 7.3 (spec 7.3 §5.2): the job's grounded rows, counted in the
 * database after the verdicts are written: verified + unverified (checked)
 * and unverified (flagged), over the four tables. Read from the rows, not
 * summed in memory, so a job resumed after a failed grounding step also
 * counts the rows an earlier attempt wrote. Rows a student edited before
 * grounding stay pending and are not counted.
 */
async function countGroundedItems(ctx: StepContext): Promise<GroundingCounts> {
  const { db, ids } = ctx;
  const countOf = async (table: GroundingTable, status: "verified" | "unverified") => {
    const { count, error } = await db
      .from(table)
      .select("id", { count: "exact", head: true })
      .eq("generation_job_id", ids.jobId)
      .eq("user_id", ids.userId)
      .eq("verification_status", status);
    if (error) throw new GroundingWriteError(error.code);
    // Story 7.3 review (E3): a missing count is a failure, never 0; the
    // counts are written once and could not be corrected afterwards.
    if (count === null || count === undefined) throw new GroundingWriteError("count_missing");
    return count;
  };
  const verified = await Promise.all(GROUNDING_TABLES.map((table) => countOf(table, "verified")));
  const unverified = await Promise.all(GROUNDING_TABLES.map((table) => countOf(table, "unverified")));
  const flagged = unverified.reduce((sum, n) => sum + n, 0);
  return { checked: verified.reduce((sum, n) => sum + n, 0) + flagged, flagged };
}

/**
 * Appends "grounding" to steps_done once (it bypasses replace_material,
 * which does this for the other kinds), only while the job is running.
 * With counts (Story 7.3) the same UPDATE also stores the grounding counts,
 * so they are written exactly once, together with the step; gated grounding
 * passes null and the columns stay NULL ("not checked").
 * false: the job is gone or no longer running.
 */
async function markGroundingDone(ctx: StepContext, counts: GroundingCounts | null): Promise<boolean> {
  const { db, ids } = ctx;
  const current = await db
    .from("generation_jobs")
    .select("status, steps_done")
    .eq("id", ids.jobId)
    .maybeSingle();
  if (current.error) throw new GroundingWriteError(current.error.code);
  if (!current.data || current.data.status !== "running") return false;
  if (current.data.steps_done.includes("grounding")) return true;
  const updated = await db
    .from("generation_jobs")
    .update({
      steps_done: [...current.data.steps_done, "grounding"],
      ...(counts ? { grounded_checked_count: counts.checked, grounded_flagged_count: counts.flagged } : {}),
    })
    .eq("id", ids.jobId)
    .eq("status", "running")
    .select("id");
  if (updated.error) throw new GroundingWriteError(updated.error.code);
  return (updated.data ?? []).length > 0;
}

/**
 * The grounding step (FR19, AD-8): no Claude call. For each material kind,
 * unless the job's Output Language differs from the Document's detected
 * language (decision 4: the items then stay pending), the job's pending,
 * unedited rows are compared with the text of their own source pages and
 * marked verified or unverified. Then steps_done gains "grounding" and the
 * share of flagged items is logged (ids and counts only).
 * Story 7.3: the counts come from the job's rows after the writes
 * (countGroundedItems) and are stored on the job in the same UPDATE as the
 * step; gated grounding stores none.
 */
async function runGroundingStep(
  ctx: StepContext,
  document: LoadedDocument,
): Promise<StepResult> {
  const { ids } = ctx;
  const gated = !canGround(ctx.outputLanguage, document.detectedLanguage);
  let counts: GroundingCounts | null = null;
  try {
    if (!gated) {
      for (const table of GROUNDING_TABLES) {
        const items = await readPendingItems(ctx, table);
        if (items.length === 0) continue;
        const verdicts = groundItems(items, document.pages, ctx.outputLanguage);
        await writeVerdicts(ctx, table, verdicts);
      }
      counts = await countGroundedItems(ctx);
    }
    if (!(await markGroundingDone(ctx, counts))) return { kind: "cancelled" };
  } catch (error) {
    if (!(error instanceof GroundingWriteError)) throw error;
    logEvent("job_save_failed", { ...ids, step: "grounding" });
    return { kind: "failed", reason: REASON_SAVE_FAILED, code: "error" };
  }
  if (gated || counts === null) {
    logEvent("grounding_skipped_language", ids);
  } else {
    const { checked: total, flagged } = counts;
    console.info(
      JSON.stringify({
        event: "grounding_flagged_share",
        ...ids,
        total,
        flagged,
        share: total === 0 ? 0 : Math.round((flagged / total) * 1000) / 1000,
      }),
    );
  }
  return { kind: "ok" };
}

/** Story 5.1 (AD-11): a step's kind was edited after the job's baseline. */
const EDIT_CONFLICT: StepResult = {
  kind: "failed",
  reason: REASON_EDIT_CONFLICT,
  code: "edit_conflict",
};

/** The material table of each kind a step writes. */
const KIND_TABLES: Partial<Record<MaterialStep, GroundingTable>> = {
  summaries: "summary_points",
  key_concepts: "key_concepts",
  flashcards: "flashcards",
  quiz: "questions",
};

/**
 * The cheap pre-check before a step's Claude call (Story 5.1 decision 6):
 * does the Document have a row of this kind edited after the job's edit
 * baseline? No lock; replace_material repeats the check under row locks and
 * is the authoritative one. A failed read is logged and treated as "no"
 * (replace_material still refuses a real conflict).
 */
async function editedSinceBaseline(ctx: StepContext, step: MaterialStep): Promise<boolean> {
  const table = KIND_TABLES[step];
  if (!table || !ctx.editBaselineAt) return false;
  const { count, error } = await ctx.db
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq("document_id", ctx.ids.documentId)
    .eq("user_id", ctx.ids.userId)
    .gt("edited_at", ctx.editBaselineAt);
  if (error || count === null) {
    logEvent("job_edit_precheck_failed", { ...ctx.ids, step });
    return false;
  }
  return count > 0;
}

/** One step: read the Document, one Claude call, one replace_material. */
async function runStep(step: MaterialStep, ctx: StepContext): Promise<StepResult> {
  const { db, ids } = ctx;
  if (step === "grounding") {
    let document: LoadedDocument | null;
    try {
      document = await loadDocument(ctx);
    } catch {
      logEvent("job_save_failed", { ...ids, step });
      return { kind: "failed", reason: REASON_SAVE_FAILED, code: "error" };
    }
    // Deleted meanwhile; the cascade removes the job too.
    if (!document) return { kind: "cancelled" };
    return runGroundingStep(ctx, document);
  }
  const call = STEP_CALLS[step];
  // A planned step this code cannot run (a later story's kind).
  if (!call) {
    logEvent("job_step_unsupported", { ...ids, step });
    return { kind: "failed", reason: REASON_GENERIC, code: "error" };
  }

  const document = await loadDocument(ctx);
  if (!document) {
    // Deleted meanwhile; the cascade removes the job too.
    return { kind: "cancelled" };
  }
  if (document.pageCount === 0 || document.pages.length === 0) {
    return { kind: "failed", reason: REASON_GENERIC, code: "error" };
  }

  // Story 5.1: an edit after the baseline would make replace_material
  // refuse (AS104); find it before the Claude call is paid for.
  if (await editedSinceBaseline(ctx, step)) {
    logEvent("job_edit_conflict", { ...ids, step });
    return EDIT_CONFLICT;
  }

  // Story 2.1's guard right before the call.
  if (ctx.deadline - ctx.now() < MIN_TIME_FOR_CALL_MS) {
    return { kind: "failed", reason: REASON_TIME_BUDGET, code: "time_budget" };
  }
  const result = await call(ctx, document, { ...ids, db, deadline: ctx.deadline });
  if (!result.ok) {
    // A timeout the budget forced (the call's timeout was shortened to the
    // time left) is a time-budget stop: it does not use up a retry. The
    // reason text stays the timeout text.
    const code: FailureCode =
      result.reason === "timeout" && result.timeoutShortened ? "time_budget" : "error";
    return { kind: "failed", reason: reasonText(result.reason), code };
  }

  // One transaction; on error the old rows of this kind stay.
  const saved = await db.rpc("replace_material", {
    job_id: ids.jobId,
    kind: step,
    rows: result.rows,
  });
  if (saved.error) {
    // Story 5.1: an item of this kind was edited after the job's baseline;
    // replace_material wrote nothing (the authoritative check, AD-11).
    if (saved.error.code === "AS104") {
      logEvent("job_edit_conflict", { ...ids, step });
      return EDIT_CONFLICT;
    }
    logEvent("job_save_failed", { ...ids, step });
    return { kind: "failed", reason: REASON_SAVE_FAILED, code: "error" };
  }
  return { kind: "ok" };
}

export async function runJob(jobId: string, options: RunOptions): Promise<void> {
  const now = options.now ?? Date.now;
  const deadline = options.startedAt + FUNCTION_BUDGET_MS;
  let db: AdminClient;
  try {
    db = options.db ?? createAdminClient();
  } catch {
    console.info(JSON.stringify({ event: "job_runner_config_missing", jobId }));
    return;
  }

  let ids: Ids | null = null;
  // True once the job has reached a final state (or must not be touched).
  let settled = false;

  const finish = async (
    status: "completed" | "failed",
    reason: string | null,
    code: FailureCode | null,
  ): Promise<void> => {
    const { data, error } = await db
      .from("generation_jobs")
      .update({
        status,
        failure_reason: reason,
        // Only a failed job carries a code (check constraint).
        failure_code: status === "failed" ? code : null,
        finished_at: new Date(now()).toISOString(),
        heartbeat_at: new Date(now()).toISOString(),
      })
      .eq("id", jobId)
      .in("status", ["queued", "running"])
      .select("id");
    if (error) throw new Error(`finish failed: ${error.code}`);
    settled = true;
    if (ids) {
      logEvent(
        (data ?? []).length === 0
          ? "job_finish_skipped"
          : status === "completed"
            ? "job_completed"
            : "job_failed",
        ids,
      );
    }
  };

  try {
    // 1. The job row. Gone (Document deleted) → stop silently.
    const job = await db
      .from("generation_jobs")
      .select(
        "id, user_id, document_id, status, detail_level, output_language, planned_steps, edit_baseline_at",
      )
      .eq("id", jobId)
      .maybeSingle();
    if (job.error) throw new Error(`job read failed: ${job.error.code}`);
    if (!job.data) {
      settled = true;
      console.info(JSON.stringify({ event: "job_cancelled", jobId }));
      return;
    }
    ids = { userId: job.data.user_id, documentId: job.data.document_id, jobId };
    if (job.data.status !== "queued") {
      // Already run, or failed as stale; not ours to touch.
      settled = true;
      logEvent("job_not_queued", ids);
      return;
    }
    const detailLevel = job.data.detail_level;
    const outputLanguage = job.data.output_language;
    // What this job was created to run, in the AD-6 order.
    const steps = orderedSteps(job.data.planned_steps ?? []);
    if (!isDetailLevel(detailLevel) || !isOutputLanguage(outputLanguage) || steps.length === 0) {
      await finish("failed", REASON_GENERIC, "error");
      return;
    }

    // 2. queued → running (+ heartbeat).
    const started = await db
      .from("generation_jobs")
      .update({ status: "running", heartbeat_at: new Date(now()).toISOString() })
      .eq("id", jobId)
      .eq("status", "queued")
      .select("id");
    if (started.error) throw new Error(`start failed: ${started.error.code}`);
    if (!started.data || started.data.length === 0) {
      settled = true;
      logEvent("job_cancelled", ids);
      return;
    }
    logEvent("job_running", ids);

    const ctx: StepContext = {
      db,
      ids,
      detailLevel,
      outputLanguage,
      editBaselineAt:
        typeof job.data.edit_baseline_at === "string" ? job.data.edit_baseline_at : null,
      deadline,
      now,
      generate: options.generate ?? generateSummaries,
      generateKeyConcepts: options.generateKeyConcepts ?? generateKeyConcepts,
      generateFlashcards: options.generateFlashcards ?? generateFlashcards,
      generateQuiz: options.generateQuiz ?? generateQuiz,
    };

    // 3. The planned steps, in order. Before each: the row still exists and
    // is ours to run, heartbeat, enough time left.
    for (const step of steps) {
      const current = await db
        .from("generation_jobs")
        .select("status, steps_done")
        .eq("id", jobId)
        .maybeSingle();
      if (current.error) throw new Error(`job read failed: ${current.error.code}`);
      if (!current.data) {
        settled = true;
        logEvent("job_cancelled", ids);
        return;
      }
      if (current.data.status !== "running") {
        // Marked failed as stale by startGeneration meanwhile.
        settled = true;
        logEvent("job_not_running", ids);
        return;
      }
      if (current.data.steps_done.includes(step)) continue;

      const beat = await db
        .from("generation_jobs")
        .update({ heartbeat_at: new Date(now()).toISOString() })
        .eq("id", jobId)
        .eq("status", "running")
        .select("id");
      if (beat.error) throw new Error(`heartbeat failed: ${beat.error.code}`);
      if (!beat.data || beat.data.length === 0) {
        settled = true;
        logEvent("job_cancelled", ids);
        return;
      }

      // Grounding makes no Claude call: its own, much smaller guard.
      const minTime = step === "grounding" ? MIN_TIME_FOR_GROUNDING_MS : MIN_TIME_FOR_STEP_MS;
      if (deadline - now() < minTime) {
        await finish("failed", REASON_TIME_BUDGET, "time_budget");
        return;
      }

      const result = await runStep(step, ctx);
      if (result.kind === "cancelled") {
        settled = true;
        logEvent("job_cancelled", ids);
        return;
      }
      if (result.kind === "failed") {
        await finish("failed", result.reason, result.code);
        return;
      }
      logEvent("job_step_done", { ...ids, step });
    }

    // Every planned step is done.
    await finish("completed", null, null);
  } catch (error) {
    console.info(
      JSON.stringify({
        event: "job_crashed",
        ...(ids ?? { jobId }),
        errorClass: error instanceof Error ? error.constructor.name : typeof error,
      }),
    );
  } finally {
    if (!settled) {
      try {
        await finish("failed", REASON_GENERIC, "error");
      } catch {
        console.info(JSON.stringify({ event: "job_fail_write_failed", jobId }));
      }
    }
  }
}
