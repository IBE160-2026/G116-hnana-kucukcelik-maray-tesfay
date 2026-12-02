import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  BUCKET,
  COURSE_NAME,
  LONG_FILE_NAME,
  SHORT_FILE_NAME,
  deleteMobileUser,
  mobileAdminClient,
  seedMobileUser,
  sweepMobileUsers,
  type MobileSeed,
} from "./mobile-seed";

// Story 5.5 (decision 4, deviation A1, decision 7): the app at phone width.
// Runs in all three Playwright projects (Edge, Firefox, WebKit) at 360×740.
// Its own user, created with auth.admin.createUser (email confirmed) and
// logged in with the password in the browser: no sign-up through the UI,
// no Claude call (tests/e2e/mobile-seed.ts writes the content with the
// admin client and the user's session). It visits all 15 routes (ROUTES
// below, one entry per app/**/page.tsx, checked by
// tests/security/mobile-e2e-structure.test.ts), the three public ones logged
// out and the 12 app routes logged in, and on each one checks that the page
// does not scroll sideways (documentElement.scrollWidth <= innerWidth) and
// that there is exactly one viewport meta tag and it does not cap or block
// zoom (UX-DR7, NFR5). It then measures the open states the page width
// cannot see (fixed-position dialogs and sheets, review V1 = E7, V4): the
// three dialogs with long names, the weak-point detail Sheet, the source
// view's full-screen Sheet (UX-DR6), the quiz feedback card with its chip
// and a flipped review card. The same routes are checked again at 768 px
// (review H2), and in chromium at 1400×900 (review V2, risk A). A1: a layout
// check on seeded content, not the UI-driven core loop (core-loop.spec.ts
// covers that on desktop). The login proves review H1: the fields are filled
// right after navigation, possibly before hydration, and never re-filled.
// afterAll removes the Storage objects, then the user (the cascade removes
// every row), and checks both.

const VIEWPORT = { width: 360, height: 740 };
const MID_WIDTH = 768;
const DESKTOP = { width: 1400, height: 900 };
/** The dialogs' sm:max-w-lg. */
const DIALOG_WIDTH = 512;

test.use({ viewport: VIEWPORT });
test.describe.configure({ mode: "serial" });

let seed: MobileSeed | null = null;

test.beforeAll(async () => {
  // Users left by an interrupted earlier run of this test (older than 30 min).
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
  for (const table of ["courses", "documents", "quiz_attempts"]) {
    const rows = await admin.from(table).select("user_id").eq("user_id", userId);
    expect(rows.error, table).toBeNull();
    expect(rows.data, table).toEqual([]);
  }
  // Review V7: no Storage object is left under the user's folder.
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
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
};

const PUBLIC_ROUTES: Route[] = [
  { pattern: "/", path: "/", ready: heading("AI Study Buddy") },
  {
    pattern: "/auth/login",
    path: "/auth/login",
    ready: async (p) => expect(p.getByLabel("E-post")).toBeVisible(),
  },
  {
    pattern: "/auth/sign-up",
    path: "/auth/sign-up",
    ready: async (p) => expect(p.getByLabel("E-post")).toBeVisible(),
  },
];

/** The 12 app routes with seeded content. */
function appRoutes(s: MobileSeed): Route[] {
  const course = `/courses/${s.courseId}`;
  const doc = `/documents/${s.docA}`;
  const longName = (p: Page) => expect(p.getByText(LONG_FILE_NAME, { exact: true }).first()).toBeVisible();
  const material = (pattern: string, segment: string, name: string): Route => ({
    pattern,
    path: `${doc}/${segment}`,
    ready: async (p) => {
      await heading(name)(p);
      await longName(p);
    },
  });
  return [
    {
      pattern: "/courses",
      path: "/courses",
      ready: async (p) => expect(p.getByRole("link", { name: COURSE_NAME })).toBeVisible(),
    },
    {
      pattern: "/courses/[courseId]",
      path: course,
      ready: async (p) => {
        await expect(p.getByRole("heading", { level: 1, name: COURSE_NAME })).toBeVisible();
        // The Weak Points list: the source chip with the long, unbroken name.
        await expect(p.getByText(`Kilde: ${LONG_FILE_NAME},`).first()).toBeVisible();
        await expect(p.getByRole("heading", { name: "Tidligere quizer" })).toBeVisible();
      },
    },
    {
      pattern: "/courses/[courseId]/upload",
      path: `${course}/upload`,
      ready: heading(/Last opp pensum/),
    },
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
    {
      pattern: "/documents/[documentId]",
      path: doc,
      ready: async (p) => {
        await expect(p.getByRole("heading", { level: 1, name: LONG_FILE_NAME })).toBeVisible();
        await expect(p.getByRole("heading", { name: "Fremdrift" })).toBeVisible();
      },
    },
    // The same route with the generation progress view (a running job the
    // page only follows).
    {
      pattern: "/documents/[documentId]",
      path: `/documents/${s.docRunning}`,
      ready: async (p) => {
        await expect(p.getByText("Studiemateriellet lages nå.")).toBeVisible();
        await expect(p.getByText(/Flashcards — pågår/)).toBeVisible();
      },
    },
    material("/documents/[documentId]/sammendrag", "sammendrag", "Sammendrag"),
    material("/documents/[documentId]/nokkelbegreper", "nokkelbegreper", "Nøkkelbegreper"),
    material("/documents/[documentId]/flashcards", "flashcards", "Flashcards"),
    material("/documents/[documentId]/sporsmal", "sporsmal", "Spørsmål"),
    // Story 6.1 + 6.2 (spec 6, Decision 4): the Q&A page, same frame.
    material("/documents/[documentId]/spor-dokumentet", "spor-dokumentet", "Spør dokumentet"),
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
  ];
}

/**
 * The page's width and its viewport meta tags: exactly one, which allows
 * zoom (review E3 = V3, B5: any user-scalable or maximum-scale fails, as in
 * the source scan tests/security/viewport-zoom.test.ts).
 */
async function expectPageFits(page: Page, label: string, width: number) {
  const { scrollWidth, innerWidth, metas } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    metas: Array.from(document.querySelectorAll('meta[name="viewport"]')).map(
      (meta) => meta.getAttribute("content") ?? "",
    ),
  }));
  expect(innerWidth, label).toBe(width);
  expect(scrollWidth, `${label} scrolls sideways`).toBeLessThanOrEqual(innerWidth);
  expect(metas, label).toHaveLength(1);
  for (const content of metas) {
    expect(content, label).toContain("width=device-width");
    expect(content, label).not.toMatch(/maximum-scale/i);
    expect(content, label).not.toMatch(/user-scalable/i);
  }
}

/** Loads the route, waits for its content, then checks overflow and zoom. */
async function checkRoute(page: Page, route: Route, width: number) {
  await page.goto(route.path);
  await route.ready(page);
  // Late content (Suspense, client state, fonts) settles first.
  await page.waitForLoadState("networkidle").catch(() => {});
  await expectPageFits(page, `${route.pattern} (${route.path}) at ${width} px`, width);
}

/**
 * Waits for the element's finite animations (a dialog's zoom-in, a sheet's
 * slide-in) to finish, at most ~5 s. Infinite ones (the skeleton's pulse)
 * are ignored, and the race keeps a stuck animation from hanging the test
 * (review B1 = E4 = V8). allSettled: a cancelled animation rejects.
 */
async function waitForAnimations(locator: Locator) {
  await locator.evaluate((el) =>
    Promise.race([
      Promise.allSettled(
        el
          .getAnimations({ subtree: true })
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
          .map((a) => a.finished),
      ),
      new Promise((resolve) => setTimeout(resolve, 5_000)),
    ]),
  );
}

/** The element's box lies inside 0..width, and nothing inside it is wider than it. */
async function expectInsideScreen(locator: Locator, label: string, width: number) {
  await waitForAnimations(locator);
  const box = await locator.boundingBox();
  expect(box, label).not.toBeNull();
  expect(box!.x, label).toBeGreaterThanOrEqual(-0.5);
  expect(box!.x + box!.width, label).toBeLessThanOrEqual(width + 0.5);
  const inner = await locator.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
  expect(inner.scrollWidth, `${label} overflows inside`).toBeLessThanOrEqual(inner.clientWidth);
}

/** A full-screen Sheet at 360×740 (UX-DR6): x 0, full width and height, no overflow. */
async function expectFullScreenSheet(sheet: Locator, label: string) {
  await waitForAnimations(sheet);
  // A slow engine can still report the box mid-slide once; poll the top.
  await expect
    .poll(async () => Math.abs(Math.round((await sheet.boundingBox())?.y ?? Number.NaN)))
    .toBeLessThanOrEqual(1);
  const box = await sheet.boundingBox();
  expect(box, label).not.toBeNull();
  expect(Math.round(box!.x), label).toBe(0);
  expect(Math.round(box!.width), label).toBe(VIEWPORT.width);
  expect(Math.abs(box!.y), label).toBeLessThanOrEqual(1);
  expect(box!.height, label).toBeGreaterThanOrEqual(VIEWPORT.height - 1);
  expect(box!.height, label).toBeLessThanOrEqual(VIEWPORT.height + 1);
  await expectInsideScreen(sheet, label, VIEWPORT.width);
  await expectPageFits(sheet.page(), label, VIEWPORT.width);
}

/**
 * Logs in through the real form. The fields are filled right after
 * navigation, possibly before hydration, and never re-filled: the form reads
 * them at submit (review H1). Only the click waits for the page to settle,
 * so the submit is handled by the app and not by the browser.
 */
async function logIn(page: Page, s: MobileSeed) {
  await page.goto("/auth/login", { waitUntil: "commit" });
  await page.getByLabel("E-post").fill(s.email);
  await page.getByLabel("Passord").fill(s.password);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.getByRole("button", { name: "Logg inn" }).click();
  await page.waitForURL(/\/courses$/);
}

/** Opens a dialog with `open`, measures it, then closes it with «Avbryt». */
async function checkDialog(page: Page, role: "dialog" | "alertdialog", open: Locator, label: string, width: number) {
  await open.click();
  const dialog = page.getByRole(role);
  await expect(dialog).toBeVisible();
  await expectInsideScreen(dialog, label, width);
  const box = (await dialog.boundingBox())!;
  await dialog.getByRole("button", { name: "Avbryt" }).click();
  await expect(dialog).toBeHidden();
  return box;
}

test("the public pages fit 360 px and allow zoom", async ({ page }) => {
  for (const route of PUBLIC_ROUTES) await checkRoute(page, route, VIEWPORT.width);
});

test("every app page fits 360 and 768 px and allows zoom; dialogs, sheets and feedback fit 360 px", async ({
  page,
}) => {
  const s = seed!;
  // Uncaught errors (checked at the source view, fix 2026-12-01).
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => {
    // WebKit reports a same-origin RSC prefetch that is cancelled by the next
    // navigation as "Fetch API cannot load …?_rsc=… due to access control
    // checks" (seen once the Q&A route added a navigation, Story 6.1 + 6.2).
    // Not an app error; anything else still fails the check.
    // Playwright splits that message at its first colon, so name + message
    // read "…load http: //localhost…".
    const text = `${error.name}: ${error.message}`;
    if (/Fetch API cannot load https?: ?\/*localhost:\d+\/\S*[?&]_rsc=\S+ due to access control checks/.test(text)) return;
    pageErrors.push(text);
  });
  await logIn(page, s);
  const routes = appRoutes(s);
  for (const route of routes) await checkRoute(page, route, VIEWPORT.width);

  // The three dialogs with long, unbroken names (review V1 = E7).
  await page.goto("/courses");
  await checkDialog(
    page,
    "alertdialog",
    page.getByRole("button", { name: `Slett ${COURSE_NAME}` }),
    "delete Course dialog",
    VIEWPORT.width,
  );
  await checkDialog(
    page,
    "dialog",
    page.getByRole("button", { name: `Endre navn på ${COURSE_NAME}` }),
    "rename Course dialog",
    VIEWPORT.width,
  );
  // Story 7.1 (spec 7.1 task 5): the account deletion dialog from the header,
  // measured once the (long) email label has loaded; closed with "Avbryt".
  await page.locator("header:visible").getByRole("button", { name: "Slett kontoen" }).click();
  const deleteAccount = page.getByRole("alertdialog", { name: "Slette kontoen din?" });
  await expect(deleteAccount.getByLabel(`Skriv inn ${s.email} for å bekrefte`)).toBeVisible();
  await expectInsideScreen(deleteAccount, "delete account dialog", VIEWPORT.width);
  await expectPageFits(page, "delete account dialog", VIEWPORT.width);
  await deleteAccount.getByRole("button", { name: "Avbryt" }).click();
  await expect(deleteAccount).toBeHidden();
  await page.goto(`/courses/${s.courseId}`);
  await checkDialog(
    page,
    "alertdialog",
    page.getByRole("button", { name: `Slett ${LONG_FILE_NAME}` }),
    "delete Document dialog",
    VIEWPORT.width,
  );

  // A weak-point detail Sheet (review V4): full screen, like the source view.
  await page.getByRole("button", { name: /^Vis spørsmålet/ }).first().click();
  const detail = page.getByRole("dialog");
  await expect(detail.getByRole("button", { name: "Lukk" })).toBeVisible();
  await expect(detail.getByText(/Kilde:/).first()).toBeVisible();
  await expectFullScreenSheet(detail, "weak-point detail Sheet");
  await detail.getByRole("button", { name: "Lukk" }).click();
  await expect(detail).toBeHidden();

  // The feedback card in the weak-points quiz, with its chip (review V4).
  // Every Weak Point is multiple choice, so no feedback (model) call.
  await page.goto(`/courses/${s.courseId}/quiz/${s.weakPointsAttempt}`);
  await expect(page.getByRole("heading", { name: /Spørsmål 1 av 3/ })).toBeVisible();
  // A wrong option, so every Weak Point stays (the desktop test below needs
  // the short-name group on the Course page).
  await page.getByRole("radio", { name: "Antall kolonner i tabellen", exact: true }).click();
  await page.getByRole("button", { name: "Svar", exact: true }).click();
  await expect(page.getByRole("heading", { level: 3, name: "Feil", exact: true })).toBeVisible();
  await expect(page.getByText(/^Kilde: /).first()).toBeVisible();
  await expectPageFits(page, "weak-points quiz feedback", VIEWPORT.width);

  // A flipped review card (review V4).
  await page.goto(`/documents/${s.docA}/repetisjon`);
  await page.getByRole("button", { name: "Vis baksiden" }).click();
  await expect(page.getByRole("button", { name: "Kunne den", exact: true })).toBeVisible();
  await expectPageFits(page, "review card, back side", VIEWPORT.width);

  // The source view (Story 2.6, UX-DR6): below lg a full-screen Sheet with
  // the pinned item and the rendered page, and nothing wider than the screen.
  await page.goto(`/documents/${s.docA}/sammendrag`);
  const firstPoint = page.getByRole("listitem").filter({ hasText: "Punkt 1 i uke 5." }).first();
  await firstPoint.getByRole("button", { name: /^s\. 1/ }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("heading", { name: /Side 1 av 3/ })).toBeVisible();
  await expect(sheet.getByText(/Punkt 1 i uke 5\./)).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Lukk" })).toBeVisible();
  // The source page itself rendered (react-pdf's canvas), not an error.
  await expect(sheet.locator("canvas").first()).toBeVisible();
  // Fix 2026-12-01 (Story 2.6 Decision 2 addendum): through our own worker
  // entry (features/material/pdf-worker.ts, polyfills first), pdf.js also
  // built the text layer, the view shows no error state, and nothing threw.
  await expect(sheet.locator(".textLayer span").first()).toBeAttached();
  await expect(sheet.getByText("Vi fikk ikke vist siden.")).toHaveCount(0);
  expect(page.workers().length, "the pdf.js module worker").toBeGreaterThan(0);
  expect(pageErrors, "uncaught errors on the page").toEqual([]);
  await expectFullScreenSheet(sheet, "source view Sheet");
  await sheet.getByRole("button", { name: "Lukk" }).click();
  await expect(sheet).toBeHidden();

  // The same routes at 768 px (review H2: the Course list's sm: row).
  await page.setViewportSize({ width: MID_WIDTH, height: VIEWPORT.height });
  for (const route of routes) await checkRoute(page, route, MID_WIDTH);
});

test.describe("desktop (chromium only, review V2)", () => {
  test.use({ viewport: DESKTOP });

  test("every page fits 1400 px; the chip stays on one line; dialogs keep sm:max-w-lg", async ({ page }, info) => {
    test.skip(info.project.name !== "chromium", "the desktop check runs in chromium only");
    const s = seed!;
    for (const route of PUBLIC_ROUTES) await checkRoute(page, route, DESKTOP.width);
    await logIn(page, s);
    for (const route of appRoutes(s)) await checkRoute(page, route, DESKTOP.width);

    // A short name: «Kilde: <name>,» and its first page button on one line.
    await page.goto(`/courses/${s.courseId}`);
    const label = page.getByText(`Kilde: ${SHORT_FILE_NAME},`, { exact: true }).first();
    await expect(label).toBeVisible();
    const pageButton = label.locator("xpath=..").getByRole("button", { name: /^s\. \d+/ }).first();
    const labelBox = (await label.boundingBox())!;
    const buttonBox = (await pageButton.boundingBox())!;
    expect(Math.abs(labelBox.y + labelBox.height / 2 - (buttonBox.y + buttonBox.height / 2))).toBeLessThanOrEqual(2);
    expect(labelBox.height).toBeLessThan(2 * buttonBox.height);

    // A dialog keeps its desktop width (≈ 512 px) even with a long name.
    const box = await checkDialog(
      page,
      "alertdialog",
      page.getByRole("button", { name: `Slett ${LONG_FILE_NAME}` }),
      "delete Document dialog (desktop)",
      DESKTOP.width,
    );
    expect(Math.abs(box.width - DIALOG_WIDTH)).toBeLessThanOrEqual(2);
  });
});
