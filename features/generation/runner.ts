import {
  DETAIL_LEVELS,
  OUTPUT_LANGUAGES,
  generateFlashcards,
  generateKeyConcepts,
  generateQuiz,
  generateSummaries,
  type AiCallContext,
  type AiFailureReason,
  type DetailLevel,
  type DocumentPageText,
  type OutputLanguage,
} from "@/lib/ai";
import { createAdminClient, type AdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";
import { logEvent } from "./start";
import {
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
// for the two time-budget stops, error for everything else.

/** The function's time budget (maxDuration of /documents/[documentId]). */
export const FUNCTION_BUDGET_MS = 300_000;
/** No step is started with less than this left (AD-6). */
export const MIN_TIME_FOR_STEP_MS = 90_000;
/** No Claude call is started with less than this left. */
export const MIN_TIME_FOR_CALL_MS = 90_000;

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

type LoadedDocument = { pages: DocumentPageText[]; pageCount: number };

type StepContext = {
  db: AdminClient;
  ids: Ids;
  detailLevel: DetailLevel;
  outputLanguage: OutputLanguage;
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
    .select("page_count")
    .eq("id", ids.documentId)
    .eq("user_id", ids.userId)
    .maybeSingle();
  if (document.error) throw new Error(`document read failed: ${document.error.code}`);
  if (!document.data) return null;
  ctx.document = { pages: pages.data ?? [], pageCount: document.data.page_count ?? 0 };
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

/** One step: read the Document, one Claude call, one replace_material. */
async function runStep(step: MaterialStep, ctx: StepContext): Promise<StepResult> {
  const { db, ids } = ctx;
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
        "id, user_id, document_id, status, detail_level, output_language, planned_steps",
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

      if (deadline - now() < MIN_TIME_FOR_STEP_MS) {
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
