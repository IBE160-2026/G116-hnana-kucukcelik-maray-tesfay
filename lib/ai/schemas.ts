import { z } from "zod";

// The AI output shapes (AD-7, AD-14). Defined once here; the gateway passes
// them to structured output (output_config.format) and the SDK parses the
// reply with them. Checks a schema cannot express (page ranges, Section
// order, points per Section, sentence counts, card counts) live in
// lib/ai/summaries.ts, key-concepts.ts and flashcards.ts.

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
