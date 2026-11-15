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

const { runJob, FUNCTION_BUDGET_MS, MIN_TIME_FOR_STEP_MS } = await import(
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
  document?: { page_count: number | null } | null;
};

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
  return (call: GenCall): GenResponse => {
    if (call.op === "rpc") return { error: a.rpcError };
    if (call.table === "generation_jobs" && call.op === "select") {
      jobReads += 1;
      return { data: jobReads === 1 ? a.job : a.current };
    }
    if (call.table === "generation_jobs" && call.op === "update") {
      const values = call.values as { status?: string };
      if (values.status === "running") return { data: a.started };
      if (values.status === undefined) return { data: a.beat };
      finishes += 1;
      if (a.finishError && finishes === 1) return { error: a.finishError };
      return { data: [{ id: JOB }] };
    }
    if (call.table === "document_pages") return { data: a.pages };
    if (call.table === "documents") return { data: a.document };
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

  it("a planned step this code cannot run (grounding) → failed (error), nothing written for it", async () => {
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
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: messages.REASON_GENERIC,
      failure_code: "error",
    });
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

  it("a planned step with no runner logs job_step_unsupported with ids and the step", async () => {
    const { promise } = setup({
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
    const entry = logged()
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .find((e) => e.event === "job_step_unsupported");
    expect(entry).toEqual({
      event: "job_step_unsupported",
      userId: USER,
      documentId: DOCUMENT,
      jobId: JOB,
      step: "grounding",
    });
  });
});
