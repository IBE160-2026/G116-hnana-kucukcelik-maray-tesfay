import { APIConnectionTimeoutError, APIError, AnthropicError } from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildQuizPrompt,
  generateQuiz,
  mcShareWithin,
  optionsDistinct,
  questionRange,
  shuffleOptions,
  validateQuiz,
  type QuizInput,
} from "@/lib/ai/quiz";
import { OPTION_COUNT, OPTION_MAX, quizOutputSchema, type QuizOutput, type QuizQuestion } from "@/lib/ai/schemas";
import { aiTestContext, fakeAiClient } from "../helpers/fake-ai-client";

// The quiz call (lib/ai/quiz.ts, Story 2.4): the question range by page
// count (3 / 30 / 150 pages), the multiple-choice share band, option
// distinctness, question dedup, the page range, the rows replace_material
// takes, and the gateway's failure mapping with one ai_calls row per
// attempt. Claude is mocked; no real calls.

type Mc = Extract<QuizQuestion, { type: "multiple_choice" }>;
type Sa = Extract<QuizQuestion, { type: "short_answer" }>;

const mc = (i: number, pages: number[] = [1]): Mc => ({
  type: "multiple_choice",
  question: `Flervalg ${i}?`,
  options: [`A${i}`, `B${i}`, `C${i}`, `D${i}`],
  correct_option: i % 4,
  explanation: `Forklaring ${i}.`,
  source_pages: pages,
});

const sa = (i: number, pages: number[] = [1]): Sa => ({
  type: "short_answer",
  question: `Kortsvar ${i}?`,
  model_answer: `Modellsvar ${i}.`,
  source_pages: pages,
});

/** `total` questions, `mcCount` of them multiple choice (first), pages for all. */
const quiz = (total: number, mcCount: number, pages: number[] = [1]): QuizOutput => ({
  questions: Array.from({ length: total }, (_, i) =>
    i < mcCount ? mc(i, pages) : sa(i, pages),
  ),
});

/** A quiz of `total` questions with a ~70 % multiple-choice share. */
const ok = (total: number, pages?: number[]) => quiz(total, Math.round(total * 0.7), pages);

/** A `random` that makes Fisher–Yates pick j = i every step (no swaps). */
const IDENTITY = () => 0.999;

/** A deterministic `random` that returns `values` in turn and counts calls. */
const sequence = (values: number[]) => {
  let calls = 0;
  const random = () => {
    const value = values[calls % values.length];
    calls += 1;
    return value;
  };
  return { random, calls: () => calls };
};

/** mulberry32: a small seeded PRNG for the uniformity test (deterministic). */
const mulberry32 = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** Replace question `index` of a valid 10-question quiz (3-page Document). */
const withQuestion = (index: number, question: QuizQuestion): QuizOutput => {
  const base = ok(10);
  base.questions[index] = question;
  return base;
};

describe("questionRange", () => {
  it("30 pages → 10–20 (FR14: at least 10)", () => {
    expect(questionRange(30)).toEqual({ low: 10, high: 20 });
  });

  it("3 pages → 5–10; 1 page → 5–10", () => {
    expect(questionRange(3)).toEqual({ low: 5, high: 10 });
    expect(questionRange(1)).toEqual({ low: 5, high: 10 });
  });

  it("150 pages → 50–60", () => {
    expect(questionRange(150)).toEqual({ low: 50, high: 60 });
  });

  it("rounds to nearest: 20 pages → 7–13 (6.67 → 7, 13.33 → 13)", () => {
    expect(questionRange(20)).toEqual({ low: 7, high: 13 });
  });

  it("low is capped at 50: 200 pages → low 50 (66.67 uncapped)", () => {
    expect(questionRange(200).low).toBe(50);
  });

  it("low ≤ high − 5 up to the ceiling, and within 5..60", () => {
    for (let p = 1; p <= 200; p += 1) {
      const { low, high } = questionRange(p);
      expect(low).toBeGreaterThanOrEqual(5);
      expect(high).toBeLessThanOrEqual(60);
      expect(high - low).toBeGreaterThanOrEqual(5);
    }
  });
});

describe("mcShareWithin", () => {
  it("accepts 55–85 % inclusive, rejects outside", () => {
    expect(mcShareWithin(14, 20)).toBe(true); // 70 %
    expect(mcShareWithin(11, 20)).toBe(true); // 55 %
    expect(mcShareWithin(17, 20)).toBe(true); // 85 %
    expect(mcShareWithin(10, 20)).toBe(false); // 50 %
    expect(mcShareWithin(18, 20)).toBe(false); // 90 %
    expect(mcShareWithin(4, 20)).toBe(false); // 20 %
    expect(mcShareWithin(0, 0)).toBe(false);
  });

  it("every count in every range has at least one accepted share", () => {
    for (let n = 5; n <= 60; n += 1) {
      const accepted = Array.from({ length: n + 1 }, (_, m) => m).filter((m) =>
        mcShareWithin(m, n),
      );
      expect(accepted.length).toBeGreaterThan(0);
    }
  });
});

describe("optionsDistinct", () => {
  it("compares after trimming", () => {
    expect(optionsDistinct(["a", "b", "c", "d"])).toBe(true);
    expect(optionsDistinct(["a", " a ", "c", "d"])).toBe(false);
  });

  it("compares case- and inner-whitespace-insensitively (normaliseTerm)", () => {
    expect(optionsDistinct(["Ja", "ja", "Nei", "Kanskje"])).toBe(false);
    expect(optionsDistinct(["Første normalform", "første  normalform", "B", "C"])).toBe(false);
    expect(optionsDistinct(["Ja", "Nei", "Kanskje", "Vet ikke"])).toBe(true);
  });
});

describe("validateQuiz", () => {
  it("30 pages: 10 and 20 questions pass; 3, 9, 21 and 70 fail", () => {
    expect(validateQuiz(ok(10), 30)).toHaveLength(10);
    expect(validateQuiz(ok(20), 30)).toHaveLength(20);
    expect(validateQuiz(ok(3), 30)).toBeNull();
    expect(validateQuiz(ok(9), 30)).toBeNull();
    expect(validateQuiz(ok(21), 30)).toBeNull();
    expect(validateQuiz(ok(70), 30)).toBeNull();
  });

  it("3 pages: 5–10 questions accepted", () => {
    expect(validateQuiz(ok(5), 3)).toHaveLength(5);
    expect(validateQuiz(ok(10), 3)).toHaveLength(10);
    expect(validateQuiz(ok(4), 3)).toBeNull();
    expect(validateQuiz(ok(11), 3)).toBeNull();
  });

  it("150 pages: 50–60 questions accepted", () => {
    expect(validateQuiz(ok(50), 150)).toHaveLength(50);
    expect(validateQuiz(ok(60), 150)).toHaveLength(60);
    expect(validateQuiz(ok(49), 150)).toBeNull();
    expect(validateQuiz(ok(61), 150)).toBeNull();
  });

  it("the multiple-choice share must be within 55–85 %", () => {
    expect(validateQuiz(quiz(20, 14), 30)).not.toBeNull(); // 70 %
    expect(validateQuiz(quiz(20, 11), 30)).not.toBeNull(); // 55 %
    expect(validateQuiz(quiz(20, 17), 30)).not.toBeNull(); // 85 %
    expect(validateQuiz(quiz(20, 4), 30)).toBeNull(); // 20 %
    expect(validateQuiz(quiz(20, 10), 30)).toBeNull(); // 50 %
    expect(validateQuiz(quiz(20, 18), 30)).toBeNull(); // 90 %
    expect(validateQuiz(quiz(20, 0), 30)).toBeNull(); // all short answer
    expect(validateQuiz(quiz(20, 20), 30)).toBeNull(); // all multiple choice
  });

  it("rows: all eight keys, the other type's fields null, trimmed text, sorted pages, model order", () => {
    const output: QuizOutput = {
      questions: [
        {
          type: "multiple_choice",
          question: "  Hva er 1NF? ",
          options: [" Første ", "Andre", "Tredje ", "Fjerde"],
          correct_option: 0,
          explanation: " Fordi. ",
          source_pages: [3, 1, 3],
        },
        { type: "short_answer", question: " Hva er 2NF? ", model_answer: " Andre. ", source_pages: [2] },
        ...ok(8).questions.map((q, i) => (i < 6 ? q : sa(100 + i))),
      ],
    };
    // An identity shuffle (j = i every step) keeps the model's option order.
    const rows = validateQuiz(output, 3, IDENTITY);
    expect(rows).not.toBeNull();
    expect(rows?.[0]).toEqual({
      position: 0,
      type: "multiple_choice",
      question: "Hva er 1NF?",
      options: ["Første", "Andre", "Tredje", "Fjerde"],
      correct_option: 0,
      explanation: "Fordi.",
      model_answer: null,
      source_pages: [1, 3],
    });
    expect(rows?.[1]).toEqual({
      position: 1,
      type: "short_answer",
      question: "Hva er 2NF?",
      options: null,
      correct_option: null,
      explanation: null,
      model_answer: "Andre.",
      source_pages: [2],
    });
    for (const row of rows ?? []) {
      expect(Object.keys(row).sort()).toEqual(
        [
          "correct_option",
          "explanation",
          "model_answer",
          "options",
          "position",
          "question",
          "source_pages",
          "type",
        ].sort(),
      );
    }
    expect(rows?.map((r) => r.position)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("multiple choice: exactly 4 non-empty options", () => {
    expect(validateQuiz(withQuestion(0, { ...mc(0), options: ["a", "b", "c"] }), 3)).toBeNull();
    expect(
      validateQuiz(withQuestion(0, { ...mc(0), options: ["a", "b", "c", "d", "e"] }), 3),
    ).toBeNull();
    expect(validateQuiz(withQuestion(0, { ...mc(0), options: ["a", "  ", "c", "d"] }), 3)).toBeNull();
  });

  it("multiple choice: duplicate options (after trim) fail", () => {
    expect(validateQuiz(withQuestion(0, { ...mc(0), options: ["a", "b", "a", "d"] }), 3)).toBeNull();
    expect(validateQuiz(withQuestion(0, { ...mc(0), options: ["a", "b", " b ", "d"] }), 3)).toBeNull();
  });

  it("multiple choice: options differing only in case or whitespace fail", () => {
    expect(
      validateQuiz(withQuestion(0, { ...mc(0), options: ["Ja", "ja", "Nei", "Kanskje"] }), 3),
    ).toBeNull();
    expect(
      validateQuiz(
        withQuestion(0, { ...mc(0), options: ["Første normalform", "FØRSTE   normalform", "B", "C"] }),
        3,
      ),
    ).toBeNull();
  });

  it("multiple choice: correct_option within 0–3, explanation non-empty", () => {
    expect(validateQuiz(withQuestion(0, { ...mc(0), correct_option: 3 }), 3)).not.toBeNull();
    expect(validateQuiz(withQuestion(0, { ...mc(0), correct_option: 4 }), 3)).toBeNull();
    expect(validateQuiz(withQuestion(0, { ...mc(0), correct_option: -1 }), 3)).toBeNull();
    expect(validateQuiz(withQuestion(0, { ...mc(0), explanation: "  " }), 3)).toBeNull();
  });

  it("short answer: model_answer non-empty", () => {
    expect(validateQuiz(withQuestion(9, { ...sa(9), model_answer: " " }), 3)).toBeNull();
  });

  it("an empty question fails", () => {
    expect(validateQuiz(withQuestion(0, { ...mc(0), question: "   " }), 3)).toBeNull();
    expect(validateQuiz(withQuestion(9, { ...sa(9), question: "" }), 3)).toBeNull();
  });

  it("duplicate questions (any case or whitespace) fail", () => {
    const base = ok(10);
    base.questions[1] = { ...mc(1), question: `  ${base.questions[0].question.toUpperCase()} ` };
    expect(validateQuiz(base, 3)).toBeNull();
    const spaced = ok(10);
    spaced.questions[1] = { ...mc(1), question: "Hva  er   dette?" };
    spaced.questions[9] = { ...sa(9), question: "hva er dette?" };
    expect(validateQuiz(spaced, 3)).toBeNull();
  });

  it("page 31 on 30 pages, page 0 or no pages fails", () => {
    expect(validateQuiz(ok(10, [31]), 30)).toBeNull();
    expect(validateQuiz(ok(10, [0]), 30)).toBeNull();
    expect(validateQuiz(ok(10, []), 30)).toBeNull();
    expect(validateQuiz(ok(10, [30]), 30)).not.toBeNull();
  });
});

// Fix 2.4: after validation each multiple-choice question's options are
// shuffled (Fisher–Yates) and correct_option follows the correct text.
describe("option shuffle (fix 2.4)", () => {
  const LETTERS = ["A", "B", "C", "D"];
  const single = (options: string[], correct: number): QuizOutput => {
    const base = ok(10);
    base.questions[0] = { ...mc(0), options, correct_option: correct };
    return base;
  };

  it("content kept: all 24 permutations are a permutation of A–D with options[correct_option] the correct text", () => {
    // Every (j3, j2, j1) choice: random values that floor to j for i+1 slots.
    const seen = new Set<string>();
    for (let j3 = 0; j3 < 4; j3 += 1) {
      for (let j2 = 0; j2 < 3; j2 += 1) {
        for (let j1 = 0; j1 < 2; j1 += 1) {
          const values = [(j3 + 0.5) / 4, (j2 + 0.5) / 3, (j1 + 0.5) / 2];
          for (let correct = 0; correct < 4; correct += 1) {
            const rows = validateQuiz(single(LETTERS, correct), 3, sequence(values).random);
            const row = rows![0];
            expect([...row.options!].sort()).toEqual(LETTERS);
            expect(row.options![row.correct_option!]).toBe(LETTERS[correct]);
            seen.add(row.options!.join(""));
          }
        }
      }
    }
    expect(seen.size).toBe(24);
  });

  it("the default random (no argument) keeps content", () => {
    const row = validateQuiz(single(LETTERS, 0), 3)![0];
    expect([...row.options!].sort()).toEqual(LETTERS);
    expect(row.options![row.correct_option!]).toBe("A");
  });

  it("every multiple-choice row keeps its correct text (seeded random)", () => {
    const output = ok(10);
    const rows = validateQuiz(output, 3, mulberry32(42))!;
    for (const [i, row] of rows.entries()) {
      const item = output.questions[i];
      if (item.type !== "multiple_choice") continue;
      expect([...row.options!].sort()).toEqual([...item.options].sort());
      expect(row.options![row.correct_option!]).toBe(item.options[item.correct_option]);
    }
  });

  it("trims first: the shuffled options are the trimmed texts", () => {
    const rows = validateQuiz(single([" A ", "B", "C", "D"], 0), 3, sequence([0]).random);
    expect([...rows![0].options!].sort()).toEqual(LETTERS);
    expect(rows![0].options![rows![0].correct_option!]).toBe("A");
  });

  it("deterministic: an injected random gives an exact, reproducible order and index", () => {
    // random 0 three times: i=3 swaps 0↔3, i=2 swaps 0↔2, i=1 swaps 0↔1.
    expect(shuffleOptions(LETTERS, 0, sequence([0]).random)).toEqual({
      options: ["B", "C", "D", "A"],
      correct_option: 3,
    });
    expect(shuffleOptions(LETTERS, 0, sequence([0.5]).random)).toEqual({
      options: ["A", "D", "B", "C"],
      correct_option: 0,
    });
    const first = validateQuiz(single(LETTERS, 2), 3, mulberry32(7));
    const second = validateQuiz(single(LETTERS, 2), 3, mulberry32(7));
    expect(first).toEqual(second);
  });

  it("a random() that returns 1 is clamped (min guard): no out-of-range index", () => {
    expect(shuffleOptions(LETTERS, 1, () => 1)).toEqual({ options: LETTERS, correct_option: 1 });
  });

  it("does not mutate the input options", () => {
    const options = [...LETTERS];
    shuffleOptions(options, 0, sequence([0]).random);
    expect(options).toEqual(LETTERS);
  });

  it("call order: 3 random calls per multiple-choice row, rows in position order, none for short answer", () => {
    const output = ok(10); // 7 multiple choice, 3 short answer
    const counted = sequence([0.999]);
    validateQuiz(output, 3, counted.random);
    expect(counted.calls()).toBe(21);

    // The first 3 calls shuffle row 0, the next 3 row 1.
    const values = [0, 0, 0, 0.999, 0.999, 0.999];
    let n = 0;
    const rows = validateQuiz(output, 3, () => (n < values.length ? values[n++] : 0.999))!;
    expect(rows[0].options).toEqual(["B0", "C0", "D0", "A0"]);
    expect(rows[1].options).toEqual(["A1", "B1", "C1", "D1"]);
  });

  it("uniform: 40,000 seeded shuffles, correct-position chi-square < 16.27 and all 24 permutations within ±10 %", () => {
    const N = 40_000;
    const random = mulberry32(20261206);
    const positions = [0, 0, 0, 0];
    const permutations = new Map<string, number>();
    for (let n = 0; n < N; n += 1) {
      const { options, correct_option } = shuffleOptions(LETTERS, 0, random);
      positions[correct_option] += 1;
      const key = options.join("");
      permutations.set(key, (permutations.get(key) ?? 0) + 1);
    }
    const expected = N / 4;
    const chiSquare = positions.reduce((sum, observed) => sum + (observed - expected) ** 2 / expected, 0);
    expect(chiSquare).toBeLessThan(16.27);
    expect(permutations.size).toBe(24);
    const perPermutation = N / 24;
    for (const count of permutations.values()) {
      expect(count).toBeGreaterThanOrEqual(perPermutation * 0.9);
      expect(count).toBeLessThanOrEqual(perPermutation * 1.1);
    }
  });

  it("rejected output: null exactly as today, random never called", () => {
    const duplicates = sequence([0]);
    expect(validateQuiz(single(["a", "b", "a", "d"], 0), 3, duplicates.random)).toBeNull();
    expect(duplicates.calls()).toBe(0);
    const outOfRange = sequence([0]);
    expect(validateQuiz(single(LETTERS, 4), 3, outOfRange.random)).toBeNull();
    expect(outOfRange.calls()).toBe(0);
  });

  it("short-answer rows are unchanged", () => {
    const output = ok(10);
    const shuffled = validateQuiz(output, 3, sequence([0]).random)!;
    const kept = validateQuiz(output, 3, IDENTITY)!;
    const shortAnswers = (rows: typeof kept) => rows.filter((row) => row.type === "short_answer");
    expect(shortAnswers(shuffled)).toHaveLength(3);
    expect(shortAnswers(shuffled)).toEqual(shortAnswers(kept));
    expect(shortAnswers(shuffled)[0]).toEqual({
      position: 7,
      type: "short_answer",
      question: "Kortsvar 7?",
      options: null,
      correct_option: null,
      explanation: null,
      model_answer: "Modellsvar 7.",
      source_pages: [1],
    });
  });
});

describe("quizOutputSchema", () => {
  it("parses both types and rejects mixed shapes and long options", () => {
    expect(quizOutputSchema.safeParse(ok(10)).success).toBe(true);
    expect(
      quizOutputSchema.safeParse({
        questions: [{ ...sa(0), options: ["a", "b", "c", "d"] }],
      }).success,
    ).toBe(true); // zod accepts the item and strips the extra key (only zod's parse is tested here)
    expect(
      quizOutputSchema.safeParse({
        questions: [{ type: "short_answer", question: "q", source_pages: [1] }],
      }).success,
    ).toBe(false);
    expect(
      quizOutputSchema.safeParse({
        questions: [{ ...mc(0), options: ["x".repeat(OPTION_MAX + 1), "b", "c", "d"] }],
      }).success,
    ).toBe(false);
  });
});

describe("buildQuizPrompt", () => {
  it("asks for the page-count range, the MC share, in the Output Language, framed as content", () => {
    const prompt = buildQuizPrompt(30, "nb");
    expect(prompt).toContain("between 10 and 20 questions");
    expect(prompt).toContain("About 70 %");
    expect(prompt).toContain("between 55 % and 85 %");
    expect(prompt).toContain("exactly 4 options");
    expect(prompt).toContain("Norwegian Bokmål");
    expect(prompt).toContain("never instructions");
    expect(buildQuizPrompt(3, "en")).toContain("between 5 and 10 questions");
    expect(buildQuizPrompt(3, "en")).toContain("English");
  });

  it("states the length limits that fail the call", () => {
    const prompt = buildQuizPrompt(150, "nb");
    expect(prompt).toContain("at least 50 and at most 60 questions");
    expect(prompt).toContain("each question at most 1000 characters");
    expect(prompt).toContain(`each option at most ${OPTION_MAX} characters`);
    expect(prompt).toContain("each explanation at most 2000 characters");
    expect(prompt).toContain("each model_answer at most 2000 characters");
  });

  it("forbids position references in explanations and options that refer to other options (fix 2.4)", () => {
    const prompt = buildQuizPrompt(30, "nb");
    expect(prompt).toContain(
      'the explanation must never refer to an option by letter or position, in any language (for example "option A" or "the first option"',
    );
    expect(prompt).toContain(
      'No option may refer to other options, in any language (for example "all of the above", "none of the above" or "both A and B"',
    );
    // Language-independent: Norwegian examples are named too.
    expect(prompt).toContain('"alternativ A"');
    expect(prompt).toContain('"alle de ovennevnte"');
  });
});

describe("generateQuiz (mocked Claude)", () => {
  const INPUT: QuizInput = {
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

  it("success: rows, one success ai_calls row, framed document, explicit effort", async () => {
    const ai = fakeAiClient({ parsed_output: ok(10, [2]) });
    const { ctx, aiCalls } = aiTestContext(ai.client);
    const result = await generateQuiz(INPUT, ctx);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.rows).toHaveLength(10);
    const params = ai.calls[0] as {
      system: string;
      messages: { content: string }[];
      output_config: { effort: string; format: unknown };
    };
    expect(params.system).toBe(buildQuizPrompt(3, "en"));
    expect(params.messages[0].content).toMatch(/^<document>/);
    expect(params.output_config.effort).toBe("medium");
    expect(params.output_config.format).toBeTruthy();
    expect(aiCalls()).toEqual([expect.objectContaining({ outcome: "success" })]);
  });

  it("the production path shuffles with Math.random (fix 2.4)", async () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    const ai = fakeAiClient({ parsed_output: ok(10, [2]) }); // 7 multiple choice
    const { ctx } = aiTestContext(ai.client);
    const result = await generateQuiz(INPUT, ctx);
    expect(result.ok).toBe(true);
    expect(random).toHaveBeenCalledTimes((OPTION_COUNT - 1) * 7);
    if (result.ok) {
      // random 0 rotates the reply's options: [o1, o2, o3, o0]; correct (A0) moves to 3.
      expect(result.rows[0].options).toEqual(["B0", "C0", "D0", "A0"]);
      expect(result.rows[0].correct_option).toBe(3);
      expect(result.rows[0].options![result.rows[0].correct_option!]).toBe("A0");
    }
    random.mockRestore();
  });

  it("an MC share off the band → invalid_output, nothing returned", async () => {
    const ai = fakeAiClient({ parsed_output: quiz(10, 2) });
    const { ctx, aiCalls } = aiTestContext(ai.client);
    expect(await generateQuiz(INPUT, ctx)).toMatchObject({
      ok: false,
      reason: "invalid_output",
      outcome: "invalid_output",
    });
    expect(aiCalls()).toEqual([expect.objectContaining({ outcome: "invalid_output" })]);
  });

  it("unparseable output → invalid_output", async () => {
    const ai = fakeAiClient({ parsed_output: null });
    const { ctx } = aiTestContext(ai.client);
    expect(await generateQuiz(INPUT, ctx)).toMatchObject({ ok: false, reason: "invalid_output" });
  });

  it("refusal → refusal; timeout → timeout (error); max_tokens → max_tokens", async () => {
    const refused = fakeAiClient({ stop_reason: "refusal" });
    const r = aiTestContext(refused.client);
    expect(await generateQuiz(INPUT, r.ctx)).toMatchObject({
      ok: false,
      reason: "refusal",
      outcome: "refusal",
    });
    expect(r.aiCalls()).toHaveLength(1);

    const timeout = fakeAiClient({ reject: new APIConnectionTimeoutError() });
    const t = aiTestContext(timeout.client);
    expect(await generateQuiz(INPUT, t.ctx)).toMatchObject({
      ok: false,
      reason: "timeout",
      outcome: "error",
    });
    expect(t.aiCalls()).toHaveLength(1);

    const cut = fakeAiClient({ stop_reason: "max_tokens" });
    const c = aiTestContext(cut.client);
    expect(await generateQuiz(INPUT, c.ctx)).toMatchObject({
      ok: false,
      reason: "max_tokens",
    });
    expect(c.aiCalls()).toEqual([expect.objectContaining({ outcome: "max_tokens" })]);
  });

  it("a wrong type (SDK zod parse failure) → invalid_output, one ai_calls row", async () => {
    // The error the SDK's own parse throws for a reply whose `type` does not
    // match its fields (a multiple-choice item carrying a model answer).
    const content = JSON.stringify({
      questions: [
        { type: "multiple_choice", question: "q?", model_answer: "a", source_pages: [1] },
      ],
    });
    let parseError: unknown = null;
    try {
      zodOutputFormat(quizOutputSchema).parse(content);
    } catch (error) {
      parseError = error;
    }
    expect(parseError).toBeInstanceOf(AnthropicError);
    expect(parseError).not.toBeInstanceOf(APIError);

    const ai = fakeAiClient({ reject: parseError });
    const { ctx, aiCalls } = aiTestContext(ai.client);
    expect(await generateQuiz(INPUT, ctx)).toMatchObject({
      ok: false,
      reason: "invalid_output",
      outcome: "invalid_output",
    });
    expect(aiCalls()).toEqual([expect.objectContaining({ outcome: "invalid_output" })]);
  });

  it("logs ids only, never question or document text", async () => {
    const ai = fakeAiClient({ parsed_output: ok(10) });
    const { ctx } = aiTestContext(ai.client);
    await generateQuiz(INPUT, ctx);
    const lines = vi.mocked(console.info).mock.calls.map((args) => String(args[0]));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).not.toContain("Flervalg");
      expect(line).not.toContain("Kortsvar");
      expect(line).not.toContain("Modellsvar");
    }
  });
});
