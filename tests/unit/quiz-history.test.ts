import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerQuestion } from "@/features/quiz/answer-action";
import { formatQuizDate, formatWeakPointTrend } from "@/features/quiz/history-format";
import { loadCourseQuiz } from "@/features/quiz/load-course-quiz";
import { loadQuiz } from "@/features/quiz/load-quiz";
import { QUIZ_TEXT } from "@/features/quiz/messages";
import {
  PREVIOUS_COUNT_TIMEOUT_MS,
  QUIZ_HISTORY_LIMIT,
  QuizReadError,
  getPreviousWeakPointCount,
  listCourseQuizHistory,
  listCourseQuizHistoryOrEmpty,
  previousWeakPointCountOrNull,
  type QuizClient,
  type QuizHistoryEntry,
} from "@/features/quiz/queries";
import { quizHistoryRowText } from "@/features/quiz/quiz-history";
import { submitShortAnswer } from "@/features/quiz/short-answer-action";
import { skipQuestion } from "@/features/quiz/skip-action";
import { EMPTY_WEAK_POINTS } from "@/features/weak-points/messages";

// Story 5.3 (FR25, spec decisions 5–8, 11–14, 17, section 5), with fake
// clients (the real reads against dev are in
// tests/isolation/quiz-history.test.ts):
// - formatQuizDate: the Europe/Oslo calendar date of a UTC timestamp,
//   "27.11.2026", around midnight and both clock changes of 2026, and with
//   PostgREST's microseconds;
// - formatWeakPointTrend: "Svake punkter: X → Y" and the spoken
//   "Svake punkter: fra X til Y", also rising and unchanged;
// - the history row "date · type · score" (also "0 av 0");
// - listCourseQuizHistory and getPreviousWeakPointCount: exactly the
//   verified reads (columns, filters, the quoted or() bound, the order,
//   the limit) on the given user-session client; previousWeakPointCountOrNull
//   gives null and logs ids and the SQLSTATE on a failed read;
// - the three actions: previousWeakPointCount only when the attempt is
//   finished, with a previous attempt, without one (null) and with a
//   failing read (null, the answer still succeeds, logged);
// - both loaders: the count for a finished attempt only, null on a failed
//   read (the page still loads).
// Patch round after review pass 1: the whole file runs with TZ=UTC (V1),
// so a regression to local-time getters would fail; the two reads of X
// are aborted after 3 s and an abort ends as null (B3 = E1); the error
// code is a typed field, never "undefined" in a log (B5); the history's
// soft fallback (B4 = E3); quiz_weak_point_count_missing (B6 = E4 = V3); an
// unparsable date gives "" (E5); the fresh short answer that finishes, a
// throwing or rejecting read, an action and a loader with a broken client,
// and answerQuestion with a failed own-row read (V2); the "Quiz" row (V7).

// V1: set before any import uses Date or Intl in this worker, restored in
// afterAll; the first test proves it took effect.
const timeZone = vi.hoisted(() => {
  const original = process.env.TZ;
  process.env.TZ = "UTC";
  return { original };
});

afterAll(() => {
  if (timeZone.original === undefined) delete process.env.TZ;
  else process.env.TZ = timeZone.original;
});

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
const createAdminMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: createAdminMock }));
const evaluateMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai", () => ({ evaluateShortAnswer: evaluateMock, FEEDBACK_TIMEOUT_MS: 15_000 }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
}));
const getDocument = vi.hoisted(() => vi.fn());
vi.mock("@/features/documents", () => ({ getDocument }));
const getCourse = vi.hoisted(() => vi.fn());
vi.mock("@/features/courses", () => ({ getCourse }));
vi.mock("@/features/generation", () => ({
  listQuizQuestions: vi.fn(async () => []),
  listQuizQuestionsByIds: vi.fn(async () => []),
}));

const USER = "0b8e6c1a-2f5d-4a8e-9c3b-1d2e3f4a5b6c";
const COURSE = "c0c0c0c0-1111-4222-8333-444455556666";
const DOC = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const ATTEMPT = "a0a0a0a0-1111-4222-8333-444455556666";
const QUESTION = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const FINISHED_AT = "2026-11-27T10:00:00.123456+00:00";

describe("formatQuizDate (decision 17: the Oslo date, by hand)", () => {
  it("V1: this file runs in UTC, where the local date differs from Oslo's", () => {
    expect(new Date(0).getTimezoneOffset()).toBe(0);
    // 23:30 UTC on 26.11 is the 26th locally here, but the 27th in Oslo.
    expect(new Date("2026-11-26T23:30:00Z").getDate()).toBe(26);
    expect(formatQuizDate("2026-11-26T23:30:00Z")).toBe("27.11.2026");
  });

  it("E5: an unparsable input gives an empty string, not a RangeError", () => {
    expect(formatQuizDate("not a date")).toBe("");
    expect(formatQuizDate("")).toBe("");
    expect(formatQuizDate(new Date(Number.NaN))).toBe("");
  });

  it.each([
    // Winter time (UTC+1): midnight in Oslo is 23:00 UTC the day before.
    ["2026-11-26T22:59:59Z", "26.11.2026"],
    ["2026-11-26T23:00:00Z", "27.11.2026"],
    ["2026-11-26T23:30:00Z", "27.11.2026"],
    ["2026-11-27T22:59:59.999Z", "27.11.2026"],
    // Summer time (UTC+2): midnight in Oslo is 22:00 UTC the day before.
    ["2026-06-30T21:59:59Z", "30.06.2026"],
    ["2026-06-30T22:00:00Z", "01.07.2026"],
    // The spring change, Sunday 29 March 2026 at 01:00 UTC (02:00 → 03:00).
    ["2026-03-28T22:59:59Z", "28.03.2026"],
    ["2026-03-28T23:00:00Z", "29.03.2026"],
    ["2026-03-29T00:59:59Z", "29.03.2026"],
    ["2026-03-29T01:00:00Z", "29.03.2026"],
    ["2026-03-29T21:59:59Z", "29.03.2026"],
    ["2026-03-29T22:00:00Z", "30.03.2026"],
    // The autumn change, Sunday 25 October 2026 at 01:00 UTC (03:00 → 02:00).
    ["2026-10-24T21:59:59Z", "24.10.2026"],
    ["2026-10-24T22:00:00Z", "25.10.2026"],
    ["2026-10-25T00:59:59Z", "25.10.2026"],
    ["2026-10-25T01:00:00Z", "25.10.2026"],
    ["2026-10-25T22:59:59Z", "25.10.2026"],
    ["2026-10-25T23:00:00Z", "26.10.2026"],
    // The year boundary, and single-digit days and months get a zero.
    ["2026-12-31T23:30:00Z", "01.01.2027"],
    ["2027-01-05T08:00:00Z", "05.01.2027"],
  ])("%s → %s", (instant, expected) => {
    expect(formatQuizDate(instant)).toBe(expected);
  });

  it("reads PostgREST's timestamptz with microseconds and an offset, and a Date", () => {
    expect(formatQuizDate("2026-11-26T23:30:00.123456+00:00")).toBe("27.11.2026");
    expect(formatQuizDate("2026-11-27T00:30:00+01:00")).toBe("27.11.2026");
    expect(formatQuizDate(new Date(Date.UTC(2026, 10, 26, 23, 30)))).toBe("27.11.2026");
  });
});

describe("formatWeakPointTrend (section 5)", () => {
  it("falling, rising and unchanged: the arrow form and the spoken form", () => {
    expect(formatWeakPointTrend(7, 3)).toEqual({
      visible: "Svake punkter: 7 → 3",
      spoken: "Svake punkter: fra 7 til 3",
    });
    expect(formatWeakPointTrend(3, 5)).toEqual({
      visible: "Svake punkter: 3 → 5",
      spoken: "Svake punkter: fra 3 til 5",
    });
    expect(formatWeakPointTrend(2, 2)).toEqual({
      visible: "Svake punkter: 2 → 2",
      spoken: "Svake punkter: fra 2 til 2",
    });
    expect(formatWeakPointTrend(0, 0).visible).toBe("Svake punkter: 0 → 0");
  });
});

describe("the history row and the texts", () => {
  const entry = (extra: Partial<QuizHistoryEntry>): QuizHistoryEntry => ({
    id: ATTEMPT,
    documentId: DOC,
    documentName: "algebra.pdf",
    finishedAt: "2026-11-27T10:00:00+00:00",
    score: 3,
    total: 5,
    weakPointCountAfter: 2,
    ...extra,
  });

  it("date · Document name · score; a weak-points attempt is «Øv på svake punkter»; 0 av 0 and half points", () => {
    expect(quizHistoryRowText(entry({}))).toBe("27.11.2026 · algebra.pdf · 3 av 5");
    expect(
      quizHistoryRowText(
        entry({ documentId: null, documentName: null, finishedAt: "2026-11-26T09:00:00Z", score: 4, total: 7 }),
      ),
    ).toBe("26.11.2026 · Øv på svake punkter · 4 av 7");
    expect(quizHistoryRowText(entry({ score: 0, total: 0 }))).toBe("27.11.2026 · algebra.pdf · 0 av 0");
    expect(quizHistoryRowText(entry({ score: 2.5, total: 4 }))).toBe("27.11.2026 · algebra.pdf · 2,5 av 4");
  });

  it("V7: a Document quiz without a Document name (unreachable with the cascade) shows «Quiz»", () => {
    expect(quizHistoryRowText(entry({ documentName: null }))).toBe("27.11.2026 · Quiz · 3 av 5");
  });

  it("the score screen's empty text is the Course page's, word for word; the section heading", () => {
    expect(QUIZ_TEXT.noWeakPoints).toBe(EMPTY_WEAK_POINTS);
    expect(QUIZ_TEXT.historyHeading).toBe("Tidligere quizer");
  });
});

// ---- A fake user-session client that records every query. ----

type Call = {
  table: string;
  columns?: string;
  filters: unknown[][];
  orders: [string, boolean | undefined][];
  limit?: number;
  single: boolean;
};

type Response = { data: unknown; error: { code: string; message?: string } | null; count?: number | null };

type FakeOptions = {
  /** The attempt's own row (maybeSingle on quiz_attempts). */
  own?: Record<string, unknown> | null;
  /** The previous-count read of the attempt's own row fails with this code. */
  ownError?: string;
  /** The rows of a quiz_attempts list read (the previous attempt, or the history). */
  list?: Record<string, unknown>[];
  listError?: string;
  /**
   * The list read hangs until its AbortSignal fires, then answers as
   * postgrest-js does for an aborted fetch: `{ error }` with an empty code.
   */
  hang?: boolean;
  /** "from" throws on quiz_attempts; "own" / "list" reject that previous-count read. */
  broken?: "from" | "own" | "list";
  /** answer_question's answer. */
  rpcData?: unknown;
};

/** The own-row read of getPreviousWeakPointCount (getQuizAttempt names other columns). */
const OWN_COLUMNS = "id, course_id, finished_at";

const OWN_ROW = {
  id: ATTEMPT,
  course_id: COURSE,
  document_id: DOC,
  finished_at: FINISHED_AT,
  score: 3,
  total: 5,
  weak_point_count_after: 2,
};

function fakeClient(options: FakeOptions = {}) {
  const calls: Call[] = [];
  /** The AbortSignal each query was given, by call index. */
  const signals = new Map<Call, AbortSignal>();
  const respondNow = (call: Call): Response => {
    if (call.table === "quiz_attempts" && call.single) {
      if (options.ownError !== undefined && call.columns === OWN_COLUMNS) {
        return { data: null, error: { code: options.ownError } };
      }
      return { data: options.own === undefined ? OWN_ROW : options.own, error: null };
    }
    if (call.table === "quiz_attempts") {
      if (options.listError !== undefined) return { data: null, error: { code: options.listError } };
      return { data: options.list ?? [], error: null };
    }
    if (["question_answers", "question_skips", "quiz_attempt_questions"].includes(call.table)) {
      return { data: [], error: null };
    }
    // The fresh short-answer path (V2): the cap count, the Question, its pages, the job.
    if (call.table === "ai_calls") return { data: null, count: 3, error: null };
    if (call.table === "questions") {
      return {
        data: { id: QUESTION, document_id: DOC, generation_job_id: "j1", question: "Hva?", source_pages: [1] },
        error: null,
      };
    }
    if (call.table === "document_pages") return { data: [{ page_number: 1, text: "Side 1" }], error: null };
    if (call.table === "generation_jobs") return { data: { output_language: "nb" }, error: null };
    return { data: null, error: { code: "unexpected" } };
  };
  const respond = (call: Call): Promise<Response> => {
    const own = call.table === "quiz_attempts" && call.columns === OWN_COLUMNS;
    const list = call.table === "quiz_attempts" && !call.single;
    if ((options.broken === "own" && own) || (options.broken === "list" && list)) {
      return Promise.reject(new TypeError("fetch failed"));
    }
    if (options.hang && list) {
      return new Promise((resolve) => {
        signals.get(call)?.addEventListener("abort", () =>
          resolve({ data: null, error: { code: "", message: "TimeoutError: The operation was aborted due to timeout" } }),
        );
      });
    }
    return Promise.resolve(respondNow(call));
  };
  const client = {
    auth: {
      getUser: async () => ({ data: { user: { id: USER } }, error: null }),
      getClaims: async () => ({ data: { claims: { sub: USER } }, error: null }),
    },
    rpc: async () => ({ data: options.rpcData, error: null }),
    from(table: string) {
      if (options.broken === "from" && table === "quiz_attempts") throw new TypeError("client broken");
      const call: Call = { table, filters: [], orders: [], single: false };
      calls.push(call);
      const b: Record<string, unknown> = {};
      b.select = (columns: string) => {
        call.columns = columns;
        return b;
      };
      for (const method of ["eq", "is", "in", "not", "or", "gte"]) {
        b[method] = (...args: unknown[]) => {
          call.filters.push([method, ...args]);
          return b;
        };
      }
      b.order = (column: string, opts?: { ascending?: boolean }) => {
        call.orders.push([column, opts?.ascending]);
        return b;
      };
      b.limit = (n: number) => {
        call.limit = n;
        return b;
      };
      b.range = () => b;
      b.abortSignal = (signal: AbortSignal) => {
        signals.set(call, signal);
        return b;
      };
      b.maybeSingle = async () => {
        call.single = true;
        return respond(call);
      };
      b.then = (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
        respond(call).then(ok, fail);
      return b;
    },
  };
  return { client: client as unknown as QuizClient, calls, signals };
}

let info: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  info = vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  createClientMock.mockReset();
  createAdminMock.mockReset();
  getDocument.mockReset();
  getCourse.mockReset();
});

const logged = () => info.mock.calls.map((args: unknown[]) => JSON.parse(String(args[0])));

describe("listCourseQuizHistory (decision 12)", () => {
  it("exactly the verified read: finished attempts of the Course, finished_at desc, id desc, limit 20, the Document's name embedded", async () => {
    const { client, calls } = fakeClient({
      list: [
        { id: "a3", document_id: DOC, finished_at: "2026-11-27T10:00:00+00:00", score: 2, total: 2, weak_point_count_after: 0, documents: { file_name: "b.pdf" } },
        { id: "a2", document_id: null, finished_at: "2026-11-26T10:00:00+00:00", score: 3, total: 5, weak_point_count_after: 2, documents: null },
        { id: "a1", document_id: DOC, finished_at: "2026-11-25T10:00:00+00:00", score: null, total: null, weak_point_count_after: 5, documents: { file_name: "b.pdf" } },
      ],
    });
    const rows = await listCourseQuizHistory(client, COURSE);
    expect(calls).toEqual([
      {
        table: "quiz_attempts",
        columns: "id, document_id, finished_at, score, total, weak_point_count_after, documents(file_name)",
        filters: [
          ["eq", "course_id", COURSE],
          ["not", "finished_at", "is", null],
        ],
        orders: [
          ["finished_at", false],
          ["id", false],
        ],
        limit: 20,
        single: false,
      },
    ]);
    expect(QUIZ_HISTORY_LIMIT).toBe(20);
    expect(rows).toEqual([
      { id: "a3", documentId: DOC, documentName: "b.pdf", finishedAt: "2026-11-27T10:00:00+00:00", score: 2, total: 2, weakPointCountAfter: 0 },
      { id: "a2", documentId: null, documentName: null, finishedAt: "2026-11-26T10:00:00+00:00", score: 3, total: 5, weakPointCountAfter: 2 },
      { id: "a1", documentId: DOC, documentName: "b.pdf", finishedAt: "2026-11-25T10:00:00+00:00", score: 0, total: 0, weakPointCountAfter: 5 },
    ]);
  });

  it("no finished attempt: an empty list; a database error throws with its code", async () => {
    expect(await listCourseQuizHistory(fakeClient({ list: [] }).client, COURSE)).toEqual([]);
    await expect(listCourseQuizHistory(fakeClient({ listError: "57014" }).client, COURSE)).rejects.toThrow(
      "listCourseQuizHistory failed: 57014",
    );
  });
});

describe("getPreviousWeakPointCount (decision 13)", () => {
  it("the own row, then the closest finished attempt before it by (finished_at, id) in the same Course, with the timestamp quoted", async () => {
    const { client, calls } = fakeClient({ list: [{ id: "a0", weak_point_count_after: 7 }] });
    expect(await getPreviousWeakPointCount(client, ATTEMPT)).toBe(7);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({
      table: "quiz_attempts",
      columns: "id, course_id, finished_at",
      filters: [["eq", "id", ATTEMPT]],
      orders: [],
      limit: undefined,
      single: true,
    });
    const at = `"${FINISHED_AT}"`;
    expect(calls[1]).toEqual({
      table: "quiz_attempts",
      columns: "id, weak_point_count_after",
      filters: [
        ["eq", "course_id", COURSE],
        ["not", "finished_at", "is", null],
        ["or", `finished_at.lt.${at},and(finished_at.eq.${at},id.lt.${ATTEMPT})`],
      ],
      orders: [
        ["finished_at", false],
        ["id", false],
      ],
      limit: 1,
      single: false,
    });
  });

  it("the first finished attempt (no row before it): null", async () => {
    expect(await getPreviousWeakPointCount(fakeClient({ list: [] }).client, ATTEMPT)).toBeNull();
  });

  it("a missing (or another student's, RLS) or unfinished attempt: null without the second read", async () => {
    const missing = fakeClient({ own: null });
    expect(await getPreviousWeakPointCount(missing.client, ATTEMPT)).toBeNull();
    expect(missing.calls).toHaveLength(1);
    const open = fakeClient({ own: { ...OWN_ROW, finished_at: null } });
    expect(await getPreviousWeakPointCount(open.client, ATTEMPT)).toBeNull();
    expect(open.calls).toHaveLength(1);
  });

  it("a failed read throws; previousWeakPointCountOrNull gives null and logs ids and the SQLSTATE only", async () => {
    await expect(getPreviousWeakPointCount(fakeClient({ ownError: "57014" }).client, ATTEMPT)).rejects.toThrow(
      "getPreviousWeakPointCount failed: 57014",
    );
    await expect(getPreviousWeakPointCount(fakeClient({ listError: "08006" }).client, ATTEMPT)).rejects.toThrow(
      "getPreviousWeakPointCount failed: 08006",
    );
    expect(
      await previousWeakPointCountOrNull(fakeClient({ listError: "08006" }).client, ATTEMPT, { userId: USER }),
    ).toBeNull();
    expect(logged()).toEqual([
      { event: "quiz_previous_count_failed", userId: USER, attemptId: ATTEMPT, code: "08006" },
    ]);
  });
});

// ---- The actions (decision 14). ----

const MC_RESULT = {
  verdict: "correct",
  chosenOption: 2,
  correctOption: 2,
  explanation: "Fordi.",
  sourcePages: [1],
  unverifiedReason: null,
  alreadyAnswered: false,
  finished: true,
  score: 3,
  total: 5,
  weakPointCountAfter: 2,
};

const SHORT_RESULT = {
  alreadyAnswered: false,
  alreadySkipped: true,
  verdict: null,
  feedback: null,
  answerText: null,
  sourcePages: null,
  unverifiedReason: null,
  finished: true,
  score: 1,
  total: 1,
  weakPointCountAfter: 0,
};

/** The admin client for the short-answer actions: only the RPCs, no table reads. */
function adminWith(result: unknown) {
  return {
    from: () => {
      throw new Error("the admin client must not read quiz_attempts");
    },
    rpc: async () => ({ data: result, error: null }),
  };
}

describe("answerQuestion: previousWeakPointCount (decision 14)", () => {
  it("finished with a previous attempt: X from the user-session read", async () => {
    const { client, calls } = fakeClient({ rpcData: MC_RESULT, list: [{ id: "a0", weak_point_count_after: 7 }] });
    createClientMock.mockResolvedValue(client);
    const result = await answerQuestion(ATTEMPT, QUESTION, 2);
    expect(result).toMatchObject({ ok: true, data: { finished: true, weakPointCountAfter: 2, previousWeakPointCount: 7 } });
    expect(calls.map((c) => c.table)).toEqual(["quiz_attempts", "quiz_attempts"]);
    expect(info).not.toHaveBeenCalled();
  });

  it("finished, the first attempt in the Course: null", async () => {
    const { client } = fakeClient({ rpcData: MC_RESULT, list: [] });
    createClientMock.mockResolvedValue(client);
    expect(await answerQuestion(ATTEMPT, QUESTION, 2)).toMatchObject({
      ok: true,
      data: { finished: true, previousWeakPointCount: null },
    });
  });

  it("finished, the read fails: the answer still succeeds with null, and the failure is logged", async () => {
    const { client } = fakeClient({ rpcData: MC_RESULT, listError: "57014" });
    createClientMock.mockResolvedValue(client);
    expect(await answerQuestion(ATTEMPT, QUESTION, 2)).toMatchObject({
      ok: true,
      data: { finished: true, score: 3, total: 5, previousWeakPointCount: null },
    });
    expect(logged()).toEqual([
      { event: "quiz_previous_count_failed", userId: USER, questionId: QUESTION, attemptId: ATTEMPT, code: "57014" },
    ]);
  });

  it("not finished: no read at all, null", async () => {
    const { client, calls } = fakeClient({ rpcData: { ...MC_RESULT, finished: false, score: null, total: null, weakPointCountAfter: null } });
    createClientMock.mockResolvedValue(client);
    expect(await answerQuestion(ATTEMPT, QUESTION, 2)).toMatchObject({ ok: true, data: { previousWeakPointCount: null } });
    expect(calls).toEqual([]);
  });
});

describe("skipQuestion and submitShortAnswer: previousWeakPointCount (decision 14)", () => {
  it("a skip that finishes: X read with the user's session, never the admin client", async () => {
    const { client, calls } = fakeClient({ list: [{ id: "a0", weak_point_count_after: 4 }] });
    createClientMock.mockResolvedValue(client);
    createAdminMock.mockReturnValue(adminWith({ ...SHORT_RESULT, alreadySkipped: false }));
    expect(await skipQuestion(ATTEMPT, QUESTION)).toMatchObject({
      ok: true,
      data: { finished: true, weakPointCountAfter: 0, previousWeakPointCount: 4 },
    });
    expect(calls.map((c) => c.table)).toEqual(["quiz_attempts", "quiz_attempts"]);
  });

  it("a skip that finishes as the first attempt, or with a failing read: null (logged on failure)", async () => {
    createAdminMock.mockReturnValue(adminWith({ ...SHORT_RESULT, alreadySkipped: false }));
    createClientMock.mockResolvedValue(fakeClient({ list: [] }).client);
    expect(await skipQuestion(ATTEMPT, QUESTION)).toMatchObject({ ok: true, data: { previousWeakPointCount: null } });
    expect(info).not.toHaveBeenCalled();
    createClientMock.mockResolvedValue(fakeClient({ ownError: "57014" }).client);
    expect(await skipQuestion(ATTEMPT, QUESTION)).toMatchObject({ ok: true, data: { finished: true, previousWeakPointCount: null } });
    expect(logged()).toEqual([
      { event: "quiz_previous_count_failed", userId: USER, questionId: QUESTION, attemptId: ATTEMPT, code: "57014" },
    ]);
  });

  it("an unfinished skip reads nothing", async () => {
    const { client, calls } = fakeClient();
    createClientMock.mockResolvedValue(client);
    createAdminMock.mockReturnValue(adminWith({ ...SHORT_RESULT, finished: false, score: null, total: null, weakPointCountAfter: null }));
    expect(await skipQuestion(ATTEMPT, QUESTION)).toMatchObject({ ok: true, data: { previousWeakPointCount: null } });
    expect(calls).toEqual([]);
  });

  it("submitShortAnswer: a replay of a finished attempt's stored skip also carries X", async () => {
    const { client } = fakeClient({ list: [{ id: "a0", weak_point_count_after: 6 }] });
    createClientMock.mockResolvedValue(client);
    createAdminMock.mockReturnValue(adminWith(SHORT_RESULT));
    expect(await submitShortAnswer(ATTEMPT, QUESTION, "Mitt svar")).toMatchObject({
      ok: true,
      data: { alreadySkipped: true, finished: true, previousWeakPointCount: 6 },
    });
  });
});

// ---- The loaders (decision 14: a finished attempt reloaded). ----

const DOCUMENT = { id: DOC, course_id: COURSE, file_name: "algebra.pdf" };
const COURSE_ROW = { id: COURSE, name: "IBE160", created_at: "2026-11-01T10:00:00Z" };

describe("loadQuiz and loadCourseQuiz: previousWeakPointCount", () => {
  it("loadQuiz: a finished attempt gets X; an unfinished one null without the read", async () => {
    getDocument.mockResolvedValue(DOCUMENT);
    const finished = fakeClient({ list: [{ id: "a0", weak_point_count_after: 5 }] });
    const data = await loadQuiz(finished.client, DOC, ATTEMPT);
    expect(data.attempt.weakPointCountAfter).toBe(2);
    expect(data.previousWeakPointCount).toBe(5);
    const open = fakeClient({ own: { ...OWN_ROW, finished_at: null, score: null, total: null, weak_point_count_after: null } });
    expect((await loadQuiz(open.client, DOC, ATTEMPT)).previousWeakPointCount).toBeNull();
    expect(open.calls.filter((c) => c.table === "quiz_attempts")).toHaveLength(1);
  });

  it("loadQuiz: a failed read of X still loads the page, with null, logged", async () => {
    getDocument.mockResolvedValue(DOCUMENT);
    const data = await loadQuiz(fakeClient({ listError: "57014" }).client, DOC, ATTEMPT);
    expect(data.attempt.finishedAt).toBe(FINISHED_AT);
    expect(data.previousWeakPointCount).toBeNull();
    expect(logged()).toEqual([{ event: "quiz_previous_count_failed", attemptId: ATTEMPT, code: "57014" }]);
  });

  it("loadCourseQuiz: the same for a weak-points attempt", async () => {
    getCourse.mockResolvedValue(COURSE_ROW);
    const own = { ...OWN_ROW, document_id: null };
    const finished = await loadCourseQuiz(fakeClient({ own, list: [{ id: "a0", weak_point_count_after: 3 }] }).client, COURSE, ATTEMPT);
    expect(finished.previousWeakPointCount).toBe(3);
    const first = await loadCourseQuiz(fakeClient({ own, list: [] }).client, COURSE, ATTEMPT);
    expect(first.previousWeakPointCount).toBeNull();
    const failed = await loadCourseQuiz(fakeClient({ own, listError: "57014" }).client, COURSE, ATTEMPT);
    expect(failed.previousWeakPointCount).toBeNull();
    expect(failed.attempt.score).toBe(3);
    const open = fakeClient({ own: { ...own, finished_at: null } });
    expect((await loadCourseQuiz(open.client, COURSE, ATTEMPT)).previousWeakPointCount).toBeNull();
    expect(open.calls.filter((c) => c.table === "quiz_attempts")).toHaveLength(1);
  });
});

// ---- Patch round after review pass 1. ----

describe("B3 = E1: both reads of X are aborted after PREVIOUS_COUNT_TIMEOUT_MS", () => {
  it("each query gets its own 3 s AbortSignal", async () => {
    const { client, calls, signals } = fakeClient({ list: [{ id: "a0", weak_point_count_after: 7 }] });
    expect(PREVIOUS_COUNT_TIMEOUT_MS).toBe(3000);
    expect(await getPreviousWeakPointCount(client, ATTEMPT)).toBe(7);
    expect(calls).toHaveLength(2);
    const [own, list] = calls.map((call) => signals.get(call));
    expect(own).toBeInstanceOf(AbortSignal);
    expect(list).toBeInstanceOf(AbortSignal);
    expect(own).not.toBe(list);
    expect(own?.aborted).toBe(false);
  });

  it("a read that hangs is aborted after 3 s and ends as null, logged without a code", async () => {
    const { client } = fakeClient({ hang: true });
    const started = Date.now();
    expect(await previousWeakPointCountOrNull(client, ATTEMPT, { userId: USER })).toBeNull();
    expect(Date.now() - started).toBeGreaterThanOrEqual(PREVIOUS_COUNT_TIMEOUT_MS - 50);
    expect(logged()).toEqual([{ event: "quiz_previous_count_failed", userId: USER, attemptId: ATTEMPT }]);
  }, 10_000);
});

describe("B5: the error code is a typed field", () => {
  it("QuizReadError carries the SQLSTATE; an empty code is no code", async () => {
    const coded = await getPreviousWeakPointCount(fakeClient({ listError: "57014" }).client, ATTEMPT).catch(
      (error: unknown) => error,
    );
    expect(coded).toBeInstanceOf(QuizReadError);
    expect((coded as QuizReadError).code).toBe("57014");
    expect(new QuizReadError("x", "").code).toBeUndefined();
    expect(new QuizReadError("x", undefined).code).toBeUndefined();
  });

  it("a log without a code never says undefined", async () => {
    expect(await previousWeakPointCountOrNull(fakeClient({ broken: "own" }).client, ATTEMPT)).toBeNull();
    expect(await previousWeakPointCountOrNull(fakeClient({ listError: "" }).client, ATTEMPT)).toBeNull();
    const lines = info.mock.calls.map((args: unknown[]) => String(args[0]));
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).not.toContain("undefined");
      expect(JSON.parse(line)).toEqual({ event: "quiz_previous_count_failed", attemptId: ATTEMPT });
    }
  });
});

describe("B4 = E3: listCourseQuizHistoryOrEmpty, the Course page's read", () => {
  it("the rows when the read works", async () => {
    const list = [
      { id: "a1", document_id: null, finished_at: FINISHED_AT, score: 1, total: 2, weak_point_count_after: 1, documents: null },
    ];
    const rows = await listCourseQuizHistoryOrEmpty(fakeClient({ list }).client, COURSE);
    expect(rows.map((row) => row.id)).toEqual(["a1"]);
    expect(info).not.toHaveBeenCalled();
  });

  it("an error result: an empty list (no section) and quiz_history_failed with the Course and the code", async () => {
    expect(await listCourseQuizHistoryOrEmpty(fakeClient({ listError: "57014" }).client, COURSE)).toEqual([]);
    expect(logged()).toEqual([{ event: "quiz_history_failed", courseId: COURSE, code: "57014" }]);
  });

  it("a throw or a rejection: an empty list, logged without a code", async () => {
    expect(await listCourseQuizHistoryOrEmpty(fakeClient({ broken: "from" }).client, COURSE)).toEqual([]);
    expect(await listCourseQuizHistoryOrEmpty(fakeClient({ broken: "list" }).client, COURSE)).toEqual([]);
    expect(logged()).toEqual([
      { event: "quiz_history_failed", courseId: COURSE },
      { event: "quiz_history_failed", courseId: COURSE },
    ]);
  });
});

describe("B6 = E4 = V3: quiz_weak_point_count_missing", () => {
  it("answerQuestion: a finished answer without its count is logged; the result is unchanged", async () => {
    const { client } = fakeClient({ rpcData: { ...MC_RESULT, weakPointCountAfter: null }, list: [] });
    createClientMock.mockResolvedValue(client);
    expect(await answerQuestion(ATTEMPT, QUESTION, 2)).toMatchObject({
      ok: true,
      data: { finished: true, weakPointCountAfter: null, previousWeakPointCount: null },
    });
    expect(logged()).toEqual([
      { event: "quiz_weak_point_count_missing", userId: USER, attemptId: ATTEMPT, questionId: QUESTION },
    ]);
  });

  it("answerQuestion: not logged when unfinished (the count is null until the end)", async () => {
    const rpcData = { ...MC_RESULT, finished: false, score: null, total: null, weakPointCountAfter: null };
    createClientMock.mockResolvedValue(fakeClient({ rpcData }).client);
    await answerQuestion(ATTEMPT, QUESTION, 2);
    expect(info).not.toHaveBeenCalled();
  });

  it("skipQuestion and submitShortAnswer (through withPreviousWeakPointCount)", async () => {
    createClientMock.mockResolvedValue(fakeClient({ list: [] }).client);
    createAdminMock.mockReturnValue(adminWith({ ...SHORT_RESULT, alreadySkipped: false, weakPointCountAfter: null }));
    expect(await skipQuestion(ATTEMPT, QUESTION)).toMatchObject({ ok: true, data: { weakPointCountAfter: null } });
    createAdminMock.mockReturnValue(adminWith({ ...SHORT_RESULT, weakPointCountAfter: null }));
    expect(await submitShortAnswer(ATTEMPT, QUESTION, "Mitt svar")).toMatchObject({ ok: true });
    const missing = { event: "quiz_weak_point_count_missing", userId: USER, attemptId: ATTEMPT, questionId: QUESTION };
    expect(logged()).toEqual([missing, missing]);
  });

  it("both loaders, for a finished attempt only", async () => {
    getDocument.mockResolvedValue(DOCUMENT);
    getCourse.mockResolvedValue(COURSE_ROW);
    const own = { ...OWN_ROW, weak_point_count_after: null };
    await loadQuiz(fakeClient({ own, list: [] }).client, DOC, ATTEMPT);
    await loadCourseQuiz(fakeClient({ own: { ...own, document_id: null }, list: [] }).client, COURSE, ATTEMPT);
    await loadQuiz(fakeClient({ own: { ...own, finished_at: null, score: null, total: null } }).client, DOC, ATTEMPT);
    expect(logged()).toEqual([
      { event: "quiz_weak_point_count_missing", attemptId: ATTEMPT },
      { event: "quiz_weak_point_count_missing", attemptId: ATTEMPT },
    ]);
  });
});

describe("V2: the failure paths of X", () => {
  const FRESH_CONTEXT = { modelAnswer: "Modellsvar.", alreadyAnswered: false, alreadySkipped: false };
  const FINISHED_ANSWER = {
    ...SHORT_RESULT,
    alreadySkipped: false,
    verdict: "correct",
    feedback: "Bra.",
    answerText: "Mitt svar",
    sourcePages: [1],
    weakPointCountAfter: 1,
  };

  /** The admin client of a fresh short answer: the context, then submit_short_answer. */
  function freshAdmin() {
    return {
      from: () => {
        throw new Error("the admin client must not read tables");
      },
      rpc: async (fn: string) => {
        if (fn === "short_answer_context") return { data: FRESH_CONTEXT, error: null };
        if (fn === "submit_short_answer") return { data: FINISHED_ANSWER, error: null };
        throw new Error(`unexpected rpc ${fn}`);
      },
    };
  }

  beforeEach(() => {
    evaluateMock.mockResolvedValue({ ok: true, rows: { verdict: "correct", feedback: "Bra." }, usage: {} });
  });

  it("a fresh submitShortAnswer that finishes: X = 6 from the user-session read", async () => {
    const { client, calls } = fakeClient({ list: [{ id: "a0", weak_point_count_after: 6 }] });
    createClientMock.mockResolvedValue(client);
    createAdminMock.mockReturnValue(freshAdmin());
    expect(await submitShortAnswer(ATTEMPT, QUESTION, "Mitt svar")).toMatchObject({
      ok: true,
      data: { verdict: "correct", finished: true, weakPointCountAfter: 1, previousWeakPointCount: 6 },
    });
    expect(evaluateMock).toHaveBeenCalledTimes(1);
    expect(calls.filter((c) => c.table === "quiz_attempts").map((c) => c.columns)).toEqual([
      OWN_COLUMNS,
      "id, weak_point_count_after",
    ]);
    expect(info).not.toHaveBeenCalled();
  });

  it("a fresh submitShortAnswer that finishes with a failed X read: the answer, X null, logged", async () => {
    createClientMock.mockResolvedValue(fakeClient({ listError: "57014" }).client);
    createAdminMock.mockReturnValue(freshAdmin());
    expect(await submitShortAnswer(ATTEMPT, QUESTION, "Mitt svar")).toMatchObject({
      ok: true,
      data: { verdict: "correct", finished: true, previousWeakPointCount: null },
    });
    expect(logged()).toEqual([
      { event: "quiz_previous_count_failed", userId: USER, questionId: QUESTION, attemptId: ATTEMPT, code: "57014" },
    ]);
  });

  it.each(["from", "own", "list"] as const)(
    "previousWeakPointCountOrNull with a broken client (%s: throws or rejects): null, logged without a code",
    async (broken) => {
      expect(await previousWeakPointCountOrNull(fakeClient({ broken }).client, ATTEMPT, { userId: USER })).toBeNull();
      expect(logged()).toEqual([{ event: "quiz_previous_count_failed", userId: USER, attemptId: ATTEMPT }]);
    },
  );

  it("answerQuestion with a throwing client for X: ok, the stored score, X null", async () => {
    createClientMock.mockResolvedValue(fakeClient({ rpcData: MC_RESULT, broken: "from" }).client);
    expect(await answerQuestion(ATTEMPT, QUESTION, 2)).toMatchObject({
      ok: true,
      data: { finished: true, score: 3, total: 5, weakPointCountAfter: 2, previousWeakPointCount: null },
    });
  });

  it("answerQuestion whose own-row read fails: ok, X null, logged with the code", async () => {
    const { client, calls } = fakeClient({ rpcData: MC_RESULT, ownError: "42501" });
    createClientMock.mockResolvedValue(client);
    expect(await answerQuestion(ATTEMPT, QUESTION, 2)).toMatchObject({
      ok: true,
      data: { finished: true, previousWeakPointCount: null },
    });
    expect(calls).toHaveLength(1);
    expect(logged()).toEqual([
      { event: "quiz_previous_count_failed", userId: USER, questionId: QUESTION, attemptId: ATTEMPT, code: "42501" },
    ]);
  });

  it("loadQuiz with a rejecting X read: the page data, X null", async () => {
    getDocument.mockResolvedValue(DOCUMENT);
    const data = await loadQuiz(fakeClient({ broken: "list" }).client, DOC, ATTEMPT);
    expect(data.document).toEqual(DOCUMENT);
    expect(data.attempt).toEqual({ id: ATTEMPT, finishedAt: FINISHED_AT, score: 3, total: 5, weakPointCountAfter: 2 });
    expect(data.previousWeakPointCount).toBeNull();
    expect(data.answeredIds).toEqual([]);
  });

  it("loadCourseQuiz with a rejecting own-row read: the page data, X null", async () => {
    getCourse.mockResolvedValue(COURSE_ROW);
    const own = { ...OWN_ROW, document_id: null };
    const data = await loadCourseQuiz(fakeClient({ own, broken: "own" }).client, COURSE, ATTEMPT);
    expect(data.course).toEqual(COURSE_ROW);
    expect(data.attempt.score).toBe(3);
    expect(data.previousWeakPointCount).toBeNull();
  });
});
