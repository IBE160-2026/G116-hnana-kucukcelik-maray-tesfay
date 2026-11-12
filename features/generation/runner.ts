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

// The job runner (AD-6). Runs in after() once startGeneration has answered,
// so there is no user session: it is the only code that uses the admin
// client (AD-3). It reads user_id from the generation_jobs row and stamps it
// on every row it writes (ai_calls through lib/ai, summary_points through
// replace_material). The job goes queued → running → completed | failed;
// it never stays running after an error this code can catch.

/** The function's time budget (maxDuration of /documents/[documentId]). */
export const FUNCTION_BUDGET_MS = 300_000;
/** No Claude call is started with less than this left. */
export const MIN_TIME_FOR_CALL_MS = 90_000;

export type RunOptions = {
  /** When the request started (Date.now()), for the time budget. */
  startedAt: number;
  db?: AdminClient;
  generate?: typeof generateSummaries;
  now?: () => number;
};

function isDetailLevel(value: string): value is DetailLevel {
  return DETAIL_LEVELS.some((level) => level === value);
}
function isOutputLanguage(value: string): value is OutputLanguage {
  return OUTPUT_LANGUAGES.some((language) => language === value);
}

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

  let ids: { userId: string; documentId: string; jobId: string } | null = null;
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

    // 2. running + heartbeat, before the step.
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

    // 3. The summaries step. No call with too little time left.
    if (deadline - now() < MIN_TIME_FOR_CALL_MS) {
      await finish("failed", REASON_TIME_BUDGET);
      return;
    }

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
      // Deleted while the job started; the cascade removes the job too.
      settled = true;
      logEvent("job_cancelled", ids);
      return;
    }
    const pageCount = document.data.page_count ?? 0;
    if (pageCount === 0 || !pages.data || pages.data.length === 0) {
      await finish("failed", REASON_GENERIC);
      return;
    }

    const result: SummariesResult = await generate(
      {
        pages: pages.data,
        pageCount,
        detailLevel,
        outputLanguage,
      },
      { ...ids, db, deadline },
    );
    if (!result.ok) {
      await finish("failed", reasonText(result.reason));
      return;
    }

    // 4. Save: one transaction; on error the old summaries stay.
    const saved = await db.rpc("replace_material", {
      job_id: jobId,
      kind: "summaries",
      rows: result.rows,
    });
    if (saved.error) {
      logEvent("job_save_failed", ids);
      await finish("failed", REASON_SAVE_FAILED);
      return;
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
