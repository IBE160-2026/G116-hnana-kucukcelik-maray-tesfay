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
import { MATERIAL_KINDS, type MaterialKind } from "./steps";

// The logic behind the startGeneration and regenerateMaterial Server
// Actions (FR-10, FR-16, AD-6, AD-11). It takes the caller's user-session
// client (never the admin client), so RLS limits every read and write to
// the caller's own rows, and tests can run it with fake or real users. The
// job row itself is created only by the start_generation_job RPC (Story 5.1:
// insert on generation_jobs is revoked from authenticated), which also asks
// for confirmation when edited items would be replaced and saves the
// settings on the Document for a full generation. The job is handed to
// `schedule` (after() in the action). Never throws; returns safe Norwegian
// text.

export type GenerationClient = SupabaseClient<Database>;

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

/**
 * Story 5.1 (AD-11, decision 16): nothing was started because
 * `editedCount` (> 0) edited items would be replaced; the UI asks, then
 * calls again with confirmation. Not an error.
 */
export type ConfirmationNeeded = {
  ok: false;
  needsConfirmation: true;
  editedCount: number;
};

/** What starting (or retrying) a job answers. */
export type StartResult = ActionResult<{ jobId: string }> | ConfirmationNeeded;

export const generationSettingsSchema = z.object({
  detailLevel: z.enum(DETAIL_LEVELS),
  outputLanguage: z.enum(OUTPUT_LANGUAGES),
});

export type GenerationSettings = z.infer<typeof generationSettingsSchema>;

const documentIdSchema = z.guid();
const kindSchema = z.enum(MATERIAL_KINDS);
const detailLevelSchema = z.enum(DETAIL_LEVELS);
const confirmSchema = z.boolean();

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

/** The Document's fields the start checks read. */
type StartDocument = {
  id: string;
  status: string;
  detail_level: string | null;
  output_language: string | null;
};

/**
 * What to start: a full generation with the student's settings, or one
 * kind whose settings are taken from the Document (decisions 9, 17).
 * null: the settings cannot be resolved.
 */
type ResolveSettings = (document: StartDocument) => GenerationSettings | null;

/** The edited-items answer of start_generation_job, or the new job's id. */
function parseStartAnswer(
  data: unknown,
): { jobId: string } | { editedCount: number } | null {
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;
  if (record.needsConfirmation === true && typeof record.editedCount === "number") {
    return { editedCount: record.editedCount };
  }
  if (typeof record.jobId === "string") return { jobId: record.jobId };
  return null;
}

/** Error codes raised by start_generation_job (migration 20261125182351). */
function startErrorMessage(code: string | undefined): string {
  switch (code) {
    case "23505":
      return MESSAGE_ALREADY_RUNNING;
    case "P0002":
      return MESSAGE_DOCUMENT_NOT_FOUND;
    case "55000":
      return MESSAGE_NOT_READY;
    default:
      return MESSAGE_GENERIC;
  }
}

/**
 * The shared checks (signed in → Processing Notice → Document found and
 * ready → server config → stale jobs → daily cap), then start_generation_job
 * with `kind` (null: all four kinds) and the confirmation flag.
 */
async function startJobWith(
  client: GenerationClient,
  documentId: string,
  kind: MaterialKind | null,
  resolveSettings: ResolveSettings,
  confirm: boolean,
  deps: StartDeps,
): Promise<StartResult> {
  // 1. Caller and the Processing Notice gate.
  const user = await requireUser(client);
  if (!user.ok) return user;
  const notice = await requireNoticeAck(client);
  if (!notice.ok) return notice;
  const ids = { userId: user.userId, documentId };

  // 2. The Document must be the caller's (RLS hides others) and ready.
  const document = await client
    .from("documents")
    .select("id, status, detail_level, output_language")
    .eq("id", documentId)
    .maybeSingle();
  if (document.error) return { ok: false, error: MESSAGE_GENERIC };
  if (!document.data) return { ok: false, error: MESSAGE_DOCUMENT_NOT_FOUND };
  if (document.data.status !== "ready") {
    return { ok: false, error: MESSAGE_NOT_READY };
  }
  const settings = resolveSettings(document.data);
  if (!settings) return { ok: false, error: MESSAGE_GENERIC };

  // The runner needs both server keys; without them the job would sit
  // queued until it counts as stale. Refused before anything is written.
  if (!isAiConfigured() || !isAdminConfigured()) {
    logEvent("generation_config_missing", ids);
    return { ok: false, error: REASON_CONFIG };
  }

  // 3. The caller's stale jobs count as failed, before the unique index
  // is checked by the RPC's insert.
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

  // 4. The daily cap: jobs created since Oslo midnight.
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

  // 5. The job, in one transaction under the RPC's checks: it counts the
  // edited items of the affected kinds (and asks for confirmation), saves
  // the settings on the Document for a full generation only (decision 14),
  // and inserts the job with planned_steps (all five, or [kind, grounding])
  // and its edit baseline. status (queued), heartbeat_at and created_at
  // come from the database defaults.
  const started = await client.rpc("start_generation_job", {
    p_document_id: documentId,
    // The generated Args type has no nulls; null means all four kinds.
    p_kind: kind as unknown as string,
    p_detail_level: settings.detailLevel,
    p_output_language: settings.outputLanguage,
    p_confirm: confirm,
  });
  if (started.error) {
    logEvent("job_start_refused", ids);
    return { ok: false, error: startErrorMessage(started.error.code) };
  }
  const answer = parseStartAnswer(started.data);
  if (!answer) return { ok: false, error: MESSAGE_GENERIC };
  if ("editedCount" in answer) {
    logEvent("job_needs_confirmation", ids);
    return { ok: false, needsConfirmation: true, editedCount: answer.editedCount };
  }
  logEvent("job_queued", { ...ids, jobId: answer.jobId });

  // 6. The work continues after the response.
  deps.schedule(answer.jobId);
  return { ok: true, data: { jobId: answer.jobId } };
}

/** A full generation (all four kinds): the only way to change the language (AD-6). */
export async function startGenerationWith(
  client: GenerationClient,
  input: { documentId: unknown; settings: unknown; confirm?: unknown },
  deps: StartDeps,
): Promise<StartResult> {
  try {
    const documentId = documentIdSchema.safeParse(input.documentId);
    if (!documentId.success) {
      return { ok: false, error: MESSAGE_DOCUMENT_NOT_FOUND };
    }
    const settings = generationSettingsSchema.safeParse(input.settings);
    if (!settings.success) return { ok: false, error: MESSAGE_GENERIC };
    const confirm = confirmSchema.optional().safeParse(input.confirm);
    if (!confirm.success) return { ok: false, error: MESSAGE_GENERIC };
    return await startJobWith(
      client,
      documentId.data,
      null,
      () => settings.data,
      confirm.data ?? false,
      deps,
    );
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}

/**
 * Regenerates one kind (Story 5.1, FR16). The Output Language is the
 * Document's stored one (decision 9; none yet: refused, the student makes
 * the material first). `detailLevel` is used only for summaries; the other
 * kinds get the Document's current level (decision 17). Neither is saved
 * on the Document (decision 14, enforced by the RPC).
 */
export async function regenerateMaterialWith(
  client: GenerationClient,
  input: { documentId: unknown; kind: unknown; detailLevel: unknown; confirm?: unknown },
  deps: StartDeps,
): Promise<StartResult> {
  try {
    const documentId = documentIdSchema.safeParse(input.documentId);
    if (!documentId.success) {
      return { ok: false, error: MESSAGE_DOCUMENT_NOT_FOUND };
    }
    const kind = kindSchema.safeParse(input.kind);
    if (!kind.success) return { ok: false, error: MESSAGE_GENERIC };
    let chosenLevel: GenerationSettings["detailLevel"] | null = null;
    if (kind.data === "summaries") {
      const level = detailLevelSchema.safeParse(input.detailLevel);
      if (!level.success) return { ok: false, error: MESSAGE_GENERIC };
      chosenLevel = level.data;
    }
    const confirm = confirmSchema.optional().safeParse(input.confirm);
    if (!confirm.success) return { ok: false, error: MESSAGE_GENERIC };

    const resolve: ResolveSettings = (document) => {
      const language = OUTPUT_LANGUAGES.find((value) => value === document.output_language);
      if (!language) return null;
      const stored = DETAIL_LEVELS.find((value) => value === document.detail_level);
      return { detailLevel: chosenLevel ?? stored ?? "standard", outputLanguage: language };
    };
    return await startJobWith(
      client,
      documentId.data,
      kind.data,
      resolve,
      confirm.data ?? false,
      deps,
    );
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}
