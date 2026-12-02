import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// AD-3 / AD-7: the privileged Supabase client (lib/supabase/admin.ts) is
// imported only by features/generation and, since Story 3.3 (Decision 13),
// by exactly two files of features/quiz: short-answer-action.ts and
// skip-action.ts, and since Story 7.1 (spec 7.1 Decision 4) by exactly one
// file of features/account: delete-account-action.ts. Only lib/ai imports
// the Claude SDK. Scans the app's source (tests excluded).

const ROOT = process.cwd();

/** The only features/quiz files that may import the admin client (AD-3, Story 3.3). */
const QUIZ_ADMIN_FILES = ["features/quiz/short-answer-action.ts", "features/quiz/skip-action.ts"];

/** The only features/account file that may import the admin client (AD-3, Story 7.1). */
const ACCOUNT_ADMIN_FILES = ["features/account/delete-account-action.ts"];

const ADMIN_SPEC = /(^|\/)supabase\/admin(\.ts)?$/;
const SOURCE_DIRS = ["app", "components", "features", "lib"];
const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs"];

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

function sourceFiles(): string[] {
  const files = SOURCE_DIRS.flatMap((dir) => listFiles(join(ROOT, dir)))
    .filter((file) => EXTENSIONS.some((ext) => file.endsWith(ext)))
    .map((file) => relative(ROOT, file).split(sep).join("/"));
  // proxy.ts at the root is app code too.
  if (existsSync(join(ROOT, "proxy.ts"))) files.push("proxy.ts");
  return files;
}

function importsOf(file: string): string[] {
  const content = readFileSync(join(ROOT, file), "utf8");
  const specifiers: string[] = [];
  const pattern = /(?:import|export)[^"'`]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|require\(\s*["']([^"']+)["']\s*\)/g;
  for (const match of content.matchAll(pattern)) {
    specifiers.push(match[1] ?? match[2] ?? match[3]);
  }
  return specifiers;
}

describe("privileged and AI imports", () => {
  it("finds source files", () => {
    expect(sourceFiles().length).toBeGreaterThan(10);
  });

  it("only features/generation, the two quiz Server Actions and deleteAccount import lib/supabase/admin", () => {
    const offenders = sourceFiles().filter(
      (file) =>
        !file.startsWith("features/generation/") &&
        !QUIZ_ADMIN_FILES.includes(file) &&
        !ACCOUNT_ADMIN_FILES.includes(file) &&
        file !== "lib/supabase/admin.ts" &&
        importsOf(file).some((spec) => ADMIN_SPEC.test(spec)),
    );
    expect(offenders).toEqual([]);
  });

  it("in features/quiz exactly short-answer-action.ts and skip-action.ts import it, and nothing else reaches it", () => {
    const quiz = sourceFiles().filter((file) => file.startsWith("features/quiz/"));
    const importers = quiz.filter((file) => importsOf(file).some((spec) => ADMIN_SPEC.test(spec)));
    expect(importers.sort()).toEqual([...QUIZ_ADMIN_FILES].sort());
    const others = quiz.filter(
      (file) =>
        !QUIZ_ADMIN_FILES.includes(file) &&
        /createAdminClient|SECRET_KEY|supabase\/admin/.test(readFileSync(join(ROOT, file), "utf8")),
    );
    expect(others).toEqual([]);
  });

  it("in features/account exactly delete-account-action.ts imports it, and nothing else reaches it", () => {
    const account = sourceFiles().filter((file) => file.startsWith("features/account/"));
    const importers = account.filter((file) => importsOf(file).some((spec) => ADMIN_SPEC.test(spec)));
    expect(importers.sort()).toEqual([...ACCOUNT_ADMIN_FILES].sort());
    const others = account.filter(
      (file) =>
        !ACCOUNT_ADMIN_FILES.includes(file) &&
        /createAdminClient|SECRET_KEY|supabase\/admin/.test(readFileSync(join(ROOT, file), "utf8")),
    );
    expect(others).toEqual([]);
  });

  it("the import pattern catches the import forms", () => {
    for (const spec of ["@/lib/supabase/admin", "../../lib/supabase/admin", "@/lib/supabase/admin.ts"]) {
      expect(ADMIN_SPEC.test(spec), spec).toBe(true);
    }
    expect(ADMIN_SPEC.test("@/lib/supabase/server")).toBe(false);
  });

  it("features/generation's client components do not import it", () => {
    const offenders = sourceFiles().filter(
      (file) =>
        file.startsWith("features/generation/components/") &&
        importsOf(file).some((spec) => /supabase\/admin|\.\.\/runner/.test(spec)),
    );
    expect(offenders).toEqual([]);
  });

  it("only lib/ai imports @anthropic-ai/sdk", () => {
    const offenders = sourceFiles().filter(
      (file) =>
        !file.startsWith("lib/ai/") &&
        importsOf(file).some((spec) => spec.startsWith("@anthropic-ai/sdk")),
    );
    expect(offenders).toEqual([]);
  });
});
