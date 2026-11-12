import type { DetailLevel, OutputLanguage } from "@/lib/ai";
import { isStaleJob } from "./cap";

// What the Document page shows (pure, for tests): whether the settings form
// is shown, its defaults, and whether the latest job counts as stale.

export type FormState = {
  /** The Document is ready and no non-stale job is queued or running. */
  showForm: boolean;
  /** The latest job is queued/running with a heartbeat older than 6 min. */
  staleJob: boolean;
  detailLevel: DetailLevel;
  outputLanguage: OutputLanguage;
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
  return {
    showForm: document.status === "ready" && !active,
    staleJob,
    detailLevel,
    outputLanguage,
  };
}
