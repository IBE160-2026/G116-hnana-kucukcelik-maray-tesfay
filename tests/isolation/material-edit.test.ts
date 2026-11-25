import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { acknowledgeNoticeWith } from "@/features/account/notice";
import { createCourseWith } from "@/features/courses/mutations";
import { listQuestions } from "@/features/generation/queries";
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
import { answerQuestion } from "@/features/quiz/answer-action";
import { loadQuiz } from "@/features/quiz/load-quiz";
import { MESSAGE_QUESTION_NOT_FOUND } from "@/features/quiz/messages";
import { skipQuestion } from "@/features/quiz/skip-action";
import { markFlashcard } from "@/features/review/mark-actions";
import { MESSAGE_CARD_NOT_FOUND } from "@/features/review/messages";
import { normaliseTerm } from "@/lib/ai/key-concepts";
import {
  MESSAGE_ANSWERED,
  MESSAGE_DUPLICATE,
  MESSAGE_LOAD_FAILED,
  MESSAGE_SAVE_FAILED,
} from "@/features/material/messages";
import type { Database } from "@/lib/supabase/database.types";
import {
  deleteTestUsers,
  signUpRandomUser,
  testAdminClient,
  userClient,
  type TestUser,
} from "../helpers/supabase";

// Isolation test for Story 4.1 + 4.2 (FR28, FR29, AD-3, AD-9, AD-10;
// spec-4 sections 1–2) with two real users on dev:
// - the five RPCs (edit_summary_point, edit_key_concept, edit_flashcard,
//   question_edit_detail, edit_question): ownership both ways, one
//   identical P0002 (code, message, details, hint) for a foreign and an
//   unknown id, anon 42501; trimming of \n, \t and no-break spaces;
//   edited_by_user set while type, source_pages, verification_status and
//   unverified_reason stay; every 22023 case including the length
//   boundaries, the option rules and the other type's fields; 23505 for a
//   duplicate term / Question text (across both Question types, with case,
//   extra and no-break spaces), the own row allowed, flashcards without a
//   duplicate check; 55000 once a Question has an answer, before any field
//   validation, while a skip does not block; hasAnswers.
// - deletes with the user session: own row 1, foreign 0 (row kept), anon
//   42501; the cascades to the answers, skips and review marks; a deleted
//   Question leaves weak_points.
// - the Server Actions with the real RPCs (createClient mocked to return
//   the test user's client) and listQuestions' hasAnswers.
// Rows are set up with the test-only admin client (no Claude call);
// answers go through answer_question with A's own client. Both users are
// deleted at the end, cascading every row this test created.

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
// skipQuestion (V12) calls skip_question with the admin client: the
// test-only admin client stands in for it, as in short-answer.test.ts.
vi.mock("@/lib/supabase/admin", async () => {
  const { testAdminClient } = await import("../helpers/supabase");
  return { createAdminClient: () => testAdminClient() };
});
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

type Client = ReturnType<typeof userClient>;
type Doc = { id: string; courseId: string; jobId: string };

const NBSP = " ";
const created: string[] = [];
let userA: TestUser;
let userB: TestUser;
let docA: Doc;
let docA2: Doc;
let docB: Doc;
let position = 0;

const admin = () => testAdminClient();

async function makeDocument(user: TestUser, courseId?: string): Promise<Doc> {
  let course = courseId;
  if (!course) {
    const result = await createCourseWith(user.client, { name: `IBE160 redigering ${randomUUID().slice(0, 8)}` });
    if (!result.ok) throw new Error(result.error);
    course = result.data.id;
  }
  const id = randomUUID();
  const doc = await admin().from("documents").insert({
    id,
    user_id: user.id,
    course_id: course,
    file_name: "redigering.pdf",
    storage_path: `${user.id}/${id}/doc.pdf`,
    size_bytes: 1000,
    page_count: 5,
    status: "ready",
  });
  if (doc.error) throw new Error(`document insert failed: ${doc.error.code}`);
  const job = await admin()
    .from("generation_jobs")
    .insert({
      user_id: user.id,
      document_id: id,
      status: "completed",
      detail_level: "standard",
      output_language: "nb",
      planned_steps: ["summaries", "key_concepts", "flashcards", "quiz"],
    })
    .select("id")
    .single();
  if (job.error || !job.data) throw new Error(`job insert failed: ${job.error?.code}`);
  return { id, courseId: course, jobId: job.data.id };
}

const owner = (doc: Doc) => (doc === docB ? userB : userA);

/** The fields every material row needs, for `doc`'s owner. */
function base(doc: Doc) {
  return {
    user_id: owner(doc).id,
    document_id: doc.id,
    generation_job_id: doc.jobId,
    source_pages: [2, 4],
    verification_status: "unverified",
    unverified_reason: "Fant ikke dette i kilden.",
  };
}

async function inserted(result: { data: { id: string } | null; error: { code?: string } | null }): Promise<string> {
  if (result.error || !result.data) throw new Error(`insert failed: ${result.error?.code}`);
  return result.data.id;
}

async function addSummary(doc: Doc, text = "Et punkt."): Promise<string> {
  return inserted(
    await admin()
      .from("summary_points")
      .insert({
        ...base(doc),
        section_index: 0,
        section_title: "Del",
        section_first_page: 1,
        section_last_page: 5,
        point_index: position++,
        text,
      })
      .select("id")
      .single(),
  );
}

async function addConcept(doc: Doc, term = `Begrep ${randomUUID().slice(0, 6)}`): Promise<string> {
  return inserted(
    await admin()
      .from("key_concepts")
      .insert({ ...base(doc), position: position++, term, definition: "En forklaring." })
      .select("id")
      .single(),
  );
}

async function addCard(doc: Doc, front = "Forside?"): Promise<string> {
  return inserted(
    await admin()
      .from("flashcards")
      .insert({ ...base(doc), position: position++, front, back: "Bakside." })
      .select("id")
      .single(),
  );
}

async function addQuestion(
  doc: Doc,
  type: "multiple_choice" | "short_answer",
  question = `Spørsmål ${randomUUID().slice(0, 8)}?`,
): Promise<string> {
  const fields =
    type === "multiple_choice"
      ? { options: ["A", "B", "C", "D"], correct_option: 0, explanation: "Fordi A.", model_answer: null }
      : { options: null, correct_option: null, explanation: null, model_answer: "Modellsvar." };
  return inserted(
    await admin()
      .from("questions")
      .insert({ ...base(doc), position: position++, type, question, ...fields })
      .select("id")
      .single(),
  );
}

async function newAttempt(doc: Doc): Promise<string> {
  const { data, error } = await userA.client
    .from("quiz_attempts")
    .insert({ user_id: userA.id, course_id: doc.courseId, document_id: doc.id })
    .select("id")
    .single();
  if (error || !data) throw new Error(`attempt insert failed: ${error?.code}`);
  return data.id;
}

/** A answers a multiple-choice Question (option 1, wrong: A is correct). */
async function answerWrong(doc: Doc, questionId: string): Promise<string> {
  const attempt = await newAttempt(doc);
  const { error } = await userA.client.rpc("answer_question", {
    p_attempt_id: attempt,
    p_question_id: questionId,
    p_chosen_option: 1,
  });
  if (error) throw new Error(`answer_question failed: ${error.code}`);
  return attempt;
}

type Args = Database["public"]["Functions"];
type EditQuestionArgs = {
  p_question?: string | null;
  p_options?: (string | null)[] | null;
  p_correct_option?: number | null;
  p_explanation?: string | null;
  p_model_answer?: string | null;
};

// Valid arguments. The Question text is new on every spread (a getter is
// read when spread), so an earlier edit never makes it a duplicate.
const MC_OK = {
  get p_question() {
    return `Et gyldig spørsmål ${randomUUID()}?`;
  },
  p_options: ["En", "To", "Tre", "Fire"],
  p_correct_option: 2,
  p_explanation: "En forklaring.",
  p_model_answer: null,
};
const SA_OK = {
  get p_question() {
    return `Et gyldig kortsvar ${randomUUID()}?`;
  },
  p_options: null,
  p_correct_option: null,
  p_explanation: null,
  p_model_answer: "Et modellsvar.",
};

function editQuestionRpc(client: Client, id: string, args: EditQuestionArgs) {
  return client.rpc("edit_question", { p_id: id, ...args } as unknown as Args["edit_question"]["Args"]);
}

/** Calls each of the five RPCs on `id` with valid other arguments. */
function callAll(client: Client, ids: { summary: string; concept: string; card: string; question: string }) {
  return Promise.all([
    client.rpc("edit_summary_point", { p_id: ids.summary, p_text: "Ny" }),
    client.rpc("edit_key_concept", { p_id: ids.concept, p_term: `T ${randomUUID()}`, p_definition: "D" }),
    client.rpc("edit_flashcard", { p_id: ids.card, p_front: "F", p_back: "B" }),
    client.rpc("question_edit_detail", { p_id: ids.question }),
    editQuestionRpc(client, ids.question, { ...MC_OK, p_question: `Q ${randomUUID()}?` }),
  ]);
}

const errorOf = (result: { error: { code?: string; message?: string; details?: string; hint?: string } | null }) =>
  result.error
    ? { code: result.error.code, message: result.error.message, details: result.error.details, hint: result.error.hint }
    : null;

const codeOf = (result: { error: { code?: string } | null }) => result.error?.code ?? null;

async function questionRow(id: string) {
  const { data, error } = await admin().from("questions").select("*").eq("id", id).single();
  if (error) throw new Error(`questions read failed: ${error.code}`);
  return data;
}

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  userA = await signUpRandomUser("material-edit");
  created.push(userA.id);
  userB = await signUpRandomUser("material-edit");
  created.push(userB.id);
  for (const user of [userA, userB]) {
    const ack = await acknowledgeNoticeWith(user.client);
    if (!ack.ok) throw new Error(`acknowledge failed: ${ack.error}`);
  }
  docA = await makeDocument(userA);
  docA2 = await makeDocument(userA, docA.courseId);
  docB = await makeDocument(userB);
}, 120_000);

afterAll(async () => {
  vi.restoreAllMocks();
  await deleteTestUsers(created);
  for (const table of ["summary_points", "key_concepts", "flashcards", "questions", "question_answers"] as const) {
    const { data } = await admin().from(table).select("user_id").in("user_id", created);
    expect(data ?? []).toEqual([]);
  }
});

describe("ownership (P0002) and rights", () => {
  it("B gets one identical P0002 for A's rows and for unknown ids, on all five RPCs; A's rows are unchanged", async () => {
    const own = {
      summary: await addSummary(docA, "A sitt punkt."),
      concept: await addConcept(docA),
      card: await addCard(docA),
      question: await addQuestion(docA, "multiple_choice", "A sitt spørsmål?"),
    };
    const unknown = { summary: randomUUID(), concept: randomUUID(), card: randomUUID(), question: randomUUID() };
    const foreign = await callAll(userB.client, own);
    const missing = await callAll(userB.client, unknown);
    for (let i = 0; i < 5; i++) {
      expect(foreign[i].data).toBeNull();
      expect(errorOf(foreign[i])?.code).toBe("P0002");
      expect(errorOf(foreign[i])).toEqual(errorOf(missing[i]));
    }
    expect(errorOf(foreign[0])?.message).toBe("edit_summary_point: not found");
    expect(errorOf(foreign[3])?.message).toBe("question_edit_detail: not found");
    const point = await admin().from("summary_points").select("text, edited_by_user").eq("id", own.summary).single();
    expect(point.data).toEqual({ text: "A sitt punkt.", edited_by_user: false });
    const question = await questionRow(own.question);
    expect(question.question).toBe("A sitt spørsmål?");
    expect(question.edited_by_user).toBe(false);
  });

  it("A gets P0002 for B's rows (the other direction)", async () => {
    const theirs = {
      summary: await addSummary(docB),
      concept: await addConcept(docB),
      card: await addCard(docB),
      question: await addQuestion(docB, "short_answer"),
    };
    for (const result of await callAll(userA.client, theirs)) expect(codeOf(result)).toBe("P0002");
  });

  it("anon cannot execute any of the five (42501)", async () => {
    const anon = userClient();
    const ids = { summary: randomUUID(), concept: randomUUID(), card: randomUUID(), question: randomUUID() };
    for (const result of await callAll(anon, ids)) expect(codeOf(result)).toBe("42501");
  });
});

describe("edit_summary_point", () => {
  it("trims \\n, \\t and no-break spaces, sets edited_by_user, keeps source and verification", async () => {
    const id = await addSummary(docA);
    const { data, error } = await userA.client.rpc("edit_summary_point", {
      p_id: id,
      p_text: `\n\t ${NBSP}Ny tekst${NBSP} \n`,
    });
    expect(error).toBeNull();
    expect(data).toEqual({ id, text: "Ny tekst", editedByUser: true });
    const row = await admin().from("summary_points").select("*").eq("id", id).single();
    expect(row.data).toMatchObject({
      text: "Ny tekst",
      edited_by_user: true,
      source_pages: [2, 4],
      verification_status: "unverified",
      unverified_reason: "Fant ikke dette i kilden.",
    });
  });

  it("length 1–4000 after trimming; empty, blank, null and 4001 are 22023", async () => {
    const id = await addSummary(docA);
    expect(codeOf(await userA.client.rpc("edit_summary_point", { p_id: id, p_text: "x".repeat(4000) }))).toBeNull();
    expect(codeOf(await userA.client.rpc("edit_summary_point", { p_id: id, p_text: ` ${"x".repeat(4000)}\n` }))).toBeNull();
    expect(codeOf(await userA.client.rpc("edit_summary_point", { p_id: id, p_text: "x" }))).toBeNull();
    for (const text of ["", ` \n\t${NBSP}`, "x".repeat(4001), null]) {
      const result = await userA.client.rpc("edit_summary_point", { p_id: id, p_text: text as string });
      expect(codeOf(result), JSON.stringify(text?.length)).toBe("22023");
    }
  });
});

describe("edit_key_concept", () => {
  it("term 1–200 and definition 1–1000; beyond is 22023", async () => {
    const id = await addConcept(docA);
    const call = (term: string, definition: string) =>
      userA.client.rpc("edit_key_concept", { p_id: id, p_term: term, p_definition: definition });
    expect(codeOf(await call("t".repeat(200), "d".repeat(1000)))).toBeNull();
    expect(codeOf(await call("t".repeat(201), "d"))).toBe("22023");
    expect(codeOf(await call("t", "d".repeat(1001)))).toBe("22023");
    expect(codeOf(await call(" \n", "d"))).toBe("22023");
    expect(codeOf(await call("t", "\t"))).toBe("22023");
  });

  it("a duplicate term in the same Document is 23505 (case, extra and no-break spaces); the own row and other Documents are fine", async () => {
    await addConcept(docA, "Primær Nøkkel");
    const id = await addConcept(docA, "Fremmednøkkel");
    for (const term of ["primær nøkkel", "  PRIMÆR   nøkkel ", `Primær${NBSP}${NBSP}Nøkkel`, `\tprimær\nnøkkel`]) {
      const result = await userA.client.rpc("edit_key_concept", { p_id: id, p_term: term, p_definition: "D" });
      expect(codeOf(result), term).toBe("23505");
      expect(result.error?.message).toBe("edit_key_concept: duplicate term");
    }
    // The own row with another casing is allowed.
    const ownCase = await userA.client.rpc("edit_key_concept", { p_id: id, p_term: "FREMMEDNØKKEL", p_definition: "D" });
    expect(ownCase.error).toBeNull();
    expect(ownCase.data).toMatchObject({ term: "FREMMEDNØKKEL", definition: "D", editedByUser: true });
    // The same term in another of A's Documents, or in B's, does not count.
    const other = await addConcept(docA2, "Annen");
    expect(codeOf(await userA.client.rpc("edit_key_concept", { p_id: other, p_term: "Primær Nøkkel", p_definition: "D" }))).toBeNull();
    const b = await addConcept(docB, "B sitt begrep");
    expect(codeOf(await userB.client.rpc("edit_key_concept", { p_id: b, p_term: "primær nøkkel", p_definition: "D" }))).toBeNull();
  });
});

describe("edit_flashcard", () => {
  it("front 1–500, back 1–2000; no duplicate check", async () => {
    await addCard(docA, "Samme forside?");
    const id = await addCard(docA, "Annen forside?");
    const call = (front: string, back: string) =>
      userA.client.rpc("edit_flashcard", { p_id: id, p_front: front, p_back: back });
    expect(codeOf(await call("f".repeat(500), "b".repeat(2000)))).toBeNull();
    expect(codeOf(await call("f".repeat(501), "b"))).toBe("22023");
    expect(codeOf(await call("f", "b".repeat(2001)))).toBe("22023");
    expect(codeOf(await call("", "b"))).toBe("22023");
    const duplicate = await call(" samme forside? ", "B");
    expect(duplicate.error).toBeNull();
    expect(duplicate.data).toEqual({ id, front: "samme forside?", back: "B", editedByUser: true });
  });
});

describe("edit_question and question_edit_detail", () => {
  it("multiple choice: saves the trimmed fields, never type, source or verification; the detail returns the key", async () => {
    const id = await addQuestion(docA, "multiple_choice");
    const { data, error } = await editQuestionRpc(userA.client, id, {
      p_question: `\n${NBSP}Nytt spørsmål?\t`,
      p_options: [" En ", `${NBSP}To`, "Tre\n", "Fire"],
      p_correct_option: 3,
      p_explanation: " Ny forklaring. ",
      p_model_answer: null,
    });
    expect(error).toBeNull();
    expect(data).toEqual({
      id,
      type: "multiple_choice",
      question: "Nytt spørsmål?",
      options: ["En", "To", "Tre", "Fire"],
      correctOption: 3,
      explanation: "Ny forklaring.",
      modelAnswer: null,
      editedByUser: true,
    });
    const row = await questionRow(id);
    expect(row).toMatchObject({
      type: "multiple_choice",
      source_pages: [2, 4],
      verification_status: "unverified",
      unverified_reason: "Fant ikke dette i kilden.",
      edited_by_user: true,
    });
    const detail = await userA.client.rpc("question_edit_detail", { p_id: id });
    expect(detail.data).toEqual({ ...(data as object), hasAnswers: false });
  });

  it("short answer: saves question and model answer; the type stays", async () => {
    const id = await addQuestion(docA, "short_answer");
    const { data, error } = await editQuestionRpc(userA.client, id, { ...SA_OK, p_model_answer: " Nytt modellsvar.\n" });
    expect(error).toBeNull();
    expect(data).toMatchObject({ type: "short_answer", modelAnswer: "Nytt modellsvar.", options: null, correctOption: null });
    expect((await questionRow(id)).type).toBe("short_answer");
  });

  it("multiple choice: every invalid field is 22023", async () => {
    const id = await addQuestion(docA, "multiple_choice");
    const cases: [string, EditQuestionArgs][] = [
      ["question empty", { ...MC_OK, p_question: " \n" }],
      ["question 1001", { ...MC_OK, p_question: "q".repeat(1001) }],
      ["3 options", { ...MC_OK, p_options: ["a", "b", "c"] }],
      ["5 options", { ...MC_OK, p_options: ["a", "b", "c", "d", "e"] }],
      ["options null", { ...MC_OK, p_options: null }],
      ["a null option", { ...MC_OK, p_options: ["a", null, "c", "d"] }],
      ["an empty option", { ...MC_OK, p_options: ["a", `${NBSP} `, "c", "d"] }],
      ["duplicate options", { ...MC_OK, p_options: ["Ja", " ja ", "c", "d"] }],
      ["option 501", { ...MC_OK, p_options: ["o".repeat(501), "b", "c", "d"] }],
      ["correct −1", { ...MC_OK, p_correct_option: -1 }],
      ["correct 4", { ...MC_OK, p_correct_option: 4 }],
      ["correct null", { ...MC_OK, p_correct_option: null }],
      ["explanation empty", { ...MC_OK, p_explanation: "\t" }],
      ["explanation null", { ...MC_OK, p_explanation: null }],
      ["explanation 2001", { ...MC_OK, p_explanation: "e".repeat(2001) }],
      ["a model answer", { ...MC_OK, p_model_answer: "Modellsvar." }],
    ];
    for (const [name, args] of cases) {
      expect(codeOf(await editQuestionRpc(userA.client, id, args)), name).toBe("22023");
    }
    expect((await questionRow(id)).edited_by_user).toBe(false);
    // The boundaries themselves are fine.
    const edge = await editQuestionRpc(userA.client, id, {
      ...MC_OK,
      p_question: "q".repeat(1000),
      p_options: ["o".repeat(500), "b", "c", "d"],
      p_explanation: "e".repeat(2000),
      p_correct_option: 0,
    });
    expect(edge.error).toBeNull();
  });

  it("short answer: every invalid field is 22023, also the multiple-choice fields", async () => {
    const id = await addQuestion(docA, "short_answer");
    const cases: [string, EditQuestionArgs][] = [
      ["model answer empty", { ...SA_OK, p_model_answer: " " }],
      ["model answer null", { ...SA_OK, p_model_answer: null }],
      ["model answer 2001", { ...SA_OK, p_model_answer: "m".repeat(2001) }],
      ["options", { ...SA_OK, p_options: ["a", "b", "c", "d"] }],
      ["correct option", { ...SA_OK, p_correct_option: 0 }],
      ["explanation", { ...SA_OK, p_explanation: "E" }],
    ];
    for (const [name, args] of cases) {
      expect(codeOf(await editQuestionRpc(userA.client, id, args)), name).toBe("22023");
    }
    expect(codeOf(await editQuestionRpc(userA.client, id, { ...SA_OK, p_model_answer: "m".repeat(2000) }))).toBeNull();
  });

  it("a duplicate Question text is 23505 across both types (case, extra and no-break spaces); the own row is fine", async () => {
    await addQuestion(docA, "short_answer", "Hva er en primærnøkkel?");
    const mc = await addQuestion(docA, "multiple_choice", "Noe annet?");
    for (const text of ["hva er en primærnøkkel?", `  HVA  er${NBSP}en\nprimærnøkkel? `]) {
      const result = await editQuestionRpc(userA.client, mc, { ...MC_OK, p_question: text });
      expect(codeOf(result), text).toBe("23505");
      expect(result.error?.message).toBe("edit_question: duplicate question");
    }
    // The other direction: a short answer against a multiple-choice text.
    const sa = await addQuestion(docA, "short_answer", "Tredje?");
    expect(codeOf(await editQuestionRpc(userA.client, sa, { ...SA_OK, p_question: "NOE ANNET?" }))).toBe("23505");
    // The own text with another casing, and the same text in another Document.
    expect(codeOf(await editQuestionRpc(userA.client, mc, { ...MC_OK, p_question: "NOE ANNET?" }))).toBeNull();
    const elsewhere = await addQuestion(docA2, "short_answer");
    expect(codeOf(await editQuestionRpc(userA.client, elsewhere, { ...SA_OK, p_question: "Hva er en primærnøkkel?" }))).toBeNull();
  });

  it("an answered Question is 55000, before any field validation; the detail still works with hasAnswers", async () => {
    const id = await addQuestion(docA, "multiple_choice");
    await answerWrong(docA, id);
    for (const args of [MC_OK, { ...MC_OK, p_question: "" }, { ...MC_OK, p_question: null, p_options: null }]) {
      const result = await editQuestionRpc(userA.client, id, args);
      expect(codeOf(result)).toBe("55000");
      expect(result.error?.message).toBe("edit_question: already answered");
    }
    const detail = await userA.client.rpc("question_edit_detail", { p_id: id });
    expect(detail.error).toBeNull();
    expect(detail.data).toMatchObject({ hasAnswers: true, correctOption: 0, explanation: "Fordi A." });
    // B still gets P0002, never 55000.
    expect(codeOf(await editQuestionRpc(userB.client, id, MC_OK))).toBe("P0002");
  });

  it("a skip does not block editing; hasAnswers stays false", async () => {
    const id = await addQuestion(docA, "short_answer");
    const attempt = await newAttempt(docA);
    const skip = await admin().from("question_skips").insert({ attempt_id: attempt, question_id: id, user_id: userA.id });
    expect(skip.error).toBeNull();
    const detail = await userA.client.rpc("question_edit_detail", { p_id: id });
    expect(detail.data).toMatchObject({ hasAnswers: false, type: "short_answer", modelAnswer: "Modellsvar." });
    expect(codeOf(await editQuestionRpc(userA.client, id, { ...SA_OK, p_question: `Hoppet over ${randomUUID()}?` }))).toBeNull();
  });
});

describe("delete with the user session", () => {
  it("own row: 1 deleted; foreign: 0 and the row is kept; anon: 42501", async () => {
    const tables = ["summary_points", "key_concepts", "flashcards", "questions"] as const;
    const mine = [await addSummary(docA), await addConcept(docA), await addCard(docA), await addQuestion(docA, "short_answer")];
    const theirs = [await addSummary(docB), await addConcept(docB), await addCard(docB), await addQuestion(docB, "short_answer")];
    for (let i = 0; i < tables.length; i++) {
      const table = tables[i];
      const foreign = await userA.client.from(table).delete().eq("id", theirs[i]).select("id");
      expect(foreign.error, table).toBeNull();
      expect(foreign.data, table).toEqual([]);
      expect((await admin().from(table).select("id").eq("id", theirs[i])).data, table).toHaveLength(1);
      const anon = await userClient().from(table).delete().eq("id", mine[i]).select("id");
      expect(anon.error?.code, table).toBe("42501");
      const own = await userA.client.from(table).delete().eq("id", mine[i]).select("id");
      expect(own.error, table).toBeNull();
      expect(own.data, table).toEqual([{ id: mine[i] }]);
      expect((await admin().from(table).select("id").eq("id", mine[i])).data, table).toEqual([]);
    }
  });

  it("deleting a Question removes its answers and skips, and it leaves weak_points", async () => {
    const id = await addQuestion(docA, "multiple_choice");
    await answerWrong(docA, id);
    const attempt = await newAttempt(docA);
    await admin().from("question_skips").insert({ attempt_id: attempt, question_id: id, user_id: userA.id });
    const before = await userA.client.from("weak_points").select("question_id").eq("question_id", id);
    expect(before.data).toEqual([{ question_id: id }]);
    const deleted = await userA.client.from("questions").delete().eq("id", id).select("id");
    expect(deleted.data).toHaveLength(1);
    expect((await admin().from("question_answers").select("question_id").eq("question_id", id)).data).toEqual([]);
    expect((await admin().from("question_skips").select("question_id").eq("question_id", id)).data).toEqual([]);
    expect((await userA.client.from("weak_points").select("question_id").eq("question_id", id)).data).toEqual([]);
  });

  it("deleting a Flashcard removes its review mark", async () => {
    const id = await addCard(docA);
    const mark = await userA.client
      .from("flashcard_marks")
      .upsert({ flashcard_id: id, user_id: userA.id, mark: "knew" }, { onConflict: "flashcard_id" });
    expect(mark.error).toBeNull();
    expect((await admin().from("flashcard_marks").select("id").eq("flashcard_id", id)).data).toHaveLength(1);
    await userA.client.from("flashcards").delete().eq("id", id).select("id");
    expect((await admin().from("flashcard_marks").select("id").eq("flashcard_id", id)).data).toEqual([]);
  });
});

describe("the Server Actions with the real RPCs", () => {
  it("edit: success, duplicate, answered and foreign give the right result", async () => {
    createClientMock.mockResolvedValue(userA.client);
    const point = await addSummary(docA);
    expect(await editSummaryPoint(point, " Lagret via handlingen. ")).toEqual({
      ok: true,
      data: { id: point, text: "Lagret via handlingen.", editedByUser: true },
    });

    await addConcept(docA, "Normalform");
    const concept = await addConcept(docA, "Indeks");
    expect(await editKeyConcept(concept, " normalform ", "D")).toEqual({
      ok: false,
      error: MESSAGE_DUPLICATE,
      code: "duplicate",
    });

    const answered = await addQuestion(docA, "multiple_choice");
    await answerWrong(docA, answered);
    expect(
      await editQuestion(answered, {
        type: "multiple_choice",
        question: "Q?",
        options: ["a", "b", "c", "d"],
        correctOption: 0,
        explanation: "E",
      }),
    ).toEqual({ ok: false, error: MESSAGE_ANSWERED, code: "answered" });

    const theirs = await addSummary(docB);
    expect(await editSummaryPoint(theirs, "Fremmed")).toEqual({ ok: false, error: MESSAGE_SAVE_FAILED });
    expect(await getQuestionEditDetail(await addQuestion(docB, "short_answer"))).toEqual({
      ok: false,
      error: MESSAGE_LOAD_FAILED,
    });
  });

  it("getQuestionEditDetail returns the key with the source pages and the reason", async () => {
    createClientMock.mockResolvedValue(userA.client);
    const id = await addQuestion(docA, "short_answer");
    const result = await getQuestionEditDetail(id);
    expect(result).toMatchObject({
      ok: true,
      data: {
        id,
        type: "short_answer",
        modelAnswer: "Modellsvar.",
        hasAnswers: false,
        sourcePages: [2, 4],
        unverifiedReason: "Fant ikke dette i kilden.",
      },
    });
  });

  it("delete: own ok; foreign is the generic text and the row is kept", async () => {
    createClientMock.mockResolvedValue(userA.client);
    const own = await addCard(docA);
    expect(await deleteFlashcard(own)).toEqual({ ok: true });
    const theirs = await addQuestion(docB, "short_answer");
    expect(await deleteQuestion(theirs)).toEqual({ ok: false, error: MESSAGE_SAVE_FAILED });
    expect((await admin().from("questions").select("id").eq("id", theirs)).data).toHaveLength(1);
  });

  it("listQuestions: hasAnswers per Question, no answer-key, source or reason fields", async () => {
    const doc = await makeDocument(userA, docA.courseId);
    const first = await addQuestion(doc, "multiple_choice", "Første?");
    const second = await addQuestion(doc, "short_answer", "Andre?");
    await answerWrong(doc, first);
    const list = await listQuestions(userA.client, doc.id);
    expect(list.map((q) => [q.id, q.question, q.type, q.hasAnswers])).toEqual([
      [first, "Første?", "multiple_choice", true],
      [second, "Andre?", "short_answer", false],
    ]);
    for (const item of list) {
      expect(Object.keys(item).sort()).toEqual(
        ["editedByUser", "hasAnswers", "id", "jobEnded", "lang", "question", "type", "unverifiedReason", "verificationStatus"].sort(),
      );
      expect(item.unverifiedReason).toBeNull();
    }
    expect(await listQuestions(userB.client, doc.id)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Review patch round (Pass 1 rows V2/V8, V4, V9, V12, B1/E4).

describe("V4: the helpers are closed to authenticated", () => {
  it.each(["_material_trim", "_material_collapse", "_material_normalise"] as const)(
    "%s gives 42501 to an authenticated caller",
    async (name) => {
      const result = await userA.client.rpc(name, { t: " x " });
      expect(codeOf(result)).toBe("42501");
      expect(result.data).toBeNull();
    },
  );
});

/**
 * Every BMP code point JavaScript's /\s/u matches, plus the near misses
 * Postgres' own \s (ICU) treats differently (U+0085, U+001C–U+001F) and
 * the invisible non-spaces U+200B and U+FEFF (U+FEFF is JS whitespace).
 */
const DIFFERENTIAL_CHARS = (() => {
  const chars = new Set<number>();
  for (let cp = 0; cp <= 0xffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    if (/\s/u.test(String.fromCodePoint(cp))) chars.add(cp);
  }
  for (const cp of [0x85, 0x1c, 0x1d, 0x1e, 0x1f, 0x200b, 0xfeff]) chars.add(cp);
  return [...chars].sort((a, b) => a - b);
})();

const hex = (cp: number) => `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
const jsCollapse = (value: string) => value.trim().replace(/\s+/gu, " ");

describe("V2/V8: the corrected helpers agree with JavaScript, through the RPCs", () => {
  it("covers the 25 JS whitespace characters and the near misses", () => {
    expect(DIFFERENTIAL_CHARS.filter((cp) => /\s/u.test(String.fromCodePoint(cp)))).toHaveLength(25);
    expect(DIFFERENTIAL_CHARS).toHaveLength(31);
  });

  it(
    "edit_summary_point stores exactly JS .trim() of `${c}x${c}` for every character",
    async () => {
      const id = await addSummary(docA);
      for (const cp of DIFFERENTIAL_CHARS) {
        const c = String.fromCodePoint(cp);
        const { data, error } = await userA.client.rpc("edit_summary_point", { p_id: id, p_text: `${c}x${c}` });
        expect(error, hex(cp)).toBeNull();
        expect((data as { text: string }).text, hex(cp)).toBe(`${c}x${c}`.trim());
      }
    },
    180_000,
  );

  it(
    "edit_key_concept: 23505 exactly when normaliseTerm says equal; the stored term is JS trim + collapse",
    async () => {
      const doc = await makeDocument(userA, docA.courseId);
      await addConcept(doc, "Celle vegg");
      const target = await addConcept(doc, "Mål");
      for (const cp of DIFFERENTIAL_CHARS) {
        const c = String.fromCodePoint(cp);
        const variants = [`Celle${c}vegg`, `${c}Celle vegg${c}`, `Celle${c}${c} vegg`, `${c}Unik${c}${c}term ${cp}${c}`];
        for (const term of variants) {
          const label = `${hex(cp)} ${JSON.stringify(term)}`;
          const duplicate = normaliseTerm(term) === normaliseTerm("Celle vegg");
          const result = await userA.client.rpc("edit_key_concept", { p_id: target, p_term: term, p_definition: "D" });
          if (duplicate) {
            expect(codeOf(result), label).toBe("23505");
          } else {
            expect(result.error, label).toBeNull();
            expect((result.data as { term: string }).term, label).toBe(jsCollapse(term));
            const stored = await admin().from("key_concepts").select("term").eq("id", target).single();
            expect(stored.data?.term, label).toBe(jsCollapse(term));
          }
        }
      }
    },
    300_000,
  );

  it("Æ/Ø/Å against æ/ø/å is a duplicate (23505) for a term and a Question text", async () => {
    const doc = await makeDocument(userA, docA.courseId);
    await addConcept(doc, "ÆØÅ-begrep");
    const concept = await addConcept(doc, "Annet");
    for (const term of ["æøå-begrep", "æøå-BEGREP", " Æøå-Begrep "]) {
      expect(codeOf(await userA.client.rpc("edit_key_concept", { p_id: concept, p_term: term, p_definition: "D" })), term).toBe(
        "23505",
      );
    }
    await addQuestion(doc, "short_answer", "Hva betyr ÆØÅ?");
    const question = await addQuestion(doc, "short_answer");
    expect(codeOf(await editQuestionRpc(userA.client, question, { ...SA_OK, p_question: "hva betyr æøå?" }))).toBe("23505");
  });
});

describe("V9: the Server Actions with an unknown and a foreign id (real RPC/RLS)", () => {
  it("each delete action: unknown and foreign give the identical generic result; the foreign row stays", async () => {
    createClientMock.mockResolvedValue(userA.client);
    const cases = [
      [deleteSummaryPoint, "summary_points", await addSummary(docB)],
      [deleteKeyConcept, "key_concepts", await addConcept(docB)],
      [deleteFlashcard, "flashcards", await addCard(docB)],
      [deleteQuestion, "questions", await addQuestion(docB, "multiple_choice")],
    ] as const;
    for (const [action, table, foreign] of cases) {
      const unknown = await action(randomUUID());
      const theirs = await action(foreign);
      expect(unknown, table).toEqual({ ok: false, error: MESSAGE_SAVE_FAILED });
      expect(theirs, table).toEqual(unknown);
      expect((await admin().from(table).select("id").eq("id", foreign)).data, table).toEqual([{ id: foreign }]);
    }
  });

  it("each edit action and getQuestionEditDetail: unknown and foreign give the identical generic result; nothing changes", async () => {
    createClientMock.mockResolvedValue(userA.client);
    const summary = await addSummary(docB, "B sitt punkt.");
    const concept = await addConcept(docB);
    const card = await addCard(docB);
    const question = await addQuestion(docB, "short_answer", "B sitt spørsmål?");
    const input = { type: "short_answer" as const, question: "Nytt?", modelAnswer: "M" };
    const pairs = [
      [await editSummaryPoint(randomUUID(), "Ny"), await editSummaryPoint(summary, "Ny")],
      [await editKeyConcept(randomUUID(), "T", "D"), await editKeyConcept(concept, "T", "D")],
      [await editFlashcard(randomUUID(), "F", "B"), await editFlashcard(card, "F", "B")],
      [await editQuestion(randomUUID(), input), await editQuestion(question, input)],
    ];
    for (const [unknown, theirs] of pairs) {
      expect(unknown).toEqual({ ok: false, error: MESSAGE_SAVE_FAILED });
      expect(theirs).toEqual(unknown);
    }
    const detailUnknown = await getQuestionEditDetail(randomUUID());
    expect(detailUnknown).toEqual({ ok: false, error: MESSAGE_LOAD_FAILED });
    expect(await getQuestionEditDetail(question)).toEqual(detailUnknown);
    expect((await admin().from("summary_points").select("text, edited_by_user").eq("id", summary).single()).data).toEqual({
      text: "B sitt punkt.",
      edited_by_user: false,
    });
    expect((await questionRow(question)).question).toBe("B sitt spørsmål?");
  });

  it("editQuestion with a duplicate Question text is «Dette finnes allerede i dokumentet.»", async () => {
    createClientMock.mockResolvedValue(userA.client);
    await addQuestion(docA, "multiple_choice", "Hva er en fremmednøkkel?");
    const id = await addQuestion(docA, "short_answer");
    expect(
      await editQuestion(id, { type: "short_answer", question: "  HVA er en  fremmednøkkel? ", modelAnswer: "M" }),
    ).toEqual({ ok: false, error: "Dette finnes allerede i dokumentet.", code: "duplicate" });
    expect((await questionRow(id)).edited_by_user).toBe(false);
  });
});

describe("B1/E4: listQuestions' hasAnswers stays right beyond max_rows (1000)", () => {
  it(
    "1001 answers on the first Question do not hide the answer on the second",
    async () => {
      const doc = await makeDocument(userA, docA.courseId);
      const many = await addQuestion(doc, "multiple_choice", "Mange svar?");
      const one = await addQuestion(doc, "multiple_choice", "Ett svar?");
      const none = await addQuestion(doc, "short_answer", "Ingen svar?");
      const attempts = Array.from({ length: 1001 }, () => randomUUID());
      const inserted = await admin()
        .from("quiz_attempts")
        .insert(attempts.map((id) => ({ id, user_id: userA.id, course_id: doc.courseId, document_id: doc.id })));
      expect(inserted.error).toBeNull();
      const answers = await admin()
        .from("question_answers")
        .insert(
          attempts.map((attempt) => ({
            attempt_id: attempt,
            question_id: many,
            user_id: userA.id,
            chosen_option: 1,
            verdict: "incorrect",
          })),
        );
      expect(answers.error).toBeNull();
      // Answered last, so a row-per-answer read cut at 1000 would miss it.
      await answerWrong(doc, one);
      const list = await listQuestions(userA.client, doc.id);
      expect(list.map((q) => [q.id, q.hasAnswers])).toEqual([
        [many, true],
        [one, true],
        [none, false],
      ]);
    },
    120_000,
  );
});

describe("V12: deleting during an open quiz or review (decision 13, section 6)", () => {
  it("the last unanswered Question deleted: answer is 'not found', the attempt cannot finish, the score stays", async () => {
    createClientMock.mockResolvedValue(userA.client);
    const doc = await makeDocument(userA, docA.courseId);
    const first = await addQuestion(doc, "multiple_choice");
    const last = await addQuestion(doc, "multiple_choice");
    const attempt = await newAttempt(doc);
    const answered = await answerQuestion(attempt, first, 1);
    expect(answered).toMatchObject({ ok: true, data: { finished: false, score: null } });

    expect(await deleteQuestion(last)).toEqual({ ok: true });

    // The open page's "Svar" on the deleted Question: the reload-class text.
    expect(await answerQuestion(attempt, last, 0)).toEqual({ ok: false, error: MESSAGE_QUESTION_NOT_FOUND });
    // Replaying the answered Question does not finish the attempt either.
    expect(await answerQuestion(attempt, first, 1)).toMatchObject({
      ok: true,
      data: { alreadyAnswered: false, finished: false, score: null, total: null },
    });
    // After a reload (loadQuiz): every remaining Question is handled but
    // the attempt is not finished, which quiz-session.tsx shows as
    // MESSAGE_QUIZ_GONE ("Fant ingen flere spørsmål …") with "Last siden på nytt".
    const quiz = await loadQuiz(userA.client, doc.id, attempt);
    expect(quiz.questions.map((q) => q.id)).toEqual([first]);
    expect(quiz.answeredIds).toEqual([first]);
    expect(quiz.skippedIds).toEqual([]);
    expect(quiz.attempt).toMatchObject({ finishedAt: null, score: null, total: null, weakPointCountAfter: null });
    const row = await admin().from("quiz_attempts").select("finished_at, score, total").eq("id", attempt).single();
    expect(row.data).toEqual({ finished_at: null, score: null, total: null });
  });

  it("a deleted short-answer Question: Hopp over is 'not found' and the attempt stays open", async () => {
    createClientMock.mockResolvedValue(userA.client);
    const doc = await makeDocument(userA, docA.courseId);
    const first = await addQuestion(doc, "multiple_choice");
    const last = await addQuestion(doc, "short_answer");
    const attempt = await newAttempt(doc);
    expect((await answerQuestion(attempt, first, 0)).ok).toBe(true);
    expect(await deleteQuestion(last)).toEqual({ ok: true });
    expect(await skipQuestion(attempt, last)).toEqual({ ok: false, error: MESSAGE_QUESTION_NOT_FOUND });
    const row = await admin().from("quiz_attempts").select("finished_at, score, total").eq("id", attempt).single();
    expect(row.data).toEqual({ finished_at: null, score: null, total: null });
    expect((await admin().from("question_skips").select("question_id").eq("attempt_id", attempt)).data).toEqual([]);
  });

  it("a Flashcard deleted during review: markFlashcard gives the card-not-found text and stores nothing", async () => {
    createClientMock.mockResolvedValue(userA.client);
    const card = await addCard(docA);
    expect(await markFlashcard(card, "knew")).toEqual({ ok: true, data: { flashcardId: card, mark: "knew" } });
    expect(await deleteFlashcard(card)).toEqual({ ok: true });
    expect(await markFlashcard(card, "did_not_know")).toEqual({ ok: false, error: MESSAGE_CARD_NOT_FOUND });
    expect((await admin().from("flashcard_marks").select("id").eq("flashcard_id", card)).data).toEqual([]);
  });
});
