import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// Structural guards for Story 5.2 (FR27, AD-3, AD-9, spec decisions 4–8,
// 10, 13), by scanning the source (comments stripped where code is meant):
// - start_weak_points_quiz is called only by the Server Action
//   features/quiz/start-weak-points-quiz-action.ts, with the Course id only,
//   through the user-session client; quiz_attempt_questions is read only by
//   features/quiz/queries.ts (never written by the app); no admin client in
//   the new action, the loader, the queries or the button.
// - No answer key before an answer: the course route's Question read
//   (listQuizQuestionsByIds) names the same Question columns as
//   listQuizQuestions plus the Document, never correct_option, explanation,
//   model_answer, source_pages or unverified_reason; the loader and the
//   membership read name none of them either.
// - The course route: a static shell with the Skeleton in <Suspense>,
//   maxDuration = 30, only CourseQuizContent reads (loadCourseQuiz with the
//   request's client); QuizSession gets documentId={null}.
// - The membership, answers and skips of a weak-points attempt are read in
//   pages (range), so PostgREST's max_rows cannot cut them (decision 10).
// - The Document route keeps refusing a weak-points attempt: getQuizAttempt
//   still filters on document_id.
// - The Course page passes the Course id to WeakPointsList.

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

const TYPES = "lib/supabase/database.types.ts";
const ACTION = "features/quiz/start-weak-points-quiz-action.ts";
const BUTTON = "features/quiz/start-weak-points-quiz-button.tsx";
const LOADER = "features/quiz/load-course-quiz.ts";
const QUERIES = "features/quiz/queries.ts";
const PAGE = "app/courses/[courseId]/quiz/[attemptId]/page.tsx";
const CONTENT = "app/courses/[courseId]/quiz/[attemptId]/quiz-content.tsx";
const NEW_FILES = [ACTION, BUTTON, LOADER, QUERIES, PAGE, CONTENT, "features/quiz/quiz-session.tsx"];
const ANSWER_KEY = /correct_option|explanation|model_answer|source_pages|unverified_reason/;

describe("Story 5.2: the RPC, the membership table and the admin client", () => {
  it("start_weak_points_quiz is called only by the Server Action, with p_course_id only, on the user session", () => {
    const callers = sourceFiles().filter((file) => file !== TYPES && code(file).includes("start_weak_points_quiz"));
    expect(callers).toEqual([ACTION]);
    const action = code(ACTION);
    expect(read(ACTION)).toMatch(/^"use server";/);
    const args = action.match(/rpc\("start_weak_points_quiz", \{([\s\S]*?)\}\)/)?.[1] ?? "";
    expect(args.match(/p_\w+/g)).toEqual(["p_course_id"]);
    expect(action).toMatch(/const client = await createClient\(\);[\s\S]*client\.rpc\("start_weak_points_quiz"/);
    expect(action).toMatch(/export async function startWeakPointsQuiz\(courseId: string\)/);
  });

  it("quiz_attempt_questions is read only in features/quiz/queries.ts and never written by the app", () => {
    const users = sourceFiles().filter((file) => file !== TYPES && code(file).includes("quiz_attempt_questions"));
    expect(users).toEqual([QUERIES]);
    expect(code(QUERIES)).not.toMatch(/from\(\s*["']quiz_attempt_questions["']\s*\)[\s\S]{0,40}?\.(insert|upsert|update|delete)\b/);
  });

  it("no admin client in the new action, the button, the loader, the queries, the route or the session", () => {
    for (const file of NEW_FILES) {
      expect(read(file), file).not.toMatch(/supabase\/admin|createAdminClient|SECRET_KEY|service_role/);
    }
    // The course page section's button is the only new import in features/weak-points.
    expect(code("features/weak-points/components/weak-points-list.tsx")).toMatch(
      /import \{ StartWeakPointsQuizButton \} from "@\/features\/quiz\/start-weak-points-quiz-button";/,
    );
  });
});

describe("Story 5.2: no answer key before an answer (AD-9)", () => {
  it("listQuizQuestionsByIds names listQuizQuestions' columns plus the Document, no answer key", () => {
    const source = code("features/generation/queries.ts");
    const select = source.match(/export const QUIZ_QUESTIONS_BY_IDS_SELECT =\s*"([^"]*)";/)?.[1] ?? "";
    expect(select).toBe(
      "id, generation_job_id, document_id, type, question, options, verification_status, edited_by_user, documents(id, file_name, page_count, detected_language)",
    );
    expect(select).not.toMatch(ANSWER_KEY);
    const body = source.slice(
      source.indexOf("export async function listQuizQuestionsByIds"),
      source.indexOf("export type QuestionListView"),
    );
    expect(body).toMatch(/\.from\("questions"\)\s*\.select\(QUIZ_QUESTIONS_BY_IDS_SELECT\)/);
    expect(body.match(/\.select\(/g)).toHaveLength(1);
    expect(body).toMatch(/unverified_reason: null/);
  });

  it("the loader and the course-quiz reads name no answer-key column; features/quiz still reads questions only in short-answer-action.ts", () => {
    expect(code(LOADER)).not.toMatch(ANSWER_KEY);
    expect(code(QUERIES)).not.toMatch(ANSWER_KEY);
    expect(code(LOADER)).toMatch(/listQuizQuestionsByIds\(client, questionIds\)/);
    const readers = sourceFiles()
      .filter((file) => file.startsWith("features/quiz/"))
      .filter((file) => /from\(\s*["']questions["']\s*\)/.test(read(file)));
    expect(readers).toEqual(["features/quiz/short-answer-action.ts"]);
  });
});

describe("Story 5.2: the course route (decision 6)", () => {
  it("a static shell with the Skeleton inside Suspense; maxDuration 30; only CourseQuizContent reads", () => {
    const page = code(PAGE);
    expect(page).toMatch(/^export const maxDuration = 30;$/m);
    expect(page).toMatch(/<Suspense[\s\S]*fallback=\{[\s\S]*<QuizSkeleton \/>[\s\S]*<CourseQuizContent params=\{params\} \/>[\s\S]*<\/Suspense>/);
    expect(page).not.toMatch(/loadCourseQuiz|createClient|getClaims|await /);
    const content = code(CONTENT);
    expect(content).toMatch(/const supabase = await createClient\(\)/);
    expect(content).toMatch(/await loadCourseQuiz\(\s*supabase,\s*courseId,\s*attemptId,?\s*\)/);
    expect(content).toMatch(/documentId=\{null\}/);
    expect(content).toMatch(/courseName=\{course\.name\}/);
  });

  it("the loader: session → Course → attempt id format → the attempt of this Course without a Document → the reads", () => {
    const loader = code(LOADER);
    const at = (needle: string) => {
      const index = loader.indexOf(needle);
      expect(index, needle).toBeGreaterThan(-1);
      return index;
    };
    const order = [
      at("client.auth.getClaims()"),
      at('redirect("/auth/login")'),
      at("getCourse(client, courseId)"),
      at("attemptIdSchema.safeParse(attemptId)"),
      at("getCourseQuizAttempt(client, course.id, attemptId)"),
      at("listAttemptQuestionIds(client, attempt.id)"),
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(loader.match(/notFound\(\)/g)).toHaveLength(3);
    expect(loader).not.toMatch(/\btry\b/);
    const attempt = code(QUERIES).slice(code(QUERIES).indexOf("export async function getCourseQuizAttempt"));
    expect(attempt).toMatch(/\.eq\("id", attemptId\)\s*\.eq\("course_id", courseId\)\s*\.is\("document_id", null\)/);
  });

  it("the membership, the answers and the skips of a weak-points attempt are read in pages (decision 10)", () => {
    const queries = code(QUERIES);
    // Story 5.4 (spec decision 17): PAGE_SIZE and readAllPages moved,
    // unchanged, to a shared module; features/quiz imports them from there.
    expect(code("lib/supabase/read-all-pages.ts")).toMatch(/export const PAGE_SIZE = 1000;/);
    expect(queries).toMatch(/import \{ PAGE_SIZE, readAllPages \} from "@\/lib\/supabase\/read-all-pages";/);
    for (const name of ["listAttemptQuestionIds", "listAllAnsweredQuestionIds", "listAllSkippedQuestionIds"]) {
      const body = queries.slice(queries.indexOf(`export async function ${name}`));
      const end = body.indexOf("\n}\n");
      expect(body.slice(0, end), name).toMatch(/readAllPages\([\s\S]*\.order\("\w+"\)\s*\.range\(from, to\)/);
    }
    const loader = code(LOADER);
    expect(loader).toMatch(/listAllAnsweredQuestionIds\(client, attempt\.id\)/);
    expect(loader).toMatch(/listAllSkippedQuestionIds\(client, attempt\.id\)/);
    expect(loader).not.toMatch(/listAnsweredQuestionIds|listSkippedQuestionIds/);
  });

  it("the Document route still refuses a weak-points attempt: getQuizAttempt filters on document_id", () => {
    const queries = code(QUERIES);
    const body = queries.slice(
      queries.indexOf("export async function getQuizAttempt"),
      queries.indexOf("export async function listAnsweredQuestionIds"),
    );
    expect(body).toMatch(/\.eq\("id", attemptId\)\s*\.eq\("document_id", documentId\)/);
    expect(code("features/quiz/load-quiz.ts")).toMatch(/getQuizAttempt\(client, document\.id, attemptId\)/);
  });

  it("the Course page passes the Course id to WeakPointsList", () => {
    const page = code("app/courses/[courseId]/page.tsx");
    expect(page).toMatch(/<WeakPointsList\s+courseId=\{course\.id\}/);
  });

  it("the button is aria-disabled, never disabled (UX-DR19), with the ref guard", () => {
    const button = code(BUTTON);
    expect(button).not.toMatch(/(?<![-\w])disabled[=\s}]/);
    expect(button).toMatch(/aria-disabled="true"/);
    expect(button).toMatch(/aria-disabled=\{pending \|\| undefined\}/);
    expect(button).toMatch(/if \(pending \|\| starting\.current\)/);
    expect(button).toMatch(/role="alert"/);
  });
});
