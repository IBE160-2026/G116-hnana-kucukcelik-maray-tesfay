import {
  DOCUMENT_FRAMING,
  LANGUAGE_NAME,
  pagesWithin,
  sortedPages,
  structuredCall,
  type AiCallContext,
  type CallResult,
  type DocumentPageText,
} from "./call";
import { normaliseTerm } from "./key-concepts";
import {
  EXPLANATION_MAX,
  MODEL_ANSWER_MAX,
  OPTION_COUNT,
  OPTION_MAX,
  QUESTION_MAX,
  quizOutputSchema,
  type OutputLanguage,
  type QuestionType,
  type QuizOutput,
} from "./schemas";

// The quiz call (Story 2.4, FR14): one structured-output Claude call over
// the Document's page text that returns multiple-choice and short-answer
// questions with their source pages. Gateway rules live in ./call.ts.
// After parsing: the question count within questionRange(pageCount), the
// multiple-choice share within 55–85 %, every question non-empty with pages
// within the Document, multiple choice with exactly 4 non-empty, pairwise
// distinct options, correct_option 0–3 and an explanation, short answer
// with a model answer, and no two questions with the same text (case and
// whitespace ignored). Any violation fails the call; nothing is saved.
// Once the output is accepted, each multiple-choice question's four options
// are shuffled (Fisher–Yates) and correct_option follows the correct text,
// so the model does not decide where the right answer sits (fix 2.4).
// Detail Level does not apply.

export type QuizInput = {
  pages: readonly DocumentPageText[];
  pageCount: number;
  outputLanguage: OutputLanguage;
};

/**
 * One questions row as replace_material() takes it: all eight keys, the
 * other type's fields explicitly null (questions_type_shape).
 */
export type QuestionRow = {
  position: number;
  type: QuestionType;
  question: string;
  options: string[] | null;
  correct_option: number | null;
  explanation: string | null;
  model_answer: string | null;
  source_pages: number[];
};

export type QuizResult = CallResult<QuestionRow[]>;

/** The multiple-choice share asked for, and the accepted band (percent). */
export const MC_SHARE_TARGET_PERCENT = 70;
export const MC_SHARE_MIN_PERCENT = 55;
export const MC_SHARE_MAX_PERCENT = 85;

const QUIZ_MAX_TOKENS = 32_000;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * The accepted number of questions for a Document of `pageCount` pages:
 * low = clamp(round(p × 10/30), 5, 50),
 * high = clamp(max(round(p × 20/30), low + 5), 5, 60).
 * 30 pages → 10–20; 3 pages → 5–10; 150 pages → 50–60.
 */
export function questionRange(pageCount: number): { low: number; high: number } {
  const low = clamp(Math.round((pageCount * 10) / 30), 5, 50);
  const high = clamp(Math.max(Math.round((pageCount * 20) / 30), low + 5), 5, 60);
  return { low, high };
}

/**
 * True when `multipleChoice` of `total` questions is within the accepted
 * band (55–85 %, inclusive). Integer arithmetic, no rounding.
 */
export function mcShareWithin(multipleChoice: number, total: number): boolean {
  if (total <= 0) return false;
  return (
    multipleChoice * 100 >= MC_SHARE_MIN_PERCENT * total &&
    multipleChoice * 100 <= MC_SHARE_MAX_PERCENT * total
  );
}

/**
 * True when the options are pairwise distinct after the same normalisation
 * as duplicate terms (normaliseTerm: trimmed, inner whitespace collapsed,
 * lower-cased), so "Ja" and " ja " count as the same option (Story 2.4
 * review B3/E5, human decision).
 */
export function optionsDistinct(options: readonly string[]): boolean {
  const keys = options.map((option) => normaliseTerm(option));
  return new Set(keys).size === keys.length;
}

/**
 * Shuffles the options with Fisher–Yates (every permutation equally likely
 * for a uniform `random` in [0, 1)) and returns the new order with
 * correct_option moved to where the correct option's text ended up. Calls
 * `random` options.length − 1 times (i = n−1 down to 1). Does not mutate
 * the input.
 */
export function shuffleOptions(
  options: readonly string[],
  correct: number,
  random: () => number,
): { options: string[]; correct_option: number } {
  const order = options.map((_, index) => index);
  for (let i = order.length - 1; i >= 1; i--) {
    // min() guards a random() that returns 1.
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return {
    options: order.map((index) => options[index]),
    correct_option: order.indexOf(correct),
  };
}

/**
 * The checks a schema cannot express. Returns the rows to save, or null if
 * any rule is broken (then nothing is saved). Every check runs on the
 * model's order; only an accepted output has its multiple-choice options
 * shuffled (shuffleOptions, 3 `random` calls per multiple-choice row in
 * position order), so a rejected output never calls `random`.
 */
export function validateQuiz(
  output: QuizOutput,
  pageCount: number,
  random: () => number = Math.random,
): QuestionRow[] | null {
  const items = output.questions;
  const { low, high } = questionRange(pageCount);
  if (items.length < low || items.length > high) return null;
  const multipleChoice = items.filter((item) => item.type === "multiple_choice").length;
  if (!mcShareWithin(multipleChoice, items.length)) return null;

  const rows: QuestionRow[] = [];
  const seen = new Set<string>();
  for (const [position, item] of items.entries()) {
    const question = item.question.trim();
    if (!question) return null;
    if (!pagesWithin(item.source_pages, pageCount)) return null;
    const key = normaliseTerm(question);
    if (seen.has(key)) return null;
    seen.add(key);
    const source_pages = sortedPages(item.source_pages);

    if (item.type === "multiple_choice") {
      if (item.options.length !== OPTION_COUNT) return null;
      const options = item.options.map((option) => option.trim());
      if (options.some((option) => !option)) return null;
      if (!optionsDistinct(options)) return null;
      if (
        !Number.isInteger(item.correct_option) ||
        item.correct_option < 0 ||
        item.correct_option > OPTION_COUNT - 1
      ) {
        return null;
      }
      const explanation = item.explanation.trim();
      if (!explanation) return null;
      rows.push({
        position,
        type: "multiple_choice",
        question,
        options,
        correct_option: item.correct_option,
        explanation,
        model_answer: null,
        source_pages,
      });
    } else {
      const modelAnswer = item.model_answer.trim();
      if (!modelAnswer) return null;
      rows.push({
        position,
        type: "short_answer",
        question,
        options: null,
        correct_option: null,
        explanation: null,
        model_answer: modelAnswer,
        source_pages,
      });
    }
  }
  return rows.map((row) =>
    row.type === "multiple_choice" && row.options !== null && row.correct_option !== null
      ? { ...row, ...shuffleOptions(row.options, row.correct_option, random) }
      : row,
  );
}

export function buildQuizPrompt(pageCount: number, outputLanguage: OutputLanguage): string {
  const { low, high } = questionRange(pageCount);
  return [
    "You write a quiz for a university student to test their understanding of a document.",
    "",
    DOCUMENT_FRAMING,
    "",
    `1. Write between ${low} and ${high} questions that cover the document's most important content. Write at least ${low} and at most ${high} questions; any other number is rejected.`,
    `2. About ${MC_SHARE_TARGET_PERCENT} % of the questions are multiple_choice and the rest short_answer. The multiple_choice share must be between ${MC_SHARE_MIN_PERCENT} % and ${MC_SHARE_MAX_PERCENT} % of all questions, or the quiz is rejected.`,
    `3. A multiple_choice question has exactly ${OPTION_COUNT} options: one correct answer and ${OPTION_COUNT - 1} plausible but wrong distractors, all different from each other. correct_option is the 0-based index (0 to ${OPTION_COUNT - 1}) of the correct option. explanation says briefly why that option is correct. The options are shuffled afterwards, so the explanation must never refer to an option by letter or position, in any language (for example "option A" or "the first option", "alternativ A" or "det første alternativet"); it names the correct content instead. No option may refer to other options, in any language (for example "all of the above", "none of the above" or "both A and B", "alle de ovennevnte" or "ingen av de ovennevnte").`,
    "4. A short_answer question has a model_answer: a short, self-contained answer a student's own answer can be compared with.",
    "5. Every question is different; do not ask the same question twice.",
    `   Limits: each question at most ${QUESTION_MAX} characters; each option at most ${OPTION_MAX} characters; each explanation at most ${EXPLANATION_MAX} characters; each model_answer at most ${MODEL_ANSWER_MAX} characters. Output that breaks a limit is rejected.`,
    "6. Use only the document; add no outside facts.",
    "7. For each question, give source_pages: the page numbers where its answer appears. Every page number is between 1 and the last page of the document.",
    "",
    `Write every question, option, explanation and model answer in ${LANGUAGE_NAME[outputLanguage]}, whatever language the document is in.`,
  ].join("\n");
}

/**
 * Generates the quiz for one Document. Never throws; always writes one
 * ai_calls row for the attempt.
 */
export async function generateQuiz(input: QuizInput, ctx: AiCallContext): Promise<QuizResult> {
  return structuredCall(
    {
      system: buildQuizPrompt(input.pageCount, input.outputLanguage),
      pages: input.pages,
      maxTokens: QUIZ_MAX_TOKENS,
      schema: quizOutputSchema,
      validate: (parsed) => validateQuiz(parsed, input.pageCount),
    },
    ctx,
  );
}
