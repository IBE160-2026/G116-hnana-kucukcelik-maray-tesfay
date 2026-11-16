import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markFlashcard } from "@/features/review/mark-actions";
import {
  MESSAGE_CARD_NOT_FOUND,
  MESSAGE_GENERIC,
  MESSAGE_SESSION_GONE,
} from "@/features/review/messages";
import type { Mark } from "@/features/review/queue";

// markFlashcard (features/review/mark-actions.ts, Story 3.1, Decision 5/6):
// input validation, one upsert on flashcard_marks with the user-session
// client (onConflict flashcard_id), never marked_at or id in the payload,
// safe Norwegian messages, ids-only logs and no throw to the client. The
// Supabase client is mocked; the RLS/grant behaviour against dev is in
// tests/isolation/review.test.ts.

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));

const CARD = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const USER = "0b8e6c1a-2f5d-4a8e-9c3b-1d2e3f4a5b6c";

type FakeOptions = {
  user?: string | null;
  authError?: Error | null;
  upsertError?: { code: string } | null;
  upsertThrows?: boolean;
};

function fakeClient(options: FakeOptions = {}) {
  const user = options.user === undefined ? USER : options.user;
  const calls: { table: string; values: unknown; options: unknown }[] = [];
  const client = {
    auth: {
      getUser: async () => {
        if (options.authError) return { data: { user: null }, error: options.authError };
        return user
          ? { data: { user: { id: user } }, error: null }
          : { data: { user: null }, error: { name: "AuthSessionMissingError" } };
      },
    },
    from: (table: string) => ({
      upsert: async (values: unknown, opts: unknown) => {
        calls.push({ table, values, options: opts });
        if (options.upsertThrows) throw new TypeError("fetch failed");
        return { data: null, error: options.upsertError ?? null };
      },
    }),
  };
  createClientMock.mockResolvedValue(client);
  return calls;
}

let info: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  info = vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  createClientMock.mockReset();
});

describe("markFlashcard", () => {
  it.each(["knew", "did_not_know"] as const)("upserts %s for the caller's card, without marked_at or id", async (mark) => {
    const calls = fakeClient();
    const result = await markFlashcard(CARD, mark);
    expect(result).toEqual({ ok: true, data: { flashcardId: CARD, mark } });
    expect(calls).toEqual([
      {
        table: "flashcard_marks",
        values: { flashcard_id: CARD, user_id: USER, mark },
        options: { onConflict: "flashcard_id" },
      },
    ]);
    expect(info).not.toHaveBeenCalled();
  });

  it("refuses a malformed id or an unknown mark without touching the database", async () => {
    const calls = fakeClient();
    expect(await markFlashcard("not-a-uuid", "knew")).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(await markFlashcard(CARD, "maybe" as Mark)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(calls).toEqual([]);
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("no session → log in again; nothing written", async () => {
    const calls = fakeClient({ user: null });
    expect(await markFlashcard(CARD, "knew")).toEqual({ ok: false, error: MESSAGE_SESSION_GONE });
    expect(calls).toEqual([]);
  });

  it("a retryable auth fetch error → the generic message, not 'log in again'", async () => {
    const calls = fakeClient({ authError: new AuthRetryableFetchError("fetch failed", 0) });
    expect(await markFlashcard(CARD, "knew")).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(calls).toEqual([]);
  });

  it.each(["23503", "42501"])("database code %s (card gone or not the caller's) → card not found, ids-only log", async (code) => {
    fakeClient({ upsertError: { code } });
    expect(await markFlashcard(CARD, "did_not_know")).toEqual({
      ok: false,
      error: MESSAGE_CARD_NOT_FOUND,
    });
    expect(info).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(info.mock.calls[0][0]))).toEqual({
      event: "flashcard_mark_card_gone",
      userId: USER,
      flashcardId: CARD,
    });
  });

  it("another database error → the generic message", async () => {
    fakeClient({ upsertError: { code: "57014" } });
    expect(await markFlashcard(CARD, "knew")).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(JSON.parse(String(info.mock.calls[0][0]))).toEqual({
      event: "flashcard_mark_failed",
      userId: USER,
      flashcardId: CARD,
    });
  });

  it("never throws: a network failure or a failing createClient → the generic message", async () => {
    fakeClient({ upsertThrows: true });
    expect(await markFlashcard(CARD, "knew")).toEqual({ ok: false, error: MESSAGE_GENERIC });
    createClientMock.mockRejectedValueOnce(new Error("cookies"));
    expect(await markFlashcard(CARD, "knew")).toEqual({ ok: false, error: MESSAGE_GENERIC });
  });
});
