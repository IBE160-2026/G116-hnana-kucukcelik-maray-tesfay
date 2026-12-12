import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// Structural guards for Story 5.3 (FR25, AD-3, AD-9, spec decisions 11–18),
// by scanning the source (comments stripped where code is meant):
// - Decision 11: the history and the trend are read only with the caller's
//   user-session client — listCourseQuizHistory, getPreviousWeakPointCount
//   and previousWeakPointCountOrNull take the client as a parameter, never
//   create one, and no file that defines or calls them imports the admin
//   client except the two short-answer actions, which pass their user
//   session (`client`, never `admin`) to withPreviousWeakPointCount; the
//   Course page passes its createClient() session.
// - The reads are exactly the verified ones (columns, filters, order,
//   limit 20, the quoted or() bound), with no RPC and no write.
// - quiz_attempts is still read only under features/quiz.
// - Decision 14: previousWeakPointCount is added after the RPCs, which are
//   unchanged (the zod schemas of the RPC answers do not name it).
// - Decision 16: key={attempt.id} on QuizSession on both quiz pages.
// - Decision 17: the date is built by hand, never toLocale…
// - No migration in this story (decision 11).
// Patch round after review pass 1: both reads of getPreviousWeakPointCount
// are aborted after 3 s (B3 = E1); the Course page reads the history
// through listCourseQuizHistoryOrEmpty (B4 = E3); history-format.ts uses no
// local-time getters (V1).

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

const QUERIES = "features/quiz/queries.ts";
const COURSE_PAGE = "app/courses/[courseId]/page.tsx";
const SHORT_RESULT = "features/quiz/short-answer-result.ts";
const NEW_FILES = [
  "features/quiz/history-format.ts",
  "features/quiz/quiz-history.tsx",
  "features/quiz/weak-point-trend.tsx",
  QUERIES,
  SHORT_RESULT,
  "features/quiz/load-quiz.ts",
  "features/quiz/load-course-quiz.ts",
  "features/quiz/answer-action.ts",
  COURSE_PAGE,
];
const ADMIN = /supabase\/admin|createAdminClient|SECRET_KEY|service_role/;
const READS = /listCourseQuizHistory|getPreviousWeakPointCount|previousWeakPointCountOrNull|withPreviousWeakPointCount/;
/** The reads, with the history's soft fallback (review B4 = E3). */
const QUERY_FUNCTIONS = [
  "listCourseQuizHistory",
  "listCourseQuizHistoryOrEmpty",
  "getPreviousWeakPointCount",
  "previousWeakPointCountOrNull",
];

/** The body of `export async function name(` up to the next top-level export. */
function body(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}(`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  const end = source.indexOf("\nexport ", start + 1);
  return source.slice(start, end < 0 ? undefined : end);
}

describe("Story 5.3: the reads use only the caller's user session (decision 11, AD-3)", () => {
  it("the reads take the client as a parameter and never create one; no admin client in the files that define or use them", () => {
    const source = code(QUERIES);
    for (const name of QUERY_FUNCTIONS) {
      const fn = body(source, name);
      expect(fn, name).toMatch(new RegExp(`export async function ${name}\\(\\s*client: QuizClient,`));
      expect(fn, name).not.toMatch(/createClient|createAdminClient|admin/);
    }
    for (const file of NEW_FILES) {
      expect(read(file), file).not.toMatch(ADMIN);
    }
  });

  it("every caller passes a user-session client: `client` in the actions and loaders, the page's createClient() session", () => {
    const callers = sourceFiles().filter((file) => file !== QUERIES && READS.test(code(file)));
    expect(callers.sort()).toEqual(
      [
        COURSE_PAGE,
        "features/quiz/answer-action.ts",
        "features/quiz/index.ts",
        "features/quiz/load-course-quiz.ts",
        "features/quiz/load-quiz.ts",
        "features/quiz/short-answer-action.ts",
        SHORT_RESULT,
        "features/quiz/skip-action.ts",
      ].sort(),
    );
    // The two short-answer actions hold both clients: the reads get the user's.
    for (const file of ["features/quiz/short-answer-action.ts", "features/quiz/skip-action.ts"]) {
      const source = code(file);
      const calls = source.match(/withPreviousWeakPointCount\((\w+),/g) ?? [];
      expect(calls.length, file).toBeGreaterThan(0);
      for (const call of calls) expect(call, file).toBe("withPreviousWeakPointCount(client,");
      expect(source, file).toMatch(/const client = await createClient\(\);/);
      expect(source, file).toMatch(/import \{ createClient \} from "@\/lib\/supabase\/server";/);
    }
    expect(code(SHORT_RESULT)).toMatch(/previousWeakPointCountOrNull\(client, ids\.attemptId,/);
    const answer = code("features/quiz/answer-action.ts");
    expect(answer).toMatch(/const client = await createClient\(\);/);
    expect(answer).toMatch(/previousWeakPointCountOrNull\(client, attemptId, \{ userId, questionId \}\)/);
    for (const loader of ["features/quiz/load-quiz.ts", "features/quiz/load-course-quiz.ts"]) {
      expect(code(loader), loader).toMatch(/previousWeakPointCountOrNull\(client, attempt\.id\)/);
    }
    const page = code(COURSE_PAGE);
    expect(page).toMatch(/const supabase = await createClient\(\);/);
    expect(page).toMatch(/import \{ createClient \} from "@\/lib\/supabase\/server";/);
    // Review B4 = E3: the page reads the history through its soft fallback.
    expect(page).toMatch(/listCourseQuizHistoryOrEmpty\(supabase, course\.id\)/);
    expect(page).not.toMatch(/listCourseQuizHistory\(/);
    expect(page).toMatch(/import \{ QuizHistory, listCourseQuizHistoryOrEmpty \} from "@\/features\/quiz";/);
    expect(body(code(QUERIES), "listCourseQuizHistoryOrEmpty")).toMatch(
      /return await listCourseQuizHistory\(client, courseId\);[\s\S]*catch \(error\)[\s\S]*"quiz_history_failed"[\s\S]*return \[\];/,
    );
  });

  it("the reads are exactly the verified ones: no RPC, no write, limit 20, the quoted or() bound", () => {
    const source = code(QUERIES);
    const list = body(source, "listCourseQuizHistory");
    expect(list).toMatch(
      /\.from\("quiz_attempts"\)\s*\.select\("id, document_id, finished_at, score, total, weak_point_count_after, documents\(file_name\)"\)\s*\.eq\("course_id", courseId\)\s*\.not\("finished_at", "is", null\)\s*\.order\("finished_at", \{ ascending: false \}\)\s*\.order\("id", \{ ascending: false \}\)\s*\.limit\(QUIZ_HISTORY_LIMIT\);/,
    );
    expect(source).toMatch(/export const QUIZ_HISTORY_LIMIT = 20;/);
    const previous = body(source, "getPreviousWeakPointCount");
    // Review B3 = E1: both reads are aborted after PREVIOUS_COUNT_TIMEOUT_MS (3 s).
    expect(source).toMatch(/export const PREVIOUS_COUNT_TIMEOUT_MS = 3000;/);
    expect(previous).toMatch(
      /\.select\("id, course_id, finished_at"\)\s*\.eq\("id", attemptId\)\s*\.abortSignal\(AbortSignal\.timeout\(PREVIOUS_COUNT_TIMEOUT_MS\)\)\s*\.maybeSingle\(\)/,
    );
    expect(previous.match(/\.abortSignal\(AbortSignal\.timeout\(PREVIOUS_COUNT_TIMEOUT_MS\)\)/g)).toHaveLength(2);
    expect(previous).toMatch(/const at = JSON\.stringify\(own\.data\.finished_at\);/);
    expect(previous).toMatch(
      /\.select\("id, weak_point_count_after"\)\s*\.eq\("course_id", own\.data\.course_id\)\s*\.not\("finished_at", "is", null\)\s*\.or\(`finished_at\.lt\.\$\{at\},and\(finished_at\.eq\.\$\{at\},id\.lt\.\$\{own\.data\.id\}\)`\)\s*\.order\("finished_at", \{ ascending: false \}\)\s*\.order\("id", \{ ascending: false \}\)\s*\.limit\(1\)\s*\.abortSignal\(AbortSignal\.timeout\(PREVIOUS_COUNT_TIMEOUT_MS\)\);/,
    );
    for (const fn of QUERY_FUNCTIONS.map((name) => body(source, name))) {
      expect(fn).not.toMatch(/\.rpc\(|\.(insert|upsert|update|delete)\(/);
    }
  });

  it("quiz_attempts is still read only under features/quiz", () => {
    const users = sourceFiles().filter(
      (file) => file !== "lib/supabase/database.types.ts" && /from\(\s*["']quiz_attempts["']\s*\)/.test(code(file)),
    );
    expect(users.every((file) => file.startsWith("features/quiz/")), users.join(", ")).toBe(true);
  });
});

describe("Story 5.3: the RPCs are unchanged (decision 14)", () => {
  it("previousWeakPointCount is not in the zod schemas of the RPC answers; it is added after them", () => {
    const answer = code("features/quiz/answer-action.ts");
    const schema = answer.slice(answer.indexOf("const resultSchema"), answer.indexOf("export type AnswerData"));
    expect(schema).toMatch(/weakPointCountAfter: z\.number\(\)\.int\(\)\.nullable\(\)/);
    expect(schema).not.toMatch(/previousWeakPointCount/);
    const short = code(SHORT_RESULT);
    const shortSchema = short.slice(short.indexOf("export const shortAnswerResultSchema"), short.indexOf("export const shortAnswerFreshSchema"));
    expect(shortSchema).not.toMatch(/previousWeakPointCount/);
    expect(answer).toMatch(/const previousWeakPointCount = parsed\.data\.finished\s*\?/);
  });

  it("no migration of this story", () => {
    const migrations = listFiles(join(ROOT, "supabase", "migrations")).map((file) => read(relative(ROOT, file)));
    expect(migrations.some((sql) => /previous_weak_point_count|quiz_history/i.test(sql))).toBe(false);
  });
});

describe("Story 5.3: the pages and the formatting (decisions 16, 17)", () => {
  it("both quiz pages key QuizSession by the attempt", () => {
    for (const file of [
      "app/documents/[documentId]/quiz/[attemptId]/quiz-content.tsx",
      "app/courses/[courseId]/quiz/[attemptId]/quiz-content.tsx",
    ]) {
      expect(code(file), file).toMatch(/<QuizSession\s+key=\{attempt\.id\}/);
      expect(code(file), file).toMatch(/previousWeakPointCount,\s*\}/);
    }
  });

  it("the date and the trend are built by hand (no toLocale…), from the Oslo parts in lib/time.ts", () => {
    for (const file of ["features/quiz/history-format.ts", "features/quiz/quiz-history.tsx", "features/quiz/weak-point-trend.tsx"]) {
      expect(code(file), file).not.toMatch(/toLocale|Intl\./);
    }
    // Review V1: no local-time getters either (they follow the machine's time zone).
    expect(code("features/quiz/history-format.ts")).not.toMatch(/\.get(Date|Month|FullYear|Hours)\(/);
    expect(code("features/quiz/history-format.ts")).toMatch(/import \{ osloCalendarDate \} from "@\/lib\/time";/);
    expect(code("lib/time.ts")).toMatch(/timeZone: TIME_ZONE/);
  });

  it("the client score screen does not import the weak-points index (its server reads stay out of the bundle)", () => {
    const session = code("features/quiz/quiz-session.tsx");
    expect(session).not.toMatch(/@\/features\/weak-points/);
    expect(session).toMatch(/import \{ StartWeakPointsQuizButton \} from "\.\/start-weak-points-quiz-button";/);
  });
});
