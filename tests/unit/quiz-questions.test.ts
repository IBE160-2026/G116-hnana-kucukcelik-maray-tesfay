import { describe, expect, it } from "vitest";
import {
  countQuizQuestions,
  listQuizQuestions,
} from "@/features/generation/queries";
import type { GenerationClient } from "@/features/generation/start";

// The quiz's Question reads (features/generation/queries.ts, Story 3.2,
// Decisions 3–5; Story 3.3, Decision 10): listQuizQuestions reads the
// Document's multiple-choice and short-answer Questions in position order
// (a short answer with no options), names only columns that cannot give the
// answer away (no source_pages, unverified_reason, correct_option,
// explanation or model_answer), and gives each Question its job's `lang`
// and badge state (all four badge states possible, the reason always
// null); countQuizQuestions is a head count on id only, over both types.

const DOC = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const JOB_DONE = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const JOB_RUNNING = "2c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

type Call = {
  table: string;
  columns?: string;
  selectOptions?: unknown;
  filters: [string, string, unknown][];
  order: string[];
};

const ROWS = [
  {
    id: "q1",
    generation_job_id: JOB_DONE,
    position: 0,
    question: "Hva er en primærnøkkel?",
    options: ["A", "B", "C", "D"],
    verification_status: "verified",
    edited_by_user: false,
  },
  {
    id: "q2",
    generation_job_id: JOB_DONE,
    position: 2,
    question: "Hva er en fremmednøkkel?",
    options: ["A", "B", "C", "D"],
    verification_status: "unverified",
    edited_by_user: false,
  },
  {
    id: "q3",
    generation_job_id: JOB_DONE,
    position: 3,
    question: "Hva er normalisering?",
    options: ["A", "B", "C", "D"],
    verification_status: "pending",
    edited_by_user: true,
  },
  {
    id: "q4",
    generation_job_id: JOB_RUNNING,
    position: 4,
    question: "What is a view?",
    options: ["A", "B", "C", "D"],
    verification_status: "pending",
    edited_by_user: false,
  },
  {
    id: "q5",
    generation_job_id: JOB_DONE,
    type: "short_answer",
    position: 5,
    question: "Forklar normalisering.",
    options: null,
    verification_status: "verified",
    edited_by_user: false,
  },
];

function fakeClient(options: { rows?: unknown[]; count?: number; error?: boolean } = {}) {
  const calls: Call[] = [];
  const answer = (table: string) => {
    if (options.error) return { data: null, count: null, error: { code: "57014" } };
    if (table === "questions") {
      return { data: options.rows ?? ROWS, count: options.count ?? 0, error: null };
    }
    if (table === "generation_jobs") {
      return {
        data: [
          { id: JOB_DONE, output_language: "nb", status: "completed", heartbeat_at: new Date().toISOString() },
          { id: JOB_RUNNING, output_language: "en", status: "running", heartbeat_at: new Date().toISOString() },
        ],
        error: null,
      };
    }
    return { data: null, error: { code: "unexpected" } };
  };
  const client = {
    from(table: string) {
      const call: Call = { table, filters: [], order: [] };
      calls.push(call);
      const builder: Record<string, unknown> = {};
      builder.select = (columns: string, selectOptions?: unknown) => {
        call.columns = columns;
        call.selectOptions = selectOptions;
        return builder;
      };
      builder.order = (column: string) => {
        call.order.push(column);
        return builder;
      };
      for (const method of ["eq", "in"]) {
        builder[method] = (column: string, value: unknown) => {
          call.filters.push([method, column, value]);
          return builder;
        };
      }
      builder.then = (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
        Promise.resolve(answer(table)).then(ok, fail);
      return builder;
    },
  };
  return { client: client as unknown as GenerationClient, calls };
}

const FORBIDDEN = ["source_pages", "unverified_reason", "correct_option", "explanation", "model_answer", "*"];

describe("listQuizQuestions", () => {
  it("reads the Document's Questions of both types in position order, safe columns only", async () => {
    const { client, calls } = fakeClient();
    await listQuizQuestions(client, DOC);
    const call = calls.find((c) => c.table === "questions")!;
    expect(call.columns?.split(",").map((c) => c.trim())).toEqual([
      "id",
      "generation_job_id",
      "position",
      "type",
      "question",
      "options",
      "verification_status",
      "edited_by_user",
    ]);
    for (const column of FORBIDDEN) expect(call.columns).not.toContain(column);
    expect(call.filters).toEqual([
      ["eq", "document_id", DOC],
      ["in", "type", ["multiple_choice", "short_answer"]],
    ]);
    expect(call.order).toEqual(["position"]);
  });

  it("gives each Question its job's lang and badge state; the reason is always null", async () => {
    const { client } = fakeClient();
    const questions = await listQuizQuestions(client, DOC);
    expect(questions).toEqual([
      {
        id: "q1",
        type: "multiple_choice",
        question: "Hva er en primærnøkkel?",
        options: ["A", "B", "C", "D"],
        lang: "nb",
        verificationStatus: "verified",
        unverifiedReason: null,
        editedByUser: false,
        jobEnded: true,
      },
      expect.objectContaining({ id: "q2", verificationStatus: "unverified", unverifiedReason: null }),
      expect.objectContaining({ id: "q3", verificationStatus: "pending", editedByUser: true, jobEnded: true }),
      expect.objectContaining({ id: "q4", lang: "en", verificationStatus: "pending", jobEnded: false }),
      expect.objectContaining({ id: "q5", type: "short_answer", options: [], verificationStatus: "verified" }),
    ]);
    // The view never carries the answer key or the sources.
    for (const question of questions) {
      expect(Object.keys(question).sort()).toEqual(
        ["editedByUser", "id", "jobEnded", "lang", "options", "question", "type", "unverifiedReason", "verificationStatus"],
      );
    }
  });

  it("no Questions: no job read, an empty list", async () => {
    const { client, calls } = fakeClient({ rows: [] });
    expect(await listQuizQuestions(client, DOC)).toEqual([]);
    expect(calls.map((c) => c.table)).toEqual(["questions"]);
  });

  it("throws on a database error (the page's error boundary handles it)", async () => {
    const { client } = fakeClient({ error: true });
    await expect(listQuizQuestions(client, DOC)).rejects.toThrow("listQuizQuestions failed: 57014");
  });
});

describe("countQuizQuestions", () => {
  it("is a head count on id of the Document's Questions of both types", async () => {
    const { client, calls } = fakeClient({ count: 7 });
    expect(await countQuizQuestions(client, DOC)).toBe(7);
    expect(calls).toEqual([
      {
        table: "questions",
        columns: "id",
        selectOptions: { count: "exact", head: true },
        filters: [
          ["eq", "document_id", DOC],
          ["in", "type", ["multiple_choice", "short_answer"]],
        ],
        order: [],
      },
    ]);
  });

  it("0 for none; throws on a database error", async () => {
    expect(await countQuizQuestions(fakeClient({ count: 0 }).client, DOC)).toBe(0);
    await expect(countQuizQuestions(fakeClient({ error: true }).client, DOC)).rejects.toThrow(
      "countQuizQuestions failed: 57014",
    );
  });
});
