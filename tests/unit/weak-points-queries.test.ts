import { describe, expect, it } from "vitest";
import type { JobInfo } from "@/features/generation";
import {
  EMPTY_WEAK_POINTS,
  MESSAGE_GENERIC,
  MESSAGE_NOT_FOUND,
  MESSAGE_SESSION_GONE,
  detailErrorMessage,
  detailFailureKind,
  weakPointsHeading,
} from "@/features/weak-points/messages";
import {
  WEAK_POINTS_SELECT,
  compareGroups,
  groupWeakPoints,
  listWeakPoints,
  type WeakPointRow,
  type WeakPointsClient,
} from "@/features/weak-points/queries";

// Story 3.4: the Weak Point query (Decision 3: the exact select string, no
// answer-key column), the grouping by the view's document_id, the group
// order of Decision 4 (Intl.Collator("nb") on file_name, then document_id:
// … Z, Æ, Ø, Å, case-insensitive, deterministic for identical names), the
// newest-first order inside a group, the verification fields with jobEnded
// from jobInfos, and the heading / empty-state / error texts.

const COURSE = "0d3b1a52-7f43-4f0e-9b7c-2b6a1f0c9d11";
const JOB_DONE = "job-done";
const JOB_RUNNING = "job-running";

let counter = 0;
function row(
  documentId: string,
  fileName: string,
  answeredAt: string,
  extra: Partial<NonNullable<WeakPointRow["questions"]>> = {},
): WeakPointRow {
  counter += 1;
  return {
    question_id: `q-${counter}`,
    document_id: documentId,
    answered_at: answeredAt,
    verdict: "incorrect",
    questions: {
      question: `Spørsmål ${counter}?`,
      source_pages: [1],
      verification_status: "verified",
      unverified_reason: null,
      edited_by_user: false,
      generation_job_id: JOB_DONE,
      documents: { file_name: fileName },
      ...extra,
    },
  };
}

const jobs = new Map<string, JobInfo>([
  [JOB_DONE, { lang: "nb", ended: true }],
  [JOB_RUNNING, { lang: "en", ended: false }],
]);

describe("the select string (Decision 3)", () => {
  it("is exactly the approved string, with document_id and no answer-key column", () => {
    expect(WEAK_POINTS_SELECT).toBe(
      "question_id, document_id, answered_at, verdict, questions(question, source_pages, verification_status, unverified_reason, edited_by_user, generation_job_id, documents(file_name))",
    );
    expect(WEAK_POINTS_SELECT).not.toMatch(/correct_option|explanation|model_answer/);
  });
});

describe("compareGroups (Decision 4)", () => {
  it("Norwegian order … Z, Æ, Ø, Å, case-insensitive", () => {
    const names = ["Åre.pdf", "b.pdf", "Ære.pdf", "zeta.pdf", "Øst.pdf", "Alfa.pdf", "ære2.pdf"];
    const sorted = names
      .map((fileName, index) => ({ fileName, documentId: `d${index}` }))
      .sort(compareGroups)
      .map((group) => group.fileName);
    expect(sorted).toEqual(["Alfa.pdf", "b.pdf", "zeta.pdf", "Ære.pdf", "ære2.pdf", "Øst.pdf", "Åre.pdf"]);
  });

  it("identical (or case-different) names fall back to document_id", () => {
    const groups = [
      { fileName: "algebra.pdf", documentId: "c" },
      { fileName: "Algebra.pdf", documentId: "a" },
      { fileName: "algebra.pdf", documentId: "b" },
    ];
    expect([...groups].sort(compareGroups).map((group) => group.documentId)).toEqual(["a", "b", "c"]);
  });
});

describe("groupWeakPoints", () => {
  it("groups by document_id (not file_name), sorts groups and points, counts the total", () => {
    const rows = [
      row("doc-2", "algebra.pdf", "2026-11-20T10:00:00+00:00"),
      row("doc-3", "Økonomi.pdf", "2026-11-21T10:00:00+00:00"),
      row("doc-1", "algebra.pdf", "2026-11-19T10:00:00+00:00"),
      row("doc-2", "algebra.pdf", "2026-11-22T10:00:00+00:00"),
    ];
    const data = groupWeakPoints(rows, jobs);
    expect(data.total).toBe(4);
    expect(data.groups.map((group) => [group.documentId, group.fileName, group.points.length])).toEqual([
      ["doc-1", "algebra.pdf", 1],
      ["doc-2", "algebra.pdf", 2],
      ["doc-3", "Økonomi.pdf", 1],
    ]);
    // Newest answered_at first inside a group.
    expect(data.groups[1].points.map((point) => point.answeredAt)).toEqual([
      "2026-11-22T10:00:00+00:00",
      "2026-11-20T10:00:00+00:00",
    ]);
  });

  it("maps the verification fields, jobEnded and the job's language", () => {
    const [unverified, running] = [
      row("doc-1", "a.pdf", "2026-11-22T10:00:00+00:00", {
        verification_status: "unverified",
        unverified_reason: "Ikke støttet av side 1.",
        source_pages: [3, 1],
      }),
      row("doc-1", "a.pdf", "2026-11-21T10:00:00+00:00", {
        verification_status: "pending",
        edited_by_user: true,
        generation_job_id: JOB_RUNNING,
      }),
    ];
    const [first, second] = groupWeakPoints([unverified, running], jobs).groups[0].points;
    expect(first).toMatchObject({
      questionId: unverified.question_id,
      question: unverified.questions!.question,
      sourcePages: [3, 1],
      verdict: "incorrect",
      verificationStatus: "unverified",
      unverifiedReason: "Ikke støttet av side 1.",
      editedByUser: false,
      jobEnded: true,
      lang: "nb",
    });
    expect(second).toMatchObject({
      verificationStatus: "pending",
      editedByUser: true,
      jobEnded: false,
      lang: "en",
    });
  });

  it("leaves out rows without ids, answer time or Question; empty input is total 0", () => {
    const good = row("doc-1", "a.pdf", "2026-11-22T10:00:00+00:00");
    const rows: WeakPointRow[] = [
      good,
      { ...row("doc-1", "a.pdf", "2026-11-22T10:00:00+00:00"), question_id: null },
      { ...row("doc-1", "a.pdf", "2026-11-22T10:00:00+00:00"), document_id: null },
      { ...row("doc-1", "a.pdf", "2026-11-22T10:00:00+00:00"), answered_at: null },
      { ...row("doc-1", "a.pdf", "2026-11-22T10:00:00+00:00"), questions: null },
    ];
    expect(groupWeakPoints(rows, jobs).total).toBe(1);
    expect(groupWeakPoints([], jobs)).toEqual({ total: 0, groups: [] });
  });
});

/** A fake user-session client recording the calls of listWeakPoints. */
function fakeClient(rows: WeakPointRow[], options: { error?: string } = {}) {
  const calls: { table: string; select: string; filters: [string, string, unknown][] }[] = [];
  const client = {
    from(table: string) {
      const call = { table, select: "", filters: [] as [string, string, unknown][] };
      calls.push(call);
      const builder = {
        select(columns: string) {
          call.select = columns;
          return builder;
        },
        eq(column: string, value: unknown) {
          call.filters.push(["eq", column, value]);
          return builder;
        },
        in(column: string, value: unknown) {
          call.filters.push(["in", column, value]);
          return builder;
        },
        order(column: string, value: unknown) {
          call.filters.push(["order", column, value]);
          return builder;
        },
        then(resolve: (value: unknown) => unknown) {
          if (table === "weak_points") {
            return resolve(
              options.error ? { data: null, error: { code: options.error } } : { data: rows, error: null },
            );
          }
          return resolve({
            data: [{ id: JOB_DONE, output_language: "nb", status: "completed", heartbeat_at: new Date().toISOString() }],
            error: null,
          });
        },
      };
      return builder;
    },
  };
  return { client: client as unknown as WeakPointsClient, calls };
}

describe("listWeakPoints", () => {
  it("reads weak_points with the exact select string for the Course, then the jobs once", async () => {
    const { client, calls } = fakeClient([
      row("doc-1", "b.pdf", "2026-11-22T10:00:00+00:00"),
      row("doc-2", "a.pdf", "2026-11-21T10:00:00+00:00"),
    ]);
    const data = await listWeakPoints(client, COURSE);
    expect(calls[0]).toEqual({
      table: "weak_points",
      select: WEAK_POINTS_SELECT,
      filters: [
        ["eq", "course_id", COURSE],
        ["order", "answered_at", { ascending: false }],
      ],
    });
    expect(calls[1]).toMatchObject({ table: "generation_jobs", filters: [["in", "id", [JOB_DONE]]] });
    expect(calls).toHaveLength(2);
    expect(data.groups.map((group) => group.fileName)).toEqual(["a.pdf", "b.pdf"]);
    expect(data.groups[0].points[0].jobEnded).toBe(true);
  });

  it("an invalid Course id reads nothing; a database error throws with the code only", async () => {
    const empty = fakeClient([]);
    expect(await listWeakPoints(empty.client, "not-a-uuid")).toEqual({ total: 0, groups: [] });
    expect(empty.calls).toEqual([]);
    const failing = fakeClient([], { error: "42501" });
    await expect(listWeakPoints(failing.client, COURSE)).rejects.toThrow("listWeakPoints failed: 42501");
  });
});

describe("texts", () => {
  it("heading and empty state (Standardvalg)", () => {
    expect(weakPointsHeading(1)).toBe("1 svakt punkt");
    expect(weakPointsHeading(2)).toBe("2 svake punkter");
    expect(weakPointsHeading(17)).toBe("17 svake punkter");
    expect(EMPTY_WEAK_POINTS).toBe("Ingen svake punkter akkurat nå. Bra jobba!");
  });

  it("error messages by SQLSTATE and what they offer", () => {
    expect(detailErrorMessage("28000")).toBe(MESSAGE_SESSION_GONE);
    expect(detailErrorMessage("P0002")).toBe(MESSAGE_NOT_FOUND);
    expect(detailErrorMessage("42501")).toBe(MESSAGE_GENERIC);
    expect(detailErrorMessage(undefined)).toBe(MESSAGE_GENERIC);
    expect(detailFailureKind(MESSAGE_SESSION_GONE)).toBe("login");
    expect(detailFailureKind(MESSAGE_NOT_FOUND)).toBe("close");
    expect(detailFailureKind(MESSAGE_GENERIC)).toBe("close");
  });
});
