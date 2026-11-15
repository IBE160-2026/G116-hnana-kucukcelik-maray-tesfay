import { isStaleJob } from "./cap";
import {
  MESSAGE_COMPLETED,
  MESSAGE_GENERIC,
  REASON_STALE,
  RETRY_LIMIT,
  messageCompletedWithCounts,
} from "./messages";

// The generation steps (AD-6, FR-15). GENERATION_STEPS is what a new job is
// created to run; startGeneration freezes it onto the job row as
// planned_steps (Story 2.3, decision 2), and the runner and the step list
// read planned_steps, never this constant. Story 2.4 appended quiz; Story
// 2.5 appends grounding. Pure: no Supabase or Next.js imports, so the client component
// and tests can use it too.

export const STEP_LABELS = {
  summaries: "Sammendrag",
  key_concepts: "Nøkkelbegreper",
  flashcards: "Flashcards",
  quiz: "Quiz",
  grounding: "Kvalitetssjekk",
} as const;

export type MaterialStep = keyof typeof STEP_LABELS;

/** Every step in the canonical AD-6 order. */
export const STEP_ORDER = [
  "summaries",
  "key_concepts",
  "flashcards",
  "quiz",
  "grounding",
] as const satisfies readonly MaterialStep[];

/** The steps a new job plans (sent as planned_steps by startGeneration). */
export const GENERATION_STEPS = [
  "summaries",
  "key_concepts",
  "flashcards",
  "quiz",
] as const satisfies readonly MaterialStep[];

export type GenerationStep = (typeof GENERATION_STEPS)[number];

/** A job's planned steps in the canonical order; unknown names dropped. */
export function orderedSteps(planned: readonly string[]): MaterialStep[] {
  return STEP_ORDER.filter((step) => planned.includes(step));
}

/** The route segment of each material kind that has its own page. */
export const STEP_ROUTES: Partial<Record<MaterialStep, string>> = {
  summaries: "sammendrag",
  key_concepts: "nokkelbegreper",
  flashcards: "flashcards",
};

/** The "Åpne" link of a finished step, or null when the kind has no page. */
export function stepHref(documentId: string, step: MaterialStep): string | null {
  const segment = STEP_ROUTES[step];
  return segment ? `/documents/${documentId}/${segment}` : null;
}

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
  steps: { step: MaterialStep; label: string; state: StepState }[];
};

export type JobRowForSteps = {
  status: string;
  steps_done: readonly string[];
  /** The steps this job was created to run (frozen on the job row). */
  planned_steps: readonly string[];
  failure_reason: string | null;
  heartbeat_at: string;
  /** How many times the job was retried (0–3); missing counts as 0. */
  retry_count?: number;
  /** Why the job failed (time_budget | stale | error); missing counts as null. */
  failure_code?: string | null;
};

/**
 * True while "Prøv igjen" is still allowed for this job: always after a
 * time-budget stop (it does not use up a retry, Story 2.3 decision 3),
 * otherwise while fewer than RETRY_LIMIT retries were made.
 */
export function canRetry(
  job: Partial<Pick<JobRowForSteps, "status" | "retry_count" | "failure_code">>,
): boolean {
  if (job.status === "failed" && job.failure_code === "time_budget") return true;
  return (job.retry_count ?? 0) < RETRY_LIMIT;
}

function toStatus(value: string): JobViewStatus {
  return value === "queued" || value === "running" || value === "completed"
    ? value
    : "failed";
}

/**
 * What the Document page shows for a job row, one entry per planned step
 * in the canonical order (never the global constant, so an old job shows
 * only what it was created to run): "ferdig" for steps in steps_done; "pågår" for the first step not done while the job is
 * running; "I kø" for the steps not done while it is queued; "venter"
 * otherwise. A stale job (heartbeat older than 6 minutes) is failed with
 * REASON_STALE.
 */
export function stepStates(job: JobRowForSteps, now: Date): JobView {
  const stale = isStaleJob(job, now);
  const status: JobViewStatus = stale ? "failed" : toStatus(job.status);
  const done = new Set(job.steps_done);
  let activeTaken = false;
  const steps = orderedSteps(job.planned_steps).map((step) => {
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

/** The Document's flashcard and question counts (head counts on the server). */
export type MaterialCounts = { flashcards: number; questions: number };

/**
 * The text for a completed job (Story 2.4): "Ferdig! Du har N kort og M
 * spørsmål klare." when the job planned quiz and the counts are known (read
 * by the server once the job had completed), otherwise the generic
 * "Studiemateriellet er klart." Never guessed counts.
 */
export function completionText(
  plannedSteps: readonly string[],
  counts: MaterialCounts | null,
): string {
  if (plannedSteps.includes("quiz") && counts) {
    return messageCompletedWithCounts(counts.flashcards, counts.questions);
  }
  return MESSAGE_COMPLETED;
}

/** The status line above the steps; a completed job's is completionText. */
export const STATUS_TEXT: Record<JobViewStatus, string> = {
  queued: "Studiemateriellet står i kø.",
  running: "Studiemateriellet lages nå.",
  completed: MESSAGE_COMPLETED,
  failed: "Det gikk ikke å lage studiemateriellet.",
};

/** The visible status line for a job (the completion text once completed). */
export function statusLineText(
  status: JobViewStatus,
  plannedSteps: readonly string[],
  counts: MaterialCounts | null,
): string {
  return status === "completed" ? completionText(plannedSteps, counts) : STATUS_TEXT[status];
}

/**
 * The follow-up announcement once the counts arrive with the refresh after
 * a job completed while the page was open (Story 2.4). `announced` is the
 * completion text announced when the job completed on this page, or null
 * if it did not (e.g. the page loaded with the job already completed).
 * Returns the count sentence to announce, or null: nothing unless the job
 * completed on this page, is still completed, planned quiz and the counts
 * are known, and nothing when that sentence was already announced. The
 * caller records the returned text as announced, so it is said once.
 */
export function completionFollowUp(
  announced: string | null,
  status: JobViewStatus,
  plannedSteps: readonly string[],
  counts: MaterialCounts | null,
): string | null {
  if (announced === null || status !== "completed" || counts === null) return null;
  if (!plannedSteps.includes("quiz")) return null;
  const text = completionText(plannedSteps, counts);
  return text === announced ? null : text;
}

/**
 * What to announce when the view changes from `before` to `after`;
 * `completion` is the text for a job that has just completed (see
 * completionText).
 */
export function announcementFor(
  before: JobView,
  after: JobView,
  completion: string = MESSAGE_COMPLETED,
): string | null {
  const parts: string[] = [];
  const wasDone = new Set<string>(before.steps.filter((s) => s.state === "done").map((s) => s.step));
  for (const step of after.steps) {
    if (step.state === "done" && !wasDone.has(step.step)) {
      parts.push(`${step.label} er ferdig.`);
    }
  }
  if (after.status !== before.status) {
    if (after.status === "completed") parts.push(completion);
    if (after.status === "failed") {
      parts.push(`Genereringen feilet: ${after.failureReason ?? MESSAGE_GENERIC}`);
    }
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/**
 * A Realtime payload's `new` record as a job row, or null unless it has a
 * string status, string arrays steps_done and planned_steps, and a string
 * heartbeat_at.
 */
export function parseJobPayload(payload: unknown): JobRowForSteps | null {
  if (typeof payload !== "object" || payload === null) return null;
  const record = payload as Record<string, unknown>;
  const {
    status,
    steps_done,
    planned_steps,
    heartbeat_at,
    failure_reason,
    retry_count,
    failure_code,
  } = record;
  if (
    typeof status !== "string" ||
    !isStringArray(steps_done) ||
    !isStringArray(planned_steps) ||
    typeof heartbeat_at !== "string"
  ) {
    return null;
  }
  return {
    status,
    steps_done,
    planned_steps,
    heartbeat_at,
    failure_reason: typeof failure_reason === "string" ? failure_reason : null,
    retry_count: typeof retry_count === "number" ? retry_count : 0,
    failure_code: typeof failure_code === "string" ? failure_code : null,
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
