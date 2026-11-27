import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MESSAGE_GENERIC,
  MESSAGE_START_COURSE_NOT_FOUND,
  MESSAGE_START_NO_WEAK_POINTS,
  MESSAGE_START_SESSION_GONE,
  startWeakPointsErrorMessage,
} from "@/features/quiz/messages";
import { startWeakPointsQuiz } from "@/features/quiz/start-weak-points-quiz-action";

// startWeakPointsQuiz (features/quiz/start-weak-points-quiz-action.ts,
// Story 5.2, FR27, spec decisions 4 and 6): one start_weak_points_quiz call
// with the user-session client and the Course id only; the SQLSTATE
// mapping (AS201 → "Du har ingen svake punkter i dette kurset akkurat nå.",
// P0002 → "Fant ikke kurset.", 28000 → log in again, anything else →
// generic); a malformed id never reaches the RPC; an unexpected result is
// generic; redirect() to /courses/[courseId]/quiz/[attemptId] is not caught
// by the action's try block; ids-only logs. redirect is mocked to throw
// like Next.js does. The real RPC is covered by
// tests/isolation/weak-points-quiz.test.ts.

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
const navigation = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`);
  }),
}));
vi.mock("next/navigation", () => navigation);

const COURSE = "c0c0c0c0-1111-4222-8333-444455556666";
const USER = "0b8e6c1a-2f5d-4a8e-9c3b-1d2e3f4a5b6c";
const ATTEMPT = "a0a0a0a0-1111-4222-8333-444455556666";

type FakeOptions = {
  user?: string | null;
  authError?: Error | null;
  result?: unknown;
  rpcError?: { code: string } | null;
  rpcThrows?: boolean;
};

function fakeClient(options: FakeOptions = {}) {
  const user = options.user === undefined ? USER : options.user;
  const calls: { name: string; args: unknown }[] = [];
  const tables: string[] = [];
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
      throw new Error("no table reads expected");
    },
    async rpc(name: string, args: unknown) {
      calls.push({ name, args });
      if (options.rpcThrows) throw new TypeError("fetch failed");
      if (options.rpcError) return { data: null, error: options.rpcError };
      return { data: options.result === undefined ? { attemptId: ATTEMPT, total: 3 } : options.result, error: null };
    },
  };
  createClientMock.mockResolvedValue(client);
  return { calls, tables };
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

describe("startWeakPointsQuiz", () => {
  it("calls start_weak_points_quiz with the Course id only and redirects to the course route (not caught)", async () => {
    const { calls, tables } = fakeClient();
    await expect(startWeakPointsQuiz(COURSE)).rejects.toThrow(`REDIRECT /courses/${COURSE}/quiz/${ATTEMPT}`);
    expect(calls).toEqual([{ name: "start_weak_points_quiz", args: { p_course_id: COURSE } }]);
    expect(tables).toEqual([]);
    expect(navigation.redirect).toHaveBeenCalledTimes(1);
    expect(info).not.toHaveBeenCalled();
  });

  it("each call starts a new attempt (no resume, spec section 6)", async () => {
    const { calls } = fakeClient();
    await expect(startWeakPointsQuiz(COURSE)).rejects.toThrow("REDIRECT");
    await expect(startWeakPointsQuiz(COURSE)).rejects.toThrow("REDIRECT");
    expect(calls).toHaveLength(2);
  });

  it.each([
    ["AS201", MESSAGE_START_NO_WEAK_POINTS],
    ["P0002", MESSAGE_START_COURSE_NOT_FOUND],
    ["28000", MESSAGE_START_SESSION_GONE],
    ["42501", MESSAGE_GENERIC],
    ["57014", MESSAGE_GENERIC],
  ])("%s → its message, an ids-and-code log, no redirect", async (code, message) => {
    fakeClient({ rpcError: { code } });
    expect(await startWeakPointsQuiz(COURSE)).toEqual({ ok: false, error: message });
    expect(navigation.redirect).not.toHaveBeenCalled();
    expect(JSON.parse(String(info.mock.calls[0][0]))).toEqual({
      event: "weak_points_quiz_start_failed",
      userId: USER,
      courseId: COURSE,
      code,
    });
  });

  it("the exact texts (spec 5.2 section 5 and the existing 'Fant ikke kurset.')", () => {
    expect(MESSAGE_START_NO_WEAK_POINTS).toBe("Du har ingen svake punkter i dette kurset akkurat nå.");
    expect(MESSAGE_START_COURSE_NOT_FOUND).toBe("Fant ikke kurset.");
    expect(startWeakPointsErrorMessage(undefined)).toBe(MESSAGE_GENERIC);
  });

  it("a malformed Course id → 'Fant ikke kurset.' without a session read or an RPC", async () => {
    const { calls } = fakeClient();
    expect(await startWeakPointsQuiz("not-a-uuid")).toEqual({ ok: false, error: MESSAGE_START_COURSE_NOT_FOUND });
    expect(createClientMock).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("no session → log in again; a retryable auth error → generic; no RPC", async () => {
    const first = fakeClient({ user: null });
    expect(await startWeakPointsQuiz(COURSE)).toEqual({ ok: false, error: MESSAGE_START_SESSION_GONE });
    expect(first.calls).toEqual([]);
    const second = fakeClient({ authError: new AuthRetryableFetchError("fetch failed", 0) });
    expect(await startWeakPointsQuiz(COURSE)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(second.calls).toEqual([]);
  });

  it.each([null, {}, { attemptId: "x", total: 1 }, { attemptId: ATTEMPT, total: 0 }, { attemptId: ATTEMPT }])(
    "an unexpected result (%j) → generic, no redirect",
    async (result) => {
      fakeClient({ result });
      expect(await startWeakPointsQuiz(COURSE)).toEqual({ ok: false, error: MESSAGE_GENERIC });
      expect(navigation.redirect).not.toHaveBeenCalled();
    },
  );

  it("never throws other errors: a failing RPC call or createClient → generic", async () => {
    fakeClient({ rpcThrows: true });
    expect(await startWeakPointsQuiz(COURSE)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    createClientMock.mockRejectedValueOnce(new Error("cookies"));
    expect(await startWeakPointsQuiz(COURSE)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(navigation.redirect).not.toHaveBeenCalled();
  });

  it("source: a Server Action; redirect() after the try/catch block; the user-session client only", () => {
    const source = readFileSync(join(process.cwd(), "features/quiz/start-weak-points-quiz-action.ts"), "utf8")
      .replace(/\r\n/g, "\n")
      .replace(/^\s*\/\/.*$/gm, "");
    expect(source).toMatch(/^"use server";/);
    const catchEnd = source.lastIndexOf("} catch");
    const redirectCall = source.indexOf("redirect(`");
    expect(catchEnd).toBeGreaterThan(-1);
    expect(redirectCall).toBeGreaterThan(catchEnd);
    expect(source.match(/redirect\(/g)).toHaveLength(1);
    expect(source).toMatch(/const client = await createClient\(\);/);
    expect(source).not.toMatch(/supabase\/admin|createAdminClient|SECRET_KEY|service_role/);
  });
});
