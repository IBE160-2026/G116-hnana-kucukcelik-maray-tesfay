import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// NFR2: no server-only secret (name or value) may end up in browser code.
// Requires a production build first: `npm run build`.

const STATIC_DIR = join(process.cwd(), ".next", "static");
// Prerendered pages and RSC payloads are also sent to the browser.
const PRERENDER_DIR = join(process.cwd(), ".next", "server", "app");
const PRERENDER_EXTENSIONS = [".html", ".rsc", ".body"];

/** Every file that can reach the browser. */
function browserFiles(): string[] {
  const prerendered = existsSync(PRERENDER_DIR)
    ? listFiles(PRERENDER_DIR).filter((file) =>
        PRERENDER_EXTENSIONS.some((ext) => file.endsWith(ext)),
      )
    : [];
  return [...listFiles(STATIC_DIR), ...prerendered];
}

const FORBIDDEN_NAMES = ["SUPABASE_SECRET_KEY", "ANTHROPIC_API_KEY", "AI_MODEL"];

// Any Supabase secret key. supabase-js itself contains the bare prefix in a
// check like `key.startsWith("sb_secret_")`, so we look for the prefix
// followed by actual key characters.
const SECRET_KEY_PATTERN = /sb_secret_[A-Za-z0-9_-]{8,}/;

const SECRET_ENV_VARS = [
  "SUPABASE_SECRET_KEY",
  "ANTHROPIC_API_KEY",
  "SUPABASE_DB_PASSWORD",
  "SUPABASE_ACCESS_TOKEN",
];

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

describe("client bundle", () => {
  it("has been built", () => {
    expect(
      existsSync(STATIC_DIR),
      ".next/static mangler – kjør `npm run build` før denne testen",
    ).toBe(true);
    expect(
      listFiles(STATIC_DIR).length,
      ".next/static er tom – kjør `npm run build` før denne testen",
    ).toBeGreaterThan(0);
    expect(
      browserFiles().some((file) => file.endsWith(".html")),
      "fant ingen forhåndsrendrede sider i .next/server/app – kjør `npm run build`",
    ).toBe(true);
  });

  it("contains no server-only env var names or secret values", () => {
    if (!existsSync(STATIC_DIR)) {
      throw new Error("Kjør `npm run build` før denne testen");
    }

    // The Supabase secret key must be present, or the value check is empty.
    expect(
      (process.env.SUPABASE_SECRET_KEY ?? "").length,
      "SUPABASE_SECRET_KEY mangler i .env.local",
    ).toBeGreaterThanOrEqual(8);

    const offenders: string[] = [];
    for (const file of browserFiles()) {
      const content = readFileSync(file, "latin1");
      for (const name of FORBIDDEN_NAMES) {
        if (content.includes(name)) offenders.push(`${file}: ${name}`);
      }
      if (SECRET_KEY_PATTERN.test(content)) {
        offenders.push(`${file}: sb_secret_… key`);
      }
      // Report the env var, never the secret value itself.
      SECRET_ENV_VARS.forEach((name) => {
        const value = process.env[name];
        if (value && value.length >= 8 && content.includes(value)) {
          offenders.push(`${file}: value of ${name}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
