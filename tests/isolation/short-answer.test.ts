import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { acknowledgeNoticeWith } from "@/features/account/notice";
import { createCourseWith } from "@/features/courses/mutations";
import { answerQuestion } from "@/features/quiz/answer-action";
import {
  MESSAGE_ATTEMPT_FINISHED,
  MESSAGE_EVALUATION_FAILED,
  MESSAGE_FEEDBACK_CAPPED,
  MESSAGE_GENERIC,
  MESSAGE_QUESTION_NOT_FOUND,
} from "@/features/quiz/messages";
import { listSkippedQuestionIds } from "@/features/quiz/queries";
import { submitShortAnswer } from "@/features/quiz/short-answer-action";
import type { ShortAnswerActionResult } from "@/features/quiz/short-answer-result";
import { skipQuestion } from "@/features/quiz/skip-action";
import { osloDayStart } from "@/lib/time";
import {
  deleteTestUsers,
  signUpRandomUser,
  testAdminClient,
  userClient,
  type TestUser,
} from "../helpers/supabase";

// Isolation test for short answers (Story 3.3, AD-3, AD-7, AD-9, FR24) with
// two real users on dev. The real submitShortAnswer and skipQuestion Server
// Actions run: createClient is mocked to the user's own user-session
// client, createAdminClient to the test-only admin client (service_role,
// like the app's), and only the Claude client is faked (createAiClient in
// lib/ai/client), so the real lib/ai gateway writes the real ai_calls rows
// (kind 'feedback', job_id null). No real Claude call. Covered:
// - the owner: a fresh answer (the model answer reaches only the AI call,
//   never the result), the stored row (answer_text, feedback, no option),
//   one ai_calls row; replay without a Claude call or a new ai_calls row; a
//   failed evaluation stores nothing but its ai_calls row (outcome error);
//   "Hopp over" (question_skips row, no answer row, replay both ways); a
//   multiple-choice id is P0002 (reload).
// - mixed finishing: the last multiple-choice answer does not finish a
//   mixed attempt; half points, total without skips, Weak Points from
//   partly_correct and incorrect but never from a skip; replay after
//   finishing; 55000 for a new answer or skip on a finished attempt.
// - user B and anon: B's actions on A's attempt or Question are P0002 (no
//   Claude call, nothing leaked); B reads none of A's skips; no direct
//   question_skips writes; the three RPCs and the internal helpers are
//   42501 for authenticated and anon.
// - the 200 cap via pre-inserted ai_calls rows (one from yesterday does not
//   count): the 200th call goes through, the next is capped without a
//   Claude call or a write, a replay at the cap still returns the stored
//   answer, "Hopp over" still works, and A's count is not affected.
// - races: skip and submit at the same time on the last two short answers
//   (exactly ONE call returns finished: true), a multiple-choice answer and
//   a short answer on the last two, skip and submit on the same Question
//   (never both rows), and two submits on the same Question (one row,
//   exactly one alreadyAnswered).
// Documents, jobs and Questions are set up with the test-only admin
// client. Only two users are created and both are deleted at the end
// (cascading every row); afterAll checks that none is left.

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

/** The fake Claude reply for the next calls; every request's content is recorded. */
const ai = vi.hoisted(() => ({
  reply: { verdict: "correct", feedback: "Bra forklart." } as Record<string, unknown> | null,
  reject: null as unknown,
  contents: [] as string[],
  systems: [] as string[],
}));
vi.mock("@/lib/ai/client", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/ai/client")>();
  const client = {
    messages: {
      stream: (params: { system: string; messages: { content: string }[] }) => {
        ai.contents.push(params.messages[0].content);
        ai.systems.push(params.system);
        const snapshot = { stop_reason: "end_turn", stop_details: null, usage: { input_tokens: 500, output_tokens: 50 } };
        let listener: ((event: unknown, snap: unknown) => void) | null = null;
        const reply = ai.reply;
        const reject = ai.reject;
        return {
          on(event: string, cb: (event: unknown, snap: unknown) => void) {
            if (event === "streamEvent") listener = cb;
            return this;
          },
          async finalMessage() {
            listener?.({ type: "message_delta" }, snapshot);
            if (reject) throw reject;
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

type Doc = { id: string; courseId: string };
type Mc = { id: string; correct: number };

let docA: Doc; // 1 multiple-choice + 3 short-answer
let docRace: Doc; // 2 short-answer
let docMixRace: Doc; // 1 multiple-choice + 1 short-answer
let docB: Doc; // B: 3 short-answer
let docWeak: Doc; // 1 short-answer, for the Weak Point history (V8)
let saWeak: string[] = [];
let mcA: Mc[] = [];
let saA: string[] = [];
let saRace: string[] = [];
let mcMix: Mc[] = [];
let saMix: string[] = [];
let saB: string[] = [];

function as(user: TestUser) {
  createClientMock.mockResolvedValue(user.client);
}

async function makeDocument(user: TestUser, name: string): Promise<Doc> {
  const course = await createCourseWith(user.client, { name });
  if (!course.ok) throw new Error(course.error);
  const id = randomUUID();
  const { error } = await testAdminClient()
    .from("documents")
    .insert({
      id,
      user_id: user.id,
      course_id: course.data.id,
      file_name: "uke10.pdf",
      storage_path: `${user.id}/${id}/uke10.pdf`,
      size_bytes: 1000,
      page_count: PAGES,
      status: "ready",
    });
  if (error) throw new Error(`document insert failed: ${error.code}`);
  const pages = Array.from({ length: PAGES }, (_, i) => ({
    user_id: user.id,
    document_id: id,
    page_number: i + 1,
    text: `Sidetekst ${i + 1} om nøkler.`,
  }));
  const written = await testAdminClient().from("document_pages").insert(pages);
  if (written.error) throw new Error(`pages insert failed: ${written.error.code}`);
  return { id, courseId: course.data.id };
}

/** The Document's quiz as a job writes it: `mc` multiple-choice then `sa` short-answer Questions. */
async function writeQuiz(user: TestUser, documentId: string, mc: number, sa: number, language = "nb") {
  const admin = testAdminClient();
  const job = await admin
    .from("generation_jobs")
    .insert({
      user_id: user.id,
      document_id: documentId,
      status: "running",
      detail_level: "standard",
      output_language: language,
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
      source_pages: [1],
    })),
    ...Array.from({ length: sa }, (_, i) => ({
      position: mc + i,
      type: "short_answer",
      question: `Kortsvar ${i + 1}?`,
      options: null,
      correct_option: null,
      explanation: null,
      model_answer: `Modellsvar ${i + 1}.`,
      source_pages: [2, 3],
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

async function insertAttempt(user: TestUser, doc: Doc): Promise<string> {
  const { data, error } = await user.client
    .from("quiz_attempts")
    .insert({ user_id: user.id, course_id: doc.courseId, document_id: doc.id })
    .select("id")
    .single();
  if (error || !data) throw new Error(`attempt insert failed: ${error?.code}`);
  return data.id;
}

async function answerRows(attemptId: string) {
  const { data, error } = await testAdminClient()
    .from("question_answers")
    .select("question_id, chosen_option, answer_text, feedback, verdict")
    .eq("attempt_id", attemptId);
  expect(error).toBeNull();
  return data ?? [];
}

async function skipRows(attemptId: string) {
  const { data, error } = await testAdminClient()
    .from("question_skips")
    .select("question_id, user_id")
    .eq("attempt_id", attemptId);
  expect(error).toBeNull();
  return data ?? [];
}

async function attemptRow(attemptId: string) {
  const { data } = await testAdminClient()
    .from("quiz_attempts")
    .select("finished_at, score, total, weak_point_count_after")
    .eq("id", attemptId)
    .single();
  return data!;
}

/** The user's feedback ai_calls rows since the Oslo day start (as the action counts them). */
async function feedbackCallsToday(user: TestUser) {
  const { data, error } = await testAdminClient()
    .from("ai_calls")
    .select("kind, job_id, outcome")
    .eq("user_id", user.id)
    .eq("kind", "feedback")
    .gte("created_at", osloDayStart(new Date()).toISOString());
  expect(error).toBeNull();
  return data ?? [];
}

async function weakPointIds(user: TestUser): Promise<string[]> {
  const { data } = await user.client.from("weak_points").select("question_id");
  return (data ?? []).map((row) => row.question_id ?? "").sort();
}

function ok(result: ShortAnswerActionResult) {
  if (!result.ok) throw new Error(`expected ok, got ${result.error}`);
  return result.data;
}

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  adminRef.client = testAdminClient();
  userA = await signUpRandomUser("shortanswer");
  created.push(userA.id);
  userB = await signUpRandomUser("shortanswer");
  created.push(userB.id);
  for (const user of [userA, userB]) {
    const ack = await acknowledgeNoticeWith(user.client);
    if (!ack.ok) throw new Error(`acknowledge failed: ${ack.error}`);
  }
  docA = await makeDocument(userA, "IBE160 kortsvar");
  docRace = await makeDocument(userA, "IBE160 kortsvar kappløp");
  docMixRace = await makeDocument(userA, "IBE160 blandet kappløp");
  docB = await makeDocument(userB, "IBE160 kortsvar B");
  ({ mc: mcA, sa: saA } = await writeQuiz(userA, docA.id, 1, 3, "en"));
  ({ sa: saRace } = await writeQuiz(userA, docRace.id, 0, 2));
  ({ mc: mcMix, sa: saMix } = await writeQuiz(userA, docMixRace.id, 1, 1));
  ({ sa: saB } = await writeQuiz(userB, docB.id, 0, 3));
  docWeak = await makeDocument(userA, "IBE160 svake punkter");
  ({ sa: saWeak } = await writeQuiz(userA, docWeak.id, 0, 1));
}, 120_000);

beforeEach(() => {
  ai.reply = { verdict: "correct", feedback: "Bra forklart." };
  ai.reject = null;
  ai.contents = [];
  ai.systems = [];
});

afterAll(async () => {
  vi.restoreAllMocks();
  await deleteTestUsers(created);
  const admin = testAdminClient();
  for (const table of ["quiz_attempts", "question_answers", "question_skips", "ai_calls"] as const) {
    const { data } = await admin.from(table).select("user_id").in("user_id", created);
    expect(data ?? [], table).toEqual([]);
  }
});

describe("short answers: the owner", () => {
  let attempt: string;

  beforeAll(async () => {
    attempt = await insertAttempt(userA, docA);
  });

  it("a fresh answer: evaluated with the model answer (never returned), stored, one ai_calls row (feedback, no job)", async () => {
    as(userA);
    ai.reply = { verdict: "partly_correct", feedback: "  Nesten: du mangler unikhet.  " };
    const before = (await feedbackCallsToday(userA)).length;
    const result = await submitShortAnswer(attempt, saA[0], "  En nøkkel identifiserer rader.  ");
    expect(ok(result)).toEqual({
      questionId: saA[0],
      alreadyAnswered: false,
      alreadySkipped: false,
      verdict: "partly_correct",
      feedback: "Nesten: du mangler unikhet.",
      answerText: "En nøkkel identifiserer rader.",
      sourcePages: [2, 3],
      unverifiedReason: null,
      finished: false,
      score: null,
      total: null,
      weakPointCountAfter: null,
      // Story 5.3: read only when the attempt finishes.
      previousWeakPointCount: null,
    });
    expect(JSON.stringify(result)).not.toContain("Modellsvar");
    // The AI call got the model answer, the question, the pages and the answer in their blocks.
    expect(ai.contents).toHaveLength(1);
    expect(ai.contents[0]).toContain("<model_answer>\nModellsvar 1.\n</model_answer>");
    expect(ai.contents[0]).toContain("<question>\nKortsvar 1?\n</question>");
    expect(ai.contents[0]).toContain("<student_answer>\nEn nøkkel identifiserer rader.\n</student_answer>");
    expect(ai.contents[0]).toContain('<page n="2">');
    expect(ai.contents[0]).not.toContain('<page n="1">');
    expect(await answerRows(attempt)).toEqual([
      {
        question_id: saA[0],
        chosen_option: null,
        answer_text: "En nøkkel identifiserer rader.",
        feedback: "Nesten: du mangler unikhet.",
        verdict: "partly_correct",
      },
    ]);
    const calls = await feedbackCallsToday(userA);
    expect(calls).toHaveLength(before + 1);
    expect(calls.every((row) => row.job_id === null)).toBe(true);
    expect(calls.at(-1)).toMatchObject({ outcome: "success" });
    // A partly correct answer is a Weak Point at once.
    expect(await weakPointIds(userA)).toContain(saA[0]);
  });

  it("the same Question again: the stored answer (alreadyAnswered), no Claude call, no new ai_calls row (I/O 13)", async () => {
    as(userA);
    const before = (await feedbackCallsToday(userA)).length;
    const replay = ok(await submitShortAnswer(attempt, saA[0], "Et helt annet svar"));
    expect(replay).toMatchObject({
      alreadyAnswered: true,
      verdict: "partly_correct",
      answerText: "En nøkkel identifiserer rader.",
      feedback: "Nesten: du mangler unikhet.",
    });
    expect(ai.contents).toEqual([]);
    expect((await feedbackCallsToday(userA)).length).toBe(before);
    expect(await answerRows(attempt)).toHaveLength(1);
  });

  it("a failed evaluation stores nothing but its ai_calls row with outcome error (I/O 14)", async () => {
    as(userA);
    ai.reply = { verdict: "correct", feedback: "   " }; // invalid after trim
    const outcomes = async () => (await feedbackCallsToday(userA)).map((row) => row.outcome);
    const count = (list: string[], outcome: string) => list.filter((o) => o === outcome).length;
    const before = await outcomes();
    expect(await submitShortAnswer(attempt, saA[1], "Svar")).toEqual({ ok: false, error: MESSAGE_EVALUATION_FAILED });
    ai.reply = null;
    ai.reject = new TypeError("network down");
    expect(await submitShortAnswer(attempt, saA[1], "Svar")).toEqual({ ok: false, error: MESSAGE_EVALUATION_FAILED });
    const after = await outcomes();
    expect(after).toHaveLength(before.length + 2);
    expect(count(after, "error")).toBe(count(before, "error") + 1);
    expect(count(after, "invalid_output")).toBe(count(before, "invalid_output") + 1);
    expect((await answerRows(attempt)).map((row) => row.question_id)).toEqual([saA[0]]);
  });

  it("Hopp over: a question_skips row, no answer row, not a Weak Point; replays both ways without a Claude call", async () => {
    as(userA);
    const skipped = ok(await skipQuestion(attempt, saA[1]));
    expect(skipped).toMatchObject({ alreadyAnswered: false, alreadySkipped: false, verdict: null, finished: false });
    expect(await skipRows(attempt)).toEqual([{ question_id: saA[1], user_id: userA.id }]);
    expect((await answerRows(attempt)).map((row) => row.question_id)).toEqual([saA[0]]);
    expect(await listSkippedQuestionIds(userA.client, attempt)).toEqual([saA[1]]);
    expect(ok(await skipQuestion(attempt, saA[1]))).toMatchObject({ alreadySkipped: true, verdict: null });
    const before = (await feedbackCallsToday(userA)).length;
    expect(ok(await submitShortAnswer(attempt, saA[1], "Likevel et svar"))).toMatchObject({
      alreadySkipped: true,
      alreadyAnswered: false,
      verdict: null,
    });
    expect(ai.contents).toEqual([]);
    expect((await feedbackCallsToday(userA)).length).toBe(before);
    // Skipping an answered Question returns the stored answer (I/O 18).
    expect(ok(await skipQuestion(attempt, saA[0]))).toMatchObject({
      alreadyAnswered: true,
      verdict: "partly_correct",
      feedback: "Nesten: du mangler unikhet.",
    });
    expect(await skipRows(attempt)).toHaveLength(1);
    expect(await weakPointIds(userA)).not.toContain(saA[1]);
  });

  it("a multiple-choice id, an unknown id or a gone attempt is P0002 (reload) without a Claude call", async () => {
    as(userA);
    expect(await submitShortAnswer(attempt, mcA[0].id, "Svar")).toEqual({ ok: false, error: MESSAGE_QUESTION_NOT_FOUND });
    expect(await skipQuestion(attempt, mcA[0].id)).toEqual({ ok: false, error: MESSAGE_QUESTION_NOT_FOUND });
    expect(await submitShortAnswer(attempt, randomUUID(), "Svar")).toEqual({ ok: false, error: MESSAGE_QUESTION_NOT_FOUND });
    expect(await submitShortAnswer(randomUUID(), saA[2], "Svar")).toEqual({ ok: false, error: MESSAGE_QUESTION_NOT_FOUND });
    // A short answer of another of A's Documents.
    expect(await submitShortAnswer(attempt, saRace[0], "Svar")).toEqual({ ok: false, error: MESSAGE_QUESTION_NOT_FOUND });
    expect(ai.contents).toEqual([]);
  });

  it("mixed finishing: the last multiple-choice answer does not finish; the last short answer does, with half points and total without skips", async () => {
    as(userA);
    const mc = await answerQuestion(attempt, mcA[0].id, mcA[0].correct);
    expect(mc).toMatchObject({ ok: true, data: { verdict: "correct", finished: false } });
    expect((await attemptRow(attempt)).finished_at).toBeNull();
    ai.reply = { verdict: "incorrect", feedback: "Dette stemmer ikke." };
    const last = ok(await submitShortAnswer(attempt, saA[2], "Feil svar"));
    // mc correct (1) + saA[0] partly (0.5) + saA[2] incorrect (0); saA[1] skipped.
    expect(last).toMatchObject({ verdict: "incorrect", finished: true, score: 1.5, total: 3 });
    const weak = await weakPointIds(userA);
    expect(weak).toEqual(expect.arrayContaining([saA[0], saA[2]]));
    expect(weak).not.toContain(saA[1]);
    expect(weak).not.toContain(mcA[0].id);
    const { data: inCourse } = await userA.client.from("weak_points").select("question_id").eq("course_id", docA.courseId);
    expect(last.weakPointCountAfter).toBe((inCourse ?? []).length);
    expect(await attemptRow(attempt)).toMatchObject({ score: 1.5, total: 3, weak_point_count_after: last.weakPointCountAfter });
  });

  it("after finishing: replays carry the finish fields; a new answer or skip is 55000 (reload)", async () => {
    as(userA);
    expect(ok(await submitShortAnswer(attempt, saA[2], "x"))).toMatchObject({ alreadyAnswered: true, finished: true, score: 1.5, total: 3 });
    expect(ok(await skipQuestion(attempt, saA[1]))).toMatchObject({ alreadySkipped: true, finished: true, total: 3 });
    const admin = testAdminClient();
    const job = await admin.from("questions").select("generation_job_id").eq("id", saA[0]).single();
    const extra = await admin
      .from("questions")
      .insert({
        user_id: userA.id,
        document_id: docA.id,
        generation_job_id: job.data!.generation_job_id,
        position: 100,
        type: "short_answer",
        question: "Ekstra?",
        model_answer: "Ekstra svar.",
        source_pages: [1],
      })
      .select("id")
      .single();
    expect(extra.error).toBeNull();
    expect(await submitShortAnswer(attempt, extra.data!.id, "x")).toEqual({ ok: false, error: MESSAGE_ATTEMPT_FINISHED });
    expect(await skipQuestion(attempt, extra.data!.id)).toEqual({ ok: false, error: MESSAGE_ATTEMPT_FINISHED });
    expect(ai.contents).toEqual([]);
    await admin.from("questions").delete().eq("id", extra.data!.id);
  });

  it("an attempt with every Question skipped finishes with total 0", async () => {
    as(userA);
    const all = await insertAttempt(userA, docRace);
    expect(ok(await skipQuestion(all, saRace[0]))).toMatchObject({ finished: false });
    expect(ok(await skipQuestion(all, saRace[1]))).toMatchObject({ finished: true, score: 0, total: 0 });
    expect(await answerRows(all)).toEqual([]);
  });
});

describe("short answers: user B and anon (I/O 26, 27)", () => {
  let attemptA: string;

  beforeAll(async () => {
    attemptA = await insertAttempt(userA, docA);
    as(userA);
    ok(await skipQuestion(attemptA, saA[0]));
  });

  it("B through the actions on A's attempt or Question: P0002, no Claude call, nothing leaked or written", async () => {
    as(userB);
    const own = await insertAttempt(userB, docB);
    for (const [attempt, question] of [
      [attemptA, saA[1]],
      [attemptA, saA[0]], // already skipped by A
      [own, saA[1]],
      [attemptA, saB[0]],
    ]) {
      const submitted = await submitShortAnswer(attempt, question, "B prøver");
      expect(submitted).toEqual({ ok: false, error: MESSAGE_QUESTION_NOT_FOUND });
      expect(await skipQuestion(attempt, question)).toEqual({ ok: false, error: MESSAGE_QUESTION_NOT_FOUND });
    }
    expect(ai.contents).toEqual([]);
    expect(await skipRows(attemptA)).toEqual([{ question_id: saA[0], user_id: userA.id }]);
    expect(await answerRows(attemptA)).toEqual([]);
    expect(await skipRows(own)).toEqual([]);
    expect(await feedbackCallsToday(userB)).toEqual([]);
  });

  it("B reads none of A's skips; nobody writes question_skips directly", async () => {
    expect(await listSkippedQuestionIds(userB.client, attemptA)).toEqual([]);
    const all = await userB.client.from("question_skips").select("user_id");
    expect(all.error).toBeNull();
    expect((all.data ?? []).every((row) => row.user_id === userB.id)).toBe(true);
    for (const client of [userA.client, userB.client, userClient()]) {
      const insert = await client
        .from("question_skips")
        .insert({ attempt_id: attemptA, question_id: saA[1], user_id: userA.id });
      expect(insert.error?.code).toBe("42501");
      const removed = await client.from("question_skips").delete().eq("attempt_id", attemptA);
      expect(removed.error?.code ?? null).not.toBeNull();
    }
    expect(await skipRows(attemptA)).toHaveLength(1);
  });

  it("the three RPCs and the internal helpers are 42501 for authenticated (even the owner) and anon", async () => {
    const anon = userClient();
    for (const client of [userA.client, anon]) {
      const context = await client.rpc("short_answer_context", {
        p_user_id: userA.id,
        p_attempt_id: attemptA,
        p_question_id: saA[1],
      });
      expect(context.error?.code).toBe("42501");
      expect(context.data).toBeNull();
      const submitted = await client.rpc("submit_short_answer", {
        p_user_id: userA.id,
        p_attempt_id: attemptA,
        p_question_id: saA[1],
        p_answer_text: "x",
        p_verdict: "correct",
        p_feedback: "Selvvalgt.",
      });
      expect(submitted.error?.code).toBe("42501");
      const skipped = await client.rpc("skip_question", {
        p_user_id: userA.id,
        p_attempt_id: attemptA,
        p_question_id: saA[1],
      });
      expect(skipped.error?.code).toBe("42501");
      const complete = await client.rpc("quiz_attempt_is_complete", {
        p_attempt_id: attemptA,
        p_document_id: docA.id,
        p_user_id: userA.id,
      });
      expect(complete.error?.code).toBe("42501");
      // V3: the other two internal helpers too.
      const finish = await client.rpc("quiz_attempt_finish", { p_attempt_id: attemptA, p_user_id: userA.id });
      expect(finish.error?.code).toBe("42501");
      expect(finish.data).toBeNull();
      const attemptRowValue = (
        await testAdminClient().from("quiz_attempts").select("*").eq("id", attemptA).single()
      ).data!;
      const shape = await client.rpc("short_answer_result", {
        p_attempt: attemptRowValue,
        p_question_id: saA[0],
        p_source_pages: [1],
        p_unverified_reason: "x",
        p_already_answered: false,
        p_already_skipped: true,
      });
      expect(shape.error?.code).toBe("42501");
      expect(shape.data).toBeNull();
    }
    // The owner's direct quiz_attempt_finish call did not finish the attempt.
    expect((await attemptRow(attemptA)).finished_at).toBeNull();
    expect(await answerRows(attemptA)).toEqual([]);
    expect(await skipRows(attemptA)).toHaveLength(1);
  });

  it("the model answer column stays unreadable for the student", async () => {
    const { error } = await userA.client.from("questions").select("model_answer").eq("id", saA[0]);
    expect(error?.code).toBe("42501");
  });
});

describe("short answers: the 200 cap (I/O 9, 13, Decision 3)", () => {
  it("counts today's feedback calls: the 200th goes through, then capped without a Claude call; a replay and Hopp over still work", async () => {
    as(userB);
    const attempt = await insertAttempt(userB, docB);
    // One real answer first (1 feedback row today).
    expect(ok(await submitShortAnswer(attempt, saB[0], "Første"))).toMatchObject({ verdict: "correct" });
    expect(await feedbackCallsToday(userB)).toHaveLength(1);
    // 198 more today and one from yesterday (does not count): 199 today.
    const row = { user_id: userB.id, kind: "feedback", job_id: null, model: "test", outcome: "success" };
    const rows = Array.from({ length: 198 }, () => row);
    const yesterday = new Date(osloDayStart(new Date()).getTime() - 60 * 60 * 1000).toISOString();
    const inserted = await testAdminClient().from("ai_calls").insert(rows);
    expect(inserted.error).toBeNull();
    const old = await testAdminClient().from("ai_calls").insert({ ...row, created_at: yesterday });
    expect(old.error).toBeNull();
    expect(await feedbackCallsToday(userB)).toHaveLength(199);
    // The 200th call is allowed.
    expect(ok(await submitShortAnswer(attempt, saB[1], "Andre"))).toMatchObject({ verdict: "correct" });
    expect(await feedbackCallsToday(userB)).toHaveLength(200);
    // The next one is capped: no Claude call, no write, no new ai_calls row.
    ai.contents = [];
    expect(await submitShortAnswer(attempt, saB[2], "Tredje")).toEqual({ ok: false, error: MESSAGE_FEEDBACK_CAPPED });
    expect(ai.contents).toEqual([]);
    expect(await feedbackCallsToday(userB)).toHaveLength(200);
    expect((await answerRows(attempt)).map((r) => r.question_id).sort()).toEqual([saB[0], saB[1]].sort());
    // A replay at the cap is the stored answer, not capped.
    expect(ok(await submitShortAnswer(attempt, saB[0], "igjen"))).toMatchObject({ alreadyAnswered: true, answerText: "Første" });
    // Hopp over works at the cap and finishes the attempt.
    expect(ok(await skipQuestion(attempt, saB[2]))).toMatchObject({ finished: true, score: 2, total: 2 });
    expect(ai.contents).toEqual([]);
  });

  it("A's cap is not affected by B's rows", async () => {
    as(userA);
    const attempt = await insertAttempt(userA, docRace);
    expect(ok(await submitShortAnswer(attempt, saRace[0], "A svarer"))).toMatchObject({ verdict: "correct" });
  });
});

describe("short answers: races (I/O 16, 30, Decision 5)", () => {
  it("skip and submit at the same time on the last two short answers: EXACTLY ONE call returns finished: true (10 rounds)", async () => {
    as(userA);
    for (let round = 0; round < 10; round++) {
      const attempt = await insertAttempt(userA, docRace);
      const [skipped, submitted] = await Promise.all([
        skipQuestion(attempt, saRace[0]),
        submitShortAnswer(attempt, saRace[1], `Svar ${round}`),
      ]);
      const results = [ok(skipped), ok(submitted)];
      const finished = results.filter((result) => result.finished);
      expect(finished, `round ${round}`).toHaveLength(1);
      expect(finished[0], `round ${round}`).toMatchObject({ score: 1, total: 1 });
      const row = await attemptRow(attempt);
      expect(row.finished_at, `round ${round}`).not.toBeNull();
      expect(row).toMatchObject({ score: 1, total: 1 });
      expect(await answerRows(attempt)).toHaveLength(1);
      expect(await skipRows(attempt)).toHaveLength(1);
    }
  }, 180_000);

  it("a multiple-choice answer and a short answer on the last two: finished exactly once (10 rounds)", async () => {
    as(userA);
    for (let round = 0; round < 10; round++) {
      const attempt = await insertAttempt(userA, docMixRace);
      const [mc, sa] = await Promise.all([
        answerQuestion(attempt, mcMix[0].id, mcMix[0].correct),
        submitShortAnswer(attempt, saMix[0], `Svar ${round}`),
      ]);
      if (!mc.ok) throw new Error(mc.error);
      const flags = [mc.data.finished, ok(sa).finished];
      expect(flags.filter(Boolean), `round ${round}`).toHaveLength(1);
      expect(await attemptRow(attempt)).toMatchObject({ score: 2, total: 2 });
    }
  }, 180_000);

  it("skip and submit on the same Question: never both an answer and a skip row (10 rounds)", async () => {
    as(userA);
    for (let round = 0; round < 10; round++) {
      const attempt = await insertAttempt(userA, docRace);
      const [skipped, submitted] = await Promise.all([
        skipQuestion(attempt, saRace[0]),
        submitShortAnswer(attempt, saRace[0], `Svar ${round}`),
      ]);
      const answers = await answerRows(attempt);
      const skips = await skipRows(attempt);
      expect(answers.length + skips.length, `round ${round}`).toBe(1);
      const results = [ok(skipped), ok(submitted)];
      if (answers.length === 1) {
        // The answer won: the skip replays it (alreadyAnswered) or the submit stored it.
        expect(results.every((r) => r.verdict === "correct"), `round ${round}`).toBe(true);
      } else {
        expect(results.every((r) => r.verdict === null), `round ${round}`).toBe(true);
        expect(ok(submitted).alreadySkipped, `round ${round}`).toBe(true);
      }
    }
  }, 180_000);

  it("two submits on the same Question: one row, exactly one alreadyAnswered (5 rounds)", async () => {
    as(userA);
    for (let round = 0; round < 5; round++) {
      const attempt = await insertAttempt(userA, docRace);
      const results = (
        await Promise.all([
          submitShortAnswer(attempt, saRace[0], "Først"),
          submitShortAnswer(attempt, saRace[0], "Andre"),
        ])
      ).map(ok);
      expect(await answerRows(attempt), `round ${round}`).toHaveLength(1);
      expect(results.filter((r) => r.alreadyAnswered), `round ${round}`).toHaveLength(1);
      const stored = (await answerRows(attempt))[0].answer_text;
      for (const r of results) expect(r.answerText).toBe(stored);
    }
  }, 120_000);
});

describe("short answers: input", () => {
  it("blank or too long text is refused without any call (I/O 29)", async () => {
    as(userA);
    const attempt = await insertAttempt(userA, docRace);
    expect(await submitShortAnswer(attempt, saRace[0], "  ")).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(await submitShortAnswer(attempt, saRace[0], "x".repeat(4001))).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(ai.contents).toEqual([]);
    expect(await answerRows(attempt)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Review patch round (Story 3.3 pass 1).

type RpcResult = {
  alreadyAnswered: boolean;
  alreadySkipped?: boolean;
  verdict: string | null;
  finished: boolean;
  score: number | null;
  total: number | null;
};

describe("V1: the row lock, raced through the RPCs directly (Promise.all, fresh attempt per round)", () => {
  const admin = () => testAdminClient();
  const submitRpc = (attempt: string, question: string) =>
    admin().rpc("submit_short_answer", {
      p_user_id: userA.id,
      p_attempt_id: attempt,
      p_question_id: question,
      p_answer_text: "Kappløpssvar",
      p_verdict: "correct",
      p_feedback: "Riktig.",
    });
  const skipRpc = (attempt: string, question: string) =>
    admin().rpc("skip_question", { p_user_id: userA.id, p_attempt_id: attempt, p_question_id: question });
  const isWriter = (r: RpcResult) => !r.alreadyAnswered && !r.alreadySkipped;

  it("(a) submit vs skip on the SAME, last Question: exactly one writer, it finishes; one row; both winners occur", async () => {
    const wins = { submit: 0, skip: 0 };
    let rounds = 0;
    // 20 rounds, extended to 60 only if one pattern has not occurred yet.
    while (rounds < 20 || (rounds < 60 && (wins.submit === 0 || wins.skip === 0))) {
      const attempt = await insertAttempt(userA, docRace);
      const first = await skipRpc(attempt, saRace[0]);
      expect(first.error).toBeNull();
      const [submitted, skipped] = await Promise.all([submitRpc(attempt, saRace[1]), skipRpc(attempt, saRace[1])]);
      expect(submitted.error, `round ${rounds}`).toBeNull();
      expect(skipped.error, `round ${rounds}`).toBeNull();
      const results = [submitted.data as RpcResult, skipped.data as RpcResult];
      const writers = results.filter(isWriter);
      expect(writers, `round ${rounds}`).toHaveLength(1);
      expect(writers[0].finished, `round ${rounds}`).toBe(true);
      // The other is a replay of what the writer stored.
      const replay = results.find((r) => !isWriter(r))!;
      expect(replay.alreadyAnswered || replay.alreadySkipped, `round ${rounds}`).toBe(true);
      const answers = (await answerRows(attempt)).filter((r) => r.question_id === saRace[1]);
      const skips = (await skipRows(attempt)).filter((r) => r.question_id === saRace[1]);
      expect(answers.length + skips.length, `round ${rounds}`).toBe(1);
      if (writers[0] === results[0]) {
        wins.submit++;
        expect(answers, `round ${rounds}`).toHaveLength(1);
        expect(replay).toMatchObject({ alreadyAnswered: true, verdict: "correct" });
        expect(await attemptRow(attempt)).toMatchObject({ score: 1, total: 1 });
      } else {
        wins.skip++;
        expect(skips, `round ${rounds}`).toHaveLength(1);
        expect(replay).toMatchObject({ alreadySkipped: true, verdict: null });
        expect(await attemptRow(attempt)).toMatchObject({ score: 0, total: 0 });
      }
      expect((await attemptRow(attempt)).finished_at).not.toBeNull();
      rounds++;
    }
    console.log(`V1(a) after ${rounds} rounds: submit won ${wins.submit}, skip won ${wins.skip}`);
    expect(wins.submit, "submit never won").toBeGreaterThan(0);
    expect(wins.skip, "skip never won").toBeGreaterThan(0);
  }, 300_000);

  it("(b) submit vs skip on the LAST TWO different short answers: exactly one call returns finished: true (20 rounds)", async () => {
    const lastWriter = { submit: 0, skip: 0 };
    for (let round = 0; round < 20; round++) {
      const attempt = await insertAttempt(userA, docRace);
      const [submitted, skipped] = await Promise.all([submitRpc(attempt, saRace[0]), skipRpc(attempt, saRace[1])]);
      expect(submitted.error).toBeNull();
      expect(skipped.error).toBeNull();
      const results = [submitted.data as RpcResult, skipped.data as RpcResult];
      expect(results.every(isWriter), `round ${round}`).toBe(true);
      const finished = results.filter((r) => r.finished);
      expect(finished, `round ${round}`).toHaveLength(1);
      expect(finished[0]).toMatchObject({ score: 1, total: 1 });
      if (finished[0] === results[0]) lastWriter.submit++;
      else lastWriter.skip++;
      const row = await attemptRow(attempt);
      expect(row.finished_at).not.toBeNull();
      expect(row).toMatchObject({ score: 1, total: 1 });
    }
    console.log(`V1(b) short+short: submit finished ${lastWriter.submit}, skip finished ${lastWriter.skip}`);
  }, 300_000);

  it("(b) answer_question (authenticated) vs skip_question (service_role) on the last two: exactly one finished: true (20 rounds)", async () => {
    const lastWriter = { answer: 0, skip: 0 };
    for (let round = 0; round < 20; round++) {
      const attempt = await insertAttempt(userA, docMixRace);
      const [answered, skipped] = await Promise.all([
        userA.client.rpc("answer_question", {
          p_attempt_id: attempt,
          p_question_id: mcMix[0].id,
          p_chosen_option: mcMix[0].correct,
        }),
        skipRpc(attempt, saMix[0]),
      ]);
      expect(answered.error).toBeNull();
      expect(skipped.error).toBeNull();
      const a = answered.data as RpcResult;
      const s = skipped.data as RpcResult;
      expect(a.alreadyAnswered).toBe(false);
      expect(isWriter(s)).toBe(true);
      expect([a.finished, s.finished].filter(Boolean), `round ${round}`).toHaveLength(1);
      if (a.finished) lastWriter.answer++;
      else lastWriter.skip++;
      expect(await attemptRow(attempt)).toMatchObject({ score: 1, total: 1 });
      expect((await attemptRow(attempt)).finished_at).not.toBeNull();
    }
    console.log(`V1(b) mc+skip: answer finished ${lastWriter.answer}, skip finished ${lastWriter.skip}`);
  }, 300_000);
});

describe("E1/B2: the cap holds under parallel submissions (reservation before the call)", () => {
  it("at 195, 10 parallel submissions: at most 5 Claude calls, at most 200 feedback rows, the rest capped", async () => {
    const admin = testAdminClient();
    // Reset B's feedback rows (test data only) and bring B to 195 today.
    expect((await admin.from("ai_calls").delete().eq("user_id", userB.id)).error).toBeNull();
    const row = { user_id: userB.id, kind: "feedback", job_id: null, model: "test", outcome: "success" };
    expect((await admin.from("ai_calls").insert(Array.from({ length: 195 }, () => row))).error).toBeNull();
    expect(await feedbackCallsToday(userB)).toHaveLength(195);
    as(userB);
    const attempts = await Promise.all(Array.from({ length: 10 }, () => insertAttempt(userB, docB)));
    ai.contents = [];
    const results = await Promise.all(attempts.map((attempt, i) => submitShortAnswer(attempt, saB[0], `Parallelt ${i}`)));
    const admitted = results.filter((r) => r.ok);
    const capped = results.filter((r) => !r.ok && r.error === MESSAGE_FEEDBACK_CAPPED);
    console.log(`E1/B2: ${admitted.length} admitted, ${capped.length} capped, ${ai.contents.length} Claude calls`);
    expect(admitted.length + capped.length).toBe(10);
    expect(ai.contents.length).toBeLessThanOrEqual(5);
    expect(ai.contents.length).toBe(admitted.length);
    expect(admitted.length).toBeGreaterThan(0);
    const rows = await feedbackCallsToday(userB);
    expect(rows.length).toBeLessThanOrEqual(200);
    expect(rows.length).toBe(195 + admitted.length);
    // No placeholder left: every admitted call's row was finished as success.
    expect(rows.filter((r) => r.outcome === "error")).toHaveLength(0);
    expect(rows.every((r) => r.job_id === null)).toBe(true);
  }, 120_000);
});

describe("V7: the feedback language is the Question's job's, not the Document's setting", () => {
  it("document output_language en, job nb → Norwegian; document nb, job en → English", async () => {
    const admin = testAdminClient();
    expect((await admin.from("documents").update({ output_language: "en" }).eq("id", docRace.id)).error).toBeNull();
    expect((await admin.from("documents").update({ output_language: "nb" }).eq("id", docA.id)).error).toBeNull();
    as(userA);
    const nbAttempt = await insertAttempt(userA, docRace);
    ok(await submitShortAnswer(nbAttempt, saRace[0], "Svar"));
    expect(ai.systems.at(-1)).toContain("Write the feedback in Norwegian Bokmål");
    const enAttempt = await insertAttempt(userA, docA);
    ok(await submitShortAnswer(enAttempt, saA[0], "Answer"));
    expect(ai.systems.at(-1)).toContain("Write the feedback in English");
  });
});

describe("V8: Weak Points from short answers across attempts (I/O 21, 22)", () => {
  it("partly correct → weak; a later skip keeps it weak; correct → not weak; a later skip keeps it not weak", async () => {
    as(userA);
    const q = saWeak[0];
    ai.reply = { verdict: "partly_correct", feedback: "Delvis." };
    ok(await submitShortAnswer(await insertAttempt(userA, docWeak), q, "Delvis svar"));
    expect(await weakPointIds(userA)).toContain(q);
    ok(await skipQuestion(await insertAttempt(userA, docWeak), q));
    expect(await weakPointIds(userA)).toContain(q);
    ai.reply = { verdict: "correct", feedback: "Riktig." };
    ok(await submitShortAnswer(await insertAttempt(userA, docWeak), q, "Riktig svar"));
    expect(await weakPointIds(userA)).not.toContain(q);
    ok(await skipQuestion(await insertAttempt(userA, docWeak), q));
    expect(await weakPointIds(userA)).not.toContain(q);
    ai.reply = { verdict: "incorrect", feedback: "Feil." };
    ok(await submitShortAnswer(await insertAttempt(userA, docWeak), q, "Feil svar"));
    expect(await weakPointIds(userA)).toContain(q);
  });
});

describe("B4/E4: characters that can never be stored", () => {
  it("U+0000 or a lone surrogate is refused before any RPC or Claude call", async () => {
    as(userA);
    const attempt = await insertAttempt(userA, docRace);
    for (const text of ["svar\u0000", "svar \uD83D"]) {
      expect(await submitShortAnswer(attempt, saRace[0], text)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    }
    expect(ai.contents).toEqual([]);
    expect(await answerRows(attempt)).toEqual([]);
  });
});
