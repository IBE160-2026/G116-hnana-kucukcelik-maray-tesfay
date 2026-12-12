import {
  DOCUMENT_FRAMING,
  LANGUAGE_NAME,
  logAi,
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
// ai_calls row per attempt) live in ./call.ts. Mechanical rule breaks in
// the output are repaired, not rejected (spec fix-2-1): ranges clamped and
// sorted, overlaps clipped, bad points dropped, point counts truncated or
// accepted below the minimum. The call fails only when no Section is
// usable; then nothing is returned to save.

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
    "1. Divide the document into Sections. Use its headings and slide titles to find them; where there are none, group consecutive pages that belong together. Each Section has a short title and a page range (first_page, last_page). Sections are listed in document order. A Section may start on the page where the previous one ends (a new heading mid-page), and several Sections may share one page; otherwise their page ranges do not overlap. Every page number is between 1 and the last page of the document.",
    `2. For each Section, write between ${min} and ${max} summary points (aim for ${target}). Each point is one or two self-contained sentences that state what the text says. Use only the document; add no outside facts.`,
    "3. For each point, give source_pages: the page numbers where its content appears. They must lie inside the Section's page range.",
    "",
    `Write every title and point in ${LANGUAGE_NAME[outputLanguage]}, whatever language the document is in.`,
  ].join("\n");
}

/** Content-free codes for each repair validateSummaries makes (spec fix-2-1). */
export type SummaryRepairCode =
  | "range_clamped"
  | "range_reversed"
  | "sections_reordered"
  | "overlap_clamped"
  | "point_empty"
  | "source_pages_trimmed"
  | "point_no_source_pages"
  | "points_truncated"
  | "points_below_min"
  | "section_empty"
  | "title_fallback"
  | "no_usable_section";

/** The title used when the model's title is empty, from the repaired range. */
export function fallbackSectionTitle(
  first: number,
  last: number,
  outputLanguage: OutputLanguage,
): string {
  if (outputLanguage === "nb") {
    return first === last ? `Side ${first}` : `Side ${first}–${last}`;
  }
  return first === last ? `Page ${first}` : `Pages ${first}–${last}`;
}

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

/**
 * The checks a schema cannot express, as repairs (spec fix-2-1): every
 * mechanical rule break is fixed deterministically and reported through
 * `report` as a content-free code. Returns the rows to save, or null when
 * no Section survives (then nothing is saved).
 */
export function validateSummaries(
  output: SummariesOutput,
  pageCount: number,
  detailLevel: DetailLevel,
  outputLanguage: OutputLanguage = "nb",
  report: (code: SummaryRepairCode) => void = () => {},
): SummaryPointRow[] | null {
  const { min, max } = pointsRange(detailLevel);

  // 1. Clamp each range into 1..pageCount, then fix a reversed range.
  const ranged = output.sections.map((section, order) => {
    let first = clamp(section.first_page, 1, pageCount);
    let last = clamp(section.last_page, 1, pageCount);
    if (first !== section.first_page || last !== section.last_page) report("range_clamped");
    if (last < first) {
      [first, last] = [last, first];
      report("range_reversed");
    }
    return { section, order, first, last };
  });

  // 2. Stable sort by the repaired range.
  const sorted = [...ranged].sort((a, b) => a.first - b.first || a.last - b.last);
  if (sorted.some((entry, i) => entry.order !== i)) report("sections_reordered");

  const rows: SummaryPointRow[] = [];
  // The last page of the previous kept Section; a dropped one never counts.
  let previousLast = 0;
  let sectionIndex = 0;
  for (const entry of sorted) {
    let { first, last } = entry;

    // 3. A shared boundary page is valid; a real overlap is clipped.
    if (first < previousLast) {
      first = previousLast;
      last = Math.max(last, first);
      report("overlap_clamped");
    }

    // 4. Points: drop empty text; keep only pages inside the repaired range.
    const kept: { text: string; source_pages: number[] }[] = [];
    for (const point of entry.section.points) {
      const text = point.text.trim();
      if (!text) {
        report("point_empty");
        continue;
      }
      const inside = point.source_pages.filter((p) => p >= first && p <= last);
      if (inside.length < point.source_pages.length) report("source_pages_trimmed");
      if (inside.length === 0) {
        report("point_no_source_pages");
        continue;
      }
      kept.push({ text, source_pages: [...new Set(inside)].sort((a, b) => a - b) });
    }

    // 5. Point count: keep the first max; accept fewer than min.
    if (kept.length > max) {
      kept.length = max;
      report("points_truncated");
    } else if (kept.length > 0 && kept.length < min) {
      report("points_below_min");
    }

    // 6. No points left: the Section is dropped.
    if (kept.length === 0) {
      report("section_empty");
      continue;
    }

    // 7. Title, or a fallback from the repaired range.
    let title = entry.section.title.trim();
    if (!title) {
      title = fallbackSectionTitle(first, last, outputLanguage);
      report("title_fallback");
    }

    // Indexes are contiguous over what was kept.
    for (const [pointIndex, point] of kept.entries()) {
      rows.push({
        section_index: sectionIndex,
        section_title: title,
        section_first_page: first,
        section_last_page: last,
        point_index: pointIndex,
        text: point.text,
        source_pages: point.source_pages,
      });
    }
    sectionIndex += 1;
    previousLast = last;
  }

  // No usable Section.
  if (rows.length === 0) {
    report("no_usable_section");
    return null;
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
  // Repair codes and counts only, never titles, text or pages (NFR8).
  const repairs: Partial<Record<SummaryRepairCode, number>> = {};
  let validated: { rejected: boolean } | null = null;
  const result = await structuredCall(
    {
      system: buildSystemPrompt(input.detailLevel, input.outputLanguage),
      pages: input.pages,
      maxTokens: SUMMARIES_MAX_TOKENS,
      schema: summariesOutputSchema,
      validate: (parsed) => {
        const rows = validateSummaries(
          parsed,
          input.pageCount,
          input.detailLevel,
          input.outputLanguage,
          (code) => {
            repairs[code] = (repairs[code] ?? 0) + 1;
          },
        );
        validated = { rejected: rows === null };
        return rows;
      },
    },
    ctx,
  );
  // Only when validate ran: not on refusal, max_tokens or a parse error.
  // Needed: TypeScript does not track the assignment inside the validate closure.
  const outcome = validated as { rejected: boolean } | null;
  if (outcome?.rejected) {
    logAi("summaries_rejected", ctx, { repairs });
  } else if (outcome && Object.keys(repairs).length > 0) {
    logAi("summaries_repaired", ctx, { repairs });
  }
  return result;
}
