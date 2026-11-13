import {
  DETAIL_LEVELS,
  OUTPUT_LANGUAGES,
  generateSummaries,
  type DetailLevel,
  type OutputLanguage,
  type SummariesResult,
} from "@/lib/ai";
import { createAdminClient, type AdminClient } from "@/lib/supabase/admin";
import { logEvent } from "./start";
import {
  REASON_GENERIC,
  REASON_SAVE_FAILED,
  REASON_TIME_BUDGET,
  reasonText,
} from "./messages";
import { GENERATION_STEPS, type GenerationStep } from "./steps";

// The job runner (AD-6). Runs in after() once startGeneration or
// retryGeneration has answered, so there is no user session: it is the only
// code that uses the admin client (AD-3). It reads user_id from the
// generation_jobs row and stamps it on every row it writes (ai_calls through
// lib/ai, material through replace_material). The job goes queued → running
// → completed | failed; it never stays running after an error this code can
// catch. Steps already in steps_done are skipped, so a retried job resumes
// at its first unfinished step.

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
  generate?: typeof generateSummaries;
  now?: () => number;
};

type Ids = { userId: string; documentId: string; jobId: string };

type StepContext = {
  db: AdminClient;
  ids: Ids;
  detailLevel: DetailLevel;
  outputLanguage: OutputLanguage;
  deadline: number;
  now: () => number;
  generate: typeof generateSummaries;
};

/** ok: saved; failed: end the job with the reason; cancelled: stop silently. */
type StepResult =
  | { kind: "ok" }
  | { kind: "failed"; reason: string }
  | { kind: "cancelled" };

function isDetailLevel(value: string): value is DetailLevel {
  return DETAIL_LEVELS.some((level) => level === value);
}
function isOutputLanguage(value: string): value is OutputLanguage {
  return OUTPUT_LANGUAGES.some((language) => language === value);
}

/** The summaries step (Story 2.1): one Claude call, one replace_material. */
async function runSummaries(ctx: StepContext): Promise<StepResult> {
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
  if (!document.data) {
    // Deleted meanwhile; the cascade removes the job too.
    return { kind: "cancelled" };
  }
  const pageCount = document.data.page_count ?? 0;
  if (pageCount === 0 || !pages.data || pages.data.length === 0) {
    return { kind: "failed", reason: REASON_GENERIC };
  }

  // Story 2.1's guard right before the call.
  if (ctx.deadline - ctx.now() < MIN_TIME_FOR_CALL_MS) {
    return { kind: "failed", reason: REASON_TIME_BUDGET };
  }
  const result: SummariesResult = await ctx.generate(
    {
      pages: pages.data,
      pageCount,
      detailLevel: ctx.detailLevel,
      outputLanguage: ctx.outputLanguage,
    },
    { ...ids, db, deadline: ctx.deadline },
  );
  if (!result.ok) return { kind: "failed", reason: reasonText(result.reason) };

  // One transaction; on error the old summaries stay.
  const saved = await db.rpc("replace_material", {
    job_id: ids.jobId,
    kind: "summaries",
    rows: result.rows,
  });
  if (saved.error) {
    logEvent("job_save_failed", ids);
    return { kind: "failed", reason: REASON_SAVE_FAILED };
  }
  return { kind: "ok" };
}

const STEP_RUNNERS: Record<GenerationStep, (ctx: StepContext) => Promise<StepResult>> = {
  summaries: runSummaries,
};

export async function runJob(jobId: string, options: RunOptions): Promise<void> {
  const now = options.now ?? Date.now;
  const generate = options.generate ?? generateSummaries;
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
  ): Promise<void> => {
    const { data, error } = await db
      .from("generation_jobs")
      .update({
        status,
        failure_reason: reason,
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
      .select("id, user_id, document_id, status, detail_level, output_language")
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
    if (!isDetailLevel(detailLevel) || !isOutputLanguage(outputLanguage)) {
      await finish("failed", REASON_GENERIC);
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
      generate,
    };

    // 3. The steps, in order. Before each: the row still exists and is
    // ours to run, heartbeat, enough time left.
    for (const step of GENERATION_STEPS) {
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
        await finish("failed", REASON_TIME_BUDGET);
        return;
      }

      const result = await STEP_RUNNERS[step](ctx);
      if (result.kind === "cancelled") {
        settled = true;
        logEvent("job_cancelled", ids);
        return;
      }
      if (result.kind === "failed") {
        await finish("failed", result.reason);
        return;
      }
      logEvent("job_step_done", { ...ids, step });
    }

    await finish("completed", null);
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
        await finish("failed", REASON_GENERIC);
      } catch {
        console.info(JSON.stringify({ event: "job_fail_write_failed", jobId }));
      }
    }
  }
}
