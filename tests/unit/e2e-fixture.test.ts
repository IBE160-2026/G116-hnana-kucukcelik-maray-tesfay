import { describe, expect, it } from "vitest";
import { validateFlashcards } from "@/lib/ai/flashcards";
import { validateKeyConcepts } from "@/lib/ai/key-concepts";
import { validateQuiz } from "@/lib/ai/quiz";
import {
  flashcardsOutputSchema,
  keyConceptsOutputSchema,
  quizOutputSchema,
  shortAnswerEvaluationSchema,
  summariesOutputSchema,
} from "@/lib/ai/schemas";
import { validateSummaries } from "@/lib/ai/summaries";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { answerFor, apiKeyMatches } from "../e2e/fake-anthropic-server.mjs";
import { E2E_DUMMY_ANTHROPIC_KEY } from "../e2e/guards";
import {
  E2E_CORRECT_OPTION,
  E2E_FIRST_OPTIONS,
  E2E_FIRST_QUESTION,
  E2E_PAGE_COUNT,
  E2E_PAGE_TEXTS,
  E2E_WRONG_OPTION,
  FIXED_ANSWERS,
  FLASHCARDS_ANSWER,
  KEY_CONCEPTS_ANSWER,
  QUIZ_ANSWER,
  SUMMARIES_ANSWER,
} from "../e2e/fixture";

// Story 3.4 (Standardvalg "E2E-fixture og faste svar"): the fake Anthropic
// server's four fixed answers pass the same checks a real answer goes
// through — first the output schema (the SDK parses the reply with it),
// then the real validators in lib/ai with pageCount 3 and Detail Level
// "standard" — so the E2E run can never fail on validation.

describe("E2E fixture", () => {
  it("has three ASCII pages, each well over 20 characters", () => {
    expect(E2E_PAGE_TEXTS).toHaveLength(E2E_PAGE_COUNT);
    for (const text of E2E_PAGE_TEXTS) {
      expect(text.replace(/\s/g, "").length).toBeGreaterThan(20);
      expect(text).toMatch(/^[\x20-\x7e]+$/);
    }
  });

  it("summaries pass the schema and validateSummaries (standard)", () => {
    const rows = validateSummaries(summariesOutputSchema.parse(SUMMARIES_ANSWER), E2E_PAGE_COUNT, "standard");
    expect(rows).not.toBeNull();
    expect(rows!.map((row) => row.source_pages)).toEqual([[1], [2], [3]]);
  });

  it("key concepts pass the schema and validateKeyConcepts", () => {
    const rows = validateKeyConcepts(keyConceptsOutputSchema.parse(KEY_CONCEPTS_ANSWER), E2E_PAGE_COUNT);
    expect(rows?.map((row) => row.term)).toEqual(["Primaernokkel", "Fremmednokkel", "Normalisering"]);
  });

  it("flashcards pass the schema and validateFlashcards", () => {
    const rows = validateFlashcards(flashcardsOutputSchema.parse(FLASHCARDS_ANSWER), E2E_PAGE_COUNT);
    expect(rows?.map((row) => row.source_pages)).toEqual([[1], [2], [3], [3], [1]]);
  });

  it("the quiz passes the schema and validateQuiz: multiple choice at 0 (correct 0), exactly one short answer", () => {
    const rows = validateQuiz(quizOutputSchema.parse(QUIZ_ANSWER), E2E_PAGE_COUNT);
    expect(rows).not.toBeNull();
    expect(rows).toHaveLength(5);
    expect(rows![0]).toMatchObject({
      position: 0,
      type: "multiple_choice",
      question: E2E_FIRST_QUESTION,
      options: [...E2E_FIRST_OPTIONS],
      correct_option: 0,
      source_pages: [1],
    });
    expect(E2E_CORRECT_OPTION).toBe(0);
    expect(E2E_WRONG_OPTION).toBe(1);
    expect(rows!.filter((row) => row.type === "short_answer")).toHaveLength(1);
    expect(rows![4]).toMatchObject({ type: "short_answer", source_pages: [1] });
  });

  it("maps each schema's top-level key to its answer (what the fake server picks by)", () => {
    expect(Object.keys(summariesOutputSchema.shape)).toEqual(["sections"]);
    expect(Object.keys(keyConceptsOutputSchema.shape)).toEqual(["concepts"]);
    expect(Object.keys(flashcardsOutputSchema.shape)).toEqual(["cards"]);
    expect(Object.keys(quizOutputSchema.shape)).toEqual(["questions"]);
    expect(FIXED_ANSWERS.sections.answer).toBe(SUMMARIES_ANSWER);
    expect(FIXED_ANSWERS.concepts.answer).toBe(KEY_CONCEPTS_ANSWER);
    expect(FIXED_ANSWERS.cards.answer).toBe(FLASHCARDS_ANSWER);
    expect(FIXED_ANSWERS.questions.answer).toBe(QUIZ_ANSWER);
  });
});

// Review patch (2026-11-24, V12): the fake server's own request matching,
// against requests built the way lib/ai/call.ts builds them
// (output_config.format = zodOutputFormat(schema)), sent as JSON — not only
// against the zod shapes. The short-answer feedback schema is not one of
// the four, so it gets null (the server answers it with an HTTP error).
describe("the fake server's answerFor and apiKeyMatches", () => {
  const request = (schema: Parameters<typeof zodOutputFormat>[0]) =>
    JSON.parse(
      JSON.stringify({
        model: "claude-test",
        stream: true,
        max_tokens: 1000,
        messages: [{ role: "user", content: "x" }],
        output_config: { effort: "medium", format: zodOutputFormat(schema) },
      }),
    );

  it.each([
    ["summaries", summariesOutputSchema, SUMMARIES_ANSWER],
    ["key_concepts", keyConceptsOutputSchema, KEY_CONCEPTS_ANSWER],
    ["flashcards", flashcardsOutputSchema, FLASHCARDS_ANSWER],
    ["quiz", quizOutputSchema, QUIZ_ANSWER],
  ] as const)("%s: the request zodOutputFormat builds gets its fixed answer", (kind, schema, answer) => {
    expect(answerFor(request(schema))).toEqual({ kind, answer });
  });

  it("the short-answer feedback request gets null (an HTTP error, never an answer)", () => {
    expect(answerFor(request(shortAnswerEvaluationSchema))).toBeNull();
  });

  it("anything else gets null", () => {
    expect(answerFor({})).toBeNull();
    expect(answerFor(null)).toBeNull();
    expect(answerFor({ output_config: { format: { schema: { properties: { a: {}, b: {} } } } } })).toBeNull();
    expect(answerFor({ output_config: { format: { schema: { properties: { toString: {} } } } } })).toBeNull();
  });

  it("only the dummy key passes the x-api-key check", () => {
    expect(apiKeyMatches({ "x-api-key": E2E_DUMMY_ANTHROPIC_KEY })).toBe(true);
    expect(apiKeyMatches({ "x-api-key": "sk-ant-api03-0000" })).toBe(false);
    expect(apiKeyMatches({})).toBe(false);
  });
});
