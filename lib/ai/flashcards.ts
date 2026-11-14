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
import {
  BACK_MAX,
  FRONT_MAX,
  flashcardsOutputSchema,
  type FlashcardsOutput,
  type OutputLanguage,
} from "./schemas";

// The flashcards call (Story 2.3, FR13): one structured-output Claude call
// over the Document's page text that returns question/answer cards with
// their source pages. Gateway rules live in ./call.ts. After parsing: the
// card count within flashcardRange(pageCount), front and back non-empty,
// pages within the Document. Detail Level does not apply.

export type FlashcardsInput = {
  pages: readonly DocumentPageText[];
  pageCount: number;
  outputLanguage: OutputLanguage;
};

/** One flashcards row as replace_material() takes it. */
export type FlashcardRow = {
  position: number;
  front: string;
  back: string;
  source_pages: number[];
};

export type FlashcardsResult = CallResult<FlashcardRow[]>;

const FLASHCARDS_MAX_TOKENS = 32_000;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * The accepted number of cards for a Document of `pageCount` pages:
 * low = clamp(round(p × 15/30), 5, 55),
 * high = clamp(max(round(p × 40/30), low + 5), 5, 60).
 * 30 pages → 15–40; 3 pages → 5–10; 150 pages → 55–60.
 */
export function flashcardRange(pageCount: number): { low: number; high: number } {
  const low = clamp(Math.round((pageCount * 15) / 30), 5, 55);
  const high = clamp(Math.max(Math.round((pageCount * 40) / 30), low + 5), 5, 60);
  return { low, high };
}

/**
 * The checks a schema cannot express. Returns the rows to save, or null if
 * any rule is broken (then nothing is saved).
 */
export function validateFlashcards(
  output: FlashcardsOutput,
  pageCount: number,
): FlashcardRow[] | null {
  const { low, high } = flashcardRange(pageCount);
  if (output.cards.length < low || output.cards.length > high) return null;
  const rows: FlashcardRow[] = [];
  for (const [position, card] of output.cards.entries()) {
    const front = card.front.trim();
    const back = card.back.trim();
    if (!front || !back) return null;
    if (!pagesWithin(card.source_pages, pageCount)) return null;
    rows.push({ position, front, back, source_pages: sortedPages(card.source_pages) });
  }
  return rows;
}

export function buildFlashcardsPrompt(
  pageCount: number,
  outputLanguage: OutputLanguage,
): string {
  const { low, high } = flashcardRange(pageCount);
  return [
    "You write flashcards for a university student.",
    "",
    DOCUMENT_FRAMING,
    "",
    `1. Write between ${low} and ${high} flashcards that cover the document's most important content. Each card has a front (a question or a term) and a back (a short, self-contained answer).`,
    `   Write at least ${low} and at most ${high} cards; any other number is rejected. Each front is at most ${FRONT_MAX} characters and each back at most ${BACK_MAX} characters.`,
    "2. Use only the document; add no outside facts.",
    "3. For each card, give source_pages: the page numbers where its answer appears. Every page number is between 1 and the last page of the document.",
    "",
    `Write every front and back in ${LANGUAGE_NAME[outputLanguage]}, whatever language the document is in.`,
  ].join("\n");
}

/**
 * Generates the flashcards for one Document. Never throws; always writes
 * one ai_calls row for the attempt.
 */
export async function generateFlashcards(
  input: FlashcardsInput,
  ctx: AiCallContext,
): Promise<FlashcardsResult> {
  return structuredCall(
    {
      system: buildFlashcardsPrompt(input.pageCount, input.outputLanguage),
      pages: input.pages,
      maxTokens: FLASHCARDS_MAX_TOKENS,
      schema: flashcardsOutputSchema,
      validate: (parsed) => validateFlashcards(parsed, input.pageCount),
    },
    ctx,
  );
}
