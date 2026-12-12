import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// Structural guards for Story 3.1 (review findings (A) and V6), by scanning
// the app's source (tests excluded):
// - Partial Prerender safety: no caching directive or revalidation in the
//   Document pages (app/documents/**), in features/review/** or in the
//   other files Story 3.1 added; /repetisjon reads user data only in
//   ReviewContent (loadReview), rendered inside the page's <Suspense>.
// - AD-11: flashcard_marks is touched only under features/review/ (and the
//   generated database types), and written only by the markFlashcard
//   Server Action in features/review/mark-actions.ts.
// - "Start repetisjon" stands above the flashcard list.

const ROOT = process.cwd();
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
  if (existsSync(join(ROOT, "proxy.ts"))) files.push("proxy.ts");
  return files;
}

const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
/** The source without its line comments. */
const code = (file: string) => read(file).replace(/^\s*\/\/.*$/gm, "");

const REVIEW_PAGE = "app/documents/[documentId]/repetisjon/page.tsx";
const REVIEW_CONTENT = "app/documents/[documentId]/repetisjon/review-content.tsx";
const FLASHCARDS_PAGE = "app/documents/[documentId]/flashcards/page.tsx";
/** Story 3.1 files outside app/documents/** and features/review/**. */
const OTHER_STORY_FILES = ["lib/supabase/session-expired.ts", "lib/supabase/proxy.ts"];

const CACHING = /["']use cache(:[^"']*)?["']|unstable_cache|\brevalidate(Path|Tag)?\b|cacheLife|cacheTag/;

describe("Story 3.1: Partial Prerender safety", () => {
  const scanned = () =>
    sourceFiles().filter(
      (file) =>
        file.startsWith("app/documents/") ||
        file.startsWith("features/review/") ||
        OTHER_STORY_FILES.includes(file),
    );

  it("scans the review files", () => {
    const files = scanned();
    for (const file of [REVIEW_PAGE, REVIEW_CONTENT, FLASHCARDS_PAGE, "features/review/mark-actions.ts"]) {
      expect(files).toContain(file);
    }
  });

  it("no use cache, unstable_cache, revalidate, cacheLife or cacheTag", () => {
    const offenders = scanned().filter((file) => CACHING.test(read(file)));
    expect(offenders).toEqual([]);
  });

  it("/repetisjon renders ReviewContent inside Suspense; only ReviewContent reads user data", () => {
    const page = code(REVIEW_PAGE);
    expect(page).toMatch(/<Suspense[\s\S]*<ReviewContent params=\{params\} \/>[\s\S]*<\/Suspense>/);
    expect(page).not.toMatch(/loadReview|createClient|getClaims|await /);
    const content = read(REVIEW_CONTENT);
    expect(content).toMatch(/await loadReview\(supabase, documentId\)/);
    expect(content).toMatch(/const supabase = await createClient\(\)/);
  });
});

describe("Story 3.1: flashcard_marks written only by features/review (AD-11)", () => {
  it("only features/review/ (and the generated types) mention the table", () => {
    const offenders = sourceFiles().filter(
      (file) =>
        !file.startsWith("features/review/") &&
        file !== "lib/supabase/database.types.ts" &&
        read(file).includes("flashcard_marks"),
    );
    expect(offenders).toEqual([]);
  });

  it("the only write is markFlashcard's upsert in features/review/mark-actions.ts", () => {
    const write = /from\(\s*["']flashcard_marks["']\s*\)\s*\.(insert|upsert|update|delete)\b/;
    const writers = sourceFiles().filter((file) => write.test(read(file)));
    expect(writers).toEqual(["features/review/mark-actions.ts"]);
    expect(read("features/review/mark-actions.ts")).toMatch(/^"use server";/);
  });
});

describe("Story 3.1: Start repetisjon on the flashcard list", () => {
  it("stands above the list", () => {
    const page = read(FLASHCARDS_PAGE);
    const start = page.indexOf("<StartReviewLink documentId={document.id} cardCount={cards.length} />");
    expect(start).toBeGreaterThan(-1);
    expect(start).toBeLessThan(page.indexOf("<FlashcardList"));
  });
});
