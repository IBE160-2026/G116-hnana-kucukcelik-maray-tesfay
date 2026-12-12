// Public surface of features/quiz (Story 3.2, 3.3): taking a Document's quiz
// of multiple-choice and short-answer Questions with feedback after each
// answer (FR22, FR23, FR24, AD-9). The only code that creates quiz_attempts
// (startQuiz), calls answer_question (answerQuestion), short_answer_context
// and submit_short_answer (submitShortAnswer) and skip_question
// (skipQuestion), and reads question_answers and question_skips. Other code
// imports only from here, with one documented exception (Story 5.2 review
// E9): the Course page's client component WeakPointsList imports
// StartWeakPointsQuizButton directly from "./start-weak-points-quiz-button",
// because this index also re-exports server-only reads (loadQuiz,
// loadCourseQuiz and their Supabase queries) that must stay out of the
// client bundle. That file holds only the client button and its Server
// Action reference. Story 5.2 adds the weak-points quiz of a Course
// (FR27): startWeakPointsQuiz (the only caller of start_weak_points_quiz),
// its button and the course route's loader (the only reader of
// quiz_attempt_questions).
// Story 5.3 (FR25): the quiz history of a Course (listCourseQuizHistory,
// the only list of attempts) and the trend's previous count
// (getPreviousWeakPointCount), both read from quiz_attempts with the
// caller's user session; the Course page's section QuizHistory (no hooks,
// rendered by the page's Server Component) and the pure text functions.

export { startQuiz } from "./start-quiz-action";
export type { StartQuizResult } from "./start-quiz-action";
// Story 5.2 (FR27): the weak-points quiz of a Course.
export { startWeakPointsQuiz } from "./start-weak-points-quiz-action";
export type { StartWeakPointsQuizResult } from "./start-weak-points-quiz-action";
export { StartWeakPointsQuizButton } from "./start-weak-points-quiz-button";
export { loadCourseQuiz } from "./load-course-quiz";
export type { CourseQuizData } from "./load-course-quiz";
export { answerQuestion } from "./answer-action";
export type { AnswerData, AnswerResult } from "./answer-action";
export { submitShortAnswer } from "./short-answer-action";
export { skipQuestion } from "./skip-action";
export type { ShortAnswerActionResult, ShortAnswerData } from "./short-answer-result";
export { DAILY_FEEDBACK_CAP } from "./cap";
export {
  QUIZ_HISTORY_LIMIT,
  getCourseQuizAttempt,
  getPreviousWeakPointCount,
  getQuizAttempt,
  listAllAnsweredQuestionIds,
  listAllSkippedQuestionIds,
  listAnsweredQuestionIds,
  listAttemptQuestionIds,
  listCourseQuizHistory,
  listCourseQuizHistoryOrEmpty,
  listSkippedQuestionIds,
} from "./queries";
export type { QuizAttempt, QuizClient, QuizHistoryEntry } from "./queries";
// Story 5.3 (FR25): the history section and its text.
export { QuizHistory, quizHistoryRowText } from "./quiz-history";
export { WeakPointTrend } from "./weak-point-trend";
export { formatQuizDate, formatWeakPointTrend } from "./history-format";
export type { WeakPointTrendText } from "./history-format";
export { loadQuiz } from "./load-quiz";
export type { QuizData } from "./load-quiz";
export { formatScore } from "./format-score";
export { firstUnanswered, questionNumber } from "./order";
export {
  EMPTY_QUIZ,
  QUIZ_TEXT,
  QUIZ_TITLE,
  VERDICT_TEXT,
  WEAK_POINTS_QUIZ_TITLE,
  answerErrorMessage,
  failureKindOf,
  questionHeading,
  startWeakPointsErrorMessage,
} from "./messages";
export { AnswerFeedback, QuizSession } from "./quiz-session";
export type { QuizScore, SessionQuestion, ShownFeedback } from "./quiz-session";
export { QuizSkeleton } from "./quiz-skeleton";
export { StartQuizButton, StartQuizItem } from "./start-quiz-button";
