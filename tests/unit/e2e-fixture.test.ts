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
import { answerFor, apiKeyMatches, qaAnswerFor } from "../e2e/fake-anthropic-server.mjs";
import { qaAnswerSchema } from "@/lib/ai/schemas";
import { validateQaAnswer } from "@/lib/ai/qa";
import { buildDataBlock, buildDocumentBlock } from "@/lib/ai/call";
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
    // A drifted fixture must fail here, not be silently repaired.
    const repairs: Record<string, number> = {};
    const rows = validateSummaries(
      summariesOutputSchema.parse(SUMMARIES_ANSWER),
      E2E_PAGE_COUNT,
      "standard",
      "nb",
      (code) => {
        repairs[code] = (repairs[code] ?? 0) + 1;
      },
    );
    expect(repairs).toEqual({});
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

  it("the quiz passes the schema and validateQuiz: multiple choice at 0 (correct by text), exactly one short answer", () => {
    const rows = validateQuiz(quizOutputSchema.parse(QUIZ_ANSWER), E2E_PAGE_COUNT);
    expect(rows).not.toBeNull();
    expect(rows).toHaveLength(5);
    expect(rows![0]).toMatchObject({
      position: 0,
      type: "multiple_choice",
      question: E2E_FIRST_QUESTION,
      source_pages: [1],
    });
    // The options are shuffled after validation (fix 2.4): same set, and the
    // stored correct_option still points at the fixture's correct text.
    expect([...rows![0].options!].sort()).toEqual([...E2E_FIRST_OPTIONS].sort());
    expect(rows![0].options![rows![0].correct_option!]).toBe(E2E_FIRST_OPTIONS[E2E_CORRECT_OPTION]);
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

  // Story 6.1 + 6.2 (spec 6): the Document Q&A call, by its real schema.
  const qaRequest = (question: string, followUp = false) => {
    const body = request(qaAnswerSchema);
    body.messages[0].content = [
      { type: "text", text: buildDocumentBlock([{ page_number: 1, text: "Side en om nøkler." }, { page_number: 2, text: "To." }]) },
      {
        type: "text",
        text: [
          ...(followUp
            ? [buildDataBlock({ tag: "earlier_question", text: "Q" }), buildDataBlock({ tag: "earlier_answer", text: "A" })]
            : []),
          buildDataBlock({ tag: "student_question", text: question }),
        ].join("\n\n"),
      },
    ];
    return body;
  };

  it("the Q&A request: page 1's text from page 1, a valid Answer for the app", () => {
    const fixed = qaAnswerFor(qaRequest("Hva sier side en?"));
    expect(fixed).toEqual({ kind: "qa", answer: { found: true, answer: "Side en om nøkler.", source_pages: [1] } });
    expect(validateQaAnswer(fixed!.answer, 2)).toEqual({ found: true, answer: "Side en om nøkler.", sourcePages: [1] });
    expect(answerFor(qaRequest("Hva?"))).toBeNull();
  });

  it("the Q&A request: a follow-up starts with \"Enklere sagt: \"; VM is not in the Document", () => {
    expect(qaAnswerFor(qaRequest("Forklar enklere.", true))!.answer.answer).toBe("Enklere sagt: Side en om nøkler.");
    const notFound = qaAnswerFor(qaRequest("Hvem vant VM i 1994?"));
    expect(notFound!.answer).toEqual({ found: false, answer: "Dokumentet sier ikke noe om dette.", source_pages: [] });
    expect(validateQaAnswer(notFound!.answer, 2)).toMatchObject({ found: false, sourcePages: [] });
    expect(qaAnswerFor(request(shortAnswerEvaluationSchema))).toBeNull();
  });

  it("only the dummy key passes the x-api-key check", () => {
    expect(apiKeyMatches({ "x-api-key": E2E_DUMMY_ANTHROPIC_KEY })).toBe(true);
    expect(apiKeyMatches({ "x-api-key": "sk-ant-api03-0000" })).toBe(false);
    expect(apiKeyMatches({})).toBe(false);
  });
});
