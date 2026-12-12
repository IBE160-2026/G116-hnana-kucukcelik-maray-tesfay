import { afterEach, describe, expect, it, vi } from "vitest";
import { loadQuiz } from "@/features/quiz/load-quiz";
import type { QuizClient } from "@/features/quiz/queries";

// The guard of /documents/[documentId]/quiz/[attemptId] (Story 3.2, I/O
// 29–31, Standardvalg "Innlogging/eierskap/attemptId"): no session →
// redirect("/auth/login"); an unknown, foreign or malformed Document id →
// notFound(); a malformed attemptId → notFound() before any attempt query
// (PostgREST would answer 22P02); an attempt that does not exist, is
// another student's (RLS → no row) or belongs to another Document (the
// query filters on document_id) → notFound(). Otherwise the attempt, the
// Questions of both types (listQuizQuestions, Story 3.3) and the attempt's
// answered and skipped Question ids (reload rebuild). redirect/notFound are mocked to throw.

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
const ATTEMPT = "a0a0a0a0-1111-4222-8333-444455556666";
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

const ATTEMPT_ROW = {
  id: ATTEMPT,
  finished_at: null,
  score: null,
  total: null,
  weak_point_count_after: null,
};

const QUESTION_ROWS = [
  {
    id: "q1",
    generation_job_id: JOB,
    position: 0,
    question: "Første?",
    options: ["a", "b", "c", "d"],
    verification_status: "verified",
    edited_by_user: false,
  },
  {
    id: "q2",
    generation_job_id: JOB,
    position: 1,
    question: "Andre?",
    options: ["a", "b", "c", "d"],
    verification_status: "unverified",
    edited_by_user: false,
  },
];

type Call = { table: string; columns?: string; filters: [string, string, unknown][] };

function fakeClient(options: {
  claims?: boolean;
  document?: typeof DOCUMENT_ROW | null;
  attempt?: Record<string, unknown> | null;
  questions?: typeof QUESTION_ROWS;
  answers?: { question_id: string }[];
  skips?: { question_id: string }[];
}) {
  const calls: Call[] = [];
  const answer = (table: string) => {
    if (table === "documents") return { data: options.document ?? null, error: null };
    if (table === "quiz_attempts") {
      return { data: options.attempt === undefined ? ATTEMPT_ROW : options.attempt, error: null };
    }
    if (table === "questions") return { data: options.questions ?? [], error: null };
    if (table === "question_answers") return { data: options.answers ?? [], error: null };
    if (table === "question_skips") return { data: options.skips ?? [], error: null };
    if (table === "generation_jobs") {
      return {
        data: [{ id: JOB, output_language: "nb", status: "completed", heartbeat_at: "2026-11-16T09:00:00Z" }],
        error: null,
      };
    }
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
      builder.select = (columns: string) => {
        call.columns = columns;
        return builder;
      };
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
  return { client: client as unknown as QuizClient, calls };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("loadQuiz (the quiz route's guard)", () => {
  it("no session → redirect to /auth/login before any read", async () => {
    const { client, calls } = fakeClient({ claims: false, document: DOCUMENT_ROW });
    await expect(loadQuiz(client, DOC, ATTEMPT)).rejects.toThrow("REDIRECT /auth/login");
    expect(calls).toEqual([]);
  });

  it("unknown or foreign Document → notFound(), no attempt read", async () => {
    const { client, calls } = fakeClient({ document: null });
    await expect(loadQuiz(client, DOC, ATTEMPT)).rejects.toThrow("NOT_FOUND");
    expect(calls.map((c) => c.table)).toEqual(["documents"]);
  });

  it("a malformed Document id → notFound() without a read", async () => {
    const { client, calls } = fakeClient({ document: DOCUMENT_ROW });
    await expect(loadQuiz(client, "not-a-uuid", ATTEMPT)).rejects.toThrow("NOT_FOUND");
    expect(calls).toEqual([]);
  });

  it.each(["not-a-uuid", "123", "", "a0a0a0a0-1111-4222-8333-44445555666"])(
    "a malformed attemptId (%j) → notFound() without an attempt query",
    async (attemptId) => {
      const { client, calls } = fakeClient({ document: DOCUMENT_ROW });
      await expect(loadQuiz(client, DOC, attemptId)).rejects.toThrow("NOT_FOUND");
      expect(navigation.notFound).toHaveBeenCalled();
      expect(calls.map((c) => c.table)).toEqual(["documents"]);
    },
  );

  it("an unknown, foreign or other-Document attempt (no row) → notFound(); the query filters on the Document", async () => {
    const { client, calls } = fakeClient({ document: DOCUMENT_ROW, attempt: null });
    await expect(loadQuiz(client, DOC, ATTEMPT)).rejects.toThrow("NOT_FOUND");
    const attemptCall = calls.find((c) => c.table === "quiz_attempts");
    expect(attemptCall?.filters).toEqual([
      ["eq", "id", ATTEMPT],
      ["eq", "document_id", DOC],
    ]);
    expect(calls.some((c) => c.table === "questions" || c.table === "question_answers")).toBe(false);
  });

  it("the owner: the attempt, the Questions without answer key, the answered and the skipped ids", async () => {
    const { client, calls } = fakeClient({
      document: DOCUMENT_ROW,
      questions: QUESTION_ROWS,
      answers: [{ question_id: "q1" }],
      skips: [{ question_id: "q3" }],
    });
    const data = await loadQuiz(client, DOC, ATTEMPT);
    expect(navigation.redirect).not.toHaveBeenCalled();
    expect(navigation.notFound).not.toHaveBeenCalled();
    expect(data.document.id).toBe(DOC);
    expect(data.attempt).toEqual({
      id: ATTEMPT,
      finishedAt: null,
      score: null,
      total: null,
      weakPointCountAfter: null,
    });
    expect(data.questions.map((q) => [q.id, q.verificationStatus, q.unverifiedReason])).toEqual([
      ["q1", "verified", null],
      ["q2", "unverified", null],
    ]);
    expect(data.answeredIds).toEqual(["q1"]);
    const answersCall = calls.find((c) => c.table === "question_answers");
    expect(answersCall?.columns).toBe("question_id");
    expect(answersCall?.filters).toEqual([["eq", "attempt_id", ATTEMPT]]);
    // Story 3.3: skipped Questions count as handled on a reload.
    expect(data.skippedIds).toEqual(["q3"]);
    const skipsCall = calls.find((c) => c.table === "question_skips");
    expect(skipsCall?.columns).toBe("question_id");
    expect(skipsCall?.filters).toEqual([["eq", "attempt_id", ATTEMPT]]);
    // Both types are read (Decision 10).
    const questionsCall = calls.find((c) => c.table === "questions");
    expect(questionsCall?.filters).toContainEqual(["in", "type", ["multiple_choice", "short_answer"]]);
  });

  it("a failed skips read throws (the page's error boundary handles it)", async () => {
    const { client } = fakeClient({ document: DOCUMENT_ROW, questions: QUESTION_ROWS });
    const from = (client as unknown as { from: (t: string) => unknown }).from;
    (client as unknown as { from: (t: string) => unknown }).from = (table: string) =>
      table === "question_skips" ? from("nope") : from(table);
    await expect(loadQuiz(client, DOC, ATTEMPT)).rejects.toThrow("listSkippedQuestionIds failed: unexpected");
  });

  it("a finished attempt carries its stored score", async () => {
    const { client } = fakeClient({
      document: DOCUMENT_ROW,
      attempt: {
        ...ATTEMPT_ROW,
        finished_at: "2026-11-18T10:00:00Z",
        score: 8.5,
        total: 12,
        weak_point_count_after: 4,
      },
    });
    const data = await loadQuiz(client, DOC, ATTEMPT);
    expect(data.attempt).toEqual({
      id: ATTEMPT,
      finishedAt: "2026-11-18T10:00:00Z",
      score: 8.5,
      total: 12,
      weakPointCountAfter: 4,
    });
  });
});
