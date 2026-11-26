import type { AiFailureReason } from "@/lib/ai";

// Safe Norwegian messages for generation (Stories 2.1–2.4). Pure: no Supabase or
// Next.js imports, so components and tests can use it too.

export const MESSAGE_DOCUMENT_NOT_FOUND = "Fant ikke dokumentet.";
export const MESSAGE_NOT_READY = "Dokumentet er ikke klart ennå.";
export const MESSAGE_ALREADY_RUNNING =
  "Studiemateriell lages allerede for dette dokumentet.";
export const MESSAGE_DAILY_CAP =
  "Du har nådd grensen på 20 genereringer i dag. Prøv igjen i morgen.";
export const MESSAGE_SESSION_GONE = "Du må logge inn på nytt.";
export const MESSAGE_GENERIC = "Noe gikk galt. Prøv igjen.";
export const MESSAGE_JOB_NOT_FOUND = "Fant ikke genereringen.";
export const MESSAGE_NOT_RETRYABLE = "Denne genereringen kan ikke prøves på nytt.";
// At most RETRY_LIMIT retries per job (Story 2.2, decision 4); then a new
// job via "Lag studiemateriell", which counts against the daily cap.
export const RETRY_LIMIT = 3;
// Story 5.1 (review H1, spec 5.1 v2.3 decision 2): at most
// CONFLICT_RETRY_LIMIT confirmed retries after an edit conflict per job
// (generation_jobs.conflict_retry_count; AS106 after that), separate from
// RETRY_LIMIT. Then a new job via "Lag på nytt".
export const CONFLICT_RETRY_LIMIT = 5;
export const MESSAGE_CONFLICT_RETRY_LIMIT =
  "Materiellet ble redigert for mange ganger mens det ble laget på nytt. Bruk «Lag på nytt» for å starte en ny generering.";
export const MESSAGE_RETRY_LIMIT =
  "Du har prøvd denne genereringen 3 ganger. Start en ny med «Lag studiemateriell».";
export const MESSAGE_STARTED = "Du kan gå videre, vi jobber i bakgrunnen.";
// The end of a completed job (Story 2.4): with the counts once the job
// planned quiz and they are known from the server, the generic text
// otherwise.
export const MESSAGE_COMPLETED = "Studiemateriellet er klart.";
export function messageCompletedWithCounts(flashcards: number, questions: number): string {
  return `Ferdig! Du har ${flashcards} kort og ${questions} spørsmål klare.`;
}
// Appended to the completion text once grounding ran (Story 2.5).
export function messageUnverifiedCount(unverified: number): string {
  return `${unverified} ikke verifisert.`;
}
export const MESSAGE_REALTIME_DOWN =
  "Vi får ikke oppdatert fremdriften automatisk. Last siden på nytt.";

// Job failure reasons (generation_jobs.failure_reason).
export const REASON_BUSY = "KI-tjenesten er opptatt akkurat nå. Prøv igjen om litt.";
export const REASON_TIMEOUT =
  "Det tok for lang tid å lage studiemateriellet. Prøv igjen.";
export const REASON_TIME_BUDGET = "tidsgrense – prøv igjen";
export const REASON_CONFIG = "Noe gikk galt hos oss. Prøv igjen senere.";
export const REASON_REFUSAL = "KI-tjenesten kunne ikke behandle dette dokumentet.";
export const REASON_MAX_TOKENS = "Svaret ble for langt. Prøv et kortere detaljnivå.";
export const REASON_INVALID_OUTPUT =
  "Vi fikk et ugyldig svar fra KI-tjenesten. Prøv igjen.";
export const REASON_SAVE_FAILED =
  "Noe gikk galt da vi lagret studiemateriellet. Prøv igjen.";
// A stale job ran out of time like a job stopped by the runner's guard, so
// the student sees the same words for both (Story 2.2).
export const REASON_STALE = REASON_TIME_BUDGET;
export const REASON_GENERIC = MESSAGE_GENERIC;
// Story 5.1 (AD-11): an item of the step's kind was edited after the job
// was created (or after the last confirmed retry); nothing was replaced.
export const REASON_EDIT_CONFLICT =
  "Noe av materiellet ble redigert mens det ble laget på nytt. Prøv igjen for å bekrefte.";

// Story 5.1: the regeneration texts (spec-5-1 section 5).
export const REGENERATE_TEXT = {
  kindLegend: "Hvilken type?",
  kindAll: "Alt",
  firstButton: "Lag studiemateriell",
  againButton: "Lag på nytt",
  starting: "Starter …",
  languageNb: "Språk: Norsk",
  languageEn: "Språk: Engelsk",
  cancel: "Avbryt",
  confirm: "Fortsett",
} as const;

/**
 * The confirmation before edited items are replaced (EXPERIENCE.md's text,
 * with the singular "1 element" — spec 5.1 v2.2, human decision 2026-11-26).
 */
export function messageConfirmEdits(editedCount: number): string {
  const items = editedCount === 1 ? "element" : "elementer";
  return `Du har redigert ${editedCount} ${items} som blir erstattet. Fortsette?`;
}

/**
 * Why a job failed (generation_jobs.failure_code, Story 2.3 decision 3),
 * written together with failure_reason. Needed because REASON_STALE and
 * REASON_TIME_BUDGET are the same text: a `time_budget` stop does not count
 * against the retry limit, a `stale` job and an `error` do. Story 5.1:
 * `edit_conflict` (REASON_EDIT_CONFLICT) does not count either, and its
 * retry needs the student's confirmation (AS105).
 */
export type FailureCode = "time_budget" | "stale" | "error" | "edit_conflict";

const REASONS: Record<AiFailureReason, string> = {
  busy: REASON_BUSY,
  timeout: REASON_TIMEOUT,
  config: REASON_CONFIG,
  refusal: REASON_REFUSAL,
  max_tokens: REASON_MAX_TOKENS,
  invalid_output: REASON_INVALID_OUTPUT,
  // Only calls with an admission check (the short-answer feedback cap, Story
  // 3.3) can be capped; a generation call never is.
  capped: REASON_GENERIC,
  unknown: REASON_GENERIC,
};

/** The job's failure_reason for a failed AI call. */
export function reasonText(reason: AiFailureReason): string {
  return REASONS[reason] ?? REASON_GENERIC;
}
