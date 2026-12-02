import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// Structural guards for Story 3.4 (FR26, AD-9, Decisions 2, 3, 6, 8, 10, 15),
// by scanning the source (comments stripped where code is meant):
// - weak_point_detail is called only by features/weak-points/detail-action.ts,
//   a Server Action, with the question id only; never through the admin
//   client, and nothing in features/weak-points uses the admin client.
// - features/weak-points never names model_answer / modelAnswer, and its
//   query names no answer-key column.
// - No Realtime in the list (Decision 6).
// - The Course page renders <WeakPointsList> inside CourseContent (inside
//   the page's Suspense), between "Last opp" and <DocumentList> (Decision
//   15), and reads it with listWeakPoints in the same per-request content.
// - The E2E setup: Playwright only runs tests/e2e/*.spec.ts, Vitest only
//   tests/**/*.test.ts(x); the app server always gets a dummy
//   ANTHROPIC_API_KEY and the fake ANTHROPIC_BASE_URL, never reuses a
//   running server, and uses Edge; the fake server has no dependencies.
// Review patch (2026-11-24): the dev guard runs in playwright.config.ts
// right after loadEnvConfig and in the E2E test's admin client (B1/E1/V3);
// the config checks the app server's effective key (V2); no trace, no
// video, Playwright's output is git-ignored, and the E2E test prints only
// its timing and stats lines (V14); the Course page hides its other parts
// through the frame while a source view is open (B3).

const ROOT = process.cwd();
const read = (file: string) => readFileSync(join(ROOT, file), "utf8").replace(/\r\n/g, "\n");
const code = (file: string) =>
  read(file)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

const sourceFiles = () =>
  ["app", "components", "features", "lib"]
    .flatMap((dir) => listFiles(join(ROOT, dir)))
    .filter((file) => /\.(ts|tsx|js|jsx|mjs)$/.test(file))
    .map((file) => relative(ROOT, file).split(sep).join("/"));

const weakPointFiles = () => sourceFiles().filter((file) => file.startsWith("features/weak-points/"));
const TYPES = "lib/supabase/database.types.ts";
const ACTION = "features/weak-points/detail-action.ts";
const COURSE_PAGE = "app/courses/[courseId]/page.tsx";

describe("Story 3.4: weak_point_detail and the answer key", () => {
  it("features/weak-points has its files", () => {
    expect(weakPointFiles().sort()).toEqual([
      "features/weak-points/components/course-page-frame.tsx",
      "features/weak-points/components/point-question.tsx",
      "features/weak-points/components/weak-point-detail-sheet.tsx",
      "features/weak-points/components/weak-points-list.tsx",
      "features/weak-points/detail-action.ts",
      "features/weak-points/index.ts",
      "features/weak-points/messages.ts",
      "features/weak-points/queries.ts",
    ]);
  });

  it("weak_point_detail is called only by the Server Action, with the id only", () => {
    const offenders = sourceFiles().filter(
      (file) => file !== TYPES && file !== ACTION && code(file).includes("weak_point_detail"),
    );
    expect(offenders).toEqual([]);
    expect(read(ACTION)).toMatch(/^"use server";/);
    const args = code(ACTION).match(/rpc\("weak_point_detail", \{([\s\S]*?)\}\)/)?.[1] ?? "";
    expect(args.match(/p_\w+/g)).toEqual(["p_question_id"]);
    expect(code(ACTION)).toMatch(/const client = await createClient\(\)/);
  });

  it("no admin client and no model answer anywhere in features/weak-points", () => {
    for (const file of weakPointFiles()) {
      expect(read(file), file).not.toMatch(/supabase\/admin|createAdminClient|SECRET_KEY|service_role/);
      expect(code(file), file).not.toMatch(/model_answer|modelAnswer/);
    }
  });

  it("the list query names no answer-key column and uses no Realtime", () => {
    expect(code("features/weak-points/queries.ts")).not.toMatch(/correct_option|explanation|model_answer/);
    for (const file of weakPointFiles()) {
      expect(code(file), file).not.toMatch(/\.channel\(|postgres_changes|subscribe\(/);
    }
  });
});

describe("Story 3.4: the Course page (Decision 15)", () => {
  it("WeakPointsList sits between 'Last opp' and DocumentList, inside CourseContent and its Suspense", () => {
    const page = code(COURSE_PAGE);
    const content = page.slice(page.indexOf("async function CourseContent"), page.indexOf("export default function"));
    expect(content).toMatch(/listWeakPoints\(supabase, course\.id\)/);
    expect(content).toMatch(
      // Story 5.3 (decision 18): "Tidligere quizer" sits between the Weak
      // Points and the DocumentList, inside the same HideWhileSourceView.
      // Story 5.4 (decision 3): "Start repetisjon" right under "Last opp".
      />Last opp<\/Link>[\s\S]*<\/Button>\s*<StartCourseReviewLink [^>]*\/>\s*<\/HideWhileSourceView>\s*<WeakPointsList\s[^>]*\/>\s*<HideWhileSourceView>\s*<QuizHistory entries=\{quizHistory\} \/>\s*<DocumentList /,
    );
    const shell = page.slice(page.indexOf("export default function"));
    expect(shell).toMatch(/<Suspense[\s\S]*<CourseContent params=\{params\} \/>[\s\S]*<\/Suspense>/);
    expect(shell).not.toMatch(/listWeakPoints|createClient|await /);
  });

  it("B3/B4: the frame hides the h1, 'Last opp', the Document list and the back link; the list gets lang and title", () => {
    const page = code(COURSE_PAGE);
    const content = page.slice(page.indexOf("async function CourseContent"), page.indexOf("export default function"));
    // Story 5.4 (decision 3): "Start repetisjon" in the same HideWhileSourceView.
    expect(content).toMatch(
      /<HideWhileSourceView>\s*<h1 [\s\S]*>Last opp<\/Link>\s*<\/Button>\s*<StartCourseReviewLink [^>]*\/>\s*<\/HideWhileSourceView>/,
    );
    expect(content).toMatch(
      /<HideWhileSourceView>\s*<QuizHistory entries=\{quizHistory\} \/>\s*<DocumentList [^>]*\/>\s*<\/HideWhileSourceView>/,
    );
    expect(content).toMatch(/detectedLanguages=\{detectedLanguages\}/);
    expect(content).toMatch(/document\.detected_language/);
    expect(content).toMatch(/title=\{course\.name\}/);
    const shell = page.slice(page.indexOf("export default function"));
    expect(shell).toMatch(
      /<CoursePageFrame>\s*<HideWhileSourceView>\s*<Link[\s\S]*Tilbake til kursene[\s\S]*<\/HideWhileSourceView>\s*<Suspense[\s\S]*<\/Suspense>\s*<\/CoursePageFrame>/,
    );
    // The centred column is the frame's, so the split view can take the full width.
    expect(shell).not.toMatch(/max-w-5xl/);
    // The document list read carries detected_language (the Weak Point select is unchanged).
    expect(code("features/documents/queries.ts")).toMatch(
      /const DOCUMENT_COLUMNS = "id, course_id, file_name, page_count, status, created_at, detected_language";/,
    );
  });
});

describe("Story 3.4: the E2E setup (Decisions 7–10)", () => {
  it("Playwright runs only tests/e2e/*.spec.ts; Vitest only tests/**/*.test.ts(x)", () => {
    const config = code("playwright.config.ts");
    expect(config).toMatch(/testDir: "tests\/e2e"/);
    expect(config).toMatch(/testMatch: "\*\.spec\.ts"/);
    expect(read("vitest.config.ts")).toMatch(/include: \["tests\/\*\*\/\*\.test\.ts", "tests\/\*\*\/\*\.test\.tsx"\]/);
    const e2e = listFiles(join(ROOT, "tests", "e2e")).map((file) => relative(ROOT, file).split(sep).join("/"));
    expect(e2e.filter((file) => /\.test\.tsx?$/.test(file))).toEqual([]);
    const specs = listFiles(join(ROOT, "tests"))
      .map((file) => relative(ROOT, file).split(sep).join("/"))
      .filter((file) => file.endsWith(".spec.ts"));
    // Story 5.5 (decision 4) added the mobile-layout test; Story 6.1 + 6.2
    // (spec 6, task 7) the Q&A flow.
    // Story 7.1 (spec 7.1 task 5) added the account deletion flow; Story 7.2
    // (spec 7.2 5.5) the axe scan.
    expect(specs.sort()).toEqual([
      "tests/e2e/a11y.spec.ts",
      "tests/e2e/account-delete.spec.ts",
      "tests/e2e/core-loop.spec.ts",
      "tests/e2e/mobile-layout.spec.ts",
      "tests/e2e/qa.spec.ts",
    ]);
    expect(JSON.parse(read("package.json")).scripts["test:e2e"]).toBe("playwright test");
  });

  it("the app server always gets the dummy key and the fake base URL, never a reused server, Edge", () => {
    const config = code("playwright.config.ts");
    expect(config).toMatch(/loadEnvConfig\(process\.cwd\(\)\)/);
    expect(config).toMatch(/channel: "msedge"/);
    expect(config.match(/reuseExistingServer: false/g)).toHaveLength(2);
    expect(config).not.toMatch(/reuseExistingServer: true/);
    const appServer = config.slice(config.indexOf("next build"));
    expect(appServer).toMatch(/env: APP_SERVER_ENV,/);
    expect(config).toMatch(
      /const APP_SERVER_ENV = \{\s*ANTHROPIC_API_KEY: DUMMY_ANTHROPIC_KEY,\s*ANTHROPIC_BASE_URL: FAKE_ANTHROPIC_URL,\s*\};/,
    );
    expect(config).toMatch(/const DUMMY_ANTHROPIC_KEY = E2E_DUMMY_ANTHROPIC_KEY;/);
    expect(code("tests/e2e/guards.ts")).toMatch(/export const E2E_DUMMY_ANTHROPIC_KEY = "e2e-dummy-not-a-real-key";/);
    // V2: the effective app-server key ({ ...process.env, ...env }) is checked.
    expect(config).toMatch(/assertDummyAnthropicKey\(\{ \.\.\.process\.env, \.\.\.APP_SERVER_ENV \}\.ANTHROPIC_API_KEY\);/);
    // Never logs an env value.
    expect(config).not.toMatch(/console\./);
  });

  it("B1/E1/V3: the dev guard runs right after loadEnvConfig, before anything else, and in the test's admin client", () => {
    const config = code("playwright.config.ts");
    const afterImports = config.slice(config.lastIndexOf("import "));
    const statements = afterImports
      .slice(afterImports.indexOf(";") + 1)
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "");
    expect(statements.slice(0, 2)).toEqual(["loadEnvConfig(process.cwd());", "assertDevSupabase(process.env);"]);
    const spec = code("tests/e2e/core-loop.spec.ts");
    const admin = spec.slice(spec.indexOf("function adminClient()"));
    expect(admin.indexOf("assertDevSupabase(process.env);")).toBeGreaterThan(-1);
    expect(admin.indexOf("assertDevSupabase(process.env);")).toBeLessThan(admin.indexOf("createClient("));
    // createClient is called nowhere else in the spec.
    expect(spec.match(/createClient\(/g)).toHaveLength(1);
    // V13: the sweep before the test only touches this run's prefix.
    expect(spec).toMatch(/const E2E_EMAIL_PREFIX = "e2e-weak-points-";/);
    expect(spec).toMatch(/email\.startsWith\(E2E_EMAIL_PREFIX\) && email\.endsWith\(E2E_EMAIL_DOMAIN\)/);
  });

  it("V14: no trace and no video; Playwright's output is git-ignored; the E2E test prints only timings and stats", () => {
    const config = code("playwright.config.ts");
    expect(config).toMatch(/trace: "off"/);
    expect(config).not.toMatch(/video/);
    const ignored = read(".gitignore").split("\n").map((line) => line.trim());
    expect(ignored).toEqual(expect.arrayContaining(["/test-results/", "/playwright-report/"]));
    const logs = code("tests/e2e/core-loop.spec.ts").match(/console\.[^\n]*/g) ?? [];
    expect(logs).toEqual([
      "console.log(`timings (s since start): ${JSON.stringify(timings)}`);",
      "console.log(`fake server stats: ${JSON.stringify(stats)}`);",
    ]);
  });

  it("the fake server is plain Node without dependencies and reads the fixture as its one source", () => {
    const server = code("tests/e2e/fake-anthropic-server.mjs");
    const imports = [...server.matchAll(/from "([^"]+)"/g)].map((match) => match[1]);
    expect(imports.sort()).toEqual(["./fixture.ts", "./guards.ts", "node:http", "node:url"]);
    expect(code("tests/e2e/guards.ts")).not.toMatch(/^import /m);
    expect(server).toMatch(/text\/event-stream/);
    expect(server).toMatch(/"\/health"/);
    expect(server).toMatch(/"\/__stats"/);
    expect(code("tests/e2e/fixture.ts")).not.toMatch(/^import /m);
  });
});
