import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { generateSummaries } from "@/lib/ai";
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

const { runJob, FUNCTION_BUDGET_MS } = await import("@/features/generation/runner");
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
  started?: { id: string }[];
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
    },
    started: [{ id: JOB }],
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
  return (call: GenCall): GenResponse => {
    if (call.op === "rpc") return { error: a.rpcError };
    if (call.table === "generation_jobs" && call.op === "select") return { data: a.job };
    if (call.table === "generation_jobs" && call.op === "update") {
      const values = call.values as { status: string };
      if (values.status === "running") return { data: a.started };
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
  elapsedMs = 0,
) {
  const fake = fakeGenerationClient({ user: null, respond: respond(answers) });
  const gen = vi.fn<Generate>(
    generate ?? (async () => ({ ok: true, rows: ROWS, usage: USAGE })),
  );
  const promise = runJob(JOB, {
    startedAt: T0,
    db: fake.client,
    generate: gen,
    now: () => T0 + elapsedMs,
  });
  return { promise, log: fake.log, gen };
}

function updates(log: GenCall[]) {
  return log
    .filter((c) => c.table === "generation_jobs" && c.op === "update")
    .map((c) => c.values as Record<string, unknown>);
}

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("runJob: success", () => {
  it("queued → running → summaries → replace_material → completed", async () => {
    const { promise, log, gen } = setup();
    await promise;
    expect(genSteps(log)).toEqual([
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
    expect(log[2].filters).toEqual([
      ["eq", "document_id", DOCUMENT],
      ["eq", "user_id", USER],
    ]);
    expect(log[4].values).toEqual({ job_id: JOB, kind: "summaries", rows: ROWS });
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
  it("does not start the call with less than 90 s left", async () => {
    const { promise, log, gen } = setup({}, undefined, FUNCTION_BUDGET_MS - 89_000);
    await promise;
    expect(gen).not.toHaveBeenCalled();
    expect(updates(log).at(-1)).toMatchObject({
      status: "failed",
      failure_reason: "tidsgrense – prøv igjen",
    });
  });

  it("starts the call with exactly 90 s left", async () => {
    const { promise, gen } = setup({}, undefined, FUNCTION_BUDGET_MS - 90_000);
    await promise;
    expect(gen).toHaveBeenCalledTimes(1);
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
