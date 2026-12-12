import { describe, expect, it } from "vitest";
import { UPLOAD_LIMITS } from "@/features/documents/limits";
import { splitIntoSegments } from "@/features/documents/segments";

// splitIntoSegments (AD-5): .txt/.md text into segments of at most 3000
// characters, preferring paragraph, then line, then whitespace breaks.

const MAX = UPLOAD_LIMITS.maxSegmentChars;

/** Words of 9 letters plus a space: 10 characters each. */
const words = (count: number, letter = "a") =>
  Array.from({ length: count }, () => `${letter.repeat(9)} `).join("");

function expectValid(segments: string[], text: string, max: number = MAX) {
  expect(segments.join("")).toBe(text);
  for (const segment of segments) {
    expect(segment.length).toBeLessThanOrEqual(max);
    expect(segment.trim()).not.toBe("");
  }
}

describe("splitIntoSegments", () => {
  it("is 3000 characters by default", () => {
    expect(MAX).toBe(3000);
  });

  it("a 7000-character text gives 3 segments, nothing lost or duplicated", () => {
    const text = words(700);
    expect(text).toHaveLength(7000);
    const segments = splitIntoSegments(text);
    expect(segments).toHaveLength(3);
    expectValid(segments, text);
  });

  it("a text of exactly 3000 characters is one segment", () => {
    const text = "x".repeat(MAX);
    expect(splitIntoSegments(text)).toEqual([text]);
    expect(splitIntoSegments("kort tekst")).toEqual(["kort tekst"]);
  });

  it("3001 characters give two segments", () => {
    const text = words(300) + "b";
    const segments = splitIntoSegments(text);
    expect(segments).toHaveLength(2);
    expectValid(segments, text);
  });

  it("prefers a paragraph break over a later line break", () => {
    const first = words(200); // 2000
    const second = `${words(50)}\n${words(50)}`; // > 1000, has a line break
    const text = `${first}\n\n${second}`;
    const segments = splitIntoSegments(text);
    expect(segments[0]).toBe(`${first}\n\n`);
    expectValid(segments, text);
  });

  it("prefers a line break over a later space", () => {
    const text = `${words(200)}\n${words(200)}`;
    const segments = splitIntoSegments(text);
    expect(segments[0]).toBe(`${words(200)}\n`);
    expectValid(segments, text);
  });

  it("finds paragraph and line breaks with CRLF line endings", () => {
    const first = words(200);
    const paragraph = `${first}\r\n\r\n${words(50)}\r\n${words(60)}`;
    const p = splitIntoSegments(paragraph);
    expect(p[0]).toBe(`${first}\r\n\r\n`);
    expectValid(p, paragraph);

    const line = `${first}\r\n${words(200)}`;
    const l = splitIntoSegments(line);
    expect(l[0]).toBe(`${first}\r\n`);
    expectValid(l, line);
  });

  it("refuses a max that is not an integer of at least 2", () => {
    for (const bad of [0, -1, 1, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => splitIntoSegments("abc", bad)).toThrow(RangeError);
    }
    expect(splitIntoSegments("abc", 2)).toEqual(["ab", "c"]);
  });

  it("ignores a break so early that the segment would be tiny", () => {
    const text = `# Tittel\n\n${words(400)}`;
    const segments = splitIntoSegments(text);
    expect(segments[0].length).toBeGreaterThan(MAX / 2);
    expectValid(segments, text);
  });

  it("keeps Markdown as written", () => {
    const text = "# Uke 5\n\n## Datamodellering\n\n- **Entitet**: en ting\n";
    expect(splitIntoSegments(text)).toEqual([text]);
  });

  it("cuts a word longer than the limit at the limit", () => {
    const text = "y".repeat(MAX * 2 + 10);
    const segments = splitIntoSegments(text);
    expect(segments.map((s) => s.length)).toEqual([MAX, MAX, 10]);
    expectValid(segments, text);
  });

  it("never splits a surrogate pair", () => {
    const text = "a" + "😀".repeat(MAX);
    const segments = splitIntoSegments(text);
    expect(segments.join("")).toBe(text);
    for (const segment of segments) {
      expect(segment.length).toBeLessThanOrEqual(MAX);
      expect(segment.isWellFormed()).toBe(true);
    }
  });

  it("whitespace-only text gives no segments", () => {
    expect(splitIntoSegments("")).toEqual([]);
    expect(splitIntoSegments("  \n\n\t ")).toEqual([]);
    expect(splitIntoSegments(" ".repeat(MAX * 2))).toEqual([]);
  });

  it("drops a whitespace-only tail instead of making an empty segment", () => {
    const text = "z".repeat(MAX) + " ".repeat(20);
    expect(splitIntoSegments(text)).toEqual(["z".repeat(MAX)]);
  });

  it("works with a smaller limit", () => {
    const text = "en to tre fire fem seks sju åtte ni ti";
    const segments = splitIntoSegments(text, 10);
    expectValid(segments, text, 10);
  });

  it("a long text needs more than 150 segments", () => {
    expect(splitIntoSegments(words(54_000)).length).toBe(180);
  });
});
