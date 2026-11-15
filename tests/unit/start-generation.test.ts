import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakeGenerationClient,
  genSteps,
  type GenCall,
  type GenResponse,
} from "../helpers/fake-generation-client";

// startGenerationWith (features/generation/start.ts) and the startGeneration
// Server Action, with a fake client: the order of the checks (input → user
// → notice → Document → stale jobs → daily cap → settings → job → after),
// every refusal message, stale marking and the cap boundary at Oslo
// midnight. The real database is covered by tests/isolation/generation.test.ts.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/features/generation/runner", () => ({ runJob: vi.fn(async () => {}) }));

const { revalidatePath } = await import("next/cache");
const { after } = await import("next/server");
const { createClient } = await import("@/lib/supabase/server");
const { runJob } = await import("@/features/generation/runner");
const { formState } = await import("@/features/generation/form-state");
const { startGenerationWith } = await import("@/features/generation/start");
const { startGeneration } = await import("@/features/generation/actions");
const { DAILY_JOB_CAP, osloDayStart, isStaleJob } = await import(
  "@/features/generation/cap"
);
const messages = await import("@/features/generation/messages");
const { GENERATION_STEPS } = await import("@/features/generation/steps");
const { MESSAGE_NOTICE_REQUIRED } = await import("@/features/account");

const USER = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const DOCUMENT = "0b5f8a8e-3c1d-4e2f-9a6b-7c8d9e0f1a2b";
const JOB = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const NOW = new Date("2026-11-12T10:00:00.000Z");
const SETTINGS = { detailLevel: "standard", outputLanguage: "nb" };

type Answers = {
  ack?: string | null;
  document?: { id: string; status: string } | null;
  stale?: { id: string }[];
  countToday?: number;
  insertError?: { code: string } | null;
};

function respond(answers: Answers = {}) {
  const a = {
    ack: "2026-11-01T10:00:00.000Z",
    document: { id: DOCUMENT, status: "ready" },
    stale: [],
    countToday: 0,
    insertError: null,
    ...answers,
  };
  return (call: GenCall): GenResponse => {
    if (call.table === "profiles") {
      return { data: { processing_notice_ack_at: a.ack } };
    }
    if (call.table === "documents" && call.op === "select") {
      return { data: a.document };
    }
    if (call.table === "documents" && call.op === "update") {
      return { data: [{ id: DOCUMENT }] };
    }
    if (call.table === "generation_jobs" && call.op === "update") {
      return { data: a.stale };
    }
    if (call.table === "generation_jobs" && call.op === "select") {
      return { data: null, count: a.countToday };
    }
    if (call.table === "generation_jobs" && call.op === "insert") {
      return a.insertError ? { error: a.insertError } : { data: { id: JOB } };
    }
    return { data: null };
  };
}

function run(answers: Answers = {}, input: Record<string, unknown> = {}, user?: string | null) {
  const fake = fakeGenerationClient({ user: user === undefined ? USER : user, respond: respond(answers) });
  const schedule = vi.fn();
  const result = startGenerationWith(
    fake.client,
    { documentId: DOCUMENT, settings: SETTINGS, ...input },
    { now: NOW, schedule },
  );
  return { result, log: fake.log, schedule };
}

const TEST_AI_KEY = "sk-ant-test-key-0123456789";
const TEST_SECRET_KEY = "sb_secret_test0123456789";
const savedEnv = { ...process.env };

beforeEach(() => {
  vi.mocked(revalidatePath).mockClear();
  vi.mocked(after).mockClear();
  vi.mocked(runJob).mockClear();
  process.env.ANTHROPIC_API_KEY = TEST_AI_KEY;
  process.env.SUPABASE_SECRET_KEY = TEST_SECRET_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://example.supabase.co";
});

afterEach(() => {
  process.env = { ...savedEnv };
});

describe("startGenerationWith", () => {
  it("runs the steps in order and schedules the job", async () => {
    const { result, log, schedule } = run();
    expect(await result).toEqual({ ok: true, data: { jobId: JOB } });
    expect(genSteps(log)).toEqual([
      "select profiles",
      "select documents",
      "update generation_jobs",
      "select generation_jobs",
      "update documents",
      "insert generation_jobs",
    ]);
    expect(schedule).toHaveBeenCalledWith(JOB);
    // Settings saved on the Document and copied onto the job.
    expect(log[4].values).toEqual({ detail_level: "standard", output_language: "nb" });
    expect(log[5].values).toEqual({
      user_id: USER,
      document_id: DOCUMENT,
      detail_level: "standard",
      output_language: "nb",
      // Story 2.3: the planned steps frozen on the row (quiz since Story 2.4,
      // grounding since Story 2.5).
      planned_steps: ["summaries", "key_concepts", "flashcards", "quiz", "grounding"],
    });
  });

  it("sends GENERATION_STEPS as planned_steps (a copy, not the constant)", async () => {
    const { result, log } = run();
    await result;
    const planned = (log[5].values as { planned_steps: string[] }).planned_steps;
    expect(planned).toEqual([...GENERATION_STEPS]);
    expect(planned).not.toBe(GENERATION_STEPS);
  });

  it("refuses without server config, before anything is written; no key values logged", async () => {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "info").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      for (const name of ["ANTHROPIC_API_KEY", "SUPABASE_SECRET_KEY"]) {
        const saved = { ...process.env };
        delete process.env[name];
        const { result, log, schedule } = run();
        expect(await result).toEqual({ ok: false, error: messages.REASON_CONFIG });
        expect(log.every((c) => c.op === "select")).toBe(true);
        expect(schedule).not.toHaveBeenCalled();
        process.env = saved;
      }
      expect(logs.some((l) => l.includes("generation_config_missing"))).toBe(true);
      for (const line of logs) {
        expect(line).not.toContain(TEST_AI_KEY);
        expect(line).not.toContain(TEST_SECRET_KEY);
      }
    } finally {
      spy.mockRestore();
    }
  });

  it("marks only the caller's queued/running jobs with a heartbeat older than 6 min as failed", async () => {
    const { result, log } = run({ stale: [{ id: "old-job" }] });
    expect((await result).ok).toBe(true);
    const stale = log[2];
    expect(stale.values).toMatchObject({
      status: "failed",
      failure_reason: messages.REASON_STALE,
      // Story 2.3: a stale job counts against the retry limit.
      failure_code: "stale",
    });
    expect(stale.filters).toEqual([
      ["eq", "user_id", USER],
      ["in", "status", ["queued", "running"]],
      ["lt", "heartbeat_at", "2026-11-12T09:54:00.000Z"],
    ]);
  });

  it("counts today's jobs from Oslo midnight", async () => {
    const { result, log } = run();
    await result;
    const count = log[3];
    expect(count.head).toBe(true);
    expect(count.filters).toEqual([
      ["eq", "user_id", USER],
      ["gte", "created_at", "2026-11-11T23:00:00.000Z"],
    ]);
  });

  it("refuses at the daily cap, before anything is written", async () => {
    const { result, log, schedule } = run({ countToday: DAILY_JOB_CAP });
    expect(await result).toEqual({ ok: false, error: messages.MESSAGE_DAILY_CAP });
    expect(messages.MESSAGE_DAILY_CAP).toBe(
      "Du har nådd grensen på 20 genereringer i dag. Prøv igjen i morgen.",
    );
    expect(genSteps(log)).not.toContain("insert generation_jobs");
    expect(genSteps(log)).not.toContain("update documents");
    expect(schedule).not.toHaveBeenCalled();
  });

  it("allows the 20th job (19 so far)", async () => {
    const { result } = run({ countToday: DAILY_JOB_CAP - 1 });
    expect((await result).ok).toBe(true);
  });

  it("refuses a second active job (unique index)", async () => {
    const { result, schedule } = run({ insertError: { code: "23505" } });
    expect(await result).toEqual({
      ok: false,
      error: "Studiemateriell lages allerede for dette dokumentet.",
    });
    expect(schedule).not.toHaveBeenCalled();
  });

  it("refuses a Document that is not ready", async () => {
    for (const status of ["extracting", "unsupported_scanned", "extraction_failed"]) {
      const { result, log } = run({ document: { id: DOCUMENT, status } });
      expect(await result).toEqual({ ok: false, error: "Dokumentet er ikke klart ennå." });
      expect(genSteps(log)).toEqual(["select profiles", "select documents"]);
    }
  });

  it("refuses a foreign or unknown Document; nothing written", async () => {
    const { result, log } = run({ document: null });
    expect(await result).toEqual({ ok: false, error: "Fant ikke dokumentet." });
    expect(log.every((c) => c.op === "select")).toBe(true);
  });

  it("refuses a malformed id before any call", async () => {
    const { result, log } = run({}, { documentId: "nope" });
    expect(await result).toEqual({ ok: false, error: "Fant ikke dokumentet." });
    expect(log).toEqual([]);
  });

  it("refuses invalid settings", async () => {
    const { result, log } = run({}, { settings: { detailLevel: "lang", outputLanguage: "nb" } });
    expect(await result).toEqual({ ok: false, error: messages.MESSAGE_GENERIC });
    expect(log).toEqual([]);
  });

  it("refuses without the Processing Notice", async () => {
    const { result, log } = run({ ack: null });
    expect(await result).toEqual({ ok: false, error: MESSAGE_NOTICE_REQUIRED });
    expect(genSteps(log)).toEqual(["select profiles"]);
  });

  it("refuses without a session", async () => {
    const { result, log } = run({}, {}, null);
    expect(await result).toEqual({ ok: false, error: messages.MESSAGE_SESSION_GONE });
    expect(log).toEqual([]);
  });

  it("maps a database error to the generic message", async () => {
    const fake = fakeGenerationClient({
      user: USER,
      respond: (call) =>
        call.table === "profiles"
          ? { data: { processing_notice_ack_at: "2026-11-01T10:00:00Z" } }
          : { error: { code: "XX000" } },
    });
    expect(
      await startGenerationWith(
        fake.client,
        { documentId: DOCUMENT, settings: SETTINGS },
        { now: NOW, schedule: vi.fn() },
      ),
    ).toEqual({ ok: false, error: messages.MESSAGE_GENERIC });
  });
});

describe("osloDayStart (cap boundary)", () => {
  const cases: [string, string][] = [
    // Winter time (UTC+1).
    ["2026-11-12T10:00:00.000Z", "2026-11-11T23:00:00.000Z"],
    // 00:30 in Oslo is already the new day.
    ["2026-11-11T23:30:00.000Z", "2026-11-11T23:00:00.000Z"],
    // 23:59 in Oslo is still the old day.
    ["2026-11-11T22:59:59.000Z", "2026-11-10T23:00:00.000Z"],
    // Exactly midnight in Oslo.
    ["2026-11-11T23:00:00.000Z", "2026-11-11T23:00:00.000Z"],
    // Summer time (UTC+2).
    ["2026-07-01T12:00:00.000Z", "2026-06-30T22:00:00.000Z"],
    ["2026-06-30T22:30:00.000Z", "2026-06-30T22:00:00.000Z"],
    // Days with a clock change.
    ["2026-03-29T10:00:00.000Z", "2026-03-28T23:00:00.000Z"],
    ["2026-10-25T10:00:00.000Z", "2026-10-24T22:00:00.000Z"],
  ];
  for (const [now, start] of cases) {
    it(`${now} → ${start}`, () => {
      expect(osloDayStart(new Date(now)).toISOString()).toBe(start);
    });
  }
});

describe("isStaleJob", () => {
  it("is stale only for queued/running jobs with a heartbeat older than 6 min", () => {
    const at = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
    expect(isStaleJob({ status: "running", heartbeat_at: at(7) }, NOW)).toBe(true);
    expect(isStaleJob({ status: "queued", heartbeat_at: at(7) }, NOW)).toBe(true);
    expect(isStaleJob({ status: "running", heartbeat_at: at(5) }, NOW)).toBe(false);
    expect(isStaleJob({ status: "failed", heartbeat_at: at(60) }, NOW)).toBe(false);
  });
});

describe("startGeneration (Server Action)", () => {
  it("schedules the runner with after() and revalidates the Document page", async () => {
    const fake = fakeGenerationClient({ user: USER, respond: respond() });
    vi.mocked(createClient).mockResolvedValue(
      fake.client as unknown as Awaited<ReturnType<typeof createClient>>,
    );
    const result = await startGeneration(DOCUMENT, {
      detailLevel: "kort",
      outputLanguage: "en",
    });
    expect(result).toEqual({ ok: true, data: { jobId: JOB } });
    expect(after).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalledWith(`/documents/${DOCUMENT}`);
    // The after() callback runs the job with the request's start time.
    expect(runJob).not.toHaveBeenCalled();
    const callback = vi.mocked(after).mock.calls[0][0] as () => Promise<void>;
    await callback();
    expect(runJob).toHaveBeenCalledTimes(1);
    expect(runJob).toHaveBeenCalledWith(JOB, { startedAt: expect.any(Number) });
    const { startedAt } = vi.mocked(runJob).mock.calls[0][1];
    expect(Math.abs(Date.now() - startedAt)).toBeLessThan(10_000);
  });

  it("never throws", async () => {
    vi.mocked(createClient).mockRejectedValue(new Error("no cookies"));
    expect(await startGeneration(DOCUMENT, { detailLevel: "kort", outputLanguage: "en" })).toEqual({
      ok: false,
      error: messages.MESSAGE_GENERIC,
    });
    expect(after).not.toHaveBeenCalled();
  });
});

describe("formState (Document page)", () => {
  const doc = (over: Record<string, string | null> = {}) => ({
    status: "ready",
    detail_level: null,
    output_language: null,
    detected_language: null,
    ...over,
  });
  const job = (status: string, minutesAgo: number) => ({
    status,
    heartbeat_at: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(),
  });

  it("defaults to standard and Norwegian", () => {
    expect(formState(doc(), null, NOW)).toEqual({
      showForm: true,
      staleJob: false,
      detailLevel: "standard",
      outputLanguage: "nb",
    });
  });

  it("the saved output_language wins, else detected_language, else nb", () => {
    expect(
      formState(doc({ output_language: "nb", detected_language: "en" }), null, NOW)
        .outputLanguage,
    ).toBe("nb");
    expect(formState(doc({ detected_language: "en" }), null, NOW).outputLanguage).toBe("en");
    expect(formState(doc({ output_language: "en" }), null, NOW).outputLanguage).toBe("en");
  });

  it("keeps a saved Detail Level", () => {
    expect(formState(doc({ detail_level: "detaljert" }), null, NOW).detailLevel).toBe(
      "detaljert",
    );
    expect(formState(doc({ detail_level: "kort" }), null, NOW).detailLevel).toBe("kort");
  });

  it("hides the form while a non-stale job is queued or running", () => {
    expect(formState(doc(), job("queued", 1), NOW).showForm).toBe(false);
    expect(formState(doc(), job("running", 5), NOW).showForm).toBe(false);
  });

  it("shows the form after a finished or stale job; stale is flagged", () => {
    expect(formState(doc(), job("completed", 1), NOW).showForm).toBe(true);
    expect(formState(doc(), job("failed", 1), NOW).showForm).toBe(true);
    expect(formState(doc(), job("running", 7), NOW)).toMatchObject({
      showForm: true,
      staleJob: true,
    });
  });

  it("never shows the form for a Document that is not ready", () => {
    expect(formState(doc({ status: "extracting" }), null, NOW).showForm).toBe(false);
  });
});
