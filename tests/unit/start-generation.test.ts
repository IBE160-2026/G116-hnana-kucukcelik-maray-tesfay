import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakeGenerationClient,
  genSteps,
  type GenCall,
  type GenResponse,
} from "../helpers/fake-generation-client";

// startGenerationWith (features/generation/start.ts) and the startGeneration
// Server Action, with a fake client: the order of the checks (input → user
// → notice → Document → stale jobs → daily cap → start_generation_job →
// after; Story 5.1: the RPC creates the job and saves the settings, and may
// answer ConfirmationNeeded), regenerateMaterialWith / regenerateMaterial
// (Story 5.1),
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
const { choiceFields, formState } = await import("@/features/generation/form-state");
const { regenerateMaterialWith, startGenerationWith } = await import(
  "@/features/generation/start"
);
const { regenerateMaterial, startGeneration } = await import("@/features/generation/actions");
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
  document?: {
    id: string;
    status: string;
    detail_level?: string | null;
    output_language?: string | null;
  } | null;
  stale?: { id: string }[];
  countToday?: number;
  /** Story 5.1: start_generation_job's answer or error. */
  rpcData?: unknown;
  rpcError?: { code: string } | null;
};

function respond(answers: Answers = {}) {
  const a = {
    ack: "2026-11-01T10:00:00.000Z",
    document: { id: DOCUMENT, status: "ready", detail_level: null, output_language: null },
    stale: [],
    countToday: 0,
    rpcData: { jobId: JOB },
    rpcError: null,
    ...answers,
  };
  return (call: GenCall): GenResponse => {
    if (call.table === "profiles") {
      return { data: { processing_notice_ack_at: a.ack } };
    }
    if (call.table === "documents" && call.op === "select") {
      return { data: a.document };
    }
    if (call.table === "generation_jobs" && call.op === "update") {
      return { data: a.stale };
    }
    if (call.table === "generation_jobs" && call.op === "select") {
      return { data: null, count: a.countToday };
    }
    if (call.op === "rpc" && call.table === "start_generation_job") {
      return a.rpcError ? { error: a.rpcError } : { data: a.rpcData };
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
      // Story 5.1: the job (and the Document's settings) only through the RPC.
      "rpc start_generation_job",
    ]);
    expect(schedule).toHaveBeenCalledWith(JOB);
    expect(log[4].values).toEqual({
      p_document_id: DOCUMENT,
      // null: all four kinds; the RPC plans all five steps and saves the
      // settings on the Document (full generation).
      p_kind: null,
      p_detail_level: "standard",
      p_output_language: "nb",
      p_confirm: false,
    });
  });

  it("Story 5.1: never updates documents or inserts into generation_jobs itself", async () => {
    // Story 2.3's planned_steps (GENERATION_STEPS, all five) are now frozen
    // on the row by start_generation_job (p_kind null).
    expect([...GENERATION_STEPS]).toEqual(["summaries", "key_concepts", "flashcards", "quiz", "grounding"]);
    const { result, log } = run();
    await result;
    expect(log.some((c) => c.op === "insert")).toBe(false);
    expect(log.some((c) => c.table === "documents" && c.op !== "select")).toBe(false);
  });

  it("Story 5.1: edited items → ConfirmationNeeded with N, nothing scheduled", async () => {
    const { result, schedule } = run({ rpcData: { needsConfirmation: true, editedCount: 4 } });
    expect(await result).toEqual({ ok: false, needsConfirmation: true, editedCount: 4 });
    expect(schedule).not.toHaveBeenCalled();
  });

  it("Story 5.1: a confirmed start sends p_confirm true", async () => {
    const { result, log, schedule } = run({}, { confirm: true });
    expect(await result).toEqual({ ok: true, data: { jobId: JOB } });
    expect(log.at(-1)?.values).toMatchObject({ p_confirm: true });
    expect(schedule).toHaveBeenCalledWith(JOB);
  });

  it("Story 5.1: refuses a confirm flag that is not a boolean, before any call", async () => {
    const { result, log } = run({}, { confirm: "yes" });
    expect(await result).toEqual({ ok: false, error: messages.MESSAGE_GENERIC });
    expect(log).toEqual([]);
  });

  const rpcRefusals: [string, string][] = [
    ["23505", "Studiemateriell lages allerede for dette dokumentet."],
    ["P0002", "Fant ikke dokumentet."],
    ["55000", "Dokumentet er ikke klart ennå."],
    ["22023", messages.MESSAGE_GENERIC],
    ["28000", messages.MESSAGE_GENERIC],
    ["XX000", messages.MESSAGE_GENERIC],
  ];
  for (const [code, message] of rpcRefusals) {
    it(`Story 5.1: start_generation_job error ${code} → "${message}", nothing scheduled`, async () => {
      const { result, schedule } = run({ rpcError: { code } });
      expect(await result).toEqual({ ok: false, error: message });
      expect(schedule).not.toHaveBeenCalled();
    });
  }

  it("Story 5.1: an unexpected RPC answer is the generic message", async () => {
    for (const rpcData of [null, {}, { jobId: 7 }, { needsConfirmation: true }]) {
      const { result, schedule } = run({ rpcData });
      expect(await result).toEqual({ ok: false, error: messages.MESSAGE_GENERIC });
      expect(schedule).not.toHaveBeenCalled();
    }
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
    expect(genSteps(log)).not.toContain("rpc start_generation_job");
    expect(genSteps(log)).not.toContain("insert generation_jobs");
    expect(genSteps(log)).not.toContain("update documents");
    expect(schedule).not.toHaveBeenCalled();
  });

  it("allows the 20th job (19 so far)", async () => {
    const { result } = run({ countToday: DAILY_JOB_CAP - 1 });
    expect((await result).ok).toBe(true);
  });

  it("refuses a second active job (unique index, raised by the RPC's insert)", async () => {
    const { result, schedule } = run({ rpcError: { code: "23505" } });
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
      // Story 5.1: never generated, so no type choice.
      storedOutputLanguage: null,
    });
  });

  it("Story 5.1: storedOutputLanguage is the saved language only (not the detected one)", () => {
    expect(formState(doc({ detected_language: "en" }), null, NOW).storedOutputLanguage).toBeNull();
    expect(formState(doc({ output_language: "en" }), null, NOW).storedOutputLanguage).toBe("en");
    expect(formState(doc({ output_language: "nb" }), null, NOW).storedOutputLanguage).toBe("nb");
    expect(formState(doc({ output_language: "de" }), null, NOW).storedOutputLanguage).toBeNull();
  });

  it("Story 5.1: choiceFields shows Detail Level for Alt and Sammendrag only, the language radios for Alt only", () => {
    expect(choiceFields("all")).toEqual({ detailLevel: true, outputLanguage: true });
    expect(choiceFields("summaries")).toEqual({ detailLevel: true, outputLanguage: false });
    for (const kind of ["key_concepts", "flashcards", "quiz"] as const) {
      expect(choiceFields(kind)).toEqual({ detailLevel: false, outputLanguage: false });
    }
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

describe("regenerateMaterialWith (Story 5.1)", () => {
  const generated = { id: DOCUMENT, status: "ready", detail_level: "kort", output_language: "en" };

  function regen(answers: Answers = {}, input: Record<string, unknown> = {}) {
    const fake = fakeGenerationClient({
      user: USER,
      respond: respond({ document: generated, ...answers }),
    });
    const schedule = vi.fn();
    const result = regenerateMaterialWith(
      fake.client,
      { documentId: DOCUMENT, kind: "quiz", detailLevel: "detaljert", ...input },
      { now: NOW, schedule },
    );
    return { result, log: fake.log, schedule };
  }

  it("runs the same checks, then start_generation_job with the kind and the Document's language", async () => {
    const { result, log, schedule } = regen();
    expect(await result).toEqual({ ok: true, data: { jobId: JOB } });
    expect(genSteps(log)).toEqual([
      "select profiles",
      "select documents",
      "update generation_jobs",
      "select generation_jobs",
      "rpc start_generation_job",
    ]);
    // Decision 17: not summaries → the Document's current Detail Level,
    // whatever was sent; decision 9: the stored language.
    expect(log[4].values).toEqual({
      p_document_id: DOCUMENT,
      p_kind: "quiz",
      p_detail_level: "kort",
      p_output_language: "en",
      p_confirm: false,
    });
    expect(schedule).toHaveBeenCalledWith(JOB);
    // Decision 14: never writes the Document (nor the job) itself.
    expect(log.some((c) => c.op === "insert")).toBe(false);
    expect(log.some((c) => c.table === "documents" && c.op !== "select")).toBe(false);
  });

  it("summaries take the chosen Detail Level", async () => {
    const { result, log } = regen({}, { kind: "summaries", detailLevel: "detaljert" });
    expect((await result).ok).toBe(true);
    expect(log.at(-1)?.values).toMatchObject({
      p_kind: "summaries",
      p_detail_level: "detaljert",
      p_output_language: "en",
    });
  });

  it("an invalid Detail Level is refused for summaries only", async () => {
    const summaries = regen({}, { kind: "summaries", detailLevel: "lang" });
    expect(await summaries.result).toEqual({ ok: false, error: messages.MESSAGE_GENERIC });
    expect(summaries.log).toEqual([]);
    const cards = regen({}, { kind: "flashcards", detailLevel: "lang" });
    expect((await cards.result).ok).toBe(true);
    expect(cards.log.at(-1)?.values).toMatchObject({ p_kind: "flashcards", p_detail_level: "kort" });
  });

  it("a Document without a stored Detail Level sends standard for the other kinds", async () => {
    const { result, log } = regen(
      { document: { ...generated, detail_level: null } },
      { kind: "key_concepts" },
    );
    expect((await result).ok).toBe(true);
    expect(log.at(-1)?.values).toMatchObject({ p_kind: "key_concepts", p_detail_level: "standard" });
  });

  it("refuses an unknown kind before any call", async () => {
    for (const kind of [null, "grounding", "alt", 3]) {
      const { result, log } = regen({}, { kind });
      expect(await result).toEqual({ ok: false, error: messages.MESSAGE_GENERIC });
      expect(log).toEqual([]);
    }
  });

  it("refuses a Document never generated (no stored language), before anything is written", async () => {
    const { result, log, schedule } = regen({ document: { ...generated, output_language: null } });
    expect(await result).toEqual({ ok: false, error: messages.MESSAGE_GENERIC });
    expect(genSteps(log)).toEqual(["select profiles", "select documents"]);
    expect(schedule).not.toHaveBeenCalled();
  });

  it("refuses a foreign Document, one not ready and the daily cap like a full generation", async () => {
    expect(await regen({ document: null }).result).toEqual({
      ok: false,
      error: "Fant ikke dokumentet.",
    });
    expect(await regen({ document: { ...generated, status: "extracting" } }).result).toEqual({
      ok: false,
      error: "Dokumentet er ikke klart ennå.",
    });
    const capped = regen({ countToday: DAILY_JOB_CAP });
    expect(await capped.result).toEqual({ ok: false, error: messages.MESSAGE_DAILY_CAP });
    expect(genSteps(capped.log)).not.toContain("rpc start_generation_job");
  });

  it("edited items → ConfirmationNeeded; with confirm the RPC gets p_confirm true", async () => {
    const asked = regen({ rpcData: { needsConfirmation: true, editedCount: 2 } });
    expect(await asked.result).toEqual({ ok: false, needsConfirmation: true, editedCount: 2 });
    expect(asked.schedule).not.toHaveBeenCalled();
    const confirmed = regen({}, { confirm: true });
    expect((await confirmed.result).ok).toBe(true);
    expect(confirmed.log.at(-1)?.values).toMatchObject({ p_confirm: true });
  });

  it("maps the RPC's errors like a full generation", async () => {
    expect(await regen({ rpcError: { code: "23505" } }).result).toEqual({
      ok: false,
      error: messages.MESSAGE_ALREADY_RUNNING,
    });
    expect(await regen({ rpcError: { code: "22023" } }).result).toEqual({
      ok: false,
      error: messages.MESSAGE_GENERIC,
    });
  });
});

describe("regenerateMaterial / startGeneration with confirmation (Server Actions, Story 5.1)", () => {
  const generated = { id: DOCUMENT, status: "ready", detail_level: "standard", output_language: "nb" };

  function withFakeClient(answers: Answers = {}) {
    const fake = fakeGenerationClient({ user: USER, respond: respond(answers) });
    vi.mocked(createClient).mockResolvedValue(
      fake.client as unknown as Awaited<ReturnType<typeof createClient>>,
    );
    return fake;
  }

  it("regenerateMaterial schedules the runner and revalidates; the arguments reach the RPC", async () => {
    const fake = withFakeClient({ document: generated });
    expect(await regenerateMaterial(DOCUMENT, "summaries", "kort", true)).toEqual({
      ok: true,
      data: { jobId: JOB },
    });
    expect(fake.log.at(-1)?.values).toEqual({
      p_document_id: DOCUMENT,
      p_kind: "summaries",
      p_detail_level: "kort",
      p_output_language: "nb",
      p_confirm: true,
    });
    expect(after).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalledWith(`/documents/${DOCUMENT}`);
  });

  it("ConfirmationNeeded schedules nothing and does not revalidate", async () => {
    const calls = [
      () => startGeneration(DOCUMENT, { detailLevel: "kort", outputLanguage: "en" }),
      () => regenerateMaterial(DOCUMENT, "flashcards", "standard"),
    ];
    for (const call of calls) {
      vi.mocked(after).mockClear();
      vi.mocked(revalidatePath).mockClear();
      const fake = withFakeClient({
        document: generated,
        rpcData: { needsConfirmation: true, editedCount: 3 },
      });
      expect(await call()).toEqual({ ok: false, needsConfirmation: true, editedCount: 3 });
      expect(fake.log.at(-1)?.values).toMatchObject({ p_confirm: false });
      expect(after).not.toHaveBeenCalled();
      expect(revalidatePath).not.toHaveBeenCalled();
    }
  });

  it("startGeneration passes confirmed through", async () => {
    const fake = withFakeClient();
    expect(
      await startGeneration(DOCUMENT, { detailLevel: "kort", outputLanguage: "en" }, true),
    ).toEqual({ ok: true, data: { jobId: JOB } });
    expect(fake.log.at(-1)?.values).toMatchObject({ p_kind: null, p_confirm: true });
  });

  it("regenerateMaterial never throws", async () => {
    vi.mocked(createClient).mockRejectedValue(new Error("no cookies"));
    expect(await regenerateMaterial(DOCUMENT, "quiz", "standard")).toEqual({
      ok: false,
      error: messages.MESSAGE_GENERIC,
    });
  });
});
