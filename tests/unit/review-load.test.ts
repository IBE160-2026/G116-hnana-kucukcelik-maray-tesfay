import { afterEach, describe, expect, it, vi } from "vitest";
import { loadReview } from "@/features/review/load-review";
import type { ReviewClient } from "@/features/review/queries";

// The guard of /documents/[documentId]/repetisjon (Story 3.1, I/O 16–17):
// no page component is rendered in the existing tests (the other material
// pages' guard in MaterialShell has no test of its own), so the route's
// guard and reads live in loadReview, which the page calls as its only
// data access, and are tested here. No session → redirect("/auth/login");
// an unknown, foreign (RLS hides it → no row) or malformed Document id →
// notFound(); otherwise the cards (listFlashcards) and only those cards'
// marks. redirect/notFound are mocked to throw, like Next.js does.

const navigation = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
}));
vi.mock("next/navigation", () => navigation);

const DOC = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const JOB = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

const DOCUMENT_ROW = {
  id: DOC,
  course_id: "c0c0c0c0-1111-4222-8333-444455556666",
  file_name: "uke5.pdf",
  page_count: 9,
  status: "ready",
  created_at: "2026-11-16T09:00:00Z",
  detected_language: "nb",
  detail_level: "standard",
  output_language: "nb",
};

const CARD_ROWS = [
  {
    id: "a1",
    generation_job_id: JOB,
    position: 0,
    front: "Hva er en primærnøkkel?",
    back: "En kolonne som identifiserer en rad.",
    source_pages: [2],
    verification_status: "verified",
    unverified_reason: null,
    edited_by_user: false,
  },
  {
    id: "a2",
    generation_job_id: JOB,
    position: 1,
    front: "Hva er en fremmednøkkel?",
    back: "En referanse til en annen tabell.",
    source_pages: [3],
    verification_status: "pending",
    unverified_reason: null,
    edited_by_user: false,
  },
];

type Call = { table: string; filters: [string, string, unknown][] };

function fakeClient(options: {
  claims?: boolean;
  document?: typeof DOCUMENT_ROW | null;
  cards?: typeof CARD_ROWS;
  marks?: { flashcard_id: string; mark: string; marked_at: string }[];
}) {
  const calls: Call[] = [];
  const answer = (table: string) => {
    if (table === "documents") return { data: options.document ?? null, error: null };
    if (table === "flashcards") return { data: options.cards ?? [], error: null };
    if (table === "generation_jobs") {
      return {
        data: [{ id: JOB, output_language: "nb", status: "completed", heartbeat_at: "2026-11-16T09:00:00Z" }],
        error: null,
      };
    }
    if (table === "flashcard_marks") return { data: options.marks ?? [], error: null };
    return { data: null, error: { code: "unexpected" } };
  };
  const client = {
    auth: {
      getClaims: async () =>
        options.claims === false
          ? { data: null, error: { name: "AuthSessionMissingError" } }
          : { data: { claims: { sub: "user-1" } }, error: null },
    },
    from(table: string) {
      const call: Call = { table, filters: [] };
      calls.push(call);
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.order = () => builder;
      for (const method of ["eq", "in"]) {
        builder[method] = (column: string, value: unknown) => {
          call.filters.push([method, column, value]);
          return builder;
        };
      }
      builder.maybeSingle = async () => answer(table);
      builder.then = (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
        Promise.resolve(answer(table)).then(ok, fail);
      return builder;
    },
  };
  return { client: client as unknown as ReviewClient, calls };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("loadReview (the /repetisjon guard)", () => {
  it("no session → redirect to /auth/login before any read", async () => {
    const { client, calls } = fakeClient({ claims: false, document: DOCUMENT_ROW });
    await expect(loadReview(client, DOC)).rejects.toThrow("REDIRECT /auth/login");
    expect(navigation.redirect).toHaveBeenCalledWith("/auth/login");
    expect(calls).toEqual([]);
  });

  it("unknown or another student's Document (no row under RLS) → notFound()", async () => {
    const { client, calls } = fakeClient({ document: null });
    await expect(loadReview(client, DOC)).rejects.toThrow("NOT_FOUND");
    expect(navigation.notFound).toHaveBeenCalled();
    expect(calls.map((c) => c.table)).toEqual(["documents"]);
  });

  it("a malformed id → notFound() without a read", async () => {
    const { client, calls } = fakeClient({ document: DOCUMENT_ROW });
    await expect(loadReview(client, "not-a-uuid")).rejects.toThrow("NOT_FOUND");
    expect(calls).toEqual([]);
  });

  it("the owner: the Document, its cards in position order and only those cards' marks", async () => {
    const { client, calls } = fakeClient({
      document: DOCUMENT_ROW,
      cards: CARD_ROWS,
      marks: [{ flashcard_id: "a2", mark: "did_not_know", marked_at: "2026-11-16T10:00:00Z" }],
    });
    const data = await loadReview(client, DOC);
    expect(navigation.redirect).not.toHaveBeenCalled();
    expect(navigation.notFound).not.toHaveBeenCalled();
    expect(data.document.id).toBe(DOC);
    expect(data.cards.map((card) => [card.id, card.lang, card.verificationStatus])).toEqual([
      ["a1", "nb", "verified"],
      ["a2", "nb", "pending"],
    ]);
    expect(data.marks).toEqual([
      { flashcardId: "a2", mark: "did_not_know", markedAt: "2026-11-16T10:00:00Z" },
    ]);
    const marksCall = calls.find((c) => c.table === "flashcard_marks");
    expect(marksCall?.filters).toEqual([["in", "flashcard_id", ["a1", "a2"]]]);
  });

  it("a Document with no cards: no marks read, empty lists", async () => {
    const { client, calls } = fakeClient({ document: DOCUMENT_ROW, cards: [] });
    const data = await loadReview(client, DOC);
    expect(data.cards).toEqual([]);
    expect(data.marks).toEqual([]);
    expect(calls.some((c) => c.table === "flashcard_marks")).toBe(false);
  });
});
