import { expect, test, type Page } from "@playwright/test";
import {
  BUCKET,
  deleteMobileUser,
  mobileAdminClient,
  seedMobileUser,
  sweepMobileUsers,
  type MobileSeed,
} from "./mobile-seed";

// Document Q&A end to end (Story 6.1 + 6.2, FR30-FR32, AD-15, NFR12; spec
// 6, task 7) against dev with Claude replaced by the fake Anthropic server
// (tests/e2e/fake-anthropic-server.mjs answers the Q&A schema: page 1's text
// with source page 1, "Enklere sagt: …" for a follow-up, not found for a
// question naming VM). Seeded with the mobile-layout test's admin-created
// user (no sign-up through the UI, no real Claude call).
// - "Spør dokumentet" from the Document page; a question gives a verified
//   Answer with its source chip; the chip opens the source view on page 1;
// - a follow-up is answered as one ("Enklere sagt: …") with the earlier turn
//   still shown; a question that is not in the Document has no badge or chip;
// - the session (Decision 5): kept across a page of the same Document (S1),
//   new after the Course page (S5) and after a reload (S7);
// - exactly one fake 'qa' call per question, no other call, the dummy key,
//   and one finished ai_calls row (kind 'qa') per question, written without
//   the admin client.

test.describe.configure({ mode: "serial" });

let seed: MobileSeed | null = null;

test.beforeAll(async () => {
  await sweepMobileUsers();
  seed = await seedMobileUser();
});

test.afterAll(async () => {
  if (!seed) return;
  await deleteMobileUser(seed.userId);
  const objects = await mobileAdminClient().storage.from(BUCKET).list(seed.userId);
  expect(objects.data ?? []).toEqual([]);
});

async function readFakeStats(): Promise<Record<string, number>> {
  return (await (await fetch(`${process.env.FAKE_ANTHROPIC_URL}/__stats`)).json()) as Record<string, number>;
}

async function logIn(page: Page, s: MobileSeed) {
  await page.goto("/auth/login", { waitUntil: "commit" });
  await page.getByLabel("E-post").fill(s.email);
  await page.getByLabel("Passord").fill(s.password);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.getByRole("button", { name: "Logg inn" }).click();
  await page.waitForURL(/\/courses$/);
}

/** The visible Q&A page (cacheComponents keeps hidden pages in the DOM). */
const qa = (page: Page) => page.locator("main:visible");
const conversation = (page: Page) => qa(page).getByRole("list", { name: "Samtalen" });

async function ask(page: Page, question: string) {
  await qa(page).getByLabel("Ditt spørsmål").fill(question);
  await qa(page).getByRole("button", { name: "Spør", exact: true }).click();
}

async function openQa(page: Page, documentId: string) {
  await page.locator(`a[href="/documents/${documentId}/spor-dokumentet"]:visible`).click();
  await page.waitForURL(new RegExp(`/documents/${documentId}/spor-dokumentet$`));
  await expect(qa(page).getByRole("heading", { level: 1, name: "Spør dokumentet" })).toBeVisible();
}

test("ask, open a source, follow up; the session ends when the Document is left", async ({ page }) => {
  const s = seed!;
  const before = await readFakeStats();
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => {
    // As in mobile-layout.spec.ts: WebKit reports a same-origin RSC prefetch
    // cancelled by the next navigation as "Fetch API cannot load …?_rsc=… due
    // to access control checks" (Playwright splits it at the first colon).
    const text = `${error.name}: ${error.message}`;
    if (/Fetch API cannot load https?: ?\/*localhost:\d+\/\S*[?&]_rsc=\S+ due to access control checks/.test(text)) return;
    pageErrors.push(text);
  });
  await logIn(page, s);

  // From the Document page.
  await page.goto(`/documents/${s.docA}`);
  await openQa(page, s.docA);
  await expect(qa(page).getByText(/Still et spørsmål om dokumentet/)).toBeVisible();

  // 1. A question: a verified Answer (page 1's own text) with its source chip.
  await ask(page, "Hva handler side 1 om?");
  await expect(qa(page).getByText("Leter i dokumentet …")).toBeVisible();
  const first = conversation(page).locator("[data-qa-answer]").first();
  await expect(first).toHaveAttribute("data-qa-answer", "verified", { timeout: 30_000 });
  await expect(first.getByText("Verifisert")).toBeVisible();
  await expect(first.getByText("Sjekkes")).toHaveCount(0);

  // 2. The chip opens the source view on page 1, the Answer pinned.
  await first.getByRole("button", { name: /^s\. 1/ }).click();
  await expect(page.getByRole("heading", { name: /Side 1 av \d+/ }).first()).toBeVisible();
  await expect(page.locator("canvas:visible").first()).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: /Side 1 av \d+/ })).toHaveCount(0);

  // 3. A follow-up builds on the earlier turn, which is still shown.
  await ask(page, "Forklar det enklere.");
  const answers = conversation(page).locator("[data-qa-answer]");
  await expect(answers).toHaveCount(2, { timeout: 30_000 });
  await expect(answers.nth(1)).toContainText("Enklere sagt:");
  await expect(conversation(page).getByText("Hva handler side 1 om?")).toBeVisible();

  // 4. Not in the Document: no badge, no chip.
  await ask(page, "Hvem vant VM i 1994?");
  await expect(answers).toHaveCount(3, { timeout: 30_000 });
  const notFound = answers.nth(2);
  await expect(notFound).toHaveAttribute("data-qa-answer", "not-found");
  await expect(notFound).toContainText("Dokumentet sier ikke noe om dette.");
  await expect(notFound.getByText(/Verifisert|Ikke verifisert|Sjekkes/)).toHaveCount(0);
  await expect(notFound.getByRole("button", { name: /^s\. / })).toHaveCount(0);

  // S1: another page of the same Document and back keeps the session.
  await qa(page).getByRole("link", { name: "Tilbake til dokumentet" }).click();
  await page.waitForURL(new RegExp(`/documents/${s.docA}$`));
  await page.locator(`a[href="/documents/${s.docA}/sammendrag"]:visible`).first().click();
  await page.waitForURL(new RegExp(`/documents/${s.docA}/sammendrag$`));
  await page.locator("main:visible").getByRole("link", { name: "Tilbake til dokumentet" }).click();
  await page.waitForURL(new RegExp(`/documents/${s.docA}$`));
  await openQa(page, s.docA);
  await expect(conversation(page).locator("[data-qa-answer]")).toHaveCount(3);

  // S5: the Course page, then back to the same Document: a new, empty session,
  // with no draft and no announcement left in the kept page (review V1).
  await qa(page).getByLabel("Ditt spørsmål").fill("Et utkast som ikke sendes");
  await qa(page).getByRole("link", { name: "Tilbake til dokumentet" }).click();
  await page.waitForURL(new RegExp(`/documents/${s.docA}$`));
  await page.locator("main:visible").getByRole("link", { name: "Tilbake til kurset" }).click();
  await page.waitForURL(new RegExp(`/courses/${s.courseId}$`));
  await page.goBack();
  await page.waitForURL(new RegExp(`/documents/${s.docA}$`));
  await openQa(page, s.docA);
  await expect(qa(page).getByText(/Still et spørsmål om dokumentet/)).toBeVisible();
  await expect(qa(page).getByRole("list", { name: "Samtalen" })).toHaveCount(0);
  await expect(qa(page).getByLabel("Ditt spørsmål")).toHaveValue("");
  await expect(qa(page).locator("[data-qa-live]")).toHaveText("");

  // S3 (review V2): A → B → A. Ask on A and leave a draft, open B's Q&A (an
  // empty session of its own), ask there, then come back to A: empty.
  // The UI has no direct A → B link, so the way goes through the Course page.
  await ask(page, "Hva handler side 1 om?");
  await expect(conversation(page).locator("[data-qa-answer]")).toHaveCount(1, { timeout: 30_000 });
  await qa(page).getByLabel("Ditt spørsmål").fill("Utkast på A");
  await qa(page).getByRole("link", { name: "Tilbake til dokumentet" }).click();
  await page.waitForURL(new RegExp(`/documents/${s.docA}$`));
  await page.locator("main:visible").getByRole("link", { name: "Tilbake til kurset" }).click();
  await page.waitForURL(new RegExp(`/courses/${s.courseId}$`));
  await page.locator(`a[href="/documents/${s.docB}"]:visible`).first().click();
  await page.waitForURL(new RegExp(`/documents/${s.docB}$`));
  await openQa(page, s.docB);
  await expect(qa(page).getByRole("list", { name: "Samtalen" })).toHaveCount(0);
  await ask(page, "Hva handler side 1 om?");
  await expect(conversation(page).locator("[data-qa-answer]")).toHaveCount(1, { timeout: 30_000 });
  await qa(page).getByRole("link", { name: "Tilbake til dokumentet" }).click();
  await page.waitForURL(new RegExp(`/documents/${s.docB}$`));
  await page.locator("main:visible").getByRole("link", { name: "Tilbake til kurset" }).click();
  await page.waitForURL(new RegExp(`/courses/${s.courseId}$`));
  await page.locator(`a[href="/documents/${s.docA}"]:visible`).first().click();
  await page.waitForURL(new RegExp(`/documents/${s.docA}$`));
  await openQa(page, s.docA);
  await expect(qa(page).getByRole("list", { name: "Samtalen" })).toHaveCount(0);
  await expect(qa(page).getByLabel("Ditt spørsmål")).toHaveValue("");
  await expect(qa(page).locator("[data-qa-live]")).toHaveText("");

  // S7: a reload starts a new, empty session too.
  await ask(page, "Hva handler side 1 om?");
  await expect(conversation(page).locator("[data-qa-answer]")).toHaveCount(1, { timeout: 30_000 });
  await page.reload();
  await expect(qa(page).getByText(/Still et spørsmål om dokumentet/)).toBeVisible();

  // Exactly the six Q&A calls of this run (S3 added two), nothing else, the dummy key.
  const after = await readFakeStats();
  const delta = Object.fromEntries(Object.entries(after).map(([k, v]) => [k, v - (before[k] ?? 0)]));
  expect(delta).toEqual({ summaries: 0, key_concepts: 0, flashcards: 0, quiz: 0, qa: 6, other: 0, keyMismatch: 0 });

  // One finished ai_calls row per question, kind 'qa', no job.
  const { data: rows, error } = await mobileAdminClient()
    .from("ai_calls")
    .select("kind, job_id, outcome, duration_ms")
    .eq("user_id", s.userId)
    .eq("kind", "qa");
  expect(error).toBeNull();
  expect(rows).toHaveLength(6);
  for (const row of rows ?? []) {
    expect(row).toMatchObject({ kind: "qa", job_id: null, outcome: "success" });
  }
  expect(pageErrors).toEqual([]);
});

// Story 6 review E9c (polish 2026-12-06): on a phone the source view is a
// full-screen Sheet. An Answer that arrives while it is open must not move
// focus to the Textarea behind it; closing the Sheet returns focus to the
// chip that opened it, as everywhere else.
test("mobile: an Answer that arrives while the source Sheet is open leaves focus in the Sheet", async ({ page }) => {
  const s = seed!;
  await page.setViewportSize({ width: 390, height: 844 });
  await logIn(page, s);
  await page.goto(`/documents/${s.docA}`);
  await openQa(page, s.docA);
  // WebKit: a question typed before hydration is wiped by it ("Skriv et
  // spørsmål først."); wait until the page has settled.
  await page.waitForLoadState("networkidle").catch(() => {});

  await ask(page, "Hva handler side 1 om?");
  const answers = conversation(page).locator("[data-qa-answer]");
  await expect(answers.first()).toHaveAttribute("data-qa-answer", "verified", { timeout: 30_000 });

  // Hold the next question's Server Action back, so the Sheet can be opened
  // while the Answer is on its way.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/documents/${s.docA}/spor-dokumentet`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await held;
    await route.continue();
  });

  await ask(page, "Forklar det enklere.");
  await expect(qa(page).getByText("Leter i dokumentet …")).toBeVisible();
  const chip = answers.first().getByRole("button", { name: /^s\. 1/ });
  await chip.click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: /Side 1 av \d+/ })).toBeVisible();

  release();
  // The modal Sheet marks the page behind it aria-hidden, so the list is
  // found by CSS here, not by role.
  await expect(page.locator("main:visible [data-qa-answer]")).toHaveCount(2, { timeout: 30_000 });
  await expect(page.getByText("Leter i dokumentet …")).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(page.getByLabel("Ditt spørsmål")).not.toBeFocused();

  await page.unroute(`**/documents/${s.docA}/spor-dokumentet`);
  await sheet.getByRole("button", { name: "Lukk" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(chip).toBeFocused();
});
