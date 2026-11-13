import { z } from "zod";
import { requireNoticeAck } from "@/features/account";
import { isAiConfigured } from "@/lib/ai";
import { isAdminConfigured } from "@/lib/supabase/admin";
import {
  MESSAGE_ALREADY_RUNNING,
  MESSAGE_GENERIC,
  MESSAGE_JOB_NOT_FOUND,
  MESSAGE_NOT_READY,
  MESSAGE_NOT_RETRYABLE,
  MESSAGE_RETRY_LIMIT,
  REASON_CONFIG,
} from "./messages";
import {
  logEvent,
  requireUser,
  type ActionResult,
  type GenerationClient,
} from "./start";

// The logic behind the retryGeneration Server Action (FR-15, AD-6, AD-7).
// It takes the caller's user-session client; the checks and the reset live
// in the retry_generation_job RPC (security definer, own jobs only), which
// reuses the job row: no new row, so the daily cap is not touched, and the
// runner resumes at the first step not in steps_done. Never throws.

const jobIdSchema = z.guid();

export type RetryDeps = {
  /** Runs the job after the response (after(runJob) in the action). */
  schedule: (jobId: string) => void;
};

/** Error codes raised by retry_generation_job (migration 20261113120000). */
function retryErrorMessage(code: string | undefined): string {
  switch (code) {
    case "P0002":
      return MESSAGE_JOB_NOT_FOUND;
    case "AS101":
      return MESSAGE_NOT_READY;
    case "AS102":
      return MESSAGE_NOT_RETRYABLE;
    case "AS103":
      return MESSAGE_RETRY_LIMIT;
    case "23505":
      return MESSAGE_ALREADY_RUNNING;
    default:
      return MESSAGE_GENERIC;
  }
}

export async function retryGenerationWith(
  client: GenerationClient,
  input: { jobId: unknown },
  deps: RetryDeps,
): Promise<ActionResult<{ jobId: string; documentId: string | null }>> {
  try {
    // 1. Input.
    const jobId = jobIdSchema.safeParse(input.jobId);
    if (!jobId.success) return { ok: false, error: MESSAGE_JOB_NOT_FOUND };

    // 2. Caller and the Processing Notice gate.
    const user = await requireUser(client);
    if (!user.ok) return user;
    const notice = await requireNoticeAck(client);
    if (!notice.ok) return notice;
    const ids = { userId: user.userId, jobId: jobId.data };

    // 3. The runner needs both server keys; refused before anything changes.
    if (!isAiConfigured() || !isAdminConfigured()) {
      logEvent("generation_config_missing", ids);
      return { ok: false, error: REASON_CONFIG };
    }

    // 4. The reset, in one transaction under the RPC's checks.
    const retried = await client.rpc("retry_generation_job", { job_id: jobId.data });
    if (retried.error) {
      logEvent("job_retry_refused", ids);
      return { ok: false, error: retryErrorMessage(retried.error.code) };
    }
    logEvent("job_retried", ids);

    // 5. The work continues after the response.
    deps.schedule(jobId.data);

    // The Document, for revalidating its page (best effort).
    const job = await client
      .from("generation_jobs")
      .select("document_id")
      .eq("id", jobId.data)
      .maybeSingle();
    if (job.error || !job.data) logEvent("job_retry_document_lookup_failed", ids);
    return {
      ok: true,
      data: { jobId: jobId.data, documentId: job.data?.document_id ?? null },
    };
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}
