// lib/ai: the only Claude gateway (AD-7). Only this folder imports
// @anthropic-ai/sdk.

export { generateSummaries, pointsRange } from "./summaries";
export type {
  SummariesInput,
  SummariesResult,
  SummaryPointRow,
  SummaryRepairCode,
} from "./summaries";
export type { AiCallContext, AiCallKind, AiUsage, CallLog, DocumentPageText, FinalCall, ReservedCall } from "./call";
export {
  countSentences,
  generateKeyConcepts,
  normaliseTerm,
} from "./key-concepts";
export type { KeyConceptRow, KeyConceptsInput, KeyConceptsResult } from "./key-concepts";
export { flashcardRange, generateFlashcards } from "./flashcards";
export type { FlashcardRow, FlashcardsInput, FlashcardsResult } from "./flashcards";
export { generateQuiz, mcShareWithin, questionRange } from "./quiz";
export type { QuestionRow, QuizInput, QuizResult } from "./quiz";
export { canGround, groundItems, groundingLanguageOf } from "./grounding";
export type {
  GroundingItem,
  GroundingLanguage,
  GroundingPage,
  GroundingVerdict,
} from "./grounding";
export { FEEDBACK_TIMEOUT_MS, evaluateShortAnswer } from "./feedback";
export type { ShortAnswerFeedback, ShortAnswerInput, ShortAnswerResult } from "./feedback";
export { QA_TIMEOUT_MS, askDocument } from "./qa";
export type { QaAnswer, QaInput, QaResult, QaTurn } from "./qa";
export type { AiFailureReason, AiOutcome } from "./errors";
export {
  ANSWER_TEXT_MAX,
  DETAIL_LEVELS,
  FEEDBACK_MAX,
  OUTPUT_LANGUAGES,
  QA_ANSWER_MAX,
  QA_HISTORY_MAX_TURNS,
  QA_QUESTION_MAX,
  POINTS_PER_SECTION,
} from "./schemas";
export type { DetailLevel, OutputLanguage, ShortAnswerVerdict } from "./schemas";
export { estimateCostUsd } from "./prices";
export { isAiConfigured } from "./client";
