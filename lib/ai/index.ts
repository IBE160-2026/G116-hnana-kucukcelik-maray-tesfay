// lib/ai: the only Claude gateway (AD-7). Only this folder imports
// @anthropic-ai/sdk.

export { generateSummaries, pointsRange } from "./summaries";
export type {
  AiCallContext,
  DocumentPageText,
  SummariesInput,
  SummariesResult,
  SummaryPointRow,
} from "./summaries";
export type { AiFailureReason, AiOutcome } from "./errors";
export {
  DETAIL_LEVELS,
  OUTPUT_LANGUAGES,
  POINTS_PER_SECTION,
} from "./schemas";
export type { DetailLevel, OutputLanguage } from "./schemas";
export { estimateCostUsd } from "./prices";
export { isAiConfigured } from "./client";
