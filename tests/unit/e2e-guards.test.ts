import { describe, expect, it } from "vitest";
import {
  E2E_DUMMY_ANTHROPIC_KEY,
  assertDevSupabase,
  assertDummyAnthropicKey,
} from "../e2e/guards";

// Story 3.4 review patch (B1/E1/V3, V2): the E2E run's two safety checks,
// used by playwright.config.ts (before anything else) and by the E2E test's
// admin client. The project ref and URLs below are made up; the errors must
// never contain a value.

const REF = "abcdefghijklmnopqrst";
const DEV_URL = `https://${REF}.supabase.co`;

function messageOf(run: () => void): string {
  try {
    run();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("expected a throw");
}

describe("assertDevSupabase", () => {
  it("passes when the URL's host is exactly <SUPABASE_DEV_PROJECT_REF>.supabase.co", () => {
    expect(() => assertDevSupabase({ NEXT_PUBLIC_SUPABASE_URL: DEV_URL, SUPABASE_DEV_PROJECT_REF: REF })).not.toThrow();
    expect(() =>
      assertDevSupabase({ NEXT_PUBLIC_SUPABASE_URL: `${DEV_URL}/`, SUPABASE_DEV_PROJECT_REF: REF }),
    ).not.toThrow();
  });

  it.each([
    ["another project (prod)", { NEXT_PUBLIC_SUPABASE_URL: "https://zyxwvutsrqponmlkjihg.supabase.co", SUPABASE_DEV_PROJECT_REF: REF }],
    ["a host that only starts with the dev host", { NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co.evil.example`, SUPABASE_DEV_PROJECT_REF: REF }],
    ["a subdomain in front", { NEXT_PUBLIC_SUPABASE_URL: `https://x.${REF}.supabase.co`, SUPABASE_DEV_PROJECT_REF: REF }],
    ["the URL missing", { SUPABASE_DEV_PROJECT_REF: REF }],
    ["the ref missing", { NEXT_PUBLIC_SUPABASE_URL: DEV_URL }],
    ["the ref empty", { NEXT_PUBLIC_SUPABASE_URL: DEV_URL, SUPABASE_DEV_PROJECT_REF: "" }],
    ["not a URL", { NEXT_PUBLIC_SUPABASE_URL: `not a url ${REF}`, SUPABASE_DEV_PROJECT_REF: REF }],
  ])("throws for %s, naming no value", (_case, env) => {
    const message = messageOf(() => assertDevSupabase(env));
    expect(message).toMatch(/^E2E stoppet: /);
    expect(message).not.toContain(REF);
    expect(message).not.toContain("zyxwvutsrqponmlkjihg");
    expect(message).not.toContain("supabase.co");
  });
});

describe("assertDummyAnthropicKey", () => {
  it("passes for the dummy key only", () => {
    expect(() => assertDummyAnthropicKey(E2E_DUMMY_ANTHROPIC_KEY)).not.toThrow();
  });

  it.each([
    ["a real-looking key", "sk-ant-api03-0000000000000000000000000000"],
    ["any other value", "something-else"],
    ["no key", undefined],
  ])("throws for %s, naming no value", (_case, key) => {
    const message = messageOf(() => assertDummyAnthropicKey(key));
    expect(message).toMatch(/^E2E stoppet: /);
    if (key) expect(message).not.toContain(key);
  });
});
