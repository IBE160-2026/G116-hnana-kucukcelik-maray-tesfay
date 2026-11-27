import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MESSAGE_ATTEMPT_FINISHED,
  MESSAGE_EVALUATION_FAILED,
  MESSAGE_FEEDBACK_CAPPED,
  MESSAGE_GENERIC,
  MESSAGE_QUESTION_NOT_FOUND,
  MESSAGE_SESSION_GONE,
  failureKindOf,
} from "@/features/quiz/messages";
import { submitShortAnswer } from "@/features/quiz/short-answer-action";
import { skipQuestion } from "@/features/quiz/skip-action";
import { osloDayStart } from "@/lib/time";

// The two short-answer Server Actions (Story 3.3, Decisions 1, 3, 5, 8, 9,
// 13, 14): input validation (zod trim 1–4000, ids) before anything runs;
// getUser and p_user_id; short_answer_context through the admin client
// first, its replay (answered or skipped) returned without the cap check or
// a Claude call (also when the cap is reached), P0002 / 55000 / 28000 → the
// message classes; the cap counted with the user's session (kind feedback,
// since the Oslo day start), 200 → capped without a Claude call or a write;
// the Question, its pages and the job's language read with the user's
// session; evaluateShortAnswer with ctx.db = the admin client and an
// AbortSignal; a failed evaluation → the evaluation message, no write;
// submit_short_answer with the evaluation's verdict and feedback; zod
// validation of every RPC answer; skip_question; ids-only logs (never the
// answer text, the model answer or the feedback); never throws. The
// Supabase clients and lib/ai are mocked.

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
const createAdminMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: createAdminMock }));
const evaluateMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai", () => ({ evaluateShortAnswer: evaluateMock, FEEDBACK_TIMEOUT_MS: 15_000 }));

const ATTEMPT = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const QUESTION = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const USER = "0b8e6c1a-2f5d-4a8e-9c3b-1d2e3f4a5b6c";
const DOCUMENT = "d0d0d0d0-1111-4222-8333-444455556666";
const JOB = "a1a1a1a1-1111-4222-8333-444455556666";
const ANSWER = "Hemmelig svar om nøkler";
const MODEL = "Hemmelig modellsvar";

const STORED = {
  alreadyAnswered: false,
  alreadySkipped: false,
  verdict: "partly_correct",
  feedback: "Hemmelig tilbakemelding.",
  answerText: ANSWER,
  sourcePages: [3],
  unverifiedReason: null,
  finished: false,
  score: null,
  total: null,
  weakPointCountAfter: null,
};
const SKIPPED = { ...STORED, verdict: null, feedback: null, answerText: null, sourcePages: null };

type Call = { table: string; columns?: string; filters: [string, string, unknown][]; head?: boolean };

type Options = {
  user?: string | null;
  authError?: Error | null;
  context?: { data?: unknown; error?: { code: string } | null };
  submit?: { data?: unknown; error?: { code: string } | null };
  skip?: { data?: unknown; error?: { code: string } | null };
  used?: number;
  countError?: boolean;
  question?: Record<string, unknown> | null;
  language?: string;
  /** The reservation's rank among today's feedback rows (the admit hook's count). */
  rank?: number;
  rankError?: boolean;
};

function setup(options: Options = {}) {
  const user = options.user === undefined ? USER : options.user;
  const calls: Call[] = [];
  const rpcs: { fn: string; args: Record<string, unknown> }[] = [];
  const answer = (table: string, call?: Call) => {
    if (table === "ai_calls" && call?.filters.some(([m]) => m === "or")) {
      return options.rankError
        ? { data: null, count: null, error: { code: "57014" } }
        : { data: null, count: options.rank ?? 4, error: null };
    }
    if (table === "ai_calls") {
      return options.countError
        ? { data: null, count: null, error: { code: "57014" } }
        : { data: null, count: options.used ?? 3, error: null };
    }
    if (table === "questions") {
      return {
        data:
          options.question === undefined
            ? { id: QUESTION, document_id: DOCUMENT, generation_job_id: JOB, question: "Hva er en nøkkel?", source_pages: [3, 4] }
            : options.question,
        error: null,
      };
    }
    if (table === "document_pages") {
      return { data: [{ page_number: 3, text: "Side 3" }, { page_number: 4, text: "Side 4" }], error: null };
    }
    if (table === "generation_jobs") return { data: { output_language: options.language ?? "en" }, error: null };
    return { data: null, error: { code: "unexpected" } };
  };
  const client = {
    auth: {
      getUser: async () => {
        if (options.authError) return { data: { user: null }, error: options.authError };
        return user
          ? { data: { user: { id: user } }, error: null }
          : { data: { user: null }, error: { name: "AuthSessionMissingError" } };
      },
    },
    rpc: async () => {
      throw new Error("no rpc on the user client");
    },
    from(table: string) {
      const call: Call = { table, filters: [] };
      calls.push(call);
      const b: Record<string, unknown> = {};
      b.select = (columns: string, opts?: { head?: boolean }) => {
        call.columns = columns;
        call.head = opts?.head;
        return b;
      };
      b.order = () => b;
      b.or = (value: string) => {
        call.filters.push(["or", "", value]);
        return b;
      };
      for (const m of ["eq", "in", "gte"]) {
        b[m] = (column: string, value: unknown) => {
          call.filters.push([m, column, value]);
          return b;
        };
      }
      b.maybeSingle = async () => answer(table, call);
      b.then = (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
        Promise.resolve(answer(table, call)).then(ok, fail);
      return b;
    },
  };
  const result = (r?: { data?: unknown; error?: { code: string } | null }, fallback?: unknown) =>
    r?.error ? { data: null, error: r.error } : { data: r?.data === undefined ? fallback : r.data, error: null };
  const admin = {
    from: () => {
      throw new Error("the admin client must not read tables in the action");
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcs.push({ fn, args });
      if (fn === "short_answer_context") {
        return result(options.context, { modelAnswer: MODEL, alreadyAnswered: false, alreadySkipped: false });
      }
      if (fn === "submit_short_answer") return result(options.submit, STORED);
      if (fn === "skip_question") return result(options.skip, { ...SKIPPED });
      throw new Error(`unexpected rpc ${fn}`);
    },
  };
  createClientMock.mockResolvedValue(client);
  createAdminMock.mockReturnValue(admin);
  return { calls, rpcs, admin };
}

let info: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  info = vi.spyOn(console, "info").mockImplementation(() => {});
  evaluateMock.mockResolvedValue({
    ok: true,
    rows: { verdict: "partly_correct", feedback: "Hemmelig tilbakemelding." },
    usage: {},
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  createClientMock.mockReset();
  createAdminMock.mockReset();
  evaluateMock.mockReset();
});

const logged = () => info.mock.calls.map((call: unknown[]) => String(call[0])).join("\n");

describe("submitShortAnswer: the happy path (I/O 10, 15)", () => {
  it("context → cap → reads → evaluation (ctx.db = admin) → submit; returns the stored result", async () => {
    const { calls, rpcs, admin } = setup();
    const result = await submitShortAnswer(ATTEMPT, QUESTION, `  ${ANSWER}  `);
    expect(result).toEqual({ ok: true, data: { questionId: QUESTION, ...STORED, sourcePages: [3], previousWeakPointCount: null } });
    expect(rpcs.map((r) => r.fn)).toEqual(["short_answer_context", "submit_short_answer"]);
    expect(rpcs[0].args).toEqual({ p_user_id: USER, p_attempt_id: ATTEMPT, p_question_id: QUESTION });
    expect(rpcs[1].args).toEqual({
      p_user_id: USER,
      p_attempt_id: ATTEMPT,
      p_question_id: QUESTION,
      p_answer_text: ANSWER,
      p_verdict: "partly_correct",
      p_feedback: "Hemmelig tilbakemelding.",
    });
    expect(calls.map((c) => c.table)).toEqual(["ai_calls", "questions", "document_pages", "generation_jobs"]);
    const cap = calls[0];
    expect(cap.head).toBe(true);
    expect(cap.filters).toEqual([
      ["eq", "kind", "feedback"],
      ["gte", "created_at", osloDayStart(new Date()).toISOString()],
    ]);
    expect(calls[1].columns).toBe("id, document_id, generation_job_id, question, source_pages");
    expect(calls[2].filters).toEqual([
      ["eq", "document_id", DOCUMENT],
      ["in", "page_number", [3, 4]],
    ]);
    expect(evaluateMock).toHaveBeenCalledTimes(1);
    const [ctx, input] = evaluateMock.mock.calls[0];
    expect(ctx).toEqual({ userId: USER, documentId: DOCUMENT, db: admin, admit: expect.any(Function) });
    // V7: the language comes from the Question's own job.
    expect(calls[3].filters).toEqual([["eq", "id", JOB]]);
    expect(calls[3].columns).toBe("output_language");
    expect(input).toMatchObject({
      question: "Hva er en nøkkel?",
      modelAnswer: MODEL,
      answerText: ANSWER,
      pages: [{ page_number: 3, text: "Side 3" }, { page_number: 4, text: "Side 4" }],
      outputLanguage: "en",
    });
    expect(input.signal).toBeInstanceOf(AbortSignal);
    expect(info).not.toHaveBeenCalled();
  });

  it("an unknown job language falls back to nb", async () => {
    setup({ language: "de" });
    await submitShortAnswer(ATTEMPT, QUESTION, ANSWER);
    expect(evaluateMock.mock.calls[0][1].outputLanguage).toBe("nb");
  });

  it("submit replays an answer a concurrent call stored first (alreadyAnswered, I/O 16)", async () => {
    setup({ submit: { data: { ...STORED, alreadyAnswered: true, verdict: "correct" } } });
    expect(await submitShortAnswer(ATTEMPT, QUESTION, ANSWER)).toMatchObject({
      ok: true,
      data: { alreadyAnswered: true, verdict: "correct" },
    });
  });
});

describe("submitShortAnswer: input and session (I/O 25, 29)", () => {
  it("blank, too long or non-string text and malformed ids → generic, nothing runs", async () => {
    const { rpcs } = setup();
    for (const args of [
      [ATTEMPT, QUESTION, ""],
      [ATTEMPT, QUESTION, "   \n "],
      [ATTEMPT, QUESTION, "x".repeat(4001)],
      [ATTEMPT, QUESTION, 42 as unknown as string],
      ["x", QUESTION, "svar"],
      [ATTEMPT, "y", "svar"],
    ] as [string, string, string][]) {
      expect(await submitShortAnswer(...args)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    }
    expect(createClientMock).not.toHaveBeenCalled();
    expect(createAdminMock).not.toHaveBeenCalled();
    expect(rpcs).toEqual([]);
    expect(evaluateMock).not.toHaveBeenCalled();
  });

  it("4000 characters after trimming are accepted", async () => {
    setup();
    expect((await submitShortAnswer(ATTEMPT, QUESTION, ` ${"x".repeat(4000)} `)).ok).toBe(true);
  });

  it("no session → login; a retryable auth error → generic; neither reaches the admin client", async () => {
    setup({ user: null });
    expect(await submitShortAnswer(ATTEMPT, QUESTION, ANSWER)).toEqual({ ok: false, error: MESSAGE_SESSION_GONE });
    setup({ authError: new AuthRetryableFetchError("fetch failed", 0) });
    expect(await submitShortAnswer(ATTEMPT, QUESTION, ANSWER)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(createAdminMock).not.toHaveBeenCalled();
  });
});

describe("submitShortAnswer: context replay and errors (I/O 11–13)", () => {
  it.each([
    ["alreadyAnswered", { ...STORED, alreadyAnswered: true }],
    ["alreadySkipped", { ...SKIPPED, alreadySkipped: true }],
  ])("a %s replay is returned at once: no cap check, no Claude call, no write — also at the cap", async (_, replay) => {
    const { calls, rpcs } = setup({ context: { data: replay }, used: 500 });
    const result = await submitShortAnswer(ATTEMPT, QUESTION, ANSWER);
    expect(result).toMatchObject({ ok: true, data: { questionId: QUESTION, alreadyAnswered: replay.alreadyAnswered, alreadySkipped: replay.alreadySkipped } });
    expect(calls).toEqual([]);
    expect(rpcs.map((r) => r.fn)).toEqual(["short_answer_context"]);
    expect(evaluateMock).not.toHaveBeenCalled();
  });

  it.each([
    ["P0002", MESSAGE_QUESTION_NOT_FOUND, "reload"],
    ["55000", MESSAGE_ATTEMPT_FINISHED, "reload"],
    ["28000", MESSAGE_SESSION_GONE, "login"],
    ["42501", MESSAGE_GENERIC, "retry"],
  ])("context error %s → %s (%s); nothing else runs; logged with ids and code", async (code, message, kind) => {
    const { calls, rpcs } = setup({ context: { error: { code } } });
    const result = await submitShortAnswer(ATTEMPT, QUESTION, ANSWER);
    expect(result).toEqual({ ok: false, error: message });
    expect(failureKindOf(message)).toBe(kind);
    expect(calls).toEqual([]);
    expect(rpcs).toHaveLength(1);
    expect(evaluateMock).not.toHaveBeenCalled();
    expect(JSON.parse(logged())).toEqual({
      event: "quiz_short_answer_failed",
      userId: USER,
      attemptId: ATTEMPT,
      questionId: QUESTION,
      code,
    });
  });

  it("an invalid context answer → generic, nothing else runs", async () => {
    setup({ context: { data: { modelAnswer: "", alreadyAnswered: false, alreadySkipped: false } } });
    expect(await submitShortAnswer(ATTEMPT, QUESTION, ANSWER)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(evaluateMock).not.toHaveBeenCalled();
  });
});

describe("submitShortAnswer: the cap (I/O 9, Decision 3)", () => {
  it("200 feedback calls today → capped; no reads, no Claude call, no write", async () => {
    const { calls, rpcs } = setup({ used: 200 });
    const result = await submitShortAnswer(ATTEMPT, QUESTION, ANSWER);
    expect(result).toEqual({ ok: false, error: MESSAGE_FEEDBACK_CAPPED });
    expect(failureKindOf(MESSAGE_FEEDBACK_CAPPED)).toBe("capped");
    expect(calls.map((c) => c.table)).toEqual(["ai_calls"]);
    expect(rpcs.map((r) => r.fn)).toEqual(["short_answer_context"]);
    expect(evaluateMock).not.toHaveBeenCalled();
  });

  it("199 → the call goes ahead", async () => {
    setup({ used: 199 });
    expect((await submitShortAnswer(ATTEMPT, QUESTION, ANSWER)).ok).toBe(true);
    expect(evaluateMock).toHaveBeenCalledTimes(1);
  });

  it("a failed count → generic, no Claude call", async () => {
    setup({ countError: true });
    expect(await submitShortAnswer(ATTEMPT, QUESTION, ANSWER)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(evaluateMock).not.toHaveBeenCalled();
  });
});

describe("submitShortAnswer: evaluation and submit failures (I/O 14)", () => {
  it("a failed evaluation → the evaluation message (retry), no submit; logged with the reason only", async () => {
    const { rpcs } = setup();
    evaluateMock.mockResolvedValueOnce({ ok: false, reason: "timeout", outcome: "error", usage: {} });
    const result = await submitShortAnswer(ATTEMPT, QUESTION, ANSWER);
    expect(result).toEqual({ ok: false, error: MESSAGE_EVALUATION_FAILED });
    expect(failureKindOf(MESSAGE_EVALUATION_FAILED)).toBe("retry");
    expect(rpcs.map((r) => r.fn)).toEqual(["short_answer_context"]);
    expect(JSON.parse(logged())).toEqual({
      event: "quiz_short_answer_evaluation_failed",
      userId: USER,
      attemptId: ATTEMPT,
      questionId: QUESTION,
      reason: "timeout",
    });
  });

  it("the Question gone for the user's session → reload; no Claude call", async () => {
    setup({ question: null });
    expect(await submitShortAnswer(ATTEMPT, QUESTION, ANSWER)).toEqual({ ok: false, error: MESSAGE_QUESTION_NOT_FOUND });
    expect(evaluateMock).not.toHaveBeenCalled();
  });

  it.each([
    ["P0002", MESSAGE_QUESTION_NOT_FOUND],
    ["55000", MESSAGE_ATTEMPT_FINISHED],
    ["22023", MESSAGE_GENERIC],
  ])("submit error %s → %s", async (code, message) => {
    setup({ submit: { error: { code } } });
    expect(await submitShortAnswer(ATTEMPT, QUESTION, ANSWER)).toEqual({ ok: false, error: message });
  });

  it.each([
    ["an unknown verdict", { ...STORED, verdict: "maybe" }],
    ["a verdict without feedback", { ...STORED, feedback: null }],
    ["a skip with feedback", { ...SKIPPED, feedback: "x" }],
    ["a missing field", { ...STORED, alreadySkipped: undefined }],
    ["an array", [STORED]],
  ])("an invalid submit answer (%s) → generic", async (_, data) => {
    setup({ submit: { data } });
    expect(await submitShortAnswer(ATTEMPT, QUESTION, ANSWER)).toEqual({ ok: false, error: MESSAGE_GENERIC });
  });

  it("never throws: a throwing admin client, evaluation or createClient → generic", async () => {
    setup();
    createAdminMock.mockImplementationOnce(() => {
      throw new Error("createAdminClient: missing Supabase configuration");
    });
    expect(await submitShortAnswer(ATTEMPT, QUESTION, ANSWER)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    setup();
    evaluateMock.mockRejectedValueOnce(new Error("boom"));
    expect(await submitShortAnswer(ATTEMPT, QUESTION, ANSWER)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    createClientMock.mockRejectedValueOnce(new Error("cookies"));
    expect(await submitShortAnswer(ATTEMPT, QUESTION, ANSWER)).toEqual({ ok: false, error: MESSAGE_GENERIC });
  });

  it("never logs the answer text, the model answer or the feedback (Decision 14)", async () => {
    for (const options of [
      { context: { error: { code: "P0002" } } },
      { used: 200 },
      { submit: { error: { code: "22023" } } },
      { submit: { data: { ...STORED, verdict: "nope" } } },
    ] as Options[]) {
      setup(options);
      await submitShortAnswer(ATTEMPT, QUESTION, ANSWER);
    }
    setup();
    evaluateMock.mockResolvedValueOnce({ ok: false, reason: "invalid_output", outcome: "invalid_output", usage: {} });
    await submitShortAnswer(ATTEMPT, QUESTION, ANSWER);
    expect(info.mock.calls.length).toBeGreaterThan(4);
    expect(logged()).not.toMatch(/Hemmelig|nøkler|modellsvar/i);
  });
});

describe("skipQuestion (I/O 18, Decision 5)", () => {
  it("skip_question through the admin client with the user's id; a fresh skip without a verdict", async () => {
    const { rpcs, calls } = setup();
    const result = await skipQuestion(ATTEMPT, QUESTION);
    expect(result).toEqual({ ok: true, data: { questionId: QUESTION, ...SKIPPED, sourcePages: [], previousWeakPointCount: null } });
    expect(rpcs).toEqual([
      { fn: "skip_question", args: { p_user_id: USER, p_attempt_id: ATTEMPT, p_question_id: QUESTION } },
    ]);
    expect(calls).toEqual([]);
    expect(evaluateMock).not.toHaveBeenCalled();
  });

  it("the skip that finishes the attempt carries the score", async () => {
    setup({ skip: { data: { ...SKIPPED, finished: true, score: 2.5, total: 4, weakPointCountAfter: 1 } } });
    expect(await skipQuestion(ATTEMPT, QUESTION)).toMatchObject({ ok: true, data: { finished: true, score: 2.5, total: 4 } });
  });

  it("alreadyAnswered: the stored answer comes back with its feedback", async () => {
    setup({ skip: { data: { ...STORED, alreadyAnswered: true } } });
    expect(await skipQuestion(ATTEMPT, QUESTION)).toMatchObject({
      ok: true,
      data: { alreadyAnswered: true, verdict: "partly_correct", feedback: "Hemmelig tilbakemelding." },
    });
  });

  it.each([
    ["P0002", MESSAGE_QUESTION_NOT_FOUND],
    ["55000", MESSAGE_ATTEMPT_FINISHED],
    ["28000", MESSAGE_SESSION_GONE],
  ])("error %s → %s", async (code, message) => {
    setup({ skip: { error: { code } } });
    expect(await skipQuestion(ATTEMPT, QUESTION)).toEqual({ ok: false, error: message });
  });

  it("malformed ids, no session, an invalid answer or a throw → safe messages", async () => {
    const { rpcs } = setup();
    expect(await skipQuestion("x", QUESTION)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(rpcs).toEqual([]);
    setup({ user: null });
    expect(await skipQuestion(ATTEMPT, QUESTION)).toEqual({ ok: false, error: MESSAGE_SESSION_GONE });
    setup({ skip: { data: { nope: true } } });
    expect(await skipQuestion(ATTEMPT, QUESTION)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    setup();
    createAdminMock.mockImplementationOnce(() => {
      throw new Error("config");
    });
    expect(await skipQuestion(ATTEMPT, QUESTION)).toEqual({ ok: false, error: MESSAGE_GENERIC });
  });
});

describe("review patch round: admission by rank (E1/B2), characters (B4/E4)", () => {
  type Admit = (reserved: { id: string; createdAt: string }) => Promise<boolean>;

  async function admitHook(options: Options) {
    const { calls } = setup(options);
    await submitShortAnswer(ATTEMPT, QUESTION, ANSWER);
    const admit = evaluateMock.mock.calls[0][0].admit as Admit;
    return { admit, calls };
  }

  it.each([
    [199, true],
    [200, true],
    [201, false],
  ])("rank %i → admitted %s; ranked with the user's session by (created_at, id) among today's feedback rows", async (rank, admitted) => {
    const { admit, calls } = await admitHook({ rank });
    const reserved = { id: "11111111-2222-4333-8444-555555555555", createdAt: "2026-11-19T10:00:00.123456+00:00" };
    const before = calls.length;
    expect(await admit(reserved)).toBe(admitted);
    const rankCall = calls[before];
    expect(rankCall.table).toBe("ai_calls");
    expect(rankCall.head).toBe(true);
    expect(rankCall.filters).toEqual([
      ["eq", "kind", "feedback"],
      ["gte", "created_at", osloDayStart(new Date()).toISOString()],
      [
        "or",
        "",
        'created_at.lt."2026-11-19T10:00:00.123456+00:00",and(created_at.eq."2026-11-19T10:00:00.123456+00:00",id.lte.11111111-2222-4333-8444-555555555555)',
      ],
    ]);
  });

  it("a failed rank count throws (lib/ai releases the reservation, reason unknown)", async () => {
    const { admit } = await admitHook({ rankError: true });
    await expect(admit({ id: "x", createdAt: "2026-11-19T10:00:00Z" })).rejects.toThrow("rank failed: 57014");
  });

  it("evaluateShortAnswer reports capped (not admitted) → the cap message, no submit", async () => {
    const { rpcs } = setup();
    evaluateMock.mockResolvedValueOnce({ ok: false, reason: "capped", outcome: "error", usage: {} });
    expect(await submitShortAnswer(ATTEMPT, QUESTION, ANSWER)).toEqual({ ok: false, error: MESSAGE_FEEDBACK_CAPPED });
    expect(rpcs.map((r) => r.fn)).toEqual(["short_answer_context"]);
  });

  it.each([
    ["U+0000", "svar\u0000mer"],
    ["a lone high surrogate", "svar \uD83D"],
    ["a lone low surrogate", "\uDE00 svar"],
  ])("an answer with %s is refused before any RPC or Claude call", async (_, text) => {
    const { rpcs } = setup();
    expect(await submitShortAnswer(ATTEMPT, QUESTION, text)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(rpcs).toEqual([]);
    expect(createClientMock).not.toHaveBeenCalled();
    expect(evaluateMock).not.toHaveBeenCalled();
  });

  it("a well-formed surrogate pair (emoji) is accepted", async () => {
    setup();
    expect((await submitShortAnswer(ATTEMPT, QUESTION, "Nøkler 🔑")).ok).toBe(true);
  });
});
