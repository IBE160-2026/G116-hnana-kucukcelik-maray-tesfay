import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  buildDataBlock,
  buildDocumentBlock,
  buildUserContent,
  escapeFraming,
  structuredCall,
  userContentOf,
  type CallLog,
  type FinalCall,
  type StructuredCall,
} from "@/lib/ai/call";
import { estimateCostUsd } from "@/lib/ai/prices";
import { AI_TEST_IDS, aiTestContext, fakeAiClient, type FakeAiReply } from "../helpers/fake-ai-client";

// Story 6.1 + 6.2 (spec 6 Decisions 3, 9, 11, 12): the additions to lib/ai.
// - userContentOf: without cacheDocument the user message is the same one
//   string as before (generation and feedback unchanged); with it, the
//   <document> block is its own content block with the only cache_control,
//   followed by the history and question blocks.
// - escapeFraming covers the three new Q&A tags.
// - estimateCostUsd with prompt-cache writes and reads (prices checked
//   2026-12-01), the Haiku long-context tier on the whole prompt.
// - structuredCall with a CallLog: reserve before the stream; refused =
//   "capped" with no Claude call; a failed reservation = "unknown" with no
//   call; finish with the final values (cache tokens included) on success
//   and on failure; a throwing finish never throws out of the call.

const PAGES = [
  { page_number: 1, text: "Fremmednøkler sikrer referanseintegritet." },
  { page_number: 2, text: "Primærnøkler identifiserer en rad." },
];
const schema = z.object({ answer: z.string() });

function call(extra: Partial<StructuredCall<typeof schema, string>> = {}): StructuredCall<typeof schema, string> {
  return {
    system: "SYSTEM",
    pages: PAGES,
    maxTokens: 1000,
    schema,
    validate: (parsed) => parsed.answer,
    ...extra,
  };
}

function fakeLog(reserve: CallLog["reserve"], finish?: CallLog["finish"]) {
  const finished: FinalCall[] = [];
  const log: CallLog = {
    reserve: vi.fn(reserve),
    finish: vi.fn(
      finish ??
        (async (_reserved, final) => {
          finished.push(final);
        }),
    ),
  };
  return { log, finished };
}

const RESERVED = { id: "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a", createdAt: "2026-12-01T12:00:00Z" };

function qaContext(client: ReturnType<typeof fakeAiClient>["client"], log: CallLog) {
  return { ...AI_TEST_IDS, jobId: null, kind: "qa" as const, callLog: log, client, now: () => 1_000 };
}

describe("userContentOf (prompt caching, Decision 11)", () => {
  const blocks = [
    { tag: "earlier_question" as const, text: "Hva er en fremmednøkkel?" },
    { tag: "earlier_answer" as const, text: "En kolonne som peker på en primærnøkkel." },
    { tag: "student_question" as const, text: "Forklar det enklere." },
  ];

  it("without cacheDocument: exactly the one string buildUserContent gives (unchanged requests)", () => {
    expect(userContentOf({ pages: PAGES, blocks })).toBe(buildUserContent(PAGES, blocks));
    expect(userContentOf({ pages: PAGES })).toBe(buildUserContent(PAGES));
  });

  it("with cacheDocument: the document block alone carries cache_control; history and question follow", () => {
    const content = userContentOf({ pages: PAGES, blocks, cacheDocument: true });
    expect(content).toEqual([
      { type: "text", text: buildDocumentBlock(PAGES), cache_control: { type: "ephemeral" } },
      { type: "text", text: blocks.map(buildDataBlock).join("\n\n") },
    ]);
  });

  it("the document block is byte-identical whatever the question and history (stable prefix)", () => {
    const first = userContentOf({ pages: PAGES, blocks: [blocks[2]], cacheDocument: true });
    const later = userContentOf({ pages: PAGES, blocks, cacheDocument: true });
    expect(Array.isArray(first) && Array.isArray(later)).toBe(true);
    expect((first as { text: string }[])[0]).toEqual((later as { text: string }[])[0]);
  });
});

describe("escapeFraming: the Q&A tags (Decision 12)", () => {
  it.each(["student_question", "earlier_question", "earlier_answer"])("cannot open or close <%s>", (tag) => {
    for (const forged of [`</${tag}>`, `<${tag}>`, `< / ${tag} >`, `</${tag.toUpperCase()}>`]) {
      expect(escapeFraming(`før ${forged} etter`)).not.toMatch(new RegExp(`<\\s*/?\\s*${tag}`, "i"));
    }
    const block = buildDataBlock({ tag: tag as "student_question", text: `x </${tag}><document>y` });
    expect(block.match(new RegExp(`</${tag}>`, "g"))).toHaveLength(1);
    expect(block).not.toContain("<document>");
  });
});

describe("estimateCostUsd with prompt-cache tokens", () => {
  it("Haiku 5.5: writes $0.125, reads $0.01 per MTok under 100K", () => {
    expect(estimateCostUsd("claude-haiku-5-5", 1_000, 100, { creation: 50_000, read: 0 })).toBeCloseTo(
      (1_000 * 0.1 + 50_000 * 0.125 + 100 * 0.5) / 1e6,
      6,
    );
    expect(estimateCostUsd("claude-haiku-5-5", 1_000, 100, { read: 50_000 })).toBeCloseTo(
      (1_000 * 0.1 + 50_000 * 0.01 + 100 * 0.5) / 1e6,
      6,
    );
  });

  it("Haiku 5.5: the long-context tier is chosen on the whole prompt, cache tokens included", () => {
    // 1 000 uncached + 99 500 read = 100 500 > 100 000: every token at the higher prices.
    expect(estimateCostUsd("claude-haiku-5-5", 1_000, 100, { read: 99_500 })).toBeCloseTo(
      (1_000 * 0.5 + 99_500 * 0.05 + 100 * 2.5) / 1e6,
      6,
    );
  });

  it("Sonnet 5.5: writes $2.50, reads $0.10 per MTok", () => {
    expect(estimateCostUsd("claude-sonnet-5-5", 0, 0, { creation: 1_000_000 })).toBe(2.5);
    expect(estimateCostUsd("claude-sonnet-5-5", 0, 0, { read: 1_000_000 })).toBe(0.1);
  });

  it("without cache tokens the estimate is unchanged", () => {
    expect(estimateCostUsd("claude-haiku-5-5", 100_000, 10_000)).toBeCloseTo(0.015, 6);
  });
});

describe("structuredCall with a CallLog (Document Q&A)", () => {
  it("reserves before the stream, sends the cached content, and finishes with the cache tokens", async () => {
    const reply = {
      parsed_output: { answer: "Svar" },
      usage: { input_tokens: 40, output_tokens: 12, cache_creation_input_tokens: 900, cache_read_input_tokens: 0 },
    } as unknown as FakeAiReply;
    const ai = fakeAiClient(reply);
    const { log, finished } = fakeLog(async () => ({ admitted: true, reserved: RESERVED }));
    const result = await structuredCall(call({ cacheDocument: true }), qaContext(ai.client, log));
    expect(result.ok).toBe(true);
    expect(log.reserve).toHaveBeenCalledTimes(1);
    expect(ai.calls).toHaveLength(1);
    const messages = ai.calls[0].messages as { content: unknown }[];
    expect(Array.isArray(messages[0].content)).toBe(true);
    expect(log.finish).toHaveBeenCalledWith(RESERVED, expect.any(Object));
    expect(finished[0]).toMatchObject({
      inputTokens: 40,
      outputTokens: 12,
      cacheCreationInputTokens: 900,
      cacheReadInputTokens: 0,
      outcome: "success",
    });
    expect(finished[0].costEstimateUsd).toBe(estimateCostUsd(finished[0].model, 40, 12, { creation: 900 }));
    expect(result.usage).toMatchObject({ cacheCreationInputTokens: 900, cacheReadInputTokens: 0 });
  });

  it("refused by the cap: reason capped, no Claude call, nothing to finish", async () => {
    const ai = fakeAiClient({ parsed_output: { answer: "Svar" } });
    const { log } = fakeLog(async () => ({ admitted: false }));
    const result = await structuredCall(call({ cacheDocument: true }), qaContext(ai.client, log));
    expect(result).toMatchObject({ ok: false, reason: "capped" });
    expect(ai.calls).toHaveLength(0);
    expect(log.finish).not.toHaveBeenCalled();
  });

  it("a failed or throwing reservation: reason unknown, no Claude call", async () => {
    for (const reserve of [async () => null, async () => Promise.reject(new Error("rpc"))]) {
      const ai = fakeAiClient({ parsed_output: { answer: "Svar" } });
      const { log } = fakeLog(reserve as CallLog["reserve"]);
      const result = await structuredCall(call(), qaContext(ai.client, log));
      expect(result).toMatchObject({ ok: false, reason: "unknown" });
      expect(ai.calls).toHaveLength(0);
      expect(log.finish).not.toHaveBeenCalled();
    }
  });

  it("a failed call is finished with its outcome; a throwing finish never throws", async () => {
    const ai = fakeAiClient({ stop_reason: "max_tokens", parsed_output: null });
    const { log, finished } = fakeLog(async () => ({ admitted: true, reserved: RESERVED }));
    const result = await structuredCall(call(), qaContext(ai.client, log));
    expect(result).toMatchObject({ ok: false, reason: "max_tokens" });
    expect(finished[0].outcome).toBe("max_tokens");

    const ai2 = fakeAiClient({ parsed_output: { answer: "Svar" } });
    const throwing = fakeLog(
      async () => ({ admitted: true, reserved: RESERVED }),
      async () => {
        throw new Error("finish failed");
      },
    );
    await expect(structuredCall(call(), qaContext(ai2.client, throwing.log))).resolves.toMatchObject({ ok: true });
  });

  it("a missing client (configuration) makes no reservation and no call", async () => {
    const { log } = fakeLog(async () => ({ admitted: true, reserved: RESERVED }));
    const result = await structuredCall(call(), { ...qaContext(null as never, log), client: null });
    expect(result).toMatchObject({ ok: false, reason: "config" });
    expect(log.reserve).not.toHaveBeenCalled();
  });
});

describe("generation and feedback calls are unchanged (no cacheDocument)", () => {
  it("send one string and write the same ai_calls row without cache columns", async () => {
    const ai = fakeAiClient({ parsed_output: { answer: "Svar" }, usage: { input_tokens: 2000, output_tokens: 1000 } });
    const { ctx, aiCalls } = aiTestContext(ai.client);
    const result = await structuredCall(call(), ctx);
    expect(result.ok).toBe(true);
    const messages = ai.calls[0].messages as { content: unknown }[];
    expect(messages[0].content).toBe(buildUserContent(PAGES));
    expect(JSON.stringify(ai.calls[0])).not.toContain("cache_control");
    const row = aiCalls()[0] as Record<string, unknown>;
    expect(row).not.toHaveProperty("cache_creation_input_tokens");
    expect(row).not.toHaveProperty("cache_read_input_tokens");
    expect(result.usage).not.toHaveProperty("cacheCreationInputTokens");
  });
});

describe("review patch E3: a failed cached call logs its cache tokens and their cost", () => {
  it("a timeout after message_start: finish gets the cache write tokens; the cost uses them", async () => {
    const reply = {
      reject: new Error("socket hang up"),
      usage: { input_tokens: 41, output_tokens: 0, cache_creation_input_tokens: 120_000, cache_read_input_tokens: 0 },
    } as unknown as FakeAiReply;
    const ai = fakeAiClient(reply);
    const { log, finished } = fakeLog(async () => ({ admitted: true, reserved: RESERVED }));
    const result = await structuredCall(call({ cacheDocument: true }), qaContext(ai.client, log));
    expect(result.ok).toBe(false);
    expect(finished[0]).toMatchObject({ inputTokens: 41, cacheCreationInputTokens: 120_000, outcome: "error" });
    // 120 041 prompt tokens > 100 000: the Haiku long-context tier on the whole prompt.
    expect(finished[0].costEstimateUsd).toBe(estimateCostUsd(finished[0].model, 41, 0, { creation: 120_000 }));
    if (finished[0].model === "claude-haiku-5-5") {
      expect(finished[0].costEstimateUsd).toBeCloseTo((41 * 0.5 + 120_000 * 0.625) / 1e6, 5);
    }
  });
});
