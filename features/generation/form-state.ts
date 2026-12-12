import type { DetailLevel, OutputLanguage } from "@/lib/ai";
import { isStaleJob } from "./cap";
import type { MaterialKind } from "./steps";

// What the Document page shows (pure, for tests): whether the settings form
// is shown, its defaults, whether the latest job counts as stale, and (Story
// 5.1) whether the Document was generated before, which turns the form into
// the regeneration form with the type choice.

export type FormState = {
  /** The Document is ready and no non-stale job is queued or running. */
  showForm: boolean;
  /** The latest job is queued/running with a heartbeat older than 6 min. */
  staleJob: boolean;
  detailLevel: DetailLevel;
  outputLanguage: OutputLanguage;
  /**
   * The Document's stored Output Language from its last full generation,
   * or null before the first one (Story 5.1 decision 12: the type choice
   * and "Lag på nytt" only when it is set).
   */
  storedOutputLanguage: OutputLanguage | null;
};

export function formState(
  document: {
    status: string;
    detail_level: string | null;
    output_language: string | null;
    detected_language: string | null;
  },
  job: { status: string; heartbeat_at: string } | null,
  now: Date,
): FormState {
  const staleJob = job !== null && isStaleJob(job, now);
  const active =
    job !== null &&
    (job.status === "queued" || job.status === "running") &&
    !staleJob;
  const detailLevel: DetailLevel =
    document.detail_level === "kort" || document.detail_level === "detaljert"
      ? document.detail_level
      : "standard";
  // The saved setting wins, then the detected language, then Norwegian.
  const language = document.output_language ?? document.detected_language;
  const outputLanguage: OutputLanguage = language === "en" ? "en" : "nb";
  const storedOutputLanguage: OutputLanguage | null =
    document.output_language === "nb" || document.output_language === "en"
      ? document.output_language
      : null;
  return {
    showForm: document.status === "ready" && !active,
    staleJob,
    detailLevel,
    outputLanguage,
    storedOutputLanguage,
  };
}

/** The type choice of the regeneration form: all four kinds, or one. */
export type KindChoice = "all" | MaterialKind;

/** Which settings the form shows for a choice (Story 5.1 decisions 9, 17). */
export function choiceFields(choice: KindChoice): {
  /** Detail Level radios: only where it has an effect (summaries). */
  detailLevel: boolean;
  /** Output Language radios: only for "Alt" (AD-6); else shown as text. */
  outputLanguage: boolean;
} {
  return {
    detailLevel: choice === "all" || choice === "summaries",
    outputLanguage: choice === "all",
  };
}
