import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { acknowledgeNoticeWith } from "@/features/account/notice";
import { createCourseWith } from "@/features/courses/mutations";
import {
  regenerateMaterial,
  retryGeneration,
  startGeneration,
} from "@/features/generation/actions";
import {
  MESSAGE_CONFLICT_RETRY_LIMIT,
  MESSAGE_DOCUMENT_NOT_FOUND,
  MESSAGE_GENERIC,
  REASON_EDIT_CONFLICT,
} from "@/features/generation/messages";
import { getLatestJob } from "@/features/generation/queries";
import { canRetry, type MaterialKind } from "@/features/generation/steps";
import { runJob } from "@/features/generation/runner";
import type {
  generateFlashcards,
  generateKeyConcepts,
  generateQuiz,
  generateSummaries,
} from "@/lib/ai";
import {
  deleteTestUsers,
  signUpRandomUser,
  testAdminClient,
  userClient,
  type TestUser,
} from "../helpers/supabase";

// Story 5.1 (FR16, AD-6, AD-11) against dev with real users and the real
// RPCs, through the Server Actions (createClient mocked to return the test
// user's client; after() captured, never run). Claude is never called: the
// runner gets mocked step functions that return fixed rows (no lib/ai
// call, no ai_calls row). The concurrency proofs (R1, R2, C2: the row
// locks of start_generation_job and replace_material) were first run in the
// pre-implementation check (spec Implementasjonsnotater); since review pass
// 2 they are permanent here (V1, Promise.all rounds), and the statements
// they depend on are pinned in tests/security/regenerate-migration.test.ts.
// Here:
// - S1: one kind without edits starts at once with [kind, grounding]; a
//   chosen Detail Level (summaries only) is stored on the job, never on
//   the Document; only that kind is replaced.
// - S2: the confirmation counts only the affected kinds (one kind) or all
//   four (Alt); nothing is created without confirmation; N = 0 starts at
//   once; a confirmed Alt saves the settings on the Document and replaces
//   the edited rows.
// - S3: the refusals (never generated, another user's Document, anon,
//   the language lock, a direct insert).
// - S4: a kind with 0 rows can be regenerated.
// - C1: an edit after the job was created fails the step with
//   edit_conflict before the Claude call (pre-check), or after it when the
//   edit lands during the call (replace_material's AS104); nothing of that
//   kind is replaced.
// - T1: "Prøv igjen" on an edit conflict asks first (N edited items in the
//   remaining kinds), then retries confirmed on the same row with a new
//   baseline and no retry counted; N = 0 retries at once, also at
//   retry_count 3.
// - E1-light: the four edit RPCs set edited_at; untouched rows stay null;
//   edited_at is readable on questions; edit_baseline_at only on own jobs.
// Review pass 2 (2026-11-26):
// - H1: 5 confirmed conflict retries, then AS106 (RPC and action), the
//   job unchanged; other failure codes keep the normal limit.
// - V3: a retry after error/time_budget asks nothing and keeps the
//   baseline, and a later edit still stops replace_material (AS104);
//   students get 42501 on failure_code edit_conflict, edit_baseline_at and
//   conflict_retry_count.
// - V7: an edit during the call, for each of the four kinds.
// - V8: the H3 transition semantics, simulated.
// - V1: edit vs start, edit vs replace_material, two starts, two confirmed
//   retries, in concurrent rounds.
// Both users are deleted at the end, cascading every row created here.

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const afterMock = vi.hoisted(() => vi.fn());
vi.mock("next/server", () => ({ after: afterMock }));

const PAGES = 3;
const created: string[] = [];
let userA: TestUser;
let userB: TestUser;
let courseA: string;
let position = 0;
const savedAiKey = process.env.ANTHROPIC_API_KEY;

const admin = () => testAdminClient();

type Doc = { id: string; jobId: string | null };

const USAGE = { model: "mock", inputTokens: 1, outputTokens: 1, costEstimateUsd: 0, durationMs: 1 };

const SUMMARY_ROWS = [0, 1, 2].map((i) => ({
  section_index: 0,
  section_title: "Ny del",
  section_first_page: 1,
  section_last_page: PAGES,
  point_index: i,
  text: `Nytt punkt ${i + 1}`,
  source_pages: [1],
}));
const CONCEPT_ROWS = [0, 1].map((i) => ({
  position: i,
  term: `Nytt begrep ${i + 1}`,
  definition: "Ny forklaring.",
  source_pages: [2],
}));
const CARD_ROWS = [0, 1, 2, 3, 4].map((i) => ({
  position: i,
  front: `Nytt kort ${i + 1}?`,
  back: "Nytt svar.",
  source_pages: [1],
}));
const QUESTION_ROWS = [0, 1, 2, 3, 4].map((i) => ({
  position: i,
  type: "multiple_choice",
  question: `Nytt spørsmål ${i + 1}?`,
  options: ["A", "B", "C", "D"],
  correct_option: 1,
  explanation: "Fordi B.",
  model_answer: null,
  source_pages: [3],
}));

/**
 * The runner's step functions, mocked: fixed rows, no Claude call. An
 * override runs inside that kind's "Claude call" (after the pre-check).
 */
function mockedSteps(overrides: Partial<Record<MaterialKind, () => Promise<void>>> = {}) {
  const ok = (rows: unknown) => ({ ok: true as const, rows, usage: USAGE });
  const steps = {
    generate: vi.fn(async () => {
      await overrides.summaries?.();
      return ok(SUMMARY_ROWS);
    }),
    generateKeyConcepts: vi.fn(async () => {
      await overrides.key_concepts?.();
      return ok(CONCEPT_ROWS);
    }),
    generateFlashcards: vi.fn(async () => {
      await overrides.flashcards?.();
      return ok(CARD_ROWS);
    }),
    generateQuiz: vi.fn(async () => {
      await overrides.quiz?.();
      return ok(QUESTION_ROWS);
    }),
  };
  return steps;
}

async function run(jobId: string, steps = mockedSteps()) {
  await runJob(jobId, {
    startedAt: Date.now(),
    db: admin(),
    generate: steps.generate as unknown as typeof generateSummaries,
    generateKeyConcepts: steps.generateKeyConcepts as unknown as typeof generateKeyConcepts,
    generateFlashcards: steps.generateFlashcards as unknown as typeof generateFlashcards,
    generateQuiz: steps.generateQuiz as unknown as typeof generateQuiz,
  });
  return steps;
}

/**
 * A ready Document with its page text. `generated`: an earlier full
 * generation (stored Detail Level and Output Language, and a completed job
 * that wrote the material below).
 */
async function makeDoc(generated: boolean): Promise<Doc> {
  const id = randomUUID();
  const doc = await admin().from("documents").insert({
    id,
    user_id: userA.id,
    course_id: courseA,
    file_name: "regenerer.pdf",
    storage_path: `${userA.id}/${id}/regenerer.pdf`,
    size_bytes: 1000,
    page_count: PAGES,
    status: "ready",
    detected_language: "nb",
    detail_level: generated ? "standard" : null,
    output_language: generated ? "nb" : null,
  });
  if (doc.error) throw new Error(`document insert failed: ${doc.error.code}`);
  const pages = await admin()
    .from("document_pages")
    .insert(
      Array.from({ length: PAGES }, (_, i) => ({
        document_id: id,
        user_id: userA.id,
        page_number: i + 1,
        text: `Side ${i + 1} handler om normalisering og nøkler.`,
      })),
    );
  if (pages.error) throw new Error(`pages insert failed: ${pages.error.code}`);
  if (!generated) return { id, jobId: null };
  const job = await admin()
    .from("generation_jobs")
    .insert({
      user_id: userA.id,
      document_id: id,
      status: "completed",
      detail_level: "standard",
      output_language: "nb",
      planned_steps: ["summaries", "key_concepts", "flashcards", "quiz", "grounding"],
      steps_done: ["summaries", "key_concepts", "flashcards", "quiz", "grounding"],
      finished_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (job.error || !job.data) throw new Error(`job insert failed: ${job.error?.code}`);
  return { id, jobId: job.data.id };
}

function base(doc: Doc) {
  return {
    user_id: userA.id,
    document_id: doc.id,
    generation_job_id: doc.jobId!,
    source_pages: [1],
    verification_status: "verified",
  };
}

async function idOf(result: { data: { id: string } | null; error: { code?: string } | null }) {
  if (result.error || !result.data) throw new Error(`insert failed: ${result.error?.code}`);
  return result.data.id;
}

const addSummary = async (doc: Doc) =>
  idOf(
    await admin()
      .from("summary_points")
      .insert({
        ...base(doc),
        section_index: 0,
        section_title: "Gammel del",
        section_first_page: 1,
        section_last_page: PAGES,
        point_index: position++,
        text: "Gammelt punkt.",
      })
      .select("id")
      .single(),
  );
const addConcept = async (doc: Doc) =>
  idOf(
    await admin()
      .from("key_concepts")
      .insert({
        ...base(doc),
        position: position++,
        term: `Gammelt begrep ${randomUUID().slice(0, 6)}`,
        definition: "Gammel forklaring.",
      })
      .select("id")
      .single(),
  );
const addCard = async (doc: Doc) =>
  idOf(
    await admin()
      .from("flashcards")
      .insert({ ...base(doc), position: position++, front: "Gammel forside?", back: "Gammel bakside." })
      .select("id")
      .single(),
  );
const addQuestion = async (doc: Doc) =>
  idOf(
    await admin()
      .from("questions")
      .insert({
        ...base(doc),
        position: position++,
        type: "multiple_choice",
        question: `Gammelt spørsmål ${randomUUID().slice(0, 8)}?`,
        options: ["A", "B", "C", "D"],
        correct_option: 0,
        explanation: "Fordi A.",
        model_answer: null,
      })
      .select("id")
      .single(),
  );

// The four edit RPCs (Story 4), as the student.
const editSummary = (id: string, text = "Redigert punkt.") =>
  userA.client.rpc("edit_summary_point", { p_id: id, p_text: text });
const editConcept = (id: string) =>
  userA.client.rpc("edit_key_concept", {
    p_id: id,
    p_term: `Redigert begrep ${randomUUID().slice(0, 6)}`,
    p_definition: "Redigert forklaring.",
  });
const editCard = (id: string, front = "Redigert forside?") =>
  userA.client.rpc("edit_flashcard", { p_id: id, p_front: front, p_back: "Redigert bakside." });
const editQuestion = (id: string) =>
  userA.client.rpc("edit_question", {
    p_id: id,
    p_question: `Redigert spørsmål ${randomUUID().slice(0, 8)}?`,
    p_options: ["A", "B", "C", "D"],
    p_correct_option: 2,
    p_explanation: "Fordi C.",
    p_model_answer: null as unknown as string,
  });

async function ids(table: "summary_points" | "key_concepts" | "flashcards" | "questions", doc: Doc) {
  const { data, error } = await admin().from(table).select("id").eq("document_id", doc.id).order("id");
  expect(error).toBeNull();
  return (data ?? []).map((row) => row.id);
}

async function jobsOf(doc: Doc) {
  const { data, error } = await admin()
    .from("generation_jobs")
    .select(
      "id, status, planned_steps, steps_done, detail_level, output_language, failure_code, failure_reason, retry_count, edit_baseline_at",
    )
    .eq("document_id", doc.id)
    .order("created_at");
  expect(error).toBeNull();
  return data ?? [];
}

async function documentSettings(doc: Doc) {
  const { data } = await admin()
    .from("documents")
    .select("detail_level, output_language")
    .eq("id", doc.id)
    .single();
  return data;
}

function asUser(user: TestUser) {
  createClientMock.mockResolvedValue(user.client);
}

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  // The actions refuse without an AI key; a dummy one, so nothing started
  // here could ever reach the real API (the runner gets mocks anyway).
  process.env.ANTHROPIC_API_KEY = "sk-ant-dummy-regenerate-test";
  userA = await signUpRandomUser("regenerate");
  created.push(userA.id);
  userB = await signUpRandomUser("regenerate");
  created.push(userB.id);
  for (const user of [userA, userB]) {
    const ack = await acknowledgeNoticeWith(user.client);
    if (!ack.ok) throw new Error(`acknowledge failed: ${ack.error}`);
  }
  const course = await createCourseWith(userA.client, { name: "IBE160 regenerering" });
  if (!course.ok) throw new Error(course.error);
  courseA = course.data.id;
});

afterAll(async () => {
  vi.restoreAllMocks();
  process.env.ANTHROPIC_API_KEY = savedAiKey;
  await deleteTestUsers(created);
});

describe("S1 + S4: one kind, no edits", () => {
  let doc: Doc;
  let old: { summaries: string[]; concepts: string[]; cards: string[] };

  beforeAll(async () => {
    doc = await makeDoc(true);
    // No questions: quiz is a kind with 0 rows (S4).
    old = {
      summaries: [await addSummary(doc), await addSummary(doc)],
      concepts: [await addConcept(doc)],
      cards: [await addCard(doc), await addCard(doc)],
    };
  });

  it("Sammendrag with Detaljert: [summaries, grounding] at once; the level only on the job; only summaries replaced", async () => {
    asUser(userA);
    afterMock.mockClear();
    const result = await regenerateMaterial(doc.id, "summaries", "detaljert");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(afterMock).toHaveBeenCalledTimes(1);
    const job = (await jobsOf(doc)).at(-1)!;
    expect(job).toMatchObject({
      id: result.data.jobId,
      status: "queued",
      planned_steps: ["summaries", "grounding"],
      detail_level: "detaljert",
      output_language: "nb",
    });
    // Decision 14: the Document keeps its settings.
    expect(await documentSettings(doc)).toEqual({ detail_level: "standard", output_language: "nb" });

    const steps = await run(result.data.jobId);
    expect(steps.generate).toHaveBeenCalledTimes(1);
    for (const fn of [steps.generateKeyConcepts, steps.generateFlashcards, steps.generateQuiz]) {
      expect(fn).not.toHaveBeenCalled();
    }
    expect((await jobsOf(doc)).at(-1)).toMatchObject({
      status: "completed",
      steps_done: ["summaries", "grounding"],
    });
    const summaries = await ids("summary_points", doc);
    expect(summaries).toHaveLength(SUMMARY_ROWS.length);
    expect(summaries.some((id) => old.summaries.includes(id))).toBe(false);
    expect(await ids("key_concepts", doc)).toEqual([...old.concepts].sort());
    expect(await ids("flashcards", doc)).toEqual([...old.cards].sort());
  });

  it("Quiz (0 rows, S4): the Document's Detail Level is sent whatever was chosen (decision 17); questions created", async () => {
    asUser(userA);
    const result = await regenerateMaterial(doc.id, "quiz", "kort");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect((await jobsOf(doc)).at(-1)).toMatchObject({
      planned_steps: ["quiz", "grounding"],
      detail_level: "standard",
    });
    await run(result.data.jobId);
    expect((await jobsOf(doc)).at(-1)?.status).toBe("completed");
    expect(await ids("questions", doc)).toHaveLength(QUESTION_ROWS.length);
    expect(await ids("flashcards", doc)).toEqual([...old.cards].sort());
    expect(await documentSettings(doc)).toEqual({ detail_level: "standard", output_language: "nb" });
  });
});

describe("S2: confirmation", () => {
  let doc: Doc;
  let editedCards: string[];

  beforeAll(async () => {
    doc = await makeDoc(true);
    const summary = await addSummary(doc);
    await addConcept(doc);
    editedCards = [await addCard(doc), await addCard(doc)];
    await addCard(doc);
    const question = await addQuestion(doc);
    for (const edit of [
      editSummary(summary),
      editCard(editedCards[0]),
      editCard(editedCards[1]),
      editQuestion(question),
    ]) {
      const { error } = await edit;
      expect(error).toBeNull();
    }
  });

  it("one kind counts only its kind; Alt sums all four; nothing is created or saved without confirmation", async () => {
    asUser(userA);
    afterMock.mockClear();
    const jobsBefore = await jobsOf(doc);
    expect(await regenerateMaterial(doc.id, "flashcards", "standard")).toEqual({
      ok: false,
      needsConfirmation: true,
      editedCount: 2,
    });
    expect(await regenerateMaterial(doc.id, "summaries", "kort")).toEqual({
      ok: false,
      needsConfirmation: true,
      editedCount: 1,
    });
    expect(await startGeneration(doc.id, { detailLevel: "kort", outputLanguage: "en" })).toEqual({
      ok: false,
      needsConfirmation: true,
      editedCount: 4,
    });
    expect(await jobsOf(doc)).toEqual(jobsBefore);
    expect(afterMock).not.toHaveBeenCalled();
    expect(await documentSettings(doc)).toEqual({ detail_level: "standard", output_language: "nb" });
  });

  it("N = 0 (no edited key concepts): starts at once, no dialog (decision 16)", async () => {
    asUser(userA);
    const result = await regenerateMaterial(doc.id, "key_concepts", "standard");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    await run(result.data.jobId);
    expect((await jobsOf(doc)).at(-1)?.status).toBe("completed");
  });

  it("a confirmed Alt saves the settings on the Document, plans all five steps and replaces the edited rows", async () => {
    asUser(userA);
    const result = await startGeneration(doc.id, { detailLevel: "kort", outputLanguage: "en" }, true);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(await documentSettings(doc)).toEqual({ detail_level: "kort", output_language: "en" });
    expect((await jobsOf(doc)).at(-1)).toMatchObject({
      planned_steps: ["summaries", "key_concepts", "flashcards", "quiz", "grounding"],
      detail_level: "kort",
      output_language: "en",
    });
    await run(result.data.jobId);
    expect((await jobsOf(doc)).at(-1)?.status).toBe("completed");
    const cards = await ids("flashcards", doc);
    expect(cards.some((id) => editedCards.includes(id))).toBe(false);
    const edited = await admin()
      .from("flashcards")
      .select("id")
      .eq("document_id", doc.id)
      .eq("edited_by_user", true);
    expect(edited.data).toEqual([]);
  });
});

describe("S3: refusals", () => {
  let fresh: Doc;
  let generated: Doc;

  beforeAll(async () => {
    fresh = await makeDoc(false);
    generated = await makeDoc(true);
  });

  it("a Document never generated: one kind is refused (no stored language); nothing created", async () => {
    asUser(userA);
    expect(await regenerateMaterial(fresh.id, "quiz", "standard")).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
    // The RPC itself: one kind without a stored language is 22023.
    const rpc = await userA.client.rpc("start_generation_job", {
      p_document_id: fresh.id,
      p_kind: "quiz",
      p_detail_level: "standard",
      p_output_language: "nb",
      p_confirm: true,
    });
    expect(rpc.error?.code).toBe("22023");
    expect(await jobsOf(fresh)).toEqual([]);
  });

  it("one kind in another language than the stored one is 22023 (AD-6)", async () => {
    const rpc = await userA.client.rpc("start_generation_job", {
      p_document_id: generated.id,
      p_kind: "flashcards",
      p_detail_level: "standard",
      p_output_language: "en",
      p_confirm: true,
    });
    expect(rpc.error?.code).toBe("22023");
    expect((await jobsOf(generated)).length).toBe(1);
  });

  it("B cannot regenerate A's Document (action and RPC); anon cannot call the RPC; nothing created", async () => {
    asUser(userB);
    expect(await regenerateMaterial(generated.id, "quiz", "standard")).toEqual({
      ok: false,
      error: MESSAGE_DOCUMENT_NOT_FOUND,
    });
    const asB = await userB.client.rpc("start_generation_job", {
      p_document_id: generated.id,
      p_kind: "quiz",
      p_detail_level: "standard",
      p_output_language: "nb",
      p_confirm: true,
    });
    expect(asB.error?.code).toBe("P0002");
    const anon = await userClient().rpc("start_generation_job", {
      p_document_id: generated.id,
      p_kind: null as unknown as string,
      p_detail_level: "standard",
      p_output_language: "nb",
      p_confirm: true,
    });
    expect(anon.error?.code).toBe("42501");
    expect((await jobsOf(generated)).length).toBe(1);
  });

  it("a student cannot insert a job directly (any planned_steps), so the confirmation cannot be bypassed", async () => {
    const insert = await userA.client.from("generation_jobs").insert({
      user_id: userA.id,
      document_id: generated.id,
      detail_level: "standard",
      output_language: "nb",
      planned_steps: ["flashcards", "grounding"],
    });
    expect(insert.error?.code).toBe("42501");
    expect((await jobsOf(generated)).length).toBe(1);
  });
});

describe("C1 + T1: an edit after the job was created", () => {
  let doc: Doc;
  let cards: string[];
  let conflictJob: string;

  beforeAll(async () => {
    doc = await makeDoc(true);
    cards = [await addCard(doc), await addCard(doc)];
  });

  it("C1: the pre-check fails the step with edit_conflict before the Claude call; nothing replaced", async () => {
    asUser(userA);
    const result = await regenerateMaterial(doc.id, "flashcards", "standard");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    conflictJob = result.data.jobId;
    // The student edits a card after the job was created.
    expect((await editCard(cards[0], "Redigert etter start?")).error).toBeNull();
    const steps = await run(conflictJob);
    expect(steps.generateFlashcards).not.toHaveBeenCalled();
    expect((await jobsOf(doc)).at(-1)).toMatchObject({
      id: conflictJob,
      status: "failed",
      failure_code: "edit_conflict",
      failure_reason: REASON_EDIT_CONFLICT,
      steps_done: [],
    });
    expect(await ids("flashcards", doc)).toEqual([...cards].sort());
    const edited = await admin().from("flashcards").select("front").eq("id", cards[0]).single();
    expect(edited.data?.front).toBe("Redigert etter start?");
  });

  it("T1: «Prøv igjen» asks first with N; nothing changes until confirmed", async () => {
    asUser(userA);
    afterMock.mockClear();
    const before = (await jobsOf(doc)).at(-1)!;
    expect(await retryGeneration(conflictJob)).toEqual({
      ok: false,
      needsConfirmation: true,
      editedCount: 1,
    });
    expect(afterMock).not.toHaveBeenCalled();
    expect((await jobsOf(doc)).at(-1)).toEqual(before);
  });

  it("T1: confirmed, the same row is queued with a new baseline and no retry counted; then the kind is replaced", async () => {
    asUser(userA);
    const before = (await jobsOf(doc)).at(-1)!;
    const result = await retryGeneration(conflictJob, true);
    expect(result).toEqual({ ok: true, data: { jobId: conflictJob } });
    const after = (await jobsOf(doc)).at(-1)!;
    expect(after).toMatchObject({
      id: conflictJob,
      status: "queued",
      failure_code: null,
      retry_count: before.retry_count,
    });
    expect(Date.parse(after.edit_baseline_at)).toBeGreaterThan(Date.parse(before.edit_baseline_at));
    const steps = await run(conflictJob);
    expect(steps.generateFlashcards).toHaveBeenCalledTimes(1);
    expect((await jobsOf(doc)).at(-1)?.status).toBe("completed");
    const now = await ids("flashcards", doc);
    expect(now).toHaveLength(CARD_ROWS.length);
    expect(now.some((id) => cards.includes(id))).toBe(false);
  });

  it("C1: an edit during the Claude call → replace_material's AS104 → edit_conflict; the edited row stays", async () => {
    asUser(userA);
    const result = await regenerateMaterial(doc.id, "flashcards", "standard");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const target = (await ids("flashcards", doc))[0];
    const steps = await run(
      result.data.jobId,
      mockedSteps({
        flashcards: async () => {
          const { error } = await editCard(target, "Redigert under kallet?");
          expect(error).toBeNull();
        },
      }),
    );
    expect(steps.generateFlashcards).toHaveBeenCalledTimes(1);
    expect((await jobsOf(doc)).at(-1)).toMatchObject({
      id: result.data.jobId,
      status: "failed",
      failure_code: "edit_conflict",
      failure_reason: REASON_EDIT_CONFLICT,
    });
    const row = await admin().from("flashcards").select("front").eq("id", target).single();
    expect(row.data?.front).toBe("Redigert under kallet?");
    expect(await ids("flashcards", doc)).toHaveLength(CARD_ROWS.length);
  });

  it("T1: with nothing edited left (N = 0), «Prøv igjen» retries at once, also at retry_count 3 (decision 2)", async () => {
    const jobs = await jobsOf(doc);
    const last = jobs.at(-1)!;
    // The edited card is deleted meanwhile; the retry limit is reached.
    const target = await admin()
      .from("flashcards")
      .select("id")
      .eq("document_id", doc.id)
      .eq("edited_by_user", true);
    for (const row of target.data ?? []) {
      expect((await userA.client.from("flashcards").delete().eq("id", row.id)).error).toBeNull();
    }
    expect(
      (await admin().from("generation_jobs").update({ retry_count: 3 }).eq("id", last.id)).error,
    ).toBeNull();
    asUser(userA);
    expect(await retryGeneration(last.id)).toEqual({ ok: true, data: { jobId: last.id } });
    expect((await jobsOf(doc)).at(-1)).toMatchObject({ status: "queued", retry_count: 3 });
    await run(last.id);
    expect((await jobsOf(doc)).at(-1)?.status).toBe("completed");
  });
});

describe("E1-light: edited_at", () => {
  it("is set by the four edit RPCs, stays null on untouched rows; edit_baseline_at only on own jobs", async () => {
    const doc = await makeDoc(true);
    const rows = {
      summary_points: [await addSummary(doc), await addSummary(doc)],
      key_concepts: [await addConcept(doc), await addConcept(doc)],
      flashcards: [await addCard(doc), await addCard(doc)],
      questions: [await addQuestion(doc), await addQuestion(doc)],
    };
    for (const edit of [
      editSummary(rows.summary_points[0]),
      editConcept(rows.key_concepts[0]),
      editCard(rows.flashcards[0]),
      editQuestion(rows.questions[0]),
    ]) {
      expect((await edit).error).toBeNull();
    }
    for (const [table, [edited, untouched]] of Object.entries(rows) as [
      keyof typeof rows,
      string[],
    ][]) {
      // As the student: questions has a column grant for edited_at.
      const { data, error } = await userA.client
        .from(table)
        .select("id, edited_at, edited_by_user")
        .in("id", [edited, untouched]);
      expect(error, table).toBeNull();
      const byId = new Map((data ?? []).map((row) => [row.id, row]));
      expect(byId.get(edited)?.edited_by_user, table).toBe(true);
      expect(byId.get(edited)?.edited_at, table).toEqual(expect.any(String));
      expect(byId.get(untouched)?.edited_at, table).toBeNull();
    }
    // generation_jobs has had a table-wide select grant for authenticated
    // since 20261112120000, so the owner can read the new column on their
    // own jobs (as the migration comment says since the 2026-11-26
    // correction, spec v2.2; harmless: the student's own timestamp). RLS
    // still hides it from B.
    const own = await userA.client
      .from("generation_jobs")
      .select("edit_baseline_at")
      .eq("document_id", doc.id);
    expect(own.error).toBeNull();
    expect(own.data).toHaveLength(1);
    const foreign = await userB.client
      .from("generation_jobs")
      .select("edit_baseline_at")
      .eq("document_id", doc.id);
    expect(foreign.error).toBeNull();
    expect(foreign.data).toEqual([]);
  });
});

// Review pass 2 (2026-11-26) ---------------------------------------------------------

type StartData = { jobId?: string; needsConfirmation?: boolean; editedCount?: number };

/** start_generation_job as the student (the Document's stored language, nb). */
const startRpc = (doc: Doc, kind: string | null, confirm: boolean) =>
  userA.client.rpc("start_generation_job", {
    p_document_id: doc.id,
    p_kind: kind as string,
    p_detail_level: "standard",
    p_output_language: "nb",
    p_confirm: confirm,
  });

const retryRpc = (jobId: string, confirm?: boolean) =>
  userA.client.rpc(
    "retry_generation_job",
    confirm === undefined ? { p_job_id: jobId } : { p_job_id: jobId, p_confirm: confirm },
  );

/** A new single-kind job without confirmation (N must be 0). */
async function startJob(doc: Doc, kind: string): Promise<string> {
  const { data, error } = await startRpc(doc, kind, false);
  expect(error).toBeNull();
  const jobId = (data as StartData).jobId;
  if (!jobId) throw new Error("start_generation_job asked for confirmation");
  return jobId;
}

async function jobRow(jobId: string) {
  const { data, error } = await admin().from("generation_jobs").select("*").eq("id", jobId).single();
  expect(error).toBeNull();
  return data!;
}

/** Test-admin writes on the job row (the runner's role; students cannot). */
async function setJob(
  jobId: string,
  fields: Partial<{
    status: string;
    failure_code: string | null;
    failure_reason: string | null;
    finished_at: string | null;
    retry_count: number;
    conflict_retry_count: number;
    created_at: string;
    edit_baseline_at: string;
  }>,
) {
  const { error } = await admin().from("generation_jobs").update(fields).eq("id", jobId);
  expect(error).toBeNull();
}

const failJob = (jobId: string, code: string, extra: Parameters<typeof setJob>[1] = {}) =>
  setJob(jobId, {
    status: "failed",
    failure_code: code,
    failure_reason: code === "edit_conflict" ? REASON_EDIT_CONFLICT : MESSAGE_GENERIC,
    finished_at: new Date().toISOString(),
    ...extra,
  });

/** Ends a job, so the Document has no active job. */
const endJob = (jobId: string) =>
  setJob(jobId, {
    status: "completed",
    failure_code: null,
    failure_reason: null,
    finished_at: new Date().toISOString(),
  });

const replaceCards = (jobId: string) =>
  admin().rpc("replace_material", { job_id: jobId, kind: "flashcards", rows: CARD_ROWS });

/** True when the row's edited_at is after the job's baseline, compared in the database (microseconds). */
async function editedAfterBaseline(cardId: string, jobId: string): Promise<boolean> {
  const job = await jobRow(jobId);
  const { data, error } = await admin()
    .from("flashcards")
    .select("id")
    .eq("id", cardId)
    .gt("edited_at", job.edit_baseline_at);
  expect(error).toBeNull();
  return (data ?? []).length === 1;
}

describe("H1: at most 5 confirmed retries after an edit conflict (AS106)", () => {
  let doc: Doc;
  let jobId: string;

  beforeAll(async () => {
    doc = await makeDoc(true);
    await addCard(doc);
    jobId = await startJob(doc, "flashcards");
  });

  it("5 confirmed conflict retries pass (counted once each, retry_count untouched); the 6th is AS106 with and without p_confirm, the job unchanged", async () => {
    for (let i = 1; i <= 5; i++) {
      await failJob(jobId, "edit_conflict");
      const { error } = await retryRpc(jobId, true);
      expect(error, `retry ${i}`).toBeNull();
      expect(await jobRow(jobId)).toMatchObject({
        status: "queued",
        conflict_retry_count: i,
        retry_count: 0,
      });
    }
    await failJob(jobId, "edit_conflict");
    const before = await jobRow(jobId);
    for (const confirm of [true, false, undefined]) {
      expect((await retryRpc(jobId, confirm)).error?.code, String(confirm)).toBe("AS106");
    }
    expect(await jobRow(jobId)).toEqual(before);

    // The action: the limit text, nothing scheduled, no count of edited rows asked for.
    asUser(userA);
    afterMock.mockClear();
    for (const confirmed of [false, true]) {
      expect(await retryGeneration(jobId, confirmed)).toEqual({
        ok: false,
        error: MESSAGE_CONFLICT_RETRY_LIMIT,
      });
    }
    expect(afterMock).not.toHaveBeenCalled();
    expect(await jobRow(jobId)).toEqual(before);

    // The progress UI reads the column as the owner and offers no «Prøv igjen».
    const latest = await getLatestJob(userA.client, doc.id);
    expect(latest).toMatchObject({ id: jobId, conflict_retry_count: 5, failure_code: "edit_conflict" });
    expect(canRetry(latest!)).toBe(false);
  });

  it("other failure codes on the same job still follow the normal limit; conflict_retry_count stays 5", async () => {
    await failJob(jobId, "error", { retry_count: 2 });
    expect((await retryRpc(jobId)).error).toBeNull();
    expect(await jobRow(jobId)).toMatchObject({ status: "queued", retry_count: 3, conflict_retry_count: 5 });
    await failJob(jobId, "error");
    expect((await retryRpc(jobId)).error?.code).toBe("AS103");
    // A time-budget stop stays exempt from the 3-retry limit.
    await failJob(jobId, "time_budget");
    expect((await retryRpc(jobId)).error).toBeNull();
    expect(await jobRow(jobId)).toMatchObject({ status: "queued", retry_count: 3, conflict_retry_count: 5 });
    await endJob(jobId);
  });
});

describe.each(["error", "time_budget"] as const)("V3: a job failed with %s", (code) => {
  it("retryGeneration asks for no confirmation and keeps edit_baseline_at; an edit after the baseline → replace_material AS104, the edit kept", async () => {
    const doc = await makeDoc(true);
    const cards = [await addCard(doc), await addCard(doc)];
    const jobId = await startJob(doc, "flashcards");
    // Edited after the job was created (after its baseline).
    expect((await editCard(cards[0], "Redigert etter grensen?")).error).toBeNull();
    await failJob(jobId, code);
    const before = await jobRow(jobId);

    asUser(userA);
    afterMock.mockClear();
    expect(await retryGeneration(jobId)).toEqual({ ok: true, data: { jobId } });
    expect(afterMock).toHaveBeenCalledTimes(1);
    const after = await jobRow(jobId);
    expect(after).toMatchObject({
      status: "queued",
      edit_baseline_at: before.edit_baseline_at,
      conflict_retry_count: 0,
      retry_count: code === "error" ? before.retry_count + 1 : before.retry_count,
    });

    await setJob(jobId, { status: "running" });
    expect((await replaceCards(jobId)).error?.code).toBe("AS104");
    expect(await ids("flashcards", doc)).toEqual([...cards].sort());
    const row = await admin().from("flashcards").select("front").eq("id", cards[0]).single();
    expect(row.data?.front).toBe("Redigert etter grensen?");
    await failJob(jobId, "edit_conflict");
    await endJob(jobId);
  });
});

describe("V3: students cannot touch the conflict fields", () => {
  it("setting failure_code to edit_conflict, or updating edit_baseline_at or conflict_retry_count, is 42501; the job unchanged", async () => {
    const doc = await makeDoc(true);
    const jobId = await startJob(doc, "quiz");
    await failJob(jobId, "error");
    const before = await jobRow(jobId);
    const updates = [
      { failure_code: "edit_conflict" },
      { edit_baseline_at: new Date(Date.now() + 3_600_000).toISOString() },
      { conflict_retry_count: 0 },
    ];
    for (const fields of updates) {
      const { error } = await userA.client.from("generation_jobs").update(fields).eq("id", jobId);
      expect(error?.code, JSON.stringify(fields)).toBe("42501");
    }
    expect(await jobRow(jobId)).toEqual(before);
    await endJob(jobId);
  });
});

const KIND_CASES = [
  { kind: "summaries", table: "summary_points", add: addSummary, edit: (id: string) => editSummary(id) },
  { kind: "key_concepts", table: "key_concepts", add: addConcept, edit: editConcept },
  { kind: "flashcards", table: "flashcards", add: addCard, edit: (id: string) => editCard(id) },
  { kind: "quiz", table: "questions", add: addQuestion, edit: editQuestion },
] as const;

describe.each(KIND_CASES)("V7: $kind edited during the Claude call", ({ kind, table, add, edit }) => {
  it("replace_material's AS104 → edit_conflict; the edited row stays, nothing of the kind replaced", async () => {
    const doc = await makeDoc(true);
    const rows = [await add(doc), await add(doc)];
    // Through the RPC, not the action: userA has used most of the daily cap
    // of 20 jobs by now (the cap lives only in the actions, review H2).
    const jobId = await startJob(doc, kind);
    const steps = await run(
      jobId,
      mockedSteps({
        [kind]: async () => {
          const { error } = await edit(rows[0]);
          expect(error).toBeNull();
        },
      }),
    );
    const called = {
      summaries: steps.generate,
      key_concepts: steps.generateKeyConcepts,
      flashcards: steps.generateFlashcards,
      quiz: steps.generateQuiz,
    }[kind];
    expect(called).toHaveBeenCalledTimes(1);
    expect((await jobsOf(doc)).at(-1)).toMatchObject({
      id: jobId,
      planned_steps: [kind, "grounding"],
      status: "failed",
      failure_code: "edit_conflict",
      failure_reason: REASON_EDIT_CONFLICT,
      steps_done: [],
    });
    expect(await ids(table, doc)).toEqual([...rows].sort());
    const edited = await admin()
      .from(table as "flashcards")
      .select("edited_by_user, edited_at")
      .eq("id", rows[0])
      .single();
    expect(edited.data).toMatchObject({ edited_by_user: true, edited_at: expect.any(String) });
  });
});

describe("V8: the H3 transition semantics (simulated)", () => {
  // The real migration's one-time transition (existing jobs: edit_baseline_at
  // = created_at; rows already edited: edited_at = the migration time) was
  // run and checked on dev by the coordinator (H3a–H3c, spec Review Triage
  // Log pass 2). Rerunning a migration is not possible here, so this builds
  // the state it leaves behind with the test admin client: an old job whose
  // baseline is its created_at in the past, and a row edited before the
  // migration whose edited_at (the migration time) lies between the two.
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

  it("an old job and a row edited before the migration → replace_material AS104, the edit kept", async () => {
    const doc = await makeDoc(true);
    const cards = [await addCard(doc), await addCard(doc)];
    const jobId = await startJob(doc, "flashcards");
    await setJob(jobId, { created_at: hoursAgo(2), edit_baseline_at: hoursAgo(2), status: "running" });
    const backfilled = await admin()
      .from("flashcards")
      .update({ edited_by_user: true, edited_at: hoursAgo(1), front: "Redigert før migrasjonen?" })
      .eq("id", cards[0]);
    expect(backfilled.error).toBeNull();
    expect((await replaceCards(jobId)).error?.code).toBe("AS104");
    expect(await ids("flashcards", doc)).toEqual([...cards].sort());
    const row = await admin().from("flashcards").select("front").eq("id", cards[0]).single();
    expect(row.data?.front).toBe("Redigert før migrasjonen?");
    await failJob(jobId, "edit_conflict");
    await endJob(jobId);
  });

  it("an old job without such rows → no conflict; the kind is replaced", async () => {
    const doc = await makeDoc(true);
    const cards = [await addCard(doc), await addCard(doc)];
    const jobId = await startJob(doc, "flashcards");
    await setJob(jobId, { created_at: hoursAgo(2), edit_baseline_at: hoursAgo(2), status: "running" });
    expect((await replaceCards(jobId)).error).toBeNull();
    const now = await ids("flashcards", doc);
    expect(now).toHaveLength(CARD_ROWS.length);
    expect(now.some((id) => cards.includes(id))).toBe(false);
    await endJob(jobId);
  });
});

describe("V1: concurrency (Promise.all rounds; each user-session RPC is its own request)", () => {
  const ROUNDS = 8;

  it("edit vs start_generation_job: the count includes the edit, or its edited_at is after the job's baseline", async () => {
    const doc = await makeDoc(true);
    const card = await addCard(doc);
    for (let round = 0; round < ROUNDS; round++) {
      const reset = await admin()
        .from("flashcards")
        .update({ edited_by_user: false, edited_at: null })
        .eq("document_id", doc.id);
      expect(reset.error).toBeNull();
      const [edited, started] = await Promise.all([
        editCard(card, `Runde ${round}?`),
        startRpc(doc, "flashcards", false),
      ]);
      expect(edited.error, `round ${round}`).toBeNull();
      expect(started.error, `round ${round}`).toBeNull();
      const data = started.data as StartData;
      if (data.needsConfirmation) {
        expect(data.editedCount, `round ${round}`).toBe(1);
      } else {
        expect(data.jobId, `round ${round}`).toEqual(expect.any(String));
        expect(await editedAfterBaseline(card, data.jobId!), `round ${round}`).toBe(true);
        await endJob(data.jobId!);
      }
    }
  }, 120_000);

  it("edit vs a running replace_material: P0002 for the edit (replaced), or AS104 with the edit kept", async () => {
    const doc = await makeDoc(true);
    for (let round = 0; round < ROUNDS; round++) {
      const cleared = await admin().from("flashcards").delete().eq("document_id", doc.id);
      expect(cleared.error).toBeNull();
      const cards = [await addCard(doc), await addCard(doc)];
      const jobId = await startJob(doc, "flashcards");
      await setJob(jobId, { status: "running" });
      const [edited, replaced] = await Promise.all([
        editCard(cards[0], `Runde ${round}?`),
        replaceCards(jobId),
      ]);
      const now = await ids("flashcards", doc);
      if (replaced.error) {
        expect(replaced.error.code, `round ${round}`).toBe("AS104");
        expect(edited.error, `round ${round}`).toBeNull();
        expect(now, `round ${round}`).toEqual([...cards].sort());
        const row = await admin().from("flashcards").select("front").eq("id", cards[0]).single();
        expect(row.data?.front).toBe(`Runde ${round}?`);
      } else {
        expect(edited.error?.code, `round ${round}`).toBe("P0002");
        expect(now, `round ${round}`).toHaveLength(CARD_ROWS.length);
        expect(now.some((id) => cards.includes(id))).toBe(false);
      }
      await endJob(jobId);
    }
  }, 120_000);

  it("two concurrent starts: exactly one jobId, the other 23505", async () => {
    const doc = await makeDoc(true);
    for (let round = 0; round < ROUNDS; round++) {
      const results = await Promise.all([
        startRpc(doc, "flashcards", true),
        startRpc(doc, "quiz", true),
      ]);
      const ok = results.filter((r) => !r.error);
      const refused = results.filter((r) => r.error);
      expect(ok, `round ${round}`).toHaveLength(1);
      expect(refused[0]?.error?.code, `round ${round}`).toBe("23505");
      const jobId = (ok[0].data as StartData).jobId!;
      expect(jobId).toEqual(expect.any(String));
      const active = await admin()
        .from("generation_jobs")
        .select("id")
        .eq("document_id", doc.id)
        .in("status", ["queued", "running"]);
      expect(active.data?.map((j) => j.id)).toEqual([jobId]);
      await endJob(jobId);
    }
  }, 120_000);

  it("two concurrent confirmed retries of one edit_conflict job: one succeeds, the other AS102; counted once, one new baseline", async () => {
    const doc = await makeDoc(true);
    await addCard(doc);
    const jobId = await startJob(doc, "flashcards");
    for (let round = 0; round < ROUNDS; round++) {
      await failJob(jobId, "edit_conflict", { conflict_retry_count: 0 });
      const before = await jobRow(jobId);
      const results = await Promise.all([retryRpc(jobId, true), retryRpc(jobId, true)]);
      const ok = results.filter((r) => !r.error);
      expect(ok, `round ${round}`).toHaveLength(1);
      expect(results.find((r) => r.error)?.error?.code, `round ${round}`).toBe("AS102");
      const after = await jobRow(jobId);
      expect(after, `round ${round}`).toMatchObject({
        status: "queued",
        conflict_retry_count: 1,
        retry_count: before.retry_count,
      });
      expect(after.edit_baseline_at).not.toBe(before.edit_baseline_at);
    }
    await endJob(jobId);
  }, 120_000);
});

describe("cleanup", () => {
  it("leaves no active job behind", async () => {
    const { data, error } = await admin()
      .from("generation_jobs")
      .select("id")
      .eq("user_id", userA.id)
      .in("status", ["queued", "running"]);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });
});
