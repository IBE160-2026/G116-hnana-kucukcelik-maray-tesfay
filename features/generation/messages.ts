import type { AiFailureReason } from "@/lib/ai";

// Safe Norwegian messages for generation (Story 2.1). Pure: no Supabase or
// Next.js imports, so components and tests can use it too.

export const MESSAGE_DOCUMENT_NOT_FOUND = "Fant ikke dokumentet.";
export const MESSAGE_NOT_READY = "Dokumentet er ikke klart ennå.";
export const MESSAGE_ALREADY_RUNNING =
  "Studiemateriell lages allerede for dette dokumentet.";
export const MESSAGE_DAILY_CAP =
  "Du har nådd grensen på 20 genereringer i dag. Prøv igjen i morgen.";
export const MESSAGE_SESSION_GONE = "Du må logge inn på nytt.";
export const MESSAGE_GENERIC = "Noe gikk galt. Prøv igjen.";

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
export const REASON_STALE = "Genereringen ble avbrutt. Prøv igjen.";
export const REASON_GENERIC = MESSAGE_GENERIC;

const REASONS: Record<AiFailureReason, string> = {
  busy: REASON_BUSY,
  timeout: REASON_TIMEOUT,
  config: REASON_CONFIG,
  refusal: REASON_REFUSAL,
  max_tokens: REASON_MAX_TOKENS,
  invalid_output: REASON_INVALID_OUTPUT,
  unknown: REASON_GENERIC,
};

/** The job's failure_reason for a failed AI call. */
export function reasonText(reason: AiFailureReason): string {
  return REASONS[reason] ?? REASON_GENERIC;
}
