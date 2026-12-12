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
// Story 3.3 (short answers) adds:
// - question_skips and the three short-answer RPCs only in features/quiz;
//   short_answer_context and submit_short_answer only in
//   short-answer-action.ts, skip_question only in skip-action.ts.
// - AD-3 extension (Decision 13): in those two files the admin client is
//   used only for the three rpc() names and as ctx.db (ai_calls) for
//   evaluateShortAnswer — never .from(), never another RPC; the verdict and
//   feedback sent to submit_short_answer come from the evaluation.
// - Decision 14: the answer text is never passed to console, logQuiz or
//   logAi (also not the model answer or the feedback).
// - features/quiz reads the questions table only in short-answer-action.ts,
//   with the non-answer columns only.
// - The only Enter handling is Ctrl+Enter in the Textarea's own handler;
//   the Textarea is readOnly (not disabled) while in flight.
// - Ta quiz is driven by countQuizQuestions (both types); the quiz route
//   exports maxDuration = 30.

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

const read = (file: string) => readFileSync(join(ROOT, file), "utf8").replace(/\r\n/g, "\n");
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
  "components/ui/textarea.tsx",
  "lib/time.ts",
];
const TYPES = "lib/supabase/database.types.ts";
const SHORT_ACTION = "features/quiz/short-answer-action.ts";
const SKIP_ACTION = "features/quiz/skip-action.ts";
const QUIZ_ADMIN_FILES = [SHORT_ACTION, SKIP_ACTION];
const SHORT_RPCS = ["short_answer_context", "submit_short_answer", "skip_question"];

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
      SHORT_ACTION,
      SKIP_ACTION,
      "features/quiz/short-answer-result.ts",
      "features/quiz/cap.ts",
      "lib/ai/feedback.ts",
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

  it("Story 3.3: the quiz route sets maxDuration = 30 for its Server Actions", () => {
    expect(code(QUIZ_PAGE)).toMatch(/^export const maxDuration = 30;$/m);
  });
});

describe("Story 3.2: quiz tables only in features/quiz (AD-9)", () => {
  it.each(["quiz_attempts", "question_answers", "answer_question", "question_skips", ...SHORT_RPCS])(
    "only features/quiz/ (and the generated types) use %s in code",
    (name) => {
      const offenders = sourceFiles().filter(
        (file) =>
          !file.startsWith("features/quiz/") &&
          file !== TYPES &&
          // Story 4.1 (spec-4 decision 12): listQuestions reads which
          // Questions have an answer (question_id only), checked below.
          !(name === "question_answers" && file === "features/generation/queries.ts") &&
          code(file).includes(name),
      );
      expect(offenders).toEqual([]);
    },
  );

  it("Story 4.1: outside features/quiz, question_answers is named once, as the embedded count in listQuestions (no answer column)", () => {
    const source = code("features/generation/queries.ts");
    const uses = [...source.matchAll(/question_answers/g)];
    expect(uses).toHaveLength(1);
    // Review B1/E4: one count per Question row (bounded), never a read of the answer rows.
    expect(source).toContain('export const QUESTION_ANSWER_COUNT = "answers:question_answers(count)";');
    expect(source).not.toMatch(/from\(\s*["']question_answers["']\s*\)/);
    const body = source.slice(
      source.indexOf("export async function listQuestions"),
      source.indexOf("export async function countQuizQuestions"),
    );
    expect(body).toMatch(/\.from\("questions"\)\s*\.select\(`\$\{QUESTION_LIST_SELECT\}, \$\{QUESTION_ANSWER_COUNT\}`\)/);
  });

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

  it("weak_points is read only by features/weak-points/queries.ts (Story 3.4)", () => {
    // Story 5.2: the view's name as a whole identifier, so the RPC name
    // start_weak_points_quiz (features/quiz, which reads the view inside
    // the database) is not counted as a read of the view.
    const offenders = sourceFiles().filter(
      (file) =>
        file !== TYPES && file !== "features/weak-points/queries.ts" && /\bweak_points\b/.test(code(file)),
    );
    expect(offenders).toEqual([]);
    expect(/\bweak_points\b/.test('.rpc("start_weak_points_quiz"')).toBe(false);
    expect(/\bweak_points\b/.test('.from("weak_points")')).toBe(true);
  });

  it("no admin client in features/quiz outside short-answer-action.ts and skip-action.ts", () => {
    const offenders = quizFiles().filter(
      (file) => !QUIZ_ADMIN_FILES.includes(file) && /supabase\/admin|createAdminClient|SECRET_KEY/.test(read(file)),
    );
    expect(offenders).toEqual([]);
    for (const file of QUIZ_ADMIN_FILES) expect(read(file), file).not.toMatch(/SECRET_KEY/);
  });
});

describe("Story 3.3: the short-answer RPCs and the admin client (Decision 13, AD-3)", () => {
  it("short_answer_context and submit_short_answer only in short-answer-action.ts, skip_question only in skip-action.ts", () => {
    const calls = (name: string) =>
      sourceFiles().filter((file) => new RegExp(`\\.rpc\\(\\s*["']${name}["']`).test(read(file)));
    expect(calls("short_answer_context")).toEqual([SHORT_ACTION]);
    expect(calls("submit_short_answer")).toEqual([SHORT_ACTION]);
    expect(calls("skip_question")).toEqual([SKIP_ACTION]);
    for (const file of QUIZ_ADMIN_FILES) expect(read(file)).toMatch(/^"use server";/);
  });

  it("short-answer-action.ts uses the admin client only for its two RPCs and as ctx.db", () => {
    const source = code(SHORT_ACTION);
    // One admin client, bound once.
    expect(source.match(/createAdminClient\(\)/g)).toHaveLength(1);
    expect(source).toMatch(/const admin = createAdminClient\(\);/);
    // V9: every single occurrence of the identifier `admin` (also a second
    // one on the same line) must be one of these exact forms: [text right
    // before it, text starting at it].
    const allowed: [string, string][] = [
      ["supabase/", 'admin";'], // the import path "@/lib/supabase/admin"
      ["const ", "admin = createAdminClient();"],
      ["await ", 'admin.rpc("short_answer_context", {'],
      ["await ", 'admin.rpc("submit_short_answer", {'],
      ["db: ", "admin, admit }"], // ctx.db for the ai_calls reservation and row
    ];
    const occurrences = [...source.matchAll(/\badmin\b/g)].map((m) => m.index ?? 0);
    expect(occurrences).toHaveLength(allowed.length);
    for (const at of occurrences) {
      const context = source.slice(Math.max(0, at - 20), at + 40);
      expect(
        allowed.some(([before, after]) => source.slice(at - before.length, at) === before && source.startsWith(after, at)),
        context,
      ).toBe(true);
    }
    // Each allowed form exactly once; exactly two admin.rpc( calls.
    for (const [before, after] of allowed) {
      expect(source.split(before + after).length - 1, after).toBe(1);
    }
    expect(source.match(/admin\.rpc\(/g)).toHaveLength(2);
    expect(source.match(/\.rpc\(/g)).toHaveLength(2);
    expect(source).toMatch(
      /evaluateShortAnswer\(\s*\{ userId, documentId: question\.data\.document_id, db: admin, admit \}/,
    );
    expect(source).not.toMatch(/admin\s*\.\s*from\(/);
    // The admission rank is counted with the user's session (Decision 13).
    expect(source).toMatch(/const admit = async[\s\S]*?await client\s*\.from\("ai_calls"\)[\s\S]*?\.or\(/);
    // The reads are on the user's session.
    expect(source).toMatch(/const client = await createClient\(\);/);
    for (const table of ["ai_calls", "questions", "document_pages", "generation_jobs"]) {
      expect(source).toMatch(new RegExp(`client\\s*\\.from\\("${table}"\\)`));
    }
  });

  it("skip-action.ts uses the admin client only for skip_question", () => {
    const source = code(SKIP_ACTION);
    expect(source.match(/createAdminClient\(\)/g)).toHaveLength(1);
    expect(source).toMatch(/createAdminClient\(\)\.rpc\("skip_question", \{/);
    expect(source.match(/\.rpc\(/g)).toHaveLength(1);
    // The only `admin` identifiers: the import path.
    const occurrences = [...source.matchAll(/\badmin\b/g)].map((m) => source.slice(m.index ?? 0, (m.index ?? 0) + 7));
    expect(occurrences).toEqual(['admin";']);
    expect(source).not.toMatch(/\.from\(/);
  });

  it("p_user_id is the user from getUser(); the verdict and feedback come from the evaluation, never the client", () => {
    for (const file of QUIZ_ADMIN_FILES) {
      const source = code(file);
      expect(source).toMatch(/await client\.auth\.getUser\(\)/);
      expect(source).toMatch(/const userId = data\.user\.id;/);
      for (const rpc of source.matchAll(/\.rpc\("\w+", \{([\s\S]*?)\}\)/g)) {
        expect(rpc[1]).toMatch(/p_user_id: userId,/);
      }
    }
    const action = code(SHORT_ACTION);
    const args = action.match(/rpc\("submit_short_answer", \{([\s\S]*?)\}\)/)?.[1] ?? "";
    expect(args.match(/p_\w+/g)).toEqual([
      "p_user_id",
      "p_attempt_id",
      "p_question_id",
      "p_answer_text",
      "p_verdict",
      "p_feedback",
    ]);
    expect(args).toMatch(/p_verdict: evaluation\.rows\.verdict,/);
    expect(args).toMatch(/p_feedback: evaluation\.rows\.feedback,/);
    // The exported action takes only ids and the text.
    expect(action).toMatch(/export async function submitShortAnswer\(\s*attemptId: string,\s*questionId: string,\s*answerText: string,\s*\)/);
  });

  it("the order: context, then the cap, then the reads and the evaluation, then submit (Decision 3)", () => {
    const source = code(SHORT_ACTION);
    const at = (needle: string) => {
      const index = source.indexOf(needle);
      expect(index, needle).toBeGreaterThan(-1);
      return index;
    };
    const order = [
      at("client.auth.getUser()"),
      at('rpc("short_answer_context"'),
      at('from("ai_calls")'),
      at("feedbackCapReached("),
      at('from("questions")'),
      at("evaluateShortAnswer("),
      at('rpc("submit_short_answer"'),
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(source).toMatch(/signal: AbortSignal\.timeout\(FEEDBACK_TIMEOUT_MS\)/);
  });
});

describe("Story 3.3: the answer text is never logged (Decision 14)", () => {
  /** The argument text of every call to `fn(` in the source, balanced on parentheses. */
  function callArgs(source: string, fn: RegExp): string[] {
    const args: string[] = [];
    for (const match of source.matchAll(fn)) {
      let depth = 0;
      let index = (match.index ?? 0) + match[0].length - 1;
      const start = index + 1;
      for (; index < source.length; index++) {
        if (source[index] === "(") depth++;
        else if (source[index] === ")" && --depth === 0) break;
      }
      args.push(source.slice(start, index));
    }
    return args;
  }

  it("callArgs finds balanced arguments", () => {
    expect(callArgs('logQuiz("x", { a: f(b) }); g(1)', /\blogQuiz\(/g)).toEqual(['"x", { a: f(b) }']);
  });

  it("no console, logQuiz or logAi call in the quiz actions or lib/ai/feedback.ts carries the answer, model answer or feedback", () => {
    const files = [
      SHORT_ACTION,
      SKIP_ACTION,
      "features/quiz/short-answer-result.ts",
      "features/quiz/answer-action.ts",
      "lib/ai/feedback.ts",
      "lib/ai/call.ts",
    ];
    const forbidden = /answerText|text\.data|\btext\b|modelAnswer|model_answer|\.feedback\b|evaluation\.rows|input\.|parsed|question\.data\.question/;
    let calls = 0;
    for (const file of files) {
      const source = code(file);
      for (const args of [
        ...callArgs(source, /\bconsole\.\w+\(/g),
        ...callArgs(source, /\blogQuiz\(/g),
        ...callArgs(source, /\blogAi\(/g),
      ]) {
        calls++;
        expect(args, `${file}: ${args}`).not.toMatch(forbidden);
      }
    }
    expect(calls).toBeGreaterThan(5);
  });

  it("logQuiz takes ids, a code and a reason only", () => {
    const source = code("features/quiz/short-answer-result.ts");
    const signature = source.slice(source.indexOf("export function logQuiz"), source.indexOf("): void"));
    expect(signature.match(/^\s+(\w+)\?*:/gm)?.map((key) => key.trim().replace(/\??:$/, ""))).toEqual([
      "event",
      "ids",
      "userId",
      "attemptId",
      "questionId",
      "code",
      "reason",
    ]);
  });
});

describe("Story 3.2: no answer key before an answer (Decision 5)", () => {
  it("features/quiz reads the questions table only in short-answer-action.ts, without an answer column", () => {
    const readers = quizFiles().filter((file) => /from\(\s*["']questions["']\s*\)/.test(read(file)));
    expect(readers).toEqual([SHORT_ACTION]);
    const source = code(SHORT_ACTION);
    const selects = [...source.matchAll(/from\("questions"\)\s*\.select\("([^"]*)"\)/g)].map((m) => m[1]);
    expect(selects).toEqual(["id, document_id, generation_job_id, question, source_pages"]);
    // The model answer reaches the action only through short_answer_context.
    expect(source).not.toMatch(/model_answer|correct_option|explanation/);
  });

  it("the model answer is never in what the actions return to the client", () => {
    const result = code("features/quiz/short-answer-result.ts");
    const type = result.slice(result.indexOf("export type ShortAnswerData"), result.indexOf("export type ShortAnswerActionResult"));
    expect(type).not.toMatch(/model/i);
    const schema = result.slice(result.indexOf("export const shortAnswerResultSchema"), result.indexOf("export const shortAnswerFreshSchema"));
    expect(schema).not.toMatch(/model/i);
    expect(code(SHORT_ACTION)).toMatch(/modelAnswer: fresh\.data\.modelAnswer,/);
    expect(code(SHORT_ACTION).match(/modelAnswer/g)).toHaveLength(2);
  });

  it("listQuizQuestions names no source, reason or answer column", () => {
    const source = code("features/generation/queries.ts");
    const body = source.slice(source.indexOf("export async function listQuizQuestions"));
    const select = body.match(/\.select\(\s*"([^"]*)"/)?.[1] ?? "";
    expect(select).toBe("id, generation_job_id, position, type, question, options, verification_status, edited_by_user");
  });
});

describe("Story 3.2: keyboard and announcements (UX-DR13, UX-DR14)", () => {
  it("no global key handler, no live region, no toLocaleString in features/quiz; Enter only in the Textarea's handler", () => {
    for (const file of quizFiles()) {
      const source = code(file);
      expect(source, file).not.toMatch(/addEventListener\(\s*["']key/);
      expect(source, file).not.toMatch(/(window|document)\.onkey/i);
      expect(source, file).not.toMatch(/aria-live|role="status"|role="log"/);
      expect(source, file).not.toMatch(/toLocaleString/);
      if (file !== "features/quiz/quiz-session.tsx") expect(source, file).not.toMatch(/["']Enter["']/);
    }
    const session = code("features/quiz/quiz-session.tsx");
    expect(session.match(/["']Enter["']/g)).toHaveLength(1);
    const handler = session.slice(session.indexOf("const onTextKeyDown"), session.indexOf("const next = useCallback"));
    expect(handler).toMatch(/event\.key !== "Enter" \|\| !\(event\.ctrlKey \|\| event\.metaKey\)/);
  });

  it("the 1–4 handler is on the RadioGroup only and checks the modifiers; Ctrl+Enter on the Textarea only", () => {
    const session = code("features/quiz/quiz-session.tsx");
    expect(session.match(/onKeyDown=/g)).toHaveLength(2);
    expect(session).toMatch(/<RadioGroup[\s\S]*?onKeyDown=\{onGroupKeyDown\}/);
    expect(session).toMatch(/<Textarea[\s\S]*?onKeyDown=\{onTextKeyDown\}/);
    expect(session).toMatch(/event\.ctrlKey \|\| event\.altKey \|\| event\.metaKey/);
  });

  it("Svar is aria-disabled only; aria-readonly is on the RadioGroup; the Textarea is readOnly, never disabled", () => {
    const session = code("features/quiz/quiz-session.tsx");
    expect(session.match(/aria-readonly=/g)).toHaveLength(1);
    expect(session).toMatch(/<RadioGroup[\s\S]*?aria-readonly=\{submitting \|\| undefined\}/);
    expect(session).not.toMatch(/(?<![-\w])disabled[=\s}]/);
    expect(session).toMatch(/<Textarea[\s\S]*?readOnly=\{submitting \|\| skipping\}/);
    expect(session).toMatch(/<Textarea[\s\S]*?maxLength=\{ANSWER_MAX_LENGTH\}/);
    expect(session).toMatch(/<Label htmlFor=\{answerId\}>/);
  });

  it("the quiz's client component imports no server-only module (lib/ai, the admin client)", () => {
    const session = read("features/quiz/quiz-session.tsx");
    expect(session).not.toMatch(/from "@\/lib\/ai|supabase\/admin|from "@\/lib\/time/);
    expect(session).toMatch(/import type \{ ShortAnswerData \} from "\.\/short-answer-result";/);
  });
});

describe("Story 3.2: Ta quiz on the Document page (Decision 3)", () => {
  it("is in the Studiemateriell list after the material links, driven by countQuizQuestions (Story 3.3: both types)", () => {
    const page = code(DOCUMENT_PAGE);
    expect(page).toMatch(/countQuizQuestions\(supabase, document\.id\)/);
    expect(page).not.toMatch(/countMultipleChoiceQuestions/);
    expect(code("features/quiz/start-quiz-action.ts")).toMatch(/await countQuizQuestions\(client, document\.id\)\) === 0/);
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
    expect(pkg.dependencies["@radix-ui/react-radio-group"]).toBe("1.5.1");
    expect(pkg.dependencies["@anthropic-ai/sdk"]).toBe("0.135.0");
    expect(pkg.dependencies["react-resizable-panels"]).toBe("2.1.9");
    expect(pkg.dependencies["@radix-ui/react-dialog"]).toBe("1.3.1");
    expect(pkg.dependencies["react-pdf"]).toBe("11.0.0");
    expect(pkg.dependencies.next).toBe("16.4.6");
  });
});
