import { isStaleJob } from "./cap";
import { MESSAGE_GENERIC, REASON_STALE, RETRY_LIMIT } from "./messages";

// The generation steps (AD-6, FR-15), in the order the runner runs them and
// the Document page lists them. One constant for both. Stories 2.3–2.5
// append key_concepts, flashcards, quiz and grounding. Pure: no Supabase or
// Next.js imports, so the client component and tests can use it too.

export const STEP_LABELS = {
  summaries: "Sammendrag",
  key_concepts: "Nøkkelbegreper",
  flashcards: "Flashcards",
  quiz: "Quiz",
  grounding: "Kvalitetssjekk",
} as const;

export type MaterialStep = keyof typeof STEP_LABELS;

export const GENERATION_STEPS = ["summaries"] as const satisfies readonly MaterialStep[];

export type GenerationStep = (typeof GENERATION_STEPS)[number];

/** ferdig / pågår / I kø / venter. */
export type StepState = "done" | "active" | "queued" | "waiting";

export const STEP_STATE_TEXT: Record<StepState, string> = {
  done: "ferdig",
  active: "pågår",
  queued: "I kø",
  waiting: "venter",
};

export type JobViewStatus = "queued" | "running" | "completed" | "failed";

export type JobView = {
  /** A stale queued/running job is shown as failed. */
  status: JobViewStatus;
  stale: boolean;
  failureReason: string | null;
  steps: { step: GenerationStep; label: string; state: StepState }[];
};

export type JobRowForSteps = {
  status: string;
  steps_done: readonly string[];
  failure_reason: string | null;
  heartbeat_at: string;
  /** How many times the job was retried (0–3); missing counts as 0. */
  retry_count?: number;
};

/** True while "Prøv igjen" is still allowed for this job. */
export function canRetry(job: Pick<JobRowForSteps, "retry_count">): boolean {
  return (job.retry_count ?? 0) < RETRY_LIMIT;
}

function toStatus(value: string): JobViewStatus {
  return value === "queued" || value === "running" || value === "completed"
    ? value
    : "failed";
}

/**
 * What the Document page shows for a job row: "ferdig" for steps in
 * steps_done; "pågår" for the first step not done while the job is
 * running; "I kø" for the steps not done while it is queued; "venter"
 * otherwise. A stale job (heartbeat older than 6 minutes) is failed with
 * REASON_STALE.
 */
export function stepStates(job: JobRowForSteps, now: Date): JobView {
  const stale = isStaleJob(job, now);
  const status: JobViewStatus = stale ? "failed" : toStatus(job.status);
  const done = new Set(job.steps_done);
  let activeTaken = false;
  const steps = GENERATION_STEPS.map((step) => {
    let state: StepState;
    if (done.has(step)) {
      state = "done";
    } else if (status === "running" && !activeTaken) {
      state = "active";
      activeTaken = true;
    } else if (status === "queued") {
      state = "queued";
    } else {
      state = "waiting";
    }
    return { step, label: STEP_LABELS[step], state };
  });
  return {
    status,
    stale,
    failureReason: status === "failed" ? (stale ? REASON_STALE : job.failure_reason) : null,
    steps,
  };
}

/** What to announce when the view changes from `before` to `after`. */
export function announcementFor(before: JobView, after: JobView): string | null {
  const parts: string[] = [];
  const wasDone = new Set<string>(before.steps.filter((s) => s.state === "done").map((s) => s.step));
  for (const step of after.steps) {
    if (step.state === "done" && !wasDone.has(step.step)) {
      parts.push(`${step.label} er ferdig.`);
    }
  }
  if (after.status !== before.status) {
    if (after.status === "completed") parts.push("Studiemateriellet er klart.");
    if (after.status === "failed") {
      parts.push(`Genereringen feilet: ${after.failureReason ?? MESSAGE_GENERIC}`);
    }
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

/**
 * A Realtime payload's `new` record as a job row, or null unless it has a
 * string status, a steps_done array and a string heartbeat_at.
 */
export function parseJobPayload(payload: unknown): JobRowForSteps | null {
  if (typeof payload !== "object" || payload === null) return null;
  const record = payload as Record<string, unknown>;
  const { status, steps_done, heartbeat_at, failure_reason, retry_count } = record;
  if (
    typeof status !== "string" ||
    !Array.isArray(steps_done) ||
    !steps_done.every((step) => typeof step === "string") ||
    typeof heartbeat_at !== "string"
  ) {
    return null;
  }
  return {
    status,
    steps_done,
    heartbeat_at,
    failure_reason: typeof failure_reason === "string" ? failure_reason : null,
    retry_count: typeof retry_count === "number" ? retry_count : 0,
  };
}

/**
 * The row to keep: the candidate wins unless its heartbeat is older than
 * the current one. An unparseable current heartbeat loses; an unparseable
 * candidate heartbeat loses to a parseable current one.
 */
export function pickNewerRow<T extends { heartbeat_at: string }>(
  candidate: T,
  current: T,
): T {
  const next = Date.parse(candidate.heartbeat_at);
  const now = Date.parse(current.heartbeat_at);
  if (!Number.isFinite(now)) return candidate;
  if (!Number.isFinite(next)) return current;
  return next >= now ? candidate : current;
}

/** Refresh the page once the job has really ended (not a local stale view). */
export function shouldRefreshOnEnd(before: JobView, after: JobView): boolean {
  return (
    before.status !== after.status &&
    (after.status === "completed" || after.status === "failed") &&
    !after.stale
  );
}

/**
 * The current time on the server's clock: the browser's clock plus the
 * offset (serverNow − browser time) measured at mount.
 */
export function effectiveNow(serverNow: number, mountedAt: number, browserNow: number): number {
  return browserNow + (serverNow - mountedAt);
}
