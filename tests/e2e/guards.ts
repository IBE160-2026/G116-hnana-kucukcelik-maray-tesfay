// The E2E run's two safety checks (Story 3.4 review patch B1/E1/V3 and V2),
// in one place. Used by:
// - playwright.config.ts, right after .env.local is loaded and before
//   anything else (no server is started, no test runs, if either fails);
// - tests/e2e/core-loop.spec.ts, before it builds its admin client;
// - tests/e2e/fake-anthropic-server.mjs, which imports this file directly
//   (plain `node`: Node 24 strips the types itself), so this file must stay
//   erasable TypeScript only, with no imports;
// - tests/unit/e2e-guards.test.ts.
// The errors never contain an env value (no URL, no project ref, no key).

/** Obviously not a real key; the fake server accepts this one only. */
export const E2E_DUMMY_ANTHROPIC_KEY = "e2e-dummy-not-a-real-key";

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Throws unless NEXT_PUBLIC_SUPABASE_URL points at the Supabase DEV project:
 * its host must be exactly `${SUPABASE_DEV_PROJECT_REF}.supabase.co`, and
 * both must be set. The E2E test creates a user, Storage objects and quiz
 * rows and uses the secret key to delete them: never against prod
 * (Decision 12, AD-15 "against dev").
 */
export function assertDevSupabase(env: Env): void {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const ref = env.SUPABASE_DEV_PROJECT_REF;
  if (!url || !ref) {
    throw new Error(
      "E2E stoppet: NEXT_PUBLIC_SUPABASE_URL og SUPABASE_DEV_PROJECT_REF må begge være satt (dev-prosjektet).",
    );
  }
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    // Not the URL's own error: it would carry the value.
    throw new Error("E2E stoppet: NEXT_PUBLIC_SUPABASE_URL er ikke en gyldig URL.");
  }
  if (host !== `${ref}.supabase.co`) {
    throw new Error(
      "E2E stoppet: NEXT_PUBLIC_SUPABASE_URL peker ikke på dev-prosjektet (SUPABASE_DEV_PROJECT_REF). E2E kjører aldri mot prod.",
    );
  }
}

/**
 * Throws unless `key` (the ANTHROPIC_API_KEY the app server will get) is the
 * dummy key; also refuses anything shaped like a real key (Decision 8).
 */
export function assertDummyAnthropicKey(key: string | undefined): void {
  if (key === undefined || /^sk-ant-/i.test(key) || key !== E2E_DUMMY_ANTHROPIC_KEY) {
    throw new Error(
      "E2E stoppet: appserveren ville fått en annen ANTHROPIC_API_KEY enn dummynøkkelen.",
    );
  }
}
