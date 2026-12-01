import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { makeTextPdf } from "../helpers/pdf";
import {
  E2E_CORRECT_OPTION,
  E2E_FILE_NAME,
  E2E_FIRST_OPTIONS,
  E2E_FIRST_QUESTION,
  E2E_PAGE_TEXTS,
  E2E_WRONG_OPTION,
} from "./fixture";
import { assertDevSupabase } from "./guards";

// The Tier 1 core loop (Story 3.4, AD-15, NFR12, I/O 17–19), against the
// Supabase DEV project with Claude replaced by the fake Anthropic server
// (playwright.config.ts starts both servers): sign up through the real UI
// (email confirmation is off on dev) → create a Course → "Last opp" →
// accept «Om databehandling» → upload the fixture PDF ("Klar") → "Lag
// studiemateriell" (four mocked generation calls) → "Ta quiz" → option 1 on
// the first Question ("Feil") → the Course page shows "1 svakt punkt" in
// the group e2e-databaser.pdf → a new attempt with option 0 ("Riktig") → the
// Course page shows the empty state. Then the fake server must have had
// exactly one call per generation kind and no other call (the short answer
// is never submitted, so no feedback call). afterAll deletes the user's
// Storage objects, then the user (the cascade removes the rows), with the
// admin client — dev only, never prod.
// Review patch (2026-11-24): the admin client is built only after the dev
// guard (tests/e2e/guards.ts) has passed (B1/E1/V3); before the test, users
// left by an interrupted earlier run (email prefix E2E_EMAIL_PREFIX only —
// the isolation tests' users on the same domain are left alone) are swept
// the same way, Storage first; after the cleanup the user has 0 rows in
// documents, quiz_attempts and question_answers (V13); the fake server must
// also report keyMismatch 0, i.e. the app server sent the dummy key (V2).

/** Only this run's kind of user is ever swept (never the isolation tests'). */
const E2E_EMAIL_PREFIX = "e2e-weak-points-";
const E2E_EMAIL_DOMAIN = "@aistudybuddy-test.dev";
const EMAIL = `${E2E_EMAIL_PREFIX}${Date.now()}${E2E_EMAIL_DOMAIN}`;
const PASSWORD = `E2e-${randomUUID()}`;
const COURSE_NAME = "E2E Databaser";
const EMPTY_TEXT = "Ingen svake punkter akkurat nå. Bra jobba!";
const BUCKET = "documents";

test.describe.configure({ mode: "serial" });

function adminClient() {
  // Never prod: the same check as playwright.config.ts, before the secret is used.
  assertDevSupabase(process.env);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) throw new Error("Mangler NEXT_PUBLIC_SUPABASE_URL eller SUPABASE_SECRET_KEY i .env.local");
  return createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
}

type Admin = ReturnType<typeof adminClient>;

/** The ids of every user whose email matches. */
async function findUserIds(admin: Admin, matches: (email: string) => boolean): Promise<string[]> {
  const ids: string[] = [];
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`listUsers failed: ${error.code ?? error.status}`);
    ids.push(...data.users.filter((user) => matches(user.email ?? "")).map((user) => user.id));
    if (data.users.length < 200) break;
  }
  return ids;
}

/** The test user's id, or null when the sign-up never happened. */
async function findUserId(admin: Admin): Promise<string | null> {
  return (await findUserIds(admin, (email) => email === EMAIL))[0] ?? null;
}

/** A user left by an earlier E2E run (this prefix and domain only). */
const isE2eUser = (email: string) => email.startsWith(E2E_EMAIL_PREFIX) && email.endsWith(E2E_EMAIL_DOMAIN);

/** Deletes the user's Storage objects, then the user (the cascade removes the rows). */
async function deleteUserAndFiles(admin: Admin, userId: string): Promise<void> {
  const paths = await storagePaths(admin, userId);
  if (paths.length > 0) {
    const removed = await admin.storage.from(BUCKET).remove(paths);
    if (removed.error) throw new Error(`storage remove failed: ${removed.error.name}`);
  }
  expect(await storagePaths(admin, userId)).toEqual([]);
  const deleted = await admin.auth.admin.deleteUser(userId);
  if (deleted.error) throw new Error(`deleteUser failed: ${deleted.error.code ?? deleted.error.status}`);
}

/** Every object path under `prefix` in the bucket (folders listed recursively). */
async function storagePaths(admin: ReturnType<typeof adminClient>, prefix: string): Promise<string[]> {
  const { data, error } = await admin.storage.from(BUCKET).list(prefix, { limit: 1000 });
  if (error) throw new Error(`storage list failed: ${error.name}`);
  const paths: string[] = [];
  for (const entry of data ?? []) {
    const path = `${prefix}/${entry.name}`;
    // A folder has no id.
    if (entry.id === null) paths.push(...(await storagePaths(admin, path)));
    else paths.push(path);
  }
  return paths;
}

test.beforeAll(async () => {
  // Users left behind by an interrupted earlier run.
  const admin = adminClient();
  for (const userId of await findUserIds(admin, isE2eUser)) {
    await deleteUserAndFiles(admin, userId);
  }
  expect(await findUserIds(admin, isE2eUser)).toEqual([]);
});

test.afterAll(async () => {
  const admin = adminClient();
  const userId = await findUserId(admin);
  if (!userId) return;
  await deleteUserAndFiles(admin, userId);
  expect(await findUserId(admin)).toBeNull();
  // The cascade removed the user's rows too.
  for (const table of ["documents", "quiz_attempts", "question_answers"]) {
    const { data, error } = await admin.from(table).select("user_id").eq("user_id", userId);
    if (error) throw new Error(`${table} read failed: ${error.code}`);
    expect(data, table).toEqual([]);
  }
});

/** The Weak Point section of the Course page, or the empty state. */
const weakPoints = (page: Page) => page.locator("[data-weak-points]");

async function answerFirstQuestion(page: Page, documentUrl: string, option: number, verdict: string) {
  await page.goto(documentUrl);
  await page.getByRole("button", { name: "Ta quiz" }).click();
  await page.waitForURL(/\/documents\/[^/]+\/quiz\/[^/]+$/);
  await expect(page.getByRole("heading", { name: "Spørsmål 1 av 5" })).toBeVisible();
  await expect(page.getByText(E2E_FIRST_QUESTION, { exact: true })).toBeVisible();
  await page.getByRole("radio", { name: E2E_FIRST_OPTIONS[option], exact: true }).click();
  await page.getByRole("button", { name: "Svar", exact: true }).click();
  await expect(page.getByRole("heading", { level: 3, name: verdict, exact: true })).toBeVisible();
}

/** The fake Anthropic server's call counters (shared across projects in one run). */
async function readFakeStats(): Promise<Record<string, number>> {
  return (await (await fetch(`${process.env.FAKE_ANTHROPIC_URL}/__stats`)).json()) as Record<string, number>;
}

test("register → upload → generate → quiz → Weak Points (Tier 1 core loop)", async ({ page }) => {
  const started = Date.now();
  const statsBefore = await readFakeStats();
  const timings: Record<string, number> = {};
  const mark = (step: string) => {
    timings[step] = Math.round((Date.now() - started) / 1000);
  };

  // Sign up through the real form.
  await page.goto("/auth/sign-up");
  await page.getByLabel("E-post").fill(EMAIL);
  await page.getByLabel("Passord", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Gjenta passordet").fill(PASSWORD);
  await page.getByRole("button", { name: "Registrer deg" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/auth/"));
  mark("signed up");

  // A Course, then its page.
  await page.goto("/courses");
  await page.getByLabel("Nytt kurs").fill(COURSE_NAME);
  await page.getByRole("button", { name: "Opprett kurs" }).click();
  await page.getByRole("link", { name: COURSE_NAME, exact: true }).click();
  await page.waitForURL(/\/courses\/[0-9a-f-]{36}$/);
  const courseUrl = new URL(page.url()).pathname;
  await expect(page.getByText(EMPTY_TEXT)).toBeVisible();
  mark("course created");

  // "Last opp", accept the notice, upload the fixture PDF.
  await page.getByRole("link", { name: "Last opp" }).click();
  const notice = page.getByRole("dialog", { name: "Om databehandling" });
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "Jeg forstår" }).click();
  await expect(notice).toBeHidden();
  await page.locator('input[type="file"]').setInputFiles({
    name: E2E_FILE_NAME,
    mimeType: "application/pdf",
    buffer: Buffer.from(makeTextPdf([...E2E_PAGE_TEXTS])),
  });
  const uploads = page.getByRole("list", { name: "Filer som lastes opp" });
  await expect(uploads.getByText("Klar", { exact: true })).toBeVisible({ timeout: 90_000 });
  mark("uploaded");

  // Open the Document and generate (mocked Claude).
  await page.goto(courseUrl);
  await page.getByRole("list", { name: "Dokumenter" }).getByRole("link", { name: E2E_FILE_NAME }).click();
  await page.waitForURL(/\/documents\/[0-9a-f-]{36}$/);
  const documentUrl = new URL(page.url()).pathname;
  await page.getByRole("radio", { name: /^Standard/ }).check();
  await page.getByRole("radio", { name: "Norsk", exact: true }).check();
  await page.getByRole("button", { name: "Lag studiemateriell" }).click();
  const takeQuiz = page.getByRole("button", { name: "Ta quiz" });
  // The page refreshes itself when the job ends (Realtime); a reload covers
  // a missed event.
  await expect(async () => {
    if (!(await takeQuiz.isVisible())) await page.reload();
    await expect(takeQuiz).toBeVisible({ timeout: 10_000 });
  }).toPass({ timeout: 240_000, intervals: [5_000] });
  mark("generated");

  // First attempt: a wrong answer on the first Question → one Weak Point.
  await answerFirstQuestion(page, documentUrl, E2E_WRONG_OPTION, "Feil");
  await page.goto(courseUrl);
  const list = weakPoints(page);
  await expect(list.getByRole("heading", { level: 2, name: "1 svakt punkt" })).toBeVisible();
  await expect(list.getByRole("heading", { level: 3, name: E2E_FILE_NAME })).toBeVisible();
  await expect(list.getByText(E2E_FIRST_QUESTION, { exact: true })).toBeVisible();
  await expect(list.getByText(`Kilde: ${E2E_FILE_NAME},`)).toBeVisible();
  mark("weak point shown");

  // Second attempt: the right answer → the Weak Point is gone.
  await answerFirstQuestion(page, documentUrl, E2E_CORRECT_OPTION, "Riktig");
  await page.goto(courseUrl);
  await expect(page.getByText(EMPTY_TEXT)).toBeVisible();
  await expect(weakPoints(page)).toHaveCount(0);
  mark("weak point gone");

  // Exactly the four generation calls of THIS run, one per kind, nothing
  // else, and every call carried the dummy key (V2). The fake server's
  // counters are shared by every project in one Playwright run (Story 5.5:
  // core-loop can run in chromium, firefox and webkit), so the check is on
  // the difference from the counters read before this run started.
  const after = await readFakeStats();
  const stats = Object.fromEntries(
    Object.entries(after).map(([kind, count]) => [kind, count - (statsBefore[kind] ?? 0)]),
  );
  expect(stats).toEqual({ summaries: 1, key_concepts: 1, flashcards: 1, quiz: 1, qa: 0, other: 0, keyMismatch: 0 });

  console.log(`timings (s since start): ${JSON.stringify(timings)}`);
  console.log(`fake server stats: ${JSON.stringify(stats)}`);
});
