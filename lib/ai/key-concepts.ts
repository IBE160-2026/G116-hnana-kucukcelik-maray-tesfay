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
  DEFINITION_MAX,
  TERM_MAX,
  keyConceptsOutputSchema,
  type KeyConceptsOutput,
  type OutputLanguage,
} from "./schemas";

// The key_concepts call (Story 2.3, FR12): one structured-output Claude call
// over the Document's page text that returns terms with short definitions
// and their source pages. Gateway rules live in ./call.ts. After parsing:
// 1–60 items, every definition at most two sentences, pages within the
// Document; duplicate terms are dropped (first kept) and the list is
// ordered by each term's lowest source page. Detail Level does not apply.

export type KeyConceptsInput = {
  pages: readonly DocumentPageText[];
  pageCount: number;
  outputLanguage: OutputLanguage;
};

/** One key_concepts row as replace_material() takes it. */
export type KeyConceptRow = {
  position: number;
  term: string;
  definition: string;
  source_pages: number[];
};

export type KeyConceptsResult = CallResult<KeyConceptRow[]>;

export const KEY_CONCEPTS_MIN = 1;
export const KEY_CONCEPTS_MAX = 60;
export const MAX_DEFINITION_SENTENCES = 2;

const KEY_CONCEPTS_MAX_TOKENS = 32_000;

/** Abbreviations whose full stops do not end a sentence. */
export const SENTENCE_ABBREVIATIONS = [
  "f.eks.",
  "bl.a.",
  "dvs.",
  "osv.",
  "ca.",
  "e.g.",
  "i.e.",
  "etc.",
  "jf.",
  "mv.",
  "o.l.",
  "nr.",
] as const;

const ABBREVIATION_PATTERN = new RegExp(
  `(^|[^\\p{L}\\p{N}])(${SENTENCE_ABBREVIATIONS.map((a) => a.replace(/\./g, "\\.")).join("|")})`,
  "giu",
);

/**
 * A sentence end: "!" or "?", or a full stop not directly after a digit
 * ("1. normalform", "17. mai" are ordinals, not ends), optionally followed
 * by more terminators and closing quotes or brackets, then whitespace or
 * the end of the text.
 */
const SENTENCE_END = /(?:[!?]|(?<!\p{N})\.)[.!?]*["'”’»)\]]*(?=\s|$)/u;

/**
 * The number of sentences in `text`: pieces split at sentence ends (see
 * SENTENCE_END), after removing the full stops of the listed abbreviations
 * (case-insensitive, at a word start).
 */
export function countSentences(text: string): number {
  const masked = text.replace(
    ABBREVIATION_PATTERN,
    (_match, before: string, abbreviation: string) =>
      before + abbreviation.replace(/\./g, ""),
  );
  return masked
    .split(new RegExp(SENTENCE_END.source, "gu"))
    .filter((piece) => piece.trim().length > 0).length;
}

/** A term for duplicate detection: lower-cased, trimmed, inner whitespace collapsed. */
export function normaliseTerm(term: string): string {
  return term.trim().replace(/\s+/gu, " ").toLowerCase();
}

/**
 * The checks a schema cannot express. Returns the rows to save, or null if
 * any rule is broken (then nothing is saved).
 */
export function validateKeyConcepts(
  output: KeyConceptsOutput,
  pageCount: number,
): KeyConceptRow[] | null {
  const items = output.concepts;
  if (items.length < KEY_CONCEPTS_MIN || items.length > KEY_CONCEPTS_MAX) return null;

  const kept: { term: string; definition: string; pages: number[] }[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const term = item.term.trim().replace(/\s+/gu, " ");
    const definition = item.definition.trim();
    if (!term || !definition) return null;
    if (countSentences(definition) > MAX_DEFINITION_SENTENCES) return null;
    if (!pagesWithin(item.source_pages, pageCount)) return null;
    const key = normaliseTerm(term);
    if (seen.has(key)) continue; // a later duplicate: dropped, first kept
    seen.add(key);
    kept.push({ term, definition, pages: sortedPages(item.source_pages) });
  }

  // First appearance in the Document: lowest source page; stable for ties.
  const ordered = kept
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.pages[0] - b.item.pages[0] || a.index - b.index)
    .map(({ item }) => item);

  return ordered.map((item, position) => ({
    position,
    term: item.term,
    definition: item.definition,
    source_pages: item.pages,
  }));
}

export function buildKeyConceptsPrompt(outputLanguage: OutputLanguage): string {
  return [
    "You pick out the key concepts of a document for a university student.",
    "",
    DOCUMENT_FRAMING,
    "",
    `1. List the document's key concepts: the terms a student must know to understand it. Give between ${KEY_CONCEPTS_MIN} and ${KEY_CONCEPTS_MAX} concepts, each term once.`,
    `2. For each concept, write a definition of at most ${MAX_DEFINITION_SENTENCES} sentences that states what the document says about it. Use only the document; add no outside facts.`,
    `   Limits: each term at most ${TERM_MAX} characters; each definition at most ${DEFINITION_MAX} characters and at most ${MAX_DEFINITION_SENTENCES} sentences. Output that breaks a limit is rejected.`,
    "3. For each concept, give source_pages: the page numbers where it is explained. Every page number is between 1 and the last page of the document.",
    "4. List the concepts in the order they first appear in the document.",
    "",
    `Write every term and definition in ${LANGUAGE_NAME[outputLanguage]}, whatever language the document is in.`,
  ].join("\n");
}

/**
 * Generates the key concepts for one Document. Never throws; always writes
 * one ai_calls row for the attempt.
 */
export async function generateKeyConcepts(
  input: KeyConceptsInput,
  ctx: AiCallContext,
): Promise<KeyConceptsResult> {
  return structuredCall(
    {
      system: buildKeyConceptsPrompt(input.outputLanguage),
      pages: input.pages,
      maxTokens: KEY_CONCEPTS_MAX_TOKENS,
      schema: keyConceptsOutputSchema,
      validate: (parsed) => validateKeyConcepts(parsed, input.pageCount),
    },
    ctx,
  );
}
