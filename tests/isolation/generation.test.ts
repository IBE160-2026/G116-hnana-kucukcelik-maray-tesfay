import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { acknowledgeNoticeWith } from "@/features/account/notice";
import { createCourseWith } from "@/features/courses/mutations";
import {
  BUCKET,
  buildStoragePath,
} from "@/features/documents/document-input";
import { registerDocumentWith } from "@/features/documents/register";
import {
  MESSAGE_ALREADY_RUNNING,
  MESSAGE_DOCUMENT_NOT_FOUND,
  REASON_STALE,
} from "@/features/generation/messages";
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
// appends steps_done once.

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
