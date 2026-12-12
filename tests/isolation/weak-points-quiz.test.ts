import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { acknowledgeNoticeWith } from "@/features/account/notice";
import { createCourseWith } from "@/features/courses/mutations";
import { answerQuestion } from "@/features/quiz/answer-action";
import { loadCourseQuiz } from "@/features/quiz/load-course-quiz";
import { loadQuiz } from "@/features/quiz/load-quiz";
import {
  MESSAGE_QUESTION_NOT_FOUND,
  MESSAGE_START_COURSE_NOT_FOUND,
  MESSAGE_START_NO_WEAK_POINTS,
  MESSAGE_START_SESSION_GONE,
} from "@/features/quiz/messages";
import { submitShortAnswer } from "@/features/quiz/short-answer-action";
import { skipQuestion } from "@/features/quiz/skip-action";
import { startWeakPointsQuiz } from "@/features/quiz/start-weak-points-quiz-action";
import {
  deleteTestUsers,
  signUpRandomUser,
  testAdminClient,
  userClient,
  type TestUser,
} from "../helpers/supabase";

// Isolation test for Story 5.2 (FR27, AD-9, spec decisions 1, 3–11) with two
// real users on dev — the permanent form of the pre-implementation check
// W1–W3, plus submit_short_answer for a member, the Server Action and the
// course route's loader with the real RPCs:
// - W1 start_weak_points_quiz: an attempt with document_id null in the
//   Course and a snapshot of exactly the current Weak Points, positions
//   0..N-1; a different order across starts; AS201 (and no attempt) for a
//   Course without Weak Points; one identical P0002 for another user's and
//   an unknown Course; 42501 for anon. startWeakPointsQuiz redirects to
//   /courses/[courseId]/quiz/[attemptId] and maps AS201 / P0002 / no
//   session. loadCourseQuiz returns the snapshot in position order with
//   each Question's Document and no answer key; notFound() for a Document's
//   attempt, another Course's attempt, B, a malformed id; the Document
//   route refuses the weak-points attempt; no session → /auth/login.
// - W2: a correct answer in the attempt and a new Weak Point from a
//   Document quiz ("another tab") leave the snapshot and its order exactly
//   as they were; a Weak Point outside the snapshot is P0002 for
//   answer_question, short_answer_context, submit_short_answer and
//   skip_question; replay as Story 3.2 decision 8; submitShortAnswer (fake
//   Claude) and skipQuestion work for members; the attempt finishes only
//   when every snapshot Question is handled, with total without the skipped
//   short answer and weak_point_count_after equal to the view.
// - W3: the Document quiz is unchanged; students cannot insert into
//   quiz_attempt_questions; B sees none of A's rows and cannot answer in
//   A's attempt; the helper is not callable; a null-document attempt the
//   student inserts directly is unusable; deleting a Question removes its
//   membership row (cascade).
// Review pass 1 (2026-11-26): V4 — during an open weak-points attempt,
// replace_material on one Document removes only its members, deleting a
// Document removes its members and the attempt survives (document_id null),
// deleting the Course removes the attempt and its rows; V9 —
// weak_point_count_after counts only the attempt's Course; V10 — after
// wrong answers to the same Question in two attempts, a start's total is
// the distinct Weak Point count and the snapshot ids are unique.
// Documents, jobs and Questions are set up with the test-only admin
// client (no Storage object). Only Claude is faked (createAiClient), so no
// real Claude call is made. Two users; both deleted at the end (cascading
// every row), and afterAll checks that nothing is left.

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
const adminRef = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminRef.client }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

/** The fake Claude reply; every request's content is recorded. */
const ai = vi.hoisted(() => ({
  reply: { verdict: "correct", feedback: "Bra forklart." } as Record<string, unknown>,
  contents: [] as string[],
}));
vi.mock("@/lib/ai/client", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/ai/client")>();
  const client = {
    messages: {
      stream: (params: { messages: { content: string }[] }) => {
        ai.contents.push(params.messages[0].content);
        const snapshot = { stop_reason: "end_turn", stop_details: null, usage: { input_tokens: 500, output_tokens: 50 } };
        let listener: ((event: unknown, snap: unknown) => void) | null = null;
        const reply = ai.reply;
        return {
          on(event: string, cb: (event: unknown, snap: unknown) => void) {
            if (event === "streamEvent") listener = cb;
            return this;
          },
          async finalMessage() {
            listener?.({ type: "message_delta" }, snapshot);
            return { ...snapshot, parsed_output: reply };
          },
          abort() {},
        };
      },
    },
  };
  return { ...original, createAiClient: () => client };
});

const PAGES = 3;
const created: string[] = [];
let userA: TestUser;
let userB: TestUser;

type Doc = { id: string; courseId: string; fileName: string };
type Mc = { id: string; correct: number };
type Quiz = { mc: Mc[]; sa: string[] };

let courseA: string; // the Course with Weak Points
let courseEmpty: string; // A's Course whose only Question was answered correctly
let docA1: Doc; // "a.pdf": 3 multiple choice + 2 short answer
let docA2: Doc; // "b.pdf": 2 multiple choice + 1 short answer
let docE: Doc; // courseEmpty: 1 multiple choice
let docB: Doc; // B's
let quizA1: Quiz;
let quizA2: Quiz;
let quizE: Quiz;
let quizB: Quiz;
/** The Weak Points of courseA before any weak-points attempt. */
let weakAtStart: string[];
/** The attempt the W2 tests run in, and its snapshot (ids in position order). */
let attemptX: string;
let snapshotX: string[];

function as(user: TestUser | null) {
  createClientMock.mockResolvedValue(user ? user.client : userClient());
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
    page_count: PAGES,
    status: "ready",
  });
  if (error) throw new Error(`document insert failed: ${error.code}`);
  const pages = Array.from({ length: PAGES }, (_, i) => ({
    user_id: user.id,
    document_id: id,
    page_number: i + 1,
    text: `Side ${i + 1} av ${fileName}.`,
  }));
  const written = await admin.from("document_pages").insert(pages);
  if (written.error) throw new Error(`pages insert failed: ${written.error.code}`);
  return { id, courseId, fileName };
}

/** `mc` multiple-choice (option i % 4 correct) then `sa` short-answer Questions. */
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
      source_pages: [1],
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

async function documentAttempt(user: TestUser, doc: Doc): Promise<string> {
  const { data, error } = await user.client
    .from("quiz_attempts")
    .insert({ user_id: user.id, course_id: doc.courseId, document_id: doc.id })
    .select("id")
    .single();
  if (error || !data) throw new Error(`attempt insert failed: ${error?.code}`);
  return data.id;
}

async function rpcAnswer(user: TestUser, attemptId: string, questionId: string, option: number) {
  return user.client.rpc("answer_question", {
    p_attempt_id: attemptId,
    p_question_id: questionId,
    p_chosen_option: option,
  });
}

async function storeShort(user: TestUser, attemptId: string, questionId: string, verdict: string) {
  const { error } = await testAdminClient().rpc("submit_short_answer", {
    p_user_id: user.id,
    p_attempt_id: attemptId,
    p_question_id: questionId,
    p_answer_text: "Mitt svar.",
    p_verdict: verdict,
    p_feedback: "Tilbakemelding fra testen.",
  });
  if (error) throw new Error(`submit_short_answer failed: ${error.code}`);
}

const wrong = (q: Mc) => (q.correct + 1) % 4;

async function start(user: TestUser, courseId: string) {
  return user.client.rpc("start_weak_points_quiz", { p_course_id: courseId });
}

async function started(user: TestUser, courseId: string): Promise<{ attemptId: string; total: number }> {
  const { data, error } = await start(user, courseId);
  if (error) throw new Error(`start_weak_points_quiz failed: ${error.code}`);
  return data as { attemptId: string; total: number };
}

/** The snapshot as stored (test-only admin read), in position order. */
async function membership(attemptId: string) {
  const { data, error } = await testAdminClient()
    .from("quiz_attempt_questions")
    .select("question_id, position, user_id")
    .eq("attempt_id", attemptId)
    .order("position");
  expect(error).toBeNull();
  return data ?? [];
}

async function weakPointIds(user: TestUser, courseId: string): Promise<string[]> {
  const { data, error } = await user.client.from("weak_points").select("question_id").eq("course_id", courseId);
  expect(error).toBeNull();
  return (data ?? []).map((row) => row.question_id!).sort();
}

async function attemptRow(attemptId: string) {
  const { data } = await testAdminClient()
    .from("quiz_attempts")
    .select("user_id, course_id, document_id, finished_at, score, total, weak_point_count_after")
    .eq("id", attemptId)
    .single();
  return data!;
}

/** The whole PostgREST error, so no field can tell the cases apart. */
const whole = (error: { code?: string; message?: string; details?: string | null; hint?: string | null } | null) => ({
  code: error?.code,
  message: error?.message,
  details: error?.details,
  hint: error?.hint,
});

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  adminRef.client = testAdminClient();
  userA = await signUpRandomUser("weak-points-quiz");
  created.push(userA.id);
  userB = await signUpRandomUser("weak-points-quiz");
  created.push(userB.id);
  for (const user of [userA, userB]) {
    const ack = await acknowledgeNoticeWith(user.client);
    if (!ack.ok) throw new Error(`acknowledge failed: ${ack.error}`);
  }
  courseA = await makeCourse(userA, "IBE160 øv svake punkter");
  courseEmpty = await makeCourse(userA, "IBE160 uten svake punkter");
  const courseB = await makeCourse(userB, "IBE160 B");
  docA1 = await makeDocument(userA, courseA, "a.pdf");
  docA2 = await makeDocument(userA, courseA, "b.pdf");
  docE = await makeDocument(userA, courseEmpty, "c.pdf");
  docB = await makeDocument(userB, courseB, "d.pdf");
  quizA1 = await writeQuiz(userA, docA1.id, 3, 2);
  quizA2 = await writeQuiz(userA, docA2.id, 2, 1);
  quizE = await writeQuiz(userA, docE.id, 1, 0);
  quizB = await writeQuiz(userB, docB.id, 1, 0);

  // A's Weak Points in courseA, from Document quizzes: a.pdf mc0, mc1 wrong
  // and sa0 incorrect; b.pdf mc0 wrong and sa0 partly correct. a.pdf mc2
  // and sa1 and b.pdf mc1 stay unanswered.
  const a1 = await documentAttempt(userA, docA1);
  for (const q of quizA1.mc.slice(0, 2)) {
    const { error } = await rpcAnswer(userA, a1, q.id, wrong(q));
    if (error) throw new Error(`answer failed: ${error.code}`);
  }
  await storeShort(userA, a1, quizA1.sa[0], "incorrect");
  const a2 = await documentAttempt(userA, docA2);
  const { error: a2Error } = await rpcAnswer(userA, a2, quizA2.mc[0].id, wrong(quizA2.mc[0]));
  if (a2Error) throw new Error(`answer failed: ${a2Error.code}`);
  await storeShort(userA, a2, quizA2.sa[0], "partly_correct");
  // courseEmpty: its only Question answered correctly → no Weak Points.
  const e = await documentAttempt(userA, docE);
  const { error: eError } = await rpcAnswer(userA, e, quizE.mc[0].id, quizE.mc[0].correct);
  if (eError) throw new Error(`answer failed: ${eError.code}`);
  // B: a Weak Point of B's own.
  const b = await documentAttempt(userB, docB);
  const { error: bError } = await rpcAnswer(userB, b, quizB.mc[0].id, wrong(quizB.mc[0]));
  if (bError) throw new Error(`answer failed: ${bError.code}`);

  weakAtStart = [quizA1.mc[0].id, quizA1.mc[1].id, quizA1.sa[0], quizA2.mc[0].id, quizA2.sa[0]].sort();
}, 120_000);

afterAll(async () => {
  vi.restoreAllMocks();
  await deleteTestUsers(created);
  const admin = testAdminClient();
  for (const table of ["quiz_attempts", "quiz_attempt_questions", "question_answers", "question_skips"] as const) {
    const { data } = await admin.from(table).select("user_id").in("user_id", created);
    expect(data ?? [], table).toEqual([]);
  }
});

describe("W1: start_weak_points_quiz", () => {
  it("creates an attempt with document_id null in the Course and a snapshot of exactly the current Weak Points, positions 0..N-1", async () => {
    expect(await weakPointIds(userA, courseA)).toEqual(weakAtStart);
    const { attemptId, total } = await started(userA, courseA);
    expect(total).toBe(5);
    expect(await attemptRow(attemptId)).toMatchObject({
      user_id: userA.id,
      course_id: courseA,
      document_id: null,
      finished_at: null,
    });
    const rows = await membership(attemptId);
    expect(rows.map((row) => row.position)).toEqual([0, 1, 2, 3, 4]);
    expect(rows.every((row) => row.user_id === userA.id)).toBe(true);
    expect(rows.map((row) => row.question_id).sort()).toEqual(weakAtStart);
    attemptX = attemptId;
    snapshotX = rows.map((row) => row.question_id);
    // A reads its own snapshot under RLS, in the same order.
    const own = await userA.client
      .from("quiz_attempt_questions")
      .select("question_id")
      .eq("attempt_id", attemptX)
      .order("position");
    expect(own.error).toBeNull();
    expect((own.data ?? []).map((row) => row.question_id)).toEqual(snapshotX);
  });

  it("a new random order across starts", async () => {
    const orders = new Set<string>([snapshotX.join(",")]);
    for (let i = 0; i < 5; i++) {
      const { attemptId } = await started(userA, courseA);
      const rows = await membership(attemptId);
      expect(rows.map((row) => row.question_id).sort()).toEqual(weakAtStart);
      orders.add(rows.map((row) => row.question_id).join(","));
    }
    // 6 starts of 5 Questions (120 orders): all equal is practically impossible.
    expect(orders.size).toBeGreaterThan(1);
  });

  it("AS201 for a Course without Weak Points, and no attempt is created", async () => {
    const before = await testAdminClient().from("quiz_attempts").select("id").eq("course_id", courseEmpty);
    const { data, error } = await start(userA, courseEmpty);
    expect(data).toBeNull();
    expect(error?.code).toBe("AS201");
    const after = await testAdminClient().from("quiz_attempts").select("id").eq("course_id", courseEmpty);
    expect(after.data?.length).toBe(before.data?.length);
    expect((after.data ?? []).length).toBe(1); // only the Document quiz attempt
  });

  it("one identical P0002 for another user's Course and an unknown Course", async () => {
    const errors = [
      whole((await start(userB, courseA)).error),
      whole((await start(userA, docB.courseId)).error),
      whole((await start(userA, randomUUID())).error),
      whole((await start(userB, randomUUID())).error),
    ];
    for (const error of errors) expect(error).toEqual(errors[0]);
    expect(errors[0].code).toBe("P0002");
    // B got no attempt in A's Course.
    const { data } = await testAdminClient().from("quiz_attempts").select("id").eq("user_id", userB.id).is("document_id", null);
    expect(data).toEqual([]);
  });

  it("anon is 42501 (execute granted to authenticated only)", async () => {
    const { data, error } = await start({ ...userA, client: userClient() }, courseA);
    expect(data).toBeNull();
    expect(error?.code).toBe("42501");
  });
});

describe("W1: the Server Action startWeakPointsQuiz with the real RPC", () => {
  it("redirects to /courses/[courseId]/quiz/[attemptId] of a new weak-points attempt", async () => {
    as(userA);
    const error = await startWeakPointsQuiz(courseA).catch((e: unknown) => e);
    const match = String((error as Error).message).match(
      new RegExp(`^REDIRECT /courses/${courseA}/quiz/([0-9a-f-]{36})$`),
    );
    expect(match).not.toBeNull();
    const row = await attemptRow(match![1]);
    expect(row).toMatchObject({ user_id: userA.id, course_id: courseA, document_id: null });
    expect((await membership(match![1])).length).toBe(5);
  });

  it("AS201, P0002 (B's Course and unknown) and no session are mapped to their messages", async () => {
    as(userA);
    expect(await startWeakPointsQuiz(courseEmpty)).toEqual({ ok: false, error: MESSAGE_START_NO_WEAK_POINTS });
    expect(await startWeakPointsQuiz(docB.courseId)).toEqual({ ok: false, error: MESSAGE_START_COURSE_NOT_FOUND });
    expect(await startWeakPointsQuiz(randomUUID())).toEqual({ ok: false, error: MESSAGE_START_COURSE_NOT_FOUND });
    as(null);
    expect(await startWeakPointsQuiz(courseA)).toEqual({ ok: false, error: MESSAGE_START_SESSION_GONE });
  });
});

describe("W1: the course route's loader (loadCourseQuiz) with the real reads", () => {
  it("the snapshot in position order with each Question's Document, no answer key, nothing handled yet", async () => {
    const data = await loadCourseQuiz(userA.client, courseA, attemptX);
    expect(data.course).toMatchObject({ id: courseA, name: "IBE160 øv svake punkter" });
    expect(data.attempt).toMatchObject({ id: attemptX, finishedAt: null });
    expect(data.questions.map((question) => question.id)).toEqual(snapshotX);
    expect(data.answeredIds).toEqual([]);
    expect(data.skippedIds).toEqual([]);
    for (const question of data.questions) {
      expect(Object.keys(question).sort()).toEqual([
        "document",
        "editedByUser",
        "id",
        "jobEnded",
        "lang",
        "options",
        "question",
        "type",
        "unverifiedReason",
        "verificationStatus",
      ]);
      expect(question.unverifiedReason).toBeNull();
      const inA1 = [...quizA1.mc.map((q) => q.id), ...quizA1.sa].includes(question.id);
      expect(question.document).toEqual({
        id: inA1 ? docA1.id : docA2.id,
        fileName: inA1 ? "a.pdf" : "b.pdf",
        pageCount: PAGES,
        detectedLanguage: null,
      });
      if (question.type === "short_answer") expect(question.options).toEqual([]);
      else expect(question.options).toHaveLength(4);
    }
    expect(JSON.stringify(data)).not.toMatch(/Forklaring|Modellsvar|correct_option|source_pages/);
  });

  it("notFound() for a Document's attempt, another Course's attempt, B, a malformed or unknown id; the Document route refuses it", async () => {
    const docAttempt = await documentAttempt(userA, docA1);
    await expect(loadCourseQuiz(userA.client, courseA, docAttempt)).rejects.toThrow("NOT_FOUND");
    await expect(loadCourseQuiz(userA.client, courseEmpty, attemptX)).rejects.toThrow("NOT_FOUND");
    await expect(loadCourseQuiz(userB.client, courseA, attemptX)).rejects.toThrow("NOT_FOUND");
    await expect(loadCourseQuiz(userA.client, courseA, "not-a-uuid")).rejects.toThrow("NOT_FOUND");
    await expect(loadCourseQuiz(userA.client, courseA, randomUUID())).rejects.toThrow("NOT_FOUND");
    await expect(loadCourseQuiz(userA.client, "not-a-uuid", attemptX)).rejects.toThrow("NOT_FOUND");
    await expect(loadQuiz(userA.client, docA1.id, attemptX)).rejects.toThrow("NOT_FOUND");
  });

  it("no session → /auth/login", async () => {
    await expect(loadCourseQuiz(userClient(), courseA, attemptX)).rejects.toThrow("REDIRECT /auth/login");
  });
});

describe("W2: the snapshot is stable; only its Questions belong to the attempt", () => {
  const mcMembers = () => snapshotX.filter((id) => [...quizA1.mc, ...quizA2.mc].some((q) => q.id === id));
  const mcOf = (id: string) => [...quizA1.mc, ...quizA2.mc].find((q) => q.id === id)!;

  it("a correct answer in the attempt (answerQuestion, user session) leaves the snapshot and its order unchanged", async () => {
    const first = mcOf(mcMembers()[0]);
    as(userA);
    const result = await answerQuestion(attemptX, first.id, first.correct);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({ verdict: "correct", alreadyAnswered: false, finished: false });
    expect(await weakPointIds(userA, courseA)).not.toContain(first.id);
    expect((await membership(attemptX)).map((row) => row.question_id)).toEqual(snapshotX);
  });

  it("a new Weak Point from a Document quiz (another tab) does not join the snapshot, and is P0002 in the attempt", async () => {
    const outside = quizA1.mc[2];
    const tab = await documentAttempt(userA, docA1);
    const { error } = await rpcAnswer(userA, tab, outside.id, wrong(outside));
    expect(error).toBeNull();
    expect(await weakPointIds(userA, courseA)).toContain(outside.id);
    expect((await membership(attemptX)).map((row) => row.question_id)).toEqual(snapshotX);
    const refused = await rpcAnswer(userA, attemptX, outside.id, outside.correct);
    expect(refused.data).toBeNull();
    expect(refused.error?.code).toBe("P0002");
    as(userA);
    expect(await answerQuestion(attemptX, outside.id, outside.correct)).toEqual({
      ok: false,
      error: MESSAGE_QUESTION_NOT_FOUND,
    });
    // The reload rebuild: same order, the answered one handled.
    const data = await loadCourseQuiz(userA.client, courseA, attemptX);
    expect(data.questions.map((question) => question.id)).toEqual(snapshotX);
    expect(data.answeredIds).toEqual([mcMembers()[0]]);
  });

  it("a short answer outside the snapshot is P0002 for short_answer_context, submit_short_answer and skip_question", async () => {
    const outside = quizA1.sa[1];
    const admin = testAdminClient();
    const context = await admin.rpc("short_answer_context", {
      p_user_id: userA.id,
      p_attempt_id: attemptX,
      p_question_id: outside,
    });
    const submit = await admin.rpc("submit_short_answer", {
      p_user_id: userA.id,
      p_attempt_id: attemptX,
      p_question_id: outside,
      p_answer_text: "Svar.",
      p_verdict: "correct",
      p_feedback: "Bra.",
    });
    const skip = await admin.rpc("skip_question", {
      p_user_id: userA.id,
      p_attempt_id: attemptX,
      p_question_id: outside,
    });
    for (const result of [context, submit, skip]) {
      expect(result.data).toBeNull();
      expect(result.error?.code).toBe("P0002");
    }
    const answers = await admin.from("question_answers").select("question_id").eq("attempt_id", attemptX);
    expect((answers.data ?? []).map((row) => row.question_id)).not.toContain(outside);
  });

  it("replay (Story 3.2 decision 8): the same option returns the stored result, another option alreadyAnswered, one row", async () => {
    const second = mcOf(mcMembers()[1]);
    const firstTry = await rpcAnswer(userA, attemptX, second.id, wrong(second));
    expect(firstTry.error).toBeNull();
    expect(firstTry.data).toMatchObject({ verdict: "incorrect", alreadyAnswered: false, finished: false });
    const same = await rpcAnswer(userA, attemptX, second.id, wrong(second));
    expect(same.data).toMatchObject({ verdict: "incorrect", alreadyAnswered: false });
    const other = await rpcAnswer(userA, attemptX, second.id, second.correct);
    expect(other.data).toMatchObject({ verdict: "incorrect", chosenOption: wrong(second), alreadyAnswered: true });
    const rows = await testAdminClient()
      .from("question_answers")
      .select("question_id")
      .eq("attempt_id", attemptX)
      .eq("question_id", second.id);
    expect(rows.data).toHaveLength(1);
  });

  it("submitShortAnswer for a member (fake Claude, the Question's own Document's pages), then the last MC; not finished while a member is open", async () => {
    const member = quizA2.sa[0];
    ai.reply = { verdict: "correct", feedback: "Bra forklart." };
    as(userA);
    const result = await submitShortAnswer(attemptX, member, "Mitt svar på b.pdf.");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({ verdict: "correct", feedback: "Bra forklart.", finished: false });
    // The evaluation read b.pdf's page 2, not another Document's.
    expect(ai.contents.at(-1)).toContain("Side 2 av b.pdf.");
    expect(ai.contents.at(-1)).not.toContain("av a.pdf.");
    const third = mcOf(mcMembers()[2]);
    const answered = await rpcAnswer(userA, attemptX, third.id, third.correct);
    expect(answered.data).toMatchObject({ verdict: "correct", finished: false });
    expect((await attemptRow(attemptX)).finished_at).toBeNull();
  });

  it("the last member skipped (skipQuestion) finishes the attempt: total without the skip, weak_point_count_after equals the view of this Course only (V9)", async () => {
    const last = quizA1.sa[0];
    // V9: a Weak Point in another of A's Courses before finishing; it must
    // not be counted in this attempt's weak_point_count_after.
    const other = await documentAttempt(userA, docE);
    const otherWrong = await rpcAnswer(userA, other, quizE.mc[0].id, wrong(quizE.mc[0]));
    expect(otherWrong.error).toBeNull();
    expect(await weakPointIds(userA, courseEmpty)).toEqual([quizE.mc[0].id]);
    as(userA);
    const result = await skipQuestion(attemptX, last);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // 5 members: 2 MC correct + 1 short answer correct, 1 MC wrong, 1 skipped.
    expect(result.data).toMatchObject({ finished: true, score: 3, total: 4 });
    const row = await attemptRow(attemptX);
    expect(row.finished_at).not.toBeNull();
    expect(row).toMatchObject({ score: 3, total: 4 });
    const view = await weakPointIds(userA, courseA);
    expect(row.weak_point_count_after).toBe(view.length);
    // V9: only this Course (the other Course's Weak Point is not counted).
    const otherCourse = await weakPointIds(userA, courseEmpty);
    expect(otherCourse).toHaveLength(1);
    expect(row.weak_point_count_after).not.toBe(view.length + otherCourse.length);
    // The skipped short answer stays a Weak Point (decision 9); the correct ones left.
    expect(view).toContain(last);
    expect(view).not.toContain(quizA2.sa[0]);
    expect(result.data.weakPointCountAfter).toBe(view.length);
    // The non-member a.pdf mc2 (unanswered in the attempt) never held it open.
    const loaded = await loadCourseQuiz(userA.client, courseA, attemptX);
    expect(loaded.attempt).toMatchObject({ score: 3, total: 4 });
    expect(loaded.skippedIds).toEqual([last]);
    expect(loaded.answeredIds.sort()).toEqual(snapshotX.filter((id) => id !== last).sort());
  });

  it("after finishing, a repeated answer returns the stored result", async () => {
    const first = mcOf(mcMembers()[0]);
    const again = await rpcAnswer(userA, attemptX, first.id, first.correct);
    expect(again.error).toBeNull();
    expect(again.data).toMatchObject({ verdict: "correct", alreadyAnswered: false, finished: true, score: 3, total: 4 });
  });
});

describe("W3: the Document quiz, rights, a direct null-document attempt, cascade", () => {
  it("the Document quiz is unchanged: another Document's Question is P0002, its own works", async () => {
    const attempt = await documentAttempt(userA, docA1);
    const foreign = await rpcAnswer(userA, attempt, quizA2.mc[1].id, quizA2.mc[1].correct);
    expect(foreign.error?.code).toBe("P0002");
    const own = await rpcAnswer(userA, attempt, quizA1.mc[0].id, quizA1.mc[0].correct);
    expect(own.error).toBeNull();
    expect(own.data).toMatchObject({ verdict: "correct" });
  });

  it("students cannot insert into quiz_attempt_questions (42501)", async () => {
    const { attemptId } = await started(userA, courseA);
    const { error } = await userA.client
      .from("quiz_attempt_questions")
      .insert({ attempt_id: attemptId, question_id: quizA1.sa[1], user_id: userA.id, position: 99 });
    expect(error?.code).toBe("42501");
    expect((await membership(attemptId)).map((row) => row.question_id)).not.toContain(quizA1.sa[1]);
  });

  it("B sees none of A's membership rows and cannot answer in A's attempt", async () => {
    const rows = await userB.client.from("quiz_attempt_questions").select("question_id").eq("attempt_id", attemptX);
    expect(rows.error).toBeNull();
    expect(rows.data).toEqual([]);
    const all = await userB.client.from("quiz_attempt_questions").select("question_id");
    expect(all.data).toEqual([]);
    const { attemptId } = await started(userA, courseA);
    const target = (await membership(attemptId)).map((row) => row.question_id).find((id) =>
      [...quizA1.mc, ...quizA2.mc].some((q) => q.id === id),
    )!;
    const answer = await rpcAnswer(userB, attemptId, target, 0);
    expect(answer.data).toBeNull();
    expect(answer.error?.code).toBe("P0002");
  });

  it("the helper quiz_attempt_has_question is not callable by authenticated or anon", async () => {
    for (const client of [userA.client, userClient()]) {
      const { error } = await client.rpc("quiz_attempt_has_question" as never, {
        p_attempt_id: attemptX,
        p_document_id: null,
        p_question_id: snapshotX[0],
        p_user_id: userA.id,
      } as never);
      expect(error?.code).toBe("42501");
    }
  });

  it("a null-document attempt the student inserts directly has no snapshot and is unusable (P0002)", async () => {
    const { data, error } = await userA.client
      .from("quiz_attempts")
      .insert({ user_id: userA.id, course_id: courseA, document_id: null })
      .select("id")
      .single();
    expect(error).toBeNull();
    const direct = data!.id;
    const answer = await rpcAnswer(userA, direct, quizA1.mc[1].id, quizA1.mc[1].correct);
    expect(answer.error?.code).toBe("P0002");
    const skip = await testAdminClient().rpc("skip_question", {
      p_user_id: userA.id,
      p_attempt_id: direct,
      p_question_id: quizA1.sa[0],
    });
    expect(skip.error?.code).toBe("P0002");
    expect(await membership(direct)).toEqual([]);
    const loaded = await loadCourseQuiz(userA.client, courseA, direct);
    expect(loaded.questions).toEqual([]);
    expect((await attemptRow(direct)).finished_at).toBeNull();
  });

  it("deleting a Question removes its membership row (cascade)", async () => {
    const { attemptId, total } = await started(userA, courseA);
    const before = await membership(attemptId);
    expect(before).toHaveLength(total);
    const victim = quizA1.mc[2].id; // a Weak Point since the "other tab" answer
    expect(before.map((row) => row.question_id)).toContain(victim);
    const { error } = await testAdminClient().from("questions").delete().eq("id", victim);
    expect(error).toBeNull();
    const after = await membership(attemptId);
    expect(after.map((row) => row.question_id)).toEqual(
      before.map((row) => row.question_id).filter((id) => id !== victim),
    );
    const loaded = await loadCourseQuiz(userA.client, courseA, attemptId);
    expect(loaded.questions.map((question) => question.id)).toEqual(after.map((row) => row.question_id));
  });
});

describe("review pass 1: V10 (one row per Question) and V4 (cascade from regeneration, Document and Course)", () => {
  let course: string;
  let docP: Doc;
  let docQ: Doc;
  let docR: Doc;
  let quizP: Quiz;
  let quizQ: Quiz;
  let quizR: Quiz;
  let attemptW: string;

  beforeAll(async () => {
    course = await makeCourse(userA, "IBE160 kaskade");
    docP = await makeDocument(userA, course, "p.pdf");
    docQ = await makeDocument(userA, course, "q.pdf");
    docR = await makeDocument(userA, course, "r.pdf");
    quizP = await writeQuiz(userA, docP.id, 2, 0);
    quizQ = await writeQuiz(userA, docQ.id, 2, 0);
    quizR = await writeQuiz(userA, docR.id, 1, 0);
    // Every Question wrong once; p.pdf mc0 wrong again in a second attempt.
    for (const [doc, quiz] of [[docP, quizP], [docQ, quizQ], [docR, quizR]] as const) {
      const attempt = await documentAttempt(userA, doc);
      for (const q of quiz.mc) {
        const { error } = await rpcAnswer(userA, attempt, q.id, wrong(q));
        if (error) throw new Error(`answer failed: ${error.code}`);
      }
    }
    const again = await documentAttempt(userA, docP);
    const { error } = await rpcAnswer(userA, again, quizP.mc[0].id, wrong(quizP.mc[0]));
    if (error) throw new Error(`answer failed: ${error.code}`);
  }, 60_000);

  it("V10: two wrong answers to the same Question are one Weak Point; total is the distinct count and the snapshot ids are unique", async () => {
    const weak = await weakPointIds(userA, course);
    expect(weak).toHaveLength(5);
    expect(new Set(weak).size).toBe(5);
    const answers = await testAdminClient().from("question_answers").select("attempt_id").eq("question_id", quizP.mc[0].id);
    expect(answers.data).toHaveLength(2);
    const { attemptId, total } = await started(userA, course);
    expect(total).toBe(5);
    const ids = (await membership(attemptId)).map((row) => row.question_id);
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
    expect([...ids].sort()).toEqual(weak);
    attemptW = attemptId;
  });

  it("V4: replace_material on one Document removes its members and keeps the others (positions unchanged)", async () => {
    const before = await membership(attemptW);
    const oldP = quizP.mc.map((q) => q.id);
    quizP = await writeQuiz(userA, docP.id, 2, 0);
    expect(quizP.mc.map((q) => q.id).some((id) => oldP.includes(id))).toBe(false);
    const after = await membership(attemptW);
    expect(after).toEqual(before.filter((row) => !oldP.includes(row.question_id)));
    expect(after).toHaveLength(3);
    expect((await attemptRow(attemptW)).finished_at).toBeNull();
  });

  it("V4: deleting a Document removes its members; the attempt survives with document_id null", async () => {
    const before = await membership(attemptW);
    const qIds = quizQ.mc.map((q) => q.id);
    const { error } = await testAdminClient().from("documents").delete().eq("id", docQ.id);
    expect(error).toBeNull();
    const after = await membership(attemptW);
    expect(after).toEqual(before.filter((row) => !qIds.includes(row.question_id)));
    expect(after.map((row) => row.question_id)).toEqual([quizR.mc[0].id]);
    expect(await attemptRow(attemptW)).toMatchObject({ course_id: course, document_id: null, finished_at: null });
    const loaded = await loadCourseQuiz(userA.client, course, attemptW);
    expect(loaded.questions.map((question) => question.id)).toEqual([quizR.mc[0].id]);
  });

  it("V4: deleting the Course removes the attempt and its quiz_attempt_questions rows", async () => {
    const { error } = await testAdminClient().from("courses").delete().eq("id", course);
    expect(error).toBeNull();
    const attempt = await testAdminClient().from("quiz_attempts").select("id").eq("id", attemptW);
    expect(attempt.data).toEqual([]);
    expect(await membership(attemptW)).toEqual([]);
    const any = await testAdminClient().from("quiz_attempts").select("id").eq("course_id", course);
    expect(any.data).toEqual([]);
  });
});
