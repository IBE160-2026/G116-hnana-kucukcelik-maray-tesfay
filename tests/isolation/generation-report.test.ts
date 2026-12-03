import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { acknowledgeNoticeWith } from "@/features/account/notice";
import { createCourseWith } from "@/features/courses/mutations";
import { BUCKET, buildStoragePath } from "@/features/documents/document-input";
import { registerDocumentWith } from "@/features/documents/register";
import { REASON_TIME_BUDGET } from "@/features/generation/messages";
import { retryGenerationWith } from "@/features/generation/retry";
import { FUNCTION_BUDGET_MS, runJob } from "@/features/generation/runner";
import { DEFAULT_MODEL, type AiClient } from "@/lib/ai/client";
import { generateFlashcards } from "@/lib/ai/flashcards";
import { generateKeyConcepts } from "@/lib/ai/key-concepts";
import { estimateCostUsd } from "@/lib/ai/prices";
import { generateQuiz } from "@/lib/ai/quiz";
import type { FlashcardsOutput, KeyConceptsOutput, QuizOutput, SummariesOutput } from "@/lib/ai/schemas";
import { generateSummaries } from "@/lib/ai/summaries";
import { makeNumberedPdf } from "../helpers/pdf";
import {
  deleteTestUsers,
  signUpRandomUser,
  testAdminClient,
  userClient,
  type TestUser,
} from "../helpers/supabase";

// Story 7.3 (spec 7.3, Decisions 1 and 5, §5.4): the grounded counts on
// generation_jobs and the generation_job_report view, on dev with a real
// user and Claude mocked at the lib/ai boundary (a fake SDK client; no
// real call, as in generation.test.ts).
// (a) a same-language job stores checked / flagged equal to its verified +
//     unverified / unverified rows; (b) a gated job leaves both NULL;
// (c) a job resumed after an earlier attempt graded some rows counts those
//     rows too (K5), with no new Claude call and the same rows; (d) the CHECK
//     rules refuse invalid pairs; (d2) 0 of 0 gives a NULL share in the view;
//     (e) anon and authenticated cannot select the view, service_role can, and
//     the row carries the job's tokens, cost, durations and share; (f) only
//     the job's 'generation' calls are summed, and calls without a job never
//     appear.

const PAGES = 3;
const created: string[] = [];
const uploadedPaths: string[] = [];
let userA: TestUser;
let courseId: string;
let documentId: string;
let groundedJob: string;
let gatedJob: string;

// Same material as the Story 2.5 grounding test: the pages read "Side N av
// notatene om datamodellering", so half of each kind is supported.
// 12 points (6 flagged), 3 concepts (1), 6 cards (3), 10 questions (5):
// 31 checked, 15 flagged.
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

const INPUT_TOKENS = 900;
const OUTPUT_TOKENS = 400;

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
            usage: { input_tokens: INPUT_TOKENS, output_tokens: OUTPUT_TOKENS },
            parsed_output: output,
          };
        },
      }),
    },
  } as unknown as AiClient;
}

const grounded: Partial<Parameters<typeof runJob>[1]> = {
  generate: (input, ctx) => generateSummaries(input, { ...ctx, client: fakeAiWith(G_SUMMARIES) }),
  generateKeyConcepts: (input, ctx) => generateKeyConcepts(input, { ...ctx, client: fakeAiWith(G_CONCEPTS) }),
  generateFlashcards: (input, ctx) => generateFlashcards(input, { ...ctx, client: fakeAiWith(G_CARDS) }),
  generateQuiz: (input, ctx) => generateQuiz(input, { ...ctx, client: fakeAiWith(G_QUIZ) }),
};

/** runJob with all four calls mocked, so no test can reach the real Claude API. */
function runMocked(jobId: string, overrides: Partial<Parameters<typeof runJob>[1]> = {}): Promise<void> {
  return runJob(jobId, { startedAt: Date.now(), db: testAdminClient(), ...grounded, ...overrides });
}

async function insertJob(outputLanguage: "nb" | "en"): Promise<string> {
  const { data, error } = await testAdminClient()
    .from("generation_jobs")
    .insert({
      user_id: userA.id,
      document_id: documentId,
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

async function groundedColumns(jobId: string) {
  const { data, error } = await testAdminClient()
    .from("generation_jobs")
    .select("status, steps_done, grounded_checked_count, grounded_flagged_count")
    .eq("id", jobId)
    .single();
  expect(error).toBeNull();
  return data!;
}

const TABLES = ["summary_points", "key_concepts", "flashcards", "questions"] as const;

/** The job's verified + unverified and unverified rows over the four tables, read directly. */
async function rowCounts(jobId: string) {
  const admin = testAdminClient();
  let checked = 0;
  let flagged = 0;
  for (const table of TABLES) {
    const { data, error } = await admin.from(table).select("verification_status").eq("generation_job_id", jobId);
    expect(error).toBeNull();
    for (const row of data ?? []) {
      if (row.verification_status !== "pending") checked += 1;
      if (row.verification_status === "unverified") flagged += 1;
    }
  }
  return { checked, flagged };
}

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  userA = await signUpRandomUser("report");
  created.push(userA.id);
  const ack = await acknowledgeNoticeWith(userA.client);
  if (!ack.ok) throw new Error(`acknowledge failed: ${ack.error}`);
  const course = await createCourseWith(userA.client, { name: "IBE160" });
  if (!course.ok) throw new Error(course.error);
  courseId = course.data.id;
  documentId = randomUUID();
  const path = buildStoragePath(userA.id, documentId, "uke7.pdf");
  const upload = await userA.client.storage
    .from(BUCKET)
    .upload(path, makeNumberedPdf(PAGES), { contentType: "application/pdf" });
  if (upload.error) throw new Error(`upload failed: ${upload.error.message}`);
  uploadedPaths.push(path);
  const registered = await registerDocumentWith(userA.client, { courseId, storagePath: path, fileName: "uke7.pdf" });
  if (!registered.ok || registered.data.status !== "ready") throw new Error("register failed");
  // The Norwegian test PDF is detected as nb.
  const doc = await testAdminClient().from("documents").select("detected_language").eq("id", documentId).single();
  expect(doc.data?.detected_language).toBe("nb");
});

afterAll(async () => {
  vi.restoreAllMocks();
  if (uploadedPaths.length > 0) await testAdminClient().storage.from(BUCKET).remove(uploadedPaths);
  await deleteTestUsers(created);
});

describe("Story 7.3: grounded counts on the job row", () => {
  it("(a) a same-language job stores checked / flagged equal to its graded rows (31 / 15)", async () => {
    groundedJob = await insertJob("nb");
    await runMocked(groundedJob);
    const row = await groundedColumns(groundedJob);
    expect(row.status).toBe("completed");
    expect(row.steps_done).toContain("grounding");
    expect(await rowCounts(groundedJob)).toEqual({ checked: 31, flagged: 15 });
    expect(row.grounded_checked_count).toBe(31);
    expect(row.grounded_flagged_count).toBe(15);
  });

  it("(b) a job whose Output Language differs from the Document's: grounding gated, both counts NULL", async () => {
    gatedJob = await insertJob("en");
    await runMocked(gatedJob);
    expect(await groundedColumns(gatedJob)).toMatchObject({
      status: "completed",
      grounded_checked_count: null,
      grounded_flagged_count: null,
    });
    expect(await rowCounts(gatedJob)).toEqual({ checked: 0, flagged: 0 });
  });

  it("(c) a resumed job counts the rows an earlier attempt graded too (K5)", async () => {
    const jobId = await insertJob("nb");
    const startedAt = Date.now();
    let quizDone = false;
    // Stop with < 5 s left once the quiz is saved, before grounding.
    await runMocked(jobId, {
      startedAt,
      generateQuiz: async (input, ctx) => {
        const out = await grounded.generateQuiz!(input, ctx);
        quizDone = true;
        return out;
      },
      now: () => (quizDone ? startedAt + FUNCTION_BUDGET_MS - 1_000 : Date.now()),
    });
    expect(await groundedColumns(jobId)).toMatchObject({
      status: "failed",
      grounded_checked_count: null,
      grounded_flagged_count: null,
    });
    const failed = await testAdminClient().from("generation_jobs").select("failure_reason").eq("id", jobId).single();
    expect(failed.data?.failure_reason).toBe(REASON_TIME_BUDGET);

    // An earlier grounding attempt that wrote the summary points before it
    // failed. Its verdicts are ones the grounder would not give now (all 12
    // verified; it would flag 6), so a retry that re-grades everything, or
    // regenerates the material, is told apart from one that keeps them
    // (Story 7.3 review, B1/V1).
    const admin = testAdminClient();
    const points = await admin
      .from("summary_points")
      .select("id")
      .eq("generation_job_id", jobId)
      .order("section_index")
      .order("point_index");
    expect(points.data).toHaveLength(12);
    const pointIds = (points.data ?? []).map((p) => p.id);
    const seeded = await admin
      .from("summary_points")
      .update({ verification_status: "verified", unverified_reason: null })
      .in("id", pointIds)
      .select("id");
    expect(seeded.error).toBeNull();
    expect(seeded.data).toHaveLength(12);
    const callsBefore = await admin
      .from("ai_calls")
      .select("id", { count: "exact", head: true })
      .eq("job_id", jobId)
      .eq("kind", "generation");
    expect(callsBefore.count).toBe(4);

    const retried = await retryGenerationWith(userA.client, { jobId }, { schedule: () => {} });
    expect(retried.ok).toBe(true);
    await runMocked(jobId);
    // The retry resumed: no new Claude call, the same summary points.
    const callsAfter = await admin
      .from("ai_calls")
      .select("id", { count: "exact", head: true })
      .eq("job_id", jobId)
      .eq("kind", "generation");
    expect(callsAfter.count).toBe(4);
    const pointsAfter = await admin
      .from("summary_points")
      .select("id, verification_status")
      .eq("generation_job_id", jobId)
      .order("section_index")
      .order("point_index");
    expect(pointsAfter.data?.map((p) => p.id)).toEqual(pointIds);
    expect(pointsAfter.data?.every((p) => p.verification_status === "verified")).toBe(true);
    // It graded only the 19 rows still pending (9 flagged), and the stored
    // counts cover all 31 from the rows: 31 / 9. A sum in memory would give
    // 19 / 9; re-grading everything would give 31 / 15.
    expect(await rowCounts(jobId)).toEqual({ checked: 31, flagged: 9 });
    expect(await groundedColumns(jobId)).toMatchObject({
      status: "completed",
      grounded_checked_count: 31,
      grounded_flagged_count: 9,
    });
  });

  it("(d) the CHECK rules refuse unpaired, negative and flagged > checked values (23514)", async () => {
    const admin = testAdminClient();
    for (const values of [
      { grounded_checked_count: 5, grounded_flagged_count: null },
      { grounded_checked_count: null, grounded_flagged_count: 2 },
      { grounded_checked_count: 3, grounded_flagged_count: 4 },
      { grounded_checked_count: -1, grounded_flagged_count: 0 },
    ]) {
      const { error } = await admin.from("generation_jobs").update(values).eq("id", groundedJob);
      expect(error?.code, JSON.stringify(values)).toBe("23514");
    }
    expect(await groundedColumns(groundedJob)).toMatchObject({
      grounded_checked_count: 31,
      grounded_flagged_count: 15,
    });
  });

  it("(d2) 0 of 0 checked gives a NULL share in the view, not 0 and not a division error (U1)", async () => {
    const admin = testAdminClient();
    const zero = await admin
      .from("generation_jobs")
      .update({ grounded_checked_count: 0, grounded_flagged_count: 0 })
      .eq("id", groundedJob);
    expect(zero.error).toBeNull();
    try {
      const { data, error } = await admin
        .from("generation_job_report")
        .select("grounded_checked_count, grounded_flagged_count, flagged_share")
        .eq("job_id", groundedJob)
        .single();
      expect(error).toBeNull();
      expect(data).toEqual({ grounded_checked_count: 0, grounded_flagged_count: 0, flagged_share: null });
    } finally {
      const restore = await admin
        .from("generation_jobs")
        .update({ grounded_checked_count: 31, grounded_flagged_count: 15 })
        .eq("id", groundedJob);
      expect(restore.error).toBeNull();
    }
  });
});

describe("Story 7.3: generation_job_report", () => {
  it("(e) anon and authenticated cannot select the view (42501), even their own jobs", async () => {
    for (const client of [userClient(), userA.client]) {
      const { data, error } = await client.from("generation_job_report").select("job_id");
      expect(error?.code).toBe("42501");
      expect(data).toBeNull();
    }
  });

  it("(e) service_role reads one row per job with its tokens, cost, duration and share", async () => {
    const { data, error } = await testAdminClient()
      .from("generation_job_report")
      .select("*")
      .eq("job_id", groundedJob)
      .single();
    expect(error).toBeNull();
    const calls = 4; // summaries, key_concepts, flashcards, quiz; grounding makes none
    expect(data).toMatchObject({
      job_id: groundedJob,
      user_id: userA.id,
      document_id: documentId,
      status: "completed",
      failure_code: null,
      failure_reason: null,
      call_count: calls,
      input_tokens: calls * INPUT_TOKENS,
      output_tokens: calls * OUTPUT_TOKENS,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      grounded_checked_count: 31,
      grounded_flagged_count: 15,
      flagged_share: 0.4839,
    });
    expect(Number(data!.cost_estimate_usd)).toBeCloseTo(
      calls * estimateCostUsd(DEFAULT_MODEL, INPUT_TOKENS, OUTPUT_TOKENS),
      6,
    );
    // The durations, from the job row and its calls (Story 7.3 review, V7).
    const job = await testAdminClient()
      .from("generation_jobs")
      .select("created_at, finished_at")
      .eq("id", groundedJob)
      .single();
    expect(job.data?.finished_at).not.toBeNull();
    const wall = Date.parse(job.data!.finished_at!) - Date.parse(job.data!.created_at);
    // Postgres keeps microseconds, JavaScript milliseconds: within 1 ms.
    expect(Math.abs(Number(data!.wall_duration_ms) - wall)).toBeLessThanOrEqual(1);
    const callRows = await testAdminClient()
      .from("ai_calls")
      .select("duration_ms")
      .eq("job_id", groundedJob)
      .eq("kind", "generation");
    expect(callRows.data).toHaveLength(calls);
    const sum = (callRows.data ?? []).reduce((total, row) => total + (row.duration_ms ?? 0), 0);
    expect(Number(data!.sum_call_duration_ms)).toBe(sum);

    // The gated job: no share (NULL), not 0.
    const gated = await testAdminClient()
      .from("generation_job_report")
      .select("grounded_checked_count, grounded_flagged_count, flagged_share")
      .eq("job_id", gatedJob)
      .single();
    expect(gated.data).toEqual({ grounded_checked_count: null, grounded_flagged_count: null, flagged_share: null });
  });

  it("(f) only the job's 'generation' calls are summed; calls without a job never appear", async () => {
    const admin = testAdminClient();
    // A feedback call stamped with the job (not possible in the app, but the
    // view must still ignore it) and a generation call without a job.
    const extra = await admin
      .from("ai_calls")
      .insert([
        { user_id: userA.id, kind: "feedback", job_id: groundedJob, model: DEFAULT_MODEL, input_tokens: 10_000, outcome: "success" },
        { user_id: userA.id, kind: "generation", job_id: null, model: DEFAULT_MODEL, input_tokens: 20_000, outcome: "success" },
      ])
      .select("id");
    expect(extra.error).toBeNull();
    const row = await admin
      .from("generation_job_report")
      .select("call_count, input_tokens")
      .eq("job_id", groundedJob)
      .single();
    expect(row.data).toEqual({ call_count: 4, input_tokens: 4 * INPUT_TOKENS });
    // One report row per job of the user, nothing for the job-less call.
    const jobs = await admin.from("generation_jobs").select("id").eq("user_id", userA.id);
    const report = await admin.from("generation_job_report").select("job_id").eq("user_id", userA.id);
    expect(report.data?.map((r) => r.job_id).sort()).toEqual(jobs.data?.map((j) => j.id).sort());
    expect(report.data?.some((r) => r.job_id === null)).toBe(false);
  });
});
