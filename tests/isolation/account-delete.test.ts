import { createServerClient } from "@supabase/ssr";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { deleteMobileUser, mobileAdminClient, seedMobileUser, type MobileSeed } from "../e2e/mobile-seed";

// Story 7.1 (spec 7.1 task 4, FR4, AD-3, AD-10, AD-15) against the dev
// project, with the real deleteAccount Server Action:
// - user A is seeded with rows in all 15 public tables (the mobile-layout
//   seed plus flashcard_marks, question_skips and ai_calls) and Storage
//   objects under {userId}/ (the seed's uploaded PDFs plus one orphan with no
//   documents row);
// - user B first tries A's email in B's own session: refused, nothing
//   deleted (Decision 5);
// - A deletes the account: every table has 0 rows for A, the prefix is empty,
//   getUserById is 404, A can no longer sign in, and the session cookies of
//   A's server client were cleared (spec 5.1 step 6, verified here).
// createClient is mocked to a real @supabase/ssr server client over an
// in-memory cookie jar, signed in as the user. Users are admin-created (no
// sign-up rate limit) and deleted at the end if anything is left.

const clientRef = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => clientRef.client }));

import { deleteAccount } from "@/features/account/delete-account-action";
import { MESSAGE_EMAIL_MISMATCH } from "@/features/account/delete-messages";

const TABLES = [
  "ai_calls",
  "courses",
  "document_pages",
  "documents",
  "flashcard_marks",
  "flashcards",
  "generation_jobs",
  "key_concepts",
  "profiles",
  "question_answers",
  "question_skips",
  "questions",
  "quiz_attempt_questions",
  "quiz_attempts",
  "summary_points",
] as const;

const admin = mobileAdminClient();
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

type Jar = Map<string, string>;

/** A server client over an in-memory cookie jar, signed in with the password. */
async function signedInServerClient(email: string, password: string): Promise<{ client: unknown; jar: Jar }> {
  const jar: Jar = new Map();
  const client = createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => {
        for (const { name, value, options } of cookies) {
          if (!value || options?.maxAge === 0) jar.delete(name);
          else jar.set(name, value);
        }
      },
    },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`sign-in failed: ${error.code ?? error.status}`);
  return { client, jar };
}

const authCookies = (jar: Jar) => [...jar.keys()].filter((name) => name.includes("auth-token"));

async function counts(userId: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of TABLES) {
    const { count, error } = await admin.from(table).select("user_id", { count: "exact", head: true }).eq("user_id", userId);
    if (error) throw new Error(`${table} count failed: ${error.code}`);
    out[table] = count ?? 0;
  }
  return out;
}

async function storagePaths(prefix: string): Promise<string[]> {
  const { data, error } = await admin.storage.from("documents").list(prefix, { limit: 1000 });
  if (error) throw new Error(`storage list failed: ${error.name}`);
  const paths: string[] = [];
  for (const entry of data ?? []) {
    const path = `${prefix}/${entry.name}`;
    if (entry.id === null) paths.push(...(await storagePaths(path)));
    else paths.push(path);
  }
  return paths;
}

let a: MobileSeed;
let b: { id: string; email: string; password: string };
const leftovers: string[] = [];

beforeAll(async () => {
  a = await seedMobileUser();
  leftovers.push(a.userId);
  const id = a.userId;

  // The three tables the seed does not fill.
  const { data: card } = await admin.from("flashcards").select("id").eq("user_id", id).limit(1).single();
  const mark = await admin.from("flashcard_marks").insert({ flashcard_id: card!.id, user_id: id, mark: "knew" });
  if (mark.error) throw new Error(`flashcard_marks insert failed: ${mark.error.code}`);
  const { data: shortQuestion } = await admin
    .from("questions")
    .select("id")
    .eq("user_id", id)
    .eq("document_id", a.docA)
    .eq("type", "short_answer")
    .limit(1)
    .single();
  const skip = await admin
    .from("question_skips")
    .insert({ attempt_id: a.openAttempt, question_id: shortQuestion!.id, user_id: id });
  if (skip.error) throw new Error(`question_skips insert failed: ${skip.error.code}`);
  const call = await admin.from("ai_calls").insert({ user_id: id, kind: "qa", model: "claude-haiku-5-5", outcome: "success" });
  if (call.error) throw new Error(`ai_calls insert failed: ${call.error.code}`);
  // An orphan object (no documents row) under A's prefix.
  const orphan = await admin.storage
    .from("documents")
    .upload(`${id}/${randomUUID()}/orphan.pdf`, new Uint8Array([37, 80, 68, 70]), { contentType: "application/pdf" });
  if (orphan.error) throw new Error(`orphan upload failed: ${orphan.error.name}`);

  const email = `e2e-mobile-b-${Date.now()}-${randomUUID().slice(0, 8)}@aistudybuddy-test.dev`;
  const password = `E2e-${randomUUID()}`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(`createUser failed: ${created.error?.code}`);
  b = { id: created.data.user.id, email, password };
  leftovers.push(b.id);
}, 120_000);

afterAll(async () => {
  for (const id of leftovers) {
    const { data } = await admin.auth.admin.getUserById(id);
    if (data.user) await deleteMobileUser(id);
  }
}, 120_000);

/** Every public table the migrations create (review T8/V6: the list above must not go stale). */
function migrationTables(): string[] {
  const dir = join(process.cwd(), "supabase", "migrations");
  const names = new Set<string>();
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".sql"))) {
    const sql = readFileSync(join(dir, file), "utf8");
    for (const match of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?public\.(\w+)/gi)) names.add(match[1].toLowerCase());
  }
  return [...names].sort();
}

describe("deleteAccount against dev", () => {
  it("TABLES is every public table the migrations create", () => {
    expect([...TABLES].sort()).toEqual(migrationTables());
  });

  it("the seed fills every one of the 15 tables and Storage for A", async () => {
    const before = await counts(a.userId);
    for (const table of TABLES) expect(before[table], table).toBeGreaterThan(0);
    expect((await storagePaths(a.userId)).length).toBeGreaterThanOrEqual(2);
  });

  it("B with A's email (B's own session): refused, nothing of A's (or B's) deleted", async () => {
    const before = await counts(a.userId);
    const objects = await storagePaths(a.userId);
    clientRef.client = (await signedInServerClient(b.email, b.password)).client;
    expect(await deleteAccount(a.email)).toEqual({ ok: false, error: MESSAGE_EMAIL_MISMATCH });
    expect(await counts(a.userId)).toEqual(before);
    expect(await storagePaths(a.userId)).toEqual(objects);
    expect((await admin.auth.admin.getUserById(b.id)).data.user).not.toBeNull();
  });

  it("A deletes the account: no rows, no objects, no user, no sign-in, session cookies cleared", async () => {
    const session = await signedInServerClient(a.email, a.password);
    expect(authCookies(session.jar).length).toBeGreaterThan(0);
    clientRef.client = session.client;

    expect(await deleteAccount(`  ${a.email.toUpperCase()} `)).toEqual({ ok: true });

    const after = await counts(a.userId);
    for (const table of TABLES) expect(after[table], table).toBe(0);
    expect(await storagePaths(a.userId)).toEqual([]);
    const gone = await admin.auth.admin.getUserById(a.userId);
    expect(gone.data.user).toBeNull();
    expect(gone.error?.status).toBe(404);
    // Spec 5.1 step 6: the session cookies were cleared.
    expect(authCookies(session.jar)).toEqual([]);
    // The email can no longer sign in.
    const fresh = createServerClient(url, publishableKey, { cookies: { getAll: () => [], setAll: () => {} } });
    const login = await fresh.auth.signInWithPassword({ email: a.email, password: a.password });
    expect(login.error?.code).toBe("invalid_credentials");
    expect(login.data.session).toBeNull();
    // B is untouched.
    expect((await admin.auth.admin.getUserById(b.id)).data.user).not.toBeNull();
  }, 60_000);
});
