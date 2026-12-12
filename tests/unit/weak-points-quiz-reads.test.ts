import { describe, expect, it } from "vitest";
import {
  IDS_PER_REQUEST,
  QUIZ_QUESTIONS_BY_IDS_SELECT,
  jobInfos,
  listQuizQuestionsByIds,
} from "@/features/generation/queries";
import type { GenerationClient } from "@/features/generation/start";
import {
  PAGE_SIZE,
  listAllAnsweredQuestionIds,
  listAllSkippedQuestionIds,
  listAttemptQuestionIds,
  readAllPages,
  type QuizClient,
} from "@/features/quiz/queries";

// Story 5.2, spec decision 10: the weak-points quiz's reads are never cut
// by PostgREST's max_rows. readAllPages asks for the next range, starting
// after the rows actually returned, until a page comes back EMPTY (review
// E2/V8: a max_rows below PAGE_SIZE gives short pages that are not the
// last); the membership, answer and skip reads use it in a stable order;
// listQuizQuestionsByIds and jobInfos read in chunks of IDS_PER_REQUEST ids
// (review E5), keep the caller's (snapshot) order and leave out ids without
// a row. Fake clients; the real reads are in
// tests/isolation/weak-points-quiz.test.ts.

/** A table of `total` rows served in ranges, capped at `maxRows` per request. */
function serve(total: number, maxRows = PAGE_SIZE) {
  const ranges: [number, number][] = [];
  const page = async (from: number, to: number) => {
    ranges.push([from, to]);
    const last = Math.min(to, total - 1, from + maxRows - 1);
    return { data: Array.from({ length: Math.max(0, last - from + 1) }, (_, i) => from + i), error: null };
  };
  return { ranges, page };
}

describe("readAllPages", () => {
  it("reads page after page until an empty page, with consecutive ranges", async () => {
    const total = 2 * PAGE_SIZE + 3;
    const { ranges, page } = serve(total);
    const rows = await readAllPages("test", page);
    expect(rows).toEqual(Array.from({ length: total }, (_, i) => i));
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
      [2003, 3002],
    ]);
  });

  it("E2/V8: a server max_rows below PAGE_SIZE (short pages that are not the last) never cuts or skips rows", async () => {
    const { ranges, page } = serve(1234, 500);
    const rows = await readAllPages("test", page);
    expect(rows).toEqual(Array.from({ length: 1234 }, (_, i) => i));
    expect(ranges.map(([from]) => from)).toEqual([0, 500, 1000, 1234]);
  });

  it("an empty table is one request; an exact multiple ends with one empty page; an error throws with its code", async () => {
    const empty = serve(0);
    expect(await readAllPages("test", empty.page)).toEqual([]);
    expect(empty.ranges).toHaveLength(1);
    const full = serve(PAGE_SIZE);
    expect(await readAllPages("test", full.page)).toHaveLength(PAGE_SIZE);
    expect(full.ranges).toHaveLength(2);
    await expect(readAllPages("x", async () => ({ data: null, error: { code: "57014" } }))).rejects.toThrow(
      "x failed: 57014",
    );
  });
});

/** A client that records the builder calls and serves `rows` in ranges. */
function recordingClient(rows: Record<string, unknown>[]) {
  const calls: unknown[][] = [];
  const builder: Record<string, unknown> = {};
  for (const name of ["select", "eq", "order"]) {
    builder[name] = (...args: unknown[]) => {
      calls.push([name, ...args]);
      return builder;
    };
  }
  builder.range = async (from: number, to: number) => {
    calls.push(["range", from, to]);
    return { data: rows.slice(from, to + 1), error: null };
  };
  const client = {
    from: (table: string) => {
      calls.push(["from", table]);
      return builder;
    },
  } as unknown as QuizClient;
  return { client, calls };
}

describe("the paged reads of a weak-points attempt", () => {
  it("listAttemptQuestionIds reads quiz_attempt_questions in position order, ranged, until an empty page", async () => {
    const { client, calls } = recordingClient([
      { question_id: "q2", position: 0 },
      { question_id: "q1", position: 1 },
    ]);
    expect(await listAttemptQuestionIds(client, "attempt")).toEqual(["q2", "q1"]);
    expect(calls).toEqual([
      ["from", "quiz_attempt_questions"],
      ["select", "question_id, position"],
      ["eq", "attempt_id", "attempt"],
      ["order", "position"],
      ["range", 0, 999],
      ["from", "quiz_attempt_questions"],
      ["select", "question_id, position"],
      ["eq", "attempt_id", "attempt"],
      ["order", "position"],
      ["range", 2, 1001],
    ]);
  });

  it.each([
    ["listAllAnsweredQuestionIds", listAllAnsweredQuestionIds, "question_answers"],
    ["listAllSkippedQuestionIds", listAllSkippedQuestionIds, "question_skips"],
  ] as const)("%s reads %s by attempt, ordered by question_id, ranged, every page", async (_name, read, table) => {
    const rows = Array.from({ length: PAGE_SIZE + 1 }, (_, i) => ({ question_id: `q${String(i).padStart(4, "0")}` }));
    const { client, calls } = recordingClient(rows);
    const ids = await read(client, "attempt");
    expect(ids).toHaveLength(PAGE_SIZE + 1);
    expect(ids.at(-1)).toBe(`q${PAGE_SIZE}`);
    const perRequest = [
      ["from", table],
      ["select", "question_id"],
      ["eq", "attempt_id", "attempt"],
      ["order", "question_id"],
    ];
    expect(calls).toEqual([
      ...perRequest,
      ["range", 0, 999],
      ...perRequest,
      ["range", 1000, 1999],
      ...perRequest,
      ["range", 1001, 2000],
    ]);
  });
});

describe("jobInfos (review E5)", () => {
  it("reads the distinct job ids in chunks of IDS_PER_REQUEST", async () => {
    const requests: string[][] = [];
    const client = {
      from(table: string) {
        expect(table).toBe("generation_jobs");
        const builder: Record<string, unknown> = {};
        let ids: string[] = [];
        builder.select = () => builder;
        builder.in = (_column: string, values: string[]) => {
          ids = values;
          requests.push(values);
          return builder;
        };
        builder.then = (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
          Promise.resolve({
            data: ids.map((id) => ({ id, output_language: "en", status: "completed", heartbeat_at: new Date().toISOString() })),
            error: null,
          }).then(ok, fail);
        return builder;
      },
    } as unknown as GenerationClient;
    const jobIds = Array.from({ length: 2 * IDS_PER_REQUEST + 5 }, (_, i) => `job${i}`);
    const infos = await jobInfos(client, [...jobIds, ...jobIds], "test");
    expect(IDS_PER_REQUEST).toBe(100);
    expect(requests.map((chunk) => chunk.length)).toEqual([100, 100, 5]);
    expect(new Set(requests.flat())).toEqual(new Set(jobIds));
    expect(infos.size).toBe(jobIds.length);
    expect(infos.get("job204")).toEqual({ lang: "en", ended: true });
  });
});

describe("listQuizQuestionsByIds", () => {
  function fakeClient(existing: Set<string>) {
    const requests: string[][] = [];
    const client = {
      from(table: string) {
        const builder: Record<string, unknown> = {};
        let ids: string[] = [];
        builder.select = (columns: string) => {
          expect(columns).toBe(QUIZ_QUESTIONS_BY_IDS_SELECT);
          return builder;
        };
        builder.in = (column: string, values: string[]) => {
          if (table === "questions" && column === "id") {
            ids = values;
            requests.push(values);
          }
          return builder;
        };
        builder.then = (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) => {
          const data =
            table === "generation_jobs"
              ? [{ id: "job", output_language: "en", status: "completed", heartbeat_at: new Date().toISOString() }]
              : ids
                  .filter((id) => existing.has(id))
                  .map((id) => ({
                    id,
                    generation_job_id: "job",
                    document_id: `doc-${id}`,
                    type: "multiple_choice",
                    question: `Q ${id}?`,
                    options: ["a", "b", "c", "d"],
                    verification_status: "verified",
                    edited_by_user: false,
                    documents: { id: `doc-${id}`, file_name: `${id}.pdf`, page_count: 4, detected_language: "nb" },
                  }));
          return Promise.resolve({ data, error: null }).then(ok, fail);
        };
        return builder;
      },
    };
    // jobInfos' select takes other columns; let it through.
    const original = client.from;
    client.from = (table: string) => {
      const builder = original(table) as Record<string, unknown>;
      if (table === "generation_jobs") builder.select = () => builder;
      return builder;
    };
    return { client: client as unknown as GenerationClient, requests };
  }

  it("reads in chunks of 100 ids, keeps the given order, drops ids without a row, adds the Document", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `q${249 - i}`);
    const existing = new Set(ids.filter((id) => id !== "q7"));
    const { client, requests } = fakeClient(existing);
    const questions = await listQuizQuestionsByIds(client, ids);
    expect(requests.map((chunk) => chunk.length)).toEqual([100, 100, 50]);
    expect(questions.map((question) => question.id)).toEqual(ids.filter((id) => id !== "q7"));
    expect(questions[0]).toEqual({
      id: "q249",
      type: "multiple_choice",
      question: "Q q249?",
      options: ["a", "b", "c", "d"],
      lang: "en",
      verificationStatus: "verified",
      unverifiedReason: null,
      editedByUser: false,
      jobEnded: true,
      document: { id: "doc-q249", fileName: "q249.pdf", pageCount: 4, detectedLanguage: "nb" },
    });
  });

  it("no ids: no Question request", async () => {
    const { client, requests } = fakeClient(new Set());
    expect(await listQuizQuestionsByIds(client, [])).toEqual([]);
    expect(requests).toEqual([]);
  });
});
