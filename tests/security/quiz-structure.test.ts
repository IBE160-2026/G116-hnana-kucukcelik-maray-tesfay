import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// Structural guards for Story 3.2, by scanning the app's source (tests
// excluded):
// - Partial Prerender safety: no caching directive anywhere under app/,
//   features/, lib/ or components/ (so also not in the modules the quiz
//   route calls per request: getDocument, features/material,
//   lib/supabase/server, AppHeader, the root layout) — "use cache" in any
//   quotes (also backticks), unstable_cache, a segment `revalidate`,
//   cacheLife, cacheTag, generateStaticParams, force-cache/force-static and
//   fetch's `next: { tags }`; and no revalidatePath/revalidateTag/updateTag
//   in the Document pages (app/documents/**), features/quiz/** or the other
//   files Story 3.2 changed (other Server Actions invalidate on purpose).
//   The quiz route reads user data only in QuizContent (loadQuiz), rendered
//   inside the page's <Suspense>.
// - AD-9: quiz_attempts and question_answers are touched only under
//   features/quiz/ (and the generated database types); quiz_attempts is
//   inserted only by startQuiz and never updated or deleted by the app;
//   answer_question is called only by answerQuestion; both are Server
//   Actions. (That redirect() in startQuiz runs outside its try block is
//   proven by behaviour in tests/unit/quiz-start-action.test.ts, not here.)
// - Decision 5: features/quiz never reads the questions table itself (the
//   Questions come from listQuizQuestions, without the answer key).
// - UX-DR13/UX-DR14: no global key handler, no Enter handling and no live
//   region in the quiz; no toLocaleString in the score.
// - "Ta quiz" sits in the Document page's Studiemateriell list, outside the
//   job-driven material links, and the list shows when only Questions exist.
// - @radix-ui/react-radio-group is pinned to an exact version.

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
/** The source without its line and block comments. */
const code = (file: string) =>
  read(file)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

const QUIZ_PAGE = "app/documents/[documentId]/quiz/[attemptId]/page.tsx";
const QUIZ_CONTENT = "app/documents/[documentId]/quiz/[attemptId]/quiz-content.tsx";
const DOCUMENT_PAGE = "app/documents/[documentId]/page.tsx";
/** Story 3.2 files outside app/documents/** and features/quiz/**. */
const OTHER_STORY_FILES = [
  "components/ui/radio-group.tsx",
  "features/generation/queries.ts",
  "features/generation/index.ts",
];
const TYPES = "lib/supabase/database.types.ts";

/** A caching directive or API: never in the app's source (Partial Prerender safety). */
const CACHING =
  /["'`]use cache(:[^"'`]*)?["'`]|\bunstable_cache\b|\brevalidate\b|\bcacheLife\b|\bcacheTag\b|\bgenerateStaticParams\b|\bforce-(cache|static)\b|\bnext\s*:\s*\{\s*tags\b/;
/** Invalidation: fine in other Server Actions, never in the quiz's files. */
const INVALIDATION = /\brevalidate(Path|Tag)\b|\bupdateTag\b/;

const quizFiles = () => sourceFiles().filter((file) => file.startsWith("features/quiz/"));

describe("Story 3.2: Partial Prerender safety", () => {
  /** Every ts/tsx file under app/, features/, lib/ and components/. */
  const allSource = () =>
    sourceFiles().filter(
      (file) =>
        SOURCE_DIRS.some((dir) => file.startsWith(`${dir}/`)) &&
        (file.endsWith(".ts") || file.endsWith(".tsx")),
    );
  const quizScoped = () =>
    sourceFiles().filter(
      (file) =>
        file.startsWith("app/documents/") ||
        file.startsWith("features/quiz/") ||
        OTHER_STORY_FILES.includes(file),
    );

  it("the caching pattern catches what it should and nothing else", () => {
    for (const hit of [
      '"use cache"',
      "'use cache'",
      "`use cache`",
      '"use cache: private"',
      "`use cache: remote`",
      "unstable_cache(fn)",
      "export const revalidate = 60",
      "cacheLife('hours')",
      "cacheTag('x')",
      "export async function generateStaticParams() {}",
      "fetch(url, { cache: 'force-cache' })",
      "export const dynamic = 'force-static'",
      "fetch(url, { next: { tags: ['a'] } })",
      "fetch(url, { next:{tags:['a']} })",
    ]) {
      expect(CACHING.test(hit), hit).toBe(true);
    }
    for (const miss of [
      'revalidatePath("/courses", "layout")',
      "revalidateTag('x')",
      "const usecase = 1",
      '"use client"',
      '"use server"',
      "useCache()",
      "cache: 'no-store'",
      "next: { revalidateOnFocus: false }",
      "// prerender the static shell",
    ]) {
      expect(CACHING.test(miss), miss).toBe(false);
    }
    expect(INVALIDATION.test('revalidatePath("/x")')).toBe(true);
    expect(INVALIDATION.test("updateTag('x')")).toBe(true);
    expect(INVALIDATION.test("revalidate = 0")).toBe(false);
  });

  it("scans the whole source, including the quiz files and what the quiz route calls per request", () => {
    const files = allSource();
    for (const file of [
      QUIZ_PAGE,
      QUIZ_CONTENT,
      DOCUMENT_PAGE,
      "features/quiz/answer-action.ts",
      "features/quiz/start-quiz-action.ts",
      "features/quiz/quiz-session.tsx",
      "features/quiz/load-quiz.ts",
      "features/documents/queries.ts",
      "features/material/index.ts",
      "lib/supabase/server.ts",
      "components/app-header.tsx",
      "app/layout.tsx",
      ...OTHER_STORY_FILES,
    ]) {
      expect(files).toContain(file);
    }
    expect(quizScoped()).toContain(QUIZ_CONTENT);
  });

  it("no caching directive anywhere under app/, features/, lib/ or components/", () => {
    const offenders = allSource().filter((file) => CACHING.test(read(file)));
    expect(offenders).toEqual([]);
  });

  it("no revalidatePath, revalidateTag or updateTag in the quiz's files", () => {
    const offenders = quizScoped().filter((file) => INVALIDATION.test(read(file)));
    expect(offenders).toEqual([]);
  });

  it("the quiz route renders QuizContent inside Suspense with the Skeleton; only QuizContent reads user data", () => {
    const page = code(QUIZ_PAGE);
    expect(page).toMatch(/<Suspense[\s\S]*fallback=\{[\s\S]*<QuizSkeleton \/>[\s\S]*<QuizContent params=\{params\} \/>[\s\S]*<\/Suspense>/);
    expect(page).not.toMatch(/loadQuiz|createClient|getClaims|await /);
    const content = read(QUIZ_CONTENT);
    expect(content).toMatch(/await loadQuiz\(\s*supabase,\s*documentId,\s*attemptId,?\s*\)/);
    expect(content).toMatch(/const supabase = await createClient\(\)/);
    expect(content).toMatch(/title=\{QUIZ_TITLE\}/);
  });
});

describe("Story 3.2: quiz tables only in features/quiz (AD-9)", () => {
  it.each(["quiz_attempts", "question_answers", "answer_question"])(
    "only features/quiz/ (and the generated types) use %s in code",
    (name) => {
      const offenders = sourceFiles().filter(
        (file) => !file.startsWith("features/quiz/") && file !== TYPES && code(file).includes(name),
      );
      expect(offenders).toEqual([]);
    },
  );

  it("quiz_attempts is inserted only by startQuiz and never updated, upserted or deleted", () => {
    const insert = /from\(\s*["']quiz_attempts["']\s*\)\s*\.insert\b/;
    expect(sourceFiles().filter((file) => insert.test(read(file)))).toEqual([
      "features/quiz/start-quiz-action.ts",
    ]);
    const other = /from\(\s*["']quiz_attempts["']\s*\)[\s\S]{0,40}?\.(update|upsert|delete)\b/;
    expect(sourceFiles().filter((file) => other.test(read(file)))).toEqual([]);
  });

  it("question_answers is never written by the app", () => {
    const write = /from\(\s*["']question_answers["']\s*\)[\s\S]{0,40}?\.(insert|upsert|update|delete)\b/;
    expect(sourceFiles().filter((file) => write.test(read(file)))).toEqual([]);
  });

  it("answer_question is called only by answerQuestion; both actions are Server Actions", () => {
    const call = /\.rpc\(\s*["']answer_question["']/;
    expect(sourceFiles().filter((file) => call.test(read(file)))).toEqual([
      "features/quiz/answer-action.ts",
    ]);
    for (const file of ["features/quiz/answer-action.ts", "features/quiz/start-quiz-action.ts"]) {
      expect(read(file)).toMatch(/^"use server";/);
    }
  });

  it("the client never sends a verdict: answerQuestion's RPC arguments are the ids and the option", () => {
    const action = code("features/quiz/answer-action.ts");
    const args = action.match(/rpc\("answer_question", \{([\s\S]*?)\}\)/)?.[1] ?? "";
    expect(args.match(/p_\w+/g)).toEqual(["p_attempt_id", "p_question_id", "p_chosen_option"]);
  });

  it("weak_points is not read by the app in this story", () => {
    const offenders = sourceFiles().filter((file) => file !== TYPES && read(file).includes("weak_points"));
    expect(offenders).toEqual([]);
  });

  it("no admin client in features/quiz", () => {
    const offenders = quizFiles().filter((file) => /supabase\/admin|createAdminClient|SECRET_KEY/.test(read(file)));
    expect(offenders).toEqual([]);
  });
});

describe("Story 3.2: no answer key before an answer (Decision 5)", () => {
  it("features/quiz never reads the questions table itself", () => {
    const offenders = quizFiles().filter((file) => /from\(\s*["']questions["']\s*\)/.test(read(file)));
    expect(offenders).toEqual([]);
  });

  it("listQuizQuestions names no source, reason or answer column", () => {
    const source = code("features/generation/queries.ts");
    const body = source.slice(source.indexOf("export async function listQuizQuestions"));
    const select = body.match(/\.select\(\s*"([^"]*)"/)?.[1] ?? "";
    expect(select).toBe("id, generation_job_id, position, question, options, verification_status, edited_by_user");
  });
});

describe("Story 3.2: keyboard and announcements (UX-DR13, UX-DR14)", () => {
  it("no global key handler, no Enter handling, no live region, no toLocaleString in features/quiz", () => {
    for (const file of quizFiles()) {
      const source = code(file);
      expect(source, file).not.toMatch(/addEventListener\(\s*["']key/);
      expect(source, file).not.toMatch(/(window|document)\.onkey/i);
      expect(source, file).not.toMatch(/["']Enter["']/);
      expect(source, file).not.toMatch(/aria-live|role="status"|role="log"/);
      expect(source, file).not.toMatch(/toLocaleString/);
    }
  });

  it("the 1–4 handler is on the RadioGroup only and checks the modifiers", () => {
    const session = code("features/quiz/quiz-session.tsx");
    expect(session.match(/onKeyDown=/g)).toHaveLength(1);
    expect(session).toMatch(/<RadioGroup[\s\S]*?onKeyDown=\{onGroupKeyDown\}/);
    expect(session).toMatch(/event\.ctrlKey \|\| event\.altKey \|\| event\.metaKey/);
  });

  it("Svar is aria-disabled only; aria-readonly is on the RadioGroup", () => {
    const session = code("features/quiz/quiz-session.tsx");
    expect(session.match(/aria-readonly=/g)).toHaveLength(1);
    expect(session).toMatch(/<RadioGroup[\s\S]*?aria-readonly=\{submitting \|\| undefined\}/);
    expect(session).not.toMatch(/(?<![-\w])disabled[=\s}]/);
  });
});

describe("Story 3.2: Ta quiz on the Document page (Decision 3)", () => {
  it("is in the Studiemateriell list after the material links, driven by countMultipleChoiceQuestions", () => {
    const page = code(DOCUMENT_PAGE);
    expect(page).toMatch(/countMultipleChoiceQuestions\(supabase, document\.id\)/);
    expect(page).toMatch(/\(kinds\.length > 0 \|\| quizQuestionCount > 0\) &&/);
    const list = page.slice(page.indexOf('<ul className="flex flex-col gap-1">'), page.indexOf("</ul>"));
    expect(list).toContain(
      "<StartQuizItem documentId={document.id} questionCount={quizQuestionCount} />",
    );
    expect(list.indexOf("kinds.map")).toBeLessThan(list.indexOf("<StartQuizItem"));
  });

  it("is not built from the job-driven step routes", () => {
    const steps = code("features/generation/steps.ts");
    expect(steps).not.toMatch(/Ta quiz|quiz\/\[|\/quiz\//);
  });
});

describe("Story 3.2: dependency pin", () => {
  it("@radix-ui/react-radio-group is pinned exactly; earlier pins are unchanged", () => {
    const pkg = JSON.parse(read("package.json")) as { dependencies: Record<string, string> };
    expect(pkg.dependencies["@radix-ui/react-radio-group"]).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.dependencies["react-resizable-panels"]).toBe("2.1.9");
    expect(pkg.dependencies["@radix-ui/react-dialog"]).toBe("1.3.1");
    expect(pkg.dependencies["react-pdf"]).toBe("11.0.0");
    expect(pkg.dependencies.next).toBe("16.4.6");
  });
});
