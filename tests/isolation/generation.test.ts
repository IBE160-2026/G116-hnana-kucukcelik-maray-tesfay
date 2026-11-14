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
} from "@/features/generation/messages";
import { retryGenerationWith } from "@/features/generation/retry";
import { getDocument } from "@/features/documents/queries";
import { getLatestJob, listSummarySections } from "@/features/generation/queries";
import { runJob } from "@/features/generation/runner";
import { startGenerationWith } from "@/features/generation/start";
import type { AiClient } from "@/lib/ai/client";
import { generateSummaries } from "@/lib/ai/summaries";
import type { SummariesOutput } from "@/lib/ai/schemas";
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
// Realtime delivers a job's UPDATE to its owner only.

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

/** A fake SDK client that answers with OUTPUT. */
const fakeAi = {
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
          parsed_output: OUTPUT,
        };
      },
    }),
  },
} as unknown as AiClient;

const mockedGenerate: typeof generateSummaries = (input, ctx) =>
  generateSummaries(input, { ...ctx, client: fakeAi });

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
  it("A starts a job: settings saved, job queued, then completed with summary points", async () => {
    const { result, scheduled } = await start(userA, documentA);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    jobA = result.data.jobId;
    expect(scheduled).toBe(jobA);
    expect((await jobRow(jobA))?.status).toBe("queued");

    const { data: doc } = await userA.client
      .from("documents")
      .select("detail_level, output_language")
      .eq("id", documentA)
      .single();
    expect(doc).toEqual({ detail_level: "standard", output_language: "nb" });

    await runJob(jobA, {
      startedAt: Date.now(),
      db: testAdminClient(),
      generate: mockedGenerate,
    });
    expect(await jobRow(jobA)).toEqual({
      status: "completed",
      steps_done: ["summaries"],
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
      verification_status: "pending",
      edited_by_user: false,
      generation_job_id: jobA,
    });
    expect(points?.every((p) => p.user_id === userA.id)).toBe(true);

    const { data: calls } = await userA.client
      .from("ai_calls")
      .select("user_id, kind, job_id, input_tokens, output_tokens, outcome")
      .eq("job_id", jobA);
    expect(calls).toEqual([
      {
        user_id: userA.id,
        kind: "generation",
        job_id: jobA,
        input_tokens: 900,
        output_tokens: 400,
        outcome: "success",
      },
    ]);
  });

  it("a second active job for the same Document is refused by the index", async () => {
    const first = await start(userA, otherDocumentA);
    expect(first.result.ok).toBe(true);
    const second = await start(userA, otherDocumentA);
    expect(second.result).toEqual({ ok: false, error: MESSAGE_ALREADY_RUNNING });
    expect(second.scheduled).toBeNull();
    // Directly too.
    const direct = await userA.client.from("generation_jobs").insert({
      user_id: userA.id,
      document_id: otherDocumentA,
      detail_level: "kort",
      output_language: "nb",
    });
    expect(direct.error?.code).toBe("23505");
    // Leave no active job behind.
    if (first.result.ok) {
      await runJob(first.result.data.jobId, {
        startedAt: Date.now(),
        db: testAdminClient(),
        generate: mockedGenerate,
      });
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
    if (next.result.ok) {
      await runJob(next.result.data.jobId, {
        startedAt: Date.now(),
        db: testAdminClient(),
        generate: mockedGenerate,
      });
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
    // Nor set them on insert.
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

  it("an unknown kind is refused", async () => {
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

describe("generation: retry (Story 2.2)", () => {
  // Each test sets up its own job with the test admin client. A job inserted
  // now is the Document's newest; `created_at` is set only for the older-job
  // case. Every test leaves no queued/running job behind.

  type JobSetup = {
    status: "queued" | "running" | "completed" | "failed";
    heartbeat_at?: string;
    created_at?: string;
    steps_done?: string[];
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
    await runJob(jobId, { startedAt: Date.now(), db: testAdminClient(), generate });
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
    const direct = await userB.client.rpc("retry_generation_job", { job_id: jobId });
    expect(direct.error?.code).toBe("P0002");
    // anon has no execute grant.
    const anon = await userClient().rpc("retry_generation_job", { job_id: jobId });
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
        failure_reason: reason,
      });
      expect(typeof event?.heartbeat_at).toBe("string");
      // A has received this update, so B would have by now too.
      expect(b.events).toEqual([]);
    } finally {
      await userA.client.removeChannel(a.channel);
      await userB.client.removeChannel(b.channel);
    }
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

  it("B cannot read A's jobs, summary points or ai_calls", async () => {
    for (const table of ["generation_jobs", "summary_points", "ai_calls"] as const) {
      const { data, error } = await userB.client.from(table).select("id");
      expect(error).toBeNull();
      expect(data).toEqual([]);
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
      expect(insert.error).not.toBeNull();
    }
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

  it("anon cannot read any of the tables", async () => {
    const anon = userClient();
    for (const table of ["generation_jobs", "summary_points", "ai_calls"] as const) {
      const { data, error } = await anon.from(table).select("id");
      expect(error?.code).toBe("42501");
      expect(data).toBeNull();
    }
  });
});

describe("generation cascade", () => {
  it("deleting the Document removes its jobs and summary points; ai_calls stay without job_id", async () => {
    const admin = testAdminClient();
    const { error } = await userA.client.from("documents").delete().eq("id", documentA);
    expect(error).toBeNull();
    const jobs = await admin.from("generation_jobs").select("id").eq("document_id", documentA);
    expect(jobs.data).toEqual([]);
    const points = await admin.from("summary_points").select("id").eq("document_id", documentA);
    expect(points.data).toEqual([]);
    const calls = await admin
      .from("ai_calls")
      .select("job_id")
      .eq("user_id", userA.id)
      .is("job_id", null);
    expect((calls.data ?? []).length).toBeGreaterThan(0);
  });
});
