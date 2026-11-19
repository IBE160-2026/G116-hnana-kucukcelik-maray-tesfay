import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Story 3.3 review V2: the order and the rights in the applied migration
// (supabase/migrations/20261119162954_short_answer_feedback.sql), read as
// text. In every write path (answer_question, submit_short_answer,
// skip_question) the attempt row is locked (for update) before the replay
// check, which comes before the 55000 raise, which comes before the insert,
// which comes before the shared finish check; answer_question does not read
// question_skips. The three short-answer RPCs are revoked from public, anon
// and authenticated and granted to service_role only; answer_question stays
// granted to authenticated; the internal helpers are security invoker and
// revoked from public, anon and authenticated. A text check, not a
// behaviour check: the behaviour is in tests/isolation/short-answer.test.ts.

const SQL = readFileSync(
  join(process.cwd(), "supabase/migrations/20261119162954_short_answer_feedback.sql"),
  "utf8",
)
  .replace(/\r\n/g, "\n")
  // Without SQL line comments, so a comment cannot satisfy an assertion.
  .replace(/--[^\n]*/g, "");

/** The full text of one function definition, from "create" to its closing "$$;". */
function fn(name: string): string {
  const start = SQL.search(new RegExp(`create (or replace )?function public\\.${name}\\(`));
  expect(start, name).toBeGreaterThan(-1);
  const end = SQL.indexOf("$$;", SQL.indexOf("$$", SQL.indexOf("as $$", start) + 5));
  expect(end, name).toBeGreaterThan(start);
  return SQL.slice(start, end + 3);
}

/** The positions of the needles in order; each must exist. */
function positions(body: string, needles: (string | RegExp)[]): number[] {
  return needles.map((needle) => {
    const at = typeof needle === "string" ? body.indexOf(needle) : body.search(needle);
    expect(at, String(needle)).toBeGreaterThan(-1);
    return at;
  });
}

const sorted = (list: number[]) => [...list].sort((a, b) => a - b);

describe("V2: the write paths lock, replay, refuse, write and finish in that order", () => {
  it("answer_question: for update → stored answer (replay) → 55000 → insert → quiz_attempt_is_complete; no question_skips", () => {
    const body = fn("answer_question");
    const order = positions(body, [
      /from public\.quiz_attempts a\s+where a\.id = p_attempt_id and a\.user_id = v_uid\s+for update;/,
      /select \* into v_existing\s+from public\.question_answers qa/,
      "errcode = '55000'",
      "insert into public.question_answers",
      "public.quiz_attempt_is_complete(v_attempt.id, v_attempt.document_id, v_uid)",
    ]);
    expect(order).toEqual(sorted(order));
    // The replay branch ("if found then") is before the 55000 raise, which is in the else branch.
    expect(body.indexOf("if found then", order[1])).toBeLessThan(order[2]);
    expect(body).not.toContain("question_skips");
    expect(body).toContain("security definer");
    expect(body).toMatch(/v_uid uuid := auth\.uid\(\);/);
  });

  it.each([
    ["submit_short_answer", "insert into public.question_answers"],
    ["skip_question", "insert into public.question_skips"],
  ])("%s: 28000 → for update → stored answer or skip (replay) → 55000 → insert → quiz_attempt_is_complete", (name, insert) => {
    const body = fn(name);
    const order = positions(body, [
      "errcode = '28000'",
      /from public\.quiz_attempts a\s+where a\.id = p_attempt_id and a\.user_id = p_user_id\s+for update;/,
      "if v_answered or v_skipped then",
      "errcode = '55000'",
      insert,
      "public.quiz_attempt_is_complete(v_attempt.id, v_attempt.document_id, p_user_id)",
    ]);
    expect(order).toEqual(sorted(order));
    // Both tables are checked after the lock, before the replay branch.
    const answered = body.indexOf("from public.question_answers qa");
    const skipped = body.indexOf("from public.question_skips qs");
    expect(answered).toBeGreaterThan(order[1]);
    expect(skipped).toBeGreaterThan(order[1]);
    expect(Math.max(answered, skipped)).toBeLessThan(order[2]);
    expect(body).toContain("security definer");
    expect(body).not.toContain("auth.uid()");
    // Exactly one insert, of the right table.
    expect(body.match(/insert into public\.\w+/g)).toEqual([insert]);
  });

  it("short_answer_context: owner → replay → 55000 → model answer; writes nothing", () => {
    const body = fn("short_answer_context");
    const order = positions(body, [
      "errcode = '28000'",
      "if v_answered or v_skipped then",
      "errcode = '55000'",
      "'modelAnswer', v_model_answer",
    ]);
    expect(order).toEqual(sorted(order));
    expect(body).not.toMatch(/\binsert\b|\bupdate\b|\bdelete\b/);
    expect(body).toContain("stable");
  });
});

describe("V2: rights", () => {
  /** True when a "revoke execute on function public.<name>(...) from ..." names all of `roles`. */
  function revoked(name: string, roles: string[]): boolean {
    const pattern = new RegExp(`revoke execute on function public\\.${name}\\([\\s\\S]*?\\)\\s*from ([^;]+);`, "g");
    return [...SQL.matchAll(pattern)].some((m) => roles.every((role) => new RegExp(`\\b${role}\\b`).test(m[1])));
  }
  function grantees(name: string): string[] {
    const pattern = new RegExp(`grant execute on function public\\.${name}\\([\\s\\S]*?\\)\\s*to ([^;]+);`, "g");
    return [...SQL.matchAll(pattern)].flatMap((m) => m[1].split(",").map((role) => role.trim()));
  }

  it.each(["short_answer_context", "submit_short_answer", "skip_question"])(
    "%s: revoked from public, anon and authenticated; granted to service_role only",
    (name) => {
      expect(revoked(name, ["public", "anon", "authenticated"])).toBe(true);
      expect(grantees(name)).toEqual(["service_role"]);
    },
  );

  it("answer_question stays granted to authenticated (and only to it)", () => {
    expect(revoked("answer_question", ["public", "anon", "authenticated"])).toBe(true);
    expect(grantees("answer_question")).toEqual(["authenticated"]);
  });

  it.each(["quiz_attempt_is_complete", "quiz_attempt_finish", "short_answer_result"])(
    "the internal helper %s is security invoker, revoked from public, anon and authenticated, granted to nobody",
    (name) => {
      const body = fn(name);
      expect(body).toContain("security invoker");
      expect(body).not.toContain("security definer");
      expect(revoked(name, ["public", "anon", "authenticated"])).toBe(true);
      expect(grantees(name)).toEqual([]);
    },
  );

  it("question_skips: no client write grant", () => {
    expect(SQL).toMatch(/revoke all on table public\.question_skips from anon, authenticated;/);
    expect(SQL).toMatch(/grant select on table public\.question_skips to authenticated;/);
    expect(SQL).not.toMatch(/grant (insert|update|delete|all)[^;]*on table public\.question_skips to (anon|authenticated)/);
  });
});
