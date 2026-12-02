import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  BUCKET,
  COURSE_NAME,
  LONG_FILE_NAME,
  deleteMobileUser,
  mobileAdminClient,
  seedMobileUser,
  sweepMobileUsers,
  type MobileSeed,
} from "./mobile-seed";

// Story 7.2 (spec 7.2 5.5, NFR6, Decisions 4 and 5): the axe-core scan of
// every screen, in chromium only (playwright.config.ts A11Y_CHROMIUM_ONLY).
// Rules: WCAG 2.0 and 2.1, levels A and AA (wcag2a, wcag2aa, wcag21a,
// wcag21aa); best-practice rules are not run. Any violation fails the test,
// listed with rule, impact, screen and target. Contrast checks axe cannot
// decide ("incomplete") are reported as annotations, not failures.
// - Screens: the 3 public routes logged out, the 13 app routes logged in
//   (one entry per app/**/page.tsx, checked by
//   tests/security/a11y-structure.test.ts, plus the extra states the
//   mobile-layout test uses) and not-found; light and dark at 1280 px and
//   light at 360 px.
// - Open states, the same three variants: the delete account, delete
//   Course, rename Course, delete Document and edit item dialogs, the Weak
//   Point panel, the source view (split view at 1280, Sheet at 360), the
//   back of a review card, Q&A with an answer, and the quiz feedback card.
// - Each scan first checks that <html> carries the variant's theme class
//   (review B4 = V3 = E3: a "dark" scan must never silently scan light),
//   then waits for finite animations (a dialog's zoom-in, a sheet's
//   slide-in). The networkidle wait only matters right after a navigation;
//   in-page states are reached through a content assertion first (E4).
//   Even so, axe still leaves contrast undecided where text overlaps
//   another element (dialog titles over the overlay, pdf.js's transparent
//   text layer over the canvas); those stay annotations (review B2).
// - Decision 6: a link focused from the keyboard shows the buttons' ring,
//   and a Button-styled link keeps its own corner radius (review B1 = E1).
// Seeded with the mobile-layout test's admin-created user (no sign-up
// through the UI); Claude is the fake server (Q&A). afterAll removes the
// Storage objects, then the user, and checks both.

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 360, height: 740 };
const VARIANTS = [
  { name: "1280 light", viewport: DESKTOP, scheme: "light" },
  { name: "1280 dark", viewport: DESKTOP, scheme: "dark" },
  { name: "360 light", viewport: PHONE, scheme: "light" },
] as const;
type Variant = (typeof VARIANTS)[number];

test.describe.configure({ mode: "serial" });

let seed: MobileSeed | null = null;

test.beforeAll(async () => {
  await sweepMobileUsers();
  seed = await seedMobileUser();
});

test.afterAll(async () => {
  if (!seed) return;
  const userId = seed.userId;
  await deleteMobileUser(userId);
  const admin = mobileAdminClient();
  const { data, error } = await admin.auth.admin.getUserById(userId);
  expect(error?.status ?? (data.user ? 200 : 404)).toBe(404);
  const objects = await admin.storage.from(BUCKET).list(userId);
  expect(objects.error).toBeNull();
  expect(objects.data ?? []).toEqual([]);
});

type Route = {
  /** The app/**\/page.tsx route this entry covers. */
  pattern: string;
  path: string;
  ready: (page: Page) => Promise<void>;
};

const heading = (name: string | RegExp) => async (page: Page) => {
  await expect(page.locator("main:visible").getByRole("heading", { level: 1, name }).first()).toBeVisible();
};

const PUBLIC_ROUTES: Route[] = [
  { pattern: "/", path: "/", ready: heading("AI Study Buddy") },
  { pattern: "/auth/login", path: "/auth/login", ready: heading("Logg inn") },
  { pattern: "/auth/sign-up", path: "/auth/sign-up", ready: heading("Registrer deg") },
];

/** The 13 app routes (and the extra states of three of them), with seeded content. */
function appRoutes(s: MobileSeed): Route[] {
  const course = `/courses/${s.courseId}`;
  const doc = `/documents/${s.docA}`;
  return [
    { pattern: "/courses", path: "/courses", ready: heading("Kursene dine") },
    { pattern: "/courses/[courseId]", path: course, ready: heading(COURSE_NAME) },
    { pattern: "/courses/[courseId]/upload", path: `${course}/upload`, ready: heading(/Last opp pensum/) },
    {
      pattern: "/courses/[courseId]/repetisjon",
      path: `${course}/repetisjon`,
      ready: async (p) => expect(p.getByRole("button", { name: "Vis baksiden" })).toBeVisible(),
    },
    {
      pattern: "/courses/[courseId]/quiz/[attemptId]",
      path: `${course}/quiz/${s.weakPointsAttempt}`,
      ready: async (p) => expect(p.getByRole("heading", { name: /Spørsmål \d av 3/ })).toBeVisible(),
    },
    { pattern: "/documents/[documentId]", path: doc, ready: heading(LONG_FILE_NAME) },
    // The same route with a running job (the generation progress view).
    {
      pattern: "/documents/[documentId]",
      path: `/documents/${s.docRunning}`,
      ready: async (p) => expect(p.getByText("Studiemateriellet lages nå.")).toBeVisible(),
    },
    { pattern: "/documents/[documentId]/sammendrag", path: `${doc}/sammendrag`, ready: heading("Sammendrag") },
    { pattern: "/documents/[documentId]/nokkelbegreper", path: `${doc}/nokkelbegreper`, ready: heading("Nøkkelbegreper") },
    { pattern: "/documents/[documentId]/flashcards", path: `${doc}/flashcards`, ready: heading("Flashcards") },
    { pattern: "/documents/[documentId]/sporsmal", path: `${doc}/sporsmal`, ready: heading("Spørsmål") },
    {
      pattern: "/documents/[documentId]/spor-dokumentet",
      path: `${doc}/spor-dokumentet`,
      ready: heading("Spør dokumentet"),
    },
    {
      pattern: "/documents/[documentId]/repetisjon",
      path: `${doc}/repetisjon`,
      ready: async (p) => expect(p.getByRole("button", { name: "Vis baksiden" })).toBeVisible(),
    },
    {
      pattern: "/documents/[documentId]/quiz/[attemptId]",
      path: `${doc}/quiz/${s.openAttempt}`,
      ready: async (p) => expect(p.getByRole("heading", { name: /Spørsmål 1 av 5/ })).toBeVisible(),
    },
    // The same route with a finished attempt: the score screen.
    {
      pattern: "/documents/[documentId]/quiz/[attemptId]",
      path: `${doc}/quiz/${s.finishedAttempt}`,
      ready: async (p) => expect(p.getByText("Quizen er ferdig.")).toBeVisible(),
    },
    // not-found (an unknown Course id).
    {
      pattern: "not-found",
      path: "/courses/00000000-0000-4000-8000-000000000000",
      ready: heading("Fant ikke siden"),
    },
  ];
}

/**
 * Waits for the page's finite animations to finish, at most ~5 s (as in
 * mobile-layout.spec.ts: infinite ones such as a skeleton's pulse are
 * ignored, and a cancelled animation rejects, hence allSettled).
 */
async function waitForAnimations(page: Page) {
  await page.evaluate(() =>
    Promise.race([
      Promise.allSettled(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
          .map((a) => a.finished),
      ),
      new Promise((resolve) => setTimeout(resolve, 5_000)),
    ]),
  );
}

type Finding = { screen: string; rule: string; impact: string; targets: string[]; help: string };

/** The colour scheme the current variant emulates (set by setVariant; the tests run serially). */
let currentScheme: Variant["scheme"] = "light";

/**
 * One scan: first the theme check (review B4 = V3 = E3; next-themes follows
 * the emulated system scheme, also on a live page through its media
 * listener, hence the polling expect), then violations go to `found`,
 * undecided contrast to an annotation.
 */
async function scan(page: Page, screen: string, found: Finding[]) {
  await expect(page.locator("html"), `${screen}: the ${currentScheme} theme is active`).toHaveClass(
    currentScheme === "dark" ? /(^|\s)dark(\s|$)/ : /(^|\s)light(\s|$)/,
  );
  await page.waitForLoadState("networkidle").catch(() => {});
  await waitForAnimations(page);
  const result = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  for (const v of result.violations) {
    found.push({
      screen,
      rule: v.id,
      impact: v.impact ?? "unknown",
      targets: v.nodes.map((n) => n.target.join(" ")),
      help: v.help,
    });
  }
  const undecided = result.incomplete.filter((i) => i.id === "color-contrast").flatMap((i) => i.nodes);
  if (undecided.length > 0) {
    test.info().annotations.push({
      type: "axe incomplete color-contrast",
      description: `${screen}: ${undecided.map((n) => n.target.join(" ")).join(", ")}`,
    });
  }
}

/** Fails with every finding listed, one per line. */
function expectNoViolations(found: Finding[]) {
  const lines = found.map((f) => `${f.screen} — ${f.rule} [${f.impact}] ${f.help}: ${f.targets.join(" | ")}`);
  expect(lines, "WCAG 2.1 AA violations").toEqual([]);
}

async function setVariant(page: Page, variant: Variant) {
  await page.setViewportSize(variant.viewport);
  await page.emulateMedia({ colorScheme: variant.scheme });
  currentScheme = variant.scheme;
}

/** Logs in through the real form (as in mobile-layout.spec.ts). */
async function logIn(page: Page, s: MobileSeed) {
  await page.goto("/auth/login", { waitUntil: "commit" });
  await page.getByLabel("E-post").fill(s.email);
  await page.getByLabel("Passord").fill(s.password);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.getByRole("button", { name: "Logg inn" }).click();
  await page.waitForURL(/\/courses$/);
}

/** Uncaught page errors, apart from WebKit's cancelled RSC prefetch (as in the other specs). */
function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    const text = `${error.name}: ${error.message}`;
    if (/Fetch API cannot load https?: ?\/*localhost:\d+\/\S*[?&]_rsc=\S+ due to access control checks/.test(text)) return;
    errors.push(text);
  });
  return errors;
}

for (const variant of VARIANTS) {
  test(`public pages: no WCAG 2.1 AA violations (${variant.name})`, async ({ page }) => {
    const found: Finding[] = [];
    await setVariant(page, variant);
    for (const route of PUBLIC_ROUTES) {
      await page.goto(route.path);
      await route.ready(page);
      await scan(page, `${route.path} (${variant.name})`, found);
    }
    expectNoViolations(found);
  });

  test(`app pages: no WCAG 2.1 AA violations (${variant.name})`, async ({ page }) => {
    const s = seed!;
    const found: Finding[] = [];
    const errors = collectPageErrors(page);
    await setVariant(page, variant);
    await logIn(page, s);
    for (const route of appRoutes(s)) {
      await page.goto(route.path);
      await route.ready(page);
      await scan(page, `${route.pattern} ${route.path} (${variant.name})`, found);
    }
    expectNoViolations(found);
    expect(errors, "uncaught errors on the page").toEqual([]);
  });

  test(`open dialogs, panels and states: no WCAG 2.1 AA violations (${variant.name})`, async ({ page }) => {
    const s = seed!;
    const found: Finding[] = [];
    const errors = collectPageErrors(page);
    const at = (what: string) => `${what} (${variant.name})`;
    await setVariant(page, variant);
    await logIn(page, s);

    // The delete account dialog, once the email has loaded.
    await page.locator("header:visible").getByRole("button", { name: "Slett kontoen" }).click();
    const account = page.getByRole("alertdialog", { name: "Slette kontoen din?" });
    await expect(account.getByLabel(`Skriv inn ${s.email} for å bekrefte`)).toBeVisible();
    await scan(page, at("delete account dialog"), found);
    await account.getByRole("button", { name: "Avbryt" }).click();
    await expect(account).toBeHidden();

    // The Course dialogs.
    await page.getByRole("button", { name: `Slett ${COURSE_NAME}` }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await scan(page, at("delete Course dialog"), found);
    await page.getByRole("alertdialog").getByRole("button", { name: "Avbryt" }).click();
    await expect(page.getByRole("alertdialog")).toBeHidden();
    await page.getByRole("button", { name: `Endre navn på ${COURSE_NAME}` }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await scan(page, at("rename Course dialog"), found);
    await page.getByRole("dialog").getByRole("button", { name: "Avbryt" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();

    // The delete Document dialog and the Weak Point panel on the Course page.
    await page.goto(`/courses/${s.courseId}`);
    await page.getByRole("button", { name: `Slett ${LONG_FILE_NAME}` }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await scan(page, at("delete Document dialog"), found);
    await page.getByRole("alertdialog").getByRole("button", { name: "Avbryt" }).click();
    await expect(page.getByRole("alertdialog")).toBeHidden();
    await page.getByRole("button", { name: /^Vis spørsmålet/ }).first().click();
    const panel = page.getByRole("dialog", { name: "Svakt punkt" });
    await expect(panel.getByText(/Kilde:/).first()).toBeVisible();
    await scan(page, at("Weak Point panel"), found);
    await panel.getByRole("button", { name: "Lukk" }).click();
    await expect(panel).toBeHidden();

    // The edit item dialog on the summary.
    await page.goto(`/documents/${s.docA}/sammendrag`);
    const main = page.locator("main:visible");
    await main.getByRole("button", { name: "Rediger", exact: true }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await scan(page, at("edit item dialog"), found);
    await page.getByRole("dialog").getByRole("button", { name: "Avbryt" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();

    // The source view with the rendered page (split view at 1280, Sheet at 360).
    const point = main.getByRole("listitem").filter({ hasText: "Punkt 1 i uke 5." }).first();
    await point.getByRole("button", { name: /^s\. 1/ }).click();
    await expect(page.getByRole("heading", { name: /Side 1 av 3/ }).first()).toBeVisible();
    // The form the spec names (review V4): a full-screen Sheet (a dialog) below lg, the split view above.
    if (variant.viewport.width < 1024) await expect(page.getByRole("dialog")).toBeVisible();
    else await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".textLayer span").first()).toBeAttached({ timeout: 20_000 });
    await scan(page, at("source view"), found);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: /Side 1 av 3/ })).toHaveCount(0);

    // The back of a review card.
    await page.goto(`/documents/${s.docA}/repetisjon`);
    await page.getByRole("button", { name: "Vis baksiden" }).click();
    await expect(page.getByRole("button", { name: "Kunne den", exact: true })).toBeVisible();
    await scan(page, at("review card, back side"), found);

    // Q&A with an Answer (the fake server answers with page 1).
    await page.goto(`/documents/${s.docA}/spor-dokumentet`);
    await main.getByLabel("Ditt spørsmål").fill("Hva handler side 1 om?");
    await main.getByRole("button", { name: "Spør", exact: true }).click();
    await expect(main.locator("[data-qa-answer]").first()).toHaveAttribute("data-qa-answer", "verified", {
      timeout: 30_000,
    });
    await scan(page, at("Q&A with an answer"), found);

    expectNoViolations(found);
    expect(errors, "uncaught errors on the page").toEqual([]);
  });
}

test("quiz feedback: no WCAG 2.1 AA violations in any variant", async ({ page }) => {
  const s = seed!;
  const found: Finding[] = [];
  await setVariant(page, VARIANTS[0]);
  await logIn(page, s);
  // One wrong answer in the Weak Points quiz (multiple choice, no model call).
  await page.goto(`/courses/${s.courseId}/quiz/${s.weakPointsAttempt}`);
  await page.getByRole("radio", { name: "Antall kolonner i tabellen", exact: true }).click();
  await page.getByRole("button", { name: "Svar", exact: true }).click();
  await expect(page.getByRole("heading", { level: 3, name: "Feil", exact: true })).toBeVisible();
  for (const variant of VARIANTS) {
    await setVariant(page, variant);
    await expect(page.locator("[data-answer-feedback]")).toBeVisible();
    await scan(page, `quiz feedback (${variant.name})`, found);
  }
  expectNoViolations(found);
});

test("a link focused from the keyboard shows the buttons' 1 px ring (Decision 6)", async ({ page }) => {
  const s = seed!;
  await setVariant(page, VARIANTS[0]);
  await logIn(page, s);
  await page.goto("/courses");
  await expect(page.getByRole("link", { name: COURSE_NAME })).toBeVisible();
  await page.waitForLoadState("networkidle").catch(() => {});
  const styles = (selector: string) =>
    page.locator(selector).first().evaluate((el) => {
      const cs = getComputedStyle(el);
      return { boxShadow: cs.boxShadow, outlineColor: cs.outlineColor };
    });
  // The logo link is the first tab stop; "Logg ut" a few further.
  await page.keyboard.press("Tab");
  const link = await page.evaluate(() => document.activeElement?.tagName.toLowerCase());
  expect(link).toBe("a");
  const linkStyle = await styles("a:focus-visible");
  await page.locator("header:visible").getByRole("button", { name: "Logg ut" }).focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  const buttonStyle = await styles("button:focus-visible");
  // A real ring (the 1 px box-shadow layer of ring-1), the same as the
  // button's (which may add its own shadow-sm), and no visible outline.
  const ring = (shadow: string) => shadow.match(/rgba?\([^)]*\) 0px 0px 0px 1px/)?.[0] ?? null;
  expect(ring(linkStyle.boxShadow)).not.toBeNull();
  expect(ring(linkStyle.boxShadow)).toBe(ring(buttonStyle.boxShadow));
  expect(linkStyle.outlineColor).toBe("rgba(0, 0, 0, 0)");

  // A Button-styled link ("Last opp", Button asChild) keeps its own corner
  // radius when it gets keyboard focus (review B1 = E1: the base rule must
  // lose to the link's utilities).
  await page.goto(`/courses/${s.courseId}`);
  const upload = page.locator("main:visible").getByRole("link", { name: "Last opp", exact: true });
  await expect(upload).toBeVisible();
  const radius = () => upload.evaluate((el) => getComputedStyle(el).borderTopLeftRadius);
  const before = await radius();
  await upload.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  expect(await upload.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
  expect(await radius()).toBe(before);
  expect(before).toBe("6px");
});
