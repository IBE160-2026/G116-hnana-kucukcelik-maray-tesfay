import {
  DOCUMENT_FRAMING,
  LANGUAGE_NAME,
  structuredCall,
  type AiCallContext,
  type AiUsage,
  type DocumentPageText,
} from "./call";
import type { AiFailureReason, AiOutcome } from "./errors";
import {
  POINTS_PER_SECTION,
  summariesOutputSchema,
  type DetailLevel,
  type OutputLanguage,
  type SummariesOutput,
} from "./schemas";

// The summaries call (Story 2.1): one structured-output Claude call that
// finds the Document's Sections and writes summary points for each. The
// gateway rules (framing, effort, time budget, failure mapping, one
// ai_calls row per attempt) live in ./call.ts. Output that fails
// validation fails the call; nothing is returned to save.

export {
  DEADLINE_MARGIN_MS,
  buildDocumentBlock,
  callLimits,
  type AiCallContext,
  type AiUsage,
  type CallLimits,
  type DocumentPageText,
} from "./call";

export type SummariesInput = {
  pages: readonly DocumentPageText[];
  pageCount: number;
  detailLevel: DetailLevel;
  outputLanguage: OutputLanguage;
};

/** One summary_points row as replace_material() takes it. */
export type SummaryPointRow = {
  section_index: number;
  section_title: string;
  section_first_page: number;
  section_last_page: number;
  point_index: number;
  text: string;
  source_pages: number[];
};

export type SummariesResult =
  | { ok: true; rows: SummaryPointRow[]; usage: AiUsage }
  | { ok: false; reason: AiFailureReason; outcome: AiOutcome; usage: AiUsage };

const SUMMARIES_MAX_TOKENS = 64_000;

/** Accepted points per Section: the target ±50 %. */
export function pointsRange(detailLevel: DetailLevel): { min: number; max: number } {
  const target = POINTS_PER_SECTION[detailLevel];
  return { min: Math.ceil(target * 0.5), max: Math.floor(target * 1.5) };
}

export function buildSystemPrompt(
  detailLevel: DetailLevel,
  outputLanguage: OutputLanguage,
): string {
  const target = POINTS_PER_SECTION[detailLevel];
  const { min, max } = pointsRange(detailLevel);
  return [
    "You write study summaries for a university student.",
    "",
    DOCUMENT_FRAMING,
    "",
    "1. Divide the document into Sections. Use its headings and slide titles to find them; where there are none, group consecutive pages that belong together. Each Section has a short title and a page range (first_page, last_page). Sections are listed in document order, their page ranges do not overlap, and every page number is between 1 and the last page of the document.",
    `2. For each Section, write between ${min} and ${max} summary points (aim for ${target}). Each point is one or two self-contained sentences that state what the text says. Use only the document; add no outside facts.`,
    "3. For each point, give source_pages: the page numbers where its content appears. They must lie inside the Section's page range.",
    "",
    `Write every title and point in ${LANGUAGE_NAME[outputLanguage]}, whatever language the document is in.`,
  ].join("\n");
}

/**
 * The checks a schema cannot express. Returns the rows to save, or null if
 * any rule is broken (then nothing is saved).
 */
export function validateSummaries(
  output: SummariesOutput,
  pageCount: number,
  detailLevel: DetailLevel,
): SummaryPointRow[] | null {
  const { min, max } = pointsRange(detailLevel);
  if (output.sections.length === 0) return null;
  const rows: SummaryPointRow[] = [];
  let previousLast = 0;
  for (const [sectionIndex, section] of output.sections.entries()) {
    const { first_page: first, last_page: last } = section;
    if (first < 1 || last < first || last > pageCount) return null;
    // Document order, no overlap.
    if (first <= previousLast) return null;
    previousLast = last;
    const title = section.title.trim();
    if (!title) return null;
    if (section.points.length < min || section.points.length > max) return null;
    for (const [pointIndex, point] of section.points.entries()) {
      const text = point.text.trim();
      if (!text) return null;
      if (point.source_pages.length === 0) return null;
      if (point.source_pages.some((p) => p < first || p > last)) return null;
      rows.push({
        section_index: sectionIndex,
        section_title: title,
        section_first_page: first,
        section_last_page: last,
        point_index: pointIndex,
        text,
        source_pages: [...new Set(point.source_pages)].sort((a, b) => a - b),
      });
    }
  }
  return rows;
}

/**
 * Generates the summary points for one Document. Never throws; always
 * writes one ai_calls row for the attempt.
 */
export async function generateSummaries(
  input: SummariesInput,
  ctx: AiCallContext,
): Promise<SummariesResult> {
  return structuredCall(
    {
      system: buildSystemPrompt(input.detailLevel, input.outputLanguage),
      pages: input.pages,
      maxTokens: SUMMARIES_MAX_TOKENS,
      schema: summariesOutputSchema,
      validate: (parsed) => validateSummaries(parsed, input.pageCount, input.detailLevel),
    },
    ctx,
  );
}
