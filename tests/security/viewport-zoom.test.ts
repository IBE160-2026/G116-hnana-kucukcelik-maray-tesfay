import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// Story 5.5, decision 6 / 5.4 (UX-DR7 "zoom is never disabled", NFR5): the
// app never caps or blocks zoom. app/layout.tsx exports no `viewport`, and
// Next's default meta tag is `width=device-width, initial-scale=1` (checked
// against the rendered prod build on 2026-11-30). This scan fails as soon as
// any of maximum-scale / maximumScale / user-scalable / userScalable appears
// in the app's source (any value: even an allowing one is a step towards a
// cap and needs a deliberate change here). tests/e2e/mobile-layout.spec.ts
// checks the rendered meta tag on every route. The narrower Story 2.6 check
// in tests/unit/source-view-guards.test.ts stays as it is.

const ROOT = process.cwd();
const SOURCE_DIRS = ["app", "components", "features", "lib"];
const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".css"];
/** Config and middleware at the root that could set the viewport too. */
const ROOT_FILES = ["proxy.ts", "next.config.ts", "next.config.js", "next.config.mjs"];
const ZOOM_TOKENS = /maximum-scale|maximumScale|user-scalable|userScalable/i;

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

function sourceFiles(): string[] {
  const files = SOURCE_DIRS.flatMap((dir) => listFiles(join(ROOT, dir))).filter((file) =>
    EXTENSIONS.some((ext) => file.endsWith(ext)),
  );
  files.push(...ROOT_FILES.map((file) => join(ROOT, file)).filter((file) => existsSync(file)));
  return files.map((file) => relative(ROOT, file).split(sep).join("/"));
}

describe("zoom is never disabled (Story 5.5, decision 6)", () => {
  it("finds source files in every scanned directory", () => {
    const files = sourceFiles();
    for (const dir of SOURCE_DIRS) {
      expect(files.some((file) => file.startsWith(`${dir}/`)), dir).toBe(true);
    }
  });

  it("no source file sets maximum-scale or user-scalable", () => {
    const offenders = sourceFiles().filter((file) =>
      ZOOM_TOKENS.test(readFileSync(join(ROOT, file), "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  it("the pattern catches every form it guards against", () => {
    for (const sample of [
      'content="width=device-width, maximum-scale=1"',
      "user-scalable=no",
      "export const viewport = { maximumScale: 1 }",
      "export const viewport = { userScalable: false }",
    ]) {
      expect(ZOOM_TOKENS.test(sample), sample).toBe(true);
    }
    expect(ZOOM_TOKENS.test('content="width=device-width, initial-scale=1"')).toBe(false);
  });
});
