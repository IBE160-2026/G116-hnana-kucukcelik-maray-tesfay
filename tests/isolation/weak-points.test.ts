import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { acknowledgeNoticeWith } from "@/features/account/notice";
import { createCourseWith } from "@/features/courses/mutations";
import { getWeakPointDetail } from "@/features/weak-points/detail-action";
import { MESSAGE_NOT_FOUND, MESSAGE_SESSION_GONE } from "@/features/weak-points/messages";
import { WEAK_POINTS_SELECT, listWeakPoints } from "@/features/weak-points/queries";
import {
  deleteTestUsers,
  signUpRandomUser,
  testAdminClient,
  userClient,
  type TestUser,
} from "../helpers/supabase";

// Isolation test for Story 3.4 (FR26, AD-2, AD-9, I/O 8–16) with two real
// users on dev:
// - weak_point_detail (security definer, auth.uid()): the latest answer
//   with the answer key already shown after it — multiple choice: options,
//   correct option, explanation, the student's choice; short answer: the
//   answer text and feedback, never the model answer; a Question that is no
//   longer a Weak Point still returns its latest answer; P0002 with one
//   identical error (code, message, details, hint; review patch V6) for an
//   unanswered own Question, another user's Question and an unknown id; 42501 for anon (execute is granted to authenticated only).
// - the Server Action getWeakPointDetail with the real RPC: A gets the
//   detail; a client without a session gets "logg inn på nytt"; unknown,
//   foreign and own-unanswered give one identical not-found result (V6).
// - listWeakPoints' nested select (Decision 3): A's groups by document_id,
//   newest first, two Documents with the same file name as two groups in
//   document_id order (review patch V4); user B gets 0 rows for A's Course (security_invoker view,
//   RLS on questions and documents through the nesting); nesting an
//   answer-key column with the user session is 42501.
// Documents and Questions are set up with the test-only admin client (no
// Storage object, no Claude call); answers go through answer_question with
// A's own client, and the one short answer through submit_short_answer as
// service_role (as the Server Action does). Both users are deleted at the
// end, cascading every row this test created.

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));

const PAGES = 3;
const created: string[] = [];
let userA: TestUser;
let userB: TestUser;

type Doc = { id: string; courseId: string };
type Quiz = { mc: { id: string; correct: number }[]; sa: string[] };

let docA1: Doc; // "Økonomi.pdf": 2 multiple choice + 1 short answer
let docA2: Doc; // "algebra.pdf", same Course: 1 multiple choice
let docA4: Doc; // a second "algebra.pdf", same Course: 1 multiple choice (V4)
let docB: Doc;
let quizA1: Quiz;
let quizA2: Quiz;
let quizA4: Quiz;
let quizB: Quiz;

async function makeDocument(user: TestUser, fileName: string, courseId?: string): Promise<Doc> {
  let course = courseId;
  if (!course) {
    const result = await createCourseWith(user.client, { name: `IBE160 svake punkter ${fileName}` });
    if (!result.ok) throw new Error(result.error);
    course = result.data.id;
  }
  const id = randomUUID();
  const { error } = await testAdminClient().from("documents").insert({
    id,
    user_id: user.id,
    course_id: course,
    file_name: fileName,
    storage_path: `${user.id}/${id}/doc.pdf`,
    size_bytes: 1000,
    page_count: PAGES,
    status: "ready",
  });
  if (error) throw new Error(`document insert failed: ${error.code}`);
  return { id, courseId: course };
}

/** Writes `mc` multiple-choice (option i % 4 correct) then `sa` short-answer Questions. */
async function writeQuiz(user: TestUser, documentId: string, mc: number, sa: number): Promise<Quiz> {
  const admin = testAdminClient();
  const job = await admin
    .from("generation_jobs")
    .insert({
      user_id: user.id,
      document_id: documentId,
      status: "running",
      detail_level: "standard",
      output_language: "nb",
      planned_steps: ["quiz"],
    })
    .select("id")
    .single();
  if (job.error || !job.data) throw new Error(`job insert failed: ${job.error?.code}`);
  const rows = [
    ...Array.from({ length: mc }, (_, i) => ({
      position: i,
      type: "multiple_choice",
      question: `Flervalg ${i + 1} i ${documentId.slice(0, 8)}?`,
      options: [`A${i}`, `B${i}`, `C${i}`, `D${i}`],
      correct_option: i % 4,
      explanation: `Forklaring ${i + 1}.`,
      model_answer: null,
      source_pages: [(i % PAGES) + 1],
    })),
    ...Array.from({ length: sa }, (_, i) => ({
      position: mc + i,
      type: "short_answer",
      question: `Kortsvar ${i + 1} i ${documentId.slice(0, 8)}?`,
      options: null,
      correct_option: null,
      explanation: null,
      model_answer: `Modellsvar ${i + 1}.`,
      source_pages: [2],
    })),
  ];
  const written = await admin.rpc("replace_material", { job_id: job.data.id, kind: "quiz", rows });
  if (written.error) throw new Error(`replace_material failed: ${written.error.code}`);
  const done = await admin.from("generation_jobs").update({ status: "completed" }).eq("id", job.data.id);
  if (done.error) throw new Error(`job update failed: ${done.error.code}`);
  const questions = await admin
    .from("questions")
    .select("id, type, correct_option")
    .eq("document_id", documentId)
    .order("position");
  if (questions.error) throw new Error(`questions read failed: ${questions.error.code}`);
  const all = questions.data ?? [];
  return {
    mc: all.filter((q) => q.type === "multiple_choice").map((q) => ({ id: q.id, correct: q.correct_option! })),
    sa: all.filter((q) => q.type === "short_answer").map((q) => q.id),
  };
}

async function newAttempt(user: TestUser, doc: Doc): Promise<string> {
  const { data, error } = await user.client
    .from("quiz_attempts")
    .insert({ user_id: user.id, course_id: doc.courseId, document_id: doc.id })
    .select("id")
    .single();
  if (error || !data) throw new Error(`attempt insert failed: ${error?.code}`);
  return data.id;
}

async function answer(user: TestUser, attemptId: string, questionId: string, option: number) {
  const { error } = await user.client.rpc("answer_question", {
    p_attempt_id: attemptId,
    p_question_id: questionId,
    p_chosen_option: option,
  });
  if (error) throw new Error(`answer_question failed: ${error.code}`);
}

const wrong = (q: { correct: number }) => (q.correct + 1) % 4;

const MC_KEYS = ["answeredAt", "chosenOption", "correctOption", "explanation", "options", "question", "type", "verdict"];
const SA_KEYS = ["answerText", "answeredAt", "feedback", "question", "type", "verdict"];

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  userA = await signUpRandomUser("weak-points");
  created.push(userA.id);
  userB = await signUpRandomUser("weak-points");
  created.push(userB.id);
  for (const user of [userA, userB]) {
    const ack = await acknowledgeNoticeWith(user.client);
    if (!ack.ok) throw new Error(`acknowledge failed: ${ack.error}`);
  }
  docA1 = await makeDocument(userA, "Økonomi.pdf");
  docA2 = await makeDocument(userA, "algebra.pdf", docA1.courseId);
  docA4 = await makeDocument(userA, "algebra.pdf", docA1.courseId);
  docB = await makeDocument(userB, "b.pdf");
  quizA1 = await writeQuiz(userA, docA1.id, 2, 1);
  quizA2 = await writeQuiz(userA, docA2.id, 1, 0);
  quizA4 = await writeQuiz(userA, docA4.id, 1, 0);
  quizB = await writeQuiz(userB, docB.id, 1, 0);

  // A: attempt 1 on docA1 — both multiple choice wrong, the short answer
  // incorrect (stored as the Server Action does, as service_role).
  const attempt1 = await newAttempt(userA, docA1);
  await answer(userA, attempt1, quizA1.mc[0].id, wrong(quizA1.mc[0]));
  await answer(userA, attempt1, quizA1.mc[1].id, wrong(quizA1.mc[1]));
  const submitted = await testAdminClient().rpc("submit_short_answer", {
    p_user_id: userA.id,
    p_attempt_id: attempt1,
    p_question_id: quizA1.sa[0],
    p_answer_text: "Mitt eget svar.",
    p_verdict: "incorrect",
    p_feedback: "Tilbakemelding fra testen.",
  });
  if (submitted.error) throw new Error(`submit_short_answer failed: ${submitted.error.code}`);
  // docA2: wrong, later than docA1's answers.
  const attempt2 = await newAttempt(userA, docA2);
  await answer(userA, attempt2, quizA2.mc[0].id, wrong(quizA2.mc[0]));
  // docA4 (the second "algebra.pdf"): wrong as well.
  const attempt4 = await newAttempt(userA, docA4);
  await answer(userA, attempt4, quizA4.mc[0].id, wrong(quizA4.mc[0]));
  // B: a Weak Point of B's own.
  const attemptB = await newAttempt(userB, docB);
  await answer(userB, attemptB, quizB.mc[0].id, wrong(quizB.mc[0]));
}, 120_000);

afterAll(async () => {
  vi.restoreAllMocks();
  await deleteTestUsers(created);
  const admin = testAdminClient();
  for (const table of ["quiz_attempts", "question_answers"] as const) {
    const { data } = await admin.from(table).select("user_id").in("user_id", created);
    expect(data ?? []).toEqual([]);
  }
});

describe("weak_point_detail: the owner", () => {
  it("multiple choice: options, correct option, explanation and the student's choice; no other keys", async () => {
    const q = quizA1.mc[1];
    const { data, error } = await userA.client.rpc("weak_point_detail", { p_question_id: q.id });
    expect(error).toBeNull();
    expect(Object.keys(data as object).sort()).toEqual(MC_KEYS);
    expect(data).toMatchObject({
      type: "multiple_choice",
      options: ["A1", "B1", "C1", "D1"],
      correctOption: q.correct,
      explanation: "Forklaring 2.",
      chosenOption: wrong(q),
      verdict: "incorrect",
    });
  });

  it("short answer: the answer text and the feedback, never the model answer", async () => {
    const { data, error } = await userA.client.rpc("weak_point_detail", { p_question_id: quizA1.sa[0] });
    expect(error).toBeNull();
    expect(Object.keys(data as object).sort()).toEqual(SA_KEYS);
    expect(data).toMatchObject({
      type: "short_answer",
      answerText: "Mitt eget svar.",
      feedback: "Tilbakemelding fra testen.",
      verdict: "incorrect",
    });
    expect(JSON.stringify(data)).not.toContain("Modellsvar");
  });

  it("the Server Action returns the parsed detail with A's session", async () => {
    createClientMock.mockResolvedValue(userA.client);
    const result = await getWeakPointDetail(quizA1.sa[0]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.type).toBe("short_answer");
    expect(JSON.stringify(result.data)).not.toContain("Modellsvar");
  });
});

describe("listWeakPoints as the owner", () => {
  it("groups by document_id in Norwegian order, newest first, with the nested fields", async () => {
    const data = await listWeakPoints(userA.client, docA1.courseId);
    expect(data.total).toBe(5);
    // "algebra.pdf" before "Økonomi.pdf" (… Z, Æ, Ø, Å); the two Documents
    // named "algebra.pdf" are two groups, in document_id order (V4).
    const [first, second] = [docA2.id, docA4.id].sort((a, b) => a.localeCompare(b));
    expect(data.groups.map((group) => [group.documentId, group.fileName])).toEqual([
      [first, "algebra.pdf"],
      [second, "algebra.pdf"],
      [docA1.id, "Økonomi.pdf"],
    ]);
    const byId = new Map(data.groups.map((group) => [group.documentId, group.points.map((p) => p.questionId)]));
    expect(byId.get(docA2.id)).toEqual([quizA2.mc[0].id]);
    expect(byId.get(docA4.id)).toEqual([quizA4.mc[0].id]);
    const a1 = data.groups[2];
    expect(new Set(a1.points.map((point) => point.questionId))).toEqual(
      new Set([quizA1.mc[0].id, quizA1.mc[1].id, quizA1.sa[0]]),
    );
    // Newest answer first: the short answer was stored last in attempt 1.
    expect(a1.points[0].questionId).toBe(quizA1.sa[0]);
    const times = a1.points.map((point) => Date.parse(point.answeredAt));
    expect([...times].sort((x, y) => y - x)).toEqual(times);
    expect(a1.points[0]).toMatchObject({
      sourcePages: [2],
      verificationStatus: "pending",
      unverifiedReason: null,
      editedByUser: false,
      jobEnded: true,
      lang: "nb",
    });
  });
});

describe("weak_point_detail: the latest answer decides (I/O 8, 9)", () => {
  it("after a correct answer in a new attempt the Question leaves the list, and the detail shows that answer", async () => {
    const q = quizA1.mc[0];
    const attempt = await newAttempt(userA, docA1);
    await answer(userA, attempt, q.id, q.correct);
    const { data, error } = await userA.client.rpc("weak_point_detail", { p_question_id: q.id });
    expect(error).toBeNull();
    expect(data).toMatchObject({ chosenOption: q.correct, verdict: "correct" });
    const list = await listWeakPoints(userA.client, docA1.courseId);
    expect(list.total).toBe(4);
    expect(list.groups.flatMap((group) => group.points.map((point) => point.questionId))).not.toContain(q.id);
  });
});

describe("weak_point_detail: refusals (I/O 10–13)", () => {
  /** The whole PostgREST error, so no field can tell the cases apart (V6). */
  async function notFound(client: TestUser["client"], questionId: string) {
    const { data, error } = await client.rpc("weak_point_detail", { p_question_id: questionId });
    expect(data).toBeNull();
    expect(error?.code).toBe("P0002");
    return { code: error?.code, message: error?.message, details: error?.details, hint: error?.hint };
  }

  // A Question of A's without any answer: a new one on a third Document.
  let unansweredA: string;
  beforeAll(async () => {
    const docA3 = await makeDocument(userA, "ubesvart.pdf", docA1.courseId);
    unansweredA = (await writeQuiz(userA, docA3.id, 1, 0)).mc[0].id;
  }, 60_000);

  it("P0002 with one identical error ({code, message, details, hint}) for an unanswered own Question, another user's Question and an unknown id", async () => {
    const unknown = randomUUID();
    const errors = [
      await notFound(userA.client, unansweredA),
      await notFound(userB.client, quizA1.mc[1].id),
      await notFound(userB.client, quizA1.sa[0]),
      await notFound(userA.client, unknown),
      await notFound(userB.client, unknown),
    ];
    for (const error of errors) expect(error).toEqual(errors[0]);
    expect(errors[0].message).toBe("weak_point_detail: not found");
  });

  it("the Server Action: one identical result for unknown, foreign and own-unanswered; own-answered succeeds", async () => {
    createClientMock.mockResolvedValue(userA.client);
    const own = await getWeakPointDetail(unansweredA);
    const unknown = await getWeakPointDetail(randomUUID());
    createClientMock.mockResolvedValue(userB.client);
    const foreign = await getWeakPointDetail(quizA1.mc[1].id);
    const foreignShort = await getWeakPointDetail(quizA1.sa[0]);
    for (const result of [own, unknown, foreign, foreignShort]) {
      expect(result).toEqual({ ok: false, error: MESSAGE_NOT_FOUND });
    }
    createClientMock.mockResolvedValue(userA.client);
    const answered = await getWeakPointDetail(quizA1.mc[1].id);
    expect(answered.ok).toBe(true);
    if (answered.ok) expect(answered.data).toMatchObject({ type: "multiple_choice", verdict: "incorrect" });
  });

  it("the Server Action without a session: log in again", async () => {
    createClientMock.mockResolvedValue(userClient());
    expect(await getWeakPointDetail(quizA1.mc[1].id)).toEqual({ ok: false, error: MESSAGE_SESSION_GONE });
  });

  it("anon is 42501 (execute granted to authenticated only)", async () => {
    const { data, error } = await userClient().rpc("weak_point_detail", { p_question_id: quizA1.mc[1].id });
    expect(data).toBeNull();
    expect(error?.code).toBe("42501");
  });
});

describe("the weak_points view and the nested select across users (I/O 14–16)", () => {
  it("B reads none of A's rows, directly or through listWeakPoints' nested select", async () => {
    const direct = await userB.client.from("weak_points").select("question_id").eq("course_id", docA1.courseId);
    expect(direct.error).toBeNull();
    expect(direct.data).toEqual([]);
    const nested = await userB.client.from("weak_points").select(WEAK_POINTS_SELECT).eq("course_id", docA1.courseId);
    expect(nested.error).toBeNull();
    expect(nested.data).toEqual([]);
    expect(await listWeakPoints(userB.client, docA1.courseId)).toEqual({ total: 0, groups: [] });
    // B's own Weak Point is still there.
    const own = await listWeakPoints(userB.client, docB.courseId);
    expect(own.total).toBe(1);
  });

  it.each(["correct_option", "explanation", "model_answer"])(
    "nesting questions(%s) with the user session is 42501",
    async (column) => {
      const { data, error } = await userA.client
        .from("weak_points")
        .select(`question_id, questions(${column})`)
        .eq("course_id", docA1.courseId);
      expect(data).toBeNull();
      expect(error?.code).toBe("42501");
    },
  );
});
