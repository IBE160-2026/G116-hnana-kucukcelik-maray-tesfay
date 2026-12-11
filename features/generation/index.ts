// Public surface of features/generation. Other code imports only from here.
// The runner and the admin client stay internal (AD-3).

export { regenerateMaterial, retryGeneration, startGeneration } from "./actions";
export {
  IDS_PER_REQUEST,
  countCourseFlashcardsOrZero,
  countQuizQuestions,
  getGroundingSummary,
  getLatestJob,
  getMaterialCounts,
  jobInfos,
  listCourseFlashcards,
  listFlashcards,
  listKeyConcepts,
  listMaterialKinds,
  listQuestions,
  listQuizQuestions,
  listQuizQuestionsByIds,
  listSummarySections,
  verificationOf,
} from "./queries";
export type {
  ContentLanguage,
  CourseFlashcardView,
  StoredMaterialKind,
  FlashcardView,
  GenerationJob,
  JobInfo,
  JobStatus,
  KeyConceptView,
  QuestionListView,
  QuizQuestionDocument,
  QuizQuestionType,
  QuizQuestionView,
  QuizQuestionWithDocument,
  SummaryPointView,
  SummarySectionView,
  VerificationStatus,
  VerificationView,
} from "./queries";
export { isStaleJob } from "./cap";
export { formState } from "./form-state";
export type { FormState } from "./form-state";
export { GenerationForm } from "./components/generation-form";
export { JobProgress } from "./components/job-progress";
export {
  GENERATION_STEPS,
  STEP_LABELS,
  STEP_ROUTES,
  completionText,
  stepHref,
  stepStates,
} from "./steps";
export type {
  GenerationStep,
  GroundingSummary,
  JobView,
  MaterialCounts,
  MaterialStep,
  StepState,
} from "./steps";
export { SummaryList, SummaryPointPreview, pickExamplePoints } from "./components/summary-list";
export type { ExamplePoint } from "./components/summary-list";
export { KeyConceptList } from "./components/key-concept-list";
export { EMPTY_FLASHCARDS, FlashcardList } from "./components/flashcard-list";
export { EMPTY_QUESTIONS, QuestionList } from "./components/question-list";
