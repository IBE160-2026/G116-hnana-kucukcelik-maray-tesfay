import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Story 4.1 + 4.2 (spec-4 sections 1–2): the applied migration
// (supabase/migrations/20261125115808_material_edit.sql), read as text with
// the SQL comments stripped, so a comment cannot satisfy an assertion. The
// five RPCs are security definer with an empty search_path (RLS does not
// apply inside them), so each must filter on auth.uid() itself; they are
// revoked from public, anon and authenticated, then granted to
// authenticated only. The three helpers are security invoker and revoked
// from every role, and use the explicit JS-\s class. No RPC updates type,
// source_pages, verification_status or unverified_reason; edit_question checks for an answer (55000) before
// any field validation. The delete grants are the only table rights added.
// A text check, not a behaviour check: the behaviour is in
// tests/isolation/material-edit.test.ts. Pattern:
// weak-point-detail-migration.test.ts.

const SQL = readFileSync(
  join(process.cwd(), "supabase/migrations/20261125115808_material_edit.sql"),
  "utf8",
)
  .replace(/\r\n/g, "\n")
  .replace(/--[^\n]*/g, "");

const RPCS = {
  edit_summary_point: "uuid, text",
  edit_key_concept: "uuid, text, text",
  edit_flashcard: "uuid, text, text",
  question_edit_detail: "uuid",
  edit_question: "uuid, text, text[], integer, text, text",
} as const;
type Rpc = keyof typeof RPCS;
const RPC_NAMES = Object.keys(RPCS) as Rpc[];
const HELPERS = ["_material_trim", "_material_collapse", "_material_normalise"] as const;

/**
 * JavaScript's \s (ECMAScript WhiteSpace + LineTerminator) as the explicit
 * SQL class of the corrected helpers (review B2/E5/V2): the escapes stay
 * escapes for the regex engine, the other characters are literal in the
 * file. Not Postgres' own \s (ICU), which misses U+FEFF and matches U+0085
 * and U+001C–U+001F.
 */
const WS = "[\\t\\n\\v\\f\\r    -     　﻿]";

/** Whitespace collapsed, for statements that span lines. */
const flat = (text: string) => text.replace(/\s+/g, " ").trim();

/** A function's definition, from "create" to its closing "$$;". */
function definition(name: string): string {
  const start = SQL.search(new RegExp(`create (or replace )?function public\\.${name}\\(`));
  expect(start, name).toBeGreaterThan(-1);
  const body = SQL.indexOf("as $$", start);
  const end = SQL.indexOf("$$;", body + 5);
  expect(end).toBeGreaterThan(body);
  return SQL.slice(start, end + 3);
}

const header = (name: string) => {
  const text = definition(name);
  return flat(text.slice(0, text.indexOf("as $$")));
};

describe("material_edit migration: functions", () => {
  it("creates exactly the five RPCs and the three helpers, nothing else", () => {
    const created = [...SQL.matchAll(/create (or replace )?function public\.(\w+)\(/g)].map((m) => m[2]);
    expect(created.sort()).toEqual([...RPC_NAMES, ...HELPERS].sort());
    expect(SQL).not.toMatch(/create (table|view|trigger|policy)|alter table|drop /i);
  });

  it.each(RPC_NAMES)("%s is security definer with search_path = '' and returns jsonb", (name) => {
    const head = header(name);
    expect(head).toContain("returns jsonb");
    expect(head).toContain("security definer");
    expect(head).not.toContain("security invoker");
    expect(head).toContain("set search_path = ''");
  });

  it.each(RPC_NAMES)("%s takes the caller from auth.uid(), refuses none with 28000, filters on it", (name) => {
    const body = flat(definition(name));
    expect(body).toContain("v_uid uuid := auth.uid();");
    expect(body).not.toMatch(/p_user_id/);
    expect(body).toContain(`if v_uid is null then raise exception '${name}: not signed in' using errcode = '28000';`);
    expect(body).toMatch(/\.user_id = v_uid/);
    expect(body).toContain(`raise exception '${name}: not found' using errcode = 'P0002';`);
  });

  it("every update and every duplicate lookup filters on the caller", () => {
    for (const name of RPC_NAMES) {
      const body = flat(definition(name));
      for (const update of body.match(/update public\.\w+ \w+ set [^;]*;/g) ?? []) {
        expect(update, name).toMatch(/where \w+\.id = p_id and \w+\.user_id = v_uid/);
      }
      for (const lookup of body.match(/if exists \( select 1 from public\.(key_concepts|questions) [^)]*\)/g) ?? []) {
        expect(lookup, name).toContain("user_id = v_uid");
      }
    }
  });

  it.each(RPC_NAMES)("%s never writes type, source_pages, verification_status or unverified_reason", (name) => {
    const body = flat(definition(name));
    for (const update of body.match(/update public\.\w+ \w+ set [^;]*;/g) ?? []) {
      const set = update.slice(update.indexOf(" set "), update.indexOf(" where "));
      expect(set, name).not.toMatch(/\btype\b|source_pages|verification_status|unverified_reason/);
      expect(set, name).toContain("edited_by_user = true");
    }
  });

  it("question_edit_detail only reads (no update)", () => {
    const body = flat(definition("question_edit_detail"));
    expect(body).not.toMatch(/\bupdate\b|\binsert\b|\bdelete\b/);
    expect(header("question_edit_detail")).toContain("stable");
  });

  it("edit_question checks for an answer (55000) after ownership and before any field validation", () => {
    const body = flat(definition("edit_question"));
    const owner = body.indexOf("'edit_question: not found' using errcode = 'P0002'");
    const answered = body.indexOf(
      "if exists (select 1 from public.question_answers qa where qa.question_id = p_id) then raise exception 'edit_question: already answered' using errcode = '55000';",
    );
    const firstValidation = body.indexOf("errcode = '22023'");
    expect(owner).toBeGreaterThan(-1);
    expect(answered).toBeGreaterThan(owner);
    expect(firstValidation).toBeGreaterThan(answered);
    expect(body.indexOf("_material_trim(p_question)")).toBeGreaterThan(answered);
  });

  it("the duplicate checks raise 23505 and use _material_normalise, never trim()/lower() directly", () => {
    for (const name of ["edit_key_concept", "edit_question"]) {
      const body = flat(definition(name));
      expect(body).toMatch(/using errcode = '23505'/);
      expect(body).toContain("public._material_normalise(");
    }
    for (const name of RPC_NAMES) {
      const body = flat(definition(name));
      expect(body, name).not.toMatch(/(?<![_\w])trim\(|(?<![_\w])lower\(/);
    }
  });

  it.each(HELPERS)("%s is security invoker with search_path = ''", (name) => {
    const head = header(name);
    expect(head).toContain("security invoker");
    expect(head).not.toContain("security definer");
    expect(head).toContain("set search_path = ''");
  });

  it("the helpers use the explicit JS-\\s class, never Postgres' bare \\s (review B2/E5/V2, V8)", () => {
    const body = (name: string) => {
      const text = definition(name);
      return text.slice(text.indexOf("as $$"));
    };
    // Raw text: flat() would itself collapse the class's Unicode spaces.
    for (const name of HELPERS) expect(body(name), name).not.toContain("\\s");
    expect(body("_material_trim")).toContain(`regexp_replace(\n    t,\n    '^${WS}+|${WS}+$',\n    '',\n    'g'\n  );`);
    expect(body("_material_collapse")).toContain(
      `regexp_replace(\n    public._material_trim(t),\n    '${WS}+',\n    ' ',\n    'g'\n  );`,
    );
    expect(flat(body("_material_normalise"))).toContain("select lower(public._material_collapse(t));");
    // No U+0085 or U+001C–U+001F, which JavaScript's \s does not match.
    expect(SQL).not.toMatch(/[\u0085\u001c-\u001f]/);
  });

  it("edit_key_concept stores the collapsed term (as generation does, V8)", () => {
    const body = flat(definition("edit_key_concept"));
    expect(body).toContain("v_term := public._material_collapse(p_term);");
  });
});

describe("material_edit migration: rights", () => {
  const statements = flat(SQL)
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => /^(grant|revoke)\b/.test(statement));

  it.each(RPC_NAMES)("%s: revoked from public, anon, authenticated, then granted to authenticated only", (name) => {
    const signature = `public.${name}(${RPCS[name]})`;
    const revoke = statements.findIndex(
      (s) => s === `revoke all on function ${signature} from public, anon, authenticated`,
    );
    const grant = statements.findIndex((s) => s === `grant execute on function ${signature} to authenticated`);
    expect(revoke).toBeGreaterThan(-1);
    expect(grant).toBeGreaterThan(revoke);
    const grants = statements.filter((s) => s.startsWith("grant") && s.includes(`function public.${name}(`));
    expect(grants).toEqual([`grant execute on function ${signature} to authenticated`]);
  });

  it.each(HELPERS)("%s is revoked from every role and granted to none", (name) => {
    expect(statements).toContain(
      `revoke all on function public.${name}(text) from public, anon, authenticated, service_role`,
    );
    expect(statements.filter((s) => s.startsWith("grant") && s.includes(name))).toEqual([]);
  });

  it("the table rights added are exactly the four delete grants to authenticated", () => {
    const tableGrants = statements.filter((s) => s.startsWith("grant") && s.includes(" on table "));
    expect(tableGrants.sort()).toEqual(
      ["summary_points", "key_concepts", "flashcards", "questions"]
        .map((table) => `grant delete on table public.${table} to authenticated`)
        .sort(),
    );
    expect(statements.filter((s) => s.startsWith("revoke") && s.includes(" on table "))).toEqual([]);
  });
});
