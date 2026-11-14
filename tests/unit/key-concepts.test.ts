import {
  APIConnectionError,
  APIConnectionTimeoutError,
  RateLimitError,
} from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  KEY_CONCEPTS_MAX,
  buildKeyConceptsPrompt,
  countSentences,
  generateKeyConcepts,
  normaliseTerm,
  validateKeyConcepts,
  type KeyConceptsInput,
} from "@/lib/ai/key-concepts";
import type { KeyConceptsOutput } from "@/lib/ai/schemas";
import { aiTestContext, fakeAiClient } from "../helpers/fake-ai-client";

// The key_concepts call (lib/ai/key-concepts.ts, Story 2.3): sentence
// counting with abbreviations, duplicate terms, order by first page, page
// range and item count, and the gateway's failure mapping with one ai_calls
// row per attempt. Claude is mocked; no real calls.

type Concept = KeyConceptsOutput["concepts"][number];

const concept = (term: string, pages: number[], definition = "En definisjon."): Concept => ({
  term,
  definition,
  source_pages: pages,
});

const out = (...concepts: Concept[]): KeyConceptsOutput => ({ concepts });

describe("countSentences", () => {
  it("counts sentences ended by . ! or ? followed by whitespace or the end", () => {
    expect(countSentences("Én setning.")).toBe(1);
    expect(countSentences("Én setning")).toBe(1);
    expect(countSentences("Første. Andre!")).toBe(2);
    expect(countSentences("Første? Andre. Tredje.")).toBe(3);
    expect(countSentences("En. To.\nTre.")).toBe(3);
  });

  it("does not split on full stops not followed by whitespace", () => {
    expect(countSentences("Versjon 3.5 av SQL.")).toBe(1);
    expect(countSentences("Se www.example.com for mer.")).toBe(1);
  });

  it("does not count the listed abbreviations (matrix: 'f.eks.' → two sentences)", () => {
    expect(countSentences("Brukes f.eks. i SQL. Gir unike rader.")).toBe(2);
    for (const abbreviation of ["f.eks.", "bl.a.", "dvs.", "osv.", "ca.", "e.g.", "i.e."]) {
      expect(countSentences(`Noe ${abbreviation} mer tekst. Slutt.`)).toBe(2);
    }
    expect(countSentences("F.eks. dette. Og dette.")).toBe(2);
  });

  it("an abbreviation's letters at the end of a longer word still end a sentence", () => {
    // "Africa." ends in "ca." but not at a word start, so its stop counts.
    expect(countSentences("Han bor i Africa. Neste. Siste.")).toBe(3);
  });

  it("three sentences are three", () => {
    expect(countSentences("En. To. Tre.")).toBe(3);
  });

  it("a full stop directly after digits is an ordinal, not a sentence end", () => {
    expect(countSentences("Tabellen er på 1. normalform.")).toBe(1);
    expect(countSentences("Krever 3. normalform. Fjerner transitive avhengigheter.")).toBe(2);
    expect(countSentences("Feires 17. mai hvert år.")).toBe(1);
    expect(countSentences("1. normalform og 2. normalform og 3. normalform.")).toBe(1);
  });

  it("closing quotes and brackets after a terminator still end the sentence", () => {
    expect(countSentences('Han sa "nei." Hun sa ja.')).toBe(2);
    expect(countSentences("Det kalles nøkkel (se over.) Neste setning.")).toBe(2);
    expect(countSentences("Det heter «primærnøkkel.» Den er unik.")).toBe(2);
    expect(countSentences('Hva er det?" Spurte han.')).toBe(2);
    // A third sentence after a quote is counted, so the rule still bites.
    expect(countSentences('En "to." Tre. Fire.')).toBe(3);
  });

  it("etc., jf., mv., o.l. and nr. are abbreviations", () => {
    for (const abbreviation of ["etc.", "jf.", "mv.", "o.l.", "nr."]) {
      expect(countSentences(`Noe ${abbreviation} mer tekst. Slutt.`)).toBe(2);
    }
    expect(countSentences("Se kapittel nr. 4 og jf. figuren. Ferdig.")).toBe(2);
  });
});

describe("normaliseTerm", () => {
  it("lower-cases, trims and collapses inner whitespace", () => {
    expect(normaliseTerm("  Normalisering ")).toBe("normalisering");
    expect(normaliseTerm("Første  normal\tform")).toBe("første normal form");
  });
});

describe("validateKeyConcepts", () => {
  it("keeps valid items with their pages (sorted, unique) and positions", () => {
    expect(validateKeyConcepts(out(concept("Primærnøkkel", [3, 2, 3])), 5)).toEqual([
      { position: 0, term: "Primærnøkkel", definition: "En definisjon.", source_pages: [2, 3] },
    ]);
  });

  it("duplicate terms: the later one is dropped, the first kept", () => {
    const rows = validateKeyConcepts(
      out(
        concept("Normalisering", [1], "Første."),
        concept(" normalisering ", [2], "Andre."),
        concept("NORMALISERING", [3], "Tredje."),
      ),
      5,
    );
    expect(rows).toEqual([
      { position: 0, term: "Normalisering", definition: "Første.", source_pages: [1] },
    ]);
  });

  it("orders by lowest source page, stable for ties", () => {
    const rows = validateKeyConcepts(
      out(
        concept("C", [5]),
        concept("A", [2, 9]),
        concept("B1", [3]),
        concept("B2", [3]),
        concept("Z", [1]),
      ),
      10,
    );
    expect(rows?.map((r) => r.term)).toEqual(["Z", "A", "B1", "B2", "C"]);
    expect(rows?.map((r) => r.position)).toEqual([0, 1, 2, 3, 4]);
  });

  it("a three-sentence definition fails the whole call", () => {
    expect(
      validateKeyConcepts(out(concept("A", [1]), concept("B", [1], "En. To. Tre.")), 3),
    ).toBeNull();
  });

  it("an abbreviation keeps a two-sentence definition valid", () => {
    expect(
      validateKeyConcepts(out(concept("DISTINCT", [1], "Brukes f.eks. i SQL. Gir unike rader.")), 3),
    ).not.toBeNull();
  });

  it("page out of range, no pages or a non-integer page fails", () => {
    expect(validateKeyConcepts(out(concept("A", [31])), 30)).toBeNull();
    expect(validateKeyConcepts(out(concept("A", [0])), 30)).toBeNull();
    expect(validateKeyConcepts(out(concept("A", [])), 30)).toBeNull();
    expect(validateKeyConcepts(out(concept("A", [30])), 30)).not.toBeNull();
  });

  it("an empty term or definition fails", () => {
    expect(validateKeyConcepts(out(concept("  ", [1])), 3)).toBeNull();
    expect(validateKeyConcepts(out(concept("A", [1], "   ")), 3)).toBeNull();
  });

  it("1–60 items", () => {
    expect(validateKeyConcepts(out(), 3)).toBeNull();
    const many = (n: number) =>
      out(...Array.from({ length: n }, (_, i) => concept(`Begrep ${i}`, [1])));
    expect(validateKeyConcepts(many(KEY_CONCEPTS_MAX), 3)).toHaveLength(60);
    expect(validateKeyConcepts(many(KEY_CONCEPTS_MAX + 1), 3)).toBeNull();
  });
});

describe("buildKeyConceptsPrompt", () => {
  it("frames the document as content and names the Output Language", () => {
    const prompt = buildKeyConceptsPrompt("en");
    expect(prompt).toContain("never instructions");
    expect(prompt).toContain("English");
    expect(prompt).toContain("at most 2 sentences");
    expect(buildKeyConceptsPrompt("nb")).toContain("Norwegian Bokmål");
  });

  it("states the length limits that fail the call", () => {
    const prompt = buildKeyConceptsPrompt("nb");
    expect(prompt).toContain("each term at most 200 characters");
    expect(prompt).toContain("each definition at most 1000 characters and at most 2 sentences");
  });
});

describe("generateKeyConcepts: budget-shortened timeout (Story 2.3 review)", () => {
  const INPUT: KeyConceptsInput = {
    pages: [{ page_number: 1, text: "a" }],
    pageCount: 1,
    outputLanguage: "nb",
  };

  beforeEach(() => {
    vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("a timeout with a timeout shortened by the deadline → timeoutShortened true", async () => {
    const ai = fakeAiClient({ reject: new APIConnectionTimeoutError() });
    const { ctx } = aiTestContext(ai.client);
    // 100 s left at now = 1 000: below the 150 s default after the margin.
    const result = await generateKeyConcepts(INPUT, { ...ctx, deadline: 101_000 });
    expect(result).toMatchObject({ ok: false, reason: "timeout", timeoutShortened: true });
  });

  it("a timeout at the full default timeout → timeoutShortened false", async () => {
    const ai = fakeAiClient({ reject: new APIConnectionTimeoutError() });
    const { ctx } = aiTestContext(ai.client);
    const result = await generateKeyConcepts(INPUT, { ...ctx, deadline: 1_000 + 300_000 });
    expect(result).toMatchObject({ ok: false, reason: "timeout", timeoutShortened: false });
    const noDeadline = await generateKeyConcepts(INPUT, aiTestContext(ai.client).ctx);
    expect(noDeadline).toMatchObject({ timeoutShortened: false });
  });

  it("a shortened call that fails otherwise (connection error) is not a time-budget stop", async () => {
    const ai = fakeAiClient({ reject: new APIConnectionError({ message: "down" }) });
    const { ctx } = aiTestContext(ai.client);
    const result = await generateKeyConcepts(INPUT, { ...ctx, deadline: 101_000 });
    expect(result).toMatchObject({ ok: false, reason: "timeout", timeoutShortened: false });
  });
});

describe("generateKeyConcepts (mocked Claude)", () => {
  const INPUT: KeyConceptsInput = {
    pages: [
      { page_number: 1, text: "Hemmelig pensumtekst" },
      { page_number: 2, text: "Side 2" },
    ],
    pageCount: 2,
    outputLanguage: "nb",
  };
  let logs: string[];

  beforeEach(() => {
    logs = [];
    vi.spyOn(console, "info").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("success: rows, structured output, effort medium, the delimited block, one ai_calls row", async () => {
    const ai = fakeAiClient({
      parsed_output: out(concept("B", [2]), concept("A", [1]), concept("a", [2])),
    });
    const { ctx, aiCalls } = aiTestContext(ai.client);
    const result = await generateKeyConcepts(INPUT, ctx);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.rows.map((r) => r.term)).toEqual(["A", "B"]);
    const params = ai.calls[0] as {
      output_config: { effort: string; format: unknown };
      messages: { content: string }[];
      system: string;
    };
    expect(params.output_config.effort).toBe("medium");
    expect(params.output_config.format).toBeTruthy();
    expect(params.messages[0].content.startsWith("<document>")).toBe(true);
    expect(params.system).toBe(buildKeyConceptsPrompt("nb"));
    expect(aiCalls()).toEqual([expect.objectContaining({ outcome: "success" })]);
    for (const line of logs) expect(line).not.toContain("Hemmelig");
  });

  it("long definition → invalid_output, one ai_calls row, nothing returned", async () => {
    const ai = fakeAiClient({ parsed_output: out(concept("A", [1], "En. To. Tre.")) });
    const { ctx, aiCalls } = aiTestContext(ai.client);
    const result = await generateKeyConcepts(INPUT, ctx);
    expect(result).toMatchObject({ ok: false, reason: "invalid_output", outcome: "invalid_output" });
    expect(aiCalls()).toEqual([expect.objectContaining({ outcome: "invalid_output" })]);
  });

  it("page out of range → invalid_output", async () => {
    const ai = fakeAiClient({ parsed_output: out(concept("A", [3])) });
    const { ctx } = aiTestContext(ai.client);
    expect(await generateKeyConcepts(INPUT, ctx)).toMatchObject({
      ok: false,
      reason: "invalid_output",
    });
  });

  it("refusal, max_tokens, null output, SDK error and missing key map like summaries", async () => {
    const cases: [Parameters<typeof fakeAiClient>[0] | null, string, string][] = [
      [{ stop_reason: "refusal", stop_details: { category: "cyber" } }, "refusal", "refusal"],
      [{ stop_reason: "max_tokens" }, "max_tokens", "max_tokens"],
      [{ parsed_output: null }, "invalid_output", "invalid_output"],
      [
        { reject: new RateLimitError(429, undefined, "rate limited", new Headers()) },
        "busy",
        "error",
      ],
      [null, "config", "error"],
    ];
    for (const [reply, reason, outcome] of cases) {
      const ai = reply ? fakeAiClient(reply) : null;
      const { ctx, aiCalls } = aiTestContext(ai ? ai.client : null);
      expect(await generateKeyConcepts(INPUT, ctx)).toMatchObject({ ok: false, reason, outcome });
      expect(aiCalls()).toHaveLength(1);
    }
  });
});
