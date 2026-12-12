import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  generateFlashcards,
  generateKeyConcepts,
  generateQuiz,
  generateSummaries,
} from "@/lib/ai";
import {
  fakeGenerationClient,
  genSteps,
  type GenCall,
  type GenResponse,
} from "../helpers/fake-generation-client";

// runJob (features/generation/runner.ts) with a fake admin client and a
// mocked lib/ai: the order of the steps, user_id stamped from the job row,
// every failure ends the job `failed` with its Norwegian reason (finally
// included), and the time-budget guard. No real Claude calls.

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("tests must pass a fake client");
  },
}));

const { runJob, FUNCTION_BUDGET_MS, MIN_TIME_FOR_STEP_MS, MIN_TIME_FOR_GROUNDING_MS } = await import(
  "@/features/generation/runner"
);
const messages = await import("@/features/generation/messages");

const USER = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const DOCUMENT = "0b5f8a8e-3c1d-4e2f-9a6b-7c8d9e0f1a2b";
const JOB = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const T0 = 1_000_000;

const ROWS = [
  {
    section_index: 0,
    section_title: "Innledning",
    section_first_page: 1,
    section_last_page: 2,
    point_index: 0,
    text: "Punkt",
    source_pages: [1],
  },
];

const USAGE = {
  model: "claude-haiku-5-5",
  inputTokens: 1,
  outputTokens: 1,
  costEstimateUsd: 0,
  durationMs: 1,
};

type Answers = {
  job?: Record<string, unknown> | null;
  /** The row re-read before each step. */
  current?: { status: string; steps_done: string[] } | null;
  started?: { id: string }[];
  beat?: { id: string }[];
  rpcError?: unknown;
  finishError?: unknown;
  pages?: { page_number: number; text: string }[];
  document?: { page_count: number | null; detected_language?: string | null } | null;
  /** Story 2.5: the pending rows grounding reads, per material table. */
  material?: Record<string, Record<string, unknown>[]>;
  /** Story 2.5: an error for the grounding read / update of a table. */
  materialReadError?: { table: string; error: unknown };
  materialUpdateError?: { table: string; error: unknown };
  /** Story 2.5: the job row re-read once grounding has started. */
  groundingCurrent?: { status: string; steps_done: string[] } | null;
  /** Story 2.5: ids whose conditional update matches no row (edited meanwhile). */
  editedMeanwhile?: string[];
  /** Story 2.5: rows matched by grounding's steps_done append (default: the job). */
  markDone?: { id: string }[];
  /**
   * Story 7.3: the job's rows an earlier attempt already graded, per table.
   * The pending read does not return them; the grounded counts do.
   */
  gradedBefore?: Record<string, { id: string; status: "verified" | "unverified" }[]>;
  /** Story 7.3: an error for the grounded count of a table. */
  countError?: { table: string; error: unknown };
  /** Story 7.3 review (E3): a grounded count that comes back with neither count nor error. */
  countMissing?: string;
  /** Story 2.5 review: an error for the documents read. */
  documentError?: unknown;
  /** Story 5.1: rows edited after the baseline, per table (the pre-check's head count). */
  editedAfter?: Record<string, number>;
  /** Story 5.1: an error for the pre-check's read. */
  precheckError?: unknown;
};

/** Story 5.1: the edit pre-check (a head count filtered on edited_at > baseline). */
const isPrecheck = (c: GenCall) => c.head === true && c.filters.some(([m]) => m === "gt");

const MATERIAL_TABLES = ["summary_points", "key_concepts", "flashcards", "questions"];

/** Story 7.3: grounding's count of a job's verified / unverified rows (a head count). */
const isGroundedCount = (c: GenCall) =>
  c.head === true && c.filters.some(([m, col]) => m === "eq" && col === "verification_status");

function respond(answers: Answers = {}) {
  const a = {
    job: {
      id: JOB,
      user_id: USER,
      document_id: DOCUMENT,
      status: "queued",
      detail_level: "standard",
      output_language: "en",
      // A Story 2.1/2.2-style job; the three-step tests below plan more.
      planned_steps: ["summaries"],
    } as Record<string, unknown> | null,
    current: { status: "running", steps_done: [] } as
      | { status: string; steps_done: string[] }
      | null,
    started: [{ id: JOB }],
    beat: [{ id: JOB }],
    rpcError: null,
    finishError: null,
    pages: [
      { page_number: 1, text: "a" },
      { page_number: 2, text: "b" },
    ],
    document: { page_count: 2 } as { page_count: number | null } | null,
    ...answers,
  };
  let finishes = 0;
  let jobReads = 0;
  let grounding = false;
  // Story 7.3: each material row's verification_status, so the grounded
  // counts (head counts on verification_status) see what was written.
  const status = new Map<string, Map<string, string>>();
  for (const table of MATERIAL_TABLES) {
    const rows = new Map<string, string>();
    for (const row of a.material?.[table] ?? []) rows.set(String(row.id), "pending");
    for (const row of answers.gradedBefore?.[table] ?? []) rows.set(row.id, row.status);
    status.set(table, rows);
  }
  return (call: GenCall): GenResponse => {
    if (call.op === "rpc") return { error: a.rpcError };
    if (isPrecheck(call)) {
      if (answers.precheckError) return { error: answers.precheckError };
      return { data: null, count: answers.editedAfter?.[call.table] ?? 0 };
    }
    if (MATERIAL_TABLES.includes(call.table) && isGroundedCount(call)) {
      if (answers.countError?.table === call.table) return { error: answers.countError.error };
      if (answers.countMissing === call.table) return { data: null, count: null };
      const wanted = call.filters.find(([m, c]) => m === "eq" && c === "verification_status")?.[2];
      const rows = [...(status.get(call.table)?.values() ?? [])];
      return { data: null, count: rows.filter((s) => s === wanted).length };
    }
    if (MATERIAL_TABLES.includes(call.table)) {
      grounding = true;
      if (call.op === "select") {
        if (a.materialReadError?.table === call.table) return { error: a.materialReadError.error };
        return { data: a.material?.[call.table] ?? [] };
      }
      if (a.materialUpdateError?.table === call.table) return { error: a.materialUpdateError.error };
      // The conditional update matches the ids it was given, except rows
      // a student edited meanwhile.
      const ids = (call.filters.find(([m, c]) => m === "in" && c === "id")?.[2] ?? []) as string[];
      const edited = answers.editedMeanwhile ?? [];
      const matched = ids.filter((id) => !edited.includes(id));
      const to = (call.values as { verification_status?: string }).verification_status;
      for (const id of matched) if (to) status.get(call.table)?.set(id, to);
      return { data: matched.map((id) => ({ id })) };
    }
    if (call.table === "generation_jobs" && call.op === "select") {
      jobReads += 1;
      if (jobReads === 1) return { data: a.job };
      if (grounding && answers.groundingCurrent !== undefined) {
        return { data: answers.groundingCurrent };
      }
      return { data: a.current };
    }
    if (call.table === "generation_jobs" && call.op === "update") {
      const values = call.values as { status?: string; steps_done?: string[] };
      if (values.steps_done !== undefined && a.markDone !== undefined) return { data: a.markDone };
      if (values.status === "running") return { data: a.started };
      if (values.status === undefined) return { data: a.beat };
      finishes += 1;
      if (a.finishError && finishes === 1) return { error: a.finishError };
      return { data: [{ id: JOB }] };
    }
    if (call.table === "document_pages") return { data: a.pages };
    if (call.table === "documents") {
      return a.documentError ? { error: a.documentError } : { data: a.document };
    }
    return { data: null };
  };
}

type Generate = typeof generateSummaries;

function setup(
  answers: Answers = {},
  generate?: Generate,
  elapsedMs: number | ((log: GenCall[]) => number) = 0,
) {
  const fake = fakeGenerationClient({ user: null, respond: respond(answers) });
  const gen = vi.fn<Generate>(
    generate ?? (async () => ({ ok: true, rows: ROWS, usage: USAGE })),
  );
  const elapsed = typeof elapsedMs === "number" ? () => elapsedMs : () => elapsedMs(fake.log);
  const promise = runJob(JOB, {
    startedAt: T0,
    db: fake.client,
    generate: gen,
    now: () => T0 + elapsed(),
  });
  return { promise, log: fake.log, gen };
}

const CONCEPT_ROWS = [{ position: 0, term: "Normalisering", definition: "Def.", source_pages: [1] }];
const CARD_ROWS = [{ position: 0, front: "Hva?", back: "Svar.", source_pages: [2] }];

type GenerateKeyConcepts = typeof generateKeyConcepts;
type GenerateFlashcards = typeof generateFlashcards;
type GenerateQuiz = typeof generateQuiz;

const QUESTION_ROWS = [
  {
    position: 0,
    type: "multiple_choice" as const,
    question: "Hva?",
    options: ["A", "B", "C", "D"],
    correct_option: 1,
    explanation: "Fordi.",
    model_answer: null,
    source_pages: [1],
  },
  {
    position: 1,
    type: "short_answer" as const,
    question: "Hvorfor?",
    options: null,
    correct_option: null,
    explanation: null,
    model_answer: "Svar.",
    source_pages: [2],
  },
];

/** A job that plans all three Story 2.3 steps, with all three calls mocked. */
function setupThree(
  answers: Answers = {},
  calls: {
    summaries?: Generate;
    keyConcepts?: GenerateKeyConcepts;
    flashcards?: GenerateFlashcards;
    quiz?: GenerateQuiz;
  } = {},
  elapsedMs: number | ((log: GenCall[]) => number) = 0,
) {
  const fake = fakeGenerationClient({
    user: null,
    respond: respond({
      job: {
        id: JOB,
        user_id: USER,
        document_id: DOCUMENT,
        status: "queued",
        detail_level: "kort",
        output_language: "nb",
        // Out of order on purpose: the runner uses the AD-6 order.
        planned_steps: ["flashcards", "summaries", "key_concepts"],
      },
      ...answers,
    }),
  });
  const gen = vi.fn<Generate>(
    calls.summaries ?? (async () => ({ ok: true, rows: ROWS, usage: USAGE })),
  );
  const genConcepts = vi.fn<GenerateKeyConcepts>(
    calls.keyConcepts ?? (async () => ({ ok: true, rows: CONCEPT_ROWS, usage: USAGE })),
  );
  const genCards = vi.fn<GenerateFlashcards>(
    calls.flashcards ?? (async () => ({ ok: true, rows: CARD_ROWS, usage: USAGE })),
  );
  const genQuiz = vi.fn<GenerateQuiz>(
    calls.quiz ?? (async () => ({ ok: true, rows: QUESTION_ROWS, usage: USAGE })),
  );
  const elapsed = typeof elapsedMs === "number" ? () => elapsedMs : () => elapsedMs(fake.log);
  const promise = runJob(JOB, {
    startedAt: T0,
    db: fake.client,
    generate: gen,
    generateKeyConcepts: genConcepts,
    generateFlashcards: genCards,
    generateQuiz: genQuiz,
    now: () => T0 + elapsed(),
  });
  return { promise, log: fake.log, gen, genConcepts, genCards, genQuiz };
}

const rpcKinds = (log: GenCall[]) =>
  log.filter((c) => c.op === "rpc").map((c) => (c.values as { kind: string }).kind);

const isHeartbeat = (c: GenCall) =>
  c.table === "generation_jobs" &&
  c.op === "update" &&
  (c.values as { status?: string }).status === undefined;

/** Status writes (queued → running, the final write); heartbeats excluded. */
function updates(log: GenCall[]) {
  return log
    .filter((c) => c.table === "generation_jobs" && c.op === "update" && !isHeartbeat(c))
    .map((c) => c.values as Record<string, unknown>);
}

function heartbeats(log: GenCall[]) {
  return log.filter(isHeartbeat);
}

function logged(): string[] {
  return vi.mocked(console.info).mock.calls.map((args) => String(args[0]));
}

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("runJob: success", () => {
  it("queued → running → checks → summaries → replace_material → completed", async () => {
    const { promise, log, gen } = setup();
    await promise;
    expect(genSteps(log)).toEqual([
      "select generation_jobs",
      "update generation_jobs",
      // Before the step: re-read, heartbeat.
      "select generation_jobs",
      "update generation_jobs",
      "select document_pages",
      "select documents",
      "rpc replace_material",
      "update generation_jobs",
    ]);
    const [running, done] = updates(log);
    expect(running).toMatchObject({ status: "running" });
    expect(running.heartbeat_at).toBe(new Date(T0).toISOString());
    expect(done).toMatchObject({ status: "completed", failure_reason: null });
    // Only a queued job is started.
    expect(log[1].filters).toContainEqual(["eq", "status", "queued"]);
    // The job's settings and user_id reach lib/ai; pages read for its owner.
    expect(gen).toHaveBeenCalledTimes(1);
    const [input, ctx] = gen.mock.calls[0];
    expect(input).toMatchObject({ pageCount: 2, detailLevel: "standard", outputLanguage: "en" });
    expect(ctx).toMatchObject({
      userId: USER,
      documentId: DOCUMENT,
      jobId: JOB,
      deadline: T0 + FUNCTION_BUDGET_MS,
    });
    expect(log[4].filters).toEqual([
      ["eq", "document_id", DOCUMENT],
      ["eq", "user_id", USER],
    ]);
    expect(log[6].values).toEqual({ job_id: JOB, kind: "summaries", rows: ROWS });
  });
});

describe("runJob: failures end the job failed", () => {
  const cases: [string, Awaited<ReturnType<Generate>>, string][] = [
    ["busy", { ok: false, reason: "busy", outcome: "error", usage: USAGE }, messages.REASON_BUSY],
    ["timeout", { ok: false, reason: "timeout", outcome: "error", usage: USAGE }, messages.REASON_TIMEOUT],
    ["config", { ok: false, reason: "config", outcome: "error", usage: USAGE }, messages.REASON_CONFIG],
    ["refusal", { ok: false, reason: "refusal", outcome: "refusal", usage: USAGE }, messages.REASON_REFUSAL],
    ["max_tokens", { ok: false, reason: "max_tokens", outcome: "max_tokens", usage: USAGE }, messages.REASON_MAX_TOKENS],
    ["invalid_output", { ok: false, reason: "invalid_output", outcome: "invalid_output", usage: USAGE }, messages.REASON_INVALID_OUTPUT],
  ];
  for (const [name, result, reason] of cases) {
    it(`${name} → failed with "${reason}", nothing saved`, async () => {
      const { promise, log } = setup({}, async () => result);
      await promise;
      expect(genSteps(log)).not.toContain("rpc replace_material");
      expect(updates(log).at(-1)).toMatchObject({ status: "failed", failure_reason: reason });
    });
  }

  it("the Norwegian texts match the matrix", () => {
    expect(messages.REASON_BUSY).toBe("KI-tjenesten er opptatt akkurat nå. Prøv igjen om litt.");
    expect(messages.REASON_TIMEOUT).toBe("Det tok for lang tid å lage studiemateriellet. Prøv igjen.");
    expect(messages.REASON_CONFIG).toBe("Noe gikk galt hos oss. Prøv igjen senere.");
    expect(messages.REASON_REFUSAL).toBe("KI-tjenesten kunne ikke behandle dette dokumentet.");
    expect(messages.REASON_MAX_TOKENS).toBe("Svaret ble for langt. Prøv et kortere detaljnivå.");
    expect(messages.REASON_INVALID_OUTPUT).toBe("Vi fikk et ugyldig svar fra KI-tjenesten. Prøv igjen.");
    expect(messages.REASON_SAVE_FAILED).toBe("Noe gikk galt da vi lagret studiemateriellet. Prøv igjen.");
    expect(messages.REASON_TIME_BUDGET).toBe("tidsgrense – prøv igjen");
  });

  it("replace_material error → failed with the save reason", async () => {
    const { promise, log } = setup({ rpcError: { code: "22023" } });
    await promise;
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: messages.REASON_SAVE_FAILED,
    });
  });

  it("an unexpected throw → failed (finally)", async () => {
    const { promise, log } = setup({}, async () => {
      throw new Error("boom");
    });
    await expect(promise).resolves.toBeUndefined();
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: messages.REASON_GENERIC,
    });
  });

  it("a failed final write is retried as failed (finally)", async () => {
    const { promise, log } = setup({ finishError: { code: "XX000" } });
    await promise;
    const all = updates(log);
    expect(all.at(-2)).toMatchObject({ status: "completed" });
    expect(all.at(-1)).toMatchObject({ status: "failed", failure_reason: messages.REASON_GENERIC });
  });

  it("finishing only touches a queued/running job", async () => {
    const { promise, log } = setup();
    await promise;
    const finish = log.filter((c) => c.op === "update").at(-1)!;
    expect(finish.filters).toContainEqual(["in", "status", ["queued", "running"]]);
  });
});

describe("runJob: time budget", () => {
  it("does not start a step with less than 90 s left (after the heartbeat)", async () => {
    const { promise, log, gen } = setup({}, undefined, FUNCTION_BUDGET_MS - 89_000);
    await promise;
    expect(MIN_TIME_FOR_STEP_MS).toBe(90_000);
    expect(gen).not.toHaveBeenCalled();
    expect(genSteps(log)).not.toContain("select document_pages");
    expect(heartbeats(log)).toHaveLength(1);
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: "tidsgrense – prøv igjen",
    });
  });

  it("starts the step and the call with exactly 90 s left", async () => {
    const { promise, gen } = setup({}, undefined, FUNCTION_BUDGET_MS - 90_000);
    await promise;
    expect(gen).toHaveBeenCalledTimes(1);
  });

  it("Story 2.1's per-call guard stays: time spent inside the step still stops the call", async () => {
    // 100 s left before the step; 80 s left once the Document is read.
    const { promise, log, gen } = setup({}, undefined, (l) =>
      l.some((c) => c.table === "documents")
        ? FUNCTION_BUDGET_MS - 80_000
        : FUNCTION_BUDGET_MS - 100_000,
    );
    await promise;
    expect(genSteps(log)).toContain("select documents");
    expect(gen).not.toHaveBeenCalled();
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: "tidsgrense – prøv igjen",
    });
  });
});

describe("runJob: checks before each step (Story 2.2)", () => {
  it("updates the heartbeat of the running job before the step", async () => {
    const { promise, log } = setup({}, undefined, 12_345);
    await promise;
    const steps = genSteps(log);
    const beat = log.findIndex(isHeartbeat);
    expect(beat).toBeGreaterThan(-1);
    expect(beat).toBeLessThan(steps.indexOf("select document_pages"));
    expect(log[beat].values).toEqual({ heartbeat_at: new Date(T0 + 12_345).toISOString() });
    expect(log[beat].filters).toEqual([
      ["eq", "id", JOB],
      ["eq", "status", "running"],
    ]);
    // The re-read comes right before it.
    expect(steps[beat - 1]).toBe("select generation_jobs");
  });

  it("job gone before the step → job_cancelled, stops without writing", async () => {
    const { promise, log, gen } = setup({ current: null });
    await promise;
    expect(gen).not.toHaveBeenCalled();
    expect(genSteps(log)).toEqual([
      "select generation_jobs",
      "update generation_jobs",
      "select generation_jobs",
    ]);
    expect(heartbeats(log)).toHaveLength(0);
    expect(updates(log)).toEqual([expect.objectContaining({ status: "running" })]);
    expect(logged().some((l) => JSON.parse(l).event === "job_cancelled")).toBe(true);
  });

  it("heartbeat matches no running row (gone meanwhile) → stops without writing", async () => {
    const { promise, log, gen } = setup({ beat: [] });
    await promise;
    expect(gen).not.toHaveBeenCalled();
    expect(updates(log)).toHaveLength(1);
    expect(logged().some((l) => JSON.parse(l).event === "job_cancelled")).toBe(true);
  });

  it("job no longer running (marked stale meanwhile) → left alone", async () => {
    const { promise, log, gen } = setup({ current: { status: "failed", steps_done: [] } });
    await promise;
    expect(gen).not.toHaveBeenCalled();
    expect(heartbeats(log)).toHaveLength(0);
    expect(updates(log)).toHaveLength(1);
  });

  it("resume: steps already in steps_done are skipped; the job completes", async () => {
    const { promise, log, gen } = setup({
      current: { status: "running", steps_done: ["summaries"] },
    });
    await promise;
    expect(gen).not.toHaveBeenCalled();
    expect(genSteps(log)).not.toContain("rpc replace_material");
    expect(genSteps(log)).not.toContain("select document_pages");
    expect(updates(log).at(-1)).toMatchObject({ status: "completed", failure_reason: null });
  });

  it("logs ids only", async () => {
    const { promise } = setup();
    await promise;
    for (const line of logged()) {
      const entry = JSON.parse(line) as Record<string, unknown>;
      for (const key of Object.keys(entry)) {
        expect(["event", "userId", "documentId", "jobId", "step", "errorClass"]).toContain(key);
      }
    }
  });
});

describe("runJob: nothing to do", () => {
  it("a deleted job stops silently", async () => {
    const { promise, log, gen } = setup({ job: null });
    await promise;
    expect(genSteps(log)).toEqual(["select generation_jobs"]);
    expect(gen).not.toHaveBeenCalled();
  });

  it("a job that is not queued is left alone", async () => {
    for (const status of ["running", "completed", "failed"]) {
      const { promise, log } = setup({
        job: {
          id: JOB,
          user_id: USER,
          document_id: DOCUMENT,
          status,
          detail_level: "standard",
          output_language: "nb",
        },
      });
      await promise;
      expect(genSteps(log)).toEqual(["select generation_jobs"]);
    }
  });

  it("a job another runner started meanwhile is left alone", async () => {
    const { promise, log, gen } = setup({ started: [] });
    await promise;
    expect(gen).not.toHaveBeenCalled();
    expect(updates(log)).toHaveLength(1);
  });
});

describe("runJob: early exits", () => {
  it("no pages → failed with the generic reason, no call", async () => {
    const { promise, log, gen } = setup({ pages: [] });
    await promise;
    expect(gen).not.toHaveBeenCalled();
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: messages.REASON_GENERIC,
    });
  });

  it("page_count 0 or null → failed with the generic reason, no call", async () => {
    for (const page_count of [0, null]) {
      const { promise, log, gen } = setup({ document: { page_count } });
      await promise;
      expect(gen).not.toHaveBeenCalled();
      expect(updates(log).at(-1)).toMatchObject({
        status: "failed",
        failure_reason: messages.REASON_GENERIC,
      });
    }
  });

  it("invalid settings on the job row → failed, never started", async () => {
    const { promise, log, gen } = setup({
      job: {
        id: JOB,
        user_id: USER,
        document_id: DOCUMENT,
        status: "queued",
        detail_level: "lang",
        output_language: "de",
      },
    });
    await promise;
    expect(gen).not.toHaveBeenCalled();
    const all = updates(log);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ status: "failed", failure_reason: messages.REASON_GENERIC });
  });

  it("a missing Document → no call and no final write", async () => {
    const { promise, log, gen } = setup({ document: null });
    await promise;
    expect(gen).not.toHaveBeenCalled();
    // Only the queued → running update.
    expect(updates(log)).toEqual([expect.objectContaining({ status: "running" })]);
  });
});

describe("runJob: planned steps (Story 2.3)", () => {
  it("runs the three planned steps in AD-6 order, each through replace_material, then completes", async () => {
    const { promise, log, gen, genConcepts, genCards } = setupThree();
    await promise;
    expect(rpcKinds(log)).toEqual(["summaries", "key_concepts", "flashcards"]);
    expect(gen).toHaveBeenCalledTimes(1);
    expect(genConcepts).toHaveBeenCalledTimes(1);
    expect(genCards).toHaveBeenCalledTimes(1);
    // Every step reads the Document's page text (read once), not the summaries.
    expect(genSteps(log).filter((s) => s === "select document_pages")).toHaveLength(1);
    expect(genConcepts.mock.calls[0][0]).toEqual({
      pages: [
        { page_number: 1, text: "a" },
        { page_number: 2, text: "b" },
      ],
      pageCount: 2,
      outputLanguage: "nb",
    });
    expect(genCards.mock.calls[0][0]).toMatchObject({ pageCount: 2, outputLanguage: "nb" });
    // Detail Level only for summaries.
    expect(genConcepts.mock.calls[0][0]).not.toHaveProperty("detailLevel");
    expect(genCards.mock.calls[0][0]).not.toHaveProperty("detailLevel");
    expect(genConcepts.mock.calls[0][1]).toMatchObject({ userId: USER, jobId: JOB });
    const rpcs = log.filter((c) => c.op === "rpc");
    expect(rpcs[1].values).toEqual({ job_id: JOB, kind: "key_concepts", rows: CONCEPT_ROWS });
    expect(rpcs[2].values).toEqual({ job_id: JOB, kind: "flashcards", rows: CARD_ROWS });
    // A heartbeat before each of the three steps.
    expect(heartbeats(log)).toHaveLength(3);
    expect(updates(log).at(-1)).toMatchObject({
      status: "completed",
      failure_reason: null,
      failure_code: null,
    });
  });

  it("an old job (planned {summaries}) runs only summaries and completes", async () => {
    const { promise, log } = setup();
    await promise;
    expect(rpcKinds(log)).toEqual(["summaries"]);
    expect(updates(log).at(-1)).toMatchObject({ status: "completed" });
  });

  it("resume: skips steps in steps_done and continues at key_concepts", async () => {
    const { promise, log, gen, genConcepts, genCards } = setupThree({
      current: { status: "running", steps_done: ["summaries"] },
    });
    await promise;
    expect(gen).not.toHaveBeenCalled();
    expect(genConcepts).toHaveBeenCalledTimes(1);
    expect(genCards).toHaveBeenCalledTimes(1);
    expect(rpcKinds(log)).toEqual(["key_concepts", "flashcards"]);
  });

  it("a failing key_concepts call → failed (error); summaries already saved, no flashcards", async () => {
    const { promise, log, genCards } = setupThree(
      {},
      {
        keyConcepts: async () => ({
          ok: false,
          reason: "invalid_output",
          outcome: "invalid_output",
          usage: USAGE,
        }),
      },
    );
    await promise;
    expect(rpcKinds(log)).toEqual(["summaries"]);
    expect(genCards).not.toHaveBeenCalled();
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: messages.REASON_INVALID_OUTPUT,
      failure_code: "error",
    });
  });

  it("a replace_material error (e.g. kind not planned) → failed (error)", async () => {
    const { promise, log } = setupThree({ rpcError: { code: "22023" } });
    await promise;
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: messages.REASON_SAVE_FAILED,
      failure_code: "error",
    });
  });

  it("time budget before key_concepts → failed with failure_code time_budget", async () => {
    // Plenty of time until summaries is saved, then < 90 s.
    const { promise, log, genConcepts } = setupThree({}, {}, (l) =>
      l.some((c) => c.op === "rpc") ? FUNCTION_BUDGET_MS - 60_000 : 0,
    );
    await promise;
    expect(rpcKinds(log)).toEqual(["summaries"]);
    expect(genConcepts).not.toHaveBeenCalled();
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: "tidsgrense – prøv igjen",
      failure_code: "time_budget",
    });
  });

  it("Story 2.5: grounding is now a step this code runs ({summaries, grounding} completes)", async () => {
    const { promise, log } = setup({
      job: {
        id: JOB,
        user_id: USER,
        document_id: DOCUMENT,
        status: "queued",
        detail_level: "standard",
        output_language: "nb",
        planned_steps: ["summaries", "grounding"],
      },
    });
    await promise;
    expect(rpcKinds(log)).toEqual(["summaries"]);
    expect(updates(log).at(-1)).toMatchObject({ status: "completed", failure_code: null });
    expect(logged().some((l) => JSON.parse(l).event === "job_step_unsupported")).toBe(false);
  });

  it("no known planned step → failed (error), never started", async () => {
    const { promise, log, gen } = setup({
      job: {
        id: JOB,
        user_id: USER,
        document_id: DOCUMENT,
        status: "queued",
        detail_level: "standard",
        output_language: "nb",
        planned_steps: ["nonsense"],
      },
    });
    await promise;
    expect(gen).not.toHaveBeenCalled();
    expect(updates(log)).toEqual([
      expect.objectContaining({ status: "failed", failure_code: "error" }),
    ]);
  });
});

describe("runJob: quiz step (Story 2.4)", () => {
  const FOUR_JOB = {
    id: JOB,
    user_id: USER,
    document_id: DOCUMENT,
    status: "queued",
    detail_level: "detaljert",
    output_language: "en",
    // Out of order on purpose: the runner uses the AD-6 order.
    planned_steps: ["quiz", "flashcards", "summaries", "key_concepts"],
  };

  it("runs the four planned steps in AD-6 order; quiz last, through replace_material", async () => {
    const { promise, log, genQuiz } = setupThree({ job: FOUR_JOB });
    await promise;
    expect(rpcKinds(log)).toEqual(["summaries", "key_concepts", "flashcards", "quiz"]);
    expect(genQuiz).toHaveBeenCalledTimes(1);
    // The Document's page text, read once; no Detail Level.
    expect(genQuiz.mock.calls[0][0]).toEqual({
      pages: [
        { page_number: 1, text: "a" },
        { page_number: 2, text: "b" },
      ],
      pageCount: 2,
      outputLanguage: "en",
    });
    expect(genQuiz.mock.calls[0][1]).toMatchObject({
      userId: USER,
      documentId: DOCUMENT,
      jobId: JOB,
    });
    expect(genSteps(log).filter((s) => s === "select document_pages")).toHaveLength(1);
    const rpcs = log.filter((c) => c.op === "rpc");
    expect(rpcs[3].values).toEqual({ job_id: JOB, kind: "quiz", rows: QUESTION_ROWS });
    expect(heartbeats(log)).toHaveLength(4);
    expect(updates(log).at(-1)).toMatchObject({ status: "completed", failure_code: null });
  });

  it("a pre-2.4 job (no quiz planned) never calls the quiz step", async () => {
    const { promise, log, genQuiz } = setupThree();
    await promise;
    expect(genQuiz).not.toHaveBeenCalled();
    expect(rpcKinds(log)).toEqual(["summaries", "key_concepts", "flashcards"]);
    expect(updates(log).at(-1)).toMatchObject({ status: "completed" });
  });

  it("resume: the three earlier steps done → only quiz runs", async () => {
    const { promise, log, gen, genConcepts, genCards, genQuiz } = setupThree({
      job: FOUR_JOB,
      current: { status: "running", steps_done: ["summaries", "key_concepts", "flashcards"] },
    });
    await promise;
    expect(gen).not.toHaveBeenCalled();
    expect(genConcepts).not.toHaveBeenCalled();
    expect(genCards).not.toHaveBeenCalled();
    expect(genQuiz).toHaveBeenCalledTimes(1);
    expect(rpcKinds(log)).toEqual(["quiz"]);
    expect(updates(log).at(-1)).toMatchObject({ status: "completed" });
  });

  it("an invalid quiz → failed (error) with the invalid-output text; no quiz rows written", async () => {
    const { promise, log } = setupThree(
      { job: FOUR_JOB },
      {
        quiz: async () => ({
          ok: false,
          reason: "invalid_output",
          outcome: "invalid_output",
          usage: USAGE,
        }),
      },
    );
    await promise;
    expect(rpcKinds(log)).toEqual(["summaries", "key_concepts", "flashcards"]);
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: messages.REASON_INVALID_OUTPUT,
      failure_code: "error",
    });
  });

  it("time budget before quiz → failed with failure_code time_budget, quiz not called", async () => {
    const { promise, log, genQuiz } = setupThree({ job: FOUR_JOB }, {}, (l) =>
      l.filter((c) => c.op === "rpc").length >= 3 ? FUNCTION_BUDGET_MS - 60_000 : 0,
    );
    await promise;
    expect(genQuiz).not.toHaveBeenCalled();
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_code: "time_budget",
    });
  });
});

describe("runJob: failure_code (Story 2.3)", () => {
  it("time budget before a step → time_budget", async () => {
    const { promise, log } = setup({}, undefined, FUNCTION_BUDGET_MS - 89_000);
    await promise;
    expect(updates(log).at(-1)).toMatchObject({ failure_code: "time_budget" });
  });

  it("time budget before the call (per-call guard) → time_budget", async () => {
    const { promise, log } = setup({}, undefined, (l) =>
      l.some((c) => c.table === "documents")
        ? FUNCTION_BUDGET_MS - 80_000
        : FUNCTION_BUDGET_MS - 100_000,
    );
    await promise;
    expect(updates(log).at(-1)).toMatchObject({
      failure_reason: "tidsgrense – prøv igjen",
      failure_code: "time_budget",
    });
  });

  it("a Claude error, a save error and a crash → error", async () => {
    const busy = setup({}, async () => ({
      ok: false,
      reason: "busy",
      outcome: "error",
      usage: USAGE,
    }));
    await busy.promise;
    expect(updates(busy.log).at(-1)).toMatchObject({ failure_code: "error" });

    const save = setup({ rpcError: { code: "XX000" } });
    await save.promise;
    expect(updates(save.log).at(-1)).toMatchObject({ failure_code: "error" });

    const crash = setup({}, async () => {
      throw new Error("boom");
    });
    await crash.promise;
    expect(updates(crash.log).at(-1)).toMatchObject({
      status: "failed",
      failure_code: "error",
    });
  });

  it("completed carries no failure_code", async () => {
    const { promise, log } = setup();
    await promise;
    expect(updates(log).at(-1)).toMatchObject({ status: "completed", failure_code: null });
  });
});

describe("runJob: budget-shortened timeout (Story 2.3 review)", () => {
  it("a timeout whose limit the budget shortened → time_budget, timeout text kept", async () => {
    const { promise, log } = setup({}, async () => ({
      ok: false,
      reason: "timeout",
      outcome: "error",
      usage: USAGE,
      timeoutShortened: true,
    }));
    await promise;
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: messages.REASON_TIMEOUT,
      failure_code: "time_budget",
    });
  });

  it("a timeout at the full default limit → error", async () => {
    const { promise, log } = setup({}, async () => ({
      ok: false,
      reason: "timeout",
      outcome: "error",
      usage: USAGE,
      timeoutShortened: false,
    }));
    await promise;
    expect(updates(log).at(-1)).toMatchObject({
      failure_reason: messages.REASON_TIMEOUT,
      failure_code: "error",
    });
  });

});

describe("runJob: grounding step (Story 2.5)", () => {
  const FIVE_JOB = {
    id: JOB,
    user_id: USER,
    document_id: DOCUMENT,
    status: "queued",
    detail_level: "standard",
    output_language: "nb",
    planned_steps: ["summaries", "key_concepts", "flashcards", "quiz", "grounding"],
  };
  const PAGES_TEXT = [
    { page_number: 1, text: "Normaliseringen deler opp tabeller for å fjerne redundans." },
    { page_number: 2, text: "En primærnøkkel identifiserer hver rad i tabellen." },
  ];
  const UNVERIFIED_2 = "Innholdet samsvarer ikke tydelig med teksten på side 2.";
  const MATERIAL = {
    summary_points: [
      { id: "s1", text: "Normalisering deler opp tabeller.", source_pages: [1] },
      { id: "s2", text: "Kvantefysikk og sorte hull.", source_pages: [2] },
    ],
    key_concepts: [
      { id: "k1", term: "Primærnøkkel", definition: "Identifiserer en rad.", source_pages: [2] },
    ],
    flashcards: [
      { id: "f1", front: "Hva fjerner normalisering?", back: "Redundans.", source_pages: [1] },
      { id: "f2", front: "Hva er fotosyntese?", back: "Planter lager sukker.", source_pages: [2] },
    ],
    questions: [{ id: "q1", question: "Hva identifiserer en primærnøkkel?", source_pages: [2] }],
  };

  const isMaterial = (c: GenCall) => MATERIAL_TABLES.includes(c.table);
  const isStepsDone = (c: GenCall) =>
    c.table === "generation_jobs" &&
    c.op === "update" &&
    (c.values as Record<string, unknown>).steps_done !== undefined;
  const entries = () => logged().map((l) => JSON.parse(l) as Record<string, unknown>);

  function setupFive(answers: Answers = {}, elapsedMs: number | ((log: GenCall[]) => number) = 0) {
    return setupThree(
      {
        job: FIVE_JOB,
        pages: PAGES_TEXT,
        document: { page_count: 2, detected_language: "nb" },
        material: MATERIAL,
        ...answers,
      },
      {},
      elapsedMs,
    );
  }

  it("runs last, after the four Claude steps: no Claude call, verdicts written in batches, steps_done appended, completed", async () => {
    const { promise, log, gen, genConcepts, genCards, genQuiz } = setupFive();
    await promise;
    expect(rpcKinds(log)).toEqual(["summaries", "key_concepts", "flashcards", "quiz"]);
    // One call per Claude step; grounding adds none.
    for (const fn of [gen, genConcepts, genCards, genQuiz]) expect(fn).toHaveBeenCalledTimes(1);
    const firstMaterial = log.findIndex(isMaterial);
    expect(firstMaterial).toBeGreaterThan(log.findLastIndex((c) => c.op === "rpc"));

    // Reads: only the job's pending, unedited rows, never the answer columns.
    const reads = log.filter((c) => isMaterial(c) && c.op === "select" && !isGroundedCount(c));
    expect(reads.map((c) => c.table)).toEqual(MATERIAL_TABLES);
    for (const read of reads) {
      expect(read.filters).toEqual([
        ["eq", "generation_job_id", JOB],
        ["eq", "user_id", USER],
        ["eq", "verification_status", "pending"],
        ["eq", "edited_by_user", false],
      ]);
    }
    expect(reads[3].columns).toBe("id, question, source_pages");
    for (const read of reads) {
      expect(read.columns).not.toMatch(/correct_option|explanation|model_answer|\*/);
    }

    // Writes: one update per verdict group, each conditional on pending + not edited.
    const writes = log.filter((c) => isMaterial(c) && c.op === "update");
    const summary = (c: GenCall) => [
      c.table,
      c.values,
      c.filters.find(([m]) => m === "in")?.[2],
    ];
    expect(writes.map(summary)).toEqual([
      ["summary_points", { verification_status: "verified", unverified_reason: null }, ["s1"]],
      ["summary_points", { verification_status: "unverified", unverified_reason: UNVERIFIED_2 }, ["s2"]],
      ["key_concepts", { verification_status: "verified", unverified_reason: null }, ["k1"]],
      ["flashcards", { verification_status: "verified", unverified_reason: null }, ["f1"]],
      ["flashcards", { verification_status: "unverified", unverified_reason: UNVERIFIED_2 }, ["f2"]],
      ["questions", { verification_status: "verified", unverified_reason: null }, ["q1"]],
    ]);
    for (const write of writes) {
      expect(write.filters).toEqual(
        expect.arrayContaining([
          ["eq", "generation_job_id", JOB],
          ["eq", "user_id", USER],
          ["eq", "verification_status", "pending"],
          ["eq", "edited_by_user", false],
        ]),
      );
    }

    // Story 7.3: after the writes, the job's verified and unverified rows are
    // counted per table in the database (head counts, ids only).
    const counts = log.filter((c) => isMaterial(c) && isGroundedCount(c));
    expect(counts.map((c) => [c.table, c.filters.at(-1)?.[2]]).sort()).toEqual(
      MATERIAL_TABLES.flatMap((t) => [
        [t, "unverified"],
        [t, "verified"],
      ]).sort(),
    );
    for (const count of counts) {
      expect(count.columns).toBe("id");
      expect(count.filters).toEqual(
        expect.arrayContaining([
          ["eq", "generation_job_id", JOB],
          ["eq", "user_id", USER],
        ]),
      );
      expect(log.indexOf(count)).toBeGreaterThan(log.indexOf(writes.at(-1)!));
    }

    // Its own steps_done append, only on a running job, then completed; the
    // same UPDATE stores the grounded counts (Story 7.3).
    const append = log.filter(isStepsDone);
    expect(append).toHaveLength(1);
    expect(append[0].values).toEqual({
      steps_done: ["grounding"],
      grounded_checked_count: 6,
      grounded_flagged_count: 2,
    });
    expect(append[0].filters).toEqual([
      ["eq", "id", JOB],
      ["eq", "status", "running"],
    ]);
    expect(log.indexOf(append[0])).toBeGreaterThan(log.indexOf(counts.at(-1)!));
    expect(updates(log).at(-1)).toMatchObject({ status: "completed", failure_code: null });

    // The flagged share: ids and counts only.
    expect(entries().find((e) => e.event === "grounding_flagged_share")).toEqual({
      event: "grounding_flagged_share",
      userId: USER,
      documentId: DOCUMENT,
      jobId: JOB,
      total: 6,
      flagged: 2,
      share: 0.333,
    });
    expect(logged().join("\n")).not.toMatch(/Normalisering|Kvantefysikk|primærnøkkel|Innholdet/i);
  });

  it("keeps the steps already done: appends grounding to them", async () => {
    const done = ["summaries", "key_concepts", "flashcards", "quiz"];
    const { promise, log, gen } = setupFive({ current: { status: "running", steps_done: done } });
    await promise;
    expect(gen).not.toHaveBeenCalled();
    expect(log.filter(isStepsDone)[0].values).toEqual({
      steps_done: [...done, "grounding"],
      grounded_checked_count: 6,
      grounded_flagged_count: 2,
    });
    expect(updates(log).at(-1)).toMatchObject({ status: "completed" });
  });

  it("language gate: Output Language ≠ the Document's language → no material read or write, still done", async () => {
    const { promise, log } = setupFive({
      job: { ...FIVE_JOB, output_language: "en" },
      document: { page_count: 2, detected_language: "nb" },
    });
    await promise;
    expect(log.some(isMaterial)).toBe(false);
    expect(log.filter(isStepsDone)).toHaveLength(1);
    // Story 7.3: gated grounding stores no counts (the columns stay NULL).
    expect(log.filter(isStepsDone)[0].values).toEqual({ steps_done: ["grounding"] });
    expect(updates(log).at(-1)).toMatchObject({ status: "completed" });
    expect(entries().some((e) => e.event === "grounding_flagged_share")).toBe(false);
  });

  it("language gate: a null detected_language counts as nb (grounded for an nb job, skipped for en)", async () => {
    const nb = setupFive({ document: { page_count: 2, detected_language: null } });
    await nb.promise;
    expect(nb.log.some(isMaterial)).toBe(true);

    const en = setupFive({
      job: { ...FIVE_JOB, output_language: "en" },
      document: { page_count: 2, detected_language: null },
    });
    await en.promise;
    expect(en.log.some(isMaterial)).toBe(false);
  });

  it("English job on an English Document: grounded, reasons in English", async () => {
    const { promise, log } = setupFive({
      job: { ...FIVE_JOB, output_language: "en" },
      document: { page_count: 2, detected_language: "en" },
      pages: [
        { page_number: 1, text: "Normalisation splits tables." },
        { page_number: 2, text: "A primary key identifies a row." },
      ],
      material: { summary_points: [{ id: "s1", text: "Photosynthesis in plants.", source_pages: [1, 2] }] },
    });
    await promise;
    const write = log.find((c) => isMaterial(c) && c.op === "update");
    expect(write?.values).toEqual({
      verification_status: "unverified",
      unverified_reason: "The content does not clearly match the text on pages 1 and 2.",
    });
  });

  it("no pending rows (all edited or already graded): nothing written, still done", async () => {
    const { promise, log } = setupFive({ material: {} });
    await promise;
    expect(log.some((c) => isMaterial(c) && c.op === "update")).toBe(false);
    expect(log.filter(isStepsDone)).toHaveLength(1);
    // Story 7.3: grounding ran, so 0 of 0 is stored (not NULL).
    expect(log.filter(isStepsDone)[0].values).toMatchObject({
      grounded_checked_count: 0,
      grounded_flagged_count: 0,
    });
    expect(entries().find((e) => e.event === "grounding_flagged_share")).toMatchObject({
      total: 0,
      flagged: 0,
      share: 0,
    });
  });

  it("a row edited between read and write is not counted (the conditional update matched none)", async () => {
    const { promise, log } = setupFive({
      material: { flashcards: MATERIAL.flashcards },
      // f2 was edited after the read: its conditional update matches no row.
      editedMeanwhile: ["f2"],
    });
    await promise;
    // f2's update was still sent with the pending/not-edited conditions.
    const f2 = log.find(
      (c) => c.op === "update" && c.table === "flashcards" && JSON.stringify(c.filters).includes("f2"),
    );
    expect(f2?.filters).toContainEqual(["eq", "edited_by_user", false]);
    expect(entries().find((e) => e.event === "grounding_flagged_share")).toMatchObject({
      total: 1,
      flagged: 0,
    });
    expect(updates(log).at(-1)).toMatchObject({ status: "completed" });
  });

  it("already in steps_done (a resumed job): grounding is skipped by the loop", async () => {
    const { promise, log } = setupFive({
      current: { status: "running", steps_done: [...FIVE_JOB.planned_steps] },
    });
    await promise;
    expect(log.some(isMaterial)).toBe(false);
    expect(log.some(isStepsDone)).toBe(false);
    expect(updates(log).at(-1)).toMatchObject({ status: "completed" });
  });

  it("a read error → failed with the save reason (error)", async () => {
    const { promise, log } = setupFive({
      materialReadError: { table: "flashcards", error: { code: "XX000" } },
    });
    await promise;
    expect(log.some(isStepsDone)).toBe(false);
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: messages.REASON_SAVE_FAILED,
      failure_code: "error",
    });
  });

  it("an update error → failed with the save reason (error), steps_done not appended", async () => {
    const { promise, log } = setupFive({
      materialUpdateError: { table: "summary_points", error: { code: "XX000" } },
    });
    await promise;
    expect(log.some(isStepsDone)).toBe(false);
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: messages.REASON_SAVE_FAILED,
      failure_code: "error",
    });
    expect(entries().find((e) => e.event === "job_save_failed")).toEqual({
      event: "job_save_failed",
      userId: USER,
      documentId: DOCUMENT,
      jobId: JOB,
      step: "grounding",
    });
  });

  it("the job stopped running meanwhile (marked stale) → no append, left alone", async () => {
    const { promise, log } = setupFive({ groundingCurrent: { status: "failed", steps_done: [] } });
    await promise;
    expect(log.some(isStepsDone)).toBe(false);
    // Only queued → running; no final write.
    expect(updates(log)).toEqual([expect.objectContaining({ status: "running" })]);
  });

  it("its own time guard: runs with < 90 s but >= 5 s left; fails time_budget with < 5 s", async () => {
    expect(MIN_TIME_FOR_GROUNDING_MS).toBe(5_000);
    const done = ["summaries", "key_concepts", "flashcards", "quiz"];
    const enough = setupFive(
      { current: { status: "running", steps_done: done } },
      FUNCTION_BUDGET_MS - MIN_TIME_FOR_GROUNDING_MS,
    );
    await enough.promise;
    expect(enough.log.some(isMaterial)).toBe(true);
    expect(updates(enough.log).at(-1)).toMatchObject({ status: "completed" });

    const short = setupFive(
      { current: { status: "running", steps_done: done } },
      FUNCTION_BUDGET_MS - 4_999,
    );
    await short.promise;
    expect(short.log.some(isMaterial)).toBe(false);
    expect(updates(short.log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: "tidsgrense – prøv igjen",
      failure_code: "time_budget",
    });
  });

  it("a pre-2.5 job (no grounding planned) never touches the verification columns", async () => {
    const { promise, log } = setupThree({ material: MATERIAL });
    await promise;
    expect(log.some(isMaterial)).toBe(false);
    expect(log.some(isStepsDone)).toBe(false);
    expect(updates(log).at(-1)).toMatchObject({ status: "completed" });
  });

  // ---- Review pass 1 (V1, V9) ----------------------------------------------

  const CLAUDE_DONE = ["summaries", "key_concepts", "flashcards", "quiz"];

  it("batches: one update per verdict group with all its ids; more than 100 ids are split into chunks of 100", async () => {
    const verified = Array.from({ length: 101 }, (_, i) => ({
      id: `p${i}`,
      text: "Normalisering deler opp tabeller.",
      source_pages: [1],
    }));
    const { promise, log } = setupFive({
      current: { status: "running", steps_done: CLAUDE_DONE },
      material: {
        summary_points: [
          ...verified,
          { id: "u1", text: "Kvantefysikk og sorte hull.", source_pages: [2] },
          { id: "u2", text: "Kvantefysikk og sorte hull.", source_pages: [2] },
          { id: "u3", text: "Kvantefysikk og sorte hull.", source_pages: [1, 2] },
          { id: "u4", text: "Kvantefysikk og sorte hull.", source_pages: [1, 2] },
        ],
      },
    });
    await promise;
    const writes = log.filter((c) => isMaterial(c) && c.op === "update");
    expect(
      writes.map((c) => [
        (c.values as { unverified_reason: string | null }).unverified_reason,
        c.filters.find(([m]) => m === "in")?.[2],
      ]),
    ).toEqual([
      [null, verified.slice(0, 100).map((row) => row.id)],
      [null, ["p100"]],
      [UNVERIFIED_2, ["u1", "u2"]],
      ["Innholdet samsvarer ikke tydelig med teksten på sidene 1 og 2.", ["u3", "u4"]],
    ]);
    expect(entries().find((e) => e.event === "grounding_flagged_share")).toMatchObject({
      total: 105,
      flagged: 4,
    });
    expect(updates(log).at(-1)).toMatchObject({ status: "completed" });
  });

  it("a Document read error at the grounding step → failed with the save reason (error)", async () => {
    const { promise, log } = setupFive({
      current: { status: "running", steps_done: CLAUDE_DONE },
      documentError: { code: "XX000" },
    });
    await promise;
    expect(log.some(isMaterial)).toBe(false);
    expect(log.some(isStepsDone)).toBe(false);
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: messages.REASON_SAVE_FAILED,
      failure_code: "error",
    });
    expect(entries().find((e) => e.event === "job_save_failed")).toEqual({
      event: "job_save_failed",
      userId: USER,
      documentId: DOCUMENT,
      jobId: JOB,
      step: "grounding",
    });
  });

  it("the Document was deleted before grounding → cancelled: no material, no append, no final write", async () => {
    const { promise, log } = setupFive({
      current: { status: "running", steps_done: CLAUDE_DONE },
      document: null,
    });
    await promise;
    expect(log.some(isMaterial)).toBe(false);
    expect(log.some(isStepsDone)).toBe(false);
    expect(updates(log)).toEqual([expect.objectContaining({ status: "running" })]);
    expect(entries().some((e) => e.event === "job_cancelled")).toBe(true);
  });

  it("the steps_done append matches no running row → cancelled, no final write", async () => {
    const { promise, log } = setupFive({
      current: { status: "running", steps_done: CLAUDE_DONE },
      markDone: [],
    });
    await promise;
    expect(log.filter(isStepsDone)).toHaveLength(1);
    expect(updates(log)).toEqual([expect.objectContaining({ status: "running" })]);
    expect(entries().some((e) => e.event === "job_cancelled")).toBe(true);
    expect(entries().some((e) => e.event === "grounding_flagged_share")).toBe(false);
  });

  it("a partial failure, then the retry: grounding resumes and re-grades only rows still pending", async () => {
    // Attempt 1: summary points and key concepts are written, the flashcard update fails.
    const first = setupFive({
      current: { status: "running", steps_done: CLAUDE_DONE },
      materialUpdateError: { table: "flashcards", error: { code: "XX000" } },
    });
    await first.promise;
    expect(
      first.log.filter((c) => isMaterial(c) && c.op === "update").map((c) => c.table),
      // Both flashcard groups are sent together (B3); the kind fails, questions never start.
    ).toEqual(["summary_points", "summary_points", "key_concepts", "flashcards", "flashcards"]);
    expect(first.log.some(isStepsDone)).toBe(false);
    expect(updates(first.log).at(-1)).toMatchObject({ status: "failed", failure_code: "error" });

    // Attempt 2 (the retry): the database now returns only the rows still
    // pending, i.e. the flashcards and the question.
    vi.mocked(console.info).mockClear();
    const second = setupFive({
      current: { status: "running", steps_done: CLAUDE_DONE },
      material: { flashcards: MATERIAL.flashcards, questions: MATERIAL.questions },
      // What attempt 1 wrote before the flashcard update failed.
      gradedBefore: {
        summary_points: [
          { id: "s1", status: "verified" },
          { id: "s2", status: "unverified" },
        ],
        key_concepts: [{ id: "k1", status: "verified" }],
      },
    });
    await second.promise;
    for (const read of second.log.filter((c) => isMaterial(c) && c.op === "select" && !isGroundedCount(c))) {
      expect(read.filters).toContainEqual(["eq", "verification_status", "pending"]);
    }
    const written = second.log
      .filter((c) => isMaterial(c) && c.op === "update")
      .flatMap((c) => c.filters.find(([m]) => m === "in")?.[2] as string[]);
    expect(written).toEqual(["f1", "f2", "q1"]);
    expect(second.log.filter(isStepsDone)).toHaveLength(1);
    // Story 7.3 (spec 7.3 §5.2, K5): the counts cover the rows attempt 1
    // graded too (6 checked, 2 flagged), not only the 3 re-graded now.
    expect(second.log.filter(isStepsDone)[0].values).toMatchObject({
      grounded_checked_count: 6,
      grounded_flagged_count: 2,
    });
    expect(entries().find((e) => e.event === "grounding_flagged_share")).toMatchObject({
      total: 6,
      flagged: 2,
    });
    expect(updates(second.log).at(-1)).toMatchObject({ status: "completed" });
  });

  it("a count error after the writes → failed with the save reason, steps_done not appended (Story 7.3)", async () => {
    const { promise, log } = setupFive({ countError: { table: "questions", error: { code: "XX000" } } });
    await promise;
    expect(log.some(isStepsDone)).toBe(false);
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: messages.REASON_SAVE_FAILED,
      failure_code: "error",
    });
  });

  it("a count with neither count nor error fails the job; it is never stored as 0 (Story 7.3 review, E3)", async () => {
    const { promise, log } = setupFive({ countMissing: "key_concepts" });
    await promise;
    expect(log.some(isStepsDone)).toBe(false);
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: messages.REASON_SAVE_FAILED,
      failure_code: "error",
    });
  });

  const storesCounts = (c: GenCall) =>
    c.table === "generation_jobs" &&
    c.op === "update" &&
    ("grounded_checked_count" in (c.values as object) || "grounded_flagged_count" in (c.values as object));

  it("grounding not planned: no counts are read or stored, so both stay NULL (Story 7.3 review, V8)", async () => {
    const { promise, log } = setupFive({ job: { ...FIVE_JOB, planned_steps: CLAUDE_DONE } });
    await promise;
    expect(log.some((c) => isMaterial(c) && isGroundedCount(c))).toBe(false);
    expect(log.some(storesCounts)).toBe(false);
    expect(updates(log).at(-1)).toMatchObject({ status: "completed" });
  });

  it("a re-run with grounding already done neither recounts nor overwrites the counts (Story 7.3 review, V8)", async () => {
    const { promise, log } = setupFive({
      current: { status: "running", steps_done: [...CLAUDE_DONE, "grounding"] },
    });
    await promise;
    expect(log.some(isMaterial)).toBe(false);
    expect(log.some(storesCounts)).toBe(false);
    expect(updates(log).at(-1)).toMatchObject({ status: "completed" });
  });
});

describe("runJob: edit conflicts (Story 5.1, AD-11)", () => {
  const BASELINE = "2026-11-25T10:00:00.000Z";
  const jobWith = (planned: string[], over: Record<string, unknown> = {}) => ({
    id: JOB,
    user_id: USER,
    document_id: DOCUMENT,
    status: "queued",
    detail_level: "standard",
    output_language: "nb",
    planned_steps: planned,
    edit_baseline_at: BASELINE,
    ...over,
  });
  const ALL = ["summaries", "key_concepts", "flashcards", "quiz", "grounding"];

  it("reads edit_baseline_at with the job", async () => {
    const { promise, log } = setupThree({ job: jobWith(["quiz", "grounding"]) });
    await promise;
    expect(log[0].columns).toContain("edit_baseline_at");
  });

  it("a [quiz, grounding] job pre-checks only quiz before its Claude call, then replaces it", async () => {
    const { promise, log, gen, genConcepts, genCards, genQuiz } = setupThree({
      job: jobWith(["quiz", "grounding"]),
    });
    await promise;
    const prechecks = log.filter(isPrecheck);
    expect(prechecks.map((c) => c.table)).toEqual(["questions"]);
    expect(prechecks[0].filters).toEqual([
      ["eq", "document_id", DOCUMENT],
      ["eq", "user_id", USER],
      ["gt", "edited_at", BASELINE],
    ]);
    expect(log.indexOf(prechecks[0])).toBeLessThan(log.findIndex((c) => c.op === "rpc"));
    expect(rpcKinds(log)).toEqual(["quiz"]);
    expect(genQuiz).toHaveBeenCalledTimes(1);
    for (const fn of [gen, genConcepts, genCards]) expect(fn).not.toHaveBeenCalled();
    expect(updates(log).at(-1)).toMatchObject({ status: "completed", failure_code: null });
  });

  it("an edit after the baseline is found before the call: no Claude call, nothing written, failed edit_conflict", async () => {
    const { promise, log, gen, genConcepts, genCards, genQuiz } = setupThree({
      job: jobWith(ALL),
      editedAfter: { flashcards: 1 },
    });
    await promise;
    // summaries and key_concepts run; flashcards stops before its call.
    expect(gen).toHaveBeenCalledTimes(1);
    expect(genConcepts).toHaveBeenCalledTimes(1);
    expect(genCards).not.toHaveBeenCalled();
    expect(genQuiz).not.toHaveBeenCalled();
    expect(rpcKinds(log)).toEqual(["summaries", "key_concepts"]);
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: messages.REASON_EDIT_CONFLICT,
      failure_code: "edit_conflict",
    });
    expect(logged().some((l) => JSON.parse(l).event === "job_edit_conflict")).toBe(true);
  });

  it("AS104 from replace_material (an edit during the call) → failed edit_conflict", async () => {
    const { promise, log, genQuiz } = setupThree({
      job: jobWith(["quiz", "grounding"]),
      rpcError: { code: "AS104", message: "replace_material: edited after the job was created" },
    });
    await promise;
    expect(genQuiz).toHaveBeenCalledTimes(1);
    expect(rpcKinds(log)).toEqual(["quiz"]);
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: messages.REASON_EDIT_CONFLICT,
      failure_code: "edit_conflict",
    });
  });

  it("any other replace_material error stays a save failure (error)", async () => {
    const { promise, log } = setupThree({
      job: jobWith(["quiz", "grounding"]),
      rpcError: { code: "22023" },
    });
    await promise;
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: messages.REASON_SAVE_FAILED,
      failure_code: "error",
    });
  });

  it("a failed pre-check read is logged and the step goes on (replace_material still guards)", async () => {
    const { promise, log, genQuiz } = setupThree({
      job: jobWith(["quiz", "grounding"]),
      precheckError: { code: "XX000" },
    });
    await promise;
    expect(genQuiz).toHaveBeenCalledTimes(1);
    expect(rpcKinds(log)).toEqual(["quiz"]);
    expect(logged().some((l) => JSON.parse(l).event === "job_edit_precheck_failed")).toBe(true);
    expect(updates(log).at(-1)).toMatchObject({ status: "completed" });
  });

  it("grounding is never pre-checked (it writes only the job's own, unedited rows)", async () => {
    const { promise, log } = setupThree({
      job: jobWith(["grounding"]),
      editedAfter: { summary_points: 3, key_concepts: 3, flashcards: 3, questions: 3 },
    });
    await promise;
    expect(log.filter(isPrecheck)).toEqual([]);
    expect(updates(log).at(-1)).toMatchObject({ status: "completed" });
  });

  it("the reason text is the spec's (section 5)", () => {
    expect(messages.REASON_EDIT_CONFLICT).toBe(
      "Noe av materiellet ble redigert mens det ble laget på nytt. Prøv igjen for å bekrefte.",
    );
  });
});
