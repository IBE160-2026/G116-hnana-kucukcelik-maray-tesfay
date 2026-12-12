import { z } from "zod";
import { requireNoticeAck } from "@/features/account";
import { isAiConfigured } from "@/lib/ai";
import { isAdminConfigured } from "@/lib/supabase/admin";
import {
  MESSAGE_ALREADY_RUNNING,
  MESSAGE_CONFLICT_RETRY_LIMIT,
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
  type ConfirmationNeeded,
  type GenerationClient,
} from "./start";
import { MATERIAL_KINDS, type MaterialKind } from "./steps";

// The logic behind the retryGeneration Server Action (FR-15, AD-6, AD-7).
// It takes the caller's user-session client; the checks and the reset live
// in the retry_generation_job RPC (security definer, own jobs only), which
// reuses the job row: no new row, so the daily cap is not touched, and the
// runner resumes at the first step not in steps_done. Story 5.1 (AD-11): a
// job that failed with an edit conflict needs the student's confirmation
// (AS105 without it); this then answers ConfirmationNeeded with the number
// of edited items in the job's remaining kinds, and the UI asks before it
// calls again with `confirm`. After 5 confirmed retries of an edit
// conflict the RPC refuses with AS106 (review H1), checked before AS105.
// Never throws.

const jobIdSchema = z.guid();

export type RetryDeps = {
  /** Runs the job after the response (after(runJob) in the action). */
  schedule: (jobId: string) => void;
};

export type RetryResult =
  | ActionResult<{ jobId: string; documentId: string | null }>
  | ConfirmationNeeded;

/** Error codes raised by retry_generation_job (migrations 20261113120000, 20261125182351). */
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
    // Review H1: the 5 confirmed retries after an edit conflict are used up.
    case "AS106":
      return MESSAGE_CONFLICT_RETRY_LIMIT;
    case "23505":
      return MESSAGE_ALREADY_RUNNING;
    default:
      return MESSAGE_GENERIC;
  }
}

/** The material table of each kind. */
const KIND_TABLES = {
  summaries: "summary_points",
  key_concepts: "key_concepts",
  flashcards: "flashcards",
  quiz: "questions",
} as const satisfies Record<MaterialKind, string>;

/**
 * How many items the student has edited (edited_by_user) in the job's
 * planned kinds it has not written yet: what a confirmed retry replaces.
 * Head counts with the caller's client (RLS: own rows only). null on a
 * failed read.
 */
async function countEditedRemaining(
  client: GenerationClient,
  jobId: string,
): Promise<number | null> {
  const job = await client
    .from("generation_jobs")
    .select("document_id, planned_steps, steps_done")
    .eq("id", jobId)
    .maybeSingle();
  if (job.error || !job.data) return null;
  const { document_id: documentId, planned_steps: planned, steps_done: done } = job.data;
  const remaining = MATERIAL_KINDS.filter(
    (kind) => planned.includes(kind) && !done.includes(kind),
  );
  const counts = await Promise.all(
    remaining.map((kind) =>
      client
        .from(KIND_TABLES[kind])
        .select("id", { count: "exact", head: true })
        .eq("document_id", documentId)
        .eq("edited_by_user", true),
    ),
  );
  let total = 0;
  for (const count of counts) {
    if (count.error || count.count === null) return null;
    total += count.count;
  }
  return total;
}

export async function retryGenerationWith(
  client: GenerationClient,
  input: { jobId: unknown; confirm?: unknown },
  deps: RetryDeps,
): Promise<RetryResult> {
  try {
    // 1. Input.
    const jobId = jobIdSchema.safeParse(input.jobId);
    if (!jobId.success) return { ok: false, error: MESSAGE_JOB_NOT_FOUND };
    const confirm = z.boolean().optional().safeParse(input.confirm);
    if (!confirm.success) return { ok: false, error: MESSAGE_GENERIC };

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
    let retried = await client.rpc("retry_generation_job", {
      p_job_id: jobId.data,
      p_confirm: confirm.data ?? false,
    });
    if (retried.error?.code === "AS105") {
      // An edit conflict: ask first, unless nothing edited would be
      // replaced (decision 16: no dialog when N = 0).
      const edited = await countEditedRemaining(client, jobId.data);
      if (edited === null) return { ok: false, error: MESSAGE_GENERIC };
      if (edited > 0) {
        logEvent("job_retry_needs_confirmation", ids);
        return { ok: false, needsConfirmation: true, editedCount: edited };
      }
      retried = await client.rpc("retry_generation_job", {
        p_job_id: jobId.data,
        p_confirm: true,
      });
    }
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
