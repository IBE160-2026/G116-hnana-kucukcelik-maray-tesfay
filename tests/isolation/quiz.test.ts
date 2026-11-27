import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { acknowledgeNoticeWith } from "@/features/account/notice";
import { createCourseWith } from "@/features/courses/mutations";
import { answerQuestion } from "@/features/quiz/answer-action";
import { MESSAGE_GENERIC, MESSAGE_QUESTION_NOT_FOUND, MESSAGE_START_NO_QUESTIONS } from "@/features/quiz/messages";
import { getQuizAttempt, listAnsweredQuestionIds } from "@/features/quiz/queries";
import { startQuiz } from "@/features/quiz/start-quiz-action";
import { listQuizQuestions } from "@/features/generation/queries";
import {
  deleteTestUsers,
  signUpRandomUser,
  testAdminClient,
  userClient,
  type TestUser,
} from "../helpers/supabase";

// Isolation test for quiz_attempts, question_answers, the weak_points view
// and the answer_question RPC (Story 3.2, AD-2, AD-9, FR22, FR23), with two
// real users on dev. The real startQuiz and answerQuestion Server Actions
// run with each user's own user-session client (createClient is mocked to
// return it, since there are no request cookies here; redirect is mocked to
// throw like Next.js does). Covered:
// - the owner: "Ta quiz" creates an attempt with the Document's course_id
//   (a new one on every click; since Story 3.3 also for a Document with only
//   short-answer Questions);
//   the verdict and the answer key only in the RPC's answer (the answer
//   columns stay unreadable); idempotence with the same and another option
//   (I/O 16, 17); invalid option 22023; short-answer Question P0002;
//   finishing (Story 3.3: the last multiple-choice answer of a mixed
//   attempt does not finish it; the two short answers are skipped through
//   skip_question as service_role, then score, total without them,
//   weak_point_count_after), replay of the last answer after finishing, 55000 for a new
//   answer on a finished attempt; an attempt without a Document (inserted
//   directly, so without a Story 5.2 snapshot) is P0002 since migration
//   20261126163643 (was 22023; "Fant ikke spørsmålet" message); a stored partly_correct gives a half score (x,5 in
//   the RPC's answer and the numeric row); weak_point_count_after counts
//   the whole course (also another Document's Weak Point); the lock against
//   two (20 rounds) and three (20 rounds) concurrent last answers (finished
//   exactly once, right score and total); concurrent identical calls give
//   one row; concurrent calls with different options on one Question (10
//   rounds) give one row and exactly one alreadyAnswered replay of it;
//   weak_points (latest answer decides, tie-breaker on attempt_id).
// - user B and anon against A (I/O 25–28): no reads of A's attempts,
//   answers or Weak Points; no direct inserts (RLS, composite FK, course /
//   Document mismatch 23503, column grants), no updates or deletes, no
//   client write to question_answers at all (42501); the RPC refuses B's
//   calls on A's attempt or Questions (P0002), also for a Question A has
//   already answered in that attempt, with every option and through the
//   action (no answer key leaks), and anon (42501); A's own attempt with
//   A's Question of another Document that A answered elsewhere is P0002.
// - cascades: regeneration removes the answers but keeps the attempt and
//   its score; deleting a Question, the Document or the Course removes what
//   hangs on it.
// Documents, jobs and Questions are set up with the test-only admin client
// (no Storage object, no Claude call); only two users are created (dev
// rate-limits sign-ups) and both are deleted at the end (cascading every
// row this test created).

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

const PAGES = 3;
const created: string[] = [];
let userA: TestUser;
let userB: TestUser;

type Doc = { id: string; courseId: string };
type Mc = { id: string; correct: number };

let docA: Doc; // 4 multiple-choice (index 1 unverified) + 2 short-answer
let docAShort: Doc; // short-answer only
let docARace: Doc; // 4 multiple-choice, for the lock tests
let docAScore: Doc; // 3 multiple-choice, for the half score and the course-wide count
let docAScore2: Doc; // 1 multiple-choice, in docAScore's course
let docB: Doc; // 2 multiple-choice
let mcA: Mc[] = [];
let saA: string[] = [];
let mcRace: Mc[] = [];
let mcScore: Mc[] = [];
let mcScore2: Mc[] = [];
let mcB: Mc[] = [];

const UNVERIFIED_REASON = "Ikke støttet av teksten på side 2.";

/** Acts as `user` in the Server Actions (its own user-session client). */
function as(user: TestUser) {
  createClientMock.mockResolvedValue(user.client);
}

/** A new Document, in a new Course named `name` or in the Course `courseId`. */
async function makeDocument(user: TestUser, name: string, courseId?: string): Promise<Doc> {
  let course = courseId;
  if (!course) {
    const created = await createCourseWith(user.client, { name });
    if (!created.ok) throw new Error(created.error);
    course = created.data.id;
  }
  const id = randomUUID();
  const { error } = await testAdminClient()
    .from("documents")
    .insert({
      id,
      user_id: user.id,
      course_id: course,
      file_name: "uke9.pdf",
      storage_path: `${user.id}/${id}/uke9.pdf`,
      size_bytes: 1000,
      page_count: PAGES,
      status: "ready",
    });
  if (error) throw new Error(`document insert failed: ${error.code}`);
  return { id, courseId: course };
}

/**
 * Writes the Document's quiz as a job would (replace_material): `mc`
 * multiple-choice Questions (option i % 4 correct) then `sa` short-answer
 * ones. Returns the multiple-choice ids with their correct option and the
 * short-answer ids, in position order.
 */
async function writeQuiz(
  user: TestUser,
  documentId: string,
  mc: number,
  sa: number,
): Promise<{ mc: Mc[]; sa: string[] }> {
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
      question: `Flervalg ${i + 1}?`,
      options: [`A${i}`, `B${i}`, `C${i}`, `D${i}`],
      correct_option: i % 4,
      explanation: `Forklaring ${i + 1}.`,
      model_answer: null,
      source_pages: [(i % PAGES) + 1],
    })),
    ...Array.from({ length: sa }, (_, i) => ({
      position: mc + i,
      type: "short_answer",
      question: `Kortsvar ${i + 1}?`,
      options: null,
      correct_option: null,
      explanation: null,
      model_answer: `Modellsvar ${i + 1}.`,
      source_pages: [1],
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
    mc: all
      .filter((q) => q.type === "multiple_choice")
      .map((q) => ({ id: q.id, correct: q.correct_option! })),
    sa: all.filter((q) => q.type === "short_answer").map((q) => q.id),
  };
}

/** startQuiz as `user`; returns the new attempt's id from the redirect. */
async function startAs(user: TestUser, documentId: string): Promise<string> {
  as(user);
  const error = await startQuiz(documentId).then(
    (result) => new Error(`no redirect: ${JSON.stringify(result)}`),
    (e: unknown) => e as Error,
  );
  const match = error.message.match(/^REDIRECT \/documents\/([^/]+)\/quiz\/([^/]+)$/);
  if (!match) throw error;
  expect(match[1]).toBe(documentId);
  return match[2];
}

/** A raw attempt insert with the user's own client (as the action does). */
async function insertAttempt(user: TestUser, doc: Doc): Promise<string> {
  const { data, error } = await user.client
    .from("quiz_attempts")
    .insert({ user_id: user.id, course_id: doc.courseId, document_id: doc.id })
    .select("id")
    .single();
  if (error || !data) throw new Error(`attempt insert failed: ${error?.code}`);
  return data.id;
}

function rpc(user: TestUser | ReturnType<typeof userClient>, attemptId: string, questionId: string, option: number) {
  const client = "password" in user ? user.client : user;
  return client.rpc("answer_question", {
    p_attempt_id: attemptId,
    p_question_id: questionId,
    p_chosen_option: option,
  });
}

async function answerRows(attemptId: string) {
  const { data, error } = await testAdminClient()
    .from("question_answers")
    .select("question_id, user_id, chosen_option, verdict, answered_at")
    .eq("attempt_id", attemptId);
  expect(error).toBeNull();
  return data ?? [];
}

async function attemptRow(attemptId: string) {
  const { data, error } = await testAdminClient()
    .from("quiz_attempts")
    .select("id, user_id, course_id, document_id, finished_at, score, total, weak_point_count_after")
    .eq("id", attemptId)
    .maybeSingle();
  expect(error).toBeNull();
  return data;
}

async function weakPointIds(user: TestUser): Promise<string[]> {
  const { data, error } = await user.client.from("weak_points").select("question_id");
  expect(error).toBeNull();
  return (data ?? []).map((row) => row.question_id ?? "").sort();
}

const wrong = (q: Mc) => (q.correct + 1) % 4;

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  userA = await signUpRandomUser("quiz");
  created.push(userA.id);
  userB = await signUpRandomUser("quiz");
  created.push(userB.id);
  for (const user of [userA, userB]) {
    const ack = await acknowledgeNoticeWith(user.client);
    if (!ack.ok) throw new Error(`acknowledge failed: ${ack.error}`);
  }
  docA = await makeDocument(userA, "IBE160 quiz");
  docAShort = await makeDocument(userA, "IBE160 kortsvar");
  docARace = await makeDocument(userA, "IBE160 kappløp");
  docAScore = await makeDocument(userA, "IBE160 poeng");
  docAScore2 = await makeDocument(userA, "", docAScore.courseId);
  docB = await makeDocument(userB, "IBE160 quiz B");
  ({ mc: mcA, sa: saA } = await writeQuiz(userA, docA.id, 4, 2));
  await writeQuiz(userA, docAShort.id, 0, 2);
  ({ mc: mcRace } = await writeQuiz(userA, docARace.id, 4, 0));
  ({ mc: mcScore } = await writeQuiz(userA, docAScore.id, 3, 0));
  ({ mc: mcScore2 } = await writeQuiz(userA, docAScore2.id, 1, 0));
  ({ mc: mcB } = await writeQuiz(userB, docB.id, 2, 0));
  const unverified = await testAdminClient()
    .from("questions")
    .update({ verification_status: "unverified", unverified_reason: UNVERIFIED_REASON })
    .eq("id", mcA[1].id);
  if (unverified.error) throw new Error(`unverified update failed: ${unverified.error.code}`);
}, 120_000);

afterAll(async () => {
  vi.restoreAllMocks();
  await deleteTestUsers(created);
  // Every row of this test hangs on the two users (on delete cascade).
  const admin = testAdminClient();
  for (const table of ["quiz_attempts", "question_answers"] as const) {
    const { data } = await admin.from(table).select("user_id").in("user_id", created);
    expect(data ?? []).toEqual([]);
  }
});

describe("quiz: the owner", () => {
  let attempt: string;

  it("listQuizQuestions as A: both types in position order (Story 3.3), no answer key", async () => {
    const questions = await listQuizQuestions(userA.client, docA.id);
    expect(questions.map((q) => q.id)).toEqual([...mcA.map((q) => q.id), ...saA]);
    expect(questions.map((q) => q.type)).toEqual([
      ...mcA.map(() => "multiple_choice"),
      ...saA.map(() => "short_answer"),
    ]);
    expect(questions[mcA.length].options).toEqual([]);
    expect(questions[1]).toMatchObject({ verificationStatus: "unverified", unverifiedReason: null });
  });

  it("the answer columns stay unreadable for the student", async () => {
    for (const column of ["correct_option", "explanation", "model_answer"]) {
      const { error } = await userA.client.from("questions").select(column).eq("id", mcA[0].id);
      expect(error?.code, column).toBe("42501");
    }
  });

  it("Ta quiz (startQuiz) creates an attempt with the Document's course_id; a new one on every click", async () => {
    attempt = await startAs(userA, docA.id);
    expect(await attemptRow(attempt)).toMatchObject({
      user_id: userA.id,
      course_id: docA.courseId,
      document_id: docA.id,
      finished_at: null,
      score: null,
      total: null,
      weak_point_count_after: null,
    });
    const second = await startAs(userA, docA.id);
    expect(second).not.toBe(attempt);
    expect(await attemptRow(second)).toMatchObject({ document_id: docA.id, finished_at: null });
    expect(await attemptRow(attempt)).toMatchObject({ finished_at: null });
    // A's own read, as loadQuiz does it.
    expect(await getQuizAttempt(userA.client, docA.id, attempt)).toMatchObject({ id: attempt, finishedAt: null });
    // The same attempt id under another Document is not found.
    expect(await getQuizAttempt(userA.client, docARace.id, attempt)).toBeNull();
  });

  it("Story 3.3: Ta quiz for a Document with only short-answer Questions creates an attempt", async () => {
    const shortAttempt = await startAs(userA, docAShort.id);
    expect(await attemptRow(shortAttempt)).toMatchObject({ document_id: docAShort.id, finished_at: null });
  });

  it("Ta quiz for a Document without Questions is refused and creates nothing", async () => {
    const empty = await makeDocument(userA, "", docAShort.courseId);
    as(userA);
    expect(await startQuiz(empty.id)).toEqual({ ok: false, error: MESSAGE_START_NO_QUESTIONS });
    const { data } = await testAdminClient().from("quiz_attempts").select("id").eq("document_id", empty.id);
    expect(data).toEqual([]);
  });

  it("a wrong answer: the verdict and the answer key only in the RPC's answer; stored; a Weak Point at once", async () => {
    as(userA);
    const q = mcA[1];
    const result = await answerQuestion(attempt, q.id, wrong(q));
    expect(result).toEqual({
      ok: true,
      data: {
        questionId: q.id,
        verdict: "incorrect",
        chosenOption: wrong(q),
        correctOption: q.correct,
        explanation: "Forklaring 2.",
        sourcePages: [2],
        unverifiedReason: UNVERIFIED_REASON,
        alreadyAnswered: false,
        finished: false,
        score: null,
        total: null,
        weakPointCountAfter: null,
        // Story 5.3: read only when the attempt finishes.
        previousWeakPointCount: null,
      },
    });
    expect(await answerRows(attempt)).toEqual([
      expect.objectContaining({ question_id: q.id, user_id: userA.id, chosen_option: wrong(q), verdict: "incorrect" }),
    ]);
    expect(await listAnsweredQuestionIds(userA.client, attempt)).toEqual([q.id]);
    expect(await weakPointIds(userA)).toEqual([q.id]);
    const { data } = await userA.client.from("weak_points").select("*").eq("question_id", q.id).single();
    expect(data).toMatchObject({
      user_id: userA.id,
      document_id: docA.id,
      course_id: docA.courseId,
      attempt_id: attempt,
      verdict: "incorrect",
    });
  });

  it("the same call again: the same result, no new row, no error (I/O 16)", async () => {
    const q = mcA[1];
    const again = await rpc(userA, attempt, q.id, wrong(q));
    expect(again.error).toBeNull();
    expect(again.data).toMatchObject({ verdict: "incorrect", chosenOption: wrong(q), alreadyAnswered: false });
    expect(await answerRows(attempt)).toHaveLength(1);
  });

  it("another option for an answered Question: the stored result with alreadyAnswered, nothing changed (I/O 17)", async () => {
    const q = mcA[1];
    const before = await answerRows(attempt);
    const other = await rpc(userA, attempt, q.id, q.correct);
    expect(other.error).toBeNull();
    expect(other.data).toMatchObject({
      verdict: "incorrect",
      chosenOption: wrong(q),
      correctOption: q.correct,
      explanation: "Forklaring 2.",
      sourcePages: [2],
      unverifiedReason: UNVERIFIED_REASON,
      alreadyAnswered: true,
      finished: false,
    });
    expect(await answerRows(attempt)).toEqual(before);
  });

  it("an invalid option is 22023 and stores nothing; through the action it is the generic retry message", async () => {
    for (const option of [4, 99, -1]) {
      const { error } = await rpc(userA, attempt, mcA[0].id, option);
      expect(error?.code, String(option)).toBe("22023");
    }
    as(userA);
    expect(await answerQuestion(attempt, mcA[0].id, 4)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(await answerRows(attempt)).toHaveLength(1);
  });

  it("a short-answer Question, an unknown Question or attempt is P0002", async () => {
    expect((await rpc(userA, attempt, saA[0], 0)).error?.code).toBe("P0002");
    expect((await rpc(userA, attempt, randomUUID(), 0)).error?.code).toBe("P0002");
    expect((await rpc(userA, randomUUID(), mcA[0].id, 0)).error?.code).toBe("P0002");
    // A Question of another of A's Documents.
    expect((await rpc(userA, attempt, mcRace[0].id, 0)).error?.code).toBe("P0002");
    expect(await answerRows(attempt)).toHaveLength(1);
  });

  it("V6: A's own attempt without a Document (document_id null, no Story 5.2 snapshot) is P0002; through the action the not-found message", async () => {
    const { data, error } = await userA.client
      .from("quiz_attempts")
      .insert({ user_id: userA.id, course_id: docA.courseId, document_id: null })
      .select("id")
      .single();
    expect(error).toBeNull();
    const noDocument = data!.id;
    const raw = await rpc(userA, noDocument, mcA[0].id, mcA[0].correct);
    // Story 5.2 (migration 20261126163643): the 22023 guard is gone; the
    // Question is not in the attempt's (empty) snapshot, so P0002.
    expect(raw.error?.code).toBe("P0002");
    expect(raw.data).toBeNull();
    as(userA);
    expect(await answerQuestion(noDocument, mcA[0].id, mcA[0].correct)).toEqual({
      ok: false,
      error: MESSAGE_QUESTION_NOT_FOUND,
    });
    expect(await answerRows(noDocument)).toEqual([]);
    expect(await attemptRow(noDocument)).toMatchObject({ finished_at: null, score: null });
  });

  it("the last answer finishes the attempt: score, total (skipped short answers not counted), weak_point_count_after", async () => {
    as(userA);
    // q0 right, q2 wrong, q3 right (q1 wrong already).
    expect((await answerQuestion(attempt, mcA[0].id, mcA[0].correct)).ok).toBe(true);
    expect((await answerQuestion(attempt, mcA[2].id, wrong(mcA[2]))).ok).toBe(true);
    // Story 3.3: the last multiple-choice answer of a mixed attempt does not finish it.
    const lastMc = await answerQuestion(attempt, mcA[3].id, mcA[3].correct);
    expect(lastMc).toMatchObject({ ok: true, data: { verdict: "correct", finished: false, score: null, total: null } });
    expect((await attemptRow(attempt))?.finished_at).toBeNull();
    const skip = (questionId: string) =>
      testAdminClient().rpc("skip_question", { p_user_id: userA.id, p_attempt_id: attempt, p_question_id: questionId });
    expect((await skip(saA[0])).data).toMatchObject({ finished: false });
    const last = await skip(saA[1]);
    expect(last.error).toBeNull();
    expect(last.data).toMatchObject({ finished: true, score: 2, total: 4, weakPointCountAfter: 2 });
    const row = await attemptRow(attempt);
    expect(row).toMatchObject({ score: 2, total: 4, weak_point_count_after: 2 });
    expect(row?.finished_at).not.toBeNull();
    expect(await weakPointIds(userA)).toEqual([mcA[1].id, mcA[2].id].sort());
    expect(await getQuizAttempt(userA.client, docA.id, attempt)).toMatchObject({ score: 2, total: 4 });
  });

  it("replaying the last answer after finishing is the stored result (not 55000)", async () => {
    const replay = await rpc(userA, attempt, mcA[3].id, mcA[3].correct);
    expect(replay.error).toBeNull();
    expect(replay.data).toMatchObject({ verdict: "correct", finished: true, score: 2, total: 4, alreadyAnswered: false });
    const other = await rpc(userA, attempt, mcA[3].id, wrong(mcA[3]));
    expect(other.data).toMatchObject({ verdict: "correct", chosenOption: mcA[3].correct, alreadyAnswered: true, finished: true });
  });

  it("a new answer on a finished attempt is 55000 (a Question added after it finished)", async () => {
    const admin = testAdminClient();
    const job = await admin
      .from("questions")
      .select("generation_job_id")
      .eq("id", mcA[0].id)
      .single();
    const extra = await admin
      .from("questions")
      .insert({
        user_id: userA.id,
        document_id: docA.id,
        generation_job_id: job.data!.generation_job_id,
        position: 100,
        type: "multiple_choice",
        question: "Ekstra?",
        options: ["a", "b", "c", "d"],
        correct_option: 0,
        explanation: "Fordi a.",
        source_pages: [1],
      })
      .select("id")
      .single();
    expect(extra.error).toBeNull();
    const { error } = await rpc(userA, attempt, extra.data!.id, 0);
    expect(error?.code).toBe("55000");
    expect(await answerRows(attempt)).toHaveLength(4);
    await admin.from("questions").delete().eq("id", extra.data!.id);
  });

  it("weak_points: the latest answer across attempts decides", async () => {
    const q = mcA[2];
    expect(await weakPointIds(userA)).toContain(q.id);
    const second = await insertAttempt(userA, docA);
    expect((await rpc(userA, second, q.id, q.correct)).data).toMatchObject({ verdict: "correct" });
    expect(await weakPointIds(userA)).not.toContain(q.id);
    const third = await insertAttempt(userA, docA);
    expect((await rpc(userA, third, q.id, wrong(q))).data).toMatchObject({ verdict: "incorrect" });
    expect(await weakPointIds(userA)).toContain(q.id);
  });

  it("weak_points: equal answered_at → the larger attempt_id wins", async () => {
    const q = mcA[0];
    const admin = testAdminClient();
    const one = await insertAttempt(userA, docA);
    const two = await insertAttempt(userA, docA);
    expect((await rpc(userA, one, q.id, q.correct)).error).toBeNull();
    expect((await rpc(userA, two, q.id, wrong(q))).error).toBeNull();
    // Every answer of q at the same time, so only attempt_id orders them.
    const same = "2030-01-01T00:00:00Z";
    const tie = await admin.from("question_answers").update({ answered_at: same }).eq("question_id", q.id);
    expect(tie.error).toBeNull();
    const rows = (await admin.from("question_answers").select("attempt_id, verdict").eq("question_id", q.id)).data ?? [];
    const winner = [...rows].sort((a, b) => (a.attempt_id < b.attempt_id ? 1 : -1))[0];
    const { data } = await userA.client.from("weak_points").select("attempt_id").eq("question_id", q.id);
    if (winner.verdict === "correct") {
      expect(data).toEqual([]);
    } else {
      expect(data).toEqual([{ attempt_id: winner.attempt_id }]);
    }
    // Flip the verdicts: the winner (largest attempt_id) still decides.
    for (const row of rows) {
      await admin
        .from("question_answers")
        .update({ verdict: row.attempt_id === winner.attempt_id ? "incorrect" : "correct" })
        .eq("question_id", q.id)
        .eq("attempt_id", row.attempt_id);
    }
    expect((await userA.client.from("weak_points").select("attempt_id").eq("question_id", q.id)).data).toEqual([
      { attempt_id: winner.attempt_id },
    ]);
    for (const row of rows) {
      await admin
        .from("question_answers")
        .update({ verdict: row.attempt_id === winner.attempt_id ? "correct" : "incorrect" })
        .eq("question_id", q.id)
        .eq("attempt_id", row.attempt_id);
    }
    expect((await userA.client.from("weak_points").select("attempt_id").eq("question_id", q.id)).data).toEqual([]);
  });
});

describe("quiz: the score and weak_point_count_after (Decision 7)", () => {
  it("V7: a stored partly_correct counts half: score x,5 in the RPC's answer and the numeric row", async () => {
    const attempt = await insertAttempt(userA, docAScore);
    expect((await rpc(userA, attempt, mcScore[0].id, mcScore[0].correct)).error).toBeNull();
    expect((await rpc(userA, attempt, mcScore[1].id, wrong(mcScore[1]))).error).toBeNull();
    // 3.2 never stores partly_correct itself (short answers are Story 3.3).
    const partly = await testAdminClient()
      .from("question_answers")
      .update({ verdict: "partly_correct" })
      .eq("attempt_id", attempt)
      .eq("question_id", mcScore[1].id);
    expect(partly.error).toBeNull();
    const last = await rpc(userA, attempt, mcScore[2].id, mcScore[2].correct);
    expect(last.error).toBeNull();
    expect(last.data).toMatchObject({ verdict: "correct", finished: true, score: 2.5, total: 3 });
    const row = await attemptRow(attempt);
    expect(row?.score).toBe(2.5);
    expect(row?.total).toBe(3);
    expect(row?.finished_at).not.toBeNull();
  });

  it("V8: weak_point_count_after counts the whole course, also another Document's Weak Point", async () => {
    const attempt = await insertAttempt(userA, docAScore);
    expect((await rpc(userA, attempt, mcScore[0].id, wrong(mcScore[0]))).data).toMatchObject({ verdict: "incorrect" });
    expect((await rpc(userA, attempt, mcScore[1].id, mcScore[1].correct)).error).toBeNull();
    // A wrong answer on the second Document of the same Course, in its own attempt.
    const other = await insertAttempt(userA, docAScore2);
    expect((await rpc(userA, other, mcScore2[0].id, wrong(mcScore2[0]))).data).toMatchObject({
      verdict: "incorrect",
      finished: true,
    });
    const last = await rpc(userA, attempt, mcScore[2].id, mcScore[2].correct);
    expect(last.error).toBeNull();
    const after = (last.data as { weakPointCountAfter: number }).weakPointCountAfter;

    const inCourse = await userA.client
      .from("weak_points")
      .select("question_id, document_id")
      .eq("course_id", docAScore.courseId);
    expect(inCourse.error).toBeNull();
    const courseRows = inCourse.data ?? [];
    const onDocument = courseRows.filter((row) => row.document_id === docAScore.id);
    // mcScore[0] (this Document) and mcScore2[0] (the other Document).
    expect(courseRows.map((row) => row.question_id).sort()).toEqual([mcScore[0].id, mcScore2[0].id].sort());
    expect(onDocument).toHaveLength(1);
    expect(after).toBe(courseRows.length);
    expect(after).toBe(2);
    // Course-wide, not user-wide: A has Weak Points in other Courses too.
    const all = await userA.client.from("weak_points").select("question_id");
    expect((all.data ?? []).length).toBeGreaterThan(after);
    expect(await attemptRow(attempt)).toMatchObject({ weak_point_count_after: 2, score: 2, total: 3 });
  });
});

describe("quiz: the lock (Decision 7)", () => {
  it("V3: two concurrent last answers finish the attempt exactly once (20 rounds)", async () => {
    for (let round = 0; round < 20; round++) {
      const attempt = await insertAttempt(userA, docARace);
      expect((await rpc(userA, attempt, mcRace[0].id, mcRace[0].correct)).error).toBeNull();
      expect((await rpc(userA, attempt, mcRace[1].id, mcRace[1].correct)).error).toBeNull();
      const results = await Promise.all([
        rpc(userA, attempt, mcRace[2].id, mcRace[2].correct),
        rpc(userA, attempt, mcRace[3].id, wrong(mcRace[3])),
      ]);
      for (const result of results) expect(result.error).toBeNull();
      const finished = results.filter((r) => (r.data as { finished: boolean }).finished);
      expect(finished, `round ${round}`).toHaveLength(1);
      expect(finished[0].data).toMatchObject({ score: 3, total: 4 });
      const row = await attemptRow(attempt);
      expect(row).toMatchObject({ score: 3, total: 4 });
      expect(row?.finished_at).not.toBeNull();
      expect(await answerRows(attempt)).toHaveLength(4);
    }
  }, 180_000);

  it("V3: three concurrent last answers finish the attempt exactly once (20 rounds)", async () => {
    for (let round = 0; round < 20; round++) {
      const attempt = await insertAttempt(userA, docARace);
      expect((await rpc(userA, attempt, mcRace[0].id, mcRace[0].correct)).error).toBeNull();
      const results = await Promise.all([
        rpc(userA, attempt, mcRace[1].id, mcRace[1].correct),
        rpc(userA, attempt, mcRace[2].id, wrong(mcRace[2])),
        rpc(userA, attempt, mcRace[3].id, mcRace[3].correct),
      ]);
      for (const result of results) expect(result.error).toBeNull();
      const finished = results.filter((r) => (r.data as { finished: boolean }).finished);
      expect(finished, `round ${round}`).toHaveLength(1);
      expect(finished[0].data).toMatchObject({ score: 3, total: 4 });
      const row = await attemptRow(attempt);
      expect(row).toMatchObject({ score: 3, total: 4 });
      expect(row?.finished_at).not.toBeNull();
      expect(await answerRows(attempt)).toHaveLength(4);
    }
  }, 180_000);

  it("B2/V2: concurrent calls with different options on one Question: one row, exactly one alreadyAnswered replay of it (10 rounds)", async () => {
    type Replay = { verdict: string; chosenOption: number; alreadyAnswered: boolean; correctOption: number };
    const q = mcRace[0];
    for (let round = 0; round < 10; round++) {
      const attempt = await insertAttempt(userA, docARace);
      const results = await Promise.all([rpc(userA, attempt, q.id, wrong(q)), rpc(userA, attempt, q.id, q.correct)]);
      for (const result of results) expect(result.error, `round ${round}`).toBeNull();
      const rows = await answerRows(attempt);
      expect(rows, `round ${round}`).toHaveLength(1);
      const stored = rows[0];
      const data = results.map((r) => r.data as Replay);
      const replays = data.filter((d) => d.alreadyAnswered);
      const fresh = data.filter((d) => !d.alreadyAnswered);
      expect(replays, `round ${round}`).toHaveLength(1);
      expect(fresh, `round ${round}`).toHaveLength(1);
      // Both report the stored choice and verdict (the replay shows the stored answer).
      for (const d of data) {
        expect(d.chosenOption).toBe(stored.chosen_option);
        expect(d.verdict).toBe(stored.verdict);
        expect(d.correctOption).toBe(q.correct);
      }
    }
  }, 180_000);

  it("concurrent identical calls give one row and the same verdict", async () => {
    const attempt = await insertAttempt(userA, docARace);
    const q = mcRace[0];
    const results = await Promise.all([
      rpc(userA, attempt, q.id, wrong(q)),
      rpc(userA, attempt, q.id, wrong(q)),
      rpc(userA, attempt, q.id, wrong(q)),
    ]);
    for (const result of results) {
      expect(result.error).toBeNull();
      expect(result.data).toMatchObject({ verdict: "incorrect", chosenOption: wrong(q), alreadyAnswered: false });
    }
    expect(await answerRows(attempt)).toHaveLength(1);
  });
});

describe("quiz: user B and anon against A's quiz (I/O 25–28)", () => {
  let attemptA: string;

  beforeAll(async () => {
    attemptA = await insertAttempt(userA, docA);
    const answered = await rpc(userA, attemptA, mcA[1].id, wrong(mcA[1]));
    if (answered.error) throw new Error(`answer failed: ${answered.error.code}`);
  });

  it("B cannot read A's attempts, answers or Weak Points", async () => {
    const attempts = await userB.client.from("quiz_attempts").select("id").eq("id", attemptA);
    expect(attempts.error).toBeNull();
    expect(attempts.data).toEqual([]);
    expect(await getQuizAttempt(userB.client, docA.id, attemptA)).toBeNull();
    const answers = await userB.client.from("question_answers").select("question_id").eq("attempt_id", attemptA);
    expect(answers.error).toBeNull();
    expect(answers.data).toEqual([]);
    expect(await listAnsweredQuestionIds(userB.client, attemptA)).toEqual([]);
    expect(await weakPointIds(userB)).toEqual([]);
    const all = await userB.client.from("quiz_attempts").select("user_id");
    expect((all.data ?? []).every((row) => row.user_id === userB.id)).toBe(true);
  });

  it("A reads only A's rows", async () => {
    const attempts = await userA.client.from("quiz_attempts").select("user_id");
    expect((attempts.data ?? []).length).toBeGreaterThan(0);
    expect((attempts.data ?? []).every((row) => row.user_id === userA.id)).toBe(true);
    const answers = await userA.client.from("question_answers").select("user_id");
    expect((answers.data ?? []).every((row) => row.user_id === userA.id)).toBe(true);
  });

  it("the RPC as B: A's attempt or A's Question is P0002, nothing stored; through the action the reload message", async () => {
    const own = await insertAttempt(userB, docB);
    expect((await rpc(userB, attemptA, mcA[0].id, 0)).error?.code).toBe("P0002");
    expect((await rpc(userB, own, mcA[0].id, 0)).error?.code).toBe("P0002");
    expect((await rpc(userB, attemptA, mcB[0].id, 0)).error?.code).toBe("P0002");
    as(userB);
    expect(await answerQuestion(attemptA, mcA[0].id, 0)).toEqual({ ok: false, error: MESSAGE_QUESTION_NOT_FOUND });
    expect(await answerRows(attemptA)).toHaveLength(1);
    expect(await answerRows(own)).toEqual([]);
    // Positive control for B.
    expect((await rpc(userB, own, mcB[0].id, mcB[0].correct)).data).toMatchObject({ verdict: "correct" });
  });

  it("V1: B with A's attempt and a Question A has ALREADY answered in it: P0002 for every option, no answer key; through the action the reload message", async () => {
    const answered = mcA[1];
    expect((await answerRows(attemptA)).map((row) => row.question_id)).toEqual([answered.id]);
    for (const option of [0, 1, 2, 3]) {
      const { data, error } = await rpc(userB, attemptA, answered.id, option);
      expect(error?.code, String(option)).toBe("P0002");
      expect(data, String(option)).toBeNull();
      // The error itself carries no part of A's stored answer or answer key.
      const text = JSON.stringify(error);
      expect(text).not.toMatch(/correctOption|chosenOption|verdict|Forklaring|incorrect|alreadyAnswered/);
    }
    as(userB);
    for (const option of [0, 1, 2, 3]) {
      const result = await answerQuestion(attemptA, answered.id, option);
      expect(result, String(option)).toEqual({ ok: false, error: MESSAGE_QUESTION_NOT_FOUND });
      expect(JSON.stringify(result)).not.toMatch(/correctOption|verdict|alreadyAnswered/);
    }
    // Nothing changed for A.
    expect(await answerRows(attemptA)).toEqual([
      expect.objectContaining({ question_id: answered.id, user_id: userA.id, chosen_option: wrong(answered), verdict: "incorrect" }),
    ]);
  });

  it("V1: A's own attempt with A's Question of another Document, already answered in another attempt: P0002", async () => {
    // mcRace[0] is answered by A in a docARace attempt.
    const raceAttempt = await insertAttempt(userA, docARace);
    expect((await rpc(userA, raceAttempt, mcRace[0].id, mcRace[0].correct)).error).toBeNull();
    for (const option of [0, 1, 2, 3]) {
      const { data, error } = await rpc(userA, attemptA, mcRace[0].id, option);
      expect(error?.code, String(option)).toBe("P0002");
      expect(data).toBeNull();
    }
    as(userA);
    expect(await answerQuestion(attemptA, mcRace[0].id, mcRace[0].correct)).toEqual({
      ok: false,
      error: MESSAGE_QUESTION_NOT_FOUND,
    });
    expect((await answerRows(attemptA)).map((row) => row.question_id)).toEqual([mcA[1].id]);
  });

  it("anon: no execute on the RPC and no reads", async () => {
    const anon = userClient();
    expect((await rpc(anon, attemptA, mcA[0].id, 0)).error?.code).toBe("42501");
    for (const table of ["quiz_attempts", "question_answers", "weak_points"] as const) {
      // The view is typed apart from the tables; the same select on each.
      const { data, error } = await anon.from(table as "quiz_attempts").select("user_id");
      expect(error?.code, table).toBe("42501");
      expect(data).toBeNull();
    }
    const insert = await anon
      .from("quiz_attempts")
      .insert({ user_id: userA.id, course_id: docA.courseId, document_id: docA.id });
    expect(insert.error?.code).toBe("42501");
    expect(await answerRows(attemptA)).toHaveLength(1);
  });

  it("direct inserts into quiz_attempts: A's user_id (RLS), A's Document under B (FK), course mismatch (FK)", async () => {
    const asA = await userB.client
      .from("quiz_attempts")
      .insert({ user_id: userA.id, course_id: docA.courseId, document_id: docA.id });
    expect(asA.error?.code).toBe("42501");
    const foreignDoc = await userB.client
      .from("quiz_attempts")
      .insert({ user_id: userB.id, course_id: docA.courseId, document_id: docA.id });
    expect(foreignDoc.error?.code).toBe("23503");
    const foreignCourse = await userB.client
      .from("quiz_attempts")
      .insert({ user_id: userB.id, course_id: docA.courseId, document_id: null });
    expect(foreignCourse.error?.code).toBe("23503");
    // I/O 27: A's own Document with A's other Course.
    const mismatch = await userA.client
      .from("quiz_attempts")
      .insert({ user_id: userA.id, course_id: docARace.courseId, document_id: docA.id });
    expect(mismatch.error?.code).toBe("23503");
    const { data } = await testAdminClient()
      .from("quiz_attempts")
      .select("id")
      .eq("document_id", docA.id)
      .eq("course_id", docARace.courseId);
    expect(data).toEqual([]);
  });

  it("the client can send only user_id, course_id and document_id; no update or delete, even its own", async () => {
    for (const extra of [
      { finished_at: "2030-01-01T00:00:00Z" },
      { score: 10 },
      { total: 10 },
      { weak_point_count_after: 0 },
      { id: randomUUID() },
      { started_at: "2000-01-01T00:00:00Z" },
    ]) {
      const { error } = await userA.client
        .from("quiz_attempts")
        .insert({ user_id: userA.id, course_id: docA.courseId, document_id: docA.id, ...extra });
      expect(error?.code, Object.keys(extra)[0]).toBe("42501");
    }
    const before = await attemptRow(attemptA);
    for (const values of [{ score: 10 }, { finished_at: "2030-01-01T00:00:00Z" }, { document_id: null }]) {
      const { error } = await userA.client.from("quiz_attempts").update(values).eq("id", attemptA);
      expect(error?.code).toBe("42501");
    }
    const removed = await userA.client.from("quiz_attempts").delete().eq("id", attemptA);
    expect(removed.error?.code).toBe("42501");
    const byB = await userB.client.from("quiz_attempts").update({ score: 1 }).eq("id", attemptA);
    expect(byB.error?.code).toBe("42501");
    expect(await attemptRow(attemptA)).toEqual(before);
  });

  it("no client writes to question_answers at all (I/O 28)", async () => {
    const own = await userA.client.from("question_answers").insert({
      attempt_id: attemptA,
      question_id: mcA[0].id,
      user_id: userA.id,
      chosen_option: 0,
      verdict: "correct",
    });
    expect(own.error?.code).toBe("42501");
    const byB = await userB.client.from("question_answers").insert({
      attempt_id: attemptA,
      question_id: mcA[0].id,
      user_id: userA.id,
      chosen_option: 0,
      verdict: "correct",
    });
    expect(byB.error?.code).toBe("42501");
    const update = await userA.client
      .from("question_answers")
      .update({ verdict: "correct" })
      .eq("attempt_id", attemptA);
    expect(update.error?.code).toBe("42501");
    const removed = await userA.client.from("question_answers").delete().eq("attempt_id", attemptA);
    expect(removed.error?.code).toBe("42501");
    expect(await answerRows(attemptA)).toEqual([
      expect.objectContaining({ question_id: mcA[1].id, verdict: "incorrect" }),
    ]);
  });
});

describe("quiz: cascades", () => {
  it("regeneration removes the answers (and Weak Points) but keeps the attempts and their scores", async () => {
    const attempts = (
      await testAdminClient().from("quiz_attempts").select("id, score, total, finished_at").eq("document_id", docA.id)
    ).data!;
    expect(attempts.length).toBeGreaterThan(0);
    const oldIds = mcA.map((q) => q.id);
    ({ mc: mcA, sa: saA } = await writeQuiz(userA, docA.id, 2, 0));
    const answers = await testAdminClient().from("question_answers").select("question_id").in("question_id", oldIds);
    expect(answers.data).toEqual([]);
    const weak = await weakPointIds(userA);
    for (const id of oldIds) expect(weak).not.toContain(id);
    const after = (
      await testAdminClient().from("quiz_attempts").select("id, score, total, finished_at").eq("document_id", docA.id)
    ).data!;
    expect(after.sort((a, b) => a.id.localeCompare(b.id))).toEqual(attempts.sort((a, b) => a.id.localeCompare(b.id)));
  });

  it("an answer for a regenerated (gone) Question is P0002", async () => {
    const attempt = await insertAttempt(userA, docA);
    const gone = randomUUID();
    expect((await rpc(userA, attempt, gone, 0)).error?.code).toBe("P0002");
  });

  it("deleting a Question removes its answers; deleting the Document removes its attempts and answers", async () => {
    const admin = testAdminClient();
    const attempt = await insertAttempt(userA, docA);
    expect((await rpc(userA, attempt, mcA[0].id, 0)).error).toBeNull();
    expect((await rpc(userA, attempt, mcA[1].id, 0)).error).toBeNull();
    expect(await answerRows(attempt)).toHaveLength(2);
    expect((await admin.from("questions").delete().eq("id", mcA[0].id)).error).toBeNull();
    expect((await answerRows(attempt)).map((row) => row.question_id)).toEqual([mcA[1].id]);
    expect(await attemptRow(attempt)).not.toBeNull();

    const bAttempts = (await admin.from("quiz_attempts").select("id").eq("user_id", userB.id)).data!;
    const { error } = await userA.client.from("documents").delete().eq("id", docA.id);
    expect(error).toBeNull();
    expect((await admin.from("quiz_attempts").select("id").eq("document_id", docA.id)).data).toEqual([]);
    expect(await answerRows(attempt)).toEqual([]);
    // B's rows are untouched.
    expect((await admin.from("quiz_attempts").select("id").eq("user_id", userB.id)).data).toEqual(bAttempts);
  });

  it("deleting the Course removes its attempts", async () => {
    const admin = testAdminClient();
    expect((await admin.from("quiz_attempts").select("id").eq("course_id", docARace.courseId)).data!.length).toBeGreaterThan(0);
    const { error } = await admin.from("courses").delete().eq("id", docARace.courseId);
    expect(error).toBeNull();
    expect((await admin.from("quiz_attempts").select("id").eq("course_id", docARace.courseId)).data).toEqual([]);
  });
});
