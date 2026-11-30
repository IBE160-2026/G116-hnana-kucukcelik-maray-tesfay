import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COURSE_FLASHCARDS_SELECT,
  IDS_PER_REQUEST,
  countCourseFlashcardsOrZero,
  listCourseFlashcards,
} from "@/features/generation/queries";
import type { GenerationClient } from "@/features/generation/start";
import { loadCourseReview } from "@/features/review/load-course-review";
import { listFlashcardMarks, type ReviewClient } from "@/features/review/queries";
import { initialQueue } from "@/features/review/queue";
import { PAGE_SIZE, readAllPages } from "@/lib/supabase/read-all-pages";
import * as quizQueries from "@/features/quiz/queries";

// Story 5.4 (spec decisions 2, 8, 12, 14, 17–19, 21; scenario matrix rows
// 1, 2, 9, 10, 12, 14, 15) with fake user-session clients:
// - listCourseFlashcards reads the Document ids IDS_PER_REQUEST to a
//   request, each chunk page by page until an EMPTY page in the stable
//   order document_id, position, id, and returns the cards grouped in the
//   Document list's order and position order inside, a Document without
//   cards simply absent, nothing cut (also with a max_rows below
//   PAGE_SIZE); verification and language from jobInfos.
// - countCourseFlashcardsOrZero: the verified head count; a failure is
//   logged and gives 0.
// - listFlashcardMarks: one `in` per IDS_PER_REQUEST card ids (a Document
//   review is still one request).
// - loadCourseReview: getClaims → /auth/login, getCourse → notFound(),
//   then the Documents, the cards and only those cards' marks.
// - readAllPages moved unchanged: features/quiz re-exports the same one.
// The real reads on dev are in tests/isolation/course-review.test.ts.

const navigation = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
}));
vi.mock("next/navigation", () => navigation);

type Row = Record<string, unknown>;

type Call = {
  table: string;
  columns?: string;
  options?: Record<string, unknown>;
  filters: [string, string, unknown][];
  orders: string[];
  descending?: string[];
  range?: [number, number];
  limit?: number;
  /** The keyset cursor of an .or() filter: after (document_id, position). */
  after?: { documentId: string; position: number };
  single?: boolean;
};

/** The cursor filter listCourseFlashcards sends; anything else is a test failure. */
const CURSOR = /^document_id\.gt\.([^,]+),and\(document_id\.eq\.([^,]+),position\.gt\.(-?\d+)\)$/;

const JOB_DONE = "10000000-0000-4000-8000-000000000001";
const JOB_RUNNING = "10000000-0000-4000-8000-000000000002";

/**
 * A fake client over in-memory tables. A select is filtered by its eq/in
 * filters (ignoring dotted embedded filters), sorted by its orders, then
 * cut to its range or limit and to `maxRows` rows per request (PostgREST's
 * max_rows). `fail` makes a table answer with an error. `beforeAnswer`
 * runs before each answer (to change the tables between two pages) and
 * `afterAnswer` may rewrite an answer's rows (a misbehaving server).
 */
function fakeClient(
  tables: Record<string, Row[]>,
  options: {
    claims?: boolean;
    maxRows?: number;
    fail?: Record<string, string>;
    count?: number;
    countAnswer?: { count: number | null; error: { code: string } | null };
    beforeAnswer?: (call: Call) => void;
    afterAnswer?: (call: Call, rows: Row[]) => Row[];
  } = {},
) {
  const calls: Call[] = [];
  const maxRows = options.maxRows ?? PAGE_SIZE;
  const answer = (call: Call) => {
    options.beforeAnswer?.(call);
    const code = options.fail?.[call.table];
    if (code) return { data: null, count: null, error: { code } };
    if (call.options?.head) {
      return options.countAnswer
        ? { data: null, ...options.countAnswer }
        : { data: null, count: options.count ?? 0, error: null };
    }
    let rows = [...(tables[call.table] ?? [])];
    if (call.after) {
      const { documentId, position } = call.after;
      rows = rows.filter(
        (row) =>
          (row.document_id as string) > documentId ||
          (row.document_id === documentId && (row.position as number) > position),
      );
    }
    for (const [method, column, value] of call.filters) {
      if (column.includes(".")) continue;
      rows = rows.filter((row) =>
        method === "eq" ? row[column] === value : (value as unknown[]).includes(row[column]),
      );
    }
    if (call.orders.length > 0) {
      rows.sort((a, b) => {
        for (const column of call.orders) {
          const x = a[column] as string | number;
          const y = b[column] as string | number;
          const sign = call.descending?.includes(column) ? -1 : 1;
          if (x < y) return -sign;
          if (x > y) return sign;
        }
        return 0;
      });
    }
    if (call.range) {
      const [from, to] = call.range;
      rows = rows.slice(from, Math.min(to + 1, from + maxRows));
    }
    if (call.limit !== undefined) rows = rows.slice(0, Math.min(call.limit, maxRows));
    if (options.afterAnswer) rows = options.afterAnswer(call, rows);
    if (call.single) return { data: rows[0] ?? null, error: null };
    return { data: rows, error: null };
  };
  const client = {
    auth: {
      getClaims: async () =>
        options.claims === false
          ? { data: null, error: { name: "AuthSessionMissingError" } }
          : { data: { claims: { sub: "user-1" } }, error: null },
    },
    from(table: string) {
      const call: Call = { table, filters: [], orders: [] };
      calls.push(call);
      const builder: Record<string, unknown> = {};
      builder.select = (columns: string, opts?: Record<string, unknown>) => {
        call.columns = columns;
        call.options = opts;
        return builder;
      };
      for (const method of ["eq", "in"]) {
        builder[method] = (column: string, value: unknown) => {
          call.filters.push([method, column, value]);
          return builder;
        };
      }
      builder.order = (column: string, opts?: { ascending?: boolean }) => {
        call.orders.push(column);
        if (opts?.ascending === false) (call.descending ??= []).push(column);
        return builder;
      };
      builder.range = (from: number, to: number) => {
        call.range = [from, to];
        return builder;
      };
      builder.limit = (count: number) => {
        call.limit = count;
        return builder;
      };
      builder.or = (filter: string) => {
        const match = CURSOR.exec(filter);
        if (!match || match[1] !== match[2]) throw new Error(`unexpected or(): ${filter}`);
        call.after = { documentId: match[1], position: Number(match[3]) };
        return builder;
      };
      builder.maybeSingle = async () => {
        call.single = true;
        return answer(call);
      };
      builder.then = (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
        Promise.resolve(answer(call)).then(ok, fail);
      return builder;
    },
  };
  return { client: client as unknown as GenerationClient & ReviewClient, calls };
}

/** A Document id that sorts by its number (so document_id order ≠ list order). */
const docId = (n: number) => `d0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** `count` cards of a Document, stored in reverse position order. */
function cards(documentId: string, count: number, job = JOB_DONE): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${documentId.slice(-4)}-card-${String(count - 1 - i).padStart(4, "0")}`,
    generation_job_id: job,
    document_id: documentId,
    position: count - 1 - i,
    front: `F ${count - 1 - i}`,
    back: `B ${count - 1 - i}`,
    source_pages: [1],
    verification_status: "verified",
    unverified_reason: null,
    edited_by_user: false,
  }));
}

const JOBS: Row[] = [
  { id: JOB_DONE, output_language: "en", status: "completed", heartbeat_at: new Date().toISOString() },
  { id: JOB_RUNNING, output_language: "nb", status: "running", heartbeat_at: new Date().toISOString() },
];

const logged = () =>
  vi.mocked(console.info).mock.calls.map((args) => JSON.parse(String(args[0])) as Record<string, unknown>);

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("readAllPages moved unchanged (decision 17)", () => {
  it("features/quiz re-exports the shared readAllPages and PAGE_SIZE", () => {
    expect(quizQueries.readAllPages).toBe(readAllPages);
    expect(quizQueries.PAGE_SIZE).toBe(PAGE_SIZE);
    expect(PAGE_SIZE).toBe(1000);
  });
});

describe("listCourseFlashcards (decisions 2, 8, 17)", () => {
  it("groups the cards by the Document list's order and position inside; a Document with 0 cards is skipped silently", async () => {
    // The list (created_at desc): d3, d1, d2, d4; d2 has no cards.
    const list = [docId(3), docId(1), docId(2), docId(4)].map((id) => ({ id }));
    const { client, calls } = fakeClient({
      flashcards: [...cards(docId(1), 3), ...cards(docId(3), 2), ...cards(docId(4), 2, JOB_RUNNING)],
      generation_jobs: JOBS,
    });
    const result = await listCourseFlashcards(client, list);
    expect(result.map((card) => [card.documentId, card.front])).toEqual([
      [docId(3), "F 0"],
      [docId(3), "F 1"],
      [docId(1), "F 0"],
      [docId(1), "F 1"],
      [docId(1), "F 2"],
      [docId(4), "F 0"],
      [docId(4), "F 1"],
    ]);
    expect(result.some((card) => card.documentId === docId(2))).toBe(false);
    // Verification and language from the job (jobInfos), as in listFlashcards.
    expect(result[0]).toMatchObject({ lang: "en", verificationStatus: "verified", jobEnded: true, sourcePages: [1] });
    expect(result.at(-1)).toMatchObject({ lang: "nb", jobEnded: false });
    const reads = calls.filter((call) => call.table === "flashcards");
    expect(reads[0].columns).toBe(COURSE_FLASHCARDS_SELECT);
    expect(reads[0].orders).toEqual(["document_id", "position", "id"]);
    expect(reads[0].filters).toEqual([["in", "document_id", list.map((d) => d.id)]]);
    // One page with rows, then the EMPTY page after the last row read
    // (keyset paging, review F1): no offset, PAGE_SIZE per page.
    expect(reads.map((call) => [call.range, call.limit, call.after])).toEqual([
      [undefined, PAGE_SIZE, undefined],
      [undefined, PAGE_SIZE, { documentId: docId(4), position: 1 }],
    ]);
  });

  it("a Course without Documents: no read at all", async () => {
    const { client, calls } = fakeClient({});
    expect(await listCourseFlashcards(client, [])).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("over IDS_PER_REQUEST Documents and over PAGE_SIZE cards (with max_rows below it): every card, chunked and paged, nothing cut (matrix row 14)", async () => {
    const count = 2 * IDS_PER_REQUEST + 5;
    // The list order is the reverse of the id order.
    const list = Array.from({ length: count }, (_, i) => ({ id: docId(count - i) }));
    const rows = list.flatMap(({ id }, i) => cards(id, i % 3 === 0 ? 0 : 12));
    const { client, calls } = fakeClient({ flashcards: rows, generation_jobs: JOBS }, { maxRows: 500 });
    const result = await listCourseFlashcards(client, list);
    expect(result).toHaveLength(rows.length);
    expect(rows.length).toBeGreaterThan(PAGE_SIZE);
    expect(new Set(result.map((card) => card.id)).size).toBe(rows.length);
    // Grouped in list order, position order inside.
    const order = new Map(list.map(({ id }, i) => [id, i]));
    for (let i = 1; i < result.length; i++) {
      const a = result[i - 1];
      const b = result[i];
      const byDocument = order.get(a.documentId)! - order.get(b.documentId)!;
      expect(byDocument < 0 || (byDocument === 0 && Number(a.front.slice(2)) < Number(b.front.slice(2)))).toBe(true);
    }
    const reads = calls.filter((call) => call.table === "flashcards");
    const chunks = [...new Set(reads.map((call) => JSON.stringify(call.filters[0][2])))].map(
      (chunk) => JSON.parse(chunk) as string[],
    );
    expect(chunks.map((chunk) => chunk.length)).toEqual([IDS_PER_REQUEST, IDS_PER_REQUEST, 5]);
    expect(chunks.flat()).toEqual(list.map(({ id }) => id));
    // Every chunk: pages of max_rows (a short page is not the end), each
    // starting after the last row actually read, then one EMPTY page.
    for (const chunk of chunks) {
      const pages = reads.filter((call) => JSON.stringify(call.filters[0][2]) === JSON.stringify(chunk));
      const total = rows.filter((row) => chunk.includes(row.document_id as string)).length;
      expect(pages).toHaveLength(Math.ceil(total / 500) + 1);
      expect(pages[0].after).toBeUndefined();
      for (const page of pages) {
        expect(page.range).toBeUndefined();
        expect(page.limit).toBe(PAGE_SIZE);
      }
      for (const page of pages.slice(1)) expect(page.after).toBeDefined();
    }
    // jobInfos reads the distinct jobs once.
    expect(calls.filter((call) => call.table === "generation_jobs")).toHaveLength(1);
  });

  it("a database error throws with its code", async () => {
    const { client } = fakeClient({}, { fail: { flashcards: "57014" } });
    await expect(listCourseFlashcards(client, [{ id: docId(1) }])).rejects.toThrow(
      "listCourseFlashcards failed: 57014",
    );
  });
});

describe("listCourseFlashcards: cursor paging under concurrent changes (review F1 = B1 = E1 = V2)", () => {
  // Five Documents of 6 cards; max_rows 10, so the chunk takes several
  // pages. d1 sorts first by document_id. Between page 1 and page 2
  // another tab changes d1, which lies before the page boundary.
  const list = [5, 4, 3, 2, 1].map((n) => ({ id: docId(n) }));
  const start = () => [1, 2, 3, 4, 5].flatMap((n) => cards(docId(n), 6));
  const untouched = (rows: Row[]) =>
    rows.filter((row) => row.document_id !== docId(1)).map((row) => row.id as string);

  /** Runs the read with `change` applied to the table right before page 2. */
  async function readWith(change: (table: Row[]) => void) {
    const table = start();
    const before = untouched(table);
    let flashcardReads = 0;
    const { client } = fakeClient(
      { flashcards: table, generation_jobs: JOBS },
      {
        maxRows: 10,
        beforeAnswer: (call) => {
          if (call.table !== "flashcards") return;
          flashcardReads += 1;
          if (flashcardReads === 2) change(table);
        },
      },
    );
    const ids = (await listCourseFlashcards(client, list)).map((card) => card.id);
    return { ids, before };
  }

  function expectEachUntouchedOnce(ids: string[], before: string[]) {
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of before) expect(ids.filter((other) => other === id), id).toHaveLength(1);
  }

  it("an earlier Document loses rows between pages: no untouched card is skipped", async () => {
    // With an offset, page 2 (offset 10) would start 4 rows too late and
    // skip four of d2's cards.
    const { ids, before } = await readWith((table) => {
      for (let i = table.length - 1; i >= 0; i--) {
        if (table[i].document_id === docId(1) && (table[i].position as number) < 4) table.splice(i, 1);
      }
    });
    expectEachUntouchedOnce(ids, before);
  });

  it("an earlier Document gains rows between pages (regenerated with more cards): no untouched card is read twice", async () => {
    // With an offset, page 2 would start 6 rows too early and repeat d2's cards.
    const { ids, before } = await readWith((table) => {
      for (let i = table.length - 1; i >= 0; i--) if (table[i].document_id === docId(1)) table.splice(i, 1);
      table.push(...cards(docId(1), 12).map((row) => ({ ...row, id: `new-${row.id as string}` })));
    });
    expectEachUntouchedOnce(ids, before);
  });

  it("a page that repeats the last row of the previous page: the card is kept once (dedupe by id)", async () => {
    let flashcardReads = 0;
    let lastOfPage1: Row | undefined;
    const { client } = fakeClient(
      { flashcards: start(), generation_jobs: JOBS },
      {
        maxRows: 10,
        afterAnswer: (call, rows) => {
          if (call.table !== "flashcards") return rows;
          flashcardReads += 1;
          if (flashcardReads === 1) lastOfPage1 = rows.at(-1);
          return flashcardReads === 2 && lastOfPage1 ? [lastOfPage1, ...rows] : rows;
        },
      },
    );
    const ids = (await listCourseFlashcards(client, list)).map((card) => card.id);
    expect(lastOfPage1).toBeDefined();
    expect(ids).toHaveLength(30);
    expect(new Set(ids).size).toBe(30);
    expect(ids.filter((id) => id === lastOfPage1!.id)).toHaveLength(1);
  });
});

describe("countCourseFlashcardsOrZero (decisions 4, 19; matrix row 10)", () => {
  const COURSE = "c0c0c0c0-1111-4222-8333-444455556666";

  it("the verified form: a head count over documents!inner(course_id), filtered on the Course", async () => {
    const { client, calls } = fakeClient({}, { count: 120 });
    expect(await countCourseFlashcardsOrZero(client, COURSE)).toBe(120);
    expect(calls).toEqual([
      {
        table: "flashcards",
        columns: "id, documents!inner(course_id)",
        options: { count: "exact", head: true },
        filters: [["eq", "documents.course_id", COURSE]],
        orders: [],
      },
    ]);
    expect(logged()).toEqual([]);
  });

  it("0 cards → 0 (no button)", async () => {
    const { client } = fakeClient({}, { count: 0 });
    expect(await countCourseFlashcardsOrZero(client, COURSE)).toBe(0);
  });

  it("a database error → 0 and one log line with the Course id and the code, never a throw", async () => {
    const { client } = fakeClient({}, { fail: { flashcards: "57014" } });
    expect(await countCourseFlashcardsOrZero(client, COURSE)).toBe(0);
    expect(logged()).toEqual([{ event: "course_flashcard_count_failed", courseId: COURSE, code: "57014" }]);
  });

  it("no count and no error → 0, nothing logged (review V4)", async () => {
    const { client } = fakeClient({}, { countAnswer: { count: null, error: null } });
    expect(await countCourseFlashcardsOrZero(client, COURSE)).toBe(0);
    expect(logged()).toEqual([]);
  });

  it("a rejected request (not a synchronous throw) → 0 and one log line (review V4)", async () => {
    const builder = {
      select: () => builder,
      eq: () => builder,
      then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
        Promise.reject(new TypeError("fetch failed")).then(ok, fail),
    };
    const client = { from: () => builder } as unknown as GenerationClient;
    expect(await countCourseFlashcardsOrZero(client, COURSE)).toBe(0);
    expect(logged()).toEqual([{ event: "course_flashcard_count_failed", courseId: COURSE }]);
  });

  it("a thrown error that carries a code → the code is logged (review B2)", async () => {
    const client = {
      from: () => {
        throw Object.assign(new Error("boom"), { code: "PGRST301" });
      },
    } as unknown as GenerationClient;
    expect(await countCourseFlashcardsOrZero(client, COURSE)).toBe(0);
    expect(logged()).toEqual([{ event: "course_flashcard_count_failed", courseId: COURSE, code: "PGRST301" }]);
  });

  it("an error answer with an empty code → no code in the log, never 'undefined' (review B2)", async () => {
    const { client } = fakeClient({}, { countAnswer: { count: null, error: { code: "" } } });
    expect(await countCourseFlashcardsOrZero(client, COURSE)).toBe(0);
    const lines = vi.mocked(console.info).mock.calls.map((args) => String(args[0]));
    expect(lines).toEqual([JSON.stringify({ event: "course_flashcard_count_failed", courseId: COURSE })]);
    expect(lines[0]).not.toContain("undefined");
  });

  it("a thrown error (network) → 0 and one log line without a code", async () => {
    const client = {
      from: () => {
        throw new TypeError("fetch failed");
      },
    } as unknown as GenerationClient;
    expect(await countCourseFlashcardsOrZero(client, COURSE)).toBe(0);
    expect(logged()).toEqual([{ event: "course_flashcard_count_failed", courseId: COURSE }]);
  });
});

describe("listFlashcardMarks in chunks (decision 18; matrix row 15)", () => {
  const marksOf = (ids: string[]) =>
    ids.map((id, i) => ({
      flashcard_id: id,
      mark: i % 2 === 0 ? "did_not_know" : "knew",
      marked_at: `2026-11-29T10:${String(i % 60).padStart(2, "0")}:00Z`,
    }));

  it("250 card ids: three `in` reads of 100, 100 and 50 ids, every mark back", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `card-${i}`);
    const { client, calls } = fakeClient({ flashcard_marks: [...marksOf(ids.slice(0, 210)), ...marksOf(["other"])] });
    const marks = await listFlashcardMarks(client, ids);
    expect(marks).toHaveLength(210);
    expect(marks.map((mark) => mark.flashcardId)).toEqual(ids.slice(0, 210));
    expect(calls.map((call) => call.filters.map(([method, column, value]) => [method, column, (value as string[]).length]))).toEqual([
      [["in", "flashcard_id", 100]],
      [["in", "flashcard_id", 100]],
      [["in", "flashcard_id", 50]],
    ]);
    expect(calls.flatMap((call) => call.filters[0][2] as string[])).toEqual(ids);
    for (const call of calls) {
      expect(call.columns).toBe("flashcard_id, mark, marked_at");
      expect(call.range).toBeUndefined();
    }
  });

  it("a Document review (at most 60 cards) is still one read; no ids → no read", async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `card-${i}`);
    const one = fakeClient({ flashcard_marks: marksOf(ids) });
    expect(await listFlashcardMarks(one.client, ids)).toHaveLength(60);
    expect(one.calls).toHaveLength(1);
    expect(one.calls[0].filters).toEqual([["in", "flashcard_id", ids]]);
    const none = fakeClient({});
    expect(await listFlashcardMarks(none.client, [])).toEqual([]);
    expect(none.calls).toEqual([]);
  });

  it("an error in any chunk throws with its code", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `card-${i}`);
    const { client } = fakeClient({}, { fail: { flashcard_marks: "57014" } });
    await expect(listFlashcardMarks(client, ids)).rejects.toThrow("listFlashcardMarks failed: 57014");
  });
});

describe("loadCourseReview (decision 21; matrix row 12)", () => {
  const COURSE = "c0c0c0c0-1111-4222-8333-444455556666";
  const COURSE_ROW = { id: COURSE, name: "IBE160 Databaser", created_at: "2026-11-01T10:00:00Z" };
  const documentRow = (id: string, created: string) => ({
    id,
    course_id: COURSE,
    file_name: `${id.slice(-2)}.pdf`,
    page_count: 3,
    status: "ready",
    created_at: created,
    detected_language: "nb",
  });

  it("no session → redirect to /auth/login before any read", async () => {
    const { client, calls } = fakeClient({ courses: [COURSE_ROW] }, { claims: false });
    await expect(loadCourseReview(client, COURSE)).rejects.toThrow("REDIRECT /auth/login");
    expect(calls).toEqual([]);
  });

  it("an unknown or another student's Course (no row under RLS) → notFound(), nothing else read", async () => {
    const { client, calls } = fakeClient({ courses: [] });
    await expect(loadCourseReview(client, COURSE)).rejects.toThrow("NOT_FOUND");
    expect(navigation.notFound).toHaveBeenCalled();
    expect(calls.map((call) => call.table)).toEqual(["courses"]);
  });

  it("a malformed id → notFound() without a read", async () => {
    const { client, calls } = fakeClient({ courses: [COURSE_ROW] });
    await expect(loadCourseReview(client, "not-a-uuid")).rejects.toThrow("NOT_FOUND");
    expect(calls).toEqual([]);
  });

  it("the owner: the Course, its Documents, the cards in the Course's order and only those cards' marks", async () => {
    // Stored oldest first; listDocuments asks for created_at desc.
    const newer = documentRow(docId(1), "2026-11-20T10:00:00Z");
    const older = documentRow(docId(2), "2026-11-10T10:00:00Z");
    const empty = documentRow(docId(3), "2026-11-05T10:00:00Z");
    const { client, calls } = fakeClient({
      courses: [COURSE_ROW],
      documents: [empty, older, newer],
      flashcards: [...cards(docId(2), 2), ...cards(docId(1), 2)],
      generation_jobs: JOBS,
      flashcard_marks: [
        { flashcard_id: `${docId(2).slice(-4)}-card-0001`, mark: "did_not_know", marked_at: "2026-11-29T10:00:00Z" },
      ],
    });
    const data = await loadCourseReview(client, COURSE);
    expect(navigation.redirect).not.toHaveBeenCalled();
    expect(navigation.notFound).not.toHaveBeenCalled();
    expect(data.course).toEqual(COURSE_ROW);
    expect(data.documents.map((document) => document.id)).toEqual([docId(1), docId(2), docId(3)]);
    expect(data.cards.map((card) => [card.documentId, card.front])).toEqual([
      [docId(1), "F 0"],
      [docId(1), "F 1"],
      [docId(2), "F 0"],
      [docId(2), "F 1"],
    ]);
    expect(data.marks).toEqual([
      { flashcardId: `${docId(2).slice(-4)}-card-0001`, mark: "did_not_know", markedAt: "2026-11-29T10:00:00Z" },
    ]);
    const documentsCall = calls.find((call) => call.table === "documents")!;
    expect(documentsCall.filters).toEqual([["eq", "course_id", COURSE]]);
    const marksCall = calls.find((call) => call.table === "flashcard_marks")!;
    expect(marksCall.filters).toEqual([["in", "flashcard_id", data.cards.map((card) => card.id)]]);
    expect(calls.map((call) => call.table)).toEqual([
      "courses",
      "documents",
      "flashcards",
      "flashcards",
      "generation_jobs",
      "flashcard_marks",
    ]);
  });

  it("a Course without cards: no marks read, empty lists", async () => {
    const { client, calls } = fakeClient({
      courses: [COURSE_ROW],
      documents: [documentRow(docId(1), "2026-11-20T10:00:00Z")],
      flashcards: [],
    });
    const data = await loadCourseReview(client, COURSE);
    expect(data.cards).toEqual([]);
    expect(data.marks).toEqual([]);
    expect(calls.some((call) => call.table === "flashcard_marks")).toBe(false);
  });
});

describe("initialQueue with a Course's card list (review V7, matrix row 2)", () => {
  it("three misses in different Documents: newest marked_at first across Documents, then the rest in the Course's order", () => {
    // The Course's order: d3's cards, then d1's, then d2's.
    const course = ["d3-0", "d3-1", "d3-2", "d1-0", "d1-1", "d1-2", "d2-0", "d2-1"];
    const marks = [
      { flashcardId: "d1-1", mark: "did_not_know" as const, markedAt: "2026-11-29T10:00:00Z" },
      { flashcardId: "d2-0", mark: "did_not_know" as const, markedAt: "2026-11-29T12:00:00Z" },
      { flashcardId: "d3-2", mark: "did_not_know" as const, markedAt: "2026-11-29T11:00:00Z" },
      { flashcardId: "d3-0", mark: "knew" as const, markedAt: "2026-11-29T13:00:00Z" },
    ];
    expect(initialQueue(course, marks)).toEqual([
      "d2-0",
      "d3-2",
      "d1-1",
      "d3-0",
      "d3-1",
      "d1-0",
      "d1-2",
      "d2-1",
    ]);
  });
});
