import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { acknowledgeNoticeWith } from "@/features/account/notice";
import { createCourseWith } from "@/features/courses/mutations";
import { askDocument } from "@/features/qa/ask-action";
import { DAILY_QA_CAP } from "@/features/qa/cap";
import { MESSAGE_DOCUMENT_NOT_FOUND, MESSAGE_QA_CAPPED } from "@/features/qa/messages";
import { osloDayStart } from "@/lib/time";
import {
  deleteTestUsers,
  signUpRandomUser,
  testAdminClient,
  userClient,
  type TestUser,
} from "../helpers/supabase";

// Isolation and RPC test for Document Q&A call logging (Story 6.1 + 6.2,
// spec 6 Decisions 3 and 9, AD-15) with two real users on dev:
// - reserve_qa_call / finish_qa_call bound to auth.uid(): a reservation is
//   the caller's own placeholder 'qa' row; finish writes it once; another
//   user (or a second finish) gets P0002; B never reads A's rows.
// - ai_calls table grants are unchanged: authenticated cannot insert,
//   update or delete directly; anon can call neither function.
// - the daily cap of 50 per Europe/Oslo day is enforced inside
//   reserve_qa_call: the refused call writes no row; a row just before Oslo
//   midnight does not count, one exactly at it does (osloDayStart).
// - parallel reservations never let more than 50 through (the advisory lock).
// - the real askDocument Server Action (createClient mocked to the user's
//   own session client, only the Claude client faked; the admin client
//   throws if anything imports it): a found Answer is grounded in the
//   Document's detected language and writes exactly one finished qa row
//   with the cache tokens; a not-found Answer has no pages and no verdict;
//   B asking about A's Document gets "Fant ikke dokumentet." and no row; at
//   the cap the action is refused with no Claude call and no row.
// Rows for the cap are pre-inserted with the test-only admin client. Only
// two users are created and both are deleted at the end (cascade).

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("features/qa must never use the admin client");
  },
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

/** The fake Claude reply for the next calls; every request is recorded. */
const fake = vi.hoisted(() => ({
  reply: null as Record<string, unknown> | null,
  calls: [] as Record<string, unknown>[],
}));
vi.mock("@/lib/ai/client", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/ai/client")>();
  const client = {
    messages: {
      stream: (params: Record<string, unknown>) => {
        fake.calls.push(params);
        const snapshot = {
          stop_reason: "end_turn",
          stop_details: null,
          usage: { input_tokens: 40, output_tokens: 20, cache_creation_input_tokens: 700, cache_read_input_tokens: 0 },
        };
        let listener: ((event: unknown, snap: unknown) => void) | null = null;
        const reply = fake.reply;
        return {
          on(event: string, cb: (event: unknown, snap: unknown) => void) {
            if (event === "streamEvent") listener = cb;
            return this;
          },
          async finalMessage() {
            listener?.({ type: "message_delta" }, snapshot);
            return { ...snapshot, parsed_output: reply };
          },
          abort() {},
        };
      },
    },
  };
  return { ...original, createAiClient: () => client };
});

const MODEL = "claude-haiku-5-5";
const created: string[] = [];
let a: TestUser;
let b: TestUser;
const admin = testAdminClient();

type Reservation = { id: string | null; created_at: string | null; admitted: boolean };

async function reserve(user: TestUser): Promise<Reservation> {
  const { data, error } = await user.client.rpc("reserve_qa_call", { p_model: MODEL });
  if (error) throw new Error(`reserve failed: ${error.code}`);
  return (data as Reservation[])[0];
}

function finishArgs(id: string, outcome = "success") {
  return {
    p_id: id,
    p_model: MODEL,
    p_input_tokens: 1200,
    p_output_tokens: 80,
    p_cache_creation_input_tokens: 9000,
    p_cache_read_input_tokens: 0,
    p_cost_estimate_usd: 0.0021,
    p_duration_ms: 4200,
    p_outcome: outcome,
  };
}

async function qaCount(userId: string, since?: Date): Promise<number> {
  let query = admin.from("ai_calls").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("kind", "qa");
  if (since) query = query.gte("created_at", since.toISOString());
  const { count, error } = await query;
  if (error) throw new Error(`count failed: ${error.code}`);
  return count ?? 0;
}

async function clearQa(userId: string) {
  const { error } = await admin.from("ai_calls").delete().eq("user_id", userId).eq("kind", "qa");
  if (error) throw new Error(`clear failed: ${error.code}`);
}

/** Pre-inserts finished 'qa' rows at the given instants (admin client). */
async function insertQaRows(userId: string, instants: Date[]) {
  if (instants.length === 0) return;
  const { error } = await admin.from("ai_calls").insert(
    instants.map((at) => ({
      user_id: userId,
      kind: "qa",
      model: MODEL,
      input_tokens: 10,
      output_tokens: 1,
      outcome: "success",
      duration_ms: 1,
      created_at: at.toISOString(),
    })),
  );
  if (error) throw new Error(`insert failed: ${error.code}`);
}

beforeAll(async () => {
  a = await signUpRandomUser("qa-a");
  created.push(a.id);
  b = await signUpRandomUser("qa-b");
  created.push(b.id);
});

afterAll(async () => {
  await deleteTestUsers(created);
  for (const id of created) {
    const { data } = await admin.auth.admin.getUserById(id);
    expect(data.user).toBeNull();
  }
});

describe("reserve_qa_call / finish_qa_call (auth.uid())", () => {
  it("reserves the caller's own placeholder 'qa' row and finishes it exactly once", async () => {
    await clearQa(a.id);
    const r = await reserve(a);
    expect(r.admitted).toBe(true);
    expect(r.id).toBeTruthy();
    const { data: row } = await admin.from("ai_calls").select("*").eq("id", r.id!).single();
    expect(row).toMatchObject({
      user_id: a.id,
      kind: "qa",
      job_id: null,
      model: MODEL,
      input_tokens: 0,
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      duration_ms: 0,
      outcome: "error",
    });

    // B cannot finish A's reservation.
    const foreign = await b.client.rpc("finish_qa_call", finishArgs(r.id!));
    expect(foreign.error?.code).toBe("P0002");

    const done = await a.client.rpc("finish_qa_call", finishArgs(r.id!));
    expect(done.error).toBeNull();
    const { data: finished } = await admin.from("ai_calls").select("*").eq("id", r.id!).single();
    expect(finished).toMatchObject({
      input_tokens: 1200,
      output_tokens: 80,
      cache_creation_input_tokens: 9000,
      cache_read_input_tokens: 0,
      duration_ms: 4200,
      outcome: "success",
    });

    // A finished row is no longer a placeholder.
    const again = await a.client.rpc("finish_qa_call", finishArgs(r.id!, "error"));
    expect(again.error?.code).toBe("P0002");
    // An unknown id.
    const unknown = await a.client.rpc("finish_qa_call", finishArgs(crypto.randomUUID()));
    expect(unknown.error?.code).toBe("P0002");
    // An invalid outcome is refused by the table's check.
    const r2 = await reserve(a);
    const bad = await a.client.rpc("finish_qa_call", finishArgs(r2.id!, "capped"));
    expect(bad.error?.code).toBe("23514");
  });

  it("B reads none of A's ai_calls rows; A reads its own", async () => {
    const mine = await a.client.from("ai_calls").select("id").eq("kind", "qa");
    expect(mine.error).toBeNull();
    expect((mine.data ?? []).length).toBeGreaterThan(0);
    const theirs = await b.client.from("ai_calls").select("id").eq("user_id", a.id);
    expect(theirs.error).toBeNull();
    expect(theirs.data).toEqual([]);
  });

  it("authenticated still cannot insert, update or delete ai_calls rows directly", async () => {
    const insert = await a.client.from("ai_calls").insert({ user_id: a.id, kind: "qa", model: MODEL, outcome: "success" });
    expect(insert.error?.code).toBe("42501");
    const update = await a.client.from("ai_calls").update({ outcome: "success" }).eq("user_id", a.id).select("id");
    expect(update.error?.code).toBe("42501");
    const before = await qaCount(a.id);
    const del = await a.client.from("ai_calls").delete().eq("user_id", a.id).select("id");
    expect(del.error?.code).toBe("42501");
    expect(await qaCount(a.id)).toBe(before);
  });

  it("anon can call neither function", async () => {
    const anon = userClient();
    const r = await anon.rpc("reserve_qa_call", { p_model: MODEL });
    expect(r.error?.code).toBe("42501");
    const f = await anon.rpc("finish_qa_call", finishArgs(crypto.randomUUID()));
    expect(f.error?.code).toBe("42501");
  });
});

describe("the daily cap of 50 inside reserve_qa_call", () => {
  it("is the same number as DAILY_QA_CAP", () => {
    expect(DAILY_QA_CAP).toBe(50);
  });

  it("admits the 50th call of the Oslo day, refuses the 51st without writing a row; the day starts at osloDayStart", async () => {
    await clearQa(a.id);
    const dayStart = osloDayStart(new Date());
    const now = Date.now();
    const midDay = Array.from(
      { length: DAILY_QA_CAP - 2 },
      (_, i) => new Date(Math.max(dayStart.getTime() + 1000, now - 60_000) + i),
    );
    // One exactly at Oslo midnight (counts) and one 1 ms before (yesterday).
    await insertQaRows(a.id, [...midDay, dayStart, new Date(dayStart.getTime() - 1)]);
    expect(await qaCount(a.id, dayStart)).toBe(DAILY_QA_CAP - 1);

    const fiftieth = await reserve(a);
    expect(fiftieth.admitted).toBe(true);
    expect(await qaCount(a.id, dayStart)).toBe(DAILY_QA_CAP);

    const fiftyFirst = await reserve(a);
    expect(fiftyFirst).toEqual({ id: null, created_at: null, admitted: false });
    expect(await qaCount(a.id, dayStart)).toBe(DAILY_QA_CAP);

    // B's count is not affected by A's.
    await clearQa(b.id);
    expect((await reserve(b)).admitted).toBe(true);
  });

  it("parallel reservations never let more than 50 through", async () => {
    await clearQa(b.id);
    const dayStart = osloDayStart(new Date());
    const now = Date.now();
    await insertQaRows(
      b.id,
      Array.from({ length: DAILY_QA_CAP - 5 }, (_, i) => new Date(Math.max(dayStart.getTime() + 1000, now - 60_000) + i)),
    );
    const results = await Promise.all(Array.from({ length: 20 }, () => reserve(b)));
    expect(results.filter((r) => r.admitted)).toHaveLength(5);
    expect(await qaCount(b.id, dayStart)).toBe(DAILY_QA_CAP);
  });
});

describe("the askDocument Server Action (user session only, fake Claude)", () => {
  const PAGES = [
    "Fremmednøkler sikrer referanseintegritet mellom tabeller.",
    "Primærnøkler identifiserer hver rad entydig.",
    "Indekser gjør oppslag raskere.",
  ];
  let docA: string;

  async function makeReadyDocument(user: TestUser, language: string): Promise<string> {
    const course = await createCourseWith(user.client, { name: "Q&A-test" });
    if (!course.ok) throw new Error(course.error);
    const id = randomUUID();
    const { error } = await admin.from("documents").insert({
      id,
      user_id: user.id,
      course_id: course.data.id,
      file_name: "uke11.pdf",
      storage_path: `${user.id}/${id}/uke11.pdf`,
      size_bytes: 1000,
      page_count: PAGES.length,
      status: "ready",
      detected_language: language,
      // Review V3: output_language differs, so only detected_language can explain the result.
      output_language: language === "en" ? "nb" : "en",
    });
    if (error) throw new Error(`document insert failed: ${error.code}`);
    const pages = PAGES.map((text, i) => ({ user_id: user.id, document_id: id, page_number: i + 1, text }));
    const written = await admin.from("document_pages").insert(pages);
    if (written.error) throw new Error(`pages insert failed: ${written.error.code}`);
    return id;
  }

  beforeAll(async () => {
    for (const user of [a, b]) {
      const ack = await acknowledgeNoticeWith(user.client);
      if (!ack.ok) throw new Error(ack.error);
    }
    docA = await makeReadyDocument(a, "nb");
  });

  it("a found Answer is grounded (nb) and writes one finished qa row with the cache tokens", async () => {
    await clearQa(a.id);
    createClientMock.mockResolvedValue(a.client);
    fake.calls.length = 0;
    fake.reply = { found: true, answer: "Fremmednøkler sikrer referanseintegritet mellom tabeller.", source_pages: [1] };
    const result = await askDocument(docA, "Hva gjør fremmednøkler?", []);
    expect(result).toEqual({
      ok: true,
      answer: {
        found: true,
        text: "Fremmednøkler sikrer referanseintegritet mellom tabeller.",
        sourcePages: [1],
        status: "verified",
        reason: null,
      },
    });
    expect(fake.calls).toHaveLength(1);
    const { data: rows } = await admin.from("ai_calls").select("*").eq("user_id", a.id).eq("kind", "qa");
    expect(rows).toHaveLength(1);
    expect(rows![0]).toMatchObject({
      job_id: null,
      input_tokens: 40,
      output_tokens: 20,
      cache_creation_input_tokens: 700,
      cache_read_input_tokens: 0,
      outcome: "success",
    });
  });

  it("an Answer not supported by its page is unverified with the Norwegian reason", async () => {
    createClientMock.mockResolvedValue(a.client);
    fake.reply = { found: true, answer: "Kvantefysikk forklarer solsystemets bevegelse.", source_pages: [3] };
    const result = await askDocument(docA, "Hva handler side 3 om?", [{ question: "Hva gjør fremmednøkler?", answer: "De sikrer integritet." }]);
    expect(result).toMatchObject({ ok: true, answer: { found: true, status: "unverified", sourcePages: [3] } });
    expect(result.ok && result.answer.reason).toBe("Innholdet samsvarer ikke tydelig med teksten på side 3.");
    // The history went into its own blocks after the cached document block.
    const content = (fake.calls.at(-1)!.messages as { content: { text: string }[] }[])[0].content;
    expect(content[1].text).toContain("<earlier_question>");
    expect(content[1].text).toContain("<student_question>");
  });

  it("a not-found Answer has no pages, no verdict and no reason", async () => {
    createClientMock.mockResolvedValue(a.client);
    fake.reply = { found: false, answer: "Dokumentet sier ikke noe om dette.", source_pages: [] };
    const result = await askDocument(docA, "Hvem vant VM i 1994?", []);
    expect(result).toEqual({
      ok: true,
      answer: { found: false, text: "Dokumentet sier ikke noe om dette.", sourcePages: [], status: null, reason: null },
    });
  });

  it("B asking about A's Document: not found, no Claude call, no row", async () => {
    await clearQa(b.id);
    createClientMock.mockResolvedValue(b.client);
    fake.calls.length = 0;
    const result = await askDocument(docA, "Hva gjør fremmednøkler?", []);
    expect(result).toEqual({ ok: false, error: MESSAGE_DOCUMENT_NOT_FOUND });
    expect(fake.calls).toHaveLength(0);
    expect(await qaCount(b.id)).toBe(0);
  });

  it("V3: an en Document (output_language nb) is answered and grounded in English", async () => {
    const docEn = await makeReadyDocument(a, "en");
    await clearQa(a.id);
    createClientMock.mockResolvedValue(a.client);
    fake.calls.length = 0;
    fake.reply = { found: true, answer: "Quantum physics explains planetary orbits.", source_pages: [2] };
    const result = await askDocument(docEn, "What does page 2 say?", []);
    expect(String(fake.calls[0].system)).toContain("Write the answer in English");
    expect(result).toMatchObject({
      ok: true,
      answer: { found: true, status: "unverified", reason: "The content does not clearly match the text on page 2." },
    });
  });

  it("V11: finish_qa_call refuses the caller's own non-qa placeholder (kind = 'qa' is required)", async () => {
    const { data: row, error } = await admin
      .from("ai_calls")
      .insert({ user_id: a.id, kind: "feedback", model: MODEL, outcome: "error" })
      .select("id")
      .single();
    if (error || !row) throw new Error(`insert failed: ${error?.code}`);
    const finish = await a.client.rpc("finish_qa_call", finishArgs(row.id));
    expect(finish.error?.code).toBe("P0002");
    const { data: after } = await admin.from("ai_calls").select("outcome, input_tokens").eq("id", row.id).single();
    expect(after).toEqual({ outcome: "error", input_tokens: 0 });
    await admin.from("ai_calls").delete().eq("id", row.id);
  });

  it("at the cap: refused with the limit message, no Claude call, no new row", async () => {
    await clearQa(a.id);
    const dayStart = osloDayStart(new Date());
    const now = Date.now();
    await insertQaRows(
      a.id,
      Array.from({ length: DAILY_QA_CAP }, (_, i) => new Date(Math.max(dayStart.getTime() + 1000, now - 60_000) + i)),
    );
    createClientMock.mockResolvedValue(a.client);
    fake.calls.length = 0;
    const result = await askDocument(docA, "Hva gjør fremmednøkler?", []);
    expect(result).toEqual({ ok: false, error: MESSAGE_QA_CAPPED, capped: true });
    expect(MESSAGE_QA_CAPPED).toContain("50");
    expect(fake.calls).toHaveLength(0);
    expect(await qaCount(a.id, dayStart)).toBe(DAILY_QA_CAP);
  });
});
