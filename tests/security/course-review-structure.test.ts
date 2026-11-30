import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Structural guards for Story 5.4 (spec decisions 1, 3, 11, 12, 16–21;
// scenario matrix rows 8, 14, 16), by scanning the source (comments
// stripped where code is meant):
// - Row 16 / decision 21 / AD-3: no admin client in the new reads, the
//   loader, the route or the Course page; the reads take the caller's
//   client as a parameter and never create one; the route's content and
//   the Course page pass their createClient() user session.
// - Decisions 12, 17, 18 (row 14): the Course's cards are read in chunks of
//   IDS_PER_REQUEST Document ids, each paged with readAllPages in the
//   stable order document_id, position, id; the marks in chunks of
//   IDS_PER_REQUEST card ids; the count is the verified head count.
// - Decision 21: the loader's guard order, without a try block.
// - Decision 1: the route renders its content inside <Suspense>; no
//   caching directive.
// - Decisions 11, 16: one source view per shown card's Document, keyed by
//   the Document; Course mode inside the one ReviewSession (no copy).
// - Decisions 3, 4, 19 (row 8): "Start repetisjon" right under "Last opp"
//   in the same HideWhileSourceView, from the soft count in the same
//   Promise.all.

const ROOT = process.cwd();
const read = (file: string) => readFileSync(join(ROOT, file), "utf8").replace(/\r\n/g, "\n");
const code = (file: string) =>
  read(file)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

const GENERATION_QUERIES = "features/generation/queries.ts";
const REVIEW_QUERIES = "features/review/queries.ts";
const LOADER = "features/review/load-course-review.ts";
const SESSION = "features/review/review-session.tsx";
const LINK = "features/review/start-review-link.tsx";
const READ_ALL_PAGES = "lib/supabase/read-all-pages.ts";
const ROUTE_PAGE = "app/courses/[courseId]/repetisjon/page.tsx";
const ROUTE_CONTENT = "app/courses/[courseId]/repetisjon/review-content.tsx";
const COURSE_PAGE = "app/courses/[courseId]/page.tsx";

const ADMIN = /supabase\/admin|createAdminClient|SECRET_KEY|service_role/;
const CACHING = /["']use cache(:[^"']*)?["']|unstable_cache|\brevalidate(Path|Tag)?\b|cacheLife|cacheTag/;

/** The body of `export async function name(` up to the next top-level export. */
function body(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}(`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  const end = source.indexOf("\nexport ", start + 1);
  return source.slice(start, end < 0 ? undefined : end);
}

describe("Story 5.4: only the caller's user session (decision 21, row 16, AD-3)", () => {
  it("no admin client in the new reads, the loader, the session, the route or the Course page", () => {
    for (const file of [
      GENERATION_QUERIES,
      REVIEW_QUERIES,
      LOADER,
      SESSION,
      LINK,
      READ_ALL_PAGES,
      ROUTE_PAGE,
      ROUTE_CONTENT,
      COURSE_PAGE,
      "features/review/index.ts",
    ]) {
      expect(read(file), file).not.toMatch(ADMIN);
    }
  });

  it("the reads take the client as a parameter and never create one", () => {
    const generation = code(GENERATION_QUERIES);
    for (const name of ["listCourseFlashcards", "countCourseFlashcardsOrZero"]) {
      const fn = body(generation, name);
      expect(fn, name).toMatch(new RegExp(`export async function ${name}\\(\\s*client: GenerationClient,`));
      expect(fn, name).not.toMatch(/createClient|admin/);
    }
    const marks = body(code(REVIEW_QUERIES), "listFlashcardMarks");
    expect(marks).toMatch(/export async function listFlashcardMarks\(\s*client: ReviewClient,/);
    expect(marks).not.toMatch(/createClient|admin/);
    const loader = body(code(LOADER), "loadCourseReview");
    expect(loader).toMatch(/export async function loadCourseReview\(\s*client: ReviewClient,/);
    expect(loader).not.toMatch(/createClient|admin/);
    expect(code(READ_ALL_PAGES)).not.toMatch(/createClient|from\(/);
  });

  it("the route's content and the Course page pass their createClient() user session", () => {
    const content = code(ROUTE_CONTENT);
    expect(content).toMatch(/import \{ createClient \} from "@\/lib\/supabase\/server";/);
    expect(content).toMatch(/const supabase = await createClient\(\);/);
    expect(content).toMatch(/await loadCourseReview\(supabase, courseId\)/);
    const page = code(COURSE_PAGE);
    expect(page).toMatch(/countCourseFlashcardsOrZero\(supabase, course\.id\)/);
  });

  it("no write: the new reads name no insert, upsert, update, delete or RPC", () => {
    const fns = [
      body(code(GENERATION_QUERIES), "listCourseFlashcards"),
      body(code(GENERATION_QUERIES), "countCourseFlashcardsOrZero"),
      body(code(REVIEW_QUERIES), "listFlashcardMarks"),
      body(code(LOADER), "loadCourseReview"),
    ];
    for (const fn of fns) expect(fn).not.toMatch(/\.rpc\(|\.(insert|upsert|update|delete)\(/);
  });
});

describe("Story 5.4: nothing is cut (decisions 12, 17, 18, 19; row 14)", () => {
  it("the Course's cards: chunks of IDS_PER_REQUEST Document ids, each read with a cursor in the stable order (review F1)", () => {
    const source = code(GENERATION_QUERIES);
    const fn = body(source, "listCourseFlashcards");
    expect(fn).toMatch(/start < documentIds\.length; start \+= IDS_PER_REQUEST/);
    expect(fn).toMatch(/documentIds\.slice\(start, start \+ IDS_PER_REQUEST\)/);
    expect(fn).toMatch(/await readCourseFlashcardChunk\(client, chunk\)/);
    // Dedupe by id as a safety net.
    expect(fn).toMatch(/if \(!byId\.has\(row\.id\)\) byId\.set\(row\.id, row\);/);
    expect(fn).toMatch(/jobInfos\(/);
    expect(fn).not.toMatch(/readAllPages|\.range\(/);
    // Keyset paging: after the last row read, PAGE_SIZE per page, until an EMPTY page.
    const start = source.indexOf("async function readCourseFlashcardChunk(");
    expect(start).toBeGreaterThan(-1);
    const chunk = source.slice(start, source.indexOf("\n}\n", start));
    expect(chunk).toMatch(
      /client\s*\.from\("flashcards"\)\s*\.select\(COURSE_FLASHCARDS_SELECT\)\s*\.in\("document_id", \[\.\.\.chunk\]\)/,
    );
    expect(chunk).toMatch(
      /query\.or\(\s*`document_id\.gt\.\$\{last\.document_id\},and\(document_id\.eq\.\$\{last\.document_id\},position\.gt\.\$\{last\.position\}\)`,?\s*\)/,
    );
    expect(chunk).toMatch(/\.order\("document_id"\)\s*\.order\("position"\)\s*\.order\("id"\)\s*\.limit\(PAGE_SIZE\);/);
    expect(chunk).toMatch(/if \(batch\.length === 0\) return rows;/);
    expect(chunk).toMatch(/last = batch\[batch\.length - 1\];/);
    expect(chunk).not.toMatch(/\.range\(|offset/);
    expect(source).toMatch(/import \{ PAGE_SIZE \} from "@\/lib\/supabase\/read-all-pages";/);
    // Decision 17: listFlashcards' columns plus the Document id.
    expect(code(GENERATION_QUERIES)).toMatch(
      /COURSE_FLASHCARDS_SELECT =\s*"id, generation_job_id, document_id, position, front, back, source_pages, verification_status, unverified_reason, edited_by_user";/,
    );
    // readAllPages reads until an EMPTY page (moved unchanged).
    expect(code(READ_ALL_PAGES)).toMatch(/if \(batch\.length === 0\) return rows;/);
    expect(code(READ_ALL_PAGES)).toMatch(/from \+= batch\.length;/);
  });

  it("the marks: one `in` per IDS_PER_REQUEST card ids", () => {
    const fn = body(code(REVIEW_QUERIES), "listFlashcardMarks");
    expect(fn).toMatch(/start < ids\.length; start \+= IDS_PER_REQUEST/);
    expect(fn).toMatch(/\.in\("flashcard_id", ids\.slice\(start, start \+ IDS_PER_REQUEST\)\)/);
    expect(fn.match(/\.in\(/g)).toHaveLength(1);
  });

  it("the count is the verified head count, and soft", () => {
    const fn = body(code(GENERATION_QUERIES), "countCourseFlashcardsOrZero");
    expect(fn).toMatch(
      /\.from\("flashcards"\)\s*\.select\("id, documents!inner\(course_id\)", \{ count: "exact", head: true \}\)\s*\.eq\("documents\.course_id", courseId\);/,
    );
    // Review B2: the error is kept and its code logged (as in 5.3).
    expect(fn).toMatch(
      /catch \(error\) \{\s*logCourseFlashcardCountFailed\(courseId, countErrorCode\(error\)\);\s*return 0;/,
    );
    expect(fn).toMatch(/if \(error\) throw new CourseFlashcardCountError\(error\.code\);/);
  });
});

describe("Story 5.4: the loader and the route (decisions 1, 21)", () => {
  it("the guard order: getClaims → /auth/login, getCourse → notFound(), then Documents, cards, marks; no try", () => {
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
      at("notFound()"),
      at("listDocuments(client, course.id)"),
      at("listCourseFlashcards(client, documents)"),
      at("listFlashcardMarks("),
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(loader.match(/notFound\(\)/g)).toHaveLength(1);
    expect(loader).not.toMatch(/\btry\b/);
  });

  it("the page renders the content inside Suspense and reads nothing itself; no caching anywhere", () => {
    const page = code(ROUTE_PAGE);
    expect(page).toMatch(/<Suspense[\s\S]*<CourseReviewContent params=\{params\} \/>[\s\S]*<\/Suspense>/);
    expect(page).not.toMatch(/loadCourseReview|createClient|getClaims|await /);
    for (const file of [ROUTE_PAGE, ROUTE_CONTENT, LOADER, SESSION, GENERATION_QUERIES, READ_ALL_PAGES]) {
      expect(read(file), file).not.toMatch(CACHING);
    }
  });

  it("the content runs ReviewSession in Course mode with the flashcard list's empty text (decision 20)", () => {
    const content = code(ROUTE_CONTENT);
    expect(content).toMatch(/<ReviewSession\s+course=\{\{ id: course\.id, name: course\.name \}\}/);
    expect(content).toMatch(/emptyText=\{EMPTY_FLASHCARDS\}/);
    expect(content).toMatch(/sourceDocumentOf\(document\)/);
  });
});

describe("Story 5.4: the session's Course mode (decisions 11, 13, 16)", () => {
  it("one source view per shown card's Document, keyed by it and titled Repetisjon; one ReviewSession", () => {
    const session = code(SESSION);
    expect(session).toMatch(
      /<SourceViewProvider key=\{document\.id\} document=\{document\} title=\{REVIEW_TITLE\}>/,
    );
    expect(session).toMatch(/<CourseReviewFrame document=\{current\?\.card\.document \?\? null\}/);
    expect(session).toMatch(/documentName=\{documentName\}/);
    expect(session).toMatch(/course \? `\/courses\/\$\{course\.id\}` : `\/documents\/\$\{documentId\}\/flashcards`/);
    expect(session.match(/export function ReviewSession\(/g)).toHaveLength(1);
    expect(code("features/review/index.ts")).toMatch(/export \{ ReviewSession \} from "\.\/review-session";/);
  });
});

describe("Story 5.4: the Course page (decisions 3, 4, 19; row 8)", () => {
  it("'Start repetisjon' right under 'Last opp' in the same HideWhileSourceView, from the count in the same Promise.all", () => {
    const page = code(COURSE_PAGE);
    expect(page).toMatch(
      /<HideWhileSourceView>\s*<h1 [\s\S]*>Last opp<\/Link>\s*<\/Button>\s*<StartCourseReviewLink courseId=\{course\.id\} cardCount=\{courseCardCount\} \/>\s*<\/HideWhileSourceView>/,
    );
    expect(page).toMatch(
      /const \[documents, weakPoints, quizHistory, courseCardCount\] = await Promise\.all\(\[[\s\S]*countCourseFlashcardsOrZero\(supabase, course\.id\),\s*\]\);/,
    );
    // A link, not a Server Action; nothing for 0 cards.
    const link = code(LINK);
    expect(link).not.toMatch(/"use server"|action=/);
    expect(link).toMatch(/export function StartCourseReviewLink[\s\S]*if \(cardCount <= 0\) return null;/);
    expect(link).toMatch(/return `\/courses\/\$\{courseId\}\/repetisjon`;/);
  });
});
