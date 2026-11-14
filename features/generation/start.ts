import {
  isAuthRetryableFetchError,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { z } from "zod";
import { requireNoticeAck } from "@/features/account";
import { DETAIL_LEVELS, OUTPUT_LANGUAGES, isAiConfigured } from "@/lib/ai";
import { isAdminConfigured } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/database.types";
import { DAILY_JOB_CAP, osloDayStart, staleBefore } from "./cap";
import {
  MESSAGE_ALREADY_RUNNING,
  MESSAGE_DAILY_CAP,
  MESSAGE_DOCUMENT_NOT_FOUND,
  MESSAGE_GENERIC,
  MESSAGE_NOT_READY,
  MESSAGE_SESSION_GONE,
  REASON_CONFIG,
  REASON_STALE,
} from "./messages";
import { GENERATION_STEPS } from "./steps";

// The logic behind the startGeneration Server Action (FR-10, AD-6). It takes
// the caller's user-session client (never the admin client), so RLS limits
// every read and write to the caller's own rows, and tests can run it with
// fake or real users. The job itself is handed to `schedule` (after() in
// the action). Never throws; returns safe Norwegian text.

export type GenerationClient = SupabaseClient<Database>;

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export const generationSettingsSchema = z.object({
  detailLevel: z.enum(DETAIL_LEVELS),
  outputLanguage: z.enum(OUTPUT_LANGUAGES),
});

export type GenerationSettings = z.infer<typeof generationSettingsSchema>;

const documentIdSchema = z.guid();

export type StartDeps = {
  now: Date;
  /** Runs the job after the response (after(runJob) in the action). */
  schedule: (jobId: string) => void;
};

/** One JSON line per event; ids only (plus the step name for runner steps). */
export function logEvent(
  event: string,
  ids: { userId: string; documentId?: string; jobId?: string; step?: string },
): void {
  console.info(JSON.stringify({ event, ...ids }));
}

export type UserCheck = { ok: true; userId: string } | { ok: false; error: string };

export async function requireUser(client: GenerationClient): Promise<UserCheck> {
  const { data, error } = await client.auth.getUser();
  if (error && isAuthRetryableFetchError(error)) {
    return { ok: false, error: MESSAGE_GENERIC };
  }
  if (error || !data.user) return { ok: false, error: MESSAGE_SESSION_GONE };
  return { ok: true, userId: data.user.id };
}

export async function startGenerationWith(
  client: GenerationClient,
  input: { documentId: unknown; settings: unknown },
  deps: StartDeps,
): Promise<ActionResult<{ jobId: string }>> {
  try {
    // 1. Input.
    const documentId = documentIdSchema.safeParse(input.documentId);
    if (!documentId.success) {
      return { ok: false, error: MESSAGE_DOCUMENT_NOT_FOUND };
    }
    const settings = generationSettingsSchema.safeParse(input.settings);
    if (!settings.success) return { ok: false, error: MESSAGE_GENERIC };

    // 2. Caller and the Processing Notice gate.
    const user = await requireUser(client);
    if (!user.ok) return user;
    const notice = await requireNoticeAck(client);
    if (!notice.ok) return notice;
    const ids = { userId: user.userId, documentId: documentId.data };

    // 3. The Document must be the caller's (RLS hides others) and ready.
    const document = await client
      .from("documents")
      .select("id, status")
      .eq("id", documentId.data)
      .maybeSingle();
    if (document.error) return { ok: false, error: MESSAGE_GENERIC };
    if (!document.data) return { ok: false, error: MESSAGE_DOCUMENT_NOT_FOUND };
    if (document.data.status !== "ready") {
      return { ok: false, error: MESSAGE_NOT_READY };
    }

    // The runner needs both server keys; without them the job would sit
    // queued until it counts as stale. Refused before anything is written.
    if (!isAiConfigured() || !isAdminConfigured()) {
      logEvent("generation_config_missing", ids);
      return { ok: false, error: REASON_CONFIG };
    }

    // 4. The caller's stale jobs count as failed, before the unique index
    // is checked by the insert.
    const stale = await client
      .from("generation_jobs")
      .update({
        status: "failed",
        failure_reason: REASON_STALE,
        // A stale job counts against the retry limit (Story 2.3); students
        // may set only this code (trigger in the migration).
        failure_code: "stale",
        finished_at: deps.now.toISOString(),
      })
      .eq("user_id", user.userId)
      .in("status", ["queued", "running"])
      .lt("heartbeat_at", staleBefore(deps.now).toISOString())
      .select("id");
    if (stale.error) return { ok: false, error: MESSAGE_GENERIC };
    for (const job of stale.data ?? []) {
      logEvent("job_marked_stale", { ...ids, jobId: job.id });
    }

    // 5. The daily cap: jobs created since Oslo midnight.
    const today = await client
      .from("generation_jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.userId)
      .gte("created_at", osloDayStart(deps.now).toISOString());
    if (today.error || today.count === null) {
      return { ok: false, error: MESSAGE_GENERIC };
    }
    if (today.count >= DAILY_JOB_CAP) {
      logEvent("job_daily_cap", ids);
      return { ok: false, error: MESSAGE_DAILY_CAP };
    }

    // 6. The settings are saved on the Document and copied onto the job.
    const saved = await client
      .from("documents")
      .update({
        detail_level: settings.data.detailLevel,
        output_language: settings.data.outputLanguage,
      })
      .eq("id", documentId.data)
      .select("id");
    if (saved.error) return { ok: false, error: MESSAGE_GENERIC };
    if (!saved.data || saved.data.length === 0) {
      return { ok: false, error: MESSAGE_DOCUMENT_NOT_FOUND };
    }

    const job = await client
      .from("generation_jobs")
      .insert({
        user_id: user.userId,
        document_id: documentId.data,
        detail_level: settings.data.detailLevel,
        output_language: settings.data.outputLanguage,
        // Frozen on the row: the runner and the step list follow what this
        // job was created to do (Story 2.3, decision 2).
        planned_steps: [...GENERATION_STEPS],
      })
      .select("id")
      .single();
    // status (queued), heartbeat_at and created_at come from the database
    // defaults; students may not write them (column grants).
    if (job.error || !job.data) {
      // 23505: the partial unique index, one active job per Document.
      if (job.error?.code === "23505") {
        return { ok: false, error: MESSAGE_ALREADY_RUNNING };
      }
      return { ok: false, error: MESSAGE_GENERIC };
    }
    logEvent("job_queued", { ...ids, jobId: job.data.id });

    // 7. The work continues after the response.
    deps.schedule(job.data.id);
    return { ok: true, data: { jobId: job.data.id } };
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}
