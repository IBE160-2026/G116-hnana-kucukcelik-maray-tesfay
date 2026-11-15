import { APIConnectionTimeoutError, APIError, AnthropicError } from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildQuizPrompt,
  generateQuiz,
  mcShareWithin,
  optionsDistinct,
  questionRange,
  validateQuiz,
  type QuizInput,
} from "@/lib/ai/quiz";
import { OPTION_MAX, quizOutputSchema, type QuizOutput, type QuizQuestion } from "@/lib/ai/schemas";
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
    const rows = validateQuiz(output, 3);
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
