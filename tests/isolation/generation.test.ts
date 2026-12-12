import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { acknowledgeNoticeWith } from "@/features/account/notice";
import { createCourseWith } from "@/features/courses/mutations";
import {
  BUCKET,
  buildStoragePath,
} from "@/features/documents/document-input";
import { registerDocumentWith } from "@/features/documents/register";
import type { RealtimeChannel } from "@supabase/supabase-js";
import {
  MESSAGE_ALREADY_RUNNING,
  MESSAGE_DOCUMENT_NOT_FOUND,
  MESSAGE_GENERIC,
  MESSAGE_JOB_NOT_FOUND,
  MESSAGE_NOT_READY,
  MESSAGE_NOT_RETRYABLE,
  MESSAGE_RETRY_LIMIT,
  REASON_STALE,
  REASON_TIME_BUDGET,
} from "@/features/generation/messages";
import { retryGenerationWith } from "@/features/generation/retry";
import { getDocument } from "@/features/documents/queries";
import {
  getGroundingSummary,
  getLatestJob,
  getMaterialCounts,
  listFlashcards,
  listKeyConcepts,
  listMaterialKinds,
  listSummarySections,
} from "@/features/generation/queries";
import { FUNCTION_BUDGET_MS, runJob } from "@/features/generation/runner";
import { startGenerationWith } from "@/features/generation/start";
import { parseJobPayload, stepStates } from "@/features/generation/steps";
import type { AiClient } from "@/lib/ai/client";
import type { Json } from "@/lib/supabase/database.types";
import { generateFlashcards } from "@/lib/ai/flashcards";
import { generateKeyConcepts } from "@/lib/ai/key-concepts";
import { generateQuiz } from "@/lib/ai/quiz";
import { generateSummaries } from "@/lib/ai/summaries";
import type {
  FlashcardsOutput,
  KeyConceptsOutput,
  QuizOutput,
  SummariesOutput,
} from "@/lib/ai/schemas";
import { makeNumberedPdf } from "../helpers/pdf";
import {
  deleteTestUsers,
  signUpRandomUser,
  testAdminClient,
  userClient,
  type TestUser,
} from "../helpers/supabase";

// Isolation test for generation_jobs, summary_points, ai_calls and
// replace_material() (Story 2.1, AD-2, AD-6, AD-15), with real users on
// dev and Claude mocked at the lib/ai boundary (a fake SDK client; no real
// call): A starts a job that ends completed with summary points and one
// ai_calls row; B cannot read or write A's jobs, points or calls; a second
// active job is refused by the unique index; a stale job is marked failed;
// replace_material replaces the Document's summaries in one transaction and
// appends steps_done once. Story 2.2: retry_generation_job resets a failed
// or stale job on the same row (no new row, cap unchanged) and refuses
// completed / fresh / older jobs, not-ready Documents and other users;
// Realtime delivers a job's UPDATE to its owner only. Story 2.3: a new job
// plans and runs summaries, key_concepts and flashcards; old-style rows get
// {summaries}; B cannot read A's key concepts or flashcards; replace_material
// refuses an unplanned kind; a time-budget stop leaves retry_count alone, a
// real failure or stale job increments it. Story 2.4: a new job plans and
// runs quiz as a fourth step; the answer columns of questions
// (correct_option, explanation, model_answer) and select * are refused to
// the authenticated role even on its own rows; B cannot read A's questions;
// replace_material refuses quiz on a job that did not plan it; students
// cannot insert or update any material table or write ai_calls (Story 4.2:
// they may delete their own material rows, and only those). Every
// runJob here goes through runMocked, so no test can reach the real Claude
// API. Story 5.1: jobs are created only through start_generation_job
// (direct inserts are refused with 42501) and retry_generation_job takes
// (p_job_id, p_confirm); the regeneration behaviour itself is in
// tests/isolation/regenerate.test.ts.

const PAGES = 3;
const created: string[] = [];
const uploadedPaths: string[] = [];
let userA: TestUser;
let userB: TestUser;
let courseId: string;
let documentA: string;
let otherDocumentA: string;
let jobA: string;

const OUTPUT: SummariesOutput = {
  sections: [
    {
      title: "Innledning",
      first_page: 1,
      last_page: 1,
      points: Array.from({ length: 6 }, (_, i) => ({
        text: `Innledning punkt ${i + 1}`,
        source_pages: [1],
      })),
    },
    {
      title: "Hoveddel",
      first_page: 2,
      last_page: 3,
      points: Array.from({ length: 6 }, (_, i) => ({
        text: `Hoveddel punkt ${i + 1}`,
        source_pages: [2, 3],
      })),
    },
  ],
};

// Story 2.3: Key Concepts out of page order with a duplicate term, and 6
// cards (3 pages → 5–10 accepted).
const CONCEPTS_OUTPUT: KeyConceptsOutput = {
  concepts: [
    { term: "Funksjonell avhengighet", definition: "Kort forklart. Brukes f.eks. i 3NF.", source_pages: [3] },
    { term: "Normalisering", definition: "Å dele opp tabeller.", source_pages: [1, 2] },
    { term: " normalisering ", definition: "Duplikat.", source_pages: [1] },
    { term: "Primærnøkkel", definition: "Identifiserer en rad.", source_pages: [2] },
  ],
};

const CARDS_OUTPUT: FlashcardsOutput = {
  cards: Array.from({ length: 6 }, (_, i) => ({
    front: `Spørsmål ${i + 1}?`,
    back: `Svar ${i + 1}.`,
    source_pages: [(i % PAGES) + 1],
  })),
};

// Story 2.4: 10 questions (3 pages → 5–10 accepted), 7 multiple choice (70 %).
const QUIZ_OUTPUT: QuizOutput = {
  questions: Array.from({ length: 10 }, (_, i) =>
    i < 7
      ? {
          type: "multiple_choice" as const,
          question: `Flervalg ${i + 1}?`,
          options: [`A${i}`, `B${i}`, `C${i}`, `D${i}`],
          correct_option: i % 4,
          explanation: `Forklaring ${i + 1}.`,
          source_pages: [(i % PAGES) + 1],
        }
      : {
          type: "short_answer" as const,
          question: `Kortsvar ${i + 1}?`,
          model_answer: `Modellsvar ${i + 1}.`,
          source_pages: [(i % PAGES) + 1],
        },
  ),
};

/** The columns of questions the authenticated role may select (decision 1). */
const SAFE_QUESTION_COLUMNS =
  "id, user_id, document_id, generation_job_id, position, type, question, options, source_pages, verification_status, unverified_reason, edited_by_user, created_at";

/** A fake SDK client that answers with `output`. */
function fakeAiWith(output: unknown): AiClient {
  return {
    messages: {
      stream: () => ({
        on() {
          return this;
        },
        async finalMessage() {
          return {
            stop_reason: "end_turn",
            stop_details: null,
            usage: { input_tokens: 900, output_tokens: 400 },
            parsed_output: output,
          };
        },
      }),
    },
  } as unknown as AiClient;
}

const fakeAi = fakeAiWith(OUTPUT);

const mockedGenerate: typeof generateSummaries = (input, ctx) =>
  generateSummaries(input, { ...ctx, client: fakeAi });
const mockedKeyConcepts: typeof generateKeyConcepts = (input, ctx) =>
  generateKeyConcepts(input, { ...ctx, client: fakeAiWith(CONCEPTS_OUTPUT) });
const mockedFlashcards: typeof generateFlashcards = (input, ctx) =>
  generateFlashcards(input, { ...ctx, client: fakeAiWith(CARDS_OUTPUT) });
const mockedQuiz: typeof generateQuiz = (input, ctx) =>
  generateQuiz(input, { ...ctx, client: fakeAiWith(QUIZ_OUTPUT) });

/**
 * runJob with all four calls mocked at the lib/ai boundary, so no test
 * can reach the real Claude API.
 */
function runMocked(
  jobId: string,
  overrides: Partial<Parameters<typeof runJob>[1]> = {},
): Promise<void> {
  return runJob(jobId, {
    startedAt: Date.now(),
    db: testAdminClient(),
    generate: mockedGenerate,
    generateKeyConcepts: mockedKeyConcepts,
    generateFlashcards: mockedFlashcards,
    generateQuiz: mockedQuiz,
    ...overrides,
  });
}

async function uploadAndRegister(user: TestUser, pages: number): Promise<string> {
  const documentId = randomUUID();
  const path = buildStoragePath(user.id, documentId, "uke7.pdf");
  const { error } = await user.client.storage
    .from(BUCKET)
    .upload(path, makeNumberedPdf(pages), { contentType: "application/pdf" });
  if (error) throw new Error(`upload failed: ${error.message}`);
  uploadedPaths.push(path);
  const registered = await registerDocumentWith(user.client, {
    courseId,
    storagePath: path,
    fileName: "uke7.pdf",
  });
  if (!registered.ok || registered.data.status !== "ready") {
    throw new Error("register failed");
  }
  return documentId;
}

async function start(user: TestUser, documentId: string) {
  let scheduled: string | null = null;
  const result = await startGenerationWith(
    user.client,
    { documentId, settings: { detailLevel: "standard", outputLanguage: "nb" } },
    { now: new Date(), schedule: (id) => (scheduled = id) },
  );
  return { result, scheduled: scheduled as string | null };
}

async function jobRow(id: string) {
  const { data, error } = await testAdminClient()
    .from("generation_jobs")
    .select("status, steps_done, failure_reason, user_id")
    .eq("id", id)
    .single();
  expect(error).toBeNull();
  return data;
}

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  userA = await signUpRandomUser("generation");
  created.push(userA.id);
  userB = await signUpRandomUser("generation");
  created.push(userB.id);
  for (const user of [userA, userB]) {
    const ack = await acknowledgeNoticeWith(user.client);
    if (!ack.ok) throw new Error(`acknowledge failed: ${ack.error}`);
  }
  const course = await createCourseWith(userA.client, { name: "IBE160" });
  if (!course.ok) throw new Error(course.error);
  courseId = course.data.id;
  documentA = await uploadAndRegister(userA, PAGES);
  otherDocumentA = await uploadAndRegister(userA, PAGES);
});

afterAll(async () => {
  vi.restoreAllMocks();
  if (uploadedPaths.length > 0) {
    await testAdminClient().storage.from(BUCKET).remove(uploadedPaths);
  }
  await deleteTestUsers(created);
});

describe("generation: owner (positive control)", () => {
  it("A starts a job: settings saved, job queued, then completed with all four planned steps", async () => {
    const { result, scheduled } = await start(userA, documentA);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    jobA = result.data.jobId;
    expect(scheduled).toBe(jobA);
    expect((await jobRow(jobA))?.status).toBe("queued");
    // Story 2.3: the planned steps are frozen on the new row.
    const planned = await testAdminClient()
      .from("generation_jobs")
      .select("planned_steps, failure_code")
      .eq("id", jobA)
      .single();
    expect(planned.data).toEqual({
      planned_steps: ["summaries", "key_concepts", "flashcards", "quiz", "grounding"],
      failure_code: null,
    });

    const { data: doc } = await userA.client
      .from("documents")
      .select("detail_level, output_language")
      .eq("id", documentA)
      .single();
    expect(doc).toEqual({ detail_level: "standard", output_language: "nb" });

    await runMocked(jobA);
    expect(await jobRow(jobA)).toEqual({
      status: "completed",
      steps_done: ["summaries", "key_concepts", "flashcards", "quiz", "grounding"],
      failure_reason: null,
      user_id: userA.id,
    });

    const { data: points, error } = await userA.client
      .from("summary_points")
      .select("section_index, section_title, point_index, source_pages, user_id, verification_status, edited_by_user, generation_job_id")
      .eq("document_id", documentA)
      .order("section_index")
      .order("point_index");
    expect(error).toBeNull();
    expect(points).toHaveLength(12);
    expect(points?.[0]).toEqual({
      section_index: 0,
      section_title: "Innledning",
      point_index: 0,
      source_pages: [1],
      user_id: userA.id,
      verification_status: "unverified",
      edited_by_user: false,
      generation_job_id: jobA,
    });
    expect(points?.every((p) => p.user_id === userA.id)).toBe(true);

    // Key Concepts: duplicate dropped, ordered by lowest source page.
    const { data: concepts, error: conceptsError } = await userA.client
      .from("key_concepts")
      .select("position, term, source_pages, user_id, verification_status, edited_by_user, generation_job_id")
      .eq("document_id", documentA)
      .order("position");
    expect(conceptsError).toBeNull();
    expect(concepts?.map((c) => [c.position, c.term, c.source_pages])).toEqual([
      [0, "Normalisering", [1, 2]],
      [1, "Primærnøkkel", [2]],
      [2, "Funksjonell avhengighet", [3]],
    ]);
    expect(concepts?.[0]).toMatchObject({
      user_id: userA.id,
      verification_status: "unverified",
      edited_by_user: false,
      generation_job_id: jobA,
    });

    const { data: cards, error: cardsError } = await userA.client
      .from("flashcards")
      .select("position, front, back, source_pages, user_id, verification_status, generation_job_id")
      .eq("document_id", documentA)
      .order("position");
    expect(cardsError).toBeNull();
    expect(cards).toHaveLength(6);
    expect(cards?.[0]).toEqual({
      position: 0,
      front: "Spørsmål 1?",
      back: "Svar 1.",
      source_pages: [1],
      user_id: userA.id,
      verification_status: "unverified",
      generation_job_id: jobA,
    });

    // Story 2.4: the questions, read by A through the safe columns only.
    const { data: questions, error: questionsError } = await userA.client
      .from("questions")
      .select(SAFE_QUESTION_COLUMNS)
      .eq("document_id", documentA)
      .order("position");
    expect(questionsError).toBeNull();
    expect(questions).toHaveLength(10);
    expect(questions?.filter((q) => q.type === "multiple_choice")).toHaveLength(7);
    expect(questions?.[0]).toMatchObject({
      position: 0,
      type: "multiple_choice",
      question: "Flervalg 1?",
      source_pages: [1],
      user_id: userA.id,
      document_id: documentA,
      generation_job_id: jobA,
      verification_status: "unverified",
      unverified_reason: "Innholdet samsvarer ikke tydelig med teksten på side 1.",
      edited_by_user: false,
    });
    // The owner still reads the (shuffled) options through the safe columns.
    expect([...(questions?.[0].options ?? [])].sort()).toEqual(["A0", "B0", "C0", "D0"]);
    expect(questions?.[9]).toMatchObject({
      position: 9,
      type: "short_answer",
      question: "Kortsvar 10?",
      options: null,
      source_pages: [1],
    });
    // The answers are stored (only the service role can read them).
    const answers = await testAdminClient()
      .from("questions")
      .select("position, options, correct_option, explanation, model_answer")
      .eq("document_id", documentA)
      .order("position");
    // Fix 2.4: the options are shuffled after validation, so assert content:
    // the same four texts, and correct_option points at the reply's correct
    // option (index 0, "A0").
    const first = answers.data?.[0];
    expect(first).toMatchObject({
      position: 0,
      explanation: "Forklaring 1.",
      model_answer: null,
    });
    expect([...(first?.options ?? [])].sort()).toEqual(["A0", "B0", "C0", "D0"]);
    expect(first?.options?.[first.correct_option ?? -1]).toBe("A0");
    expect(answers.data?.[9]).toEqual({
      position: 9,
      options: null,
      correct_option: null,
      explanation: null,
      model_answer: "Modellsvar 10.",
    });

    // One ai_calls row per call: four steps, four rows.
    const { data: calls } = await userA.client
      .from("ai_calls")
      .select("user_id, kind, job_id, input_tokens, output_tokens, outcome")
      .eq("job_id", jobA);
    expect(calls).toHaveLength(4);
    for (const call of calls ?? []) {
      expect(call).toEqual({
        user_id: userA.id,
        kind: "generation",
        job_id: jobA,
        input_tokens: 900,
        output_tokens: 400,
        outcome: "success",
      });
    }
  });

  it("a second active job for the same Document is refused by the index", async () => {
    const first = await start(userA, otherDocumentA);
    expect(first.result.ok).toBe(true);
    const second = await start(userA, otherDocumentA);
    expect(second.result).toEqual({ ok: false, error: MESSAGE_ALREADY_RUNNING });
    expect(second.scheduled).toBeNull();
    // Directly through the RPC too (Story 5.1: the only way to create a job).
    const direct = await userA.client.rpc("start_generation_job", {
      p_document_id: otherDocumentA,
      p_kind: null as unknown as string,
      p_detail_level: "kort",
      p_output_language: "nb",
      p_confirm: false,
    });
    expect(direct.error?.code).toBe("23505");
    // Story 5.1: a direct insert is refused outright (insert revoked).
    const insert = await userA.client.from("generation_jobs").insert({
      user_id: userA.id,
      document_id: otherDocumentA,
      detail_level: "kort",
      output_language: "nb",
    });
    expect(insert.error?.code).toBe("42501");
    // Leave no active job behind.
    if (first.result.ok) {
      await runMocked(first.result.data.jobId);
      expect((await jobRow(first.result.data.jobId))?.status).toBe("completed");
    }
  });

  it("a stale running job is marked failed and a new job starts", async () => {
    const old = new Date(Date.now() - 7 * 60 * 1000).toISOString();
    // Set up as the runner would leave it (students cannot write status
    // on insert or heartbeat_at at all).
    const inserted = await testAdminClient()
      .from("generation_jobs")
      .insert({
        user_id: userA.id,
        document_id: documentA,
        status: "running",
        detail_level: "standard",
        output_language: "nb",
        heartbeat_at: old,
      })
      .select("id")
      .single();
    expect(inserted.error).toBeNull();
    const staleId = inserted.data!.id;

    const next = await start(userA, documentA);
    expect(next.result.ok).toBe(true);
    expect(await jobRow(staleId)).toMatchObject({
      status: "failed",
      failure_reason: REASON_STALE,
    });
    // Story 2.3: marked stale by the student's own client, with code stale.
    const code = await testAdminClient()
      .from("generation_jobs")
      .select("failure_code")
      .eq("id", staleId)
      .single();
    expect(code.data?.failure_code).toBe("stale");
    if (next.result.ok) {
      await runMocked(next.result.data.jobId);
    }
  });

  it("the database rejects an unknown job status and a failed job without a reason", async () => {
    const unknown = await userA.client
      .from("generation_jobs")
      .update({ status: "done" })
      .eq("id", jobA);
    expect(unknown.error?.code).toBe("23514");
    const noReason = await userA.client
      .from("generation_jobs")
      .update({ status: "failed" })
      .eq("id", jobA);
    expect(noReason.error?.code).toBe("23514");
  });

  it("A cannot change created_at, steps_done or heartbeat_at of its own job", async () => {
    const before = await testAdminClient()
      .from("generation_jobs")
      .select("created_at, steps_done, heartbeat_at")
      .eq("id", jobA)
      .single();
    for (const values of [
      { created_at: "2000-01-01T00:00:00Z" },
      { steps_done: [] as string[] },
      { heartbeat_at: "2999-01-01T00:00:00Z" },
    ]) {
      const { error } = await userA.client
        .from("generation_jobs")
        .update(values)
        .eq("id", jobA);
      expect(error?.code).toBe("42501");
    }
    // Nor set them on insert (Story 5.1: students may not insert jobs at all).
    const insert = await userA.client.from("generation_jobs").insert({
      user_id: userA.id,
      document_id: otherDocumentA,
      detail_level: "kort",
      output_language: "nb",
      created_at: "2000-01-01T00:00:00Z",
    });
    expect(insert.error?.code).toBe("42501");
    const after = await testAdminClient()
      .from("generation_jobs")
      .select("created_at, steps_done, heartbeat_at")
      .eq("id", jobA)
      .single();
    expect(after.data).toEqual(before.data);
  });
});

describe("generation: queries for the Document page", () => {
  it("lists Sections in order with points in order, page ranges and the job's language", async () => {
    const sections = await listSummarySections(userA.client, otherDocumentA);
    expect(sections.map((s) => [s.index, s.title, s.firstPage, s.lastPage, s.lang])).toEqual([
      [0, "Innledning", 1, 1, "nb"],
      [1, "Hoveddel", 2, 3, "nb"],
    ]);
    expect(sections[0].points.map((p) => p.text)).toEqual(
      Array.from({ length: 6 }, (_, i) => `Innledning punkt ${i + 1}`),
    );
    expect(sections[1].points[0].sourcePages).toEqual([2, 3]);
    expect(await listSummarySections(userB.client, otherDocumentA)).toEqual([]);
  });

  it("Story 2.3: lists Key Concepts and Flashcards in stored order with pages and the job's language", async () => {
    const concepts = await listKeyConcepts(userA.client, otherDocumentA);
    expect(concepts.map((c) => [c.term, c.sourcePages, c.lang])).toEqual([
      ["Normalisering", [1, 2], "nb"],
      ["Primærnøkkel", [2], "nb"],
      ["Funksjonell avhengighet", [3], "nb"],
    ]);
    const cards = await listFlashcards(userA.client, otherDocumentA);
    expect(cards.map((c) => c.front)).toEqual(
      Array.from({ length: 6 }, (_, i) => `Spørsmål ${i + 1}?`),
    );
    expect(cards[0]).toMatchObject({ back: "Svar 1.", sourcePages: [1], lang: "nb" });
    // B sees nothing of A's.
    expect(await listKeyConcepts(userB.client, otherDocumentA)).toEqual([]);
    expect(await listFlashcards(userB.client, otherDocumentA)).toEqual([]);
  });

  it("Story 2.3: an old-style job (no planned_steps sent) gets {summaries} and shows only Sammendrag", async () => {
    const admin = testAdminClient();
    // As Story 2.1 code inserted it: no planned_steps column.
    const { data, error } = await admin
      .from("generation_jobs")
      .insert({
        user_id: userA.id,
        document_id: otherDocumentA,
        status: "completed",
        detail_level: "standard",
        output_language: "nb",
        steps_done: ["summaries"],
        finished_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    expect(error).toBeNull();
    const latest = await getLatestJob(userA.client, otherDocumentA);
    expect(latest?.id).toBe(data?.id);
    expect(latest?.planned_steps).toEqual(["summaries"]);
    const view = stepStates(latest!, new Date());
    expect(view.steps).toEqual([{ step: "summaries", label: "Sammendrag", state: "done" }]);
    // The migration's backfill: every job created before Story 2.3 is {summaries}.
    const old = await admin
      .from("generation_jobs")
      .select("id, planned_steps")
      .lt("created_at", "2026-11-14T00:00:00Z");
    expect(old.error).toBeNull();
    expect(
      (old.data ?? []).filter(
        (job) => job.planned_steps.length !== 1 || job.planned_steps[0] !== "summaries",
      ),
    ).toEqual([]);
  });

  it("Story 2.3 review: listMaterialKinds finds every kind with rows, whatever the newest job; B gets none", async () => {
    // The newest job of otherDocumentA (inserted above) wrote nothing; the
    // material of the earlier job stays reachable.
    expect(await listMaterialKinds(userA.client, otherDocumentA)).toEqual([
      "summaries",
      "key_concepts",
      "flashcards",
    ]);
    expect(await listMaterialKinds(userB.client, otherDocumentA)).toEqual([]);
  });

  it("Story 2.4: getMaterialCounts counts the job's flashcards and questions (head counts); B gets 0", async () => {
    // The job that wrote otherDocumentA's material.
    const writer = await testAdminClient()
      .from("questions")
      .select("generation_job_id")
      .eq("document_id", otherDocumentA)
      .limit(1)
      .single();
    expect(writer.error).toBeNull();
    const jobId = writer.data!.generation_job_id;
    const ids = { documentId: otherDocumentA, jobId, userId: userA.id };
    expect(await getMaterialCounts(userA.client, ids)).toEqual({
      flashcards: 6,
      questions: 10,
    });
    // Filtered on the job (review E3): the newest job (inserted above) wrote
    // nothing, so it counts 0 although the Document has material.
    const latest = await getLatestJob(userA.client, otherDocumentA);
    expect(latest?.id).not.toBe(jobId);
    expect(
      await getMaterialCounts(userA.client, { ...ids, jobId: latest!.id }),
    ).toEqual({ flashcards: 0, questions: 0 });
    expect(await getMaterialCounts(userB.client, { ...ids, userId: userB.id })).toEqual({
      flashcards: 0,
      questions: 0,
    });
  });

  it("Story 2.4 review: a failed count read returns null and logs ids only", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      // A malformed job id makes both head counts fail (22P02).
      expect(
        await getMaterialCounts(userA.client, {
          documentId: otherDocumentA,
          jobId: "not-a-uuid",
          userId: userA.id,
        }),
      ).toBeNull();
      expect(info.mock.calls.map((args) => JSON.parse(String(args[0])))).toEqual([
        {
          event: "material_counts_failed",
          userId: userA.id,
          documentId: otherDocumentA,
          jobId: "not-a-uuid",
        },
      ]);
    } finally {
      info.mockRestore();
    }
  });

  it("getLatestJob returns the Document's newest job", async () => {
    const { data } = await testAdminClient()
      .from("generation_jobs")
      .select("id")
      .eq("document_id", documentA)
      .order("created_at", { ascending: false })
      .limit(1)
      .single();
    const latest = await getLatestJob(userA.client, documentA);
    expect(latest?.id).toBe(data?.id);
    expect(latest?.id).not.toBe(jobA);
    expect(latest?.status).toBe("completed");
    expect(await getLatestJob(userB.client, documentA)).toBeNull();
  });

  it("getDocument returns A's Document with its settings, null for B and a malformed id", async () => {
    expect(await getDocument(userA.client, documentA)).toMatchObject({
      id: documentA,
      status: "ready",
      detail_level: "standard",
      output_language: "nb",
    });
    expect(await getDocument(userB.client, documentA)).toBeNull();
    expect(await getDocument(userA.client, "not-a-uuid")).toBeNull();
  });
});

describe("generation: replace_material", () => {
  let runningJob: string;

  beforeAll(async () => {
    // A job as the runner has it while it works.
    const { data, error } = await testAdminClient()
      .from("generation_jobs")
      .insert({
        user_id: userA.id,
        document_id: documentA,
        status: "running",
        detail_level: "standard",
        output_language: "nb",
      })
      .select("id")
      .single();
    if (error || !data) throw new Error("running job insert failed");
    runningJob = data.id;
  });

  afterAll(async () => {
    await testAdminClient()
      .from("generation_jobs")
      .update({ status: "completed" })
      .eq("id", runningJob);
  });

  it("replaces the Document's summaries, keeps other Documents', appends steps_done once", async () => {
    const admin = testAdminClient();
    const before = await admin
      .from("summary_points")
      .select("id")
      .eq("document_id", otherDocumentA);
    expect(before.data?.length).toBe(12);

    const rows = [
      {
        section_index: 0,
        section_title: "Ny del",
        section_first_page: 1,
        section_last_page: 3,
        point_index: 0,
        text: "Nytt punkt",
        source_pages: [2],
      },
    ];
    for (let i = 0; i < 2; i++) {
      const { error } = await admin.rpc("replace_material", {
        job_id: runningJob,
        kind: "summaries",
        rows,
      });
      expect(error).toBeNull();
    }
    const { data: points } = await admin
      .from("summary_points")
      .select("text, user_id, generation_job_id")
      .eq("document_id", documentA);
    expect(points).toEqual([
      { text: "Nytt punkt", user_id: userA.id, generation_job_id: runningJob },
    ]);
    expect((await jobRow(runningJob))?.steps_done).toEqual(["summaries"]);
    const after = await admin
      .from("summary_points")
      .select("id")
      .eq("document_id", otherDocumentA);
    expect(after.data?.length).toBe(12);
  });

  it("a page outside the Document fails the whole call; the old rows stay", async () => {
    const admin = testAdminClient();
    const { error } = await admin.rpc("replace_material", {
      job_id: runningJob,
      kind: "summaries",
      rows: [
        {
          section_index: 0,
          section_title: "Feil",
          section_first_page: 1,
          section_last_page: 3,
          point_index: 0,
          text: "Feil side",
          source_pages: [PAGES + 1],
        },
      ],
    });
    expect(error).not.toBeNull();
    const { data: points } = await admin
      .from("summary_points")
      .select("text")
      .eq("document_id", documentA);
    expect(points).toEqual([{ text: "Nytt punkt" }]);
  });

  it("an unknown or unplanned kind with no rows is refused", async () => {
    const { error } = await testAdminClient().rpc("replace_material", {
      job_id: runningJob,
      kind: "flashcards",
      rows: [],
    });
    expect(error).not.toBeNull();
  });

  it("a job that is not running cannot write; the rows stay", async () => {
    const admin = testAdminClient();
    const { data: failedJob } = await admin
      .from("generation_jobs")
      .select("id")
      .eq("document_id", documentA)
      .eq("status", "failed")
      .limit(1)
      .single();
    for (const id of [jobA, failedJob!.id]) {
      const { error } = await admin.rpc("replace_material", {
        job_id: id,
        kind: "summaries",
        rows: [
          {
            section_index: 0,
            section_title: "Gammel jobb",
            section_first_page: 1,
            section_last_page: 1,
            point_index: 0,
            text: "Skal ikke lagres",
            source_pages: [1],
          },
        ],
      });
      expect(error).not.toBeNull();
    }
    const { data: points } = await admin
      .from("summary_points")
      .select("text")
      .eq("document_id", documentA);
    expect(points).toEqual([{ text: "Nytt punkt" }]);
  });

  it("Story 2.3: a kind not in the job's planned_steps is refused; nothing is written", async () => {
    const admin = testAdminClient();
    // runningJob was inserted without planned_steps: the default {summaries}.
    const planned = await admin
      .from("generation_jobs")
      .select("planned_steps")
      .eq("id", runningJob)
      .single();
    expect(planned.data?.planned_steps).toEqual(["summaries"]);
    const before = await admin.from("key_concepts").select("id").eq("document_id", documentA);
    const { error } = await admin.rpc("replace_material", {
      job_id: runningJob,
      kind: "key_concepts",
      rows: [{ position: 0, term: "Ikke planlagt", definition: "x", source_pages: [1] }],
    });
    expect(error).not.toBeNull();
    const after = await admin.from("key_concepts").select("id").eq("document_id", documentA);
    expect(after.data).toEqual(before.data);
    expect((await jobRow(runningJob))?.steps_done).toEqual(["summaries"]);
  });

  it("Story 2.3: a planned key_concepts / flashcards step replaces only its kind, stamped from the job", async () => {
    const admin = testAdminClient();
    const planned = await admin
      .from("generation_jobs")
      .update({ planned_steps: ["summaries", "key_concepts", "flashcards"] })
      .eq("id", runningJob);
    expect(planned.error).toBeNull();

    const concepts = await admin.rpc("replace_material", {
      job_id: runningJob,
      kind: "key_concepts",
      rows: [{ position: 0, term: "Nytt begrep", definition: "Ny definisjon.", source_pages: [2] }],
    });
    expect(concepts.error).toBeNull();
    const cards = await admin.rpc("replace_material", {
      job_id: runningJob,
      kind: "flashcards",
      rows: [{ position: 0, front: "Nytt kort?", back: "Ja.", source_pages: [3] }],
    });
    expect(cards.error).toBeNull();

    expect(
      (await admin
        .from("key_concepts")
        .select("term, user_id, generation_job_id")
        .eq("document_id", documentA)).data,
    ).toEqual([{ term: "Nytt begrep", user_id: userA.id, generation_job_id: runningJob }]);
    expect(
      (await admin
        .from("flashcards")
        .select("front, user_id, generation_job_id")
        .eq("document_id", documentA)).data,
    ).toEqual([{ front: "Nytt kort?", user_id: userA.id, generation_job_id: runningJob }]);
    // Summaries untouched; each step appended once.
    expect(
      (await admin.from("summary_points").select("text").eq("document_id", documentA)).data,
    ).toEqual([{ text: "Nytt punkt" }]);
    expect((await jobRow(runningJob))?.steps_done).toEqual([
      "summaries",
      "key_concepts",
      "flashcards",
    ]);
    // Other Documents keep theirs.
    expect(
      ((await admin.from("flashcards").select("id").eq("document_id", otherDocumentA)).data ?? [])
        .length,
    ).toBeGreaterThan(0);
  });

  it("Story 2.3: a page outside the Document fails a key_concepts / flashcards write; old rows stay", async () => {
    const admin = testAdminClient();
    const concept = await admin.rpc("replace_material", {
      job_id: runningJob,
      kind: "key_concepts",
      rows: [{ position: 0, term: "Feil", definition: "x", source_pages: [PAGES + 1] }],
    });
    expect(concept.error).not.toBeNull();
    const card = await admin.rpc("replace_material", {
      job_id: runningJob,
      kind: "flashcards",
      rows: [{ position: 0, front: "Feil", back: "x", source_pages: [PAGES + 1] }],
    });
    expect(card.error).not.toBeNull();
    expect(
      (await admin.from("key_concepts").select("term").eq("document_id", documentA)).data,
    ).toEqual([{ term: "Nytt begrep" }]);
    expect(
      (await admin.from("flashcards").select("front").eq("document_id", documentA)).data,
    ).toEqual([{ front: "Nytt kort?" }]);
  });

  it("Story 2.3 review: material written by an English job is listed with lang en", async () => {
    const admin = testAdminClient();
    // runningJob now plans all three kinds (test above); make it English.
    const english = await admin
      .from("generation_jobs")
      .update({ output_language: "en" })
      .eq("id", runningJob);
    expect(english.error).toBeNull();
    for (const [kind, rows] of [
      [
        "summaries",
        [
          {
            section_index: 0,
            section_title: "Intro",
            section_first_page: 1,
            section_last_page: 1,
            point_index: 0,
            text: "An English point.",
            source_pages: [1],
          },
        ],
      ],
      ["key_concepts", [{ position: 0, term: "Key", definition: "A term.", source_pages: [1] }]],
      ["flashcards", [{ position: 0, front: "What?", back: "This.", source_pages: [2] }]],
    ] as [string, Json][]) {
      const { error } = await admin.rpc("replace_material", { job_id: runningJob, kind, rows });
      expect(error).toBeNull();
    }
    const sections = await listSummarySections(userA.client, documentA);
    expect(sections.map((s) => [s.title, s.lang])).toEqual([["Intro", "en"]]);
    const concepts = await listKeyConcepts(userA.client, documentA);
    expect(concepts.map((c) => [c.term, c.lang])).toEqual([["Key", "en"]]);
    const cards = await listFlashcards(userA.client, documentA);
    expect(cards.map((c) => [c.front, c.lang])).toEqual([["What?", "en"]]);
  });

  it("Story 2.4: quiz on a job that did not plan it is refused; nothing is written", async () => {
    const admin = testAdminClient();
    const planned = await admin
      .from("generation_jobs")
      .select("planned_steps")
      .eq("id", runningJob)
      .single();
    expect(planned.data?.planned_steps).toEqual(["summaries", "key_concepts", "flashcards"]);
    const before = await admin
      .from("questions")
      .select("id, question")
      .eq("document_id", documentA)
      .order("position");
    const stepsBefore = (await jobRow(runningJob))?.steps_done;
    const { error } = await admin.rpc("replace_material", {
      job_id: runningJob,
      kind: "quiz",
      rows: [
        {
          position: 0,
          type: "short_answer",
          question: "Ikke planlagt?",
          options: null,
          correct_option: null,
          explanation: null,
          model_answer: "Nei.",
          source_pages: [1],
        },
      ],
    });
    expect(error?.code).toBe("22023");
    expect(error?.message).toContain("kind not planned");
    const after = await admin
      .from("questions")
      .select("id, question")
      .eq("document_id", documentA)
      .order("position");
    expect(after.data).toEqual(before.data);
    expect((await jobRow(runningJob))?.steps_done).toEqual(stepsBefore);
  });

  it("Story 2.4: a planned quiz replaces the Document's questions, stamped from the job; bad shapes and pages are refused", async () => {
    const admin = testAdminClient();
    const planned = await admin
      .from("generation_jobs")
      .update({ planned_steps: ["summaries", "key_concepts", "flashcards", "quiz"] })
      .eq("id", runningJob);
    expect(planned.error).toBeNull();

    const mcRow = {
      position: 0,
      type: "multiple_choice",
      question: "Ny flervalg?",
      options: ["a", "b", "c", "d"],
      correct_option: 2,
      explanation: "Fordi c.",
      model_answer: null,
      source_pages: [2],
    };
    const saRow = {
      position: 1,
      type: "short_answer",
      question: "Ny kortsvar?",
      options: null,
      correct_option: null,
      explanation: null,
      model_answer: "Svar.",
      source_pages: [3],
    };

    // A multiple-choice row with a model answer or 3 options breaks
    // questions_type_shape; a page outside the Document is refused; none
    // of them writes anything.
    const before = await admin
      .from("questions")
      .select("id")
      .eq("document_id", documentA)
      .order("position");
    for (const [rows, code, fragment] of [
      [[{ ...mcRow, model_answer: "x" }], "23514", "questions_type_shape"],
      [[{ ...mcRow, options: ["a", "b", "c"] }], "23514", "questions_type_shape"],
      [[{ ...saRow, position: 0, source_pages: [PAGES + 1] }], "22023", "page outside the document"],
    ] as [Json, string, string][]) {
      const { error } = await admin.rpc("replace_material", {
        job_id: runningJob,
        kind: "quiz",
        rows,
      });
      expect(error?.code).toBe(code);
      expect(error?.message).toContain(fragment);
    }
    expect(
      (await admin.from("questions").select("id").eq("document_id", documentA).order("position"))
        .data,
    ).toEqual(before.data);

    // The multiple-choice row carries another user's, Document's and job's
    // ids; they are ignored and the job's are stored (review V6).
    const foreign = {
      ...mcRow,
      user_id: userB.id,
      document_id: otherDocumentA,
      generation_job_id: jobA,
    };
    const saved = await admin.rpc("replace_material", {
      job_id: runningJob,
      kind: "quiz",
      rows: [foreign, saRow],
    });
    expect(saved.error).toBeNull();
    const stored = async () =>
      (
        await admin
          .from("questions")
          .select(
            "position, type, question, options, correct_option, explanation, model_answer, source_pages, user_id, document_id, generation_job_id, verification_status",
          )
          .eq("generation_job_id", runningJob)
          .order("position")
      ).data;
    const stamped = {
      user_id: userA.id,
      document_id: documentA,
      generation_job_id: runningJob,
      verification_status: "pending",
    };
    expect(await stored()).toEqual([
      { ...mcRow, ...stamped },
      { ...saRow, ...stamped },
    ]);
    expect((await jobRow(runningJob))?.steps_done).toContain("quiz");

    // A second successful quiz write on the same running job: the rows are
    // replaced, and quiz is in steps_done exactly once (review V5).
    const again = await admin.rpc("replace_material", {
      job_id: runningJob,
      kind: "quiz",
      rows: [mcRow, saRow],
    });
    expect(again.error).toBeNull();
    expect(await stored()).toEqual([
      { ...mcRow, ...stamped },
      { ...saRow, ...stamped },
    ]);
    expect(
      (await jobRow(runningJob))?.steps_done.filter((step) => step === "quiz"),
    ).toEqual(["quiz"]);
    // Other Documents keep theirs.
    expect(
      ((await admin.from("questions").select("id").eq("document_id", otherDocumentA)).data ?? [])
        .length,
    ).toBe(10);
  });

  it("students cannot call it", async () => {
    for (const client of [userA.client, userB.client, userClient()]) {
      const { error } = await client.rpc("replace_material", {
        job_id: jobA,
        kind: "summaries",
        rows: [],
      });
      // 42501 (no execute grant); never a successful call.
      expect(error).not.toBeNull();
    }
  });
});

describe("generation: time budget mid-job, then retry (Story 2.3)", () => {
  it("stops before key_concepts with time_budget; Prøv igjen resumes there without using a retry", async () => {
    const { result } = await start(userA, otherDocumentA);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const jobId = result.data.jobId;

    // Summaries runs; then the clock jumps so < 90 s remain before key_concepts.
    const startedAt = Date.now();
    let summariesDone = false;
    const summaries = vi.fn<typeof generateSummaries>(async (input, ctx) => {
      const out = await mockedGenerate(input, ctx);
      summariesDone = true;
      return out;
    });
    const keyConcepts = vi.fn(mockedKeyConcepts);
    await runMocked(jobId, {
      startedAt,
      generate: summaries,
      generateKeyConcepts: keyConcepts,
      now: () => (summariesDone ? startedAt + 250_000 : Date.now()),
    });
    expect(keyConcepts).not.toHaveBeenCalled();
    const stopped = await testAdminClient()
      .from("generation_jobs")
      .select("status, steps_done, failure_reason, failure_code, retry_count")
      .eq("id", jobId)
      .single();
    expect(stopped.data).toEqual({
      status: "failed",
      steps_done: ["summaries"],
      failure_reason: REASON_TIME_BUDGET,
      failure_code: "time_budget",
      retry_count: 0,
    });

    const retried = await retryGenerationWith(
      userA.client,
      { jobId },
      { schedule: () => {} },
    );
    expect(retried.ok).toBe(true);
    const generate = vi.fn(mockedGenerate);
    const keyConceptsAgain = vi.fn(mockedKeyConcepts);
    await runMocked(jobId, { generate, generateKeyConcepts: keyConceptsAgain });
    expect(generate).not.toHaveBeenCalled();
    expect(keyConceptsAgain).toHaveBeenCalledTimes(1);
    const done = await testAdminClient()
      .from("generation_jobs")
      .select("status, steps_done, failure_code, retry_count")
      .eq("id", jobId)
      .single();
    expect(done.data).toEqual({
      status: "completed",
      steps_done: ["summaries", "key_concepts", "flashcards", "quiz", "grounding"],
      failure_code: null,
      retry_count: 0,
    });
  });

  it("a real failure in key_concepts: failed (error), summaries kept, the retry counts", async () => {
    const { result } = await start(userA, otherDocumentA);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const jobId = result.data.jobId;
    const bad: typeof generateKeyConcepts = (input, ctx) =>
      generateKeyConcepts(input, {
        ...ctx,
        client: fakeAiWith({
          concepts: [{ term: "A", definition: "En. To. Tre.", source_pages: [1] }],
        }),
      });
    await runMocked(jobId, { generateKeyConcepts: bad });
    const failed = await testAdminClient()
      .from("generation_jobs")
      .select("status, steps_done, failure_reason, failure_code")
      .eq("id", jobId)
      .single();
    expect(failed.data).toEqual({
      status: "failed",
      steps_done: ["summaries"],
      failure_reason: "Vi fikk et ugyldig svar fra KI-tjenesten. Prøv igjen.",
      failure_code: "error",
    });
    // The summaries this job wrote are kept.
    const { data: points } = await testAdminClient()
      .from("summary_points")
      .select("generation_job_id")
      .eq("document_id", otherDocumentA);
    expect(points?.every((p) => p.generation_job_id === jobId)).toBe(true);
    expect((points ?? []).length).toBe(12);

    const retried = await retryGenerationWith(userA.client, { jobId }, { schedule: () => {} });
    expect(retried.ok).toBe(true);
    const count = await testAdminClient()
      .from("generation_jobs")
      .select("retry_count")
      .eq("id", jobId)
      .single();
    expect(count.data?.retry_count).toBe(1);
    await runMocked(jobId);
    expect((await jobRow(jobId))?.status).toBe("completed");
  });
});

describe("generation: retry (Story 2.2)", () => {
  // Each test sets up its own job with the test admin client. A job inserted
  // now is the Document's newest; `created_at` is set only for the older-job
  // case. Every test leaves no queued/running job behind.

  type JobSetup = {
    status: "queued" | "running" | "completed" | "failed";
    heartbeat_at?: string;
    created_at?: string;
    steps_done?: string[];
    failure_code?: "time_budget" | "stale" | "error";
  };

  const minutesAgo = (min: number) => new Date(Date.now() - min * 60 * 1000).toISOString();

  async function makeJob(setup: JobSetup): Promise<string> {
    const { data, error } = await testAdminClient()
      .from("generation_jobs")
      .insert({
        user_id: userA.id,
        document_id: otherDocumentA,
        detail_level: "standard",
        output_language: "nb",
        steps_done: ["summaries"],
        ...setup,
        ...(setup.status === "failed"
          ? {
              failure_reason: "KI-tjenesten er opptatt akkurat nå. Prøv igjen om litt.",
              finished_at: new Date().toISOString(),
            }
          : {}),
        ...(setup.status === "completed" ? { finished_at: new Date().toISOString() } : {}),
      })
      .select("id")
      .single();
    if (error || !data) throw new Error(`job insert failed: ${error?.code}`);
    return data.id;
  }

  async function retry(user: TestUser, jobId: string) {
    let scheduled: string | null = null;
    const result = await retryGenerationWith(
      user.client,
      { jobId },
      { schedule: (id) => (scheduled = id) },
    );
    return { result, scheduled: scheduled as string | null };
  }

  async function fullRow(id: string) {
    const { data } = await testAdminClient()
      .from("generation_jobs")
      .select("id, status, steps_done, failure_reason, finished_at, heartbeat_at, created_at, detail_level, output_language")
      .eq("id", id)
      .single();
    return data!;
  }

  async function jobCount(userId: string) {
    const { count } = await testAdminClient()
      .from("generation_jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId);
    return count;
  }

  async function runToEnd(jobId: string) {
    const generate = vi.fn(mockedGenerate);
    await runMocked(jobId, { generate });
    return generate;
  }

  it("allows 3 retries per job, then refuses the 4th with the limit message (AS103)", async () => {
    const jobId = await makeJob({ status: "failed" });
    const countBefore = await jobCount(userA.id);
    for (let attempt = 1; attempt <= 3; attempt++) {
      const { result, scheduled } = await retry(userA, jobId);
      expect(result).toEqual({ ok: true, data: { jobId, documentId: otherDocumentA } });
      expect(scheduled).toBe(jobId);
      // Fail it again, as a failing step would, so the next retry is allowed.
      const { error } = await testAdminClient()
        .from("generation_jobs")
        .update({ status: "failed", failure_reason: MESSAGE_GENERIC, finished_at: new Date().toISOString() })
        .eq("id", jobId);
      expect(error).toBeNull();
    }
    const counter = await testAdminClient()
      .from("generation_jobs")
      .select("retry_count")
      .eq("id", jobId)
      .single();
    expect(counter.data?.retry_count).toBe(3);

    const fourth = await retry(userA, jobId);
    expect(fourth.result).toEqual({ ok: false, error: MESSAGE_RETRY_LIMIT });
    expect(fourth.scheduled).toBeNull();
    expect((await fullRow(jobId)).status).toBe("failed");
    expect(await jobCount(userA.id)).toBe(countBefore);
  });

  async function retryCount(jobId: string) {
    const { data } = await testAdminClient()
      .from("generation_jobs")
      .select("retry_count, failure_code")
      .eq("id", jobId)
      .single();
    return data!;
  }

  async function failAgain(jobId: string, failure_code: "time_budget" | "error") {
    const { error } = await testAdminClient()
      .from("generation_jobs")
      .update({
        status: "failed",
        failure_reason: failure_code === "time_budget" ? REASON_TIME_BUDGET : MESSAGE_GENERIC,
        failure_code,
        finished_at: new Date().toISOString(),
      })
      .eq("id", jobId);
    expect(error).toBeNull();
  }

  it("Story 2.3: a time-budget stop does not use up a retry; a real failure does; the code is cleared", async () => {
    const jobId = await makeJob({ status: "failed", failure_code: "time_budget" });
    // Even past the limit's count, time-budget stops keep retrying.
    for (let attempt = 1; attempt <= 4; attempt++) {
      const { result } = await retry(userA, jobId);
      expect(result.ok).toBe(true);
      expect(await retryCount(jobId)).toEqual({ retry_count: 0, failure_code: null });
      await failAgain(jobId, "time_budget");
    }
    await failAgain(jobId, "error");
    expect((await retry(userA, jobId)).result.ok).toBe(true);
    expect(await retryCount(jobId)).toEqual({ retry_count: 1, failure_code: null });
    // Leave it failed, not queued.
    await failAgain(jobId, "error");
  });

  it("Story 2.3: a failed job without a code (older rows) still counts", async () => {
    const jobId = await makeJob({ status: "failed" });
    expect((await retry(userA, jobId)).result.ok).toBe(true);
    expect((await retryCount(jobId)).retry_count).toBe(1);
    await failAgain(jobId, "error");
  });

  it("Story 2.3: a stale queued/running job counts, whatever its code", async () => {
    const jobId = await makeJob({ status: "running", heartbeat_at: minutesAgo(7) });
    expect((await retry(userA, jobId)).result.ok).toBe(true);
    expect((await retryCount(jobId)).retry_count).toBe(1);
    await failAgain(jobId, "error");
    // A stale-marked job (failure_code stale) counts too.
    const { error } = await testAdminClient()
      .from("generation_jobs")
      .update({ failure_code: "stale", failure_reason: REASON_STALE })
      .eq("id", jobId);
    expect(error).toBeNull();
    expect((await retry(userA, jobId)).result.ok).toBe(true);
    expect((await retryCount(jobId)).retry_count).toBe(2);
    await failAgain(jobId, "error");
  });

  it("Story 2.3: students may set failure_code only to stale (not time_budget, not cleared)", async () => {
    const jobId = await makeJob({ status: "failed", failure_code: "error" });
    for (const failure_code of ["time_budget", null] as const) {
      const { error } = await userA.client
        .from("generation_jobs")
        .update({ failure_code })
        .eq("id", jobId);
      expect(error?.code).toBe("42501");
    }
    const noCode = await makeJob({ status: "failed" });
    const asError = await userA.client
      .from("generation_jobs")
      .update({ failure_code: "error" })
      .eq("id", noCode);
    expect(asError.error?.code).toBe("42501");
    const stale = await userA.client
      .from("generation_jobs")
      .update({ failure_code: "stale" })
      .eq("id", jobId);
    expect(stale.error).toBeNull();
    expect((await retryCount(jobId)).failure_code).toBe("stale");
    // Nor write planned_steps after insert.
    const planned = await userA.client
      .from("generation_jobs")
      .update({ planned_steps: ["summaries"] })
      .eq("id", jobId);
    expect(planned.error?.code).toBe("42501");
  });

  it("Story 2.3: a completed job stays refused (no 'continue a completed job')", async () => {
    const jobId = await makeJob({ status: "completed" });
    const { result } = await retry(userA, jobId);
    expect(result).toEqual({ ok: false, error: MESSAGE_NOT_RETRYABLE });
  });

  it("students cannot write retry_count themselves", async () => {
    const jobId = await makeJob({ status: "failed" });
    const { error } = await userA.client
      .from("generation_jobs")
      .update({ retry_count: 0 })
      .eq("id", jobId);
    expect(error?.code).toBe("42501");
  });

  it("a completed job is refused; nothing changes", async () => {
    const jobId = await makeJob({ status: "completed" });
    const before = await fullRow(jobId);
    const { result, scheduled } = await retry(userA, jobId);
    expect(result).toEqual({ ok: false, error: MESSAGE_NOT_RETRYABLE });
    expect(scheduled).toBeNull();
    expect(await fullRow(jobId)).toEqual(before);
  });

  it("a running job with a fresh heartbeat is refused", async () => {
    const jobId = await makeJob({ status: "running", heartbeat_at: new Date().toISOString() });
    try {
      const { result } = await retry(userA, jobId);
      expect(result).toEqual({ ok: false, error: MESSAGE_NOT_RETRYABLE });
      expect((await fullRow(jobId)).status).toBe("running");
    } finally {
      await testAdminClient()
        .from("generation_jobs")
        .update({ status: "completed" })
        .eq("id", jobId);
    }
  });

  it("B cannot retry A's failed job; nothing changes", async () => {
    const jobId = await makeJob({ status: "failed" });
    const before = await fullRow(jobId);
    const { result, scheduled } = await retry(userB, jobId);
    expect(result).toEqual({ ok: false, error: MESSAGE_JOB_NOT_FOUND });
    expect(scheduled).toBeNull();
    // Directly through the RPC too.
    const direct = await userB.client.rpc("retry_generation_job", { p_job_id: jobId });
    expect(direct.error?.code).toBe("P0002");
    // anon has no execute grant.
    const anon = await userClient().rpc("retry_generation_job", { p_job_id: jobId });
    expect(anon.error).not.toBeNull();
    expect(await fullRow(jobId)).toEqual(before);
  });

  it("a failed job on a Document that is not ready is refused", async () => {
    const jobId = await makeJob({ status: "failed" });
    const admin = testAdminClient();
    const { data: doc } = await admin
      .from("documents")
      .select("detected_language")
      .eq("id", otherDocumentA)
      .single();
    // detected_language is set only on ready Documents (check constraint).
    const notReady = await admin
      .from("documents")
      .update({ status: "extracting", detected_language: null })
      .eq("id", otherDocumentA);
    expect(notReady.error).toBeNull();
    try {
      const { result } = await retry(userA, jobId);
      expect(result).toEqual({ ok: false, error: MESSAGE_NOT_READY });
      expect((await fullRow(jobId)).status).toBe("failed");
    } finally {
      const restored = await admin
        .from("documents")
        .update({ status: "ready", detected_language: doc!.detected_language })
        .eq("id", otherDocumentA);
      expect(restored.error).toBeNull();
    }
  });

  it("A retries its failed job: same row → queued, no new row, then resumes after the done step", async () => {
    const jobId = await makeJob({ status: "failed", heartbeat_at: minutesAgo(1) });
    const before = await fullRow(jobId);
    const countBefore = await jobCount(userA.id);
    const { result, scheduled } = await retry(userA, jobId);
    expect(result).toEqual({ ok: true, data: { jobId, documentId: otherDocumentA } });
    expect(scheduled).toBe(jobId);

    const after = await fullRow(jobId);
    expect(after).toMatchObject({
      id: jobId,
      status: "queued",
      failure_reason: null,
      finished_at: null,
      steps_done: ["summaries"],
      created_at: before.created_at,
      detail_level: before.detail_level,
      output_language: before.output_language,
    });
    expect(Date.parse(after.heartbeat_at)).toBeGreaterThan(Date.parse(before.heartbeat_at));
    expect(await jobCount(userA.id)).toBe(countBefore);

    const generate = await runToEnd(jobId);
    expect(generate).not.toHaveBeenCalled();
    expect(await fullRow(jobId)).toMatchObject({
      status: "completed",
      steps_done: ["summaries"],
    });
    // The finished step's output is kept.
    expect((await listSummarySections(userA.client, otherDocumentA)).length).toBe(2);
  });

  for (const status of ["running", "queued"] as const) {
    it(`a stale ${status} job is treated as failed and retried on the same row`, async () => {
      const jobId = await makeJob({ status, heartbeat_at: minutesAgo(7) });
      const before = await fullRow(jobId);
      const countBefore = await jobCount(userA.id);
      const { result } = await retry(userA, jobId);
      expect(result).toEqual({ ok: true, data: { jobId, documentId: otherDocumentA } });
      const after = await fullRow(jobId);
      expect(after.status).toBe("queued");
      expect(Date.parse(after.heartbeat_at)).toBeGreaterThan(Date.parse(before.heartbeat_at));
      expect(await jobCount(userA.id)).toBe(countBefore);
      await runToEnd(jobId);
      expect((await fullRow(jobId)).status).toBe("completed");
    });
  }

  it("an older failed job of the Document is refused (only the newest job)", async () => {
    const older = await makeJob({ status: "failed", created_at: minutesAgo(60) });
    await makeJob({ status: "completed" });
    const { data: newest } = await testAdminClient()
      .from("generation_jobs")
      .select("id")
      .eq("document_id", otherDocumentA)
      .order("created_at", { ascending: false })
      .limit(1)
      .single();
    expect(newest!.id).not.toBe(older);
    const { result } = await retry(userA, older);
    expect(result).toEqual({ ok: false, error: MESSAGE_NOT_RETRYABLE });
    expect((await fullRow(older)).status).toBe("failed");
  });
});

describe("generation: Realtime (Story 2.2)", () => {
  type JobEvent = {
    id?: string;
    status?: string;
    steps_done?: string[];
    planned_steps?: string[];
    failure_reason?: string | null;
    heartbeat_at?: unknown;
  };
  type Subscription = { channel: RealtimeChannel; events: JobEvent[] };

  function subscribe(user: TestUser, name: string, jobId: string): Promise<Subscription> {
    const events: JobEvent[] = [];
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("subscribe timed out")), 15_000);
      const channel = user.client
        .channel(name)
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "generation_jobs",
            filter: `id=eq.${jobId}`,
          },
          (payload) => events.push(payload.new as JobEvent),
        );
      channel.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          clearTimeout(timer);
          resolve({ channel, events });
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          clearTimeout(timer);
          reject(new Error(`subscribe failed: ${status}`));
        }
      });
    });
  }

  async function waitFor(check: () => boolean, ms: number): Promise<void> {
    const end = Date.now() + ms;
    while (!check() && Date.now() < end) {
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  it("A receives its job's UPDATE with status and steps_done; B receives nothing", { timeout: 60_000 }, async () => {
    const admin = testAdminClient();
    const { data, error } = await admin
      .from("generation_jobs")
      .insert({
        user_id: userA.id,
        document_id: otherDocumentA,
        status: "completed",
        detail_level: "standard",
        output_language: "nb",
        planned_steps: ["summaries", "key_concepts", "flashcards"],
      })
      .select("id")
      .single();
    if (error || !data) throw new Error("job insert failed");
    const jobId = data.id;
    const a = await subscribe(userA, `test-a-${jobId}`, jobId);
    const b = await subscribe(userB, `test-b-${jobId}`, jobId);
    try {
      // The first change may race the subscription becoming active; warm up
      // with heartbeat updates until A sees one.
      for (let i = 0; i < 15 && a.events.length === 0; i++) {
        await admin
          .from("generation_jobs")
          .update({ heartbeat_at: new Date().toISOString() })
          .eq("id", jobId);
        await waitFor(() => a.events.length > 0, 1_000);
      }
      expect(a.events.length).toBeGreaterThan(0);

      const reason = "Noe gikk galt. Prøv igjen.";
      const update = await admin
        .from("generation_jobs")
        .update({ status: "failed", failure_reason: reason, steps_done: ["summaries"] })
        .eq("id", jobId);
      expect(update.error).toBeNull();
      const isTheUpdate = (e: JobEvent) => e.status === "failed";
      await waitFor(() => a.events.some(isTheUpdate), 15_000);

      const event = a.events.find(isTheUpdate);
      expect(event).toMatchObject({
        id: jobId,
        status: "failed",
        steps_done: ["summaries"],
        planned_steps: ["summaries", "key_concepts", "flashcards"],
        failure_reason: reason,
      });
      expect(typeof event?.heartbeat_at).toBe("string");
      // The client component's parser accepts the real payload (Story 2.3).
      expect(parseJobPayload(event)).not.toBeNull();
      expect(parseJobPayload(event)?.planned_steps).toEqual([
        "summaries",
        "key_concepts",
        "flashcards",
      ]);
      // A has received this update, so B would have by now too.
      expect(b.events).toEqual([]);
    } finally {
      await userA.client.removeChannel(a.channel);
      await userB.client.removeChannel(b.channel);
    }
  });
});

describe("generation: grounding (Story 2.5)", () => {
  // The pages read "Side N av notatene om datamodellering" (makeNumberedPdf),
  // so items about "notatene" / "datamodellering" are supported and items
  // about photosynthesis or black holes are not. Jobs are inserted with the
  // admin client (as the runner finds them), so the daily cap is not used.
  let documentG: string;
  const REASON_1 = "Innholdet samsvarer ikke tydelig med teksten på side 1.";
  const REASON_2 = "Innholdet samsvarer ikke tydelig med teksten på side 2.";
  const REASON_23 = "Innholdet samsvarer ikke tydelig med teksten på sidene 2 og 3.";

  const G_SUMMARIES: SummariesOutput = {
    sections: [
      {
        title: "Innledning",
        first_page: 1,
        last_page: 1,
        points: Array.from({ length: 6 }, (_, i) => ({
          text: i % 2 === 0 ? "Notatene handler om datamodellering." : "Kvantefysikk og sorte hull.",
          source_pages: [1],
        })),
      },
      {
        title: "Hoveddel",
        first_page: 2,
        last_page: 3,
        points: Array.from({ length: 6 }, (_, i) => ({
          text: i % 2 === 0 ? "Datamodellering i notatene." : "Fotosyntese i grønne planter.",
          source_pages: [2, 3],
        })),
      },
    ],
  };
  const G_CONCEPTS: KeyConceptsOutput = {
    concepts: [
      { term: "Datamodellering", definition: "Står i notatene.", source_pages: [1] },
      { term: "Kvantefysikk", definition: "Om sorte hull.", source_pages: [2] },
      { term: "Notatene", definition: "Side tre av notatene.", source_pages: [3] },
    ],
  };
  const G_CARDS: FlashcardsOutput = {
    cards: Array.from({ length: 6 }, (_, i) =>
      i % 2 === 0
        ? { front: `Hva handler notatene om ${i}?`, back: "Datamodellering.", source_pages: [1] }
        : { front: `Hva er fotosyntese ${i}?`, back: "Planter lager sukker.", source_pages: [2] },
    ),
  };
  // Odd questions are unsupported, but their answers would match the page:
  // grounding must compare only the question text (decision 2).
  const G_QUIZ: QuizOutput = {
    questions: Array.from({ length: 10 }, (_, i) => {
      const question =
        i % 2 === 0 ? `Hva sier notatene om datamodellering ${i}?` : `Hva er fotosyntese ${i}?`;
      return i < 7
        ? {
            type: "multiple_choice" as const,
            question,
            options: [`A${i}`, `B${i}`, `C${i}`, `D${i}`],
            correct_option: i % 4,
            explanation: "Notatene om datamodellering sier dette.",
            source_pages: [1],
          }
        : {
            type: "short_answer" as const,
            question,
            model_answer: "Notatene om datamodellering.",
            source_pages: [1],
          };
    }),
  };

  const grounded: Partial<Parameters<typeof runJob>[1]> = {
    generate: (input, ctx) => generateSummaries(input, { ...ctx, client: fakeAiWith(G_SUMMARIES) }),
    generateKeyConcepts: (input, ctx) =>
      generateKeyConcepts(input, { ...ctx, client: fakeAiWith(G_CONCEPTS) }),
    generateFlashcards: (input, ctx) =>
      generateFlashcards(input, { ...ctx, client: fakeAiWith(G_CARDS) }),
    generateQuiz: (input, ctx) => generateQuiz(input, { ...ctx, client: fakeAiWith(G_QUIZ) }),
  };

  async function insertJob(outputLanguage: "nb" | "en"): Promise<string> {
    const { data, error } = await testAdminClient()
      .from("generation_jobs")
      .insert({
        user_id: userA.id,
        document_id: documentG,
        status: "queued",
        detail_level: "standard",
        output_language: outputLanguage,
        planned_steps: ["summaries", "key_concepts", "flashcards", "quiz", "grounding"],
      })
      .select("id")
      .single();
    if (error || !data) throw new Error("job insert failed");
    return data.id;
  }

  /** The verification fields of each table's rows for a job, in stored order. */
  async function verification(jobId: string) {
    const admin = testAdminClient();
    const read = async (table: "summary_points" | "key_concepts" | "flashcards" | "questions") =>
      (
        await admin
          .from(table)
          .select("id, verification_status, unverified_reason, edited_by_user")
          .eq("generation_job_id", jobId)
          .order("created_at")
          .order("id")
      ).data ?? [];
    return {
      points: (
        await admin
          .from("summary_points")
          .select("id, verification_status, unverified_reason, edited_by_user, source_pages")
          .eq("generation_job_id", jobId)
          .order("section_index")
          .order("point_index")
      ).data ?? [],
      concepts: await read("key_concepts"),
      cards: (
        await admin
          .from("flashcards")
          .select("id, verification_status, unverified_reason, edited_by_user")
          .eq("generation_job_id", jobId)
          .order("position")
      ).data ?? [],
      questions: await read("questions"),
    };
  }

  const statuses = (rows: { verification_status: string }[]) =>
    rows.map((row) => row.verification_status);

  beforeAll(async () => {
    documentG = await uploadAndRegister(userA, PAGES);
    const { data } = await testAdminClient()
      .from("documents")
      .select("detected_language")
      .eq("id", documentG)
      .single();
    // The Norwegian test PDF is detected as nb.
    expect(data?.detected_language).toBe("nb");
  });

  it("a same-language job grounds all four kinds as its last step; reasons name the pages", async () => {
    const jobId = await insertJob("nb");
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await runMocked(jobId, grounded);
    expect((await jobRow(jobId))?.status).toBe("completed");
    expect((await jobRow(jobId))?.steps_done).toEqual([
      "summaries",
      "key_concepts",
      "flashcards",
      "quiz",
      "grounding",
    ]);

    const v = await verification(jobId);
    expect(statuses(v.points)).toEqual([
      ...Array.from({ length: 6 }, (_, i) => (i % 2 === 0 ? "verified" : "unverified")),
      ...Array.from({ length: 6 }, (_, i) => (i % 2 === 0 ? "verified" : "unverified")),
    ]);
    expect(v.points[1].unverified_reason).toBe(REASON_1);
    expect(v.points[7].unverified_reason).toBe(REASON_23);
    expect(v.points[0].unverified_reason).toBeNull();

    const concepts = await listKeyConcepts(userA.client, documentG);
    expect(concepts.map((c) => [c.term, c.verificationStatus, c.unverifiedReason])).toEqual([
      ["Datamodellering", "verified", null],
      ["Kvantefysikk", "unverified", REASON_2],
      ["Notatene", "verified", null],
    ]);
    expect(concepts.every((c) => c.jobEnded && !c.editedByUser)).toBe(true);

    expect(statuses(v.cards)).toEqual(
      Array.from({ length: 6 }, (_, i) => (i % 2 === 0 ? "verified" : "unverified")),
    );
    expect(v.cards[1].unverified_reason).toBe(REASON_2);

    // Questions: only the question text counts, never the answer columns.
    const questions = await userA.client
      .from("questions")
      .select("position, verification_status, unverified_reason")
      .eq("generation_job_id", jobId)
      .order("position");
    expect(questions.error).toBeNull();
    expect(questions.data?.map((q) => q.verification_status)).toEqual(
      Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? "verified" : "unverified")),
    );
    expect(questions.data?.[1].unverified_reason).toBe(REASON_1);

    // The views and the combined sentence's count (6 + 1 + 3 + 5).
    const sections = await listSummarySections(userA.client, documentG);
    expect(sections[0].points[1]).toMatchObject({
      verificationStatus: "unverified",
      unverifiedReason: REASON_1,
      editedByUser: false,
      jobEnded: true,
    });
    const cards = await listFlashcards(userA.client, documentG);
    expect(cards[0]).toMatchObject({ verificationStatus: "verified", unverifiedReason: null });
    expect(await getGroundingSummary(userA.client, { documentId: documentG, jobId })).toEqual({
      unverified: 15,
    });

    // The flagged share was logged with ids and counts only.
    const entry = info.mock.calls
      .map((args) => JSON.parse(String(args[0])) as Record<string, unknown>)
      .find((e) => e.event === "grounding_flagged_share" && e.jobId === jobId);
    expect(entry).toEqual({
      event: "grounding_flagged_share",
      userId: userA.id,
      documentId: documentG,
      jobId,
      total: 31,
      flagged: 15,
      share: 0.484,
    });
  });

  it("B cannot read A's verification fields or grounding summary", async () => {
    const latest = await getLatestJob(userA.client, documentG);
    const jobId = latest!.id;
    for (const table of ["summary_points", "key_concepts", "flashcards"] as const) {
      const { data, error } = await userB.client
        .from(table)
        .select("id, verification_status, unverified_reason, edited_by_user")
        .eq("generation_job_id", jobId);
      expect(error).toBeNull();
      expect(data).toEqual([]);
    }
    const questions = await userB.client
      .from("questions")
      .select("id, verification_status, unverified_reason, edited_by_user")
      .eq("generation_job_id", jobId);
    expect(questions.error).toBeNull();
    expect(questions.data).toEqual([]);
    expect(await listSummarySections(userB.client, documentG)).toEqual([]);
    expect(await listKeyConcepts(userB.client, documentG)).toEqual([]);
    expect(await listFlashcards(userB.client, documentG)).toEqual([]);
    expect(await getGroundingSummary(userB.client, { documentId: documentG, jobId })).toBeNull();
    // And students still cannot write the verification columns, even on their own rows.
    const write = await userA.client
      .from("flashcards")
      .update({ verification_status: "verified", unverified_reason: null })
      .eq("generation_job_id", jobId)
      .select("id");
    expect(write.error).not.toBeNull();
  });

  it("a job whose Output Language differs from the Document's language: grounding skipped, items stay pending", async () => {
    const jobId = await insertJob("en");
    await runMocked(jobId, grounded);
    expect(await jobRow(jobId)).toMatchObject({
      status: "completed",
      steps_done: ["summaries", "key_concepts", "flashcards", "quiz", "grounding"],
    });
    const v = await verification(jobId);
    for (const rows of [v.points, v.concepts, v.cards, v.questions]) {
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.verification_status === "pending" && r.unverified_reason === null)).toBe(true);
    }
    expect(await getGroundingSummary(userA.client, { documentId: documentG, jobId })).toBeNull();
    const cards = await listFlashcards(userA.client, documentG);
    // "Ikke sjekket" without the edited line once the job has ended.
    expect(cards[0]).toMatchObject({
      verificationStatus: "pending",
      editedByUser: false,
      jobEnded: true,
      lang: "en",
    });
  });

  it("an edited row is never overwritten: time budget before grounding, edit, Prøv igjen resumes at grounding", async () => {
    const jobId = await insertJob("nb");
    const startedAt = Date.now();
    let quizDone = false;
    await runMocked(jobId, {
      ...grounded,
      startedAt,
      generateQuiz: async (input, ctx) => {
        const out = await grounded.generateQuiz!(input, ctx);
        quizDone = true;
        return out;
      },
      // < 5 s left once the quiz is saved.
      now: () => (quizDone ? startedAt + FUNCTION_BUDGET_MS - 1_000 : Date.now()),
    });
    const stopped = await testAdminClient()
      .from("generation_jobs")
      .select("status, steps_done, failure_reason, failure_code, retry_count")
      .eq("id", jobId)
      .single();
    expect(stopped.data).toEqual({
      status: "failed",
      steps_done: ["summaries", "key_concepts", "flashcards", "quiz"],
      failure_reason: REASON_TIME_BUDGET,
      failure_code: "time_budget",
      retry_count: 0,
    });
    const before = await verification(jobId);
    expect(statuses(before.cards).every((s) => s === "pending")).toBe(true);
    // A failed job's pending items show "Ikke sjekket" (job ended).
    expect((await listFlashcards(userA.client, documentG))[0]).toMatchObject({
      verificationStatus: "pending",
      jobEnded: true,
    });

    // A student edit (Epic 4) as the database will have it: a supported
    // card and an unsupported point.
    const editedCard = before.cards[0].id;
    const editedPoint = before.points[1].id;
    const admin = testAdminClient();
    expect((await admin.from("flashcards").update({ edited_by_user: true }).eq("id", editedCard)).error).toBeNull();
    expect((await admin.from("summary_points").update({ edited_by_user: true }).eq("id", editedPoint)).error).toBeNull();

    const retried = await retryGenerationWith(userA.client, { jobId }, { schedule: () => {} });
    expect(retried.ok).toBe(true);
    const summaries = vi.fn(grounded.generate!);
    await runMocked(jobId, { ...grounded, generate: summaries });
    expect(summaries).not.toHaveBeenCalled();
    expect(await jobRow(jobId)).toMatchObject({
      status: "completed",
      steps_done: ["summaries", "key_concepts", "flashcards", "quiz", "grounding"],
    });
    const after = await verification(jobId);
    const card = after.cards.find((c) => c.id === editedCard);
    const point = after.points.find((p) => p.id === editedPoint);
    expect(card).toMatchObject({ verification_status: "pending", unverified_reason: null, edited_by_user: true });
    expect(point).toMatchObject({ verification_status: "pending", unverified_reason: null, edited_by_user: true });
    // Everything else was graded.
    expect(after.cards.filter((c) => c.id !== editedCard).every((c) => c.verification_status !== "pending")).toBe(true);
    expect(after.points.filter((p) => p.id !== editedPoint).every((p) => p.verification_status !== "pending")).toBe(true);
    const listed = (await listFlashcards(userA.client, documentG)).find((c) => c.id === editedCard);
    expect(listed).toMatchObject({ verificationStatus: "pending", editedByUser: true, jobEnded: true });
    // The time-budget stop did not use a retry.
    const count = await admin.from("generation_jobs").select("retry_count").eq("id", jobId).single();
    expect(count.data?.retry_count).toBe(0);
  });
});

describe("generation: user B against user A's data", () => {
  it("B cannot start a job on A's Document; nothing is written", async () => {
    const { result, scheduled } = await start(userB, documentA);
    expect(result).toEqual({ ok: false, error: MESSAGE_DOCUMENT_NOT_FOUND });
    expect(scheduled).toBeNull();
    const { data } = await testAdminClient()
      .from("generation_jobs")
      .select("id")
      .eq("user_id", userB.id);
    expect(data).toEqual([]);
  });

  it("B cannot read A's jobs, summary points, key concepts, flashcards, questions or ai_calls", async () => {
    for (const table of [
      "generation_jobs",
      "summary_points",
      "key_concepts",
      "flashcards",
      "questions",
      "ai_calls",
    ] as const) {
      const { data, error } = await userB.client.from(table).select("id");
      expect(error).toBeNull();
      expect(data).toEqual([]);
    }
    // Story 2.4: not even through the safe columns, filtered to A's Document.
    const { data, error } = await userB.client
      .from("questions")
      .select(SAFE_QUESTION_COLUMNS)
      .eq("document_id", otherDocumentA);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("Story 2.4: the answer columns and select * of questions are refused, even on A's own rows", async () => {
    // A has questions on otherDocumentA (the safe columns are readable).
    const safe = await userA.client
      .from("questions")
      .select("id, type, question, options")
      .eq("document_id", otherDocumentA);
    expect(safe.error).toBeNull();
    expect((safe.data ?? []).length).toBe(10);
    for (const user of [userA, userB]) {
      for (const columns of [
        "correct_option",
        "explanation",
        "model_answer",
        "id, correct_option",
        "*",
      ]) {
        const { data, error } = await user.client
          .from("questions")
          .select(columns)
          .eq("document_id", otherDocumentA);
        expect(error?.code).toBe("42501");
        expect(data).toBeNull();
      }
      // Not through a filter on an answer column either.
      const filtered = await user.client
        .from("questions")
        .select("id")
        .eq("document_id", otherDocumentA)
        .eq("correct_option", 0);
      expect(filtered.error?.code).toBe("42501");
    }
  });

  it("B cannot change A's job or insert a job for A's Document", async () => {
    const update = await userB.client
      .from("generation_jobs")
      .update({ status: "failed", failure_reason: "x" })
      .eq("id", jobA)
      .select();
    expect(update.error).toBeNull();
    expect(update.data).toEqual([]);
    for (const userId of [userA.id, userB.id]) {
      const insert = await userB.client.from("generation_jobs").insert({
        user_id: userId,
        document_id: documentA,
        detail_level: "kort",
        output_language: "nb",
      });
      // Story 5.1: insert on generation_jobs is revoked from authenticated.
      expect(insert.error?.code).toBe("42501");
    }
    // Nor through start_generation_job: A's Document is not found for B.
    const rpc = await userB.client.rpc("start_generation_job", {
      p_document_id: documentA,
      p_kind: null as unknown as string,
      p_detail_level: "kort",
      p_output_language: "nb",
      p_confirm: true,
    });
    expect(rpc.error?.code).toBe("P0002");
    expect((await jobRow(jobA))?.status).toBe("completed");
  });

  it("students cannot write summary points or ai_calls directly", async () => {
    for (const user of [userA, userB]) {
      const point = await user.client.from("summary_points").insert({
        user_id: user.id,
        document_id: documentA,
        generation_job_id: jobA,
        section_index: 9,
        section_title: "x",
        section_first_page: 1,
        section_last_page: 1,
        point_index: 0,
        text: "x",
        source_pages: [1],
      });
      expect(point.error?.code).toBe("42501");
      const call = await user.client.from("ai_calls").insert({
        user_id: user.id,
        kind: "generation",
        model: "x",
        outcome: "success",
      });
      expect(call.error?.code).toBe("42501");
    }
  });

  it("students cannot write or change key concepts or flashcards directly, nor delete another student's", async () => {
    for (const user of [userA, userB]) {
      const concept = await user.client.from("key_concepts").insert({
        user_id: user.id,
        document_id: documentA,
        generation_job_id: jobA,
        position: 99,
        term: "x",
        definition: "x",
        source_pages: [1],
      });
      expect(concept.error?.code).toBe("42501");
      const card = await user.client.from("flashcards").insert({
        user_id: user.id,
        document_id: documentA,
        generation_job_id: jobA,
        position: 99,
        front: "x",
        back: "x",
        source_pages: [1],
      });
      expect(card.error?.code).toBe("42501");
    }
    // No update grant for authenticated. Story 4.2 added a delete grant
    // (FR29); RLS limits it to the caller's own rows, so B deletes nothing.
    const update = await userB.client
      .from("flashcards")
      .update({ front: "hacked" })
      .eq("document_id", otherDocumentA);
    expect(update.error?.code).toBe("42501");
    const remove = await userB.client
      .from("key_concepts")
      .delete()
      .eq("document_id", otherDocumentA)
      .select("id");
    expect(remove.error).toBeNull();
    expect(remove.data).toEqual([]);
    expect((await listFlashcards(userA.client, otherDocumentA)).length).toBeGreaterThan(0);
    expect((await listKeyConcepts(userA.client, otherDocumentA)).length).toBeGreaterThan(0);
  });

  // Story 4.2 (FR29) granted delete on the four material tables: owners may
  // now delete their own rows (tests/isolation/material-edit.test.ts), so
  // those four deletes are no longer refused here.
  it("Story 2.4: students cannot insert or update any material table, nor update or delete ai_calls, even their own rows", async () => {
    const admin = testAdminClient();
    const own = await admin
      .from("questions")
      .select("generation_job_id")
      .eq("document_id", otherDocumentA)
      .limit(1)
      .single();
    expect(own.error).toBeNull();
    const jobId = own.data!.generation_job_id;

    for (const user of [userA, userB]) {
      const question = await user.client.from("questions").insert({
        user_id: user.id,
        document_id: otherDocumentA,
        generation_job_id: jobId,
        position: 99,
        type: "short_answer",
        question: "x?",
        model_answer: "x",
        source_pages: [1],
      });
      expect(question.error?.code).toBe("42501");
    }

    type MaterialTable = "summary_points" | "key_concepts" | "flashcards" | "questions";
    const count = async (table: MaterialTable) =>
      (
        await admin
          .from(table)
          .select("id", { count: "exact", head: true })
          .eq("document_id", otherDocumentA)
      ).count;
    const counts = async () => ({
      summary_points: await count("summary_points"),
      key_concepts: await count("key_concepts"),
      flashcards: await count("flashcards"),
      questions: await count("questions"),
    });
    const before = await counts();
    expect(before.questions).toBe(10);

    // Updates by the owner on its own rows (edits go through the Story 4.1
    // RPCs only), and ai_calls writes.
    const writes = [
      () => userA.client.from("summary_points").update({ text: "x" }).eq("document_id", otherDocumentA),
      () => userA.client.from("key_concepts").update({ term: "x" }).eq("document_id", otherDocumentA),
      () => userA.client.from("flashcards").update({ front: "x" }).eq("document_id", otherDocumentA),
      () => userA.client.from("questions").update({ question: "x?" }).eq("document_id", otherDocumentA),
      () => userA.client.from("questions").update({ correct_option: 0 }).eq("document_id", otherDocumentA),
      () => userA.client.from("questions").update({ edited_by_user: true }).eq("document_id", otherDocumentA),
      () => userA.client.from("ai_calls").update({ model: "x" }).eq("user_id", userA.id),
      () => userA.client.from("ai_calls").delete().eq("user_id", userA.id),
    ];
    for (const write of writes) {
      const { error } = await write();
      expect(error?.code).toBe("42501");
    }
    expect(await counts()).toEqual(before);
    const calls = await admin.from("ai_calls").select("model").eq("user_id", userA.id);
    expect((calls.data ?? []).length).toBeGreaterThan(0);
    expect(calls.data?.some((c) => c.model === "x")).toBe(false);
  });

  it("anon cannot read any of the tables", async () => {
    const anon = userClient();
    for (const table of [
      "generation_jobs",
      "summary_points",
      "key_concepts",
      "flashcards",
      "questions",
      "ai_calls",
    ] as const) {
      const { data, error } = await anon.from(table).select("id");
      expect(error?.code).toBe("42501");
      expect(data).toBeNull();
    }
  });
});

describe("generation cascade", () => {
  it("deleting the Document removes its jobs, summary points, key concepts, flashcards and questions; ai_calls stay without job_id", async () => {
    const admin = testAdminClient();
    const { error } = await userA.client.from("documents").delete().eq("id", documentA);
    expect(error).toBeNull();
    const jobs = await admin.from("generation_jobs").select("id").eq("document_id", documentA);
    expect(jobs.data).toEqual([]);
    for (const table of ["summary_points", "key_concepts", "flashcards", "questions"] as const) {
      const rows = await admin.from(table).select("id").eq("document_id", documentA);
      expect(rows.data).toEqual([]);
    }
    const calls = await admin
      .from("ai_calls")
      .select("job_id")
      .eq("user_id", userA.id)
      .is("job_id", null);
    expect((calls.data ?? []).length).toBeGreaterThan(0);
  });
});
