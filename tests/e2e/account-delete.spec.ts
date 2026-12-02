import { expect, test, type Page } from "@playwright/test";
import {
  BUCKET,
  deleteMobileUser,
  mobileAdminClient,
  seedMobileUser,
  sweepMobileUsers,
  type MobileSeed,
} from "./mobile-seed";

// Story 7.1 end to end (spec 7.1 task 5, FR4) against dev: an admin-created,
// seeded user (no sign-up through the UI) logs in, opens "Slett kontoen" in
// the header, sees their email in the label, types a wrong email (the
// button stays aria-disabled), then the right one. The account is deleted:
// the toast "Kontoen din og alt innholdet er slettet." and /auth/login; the
// same email cannot log in again; the user and their Storage prefix are
// gone (admin). afterAll removes the user if the test failed before that.

test.describe.configure({ mode: "serial" });

let seed: MobileSeed | null = null;

test.beforeAll(async () => {
  await sweepMobileUsers();
  seed = await seedMobileUser();
});

test.afterAll(async () => {
  if (!seed) return;
  const { data } = await mobileAdminClient().auth.admin.getUserById(seed.userId);
  if (data.user) await deleteMobileUser(seed.userId);
});

async function logIn(page: Page, email: string, password: string) {
  await page.goto("/auth/login", { waitUntil: "commit" });
  await page.getByLabel("E-post").fill(email);
  await page.getByLabel("Passord").fill(password);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.getByRole("button", { name: "Logg inn" }).click();
}

test("delete the account from the header: toast, /auth/login, no login, nothing left", async ({ page }) => {
  const s = seed!;
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => {
    // WebKit reports a same-origin RSC prefetch cancelled by the next
    // navigation as "Fetch API cannot load …?_rsc=… due to access control
    // checks" (as in mobile-layout.spec.ts and qa.spec.ts).
    const text = `${error.name}: ${error.message}`;
    if (/Fetch API cannot load https?: ?\/*localhost:\d+\/\S*[?&]_rsc=\S+ due to access control checks/.test(text)) return;
    pageErrors.push(text);
  });

  await logIn(page, s.email, s.password);
  await page.waitForURL(/\/courses$/);
  expect((await page.context().cookies()).some((cookie) => cookie.name.includes("auth-token"))).toBe(true);

  await page.locator("header:visible").getByRole("button", { name: "Slett kontoen" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Slette kontoen din?" });
  const input = dialog.getByLabel(`Skriv inn ${s.email} for å bekrefte`);
  await expect(input).toBeVisible();
  const confirm = dialog.getByRole("button", { name: "Slett kontoen" });
  await expect(confirm).toHaveAttribute("aria-disabled", "true");

  // A wrong email: the button stays disabled and a click does nothing.
  await input.fill(`feil-${s.email}`);
  await expect(confirm).toHaveAttribute("aria-disabled", "true");
  await confirm.click({ force: true });
  await expect(dialog).toBeVisible();

  // The right one, in other case and with spaces.
  await input.fill(`  ${s.email.toUpperCase()} `);
  await expect(confirm).toHaveAttribute("aria-disabled", "false");
  await confirm.click();

  await page.waitForURL(/\/auth\/login$/, { timeout: 30_000 });
  await expect(page.getByText("Kontoen din og alt innholdet er slettet.")).toBeVisible();

  // The user and the Storage prefix are gone.
  const admin = mobileAdminClient();
  const gone = await admin.auth.admin.getUserById(s.userId);
  expect(gone.data.user).toBeNull();
  const objects = await admin.storage.from(BUCKET).list(s.userId);
  expect(objects.error).toBeNull();
  expect(objects.data).toEqual([]);

  // The browser holds no Supabase session cookie any more (review T8/V2).
  const authCookies = (await page.context().cookies()).filter((cookie) => cookie.name.includes("auth-token"));
  expect(authCookies).toEqual([]);
  const { count } = await admin.from("courses").select("id", { count: "exact", head: true }).eq("user_id", s.userId);
  expect(count).toBe(0);

  // A protected page sends the visitor to the login page (no session left).
  await page.goto("/courses");
  await page.waitForURL(/\/auth\/login/);

  // The same email can no longer log in.
  await logIn(page, s.email, s.password);
  await expect(page.getByText("Feil e-post eller passord.")).toBeVisible();
  await expect(page).toHaveURL(/\/auth\/login/);

  expect(pageErrors).toEqual([]);
});
