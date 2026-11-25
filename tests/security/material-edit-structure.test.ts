import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// Structural guards for Story 4.1 + 4.2 (spec-4 sections 0 and 3), by
// scanning the app's source (tests excluded):
// - AD-3: the edit and delete Server Actions (and their helper) use the
//   caller's user-session client only, never the admin client or the
//   secret key; both action files are Server Action modules.
// - The five edit RPCs are called only in features/material/edit-actions.ts;
//   the four material tables are deleted from only in
//   features/material/delete-actions.ts, by id with .select("id").
// - AD-9 / decision 9: listQuestions names exactly its approved columns
//   (no answer key, options, source pages or unverified reason), and the
//   QuestionList never renders any of them; question_edit_detail is the
//   only read of the answer key, and the dialog's extra select names only
//   the source pages and the verification fields.
// - Logging: the actions log ids and codes only.
// - The Document page links the Questions list right before "Ta quiz",
//   only while there are Questions; the step routes are unchanged.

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

const EDIT_ACTIONS = "features/material/edit-actions.ts";
const DELETE_ACTIONS = "features/material/delete-actions.ts";
const ITEM_PATHS = "features/material/item-paths.ts";
const QUESTION_LIST = "features/generation/components/question-list.tsx";
const QUERIES = "features/generation/queries.ts";
const DOCUMENT_PAGE = "app/documents/[documentId]/page.tsx";
const QUESTIONS_PAGE = "app/documents/[documentId]/sporsmal/page.tsx";
const EDIT_RPCS = [
  "edit_summary_point",
  "edit_key_concept",
  "edit_flashcard",
  "edit_question",
  "question_edit_detail",
];
const MATERIAL_TABLES = ["summary_points", "key_concepts", "flashcards", "questions"];
const ANSWER_KEY = /correct_option|\bexplanation\b|model_answer|\boptions\b|source_pages|unverified_reason/;

function importsOf(file: string): string[] {
  const pattern = /(?:import|export)[^"'`]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|require\(\s*["']([^"']+)["']\s*\)/g;
  return [...read(file).matchAll(pattern)].map((m) => m[1] ?? m[2] ?? m[3]);
}

describe("Story 4.1 + 4.2: the Server Actions use the user session only (AD-3)", () => {
  it("both action files are Server Action modules with the user-session client", () => {
    for (const file of [EDIT_ACTIONS, DELETE_ACTIONS]) {
      expect(read(file), file).toMatch(/^"use server";/);
      expect(importsOf(file), file).toContain("@/lib/supabase/server");
    }
  });

  it("no file of features/material imports the admin client or names the secret key", () => {
    const files = sourceFiles().filter((file) => file.startsWith("features/material/"));
    expect(files).toEqual(expect.arrayContaining([EDIT_ACTIONS, DELETE_ACTIONS, ITEM_PATHS]));
    for (const file of files) {
      expect(importsOf(file).some((spec) => /supabase\/admin/.test(spec)), file).toBe(false);
      expect(read(file), file).not.toMatch(/createAdminClient|SECRET_KEY|service_role/);
    }
  });

  it("the edit RPCs are called only in edit-actions.ts", () => {
    for (const rpc of EDIT_RPCS) {
      const callers = sourceFiles().filter((file) =>
        new RegExp(`\\.rpc\\(\\s*["']${rpc}["']`).test(read(file)) || code(file).includes(`"${rpc}"`),
      );
      expect(callers.filter((file) => file !== "lib/supabase/database.types.ts"), rpc).toEqual([EDIT_ACTIONS]);
    }
  });

  it("the material tables are deleted from only in delete-actions.ts, by id with .select(\"id\")", () => {
    const deleters = sourceFiles().filter((file) => /\.delete\(\)/.test(code(file)) && MATERIAL_TABLES.some((t) => code(file).includes(`"${t}"`)));
    expect(deleters).toEqual([DELETE_ACTIONS]);
    expect(code(DELETE_ACTIONS)).toMatch(/\.from\(table\)\.delete\(\)\.eq\("id", id\)\.select\("id"\)/);
  });

  it("the actions log ids and codes only", () => {
    for (const file of [EDIT_ACTIONS, DELETE_ACTIONS]) {
      const source = code(file);
      expect(source.match(/console\./g), file).toHaveLength(1);
      expect(source).toMatch(/ids: \{ userId\?: string; itemId: string; code\?: string \}/);
      const calls = source.match(/\blog\([^;]*\);/g) ?? [];
      expect(calls.length, file).toBeGreaterThan(2);
      for (const call of calls) {
        expect(call, file).toMatch(/^log\("\w+", \{[^}]*\}\);$/);
        expect(call, file).not.toMatch(/text|term|definition|front|back|question:|value|input|data/);
      }
    }
  });
});

describe("Story 4.1: the answer key stays out of the Questions list (AD-9, decision 9)", () => {
  it("listQuestions selects exactly the approved columns", () => {
    const source = code(QUERIES);
    expect(source).toContain(
      'export const QUESTION_LIST_SELECT =\n  "id, generation_job_id, position, type, question, verification_status, edited_by_user";',
    );
    const body = source.slice(
      source.indexOf("export async function listQuestions"),
      source.indexOf("export async function countQuizQuestions"),
    );
    // Plus the embedded answer count (review B1/E4): a number, no answer column.
    expect(source).toContain('export const QUESTION_ANSWER_COUNT = "answers:question_answers(count)";');
    expect(body).toMatch(/\.from\("questions"\)\s*\.select\(`\$\{QUESTION_LIST_SELECT\}, \$\{QUESTION_ANSWER_COUNT\}`\)/);
    expect(body).not.toMatch(/\.select\("question_id"\)|\.in\("question_id"/);
    expect(body).toMatch(/verificationOf\(\{ \.\.\.row, unverified_reason: null \}, jobs\)/);
    // The only mention of a forbidden column is that null.
    expect(body.replace("unverified_reason: null", "")).not.toMatch(ANSWER_KEY);
  });

  it("QuestionList renders no answer key, option, source or reason", () => {
    const source = code(QUESTION_LIST);
    expect(source).not.toMatch(/correctOption|explanation|modelAnswer|options|sourcePages|unverifiedReason/);
    expect(source).not.toMatch(/ItemSourceChip|SourceChip|UnverifiedReason/);
    expect(source).not.toMatch(ANSWER_KEY);
  });

  it("the edit dialog's extra read names only the source pages and the verification fields", () => {
    const source = code(EDIT_ACTIONS);
    const selects = [...source.matchAll(/\.select\("([^"]*)"\)/g)].map((m) => m[1]);
    expect(selects).toEqual(["source_pages, verification_status, unverified_reason"]);
    expect(code(ITEM_PATHS)).toMatch(/\.select\("document_id"\)/);
    expect(code(ITEM_PATHS)).not.toMatch(ANSWER_KEY);
  });
});

describe("Story 4.1: the Questions route and the Document page link", () => {
  it("/sporsmal is a MaterialShell titled Spørsmål with the QuestionList", () => {
    const page = code(QUESTIONS_PAGE);
    expect(page).toMatch(/<MaterialShell[\s\S]*title="Spørsmål"/);
    expect(page).toMatch(/<QuestionList questions=\{await listQuestions\(supabase, document\.id\)\} \/>/);
  });

  it("'Åpne spørsmålene' is its own <li> right before StartQuizItem, only with Questions", () => {
    const page = code(DOCUMENT_PAGE);
    const list = page.slice(page.indexOf('<ul className="flex flex-col gap-1">'), page.indexOf("</ul>"));
    const link = list.indexOf("{quizQuestionCount > 0 && (");
    expect(link).toBeGreaterThan(list.indexOf("kinds.map"));
    const item = list.slice(link, list.indexOf("<StartQuizItem"));
    expect(item).toMatch(/<li>\s*<Link\s+href=\{`\/documents\/\$\{document\.id\}\/sporsmal`\}/);
    expect(item).toContain("Åpne spørsmålene");
    expect(list.slice(list.indexOf("<StartQuizItem"))).not.toContain("sporsmal");
  });

  it("the job-driven step routes are unchanged (no Questions step)", () => {
    expect(code("features/generation/steps.ts")).not.toMatch(/sporsmal/);
    const tables = code(QUERIES).match(/const MATERIAL_TABLES = \[[\s\S]*?\] as const;/)?.[0] ?? "";
    expect(tables).not.toContain("questions");
  });
});
