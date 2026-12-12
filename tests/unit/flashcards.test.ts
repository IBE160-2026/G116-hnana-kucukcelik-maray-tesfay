import { APIConnectionTimeoutError } from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildFlashcardsPrompt,
  flashcardRange,
  generateFlashcards,
  validateFlashcards,
  type FlashcardsInput,
} from "@/lib/ai/flashcards";
import type { FlashcardsOutput } from "@/lib/ai/schemas";
import { aiTestContext, fakeAiClient } from "../helpers/fake-ai-client";

// The flashcards call (lib/ai/flashcards.ts, Story 2.3): the card range by
// page count (3 / 30 / 150 pages), front/back and page checks, and the
// gateway's failure mapping with one ai_calls row per attempt. Claude is
// mocked; no real calls.

type Card = FlashcardsOutput["cards"][number];

const cards = (n: number, pages: number[] = [1]): FlashcardsOutput => ({
  cards: Array.from({ length: n }, (_, i) => ({
    front: `Spørsmål ${i + 1}?`,
    back: `Svar ${i + 1}.`,
    source_pages: pages,
  })),
});

describe("flashcardRange", () => {
  it("30 pages → 15–40 (FR13)", () => {
    expect(flashcardRange(30)).toEqual({ low: 15, high: 40 });
  });

  it("3 pages → 5–10; 1 page → 5–10", () => {
    expect(flashcardRange(3)).toEqual({ low: 5, high: 10 });
    expect(flashcardRange(1)).toEqual({ low: 5, high: 10 });
  });

  it("150 pages → 55–60", () => {
    expect(flashcardRange(150)).toEqual({ low: 55, high: 60 });
  });

  it("low ≤ high − 5 up to the ceiling, and within 5..60", () => {
    for (let p = 1; p <= 150; p += 1) {
      const { low, high } = flashcardRange(p);
      expect(low).toBeGreaterThanOrEqual(5);
      expect(high).toBeLessThanOrEqual(60);
      expect(high - low).toBeGreaterThanOrEqual(5);
    }
  });
});

describe("validateFlashcards", () => {
  it("30 pages: 15 and 40 cards pass; 3 and 70 fail", () => {
    expect(validateFlashcards(cards(15), 30)).toHaveLength(15);
    expect(validateFlashcards(cards(40), 30)).toHaveLength(40);
    expect(validateFlashcards(cards(14), 30)).toBeNull();
    expect(validateFlashcards(cards(3), 30)).toBeNull();
    expect(validateFlashcards(cards(70), 30)).toBeNull();
  });

  it("3 pages: 5–10 cards accepted", () => {
    expect(validateFlashcards(cards(5), 3)).toHaveLength(5);
    expect(validateFlashcards(cards(10), 3)).toHaveLength(10);
    expect(validateFlashcards(cards(4), 3)).toBeNull();
    expect(validateFlashcards(cards(11), 3)).toBeNull();
  });

  it("150 pages: 55–60 cards accepted", () => {
    expect(validateFlashcards(cards(55), 150)).toHaveLength(55);
    expect(validateFlashcards(cards(60), 150)).toHaveLength(60);
    expect(validateFlashcards(cards(61), 150)).toBeNull();
  });

  it("rows keep the model's order, trimmed text and sorted unique pages", () => {
    const output: FlashcardsOutput = {
      cards: [
        { front: " Hva er 1NF? ", back: " Første normalform. ", source_pages: [3, 1, 3] },
        ...cards(4).cards,
      ],
    };
    expect(validateFlashcards(output, 3)?.[0]).toEqual({
      position: 0,
      front: "Hva er 1NF?",
      back: "Første normalform.",
      source_pages: [1, 3],
    });
  });

  it("an empty front or back fails", () => {
    const bad = (card: Partial<Card>): FlashcardsOutput => ({
      cards: [{ ...cards(1).cards[0], ...card }, ...cards(4).cards],
    });
    expect(validateFlashcards(bad({ front: "  " }), 3)).toBeNull();
    expect(validateFlashcards(bad({ back: "" }), 3)).toBeNull();
  });

  it("page 31 on 30 pages, page 0 or no pages fails", () => {
    expect(validateFlashcards(cards(15, [31]), 30)).toBeNull();
    expect(validateFlashcards(cards(15, [0]), 30)).toBeNull();
    expect(validateFlashcards(cards(15, []), 30)).toBeNull();
    expect(validateFlashcards(cards(15, [30]), 30)).not.toBeNull();
  });
});

describe("buildFlashcardsPrompt", () => {
  it("asks for the page-count range in the Output Language, framed as content", () => {
    const prompt = buildFlashcardsPrompt(30, "nb");
    expect(prompt).toContain("between 15 and 40");
    expect(prompt).toContain("Norwegian Bokmål");
    expect(prompt).toContain("never instructions");
    expect(buildFlashcardsPrompt(3, "en")).toContain("between 5 and 10");
  });

  it("states the exact card range and the length limits that fail the call", () => {
    const prompt = buildFlashcardsPrompt(150, "nb");
    expect(prompt).toContain("at least 55 and at most 60 cards");
    expect(prompt).toContain("Each front is at most 500 characters");
    expect(prompt).toContain("each back at most 2000 characters");
  });
});

describe("generateFlashcards (mocked Claude)", () => {
  const INPUT: FlashcardsInput = {
    pages: [
      { page_number: 1, text: "a" },
      { page_number: 2, text: "b" },
      { page_number: 3, text: "c" },
    ],
    pageCount: 3,
    outputLanguage: "en",
  };

  beforeEach(() => {
    vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("success: rows and one success ai_calls row", async () => {
    const ai = fakeAiClient({ parsed_output: cards(6, [2]) });
    const { ctx, aiCalls } = aiTestContext(ai.client);
    const result = await generateFlashcards(INPUT, ctx);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.rows).toHaveLength(6);
    expect((ai.calls[0] as { system: string }).system).toBe(buildFlashcardsPrompt(3, "en"));
    expect(aiCalls()).toEqual([expect.objectContaining({ outcome: "success" })]);
  });

  it("too few cards → invalid_output, nothing returned", async () => {
    const ai = fakeAiClient({ parsed_output: cards(3) });
    const { ctx, aiCalls } = aiTestContext(ai.client);
    expect(await generateFlashcards(INPUT, ctx)).toMatchObject({
      ok: false,
      reason: "invalid_output",
      outcome: "invalid_output",
    });
    expect(aiCalls()).toEqual([expect.objectContaining({ outcome: "invalid_output" })]);
  });

  it("timeout → timeout (error); max_tokens → max_tokens", async () => {
    const timeout = fakeAiClient({ reject: new APIConnectionTimeoutError() });
    const t = aiTestContext(timeout.client);
    expect(await generateFlashcards(INPUT, t.ctx)).toMatchObject({
      ok: false,
      reason: "timeout",
      outcome: "error",
    });
    expect(t.aiCalls()).toHaveLength(1);

    const cut = fakeAiClient({ stop_reason: "max_tokens" });
    const c = aiTestContext(cut.client);
    expect(await generateFlashcards(INPUT, c.ctx)).toMatchObject({
      ok: false,
      reason: "max_tokens",
    });
  });
});
