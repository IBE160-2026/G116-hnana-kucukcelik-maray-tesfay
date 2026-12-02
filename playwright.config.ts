import { defineConfig } from "@playwright/test";
import { loadEnvConfig } from "@next/env";
import {
  E2E_DUMMY_ANTHROPIC_KEY,
  assertDevSupabase,
  assertDummyAnthropicKey,
} from "./tests/e2e/guards";

// The Tier 1 core-loop E2E test (Story 3.4, AD-15, NFR12): `npm run test:e2e`,
// a manual script, not part of `npm test`. Runs against the Supabase DEV
// project with Claude replaced by tests/e2e/fake-anthropic-server.mjs.
//
// - .env.local is loaded with @next/env (Playwright does not load it): the
//   test needs SUPABASE_SECRET_KEY for its cleanup and the build needs the
//   NEXT_PUBLIC_* values. No env value is ever logged.
// - The app server ALWAYS gets a dummy ANTHROPIC_API_KEY and
//   ANTHROPIC_BASE_URL pointing at the fake server (Decision 8): Playwright
//   starts it with { ...process.env, ...webServer.env }, so the override
//   wins, and Next's own env loading never replaces a variable that is
//   already set. The real key is also replaced in this process, so nothing
//   started from here can see it.
// - reuseExistingServer: false, so a running `next dev` (with the real key)
//   is never reused; a busy port fails the run instead.
// - Edge (channel "msedge"), the browser already installed (Decision 9).
// - Only tests/e2e/*.spec.ts; Vitest only picks tests/**/*.test.ts(x).
// - Review patch (2026-11-24): right after .env.local is loaded, before
//   anything else, the run stops unless NEXT_PUBLIC_SUPABASE_URL's host is
//   `${SUPABASE_DEV_PROJECT_REF}.supabase.co` (never prod, B1/E1/V3), and
//   unless the ANTHROPIC_API_KEY the app server will get is the dummy key
//   (V2; the fake server also answers any other x-api-key with 401 and
//   counts it as keyMismatch). The errors name variables, never values.
//   No trace and no video (nothing with page content or headers is kept).
// - Story 5.5 (decision 7): three projects. "chromium" is Edge (channel
//   "msedge", moved here from the shared `use`); "firefox" and "webkit" are
//   Playwright's own builds (`npx playwright install firefox webkit`).
//   tests/e2e/mobile-layout.spec.ts runs in all three. core-loop.spec.ts
//   signs a user up through the UI, so it runs in chromium only (three
//   sign-ups per run would trip Supabase Auth's sign-up limit), unless
//   E2E_CORE_ALL_ENGINES=1 (or true) is set for one run (spec task 8). WebKit is
//   Safari's engine, not Safari.

loadEnvConfig(process.cwd());
assertDevSupabase(process.env);

const FAKE_ANTHROPIC_PORT = Number(process.env.FAKE_ANTHROPIC_PORT ?? 4011);
const APP_PORT = Number(process.env.E2E_APP_PORT ?? 3100);
const FAKE_ANTHROPIC_URL = `http://127.0.0.1:${FAKE_ANTHROPIC_PORT}`;
const APP_URL = `http://localhost:${APP_PORT}`;
/** Obviously not a real key; the fake server accepts this one only. */
const DUMMY_ANTHROPIC_KEY = E2E_DUMMY_ANTHROPIC_KEY;

process.env.ANTHROPIC_API_KEY = DUMMY_ANTHROPIC_KEY;
process.env.ANTHROPIC_BASE_URL = FAKE_ANTHROPIC_URL;
process.env.FAKE_ANTHROPIC_URL = FAKE_ANTHROPIC_URL;

/** core-loop.spec.ts only in chromium, unless E2E_CORE_ALL_ENGINES is 1 or true (Story 5.5, decision 7; review E9). */
const CORE_ALL_ENGINES = /^(1|true)$/i.test(process.env.E2E_CORE_ALL_ENGINES?.trim() ?? "");
/** The axe scan only in chromium, always (Story 7.2, Decision 4). */
const A11Y_CHROMIUM_ONLY = ["**/a11y.spec.ts"];
const CHROMIUM_ONLY = [...(CORE_ALL_ENGINES ? [] : ["**/core-loop.spec.ts"]), ...A11Y_CHROMIUM_ONLY];

/** What the app server is started with on top of process.env (Decision 8). */
const APP_SERVER_ENV = {
  ANTHROPIC_API_KEY: DUMMY_ANTHROPIC_KEY,
  ANTHROPIC_BASE_URL: FAKE_ANTHROPIC_URL,
};
// Playwright starts it with { ...process.env, ...env }: check that result.
assertDummyAnthropicKey({ ...process.env, ...APP_SERVER_ENV }.ANTHROPIC_API_KEY);

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "*.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 300_000,
  expect: { timeout: 30_000 },
  reporter: "list",
  use: {
    baseURL: APP_URL,
    headless: true,
    trace: "off",
    screenshot: "only-on-failure",
    locale: "nb-NO",
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium", channel: "msedge" } },
    { name: "firefox", use: { browserName: "firefox" }, testIgnore: CHROMIUM_ONLY },
    { name: "webkit", use: { browserName: "webkit" }, testIgnore: CHROMIUM_ONLY },
  ],
  webServer: [
    {
      command: "node tests/e2e/fake-anthropic-server.mjs",
      url: `${FAKE_ANTHROPIC_URL}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        FAKE_ANTHROPIC_PORT: String(FAKE_ANTHROPIC_PORT),
        ANTHROPIC_API_KEY: DUMMY_ANTHROPIC_KEY,
      },
    },
    {
      command: `npx next build && npx next start -p ${APP_PORT}`,
      url: APP_URL,
      reuseExistingServer: false,
      // The production build alone takes a few minutes.
      timeout: 600_000,
      env: APP_SERVER_ENV,
    },
  ],
});
