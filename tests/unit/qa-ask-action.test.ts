import { beforeEach, describe, expect, it, vi } from "vitest";

// Review patch (2026-12-02, V4 and V9): the askDocument Server Action's own
// checks, with its dependencies mocked (no Supabase, no Claude).
// - V4: every invalid input returns MESSAGE_GENERIC before any client,
//   reservation or Claude call: 11 earlier pairs, a question over 1000 or an
//   earlier answer over 4000 characters, a blank question, U+0000, a lone
//   surrogate, a non-UUID id.
// - V9: the branches: Processing Notice refused, a Document that is not
//   ready, the timeout and busy messages, the cap, and the grounding
//   language taken from detected_language.

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  requireNoticeAck: vi.fn(),
  getDocument: vi.fn(),
  listDocumentPages: vi.fn(),
  askDocumentAi: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/features/account", () => ({ requireNoticeAck: mocks.requireNoticeAck }));
vi.mock("@/features/documents", () => ({ getDocument: mocks.getDocument }));
vi.mock("@/features/qa/queries", () => ({ listDocumentPages: mocks.listDocumentPages }));
vi.mock("@/lib/ai", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/ai")>();
  return { ...original, askDocument: mocks.askDocumentAi };
});

import { askDocument } from "@/features/qa/ask-action";
import {
  MESSAGE_DOCUMENT_NOT_FOUND,
  MESSAGE_GENERIC,
  MESSAGE_QA_BUSY,
  MESSAGE_QA_CAPPED,
  MESSAGE_QA_TIMEOUT,
} from "@/features/qa/messages";
import { QA_ANSWER_MAX, QA_HISTORY_MAX_TURNS, QA_QUESTION_MAX } from "@/lib/ai/schemas";

const DOC = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const USER = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const PAGES = [{ page_number: 1, text: "The foreign key keeps references valid." }];

function readyDocument(language: string | null = "en") {
  return { id: DOC, status: "ready", page_count: 1, detected_language: language, output_language: "nb" };
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.createClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: USER } }, error: null }) } });
  mocks.requireNoticeAck.mockResolvedValue({ ok: true });
  mocks.getDocument.mockResolvedValue(readyDocument());
  mocks.listDocumentPages.mockResolvedValue(PAGES);
});

describe("V4: input limits, checked before anything runs", () => {
  const turn = { question: "Q?", answer: "A." };
  it.each([
    ["a non-UUID id", "nope", "Hva?", []],
    ["a blank question", DOC, "   ", []],
    ["a question over the limit", DOC, "x".repeat(QA_QUESTION_MAX + 1), []],
    ["U+0000 in the question", DOC, "Hva\u0000?", []],
    ["a lone surrogate in the question", DOC, "Hva\ud83d?", []],
    ["11 earlier pairs", DOC, "Hva?", Array.from({ length: QA_HISTORY_MAX_TURNS + 1 }, () => turn)],
    ["an earlier answer over the limit", DOC, "Hva?", [{ question: "Q?", answer: "x".repeat(QA_ANSWER_MAX + 1) }]],
    ["an earlier question over the limit", DOC, "Hva?", [{ question: "x".repeat(QA_QUESTION_MAX + 1), answer: "A." }]],
    ["a blank earlier answer", DOC, "Hva?", [{ question: "Q?", answer: " " }]],
  ] as const)("%s: MESSAGE_GENERIC, no client, no call", async (_label, id, question, history) => {
    const result = await askDocument(id, question, history as { question: string; answer: string }[]);
    expect(result).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.askDocumentAi).not.toHaveBeenCalled();
  });

  it("exactly 10 earlier pairs and a question at the limit are accepted", async () => {
    mocks.askDocumentAi.mockResolvedValue({ ok: true, rows: { found: false, answer: "Ikke her.", sourcePages: [] } });
    const result = await askDocument(DOC, "x".repeat(QA_QUESTION_MAX), Array.from({ length: QA_HISTORY_MAX_TURNS }, () => turn));
    expect(result.ok).toBe(true);
  });
});

describe("V9: the branches", () => {
  it("the Processing Notice refused: its message, no call", async () => {
    mocks.requireNoticeAck.mockResolvedValue({ ok: false, error: "Du må lese om databehandling før du kan laste opp." });
    expect(await askDocument(DOC, "Hva?", [])).toEqual({ ok: false, error: "Du må lese om databehandling før du kan laste opp." });
    expect(mocks.askDocumentAi).not.toHaveBeenCalled();
  });

  it("a Document that is not ready (or not visible): not found, no call", async () => {
    for (const document of [{ ...readyDocument(), status: "extracting" }, null]) {
      mocks.getDocument.mockResolvedValue(document);
      expect(await askDocument(DOC, "Hva?", [])).toEqual({ ok: false, error: MESSAGE_DOCUMENT_NOT_FOUND });
    }
    expect(mocks.askDocumentAi).not.toHaveBeenCalled();
  });

  it.each([
    ["timeout", MESSAGE_QA_TIMEOUT],
    ["busy", MESSAGE_QA_BUSY],
    ["invalid_output", MESSAGE_GENERIC],
    ["refusal", MESSAGE_GENERIC],
  ])("reason %s: %s", async (reason, message) => {
    mocks.askDocumentAi.mockResolvedValue({ ok: false, reason, outcome: "error", usage: {} });
    expect(await askDocument(DOC, "Hva?", [])).toEqual({ ok: false, error: message });
  });

  it("capped: the limit message and capped: true", async () => {
    mocks.askDocumentAi.mockResolvedValue({ ok: false, reason: "capped", outcome: "error", usage: {} });
    expect(await askDocument(DOC, "Hva?", [])).toEqual({ ok: false, error: MESSAGE_QA_CAPPED, capped: true });
  });

  it("the Answer language and the grounding use detected_language (en), not output_language (nb)", async () => {
    mocks.askDocumentAi.mockResolvedValue({
      ok: true,
      rows: { found: true, answer: "Quantum physics explains planetary orbits.", sourcePages: [1] },
    });
    const result = await askDocument(DOC, "What?", []);
    expect(mocks.askDocumentAi.mock.calls[0][1]).toMatchObject({ language: "en", pageCount: 1 });
    expect(result).toMatchObject({
      ok: true,
      answer: { status: "unverified", reason: "The content does not clearly match the text on page 1." },
    });
  });
});
