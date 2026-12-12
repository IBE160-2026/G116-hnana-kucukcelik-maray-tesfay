import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startQuiz } from "@/features/quiz/start-quiz-action";
import {
  MESSAGE_GENERIC,
  MESSAGE_START_DOCUMENT_NOT_FOUND,
  MESSAGE_START_NO_QUESTIONS,
  MESSAGE_START_SESSION_GONE,
} from "@/features/quiz/messages";

// startQuiz (features/quiz/start-quiz-action.ts, Story 3.2, Decision 2):
// one quiz_attempts insert with the user-session client, course_id from
// the Document (getDocument), never from the client; a Document without
// Questions of either type (Story 3.3: countQuizQuestions counts multiple
// choice and short answer) (or an unknown / foreign / malformed one) is
// refused without an insert; redirect() to the new attempt is not caught
// by the action's try block; ids-only logs; no other throw to the client.
// redirect is mocked to throw like Next.js does.

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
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
const COURSE = "c0c0c0c0-1111-4222-8333-444455556666";
const USER = "0b8e6c1a-2f5d-4a8e-9c3b-1d2e3f4a5b6c";
const ATTEMPT = "a0a0a0a0-1111-4222-8333-444455556666";

const DOCUMENT_ROW = {
  id: DOC,
  course_id: COURSE,
  file_name: "uke5.pdf",
  page_count: 9,
  status: "ready",
  created_at: "2026-11-16T09:00:00Z",
  detected_language: "nb",
  detail_level: "standard",
  output_language: "nb",
};

type FakeOptions = {
  user?: string | null;
  authError?: Error | null;
  document?: typeof DOCUMENT_ROW | null;
  questionCount?: number;
  countError?: boolean;
  insertError?: { code: string } | null;
};

function fakeClient(options: FakeOptions = {}) {
  const user = options.user === undefined ? USER : options.user;
  const inserts: { table: string; values: unknown }[] = [];
  const tables: string[] = [];
  const filters: [string, string, unknown][] = [];
  const client = {
    auth: {
      getUser: async () => {
        if (options.authError) return { data: { user: null }, error: options.authError };
        return user
          ? { data: { user: { id: user } }, error: null }
          : { data: { user: null }, error: { name: "AuthSessionMissingError" } };
      },
    },
    from(table: string) {
      tables.push(table);
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = () => builder;
      builder.in = (column: string, values: unknown) => {
        filters.push([table, column, values]);
        return builder;
      };
      builder.insert = (values: unknown) => {
        inserts.push({ table, values });
        return builder;
      };
      builder.maybeSingle = async () => ({
        data: options.document === undefined ? DOCUMENT_ROW : options.document,
        error: null,
      });
      builder.single = async () =>
        options.insertError
          ? { data: null, error: options.insertError }
          : { data: { id: ATTEMPT }, error: null };
      builder.then = (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
        Promise.resolve(
          options.countError
            ? { data: null, count: null, error: { code: "57014" } }
            : { data: null, count: options.questionCount ?? 4, error: null },
        ).then(ok, fail);
      return builder;
    },
  };
  createClientMock.mockResolvedValue(client);
  return { inserts, tables, filters };
}

let info: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  info = vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  createClientMock.mockReset();
  navigation.redirect.mockClear();
});

describe("startQuiz", () => {
  it("creates one attempt with the Document's course_id and redirects to it (redirect not caught)", async () => {
    const { inserts } = fakeClient();
    await expect(startQuiz(DOC)).rejects.toThrow(`REDIRECT /documents/${DOC}/quiz/${ATTEMPT}`);
    expect(navigation.redirect).toHaveBeenCalledTimes(1);
    expect(inserts).toEqual([
      { table: "quiz_attempts", values: { user_id: USER, course_id: COURSE, document_id: DOC } },
    ]);
    expect(info).not.toHaveBeenCalled();
  });

  it("each call creates a new attempt (an earlier unfinished one is not reused)", async () => {
    const { inserts } = fakeClient();
    await expect(startQuiz(DOC)).rejects.toThrow("REDIRECT");
    await expect(startQuiz(DOC)).rejects.toThrow("REDIRECT");
    expect(inserts).toHaveLength(2);
  });

  it("0 Questions of either type → refused, nothing created, no redirect", async () => {
    const { inserts, filters } = fakeClient({ questionCount: 0 });
    expect(await startQuiz(DOC)).toEqual({ ok: false, error: MESSAGE_START_NO_QUESTIONS });
    expect(inserts).toEqual([]);
    expect(navigation.redirect).not.toHaveBeenCalled();
    // The guard counts both types (Story 3.3, Decision 10).
    expect(filters).toEqual([["questions", "type", ["multiple_choice", "short_answer"]]]);
  });

  it("an unknown or foreign Document (no row under RLS) → refused, nothing created", async () => {
    const { inserts } = fakeClient({ document: null });
    expect(await startQuiz(DOC)).toEqual({ ok: false, error: MESSAGE_START_DOCUMENT_NOT_FOUND });
    expect(inserts).toEqual([]);
  });

  it("a malformed Document id → refused without a Document read", async () => {
    const { inserts, tables } = fakeClient();
    expect(await startQuiz("not-a-uuid")).toEqual({
      ok: false,
      error: MESSAGE_START_DOCUMENT_NOT_FOUND,
    });
    expect(tables).toEqual([]);
    expect(inserts).toEqual([]);
  });

  it("no session → log in again; a retryable auth error → generic; nothing created", async () => {
    const first = fakeClient({ user: null });
    expect(await startQuiz(DOC)).toEqual({ ok: false, error: MESSAGE_START_SESSION_GONE });
    expect(first.inserts).toEqual([]);
    const second = fakeClient({ authError: new AuthRetryableFetchError("fetch failed", 0) });
    expect(await startQuiz(DOC)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(second.inserts).toEqual([]);
  });

  it("a failed insert (e.g. 23503) → generic, ids-only log, no redirect", async () => {
    fakeClient({ insertError: { code: "23503" } });
    expect(await startQuiz(DOC)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(navigation.redirect).not.toHaveBeenCalled();
    expect(JSON.parse(String(info.mock.calls[0][0]))).toEqual({
      event: "quiz_start_failed",
      userId: USER,
      documentId: DOC,
    });
  });

  it("never throws other errors: a failing count or createClient → generic", async () => {
    fakeClient({ countError: true });
    expect(await startQuiz(DOC)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    createClientMock.mockRejectedValueOnce(new Error("cookies"));
    expect(await startQuiz(DOC)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(navigation.redirect).not.toHaveBeenCalled();
  });

  it("source: redirect() is called after the try/catch block, and the file is a Server Action", () => {
    // Without its line comments.
    const source = readFileSync(join(process.cwd(), "features/quiz/start-quiz-action.ts"), "utf8")
      .replace(/^\s*\/\/.*$/gm, "");
    expect(source).toMatch(/^"use server";/);
    const catchEnd = source.lastIndexOf("} catch");
    const redirectCall = source.indexOf("redirect(`");
    expect(catchEnd).toBeGreaterThan(-1);
    expect(redirectCall).toBeGreaterThan(catchEnd);
    expect(source.match(/redirect\(/g)).toHaveLength(1);
  });
});
