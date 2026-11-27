import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { acknowledgeNoticeWith } from "@/features/account/notice";
import { createCourseWith } from "@/features/courses/mutations";
import { answerQuestion } from "@/features/quiz/answer-action";
import { loadCourseQuiz } from "@/features/quiz/load-course-quiz";
import { loadQuiz } from "@/features/quiz/load-quiz";
import { getPreviousWeakPointCount, listCourseQuizHistory } from "@/features/quiz/queries";
import {
  deleteTestUsers,
  randomEmail,
  randomPassword,
  testAdminClient,
  userClient,
  type TestUser,
} from "../helpers/supabase";

// Isolation test for Story 5.3 (FR25, AD-3, AD-9, spec decisions 1, 2,
// 5, 6, 8, 11–14) with two real users on dev — the permanent form of the
// pre-implementation check, with the gap it left closed: a FINISHED
// attempt in another Course of the same student. The reads run exactly as
// the app runs them, with the student's own session (RLS), never the admin
// client; every answer goes through the real answerQuestion action (and
// the real answer_question RPC), so previousWeakPointCount is the one the
// score screen gets.
// Course A, oldest first: Document quiz a.pdf 0 of 3 → 3; Document quiz
// b.pdf 0 of 2 → 5; (a finished attempt in A's OTHER Course → 1 there);
// weak-points quiz 3 of 5 → 2; Document quiz b.pdf 2 of 2 → 0; and one
// unfinished attempt. Then:
// - the history: the four finished attempts of Course A newest first with
//   date, Document name (null for the weak-points quiz), score and count,
//   not the unfinished one and not the other Course's; the Course trend
//   from rows 1 and 2 is 2 → 0;
// - previousWeakPointCount from the actions: null → 3 → 5 → 2 (the other
//   Course's finished attempt never counts); getPreviousWeakPointCount and
//   both loaders agree; the first attempt and an unfinished one give null;
// - RLS: the other student sees no row and no count;
// - equal finished_at: the order and "previous" follow id, without a cycle;
// - review V4: in the main test, after the tie and after the deletion, the
//   previous count of every history row is the next row's stored count;
// - deleting b.pdf removes its attempts (cascade); the weak-points attempt
//   stays with its stored count and its "previous" moves back.
// Users are created with the admin API (no sign-up mail) and signed in
// once each; Documents, jobs and Questions are set up with the test-only
// admin client (no Storage object). Both users are deleted at the end
// (cascading every row), and afterAll checks that nothing is left.

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const created: string[] = [];
let userA: TestUser;
let userB: TestUser;

type Doc = { id: string; courseId: string; fileName: string };
type Mc = { id: string; correct: number };

let courseA: string;
let courseOther: string;
let docA: Doc; // "a.pdf": 3 multiple choice
let docB: Doc; // "b.pdf": 2 multiple choice
let docO: Doc; // the other Course's "o.pdf": 1 multiple choice
let quizA: Mc[];
let quizB: Mc[];
let quizO: Mc[];

/** The attempts in the order they finished, and what each action returned. */
const attempts = {} as Record<"a1" | "a2" | "other" | "wp" | "a5" | "open", string>;
const previousFromAction = {} as Record<"a1" | "a2" | "other" | "wp" | "a5", number | null>;

async function adminUser(prefix: string): Promise<TestUser> {
  const email = randomEmail(prefix);
  const password = randomPassword();
  const { data, error } = await testAdminClient().auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`createUser failed: ${error?.code ?? "no user"}`);
  created.push(data.user.id);
  const client = userClient();
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error || !signIn.data.session) throw new Error(`sign-in failed: ${signIn.error?.code ?? "no session"}`);
  return { client, id: data.user.id, email, password };
}

async function makeCourse(user: TestUser, name: string): Promise<string> {
  const result = await createCourseWith(user.client, { name });
  if (!result.ok) throw new Error(result.error);
  return result.data.id;
}

async function makeDocument(user: TestUser, courseId: string, fileName: string): Promise<Doc> {
  const id = randomUUID();
  const admin = testAdminClient();
  const { error } = await admin.from("documents").insert({
    id,
    user_id: user.id,
    course_id: courseId,
    file_name: fileName,
    storage_path: `${user.id}/${id}/doc.pdf`,
    size_bytes: 1000,
    page_count: 1,
    status: "ready",
  });
  if (error) throw new Error(`document insert failed: ${error.code}`);
  const pages = await admin
    .from("document_pages")
    .insert({ user_id: user.id, document_id: id, page_number: 1, text: `Side 1 av ${fileName}.` });
  if (pages.error) throw new Error(`pages insert failed: ${pages.error.code}`);
  return { id, courseId, fileName };
}

/** `count` multiple-choice Questions, option i % 4 correct. */
async function writeQuiz(user: TestUser, documentId: string, count: number): Promise<Mc[]> {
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
  const rows = Array.from({ length: count }, (_, i) => ({
    position: i,
    type: "multiple_choice",
    question: `Flervalg ${i + 1} i ${documentId.slice(0, 8)}?`,
    options: [`A${i}`, `B${i}`, `C${i}`, `D${i}`],
    correct_option: i % 4,
    explanation: `Forklaring ${i + 1}.`,
    model_answer: null,
    source_pages: [1],
  }));
  const written = await admin.rpc("replace_material", { job_id: job.data.id, kind: "quiz", rows });
  if (written.error) throw new Error(`replace_material failed: ${written.error.code}`);
  const done = await admin.from("generation_jobs").update({ status: "completed" }).eq("id", job.data.id);
  if (done.error) throw new Error(`job update failed: ${done.error.code}`);
  const questions = await admin
    .from("questions")
    .select("id, correct_option")
    .eq("document_id", documentId)
    .order("position");
  if (questions.error) throw new Error(`questions read failed: ${questions.error.code}`);
  return (questions.data ?? []).map((q) => ({ id: q.id, correct: q.correct_option! }));
}

async function documentAttempt(user: TestUser, doc: Doc): Promise<string> {
  const { data, error } = await user.client
    .from("quiz_attempts")
    .insert({ user_id: user.id, course_id: doc.courseId, document_id: doc.id })
    .select("id")
    .single();
  if (error || !data) throw new Error(`attempt insert failed: ${error?.code}`);
  return data.id;
}

const wrong = (q: Mc) => (q.correct + 1) % 4;

/**
 * Answers every Question through the real answerQuestion action as `user`
 * (right or wrong per `correct`); returns the last result, which finishes.
 */
async function answerAll(user: TestUser, attemptId: string, questions: { q: Mc; correct: boolean }[]) {
  createClientMock.mockResolvedValue(user.client);
  let last: Awaited<ReturnType<typeof answerQuestion>> | null = null;
  for (const { q, correct } of questions) {
    last = await answerQuestion(attemptId, q.id, correct ? q.correct : wrong(q));
    if (!last.ok) throw new Error(`answer failed: ${last.error}`);
  }
  if (!last?.ok || !last.data.finished) throw new Error("the attempt did not finish");
  return last.data;
}

async function attemptRow(attemptId: string) {
  const { data } = await testAdminClient()
    .from("quiz_attempts")
    .select("id, course_id, document_id, finished_at, score, total, weak_point_count_after")
    .eq("id", attemptId)
    .maybeSingle();
  return data;
}

/**
 * Review V4 (R1): the score screen's X and the Course page's order agree —
 * for every row i of the history, the previous count of rows[i] is
 * rows[i + 1]'s stored count (null for the last).
 */
async function expectTrendInvariant(courseId: string) {
  const rows = await listCourseQuizHistory(userA.client, courseId);
  expect(rows.length).toBeGreaterThan(0);
  for (const [i, row] of rows.entries()) {
    expect(await getPreviousWeakPointCount(userA.client, row.id), `row ${i}`).toBe(
      rows[i + 1]?.weakPointCountAfter ?? null,
    );
  }
}

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  userA = await adminUser("quiz-history");
  userB = await adminUser("quiz-history");
  for (const user of [userA, userB]) {
    const ack = await acknowledgeNoticeWith(user.client);
    if (!ack.ok) throw new Error(`acknowledge failed: ${ack.error}`);
  }
  courseA = await makeCourse(userA, "IBE160 historikk");
  courseOther = await makeCourse(userA, "IBE160 et annet kurs");
  docA = await makeDocument(userA, courseA, "a.pdf");
  docB = await makeDocument(userA, courseA, "b.pdf");
  docO = await makeDocument(userA, courseOther, "o.pdf");
  quizA = await writeQuiz(userA, docA.id, 3);
  quizB = await writeQuiz(userA, docB.id, 2);
  quizO = await writeQuiz(userA, docO.id, 1);

  // 1. a.pdf 0 of 3 → 3 Weak Points in Course A.
  attempts.a1 = await documentAttempt(userA, docA);
  previousFromAction.a1 = (await answerAll(userA, attempts.a1, quizA.map((q) => ({ q, correct: false }))))
    .previousWeakPointCount;
  // 2. b.pdf 0 of 2 → 5.
  attempts.a2 = await documentAttempt(userA, docB);
  previousFromAction.a2 = (await answerAll(userA, attempts.a2, quizB.map((q) => ({ q, correct: false }))))
    .previousWeakPointCount;
  // The gap of the pre-check: a FINISHED attempt in A's other Course, between them.
  attempts.other = await documentAttempt(userA, docO);
  previousFromAction.other = (await answerAll(userA, attempts.other, quizO.map((q) => ({ q, correct: false }))))
    .previousWeakPointCount;
  // 3. The weak-points quiz: a.pdf's three right, b.pdf's two wrong → 2.
  const start = await userA.client.rpc("start_weak_points_quiz", { p_course_id: courseA });
  if (start.error) throw new Error(`start_weak_points_quiz failed: ${start.error.code}`);
  attempts.wp = (start.data as { attemptId: string }).attemptId;
  const snapshot = await testAdminClient()
    .from("quiz_attempt_questions")
    .select("question_id, position")
    .eq("attempt_id", attempts.wp)
    .order("position");
  if (snapshot.error) throw new Error(`snapshot read failed: ${snapshot.error.code}`);
  const byId = new Map([...quizA, ...quizB].map((q) => [q.id, q]));
  const aIds = new Set(quizA.map((q) => q.id));
  previousFromAction.wp = (
    await answerAll(
      userA,
      attempts.wp,
      (snapshot.data ?? []).map((row) => ({ q: byId.get(row.question_id)!, correct: aIds.has(row.question_id) })),
    )
  ).previousWeakPointCount;
  // 4. b.pdf 2 of 2 → 0.
  attempts.a5 = await documentAttempt(userA, docB);
  previousFromAction.a5 = (await answerAll(userA, attempts.a5, quizB.map((q) => ({ q, correct: true }))))
    .previousWeakPointCount;
  // An unfinished attempt, newest of all.
  attempts.open = await documentAttempt(userA, docA);
});

afterAll(async () => {
  vi.restoreAllMocks();
  await deleteTestUsers(created);
  const admin = testAdminClient();
  for (const table of ["quiz_attempts", "quiz_attempt_questions", "question_answers"] as const) {
    const { data } = await admin.from(table).select("user_id").in("user_id", created);
    expect(data ?? [], table).toEqual([]);
  }
  const courses = await admin.from("courses").select("id").in("user_id", created);
  expect(courses.data ?? []).toEqual([]);
});

describe("the stored attempts (the scenario of the pre-check)", () => {
  it("each attempt stored its score and the Course's Weak Point count at finish", async () => {
    expect(await attemptRow(attempts.a1)).toMatchObject({ score: 0, total: 3, weak_point_count_after: 3, course_id: courseA });
    expect(await attemptRow(attempts.a2)).toMatchObject({ score: 0, total: 2, weak_point_count_after: 5 });
    expect(await attemptRow(attempts.other)).toMatchObject({ score: 0, total: 1, weak_point_count_after: 1, course_id: courseOther });
    expect(await attemptRow(attempts.wp)).toMatchObject({ score: 3, total: 5, weak_point_count_after: 2, document_id: null });
    expect(await attemptRow(attempts.a5)).toMatchObject({ score: 2, total: 2, weak_point_count_after: 0 });
    expect(await attemptRow(attempts.open)).toMatchObject({ finished_at: null });
  });
});

describe("listCourseQuizHistory as the student (decisions 1, 6, 9, 12)", () => {
  it("the finished attempts of this Course only, newest first, with the Document name (null for the weak-points quiz)", async () => {
    const rows = await listCourseQuizHistory(userA.client, courseA);
    expect(rows.map((row) => row.id)).toEqual([attempts.a5, attempts.wp, attempts.a2, attempts.a1]);
    expect(rows.map((row) => [row.documentId, row.documentName, row.score, row.total, row.weakPointCountAfter])).toEqual([
      [docB.id, "b.pdf", 2, 2, 0],
      [null, null, 3, 5, 2],
      [docB.id, "b.pdf", 0, 2, 5],
      [docA.id, "a.pdf", 0, 3, 3],
    ]);
    // Not the unfinished attempt, not the other Course's finished one.
    expect(rows.some((row) => row.id === attempts.open || row.id === attempts.other)).toBe(false);
    // The Course trend: row 2 (X) → row 1 (Y).
    expect([rows[1].weakPointCountAfter, rows[0].weakPointCountAfter]).toEqual([2, 0]);
    for (const row of rows) expect(Number.isNaN(Date.parse(row.finishedAt))).toBe(false);
    // V4: every row's X is the next row's stored count.
    await expectTrendInvariant(courseA);
    await expectTrendInvariant(courseOther);
  });

  it("the other Course lists only its own finished attempt", async () => {
    const rows = await listCourseQuizHistory(userA.client, courseOther);
    expect(rows.map((row) => [row.id, row.weakPointCountAfter])).toEqual([[attempts.other, 1]]);
  });
});

describe("previousWeakPointCount (decisions 2, 5, 8, 13, 14)", () => {
  it("from the real answerQuestion action when each attempt finished: null → 3 → 5 → 2; the other Course's attempt never counts", () => {
    expect(previousFromAction).toEqual({ a1: null, a2: 3, other: null, wp: 5, a5: 2 });
  });

  it("getPreviousWeakPointCount as the student: the same, relative to the attempt shown; null for an unfinished one", async () => {
    const read = (id: string) => getPreviousWeakPointCount(userA.client, id);
    expect(await read(attempts.a1)).toBeNull();
    expect(await read(attempts.a2)).toBe(3);
    expect(await read(attempts.wp)).toBe(5);
    expect(await read(attempts.a5)).toBe(2);
    expect(await read(attempts.other)).toBeNull();
    expect(await read(attempts.open)).toBeNull();
    expect(await read(randomUUID())).toBeNull();
  });

  it("both loaders give the score screen the same X for a finished attempt reloaded", async () => {
    const course = await loadCourseQuiz(userA.client, courseA, attempts.wp);
    expect(course.attempt.weakPointCountAfter).toBe(2);
    expect(course.previousWeakPointCount).toBe(5);
    const document = await loadQuiz(userA.client, docB.id, attempts.a5);
    expect(document.attempt.weakPointCountAfter).toBe(0);
    expect(document.previousWeakPointCount).toBe(2);
    const first = await loadQuiz(userA.client, docA.id, attempts.a1);
    expect(first.previousWeakPointCount).toBeNull();
    const open = await loadQuiz(userA.client, docA.id, attempts.open);
    expect(open.previousWeakPointCount).toBeNull();
  });
});

describe("RLS: another student", () => {
  it("sees no attempt of A's Course and no count for A's attempts", async () => {
    expect(await listCourseQuizHistory(userB.client, courseA)).toEqual([]);
    expect(await listCourseQuizHistory(userB.client, courseOther)).toEqual([]);
    for (const id of [attempts.a2, attempts.wp, attempts.a5]) {
      expect(await getPreviousWeakPointCount(userB.client, id)).toBeNull();
    }
    const direct = await userB.client.from("quiz_attempts").select("id").in("id", Object.values(attempts));
    expect(direct.error).toBeNull();
    expect(direct.data).toEqual([]);
  });
});

describe("equal finished_at (decision 12: id is the second key)", () => {
  it("the list orders by id desc, and 'previous' follows the same order without a cycle", async () => {
    // Test-only setup: the last attempt gets exactly the weak-points attempt's timestamp.
    const wp = await attemptRow(attempts.wp);
    const tied = await testAdminClient().from("quiz_attempts").update({ finished_at: wp!.finished_at }).eq("id", attempts.a5);
    expect(tied.error).toBeNull();
    const [high, low] = [attempts.wp, attempts.a5].sort().reverse();
    const rows = await listCourseQuizHistory(userA.client, courseA);
    expect(rows.map((row) => row.id)).toEqual([high, low, attempts.a2, attempts.a1]);
    expect(rows[0].finishedAt).toBe(rows[1].finishedAt);
    const count = (id: string) => (id === attempts.wp ? 2 : 0);
    expect(await getPreviousWeakPointCount(userA.client, high)).toBe(count(low));
    expect(await getPreviousWeakPointCount(userA.client, low)).toBe(5);
    // V4: the invariant holds across the tie as well.
    await expectTrendInvariant(courseA);
  });
});

describe("deleting a Document (FR-9, cascade; section 6)", () => {
  it("removes its attempts from the history; the weak-points attempt stays with its stored count and its 'previous' moves back", async () => {
    const deleted = await testAdminClient().from("documents").delete().eq("id", docB.id);
    expect(deleted.error).toBeNull();
    expect(await attemptRow(attempts.a2)).toBeNull();
    expect(await attemptRow(attempts.a5)).toBeNull();
    const rows = await listCourseQuizHistory(userA.client, courseA);
    expect(rows.map((row) => [row.id, row.weakPointCountAfter])).toEqual([
      [attempts.wp, 2],
      [attempts.a1, 3],
    ]);
    expect(await getPreviousWeakPointCount(userA.client, attempts.wp)).toBe(3);
    // V4: and after the deletion.
    await expectTrendInvariant(courseA);
  });
});
