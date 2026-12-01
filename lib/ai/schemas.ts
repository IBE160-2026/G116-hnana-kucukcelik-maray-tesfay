import { z } from "zod";

// The AI output shapes (AD-7, AD-14). Defined once here; the gateway passes
// them to structured output (output_config.format) and the SDK parses the
// reply with them. Checks a schema cannot express (page ranges, Section
// order, points per Section, sentence counts, card counts, the quiz's
// multiple-choice share and distinct options) live in lib/ai/summaries.ts,
// key-concepts.ts, flashcards.ts and quiz.ts.

export const DETAIL_LEVELS = ["kort", "standard", "detaljert"] as const;
export type DetailLevel = (typeof DETAIL_LEVELS)[number];

export const OUTPUT_LANGUAGES = ["nb", "en"] as const;
export type OutputLanguage = (typeof OUTPUT_LANGUAGES)[number];

/** Target summary points per Section; the accepted range is ±50 %. */
export const POINTS_PER_SECTION: Record<DetailLevel, number> = {
  kort: 3,
  standard: 6,
  detaljert: 12,
};

export const summaryPointSchema = z.object({
  text: z.string().min(1).max(4000),
  source_pages: z.array(z.number().int()),
});

export const summarySectionSchema = z.object({
  title: z.string().min(1).max(300),
  first_page: z.number().int(),
  last_page: z.number().int(),
  points: z.array(summaryPointSchema),
});

/** The summaries step's output: Sections in Document order, with points. */
export const summariesOutputSchema = z.object({
  sections: z.array(summarySectionSchema),
});

export type SummariesOutput = z.infer<typeof summariesOutputSchema>;
export type SummarySection = z.infer<typeof summarySectionSchema>;

/** Length limits (characters) of the Story 2.3 outputs; the prompts state them. */
export const TERM_MAX = 200;
export const DEFINITION_MAX = 1000;
export const FRONT_MAX = 500;
export const BACK_MAX = 2000;

export const keyConceptSchema = z.object({
  term: z.string().min(1).max(TERM_MAX),
  definition: z.string().min(1).max(DEFINITION_MAX),
  source_pages: z.array(z.number().int()),
});

/** The key_concepts step's output (Story 2.3). */
export const keyConceptsOutputSchema = z.object({
  concepts: z.array(keyConceptSchema),
});

export type KeyConceptsOutput = z.infer<typeof keyConceptsOutputSchema>;

export const flashcardSchema = z.object({
  front: z.string().min(1).max(FRONT_MAX),
  back: z.string().min(1).max(BACK_MAX),
  source_pages: z.array(z.number().int()),
});

/** The flashcards step's output (Story 2.3). */
export const flashcardsOutputSchema = z.object({
  cards: z.array(flashcardSchema),
});

export type FlashcardsOutput = z.infer<typeof flashcardsOutputSchema>;

/** Length limits (characters) of the Story 2.4 quiz output; the prompt states them. */
export const QUESTION_MAX = 1000;
export const OPTION_MAX = 500;
export const EXPLANATION_MAX = 2000;
export const MODEL_ANSWER_MAX = 2000;

/** The number of options of a multiple-choice question. */
export const OPTION_COUNT = 4;

export const QUESTION_TYPES = ["multiple_choice", "short_answer"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const multipleChoiceQuestionSchema = z.object({
  type: z.literal("multiple_choice"),
  question: z.string().min(1).max(QUESTION_MAX),
  options: z.array(z.string().min(1).max(OPTION_MAX)),
  correct_option: z.number().int(),
  explanation: z.string().min(1).max(EXPLANATION_MAX),
  source_pages: z.array(z.number().int()),
});

export const shortAnswerQuestionSchema = z.object({
  type: z.literal("short_answer"),
  question: z.string().min(1).max(QUESTION_MAX),
  model_answer: z.string().min(1).max(MODEL_ANSWER_MAX),
  source_pages: z.array(z.number().int()),
});

/**
 * One quiz question. Structured output gets it as anyOf of the two object
 * shapes (each with its own required keys, no extra keys); the SDK's zod
 * parse then enforces the type literal.
 */
export const questionSchema = z.discriminatedUnion("type", [
  multipleChoiceQuestionSchema,
  shortAnswerQuestionSchema,
]);

/** The quiz step's output (Story 2.4). */
export const quizOutputSchema = z.object({
  questions: z.array(questionSchema),
});

export type QuizOutput = z.infer<typeof quizOutputSchema>;
export type QuizQuestion = z.infer<typeof questionSchema>;

/** Length limits (characters) of a short answer and its feedback (Story 3.3). */
export const ANSWER_TEXT_MAX = 4000;
export const FEEDBACK_MAX = 1000;

export const SHORT_ANSWER_VERDICTS = ["correct", "partly_correct", "incorrect"] as const;
export type ShortAnswerVerdict = (typeof SHORT_ANSWER_VERDICTS)[number];

/**
 * The short-answer evaluation (Story 3.3, Decision 9): the verdict and short
 * feedback. The trim and the length bounds are checked again after parsing
 * (lib/ai/feedback.ts), so a blank or too long feedback fails the call.
 */
export const shortAnswerEvaluationSchema = z.object({
  verdict: z.enum(SHORT_ANSWER_VERDICTS),
  feedback: z.string().trim().min(1).max(FEEDBACK_MAX),
});

export type ShortAnswerEvaluation = z.infer<typeof shortAnswerEvaluationSchema>;

// Document Q&A (Story 6.1 + 6.2, spec 6) -------------------------------------

/** Length limits (characters) of a Q&A question and Answer (Standardvalg 7.2). */
export const QA_QUESTION_MAX = 1000;
export const QA_ANSWER_MAX = 4000;
/**
 * The longest not-found Answer (review H1, 2026-12-02): it is shown without
 * a badge or grounding (Decision 6), so it is kept to a short statement that
 * the Document does not cover the question; a longer one fails the call.
 */
export const QA_NOT_FOUND_MAX = 600;
/** Earlier (question, Answer) pairs sent with a question (Standardvalg 7.3). */
export const QA_HISTORY_MAX_TURNS = 10;

/**
 * One Answer (spec 6, 5.1): found false means the Document does not contain
 * the answer, and then source_pages must be empty (checked again after
 * parsing in lib/ai/qa.ts, together with the page range).
 */
export const qaAnswerSchema = z.object({
  found: z.boolean(),
  answer: z.string().trim().min(1).max(QA_ANSWER_MAX),
  source_pages: z.array(z.number().int()),
});

export type QaAnswerOutput = z.infer<typeof qaAnswerSchema>;
