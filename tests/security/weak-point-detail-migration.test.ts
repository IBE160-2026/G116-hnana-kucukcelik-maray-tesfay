import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Story 3.4 review patch V5: the applied migration
// (supabase/migrations/20261123162137_weak_point_detail.sql), read as text
// with the SQL comments stripped, so a comment cannot satisfy an assertion.
// weak_point_detail is security definer with an empty search_path, so RLS
// does not apply inside it: BOTH reads must filter on the caller themselves
// (the Question and the answer), and either filter alone would hide the
// other's removal from the behaviour tests. It returns the latest answer in
// the weak_points view's order, never the model answer, and is revoked from
// public, anon and authenticated, then granted to authenticated only (no
// service_role). A text check, not a behaviour check: the behaviour is in
// tests/isolation/weak-points.test.ts. Pattern: short-answer-migration.test.ts.

const SQL = readFileSync(
  join(process.cwd(), "supabase/migrations/20261123162137_weak_point_detail.sql"),
  "utf8",
)
  .replace(/\r\n/g, "\n")
  .replace(/--[^\n]*/g, "");

/** The function's definition, from "create" to its closing "$$;". */
function definition(): string {
  const start = SQL.search(/create (or replace )?function public\.weak_point_detail\(p_question_id uuid\)/);
  expect(start).toBeGreaterThan(-1);
  const body = SQL.indexOf("as $$", start);
  const end = SQL.indexOf("$$;", body + 5);
  expect(end).toBeGreaterThan(body);
  return SQL.slice(start, end + 3);
}

/** Whitespace collapsed, for statements that span lines. */
const flat = (text: string) => text.replace(/\s+/g, " ").trim();

describe("V5: weak_point_detail in the migration", () => {
  it("is the migration's only function, security definer with search_path = ''", () => {
    expect(SQL.match(/create (or replace )?function /g)).toHaveLength(1);
    const header = flat(definition().slice(0, definition().indexOf("as $$")));
    expect(header).toContain("returns jsonb");
    expect(header).toContain("security definer");
    expect(header).not.toContain("security invoker");
    expect(header).toContain("set search_path = ''");
  });

  it("takes the caller from auth.uid() (no p_user_id) and refuses no caller with 28000", () => {
    const body = definition();
    expect(body).toMatch(/v_uid uuid := auth\.uid\(\);/);
    expect(body).not.toMatch(/p_user_id/);
    expect(flat(body)).toContain("if v_uid is null then raise exception 'weak_point_detail: not signed in' using errcode = '28000';");
  });

  it("filters BOTH the Question and the answer on user_id = v_uid", () => {
    const body = flat(definition());
    expect(body).toMatch(/from public\.questions q where q\.id = p_question_id and q\.user_id = v_uid;/);
    expect(body).toMatch(
      /from public\.question_answers qa where qa\.question_id = p_question_id and qa\.user_id = v_uid order by/,
    );
    expect(body.match(/user_id = v_uid/g)).toHaveLength(2);
  });

  it("reads the latest answer in the weak_points view's order: answered_at desc, attempt_id desc, limit 1", () => {
    expect(flat(definition())).toContain("order by qa.answered_at desc, qa.attempt_id desc limit 1;");
  });

  it("raises P0002 with one message for every not-found case", () => {
    const body = flat(definition());
    const raises = body.match(/raise exception '[^']*' using errcode = '[^']*'/g) ?? [];
    expect(raises).toEqual([
      "raise exception 'weak_point_detail: not signed in' using errcode = '28000'",
      "raise exception 'weak_point_detail: not found' using errcode = 'P0002'",
      "raise exception 'weak_point_detail: not found' using errcode = 'P0002'",
    ]);
  });

  it("never names model_answer, and returns only the agreed keys", () => {
    expect(SQL).not.toMatch(/model_answer/i);
    const keys = [...definition().matchAll(/'(\w+)', (?:to_jsonb\()?v_/g)].map((match) => match[1]);
    expect(new Set(keys)).toEqual(
      new Set(["type", "question", "options", "correctOption", "explanation", "chosenOption", "verdict", "answeredAt", "answerText", "feedback"]),
    );
  });

  it("is revoked from public, anon and authenticated, then granted to authenticated only", () => {
    const statements = flat(SQL.slice(SQL.indexOf("$$;") + 3));
    const revoke = "revoke execute on function public.weak_point_detail(uuid) from public, anon, authenticated;";
    const grant = "grant execute on function public.weak_point_detail(uuid) to authenticated;";
    expect(statements).toContain(revoke);
    expect(statements).toContain(grant);
    expect(statements.indexOf(revoke)).toBeLessThan(statements.indexOf(grant));
    expect(statements.match(/\bgrant /g)).toHaveLength(1);
    expect(SQL).not.toMatch(/service_role/);
    expect(SQL).not.toMatch(/to (public|anon)\b/);
  });
});
