// Splits the text of a .txt/.md file into fixed-size segments, one
// document_pages row each (AD-5). Pure, so the server and the tests can use
// it. The text is kept as written: joining the segments gives back the
// input, apart from whitespace-only runs that would make an empty segment.

import { UPLOAD_LIMITS } from "./limits";

// A preferred break must leave at least this share of the window in the
// segment, so one early paragraph break does not make a tiny segment.
const MIN_FILL = 0.5;

const isBlank = (text: string) => text.trim() === "";

/** The cut position after the last match of `pattern` in the window. */
function cutAfterLast(window: string, pattern: RegExp, min: number): number {
  let cut = -1;
  for (const match of window.matchAll(pattern)) {
    const end = match.index + match[0].length;
    if (end >= min) cut = end;
  }
  if (cut <= 0 || isBlank(window.slice(0, cut))) return -1;
  return cut;
}

/**
 * Segments of at most `max` characters (UTF-16 code units), each with some
 * non-whitespace text. A segment ends, in order of preference, after a
 * paragraph break (blank line), a line break or other whitespace; a word
 * longer than the window is cut at `max` (never inside a surrogate pair).
 * Whitespace-only text gives no segments. `max` must be an integer of at
 * least 2 (a RangeError otherwise), so a cut never splits a surrogate pair
 * and the loop always moves on.
 */
export function splitIntoSegments(
  text: string,
  max: number = UPLOAD_LIMITS.maxSegmentChars,
): string[] {
  if (!Number.isInteger(max) || max < 2) {
    throw new RangeError(`max must be an integer >= 2, got ${max}`);
  }
  const segments: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    if (isBlank(window)) {
      // A long whitespace run would only make an empty segment.
      rest = rest.slice(max);
      continue;
    }
    const min = Math.floor(max * MIN_FILL);
    // \r?\n: Windows (CRLF) line endings break the same way.
    let cut = cutAfterLast(window, /\r?\n[^\S\r\n]*\r?\n\s*/g, min);
    if (cut < 0) cut = cutAfterLast(window, /\r?\n\s*/g, min);
    if (cut < 0) cut = cutAfterLast(window, /\s+/g, min);
    if (cut < 0) {
      cut = max;
      const code = window.charCodeAt(max - 1);
      if (code >= 0xd800 && code <= 0xdbff) cut = max - 1;
    }
    segments.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (!isBlank(rest)) segments.push(rest);
  return segments;
}
