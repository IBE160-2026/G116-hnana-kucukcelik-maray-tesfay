import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Story 5.2 (FR27, spec decisions 3, 4, 5): the applied migration
// supabase/migrations/20261126163643_weak_points_quiz.sql, read as text.
// - Differential (decision 5): the bodies of answer_question,
//   short_answer_context, submit_short_answer and skip_question equal their
//   previous definitions in 20261119162954_short_answer_feedback.sql except
//   for exactly these changes: "and q.document_id = v_attempt.document_id"
//   becomes quiz_attempt_has_question(...) (once per function, with the
//   function's own user variable), the "or v_attempt.document_id is null"
//   in the attempt lookup is gone (the three service_role RPCs), and
//   answer_question's "attempt has no document" (22023) guard is gone.
//   Nothing else differs, character for character.
// - quiz_attempt_is_complete keeps the Document branch verbatim and adds the
//   membership branch; quiz_attempt_has_question is security invoker and
//   executable by nobody.
// - quiz_attempt_questions: RLS on, an owner select policy, revoke all from
//   anon/authenticated, select only for authenticated (no client write),
//   both composite foreign keys with on delete cascade.
// - start_weak_points_quiz: security definer, search_path '', bound to
//   auth.uid() (no user parameter), 28000 / P0002 / AS201, an explicit
//   user filter on every weak_points read, document_id null, random order;
//   execute for authenticated only.
// The behaviour is in tests/isolation/weak-points-quiz.test.ts.

const read = (file: string) =>
  readFileSync(join(process.cwd(), "supabase/migrations", file), "utf8").replace(/\r\n/g, "\n");

const NEW_RAW = read("20261126163643_weak_points_quiz.sql");
const OLD_RAW = read("20261119162954_short_answer_feedback.sql");
/** Without SQL line comments, so a comment cannot satisfy an assertion. */
const NEW = NEW_RAW.replace(/--[^\n]*/g, "");

/** The full text of one function definition, from "create" to its closing "$$;". */
function fn(sql: string, name: string): string {
  const start = sql.search(new RegExp(`create (or replace )?function public\\.${name}\\(`));
  expect(start, name).toBeGreaterThan(-1);
  const end = sql.indexOf("$$;", sql.indexOf("$$", sql.indexOf("as $$", start) + 5));
  expect(end, name).toBeGreaterThan(start);
  return sql.slice(start, end + 3);
}

/** Replaces `from` by `to`, requiring exactly `times` occurrences. */
function replaceExactly(body: string, from: string, to: string, times: number): string {
  const parts = body.split(from);
  expect(parts.length - 1, from).toBe(times);
  return parts.join(to);
}

const has = (user: string) =>
  `and public.quiz_attempt_has_question(v_attempt.id, v_attempt.document_id, q.id, ${user})`;

describe("decision 5: the four RPCs differ from 20261119162954 only by the membership predicate", () => {
  it("answer_question: the predicate and the removed 22023 guard, nothing else", () => {
    let expected = fn(OLD_RAW, "answer_question");
    expected = replaceExactly(
      expected,
      // The guard and the blank line after it (review B4: no double blank line left).
      "  if v_attempt.document_id is null then\n    raise exception 'answer_question: attempt has no document' using errcode = '22023';\n  end if;\n\n",
      "",
      1,
    );
    expected = replaceExactly(expected, "and q.document_id = v_attempt.document_id", has("v_uid"), 1);
    expected = expected.replace(/^create function/, "create or replace function");
    expect(fn(NEW_RAW, "answer_question")).toBe(expected);
  });

  it.each(["short_answer_context", "submit_short_answer", "skip_question"])(
    "%s: the predicate and the removed null-document check, nothing else",
    (name) => {
      let expected = fn(OLD_RAW, name);
      expected = replaceExactly(expected, "if not found or v_attempt.document_id is null then", "if not found then", 1);
      expected = replaceExactly(expected, "and q.document_id = v_attempt.document_id", has("p_user_id"), 1);
      expected = expected.replace(/^create function/, "create or replace function");
      expect(fn(NEW_RAW, name)).toBe(expected);
    },
  );

  it("no other function in the migration names the old predicate or the old guard", () => {
    expect(NEW).not.toContain("q.document_id = v_attempt.document_id");
    expect(NEW).not.toContain("v_attempt.document_id is null");
    expect(NEW).not.toContain("attempt has no document");
  });

  it("the four keep their grants (no grant or revoke statement for them here)", () => {
    for (const name of ["answer_question", "short_answer_context", "submit_short_answer", "skip_question"]) {
      expect(NEW).not.toMatch(new RegExp(`(grant|revoke)[^;]*function public\\.${name}\\(`));
    }
  });
});

describe("decision 5: quiz_attempt_is_complete and quiz_attempt_has_question", () => {
  it("quiz_attempt_is_complete keeps the Document branch and counts the membership when p_document_id is null", () => {
    const body = fn(NEW, "quiz_attempt_is_complete");
    expect(body).toContain("security invoker");
    expect(body).toMatch(/when p_document_id is not null then not exists \(\s*select 1\s*from public\.questions q\s*where q\.document_id = p_document_id/);
    expect(body).toMatch(/else not exists \(\s*select 1\s*from public\.quiz_attempt_questions m\s*where m\.attempt_id = p_attempt_id\s*and m\.user_id = p_user_id/);
    // A skip counts as handled in both branches.
    expect(body.match(/from public\.question_skips qs/g)).toHaveLength(2);
    expect(body.match(/from public\.question_answers qa/g)).toHaveLength(2);
  });

  it("quiz_attempt_has_question: security invoker; the Document rule or a membership row of the same attempt, Question and user", () => {
    const body = fn(NEW, "quiz_attempt_has_question");
    expect(body).toContain("security invoker");
    expect(body).not.toContain("security definer");
    expect(body).toMatch(/set search_path = ''/);
    expect(body).toMatch(/q\.id = p_question_id\s*and q\.user_id = p_user_id\s*and q\.document_id = p_document_id/);
    expect(body).toMatch(/m\.attempt_id = p_attempt_id\s*and m\.question_id = p_question_id\s*and m\.user_id = p_user_id/);
    expect(NEW).toMatch(
      /revoke execute on function public\.quiz_attempt_has_question\(uuid, uuid, uuid, uuid\)\s*from public, anon, authenticated, service_role;/,
    );
    expect(NEW).not.toMatch(/grant execute on function public\.quiz_attempt_has_question/);
  });
});

describe("review pass 1: V1, V2, V7 (H4)", () => {
  const SIX = [
    "quiz_attempt_has_question",
    "quiz_attempt_is_complete",
    "answer_question",
    "short_answer_context",
    "submit_short_answer",
    "skip_question",
  ];
  const definitions = (sql: string, name: string) =>
    sql.match(new RegExp(`create (or replace )?function public\\.${name}\\(`, "g"))?.length ?? 0;

  it("V1: the Document branch of quiz_attempt_is_complete is the old not exists (…) block verbatim (re-indented by two spaces inside the case)", () => {
    const old = fn(OLD_RAW, "quiz_attempt_is_complete");
    const oldBlock = old.slice(old.indexOf("  select not exists (") + "  select ".length, old.lastIndexOf("\n  );") + "\n  )".length);
    expect(oldBlock.startsWith("not exists (\n    select 1")).toBe(true);
    const reindented = oldBlock.replace(/\n/g, "\n  ");
    const body = fn(NEW_RAW, "quiz_attempt_is_complete");
    expect(body).toContain(`  select case\n    when p_document_id is not null then ${reindented}\n    else not exists (`);
  });

  it("V2: each of the six functions is defined exactly once in the migration, and no newer migration redefines them", () => {
    for (const name of [...SIX, "start_weak_points_quiz"]) expect(definitions(NEW, name), name).toBe(1);
    const newer = readdirSync(join(process.cwd(), "supabase/migrations"))
      .filter((file) => file.endsWith(".sql") && file > "20261126163643_weak_points_quiz.sql");
    for (const file of newer) {
      const sql = read(file).replace(/--[^\n]*/g, "");
      for (const name of [...SIX, "start_weak_points_quiz"]) expect(definitions(sql, name), `${file}: ${name}`).toBe(0);
    }
  });

  it("V7 (H4): quiz_attempt_is_complete's membership branch uses the helper's membership predicate (attempt_id and user_id on quiz_attempt_questions)", () => {
    const squash = (text: string) => text.replace(/\s+/g, " ");
    const complete = squash(fn(NEW, "quiz_attempt_is_complete"));
    const helper = squash(fn(NEW, "quiz_attempt_has_question"));
    const membership = "from public.quiz_attempt_questions m where m.attempt_id = p_attempt_id and";
    expect(complete).toContain(`${membership} m.user_id = p_user_id`);
    expect(helper).toContain(`${membership} m.question_id = p_question_id and m.user_id = p_user_id`);
    // is_complete then checks each member's own question_id against answers and skips.
    expect(complete).toContain("qa.attempt_id = p_attempt_id and qa.question_id = m.question_id");
    expect(complete).toContain("qs.attempt_id = p_attempt_id and qs.question_id = m.question_id");
  });
});

describe("decision 3: quiz_attempt_questions — grants, RLS, keys", () => {
  it("RLS on, one owner select policy, select only for authenticated, never a client write", () => {
    expect(NEW).toMatch(/alter table public\.quiz_attempt_questions enable row level security;/);
    const policies = [...NEW.matchAll(/create policy "(\w+)"\s*on public\.quiz_attempt_questions\s*for (\w+)\s*to (\w+)\s*using \(([^;]*)\);/g)];
    expect(policies.map((m) => [m[1], m[2], m[3], m[4].trim()])).toEqual([
      ["quiz_attempt_questions_owner_select", "select", "authenticated", "user_id = (select auth.uid())"],
    ]);
    expect(NEW).toMatch(/revoke all on table public\.quiz_attempt_questions from anon, authenticated;/);
    const grants = [...NEW.matchAll(/grant ([^;]*?) on table public\.quiz_attempt_questions to (\w+);/g)].map((m) => [m[1], m[2]]);
    expect(grants).toEqual([
      ["select", "authenticated"],
      ["all", "service_role"],
    ]);
  });

  it("primary key (attempt_id, question_id), unique (attempt_id, position), composite FKs with on delete cascade", () => {
    const table = NEW.slice(NEW.indexOf("create table public.quiz_attempt_questions"), NEW.indexOf(");\n", NEW.indexOf("create table public.quiz_attempt_questions")));
    expect(table).toMatch(/primary key \(attempt_id, question_id\)/);
    expect(table).toMatch(/unique \(attempt_id, position\)/);
    expect(table).toMatch(/foreign key \(attempt_id, user_id\)\s*references public\.quiz_attempts \(id, user_id\) on delete cascade/);
    expect(table).toMatch(/foreign key \(question_id, user_id\)\s*references public\.questions \(id, user_id\) on delete cascade/);
    expect(table).toMatch(/check \(position >= 0\)/);
  });
});

describe("decision 4: start_weak_points_quiz", () => {
  const body = () => fn(NEW, "start_weak_points_quiz");

  it("security definer, search_path '', only p_course_id, the user from auth.uid()", () => {
    const source = body();
    expect(source).toMatch(/^create function public\.start_weak_points_quiz\(p_course_id uuid\)\s*returns jsonb/);
    expect(source).toContain("security definer");
    expect(source).toMatch(/set search_path = ''/);
    expect(source).toMatch(/v_uid uuid := auth\.uid\(\);/);
    expect(source.match(/auth\.uid\(\)/g)).toHaveLength(1);
    expect(source).not.toMatch(/p_user_id/);
  });

  it("28000 → the Course is the caller's (P0002) → AS201 → insert attempt with document_id null → membership in random order", () => {
    const source = body();
    const at = (needle: string | RegExp) => {
      const index = typeof needle === "string" ? source.indexOf(needle) : source.search(needle);
      expect(index, String(needle)).toBeGreaterThan(-1);
      return index;
    };
    const order = [
      at("errcode = '28000'"),
      at(/from public\.courses c where c\.id = p_course_id and c\.user_id = v_uid/),
      at("errcode = 'P0002'"),
      at("errcode = 'AS201'"),
      at(/insert into public\.quiz_attempts \(user_id, course_id, document_id\)\s*values \(v_uid, p_course_id, null\)/),
      at("insert into public.quiz_attempt_questions"),
      at("order by random()"),
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(source).toMatch(/jsonb_build_object\('attemptId', v_attempt_id, 'total', v_total\)/);
  });

  it("every weak_points read filters on the caller explicitly (RLS does not apply inside a definer)", () => {
    const source = body();
    const reads = [...source.matchAll(/from public\.weak_points wp\s*where ([^\n]*)/g)].map((m) => m[1].trim().replace(/;$/, ""));
    expect(reads).toHaveLength(2);
    for (const where of reads) expect(where).toBe("wp.course_id = p_course_id and wp.user_id = v_uid");
  });

  it("H1 (B2 = E1 = V3): AS201 again on the inserted row count, right after the membership insert, so an empty snapshot rolls the attempt back", () => {
    const source = body();
    const insert = source.indexOf("insert into public.quiz_attempt_questions");
    const rowCount = source.indexOf("get diagnostics v_total = row_count;");
    const ret = source.indexOf("return jsonb_build_object");
    expect(insert).toBeGreaterThan(-1);
    expect(rowCount).toBeGreaterThan(insert);
    expect(ret).toBeGreaterThan(rowCount);
    const between = source.slice(rowCount + "get diagnostics v_total = row_count;".length, ret);
    expect(between.trim()).toBe(
      "if v_total = 0 then\n    raise exception 'start_weak_points_quiz: no weak points' using errcode = 'AS201';\n  end if;",
    );
    // Both AS201 raises are identical (one error for the early count and the race).
    const raises = source.match(/raise exception '[^']*' using errcode = 'AS201'/g);
    expect(raises).toHaveLength(2);
    expect(raises![0]).toBe(raises![1]);
  });

  it("execute for authenticated only", () => {
    expect(NEW).toMatch(/revoke all on function public\.start_weak_points_quiz\(uuid\) from public, anon, authenticated;/);
    const grants = [...NEW.matchAll(/grant execute on function public\.start_weak_points_quiz\(uuid\) to ([^;]+);/g)].map((m) => m[1].trim().replace(/;$/, ""));
    expect(grants).toEqual(["authenticated"]);
  });
});
