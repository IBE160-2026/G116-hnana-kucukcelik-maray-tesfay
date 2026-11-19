// Public surface of features/quiz (Story 3.2, 3.3): taking a Document's quiz
// of multiple-choice and short-answer Questions with feedback after each
// answer (FR22, FR23, FR24, AD-9). The only code that creates quiz_attempts
// (startQuiz), calls answer_question (answerQuestion), short_answer_context
// and submit_short_answer (submitShortAnswer) and skip_question
// (skipQuestion), and reads question_answers and question_skips. Other code
// imports only from here.

export { startQuiz } from "./start-quiz-action";
export type { StartQuizResult } from "./start-quiz-action";
export { answerQuestion } from "./answer-action";
export type { AnswerData, AnswerResult } from "./answer-action";
export { submitShortAnswer } from "./short-answer-action";
export { skipQuestion } from "./skip-action";
export type { ShortAnswerActionResult, ShortAnswerData } from "./short-answer-result";
export { DAILY_FEEDBACK_CAP } from "./cap";
export { getQuizAttempt, listAnsweredQuestionIds, listSkippedQuestionIds } from "./queries";
export type { QuizAttempt, QuizClient } from "./queries";
export { loadQuiz } from "./load-quiz";
export type { QuizData } from "./load-quiz";
export { formatScore } from "./format-score";
export { firstUnanswered, questionNumber } from "./order";
export {
  EMPTY_QUIZ,
  QUIZ_TEXT,
  QUIZ_TITLE,
  VERDICT_TEXT,
  answerErrorMessage,
  failureKindOf,
  questionHeading,
} from "./messages";
export { AnswerFeedback, QuizSession } from "./quiz-session";
export type { QuizScore, ShownFeedback } from "./quiz-session";
export { QuizSkeleton } from "./quiz-skeleton";
export { StartQuizItem } from "./start-quiz-button";
