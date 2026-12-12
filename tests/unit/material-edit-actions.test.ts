import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteFlashcard,
  deleteKeyConcept,
  deleteQuestion,
  deleteSummaryPoint,
} from "@/features/material/delete-actions";
import {
  editFlashcard,
  editKeyConcept,
  editQuestion,
  editSummaryPoint,
  getQuestionEditDetail,
} from "@/features/material/edit-actions";
import {
  MESSAGE_ANSWERED,
  MESSAGE_DUPLICATE,
  MESSAGE_LOAD_FAILED,
  MESSAGE_SAVE_FAILED,
  FIELD_MAX,
  editErrorMessage,
} from "@/features/material/messages";
import {
  BACK_MAX,
  DEFINITION_MAX,
  EXPLANATION_MAX,
  FRONT_MAX,
  MODEL_ANSWER_MAX,
  OPTION_MAX,
  QUESTION_MAX,
  TERM_MAX,
  summaryPointSchema,
} from "@/lib/ai/schemas";

// Story 4.1 + 4.2: the edit and delete Server Actions with a fake
// user-session client. The SQLSTATE mapping of spec-4 section 5 (23505 →
// duplicate, 55000 → answered, everything else → "Kunne ikke lagre. Prøv
// igjen."); invalid ids never reach the database; the RPC's jsonb passes
// zod with unknown keys stripped; the fields of the other Question type go
// as null; the refreshed paths (material page, Document page, Course page
// for Questions only); a delete that removes 0 rows is the generic text;
// getQuestionEditDetail adds the source pages and (only while unverified)
// the reason; never throws; logs ids and codes only, never content.

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const { revalidatePath } = await import("next/cache");

const ID = "5b0f7c39-3d7a-4c43-9e83-1f6a3b5c2d10";
const DOC = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const COURSE = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const USER = "a1b2c3d4-0000-4000-8000-000000000001";
const SECRET = "Hemmelig innhold";

type Result = { data: unknown; error: { code?: string } | null };

type Fake = {
  rpc?: Result;
  /** What select(...).eq("id").maybeSingle() returns per table. */
  rows?: Record<string, Result>;
  deleted?: Result;
  user?: unknown;
};

function fake({ rpc, rows = {}, deleted, user = { id: USER } }: Fake) {
  const rpcFn = vi.fn(async () => rpc ?? { data: null, error: null });
  const selects: { table: string; columns: string }[] = [];
  const deletes: { table: string; eq: unknown[]; select: string }[] = [];
  const from = vi.fn((table: string) => ({
    select: (columns: string) => {
      selects.push({ table, columns });
      return {
        eq: () => ({
          maybeSingle: async () =>
            rows[table] ??
            (table === "documents"
              ? { data: { course_id: COURSE }, error: null }
              : { data: { document_id: DOC }, error: null }),
        }),
      };
    },
    delete: () => ({
      eq: (...eq: unknown[]) => ({
        select: async (select: string) => {
          deletes.push({ table, eq, select });
          return deleted ?? { data: [{ id: ID }], error: null };
        },
      }),
    }),
  }));
  createClientMock.mockResolvedValue({
    auth: {
      getUser: vi.fn(async () => ({ data: { user }, error: user ? null : { name: "AuthSessionMissingError" } })),
    },
    rpc: rpcFn,
    from,
  });
  return { rpc: rpcFn, from, selects, deletes };
}

let info: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  info = vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(revalidatePath).mockReset();
  createClientMock.mockReset();
});

const logged = () => info.mock.calls.map((call: unknown[]) => String(call[0])).join("\n");

describe("editErrorMessage (spec-4 section 5)", () => {
  it.each([
    ["23505", MESSAGE_DUPLICATE],
    ["55000", MESSAGE_ANSWERED],
    ["28000", MESSAGE_SAVE_FAILED],
    ["P0002", MESSAGE_SAVE_FAILED],
    ["22023", MESSAGE_SAVE_FAILED],
    ["42501", MESSAGE_SAVE_FAILED],
    [undefined, MESSAGE_SAVE_FAILED],
  ])("%s → %s", (code, message) => {
    expect(editErrorMessage(code)).toBe(message);
  });

  it("the texts are exactly those of section 5", () => {
    expect(MESSAGE_DUPLICATE).toBe("Dette finnes allerede i dokumentet.");
    expect(MESSAGE_ANSWERED).toBe("Spørsmålet er besvart og kan ikke lenger redigeres.");
    expect(MESSAGE_SAVE_FAILED).toBe("Kunne ikke lagre. Prøv igjen.");
  });
});

describe("FIELD_MAX (review V7)", () => {
  it("equals the spec-4 section 1 table", () => {
    expect(FIELD_MAX).toEqual({
      text: 4000,
      term: 200,
      definition: 1000,
      front: 500,
      back: 2000,
      question: 1000,
      option: 500,
      explanation: 2000,
      modelAnswer: 2000,
    });
  });

  it("equals the generator's limits in lib/ai/schemas.ts", () => {
    expect(FIELD_MAX).toEqual({
      text: summaryPointSchema.shape.text.maxLength,
      term: TERM_MAX,
      definition: DEFINITION_MAX,
      front: FRONT_MAX,
      back: BACK_MAX,
      question: QUESTION_MAX,
      option: OPTION_MAX,
      explanation: EXPLANATION_MAX,
      modelAnswer: MODEL_ANSWER_MAX,
    });
  });
});

describe("the edit actions", () => {
  it("editSummaryPoint calls its RPC, strips unknown keys and refreshes the summary and Document pages", async () => {
    const { rpc } = fake({
      rpc: { data: { id: ID, text: "Ny tekst", editedByUser: true, sourcePages: [1] }, error: null },
    });
    expect(await editSummaryPoint(ID, "  Ny tekst ")).toEqual({
      ok: true,
      data: { id: ID, text: "Ny tekst", editedByUser: true },
    });
    expect(rpc).toHaveBeenCalledWith("edit_summary_point", { p_id: ID, p_text: "  Ny tekst " });
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([
      [`/documents/${DOC}/sammendrag`],
      [`/documents/${DOC}`],
    ]);
  });

  it("editKeyConcept and editFlashcard send their fields and refresh their own page", async () => {
    let { rpc } = fake({ rpc: { data: { id: ID, term: "T", definition: "D", editedByUser: true }, error: null } });
    expect((await editKeyConcept(ID, "T", "D")).ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith("edit_key_concept", { p_id: ID, p_term: "T", p_definition: "D" });
    expect(revalidatePath).toHaveBeenCalledWith(`/documents/${DOC}/nokkelbegreper`);

    ({ rpc } = fake({ rpc: { data: { id: ID, front: "F", back: "B", editedByUser: true }, error: null } }));
    expect((await editFlashcard(ID, "F", "B")).ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith("edit_flashcard", { p_id: ID, p_front: "F", p_back: "B" });
    expect(revalidatePath).toHaveBeenCalledWith(`/documents/${DOC}/flashcards`);
  });

  it.each([
    ["23505", { ok: false, error: MESSAGE_DUPLICATE, code: "duplicate" }],
    ["55000", { ok: false, error: MESSAGE_ANSWERED, code: "answered" }],
    ["P0002", { ok: false, error: MESSAGE_SAVE_FAILED }],
    ["28000", { ok: false, error: MESSAGE_SAVE_FAILED }],
    ["22023", { ok: false, error: MESSAGE_SAVE_FAILED }],
  ])("an RPC error %s gives its text (and code), logs the code and the ids only", async (code, expected) => {
    fake({ rpc: { data: null, error: { code } } });
    expect(await editKeyConcept(ID, SECRET, SECRET)).toEqual(expected);
    expect(logged()).toContain(code);
    expect(logged()).toContain(ID);
    expect(logged()).not.toContain(SECRET);
  });

  it.each(["23505", "28000", "22023"])("an RPC error %s refreshes nothing", async (code) => {
    fake({ rpc: { data: null, error: { code } } });
    await editKeyConcept(ID, "T", "D");
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("E2: P0002 (gone, e.g. deleted in another tab) still refreshes every Document page, same text", async () => {
    const { selects } = fake({ rpc: { data: null, error: { code: "P0002" } } });
    expect(await editFlashcard(ID, "F", "B")).toEqual({ ok: false, error: MESSAGE_SAVE_FAILED });
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([["/documents/[documentId]", "layout"]]);
    expect(selects).toEqual([]);
  });

  it("E3: 55000 refreshes the Question's pages (list, Document, Course)", async () => {
    fake({ rpc: { data: null, error: { code: "55000" } } });
    const result = await editQuestion(ID, { type: "short_answer", question: "Q?", modelAnswer: "M" });
    expect(result).toEqual({ ok: false, error: MESSAGE_ANSWERED, code: "answered" });
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([
      [`/documents/${DOC}/sporsmal`],
      [`/documents/${DOC}`],
      [`/courses/${COURSE}`],
    ]);
  });

  it("an invalid id or a non-string never reaches the database", async () => {
    const { rpc } = fake({});
    expect(await editSummaryPoint("not-a-uuid", "x")).toEqual({ ok: false, error: MESSAGE_SAVE_FAILED });
    expect(await editFlashcard(ID, 1 as unknown as string, "x")).toEqual({ ok: false, error: MESSAGE_SAVE_FAILED });
    expect(await editKeyConcept(ID, "x".repeat(10_001), "x")).toEqual({ ok: false, error: MESSAGE_SAVE_FAILED });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("no user: the generic text without an RPC call", async () => {
    const { rpc } = fake({ user: null });
    expect(await editSummaryPoint(ID, "x")).toEqual({ ok: false, error: MESSAGE_SAVE_FAILED });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("E9: an invalid jsonb after the committed write is the generic text and still refreshes every Document page", async () => {
    fake({ rpc: { data: { id: ID, text: 5 }, error: null } });
    expect(await editSummaryPoint(ID, "x")).toEqual({ ok: false, error: MESSAGE_SAVE_FAILED });
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([["/documents/[documentId]", "layout"]]);
  });

  it("a throwing client is the generic text, never a throw", async () => {
    createClientMock.mockRejectedValue(new Error("network"));
    expect(await editFlashcard(ID, "F", "B")).toEqual({ ok: false, error: MESSAGE_SAVE_FAILED });
  });

  it("editQuestion (multiple choice) sends null for the short-answer field and refreshes the Course page too", async () => {
    const data = {
      id: ID,
      type: "multiple_choice",
      question: "Q?",
      options: ["a", "b", "c", "d"],
      correctOption: 2,
      explanation: "E",
      modelAnswer: null,
      editedByUser: true,
    };
    const { rpc } = fake({ rpc: { data, error: null } });
    const result = await editQuestion(ID, {
      type: "multiple_choice",
      question: "Q?",
      options: ["a", "b", "c", "d"],
      correctOption: 2,
      explanation: "E",
    });
    expect(result).toEqual({ ok: true, data });
    expect(rpc).toHaveBeenCalledWith("edit_question", {
      p_id: ID,
      p_question: "Q?",
      p_options: ["a", "b", "c", "d"],
      p_correct_option: 2,
      p_explanation: "E",
      p_model_answer: null,
    });
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([
      [`/documents/${DOC}/sporsmal`],
      [`/documents/${DOC}`],
      [`/courses/${COURSE}`],
    ]);
  });

  it("editQuestion (short answer) sends null for the multiple-choice fields", async () => {
    const { rpc } = fake({
      rpc: {
        data: {
          id: ID,
          type: "short_answer",
          question: "Q?",
          options: null,
          correctOption: null,
          explanation: null,
          modelAnswer: "M",
          editedByUser: true,
        },
        error: null,
      },
    });
    expect((await editQuestion(ID, { type: "short_answer", question: "Q?", modelAnswer: "M" })).ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith("edit_question", {
      p_id: ID,
      p_question: "Q?",
      p_options: null,
      p_correct_option: null,
      p_explanation: null,
      p_model_answer: "M",
    });
  });

  it("editQuestion refuses a malformed input without a call (3 options, correct option 4)", async () => {
    const { rpc } = fake({});
    const base = { type: "multiple_choice" as const, question: "Q", explanation: "E" };
    expect((await editQuestion(ID, { ...base, options: ["a", "b", "c"], correctOption: 0 })).ok).toBe(false);
    expect((await editQuestion(ID, { ...base, options: ["a", "b", "c", "d"], correctOption: 4 })).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("when the place cannot be read after a save, every Document page is refreshed instead", async () => {
    fake({
      rpc: { data: { id: ID, text: "x", editedByUser: true }, error: null },
      rows: { summary_points: { data: null, error: { code: "57014" } } },
    });
    expect((await editSummaryPoint(ID, "x")).ok).toBe(true);
    expect(revalidatePath).toHaveBeenCalledWith("/documents/[documentId]", "layout");
  });
});

describe("getQuestionEditDetail", () => {
  const detail = {
    id: ID,
    type: "multiple_choice",
    question: "Q?",
    options: ["a", "b", "c", "d"],
    correctOption: 1,
    explanation: "E",
    modelAnswer: null,
    editedByUser: false,
    hasAnswers: false,
  };

  it("adds the source pages and the reason while unverified; reads only those columns", async () => {
    const { rpc, selects } = fake({
      rpc: { data: { ...detail, extra: "x" }, error: null },
      rows: {
        questions: {
          data: { source_pages: [3, 1], verification_status: "unverified", unverified_reason: "Fant ikke dette." },
          error: null,
        },
      },
    });
    expect(await getQuestionEditDetail(ID)).toEqual({
      ok: true,
      data: { ...detail, sourcePages: [3, 1], unverifiedReason: "Fant ikke dette." },
    });
    expect(rpc).toHaveBeenCalledWith("question_edit_detail", { p_id: ID });
    expect(selects).toEqual([{ table: "questions", columns: "source_pages, verification_status, unverified_reason" }]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("no reason unless unverified", async () => {
    fake({
      rpc: { data: detail, error: null },
      rows: { questions: { data: { source_pages: [1], verification_status: "verified", unverified_reason: "x" }, error: null } },
    });
    const result = await getQuestionEditDetail(ID);
    expect(result.ok && result.data.unverifiedReason).toBeNull();
  });

  it.each(["P0002", "28000"])("%s is the load text", async (code) => {
    fake({ rpc: { data: null, error: { code } } });
    expect(await getQuestionEditDetail(ID)).toEqual({ ok: false, error: MESSAGE_LOAD_FAILED });
  });

  it("an invalid id is refused without a call", async () => {
    const { rpc } = fake({});
    expect(await getQuestionEditDetail("x")).toEqual({ ok: false, error: MESSAGE_LOAD_FAILED });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("the delete actions", () => {
  it.each([
    [deleteSummaryPoint, "summary_points", "sammendrag"],
    [deleteKeyConcept, "key_concepts", "nokkelbegreper"],
    [deleteFlashcard, "flashcards", "flashcards"],
  ] as const)("%o deletes by id with .select('id') and refreshes its pages", async (action, table, route) => {
    const { deletes } = fake({});
    expect(await action(ID)).toEqual({ ok: true });
    expect(deletes).toEqual([{ table, eq: ["id", ID], select: "id" }]);
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([[`/documents/${DOC}/${route}`], [`/documents/${DOC}`]]);
  });

  it("deleteQuestion also refreshes the Course page (Weak Points)", async () => {
    fake({});
    expect(await deleteQuestion(ID)).toEqual({ ok: true });
    expect(revalidatePath).toHaveBeenCalledWith(`/courses/${COURSE}`);
  });

  it("E2: 0 deleted rows (gone meanwhile) is the generic text and still refreshes the item's pages", async () => {
    fake({ deleted: { data: [], error: null } });
    expect(await deleteFlashcard(ID)).toEqual({ ok: false, error: MESSAGE_SAVE_FAILED });
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([[`/documents/${DOC}/flashcards`], [`/documents/${DOC}`]]);
  });

  it("E2: an unknown or foreign row (not visible) is the generic text without a delete; every Document page is refreshed", async () => {
    const { deletes } = fake({ rows: { flashcards: { data: null, error: null } } });
    expect(await deleteFlashcard(ID)).toEqual({ ok: false, error: MESSAGE_SAVE_FAILED });
    expect(deletes).toEqual([]);
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([["/documents/[documentId]", "layout"]]);
  });

  it("a delete error is the generic text and logs the code", async () => {
    fake({ deleted: { data: null, error: { code: "42501" } } });
    expect(await deleteSummaryPoint(ID)).toEqual({ ok: false, error: MESSAGE_SAVE_FAILED });
    expect(logged()).toContain("42501");
  });

  it("an invalid id or no user never deletes", async () => {
    let { from } = fake({});
    expect(await deleteQuestion("x")).toEqual({ ok: false, error: MESSAGE_SAVE_FAILED });
    expect(from).not.toHaveBeenCalled();
    ({ from } = fake({ user: null }));
    expect(await deleteQuestion(ID)).toEqual({ ok: false, error: MESSAGE_SAVE_FAILED });
    expect(from).not.toHaveBeenCalled();
  });
});
