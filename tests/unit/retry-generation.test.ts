import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakeGenerationClient,
  genSteps,
  type GenCall,
  type GenResponse,
} from "../helpers/fake-generation-client";

// retryGenerationWith (features/generation/retry.ts) and the retryGeneration
// Server Action, with a fake client: the order of the checks (input → user
// → notice → server config → RPC → after), the Norwegian message for each
// RPC error, the after() callback and that no key reaches the logs. The real
// RPC is covered by tests/isolation/generation.test.ts.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/features/generation/runner", () => ({ runJob: vi.fn(async () => {}) }));

const { revalidatePath } = await import("next/cache");
const { after } = await import("next/server");
const { createClient } = await import("@/lib/supabase/server");
const { runJob } = await import("@/features/generation/runner");
const { retryGenerationWith } = await import("@/features/generation/retry");
const { retryGeneration } = await import("@/features/generation/actions");
const messages = await import("@/features/generation/messages");
const { MESSAGE_NOTICE_REQUIRED } = await import("@/features/account");

const USER = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const DOCUMENT = "0b5f8a8e-3c1d-4e2f-9a6b-7c8d9e0f1a2b";
const JOB = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

type Answers = { ack?: string | null; rpcError?: { code: string } | null };

function respond(answers: Answers = {}) {
  const a = { ack: "2026-11-01T10:00:00.000Z", rpcError: null, ...answers };
  return (call: GenCall): GenResponse => {
    if (call.table === "profiles") return { data: { processing_notice_ack_at: a.ack } };
    if (call.op === "rpc") return a.rpcError ? { error: a.rpcError } : { data: null };
    if (call.table === "generation_jobs" && call.op === "select") {
      return { data: { document_id: DOCUMENT } };
    }
    return { data: null };
  };
}

function run(answers: Answers = {}, jobId: unknown = JOB, user: string | null = USER) {
  const fake = fakeGenerationClient({ user, respond: respond(answers) });
  const schedule = vi.fn();
  const result = retryGenerationWith(fake.client, { jobId }, { schedule });
  return { result, log: fake.log, schedule };
}

const TEST_AI_KEY = "sk-ant-test-key-0123456789";
const TEST_SECRET_KEY = "sb_secret_test0123456789";
const savedEnv = { ...process.env };
let logs: string[] = [];

beforeEach(() => {
  vi.mocked(revalidatePath).mockClear();
  vi.mocked(after).mockClear();
  vi.mocked(runJob).mockClear();
  process.env.ANTHROPIC_API_KEY = TEST_AI_KEY;
  process.env.SUPABASE_SECRET_KEY = TEST_SECRET_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://example.supabase.co";
  logs = [];
  vi.spyOn(console, "info").mockImplementation((line: unknown) => {
    logs.push(String(line));
  });
});

afterEach(() => {
  process.env = { ...savedEnv };
  vi.restoreAllMocks();
  for (const line of logs) {
    expect(line).not.toContain(TEST_AI_KEY);
    expect(line).not.toContain(TEST_SECRET_KEY);
  }
});

describe("retryGenerationWith", () => {
  it("checks, calls the RPC for the job, then schedules the same job", async () => {
    const { result, log, schedule } = run();
    expect(await result).toEqual({ ok: true, data: { jobId: JOB, documentId: DOCUMENT } });
    expect(genSteps(log)).toEqual([
      "select profiles",
      "rpc retry_generation_job",
      "select generation_jobs",
    ]);
    // Story 5.1: the new signature (p_job_id, p_confirm).
    expect(log[1].values).toEqual({ p_job_id: JOB, p_confirm: false });
    expect(schedule).toHaveBeenCalledWith(JOB);
    // No new row: nothing is inserted.
    expect(log.some((c) => c.op === "insert")).toBe(false);
    expect(logs.some((l) => JSON.parse(l).event === "job_retried")).toBe(true);
  });

  it("a failed Document lookup after the RPC still succeeds and logs ids only", async () => {
    const fake = fakeGenerationClient({
      user: USER,
      respond: (call) => {
        if (call.table === "profiles") {
          return { data: { processing_notice_ack_at: "2026-11-01T10:00:00Z" } };
        }
        if (call.op === "rpc") return { data: null };
        return { error: { code: "XX000" } };
      },
    });
    const schedule = vi.fn();
    expect(await retryGenerationWith(fake.client, { jobId: JOB }, { schedule })).toEqual({
      ok: true,
      data: { jobId: JOB, documentId: null },
    });
    expect(schedule).toHaveBeenCalledWith(JOB);
    const entry = logs.map((l) => JSON.parse(l)).find(
      (e) => e.event === "job_retry_document_lookup_failed",
    );
    expect(entry).toEqual({
      event: "job_retry_document_lookup_failed",
      userId: USER,
      jobId: JOB,
    });
  });

  it("Story 2.3: never writes retry_count, failure_code or planned_steps itself; the RPC decides", async () => {
    // Whether a retry counts (not for failure_code = time_budget) is decided
    // in retry_generation_job; the isolation tests cover it on dev.
    const { result, log } = run();
    expect((await result).ok).toBe(true);
    expect(log.filter((c) => c.op === "update" || c.op === "insert")).toEqual([]);
    expect(log.filter((c) => c.op === "rpc").map((c) => c.values)).toEqual([
      { p_job_id: JOB, p_confirm: false },
    ]);
  });

  it("Story 2.3: a completed job (no 'continue') is refused with AS102's text", async () => {
    const { result, schedule } = run({ rpcError: { code: "AS102" } });
    expect(await result).toEqual({
      ok: false,
      error: "Denne genereringen kan ikke prøves på nytt.",
    });
    expect(schedule).not.toHaveBeenCalled();
  });

  const refusals: [string, string][] = [
    ["P0002", "Fant ikke genereringen."],
    ["AS101", "Dokumentet er ikke klart ennå."],
    ["AS102", "Denne genereringen kan ikke prøves på nytt."],
    ["AS103", "Du har prøvd denne genereringen 3 ganger. Start en ny med «Lag studiemateriell»."],
    // Story 5.1 review H1: the 5 confirmed retries after an edit conflict are used up.
    [
      "AS106",
      "Materiellet ble redigert for mange ganger mens det ble laget på nytt. Bruk «Lag på nytt» for å starte en ny generering.",
    ],
    ["23505", "Studiemateriell lages allerede for dette dokumentet."],
    ["XX000", messages.MESSAGE_GENERIC],
  ];
  for (const [code, message] of refusals) {
    it(`RPC error ${code} → "${message}", nothing scheduled`, async () => {
      const { result, schedule } = run({ rpcError: { code } });
      expect(await result).toEqual({ ok: false, error: message });
      expect(schedule).not.toHaveBeenCalled();
    });
  }

  it("refuses a malformed id before any call", async () => {
    const { result, log } = run({}, "nope");
    expect(await result).toEqual({ ok: false, error: messages.MESSAGE_JOB_NOT_FOUND });
    expect(log).toEqual([]);
  });

  it("refuses without a session", async () => {
    const { result, log } = run({}, JOB, null);
    expect(await result).toEqual({ ok: false, error: "Du må logge inn på nytt." });
    expect(log).toEqual([]);
  });

  it("refuses without the Processing Notice", async () => {
    const { result, log } = run({ ack: null });
    expect(await result).toEqual({ ok: false, error: MESSAGE_NOTICE_REQUIRED });
    expect(genSteps(log)).toEqual(["select profiles"]);
  });

  it("refuses without server config, before the RPC", async () => {
    for (const name of ["ANTHROPIC_API_KEY", "SUPABASE_SECRET_KEY"]) {
      const saved = { ...process.env };
      delete process.env[name];
      const { result, log, schedule } = run();
      expect(await result).toEqual({ ok: false, error: messages.REASON_CONFIG });
      expect(genSteps(log)).toEqual(["select profiles"]);
      expect(schedule).not.toHaveBeenCalled();
      process.env = saved;
    }
    expect(logs.some((l) => l.includes("generation_config_missing"))).toBe(true);
  });

  it("the messages match the matrix", () => {
    expect(messages.MESSAGE_JOB_NOT_FOUND).toBe("Fant ikke genereringen.");
    expect(messages.MESSAGE_NOT_RETRYABLE).toBe("Denne genereringen kan ikke prøves på nytt.");
    expect(messages.MESSAGE_STARTED).toBe("Du kan gå videre, vi jobber i bakgrunnen.");
    expect(messages.MESSAGE_REALTIME_DOWN).toBe(
      "Vi får ikke oppdatert fremdriften automatisk. Last siden på nytt.",
    );
    expect(messages.REASON_STALE).toBe("tidsgrense – prøv igjen");
  });
});

describe("retryGeneration (Server Action)", () => {
  it("schedules the runner with after() and revalidates the Document page", async () => {
    const fake = fakeGenerationClient({ user: USER, respond: respond() });
    vi.mocked(createClient).mockResolvedValue(
      fake.client as unknown as Awaited<ReturnType<typeof createClient>>,
    );
    expect(await retryGeneration(JOB)).toEqual({ ok: true, data: { jobId: JOB } });
    expect(after).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalledWith(`/documents/${DOCUMENT}`);
    expect(runJob).not.toHaveBeenCalled();
    const callback = vi.mocked(after).mock.calls[0][0] as () => Promise<void>;
    await callback();
    expect(runJob).toHaveBeenCalledWith(JOB, { startedAt: expect.any(Number) });
    const { startedAt } = vi.mocked(runJob).mock.calls[0][1];
    expect(Math.abs(Date.now() - startedAt)).toBeLessThan(10_000);
  });

  it("a throwing revalidatePath still returns ok; the job stays scheduled", async () => {
    const fake = fakeGenerationClient({ user: USER, respond: respond() });
    vi.mocked(createClient).mockResolvedValue(
      fake.client as unknown as Awaited<ReturnType<typeof createClient>>,
    );
    vi.mocked(revalidatePath).mockImplementationOnce(() => {
      throw new Error("no static generation store");
    });
    expect(await retryGeneration(JOB)).toEqual({ ok: true, data: { jobId: JOB } });
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("a refusal schedules nothing and does not revalidate", async () => {
    const fake = fakeGenerationClient({ user: USER, respond: respond({ rpcError: { code: "AS102" } }) });
    vi.mocked(createClient).mockResolvedValue(
      fake.client as unknown as Awaited<ReturnType<typeof createClient>>,
    );
    expect(await retryGeneration(JOB)).toEqual({
      ok: false,
      error: messages.MESSAGE_NOT_RETRYABLE,
    });
    expect(after).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("never throws", async () => {
    vi.mocked(createClient).mockRejectedValue(new Error("no cookies"));
    expect(await retryGeneration(JOB)).toEqual({ ok: false, error: messages.MESSAGE_GENERIC });
    expect(after).not.toHaveBeenCalled();
  });
});

describe("retry after an edit conflict (Story 5.1, AS105)", () => {
  const TABLE_COUNTS: Record<string, number> = {
    summary_points: 5,
    key_concepts: 1,
    flashcards: 2,
    questions: 0,
  };

  /** retry_generation_job answers AS105 unless p_confirm is true. */
  function conflictRespond(
    over: { counts?: Record<string, number>; countError?: string; confirmedError?: string } = {},
  ) {
    const counts = { ...TABLE_COUNTS, ...over.counts };
    return (call: GenCall): GenResponse => {
      if (call.table === "profiles") {
        return { data: { processing_notice_ack_at: "2026-11-01T10:00:00Z" } };
      }
      if (call.op === "rpc") {
        const { p_confirm } = call.values as { p_confirm: boolean };
        if (!p_confirm) return { error: { code: "AS105" } };
        return over.confirmedError ? { error: { code: over.confirmedError } } : { data: null };
      }
      if (call.table === "generation_jobs") {
        return {
          data: {
            document_id: DOCUMENT,
            planned_steps: ["summaries", "key_concepts", "flashcards", "quiz", "grounding"],
            // summaries were written before the conflict.
            steps_done: ["summaries"],
          },
        };
      }
      if (call.table in counts) {
        if (over.countError === call.table) return { error: { code: "XX000" } };
        return { data: null, count: counts[call.table] };
      }
      return { data: null };
    };
  }

  function runConflict(
    over: Parameters<typeof conflictRespond>[0] = {},
    confirm?: boolean,
  ) {
    const fake = fakeGenerationClient({ user: USER, respond: conflictRespond(over) });
    const schedule = vi.fn();
    const result = retryGenerationWith(fake.client, { jobId: JOB, confirm }, { schedule });
    return { result, log: fake.log, schedule };
  }

  it("without confirmation: ConfirmationNeeded with the edited items of the remaining kinds; nothing scheduled", async () => {
    const { result, log, schedule } = runConflict();
    // key_concepts 1 + flashcards 2 + questions 0; summaries (done) not counted.
    expect(await result).toEqual({ ok: false, needsConfirmation: true, editedCount: 3 });
    expect(schedule).not.toHaveBeenCalled();
    const countCalls = log.filter((c) => c.head);
    expect(countCalls.map((c) => c.table).sort()).toEqual(["flashcards", "key_concepts", "questions"]);
    for (const call of countCalls) {
      expect(call.filters).toEqual([
        ["eq", "document_id", DOCUMENT],
        ["eq", "edited_by_user", true],
      ]);
    }
    // One RPC call only, never with confirmation.
    expect(log.filter((c) => c.op === "rpc").map((c) => c.values)).toEqual([
      { p_job_id: JOB, p_confirm: false },
    ]);
    expect(logs.some((l) => JSON.parse(l).event === "job_retry_needs_confirmation")).toBe(true);
  });

  it("with confirmation: p_confirm true, the job is scheduled", async () => {
    const { result, log, schedule } = runConflict({}, true);
    expect(await result).toEqual({ ok: true, data: { jobId: JOB, documentId: DOCUMENT } });
    expect(log.filter((c) => c.op === "rpc").map((c) => c.values)).toEqual([
      { p_job_id: JOB, p_confirm: true },
    ]);
    expect(schedule).toHaveBeenCalledWith(JOB);
  });

  it("N = 0 (the edited items are gone): no dialog, the retry goes ahead confirmed (decision 16)", async () => {
    const { result, log, schedule } = runConflict({ counts: { key_concepts: 0, flashcards: 0 } });
    expect(await result).toEqual({ ok: true, data: { jobId: JOB, documentId: DOCUMENT } });
    expect(log.filter((c) => c.op === "rpc").map((c) => c.values)).toEqual([
      { p_job_id: JOB, p_confirm: false },
      { p_job_id: JOB, p_confirm: true },
    ]);
    expect(schedule).toHaveBeenCalledWith(JOB);
  });

  it("a failed count read is the generic message; nothing scheduled", async () => {
    const { result, schedule } = runConflict({ countError: "flashcards" });
    expect(await result).toEqual({ ok: false, error: messages.MESSAGE_GENERIC });
    expect(schedule).not.toHaveBeenCalled();
  });

  it("the confirmed retry's own refusal keeps its message", async () => {
    const { result, schedule } = runConflict(
      { counts: { key_concepts: 0, flashcards: 0 }, confirmedError: "AS101" },
    );
    expect(await result).toEqual({ ok: false, error: messages.MESSAGE_NOT_READY });
    expect(schedule).not.toHaveBeenCalled();
  });

  it("review H1: AS106 (with or without confirmation) is the limit text; no count, no second call, nothing scheduled", async () => {
    for (const confirm of [undefined, true]) {
      const fake = fakeGenerationClient({
        user: USER,
        respond: (call) =>
          call.table === "profiles"
            ? { data: { processing_notice_ack_at: "2026-11-01T10:00:00Z" } }
            : call.op === "rpc"
              ? { error: { code: "AS106" } }
              : { data: null },
      });
      const schedule = vi.fn();
      expect(await retryGenerationWith(fake.client, { jobId: JOB, confirm }, { schedule })).toEqual({
        ok: false,
        error: messages.MESSAGE_CONFLICT_RETRY_LIMIT,
      });
      expect(fake.log.filter((c) => c.op === "rpc")).toHaveLength(1);
      expect(fake.log.filter((c) => c.head)).toEqual([]);
      expect(schedule).not.toHaveBeenCalled();
    }
  });

  it("refuses a confirm flag that is not a boolean, before any call", async () => {
    const fake = fakeGenerationClient({ user: USER, respond: conflictRespond() });
    expect(
      await retryGenerationWith(fake.client, { jobId: JOB, confirm: "yes" }, { schedule: vi.fn() }),
    ).toEqual({ ok: false, error: messages.MESSAGE_GENERIC });
    expect(fake.log).toEqual([]);
  });

  it("retryGeneration (action): ConfirmationNeeded schedules nothing; confirmed schedules and revalidates", async () => {
    const fake = fakeGenerationClient({ user: USER, respond: conflictRespond() });
    vi.mocked(createClient).mockResolvedValue(
      fake.client as unknown as Awaited<ReturnType<typeof createClient>>,
    );
    expect(await retryGeneration(JOB)).toEqual({
      ok: false,
      needsConfirmation: true,
      editedCount: 3,
    });
    expect(after).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(await retryGeneration(JOB, true)).toEqual({ ok: true, data: { jobId: JOB } });
    expect(after).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalledWith(`/documents/${DOCUMENT}`);
  });
});
