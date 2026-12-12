import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerQuestion } from "@/features/quiz/answer-action";
import {
  MESSAGE_ATTEMPT_FINISHED,
  MESSAGE_GENERIC,
  MESSAGE_QUESTION_NOT_FOUND,
  MESSAGE_SESSION_GONE,
} from "@/features/quiz/messages";

// answerQuestion (features/quiz/answer-action.ts, Story 3.2, Decisions 1,
// 8, 11): input validation, one answer_question RPC call with the
// user-session client sending only the chosen option (never a verdict),
// zod validation of the jsonb answer (also the alreadyAnswered replay),
// error classification by SQLSTATE, ids-only logs (never the option or any
// answer content) and no throw to the client. The Supabase client is
// mocked; the RPC itself against dev is in tests/isolation/quiz.test.ts.

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));

const ATTEMPT = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const QUESTION = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const USER = "0b8e6c1a-2f5d-4a8e-9c3b-1d2e3f4a5b6c";

const RPC_RESULT = {
  verdict: "incorrect",
  chosenOption: 1,
  correctOption: 2,
  explanation: "Fordi c er riktig.",
  sourcePages: [3, 4],
  unverifiedReason: "Ikke støttet av teksten på side 3.",
  alreadyAnswered: false,
  finished: false,
  score: null,
  total: null,
  weakPointCountAfter: null,
};

type FakeOptions = {
  user?: string | null;
  authError?: Error | null;
  rpcData?: unknown;
  rpcError?: { code: string; message?: string } | null;
  rpcThrows?: boolean;
};

function fakeClient(options: FakeOptions = {}) {
  const user = options.user === undefined ? USER : options.user;
  const calls: { fn: string; args: unknown }[] = [];
  const client = {
    auth: {
      getUser: async () => {
        if (options.authError) return { data: { user: null }, error: options.authError };
        return user
          ? { data: { user: { id: user } }, error: null }
          : { data: { user: null }, error: { name: "AuthSessionMissingError" } };
      },
    },
    rpc: async (fn: string, args: unknown) => {
      calls.push({ fn, args });
      if (options.rpcThrows) throw new TypeError("fetch failed");
      if (options.rpcError) return { data: null, error: options.rpcError };
      return { data: options.rpcData === undefined ? RPC_RESULT : options.rpcData, error: null };
    },
    from: () => {
      throw new Error("no table access expected");
    },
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

describe("answerQuestion", () => {
  it("calls answer_question with the ids and the chosen option only; returns the validated answer", async () => {
    const calls = fakeClient();
    const result = await answerQuestion(ATTEMPT, QUESTION, 1);
    expect(calls).toEqual([
      {
        fn: "answer_question",
        args: { p_attempt_id: ATTEMPT, p_question_id: QUESTION, p_chosen_option: 1 },
      },
    ]);
    expect(result).toEqual({ ok: true, data: { questionId: QUESTION, ...RPC_RESULT, previousWeakPointCount: null } });
    expect(info).not.toHaveBeenCalled();
  });

  it("the last answer: finished with score, total and the Weak Point count", async () => {
    fakeClient({
      rpcData: { ...RPC_RESULT, verdict: "correct", chosenOption: 2, finished: true, score: 8.5, total: 12, weakPointCountAfter: 3 },
    });
    const result = await answerQuestion(ATTEMPT, QUESTION, 2);
    expect(result).toMatchObject({
      ok: true,
      data: { verdict: "correct", finished: true, score: 8.5, total: 12, weakPointCountAfter: 3 },
    });
  });

  it("alreadyAnswered: the stored choice and verdict come back as a success, not an error", async () => {
    fakeClient({ rpcData: { ...RPC_RESULT, chosenOption: 0, alreadyAnswered: true } });
    const result = await answerQuestion(ATTEMPT, QUESTION, 3);
    expect(result).toEqual({
      ok: true,
      data: { questionId: QUESTION, ...RPC_RESULT, chosenOption: 0, alreadyAnswered: true, previousWeakPointCount: null },
    });
  });

  it("null sourcePages becomes an empty list", async () => {
    fakeClient({ rpcData: { ...RPC_RESULT, sourcePages: null } });
    const result = await answerQuestion(ATTEMPT, QUESTION, 1);
    expect(result.ok && result.data.sourcePages).toEqual([]);
  });

  it.each([
    ["not an object", "oops"],
    ["array (returns table shape)", [RPC_RESULT]],
    ["unknown verdict", { ...RPC_RESULT, verdict: "maybe" }],
    ["missing alreadyAnswered", { ...RPC_RESULT, alreadyAnswered: undefined }],
    ["string score", { ...RPC_RESULT, score: "8.5" }],
  ])("an answer that fails validation (%s) → generic, logged by id", async (_, rpcData) => {
    fakeClient({ rpcData });
    expect(await answerQuestion(ATTEMPT, QUESTION, 1)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(JSON.parse(String(info.mock.calls[0][0]))).toEqual({
      event: "quiz_answer_invalid_result",
      userId: USER,
      attemptId: ATTEMPT,
      questionId: QUESTION,
    });
  });

  it("refuses malformed ids or an option that is not a non-negative integer without any call", async () => {
    const calls = fakeClient();
    for (const args of [
      ["not-a-uuid", QUESTION, 0],
      [ATTEMPT, "x", 0],
      [ATTEMPT, QUESTION, -1],
      [ATTEMPT, QUESTION, 1.5],
      [ATTEMPT, QUESTION, Number.NaN],
      [ATTEMPT, QUESTION, "1" as unknown as number],
    ] as [string, string, number][]) {
      expect(await answerQuestion(...args)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    }
    expect(calls).toEqual([]);
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("no session → log in again; no call", async () => {
    const calls = fakeClient({ user: null });
    expect(await answerQuestion(ATTEMPT, QUESTION, 1)).toEqual({ ok: false, error: MESSAGE_SESSION_GONE });
    expect(calls).toEqual([]);
  });

  it("a retryable auth fetch error → the generic message", async () => {
    const calls = fakeClient({ authError: new AuthRetryableFetchError("fetch failed", 0) });
    expect(await answerQuestion(ATTEMPT, QUESTION, 1)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(calls).toEqual([]);
  });

  it.each([
    ["28000", MESSAGE_SESSION_GONE],
    ["P0002", MESSAGE_QUESTION_NOT_FOUND],
    ["55000", MESSAGE_ATTEMPT_FINISHED],
    ["22023", MESSAGE_GENERIC],
    ["42501", MESSAGE_GENERIC],
  ])("RPC error %s → its message; logged with ids and the code only", async (code, message) => {
    fakeClient({ rpcError: { code, message: "answer_question: secret detail" } });
    expect(await answerQuestion(ATTEMPT, QUESTION, 3)).toEqual({ ok: false, error: message });
    expect(info).toHaveBeenCalledTimes(1);
    const logged = String(info.mock.calls[0][0]);
    expect(JSON.parse(logged)).toEqual({
      event: "quiz_answer_failed",
      userId: USER,
      attemptId: ATTEMPT,
      questionId: QUESTION,
      code,
    });
    expect(logged).not.toContain("secret");
  });

  it("never logs answer content on success or failure", async () => {
    fakeClient({ rpcData: { ...RPC_RESULT, verdict: "nope" } });
    await answerQuestion(ATTEMPT, QUESTION, 1);
    const logged = info.mock.calls.map((call: unknown[]) => String(call[0])).join("\n");
    expect(logged).not.toMatch(/Fordi|støttet|chosen|option|verdict/i);
  });

  it("never throws: a network failure or a failing createClient → the generic message", async () => {
    fakeClient({ rpcThrows: true });
    expect(await answerQuestion(ATTEMPT, QUESTION, 1)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    createClientMock.mockRejectedValueOnce(new Error("cookies"));
    expect(await answerQuestion(ATTEMPT, QUESTION, 1)).toEqual({ ok: false, error: MESSAGE_GENERIC });
  });
});
