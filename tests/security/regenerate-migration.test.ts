import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Story 5.1 (spec-5-1 sections 0–2): the applied migration
// (supabase/migrations/20261125182351_regenerate_material.sql), read as text
// with the SQL comments stripped, so a comment cannot satisfy an assertion.
// The concurrency proofs (R1, R2, C2) were run against dev before the
// implementation (spec Implementasjonsnotater); this pins the statements
// they depend on: start_generation_job locks with for share in its own
// statements and counts in a following one; insert on generation_jobs is
// revoked from authenticated; replace_material locks each kind's rows
// (for update) and raises AS104 on edited_at > edit_baseline_at before its
// delete; retry_generation_job has the new signature, AS105 and the limit
// exemption for edit_conflict; edited_at and edit_baseline_at are set with
// clock_timestamp(), never now(); and the grants. Review pass 2
// (2026-11-26): conflict_retry_count (0–5) and AS106 before AS105, counted
// only for edit_conflict (H1); the one-time transition statements (H3); the
// Document row locked for update first in start_generation_job (E4); and a
// differential check (V2) that the redefined edit RPCs and replace_material
// equal their previous definitions (20261125115808_material_edit.sql,
// 20261115133737_quiz.sql) apart from the edited_at additions and the
// AS104 guards. Behaviour: tests/isolation/regenerate.test.ts. Pattern:
// material-edit-migration.test.ts.

/** A migration as text, SQL comments stripped. */
const migration = (file: string) =>
  readFileSync(join(process.cwd(), "supabase/migrations", file), "utf8")
    .replace(/\r\n/g, "\n")
    .replace(/--[^\n]*/g, "");

const SQL = migration("20261125182351_regenerate_material.sql");

/** Whitespace collapsed, for statements that span lines. */
const flat = (text: string) => text.replace(/\s+/g, " ").trim();
const FLAT = flat(SQL);

/** A function's (last) definition, from "create" to its closing "$$;". */
function definition(name: string, sql: string = SQL): string {
  const pattern = new RegExp(`create (or replace )?function public\\.${name}\\(`, "g");
  const starts = [...sql.matchAll(pattern)].map((m) => m.index);
  expect(starts.length, name).toBeGreaterThan(0);
  const start = starts.at(-1)!;
  const body = sql.indexOf("as $$", start);
  const end = sql.indexOf("$$;", body + 5);
  expect(end).toBeGreaterThan(body);
  return sql.slice(start, end + 3);
}

/** The body's statements (split on ";"), whitespace collapsed. */
const statements = (text: string) =>
  text
    .split(";")
    .map(flat)
    .filter((s) => s.length > 0);

const TABLES = {
  summaries: { table: "summary_points", alias: "sp" },
  key_concepts: { table: "key_concepts", alias: "kc" },
  flashcards: { table: "flashcards", alias: "fc" },
  quiz: { table: "questions", alias: "q" },
} as const;
const KINDS = Object.keys(TABLES) as (keyof typeof TABLES)[];

/** The four edit RPCs (Story 4) and the table each writes. */
const EDIT_TABLE = {
  edit_summary_point: "summary_points",
  edit_key_concept: "key_concepts",
  edit_flashcard: "flashcards",
  edit_question: "questions",
} as const;
const EDIT_RPCS = Object.keys(EDIT_TABLE) as (keyof typeof EDIT_TABLE)[];

describe("columns, constraint and table rights", () => {
  it("edited_at on the four material tables; edit_baseline_at not null, defaulting to clock_timestamp()", () => {
    for (const { table } of Object.values(TABLES)) {
      expect(FLAT).toContain(`alter table public.${table} add column edited_at timestamptz;`);
    }
    expect(FLAT).toContain(
      "alter table public.generation_jobs add column edit_baseline_at timestamptz not null default clock_timestamp();",
    );
  });

  it("failure_code accepts edit_conflict", () => {
    expect(FLAT).toContain(
      "check (failure_code in ('time_budget', 'stale', 'error', 'edit_conflict'))",
    );
  });

  it("insert on generation_jobs is revoked from authenticated and never granted again", () => {
    expect(FLAT).toContain("revoke insert on table public.generation_jobs from authenticated;");
    expect(FLAT).not.toMatch(/grant [^;]*insert[^;]* on (table )?public\.generation_jobs/);
  });

  it("only questions needs a column grant for edited_at; edit_baseline_at gets none", () => {
    expect(FLAT).toContain("grant select (edited_at) on table public.questions to authenticated;");
    expect(FLAT).not.toMatch(/grant [^;]*edit_baseline_at/);
  });

  it("H1: conflict_retry_count, not null, default 0, checked to 0–5; no grant beyond the table-wide select", () => {
    expect(FLAT).toContain(
      "alter table public.generation_jobs add column conflict_retry_count integer not null default 0 check (conflict_retry_count between 0 and 5);",
    );
    expect(FLAT).not.toMatch(/grant [^;]*conflict_retry_count/);
  });

  it("H3: the one-time transition — every existing job's baseline is its created_at; already edited rows get edited_at = the migration time", () => {
    const jobs = FLAT.indexOf("update public.generation_jobs set edit_baseline_at = created_at;");
    expect(jobs).toBeGreaterThan(
      FLAT.indexOf("alter table public.generation_jobs add column edit_baseline_at"),
    );
    for (const { table } of Object.values(TABLES)) {
      const backfill = FLAT.indexOf(
        `update public.${table} set edited_at = clock_timestamp() where edited_by_user and edited_at is null;`,
      );
      expect(backfill, table).toBeGreaterThan(FLAT.indexOf(`alter table public.${table} add column edited_at`));
      // Before any function is (re)defined: data only, once.
      expect(backfill, table).toBeLessThan(FLAT.indexOf("create or replace function"));
    }
    // No other statement outside the functions writes either column.
    const outside = FLAT.slice(0, FLAT.indexOf("create or replace function"));
    expect(outside.match(/update public\.\w+ set edited_at/g)).toHaveLength(4);
    expect(outside.match(/update public\.generation_jobs/g)).toHaveLength(1);
  });
});

describe("start_generation_job", () => {
  const text = definition("start_generation_job");
  const body = statements(text);

  it("is security definer with an empty search_path, bound to auth.uid()", () => {
    expect(flat(text)).toContain(
      "create function public.start_generation_job( p_document_id uuid, p_kind text, p_detail_level text, p_output_language text, p_confirm boolean )",
    );
    expect(flat(text)).toMatch(/security definer set search_path = ''/);
    expect(text).toContain("v_uid uuid := auth.uid();");
    expect(flat(text)).toContain("where d.id = p_document_id and d.user_id = v_uid for update;");
  });

  it("E4: the Document lookup locks the row (for update) before the material's for share locks", () => {
    const body = flat(text);
    const lookup = body.indexOf(
      "select d.id, d.status, d.output_language into v_document_id, v_document_status, v_document_language from public.documents d where d.id = p_document_id and d.user_id = v_uid for update;",
    );
    expect(lookup).toBeGreaterThan(-1);
    expect(body.indexOf("for share")).toBeGreaterThan(lookup);
    // The first lock the function takes.
    expect(body.indexOf("for ")).toBe(body.indexOf("for update;", lookup));
    expect(body.match(/for update/g)).toHaveLength(1);
  });

  it("locks each kind's rows with for share in a statement of its own, then counts in a following statement", () => {
    const shares = body
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => s.includes("for share"));
    expect(shares).toHaveLength(4);
    for (const { table, alias } of Object.values(TABLES)) {
      const lock = shares.find(({ s }) => s.includes(`from public.${table} ${alias} `));
      expect(lock, table).toBeTruthy();
      // The lock statement does nothing but lock.
      expect(lock!.s).toMatch(
        new RegExp(`perform 1 from public\\.${table} ${alias} where ${alias}\\.document_id = v_document_id for share$`),
      );
      expect(lock!.s).not.toContain("count(");
    }
    const count = body.findIndex((s) => s.includes("count(*)") && s.includes("into v_edited"));
    expect(count).toBeGreaterThan(Math.max(...shares.map(({ i }) => i)));
    expect(body[count]).not.toContain("for share");
    for (const { table, alias } of Object.values(TABLES)) {
      expect(body[count]).toContain(
        `select count(*) from public.${table} ${alias} where ${alias}.document_id = v_document_id and ${alias}.edited_by_user`,
      );
    }
  });

  it("asks for confirmation before anything is written; the Document is updated only for a full generation", () => {
    const flatText = flat(text);
    const ask = flatText.indexOf(
      "if v_edited > 0 and not coalesce(p_confirm, false) then return jsonb_build_object('needsConfirmation', true, 'editedCount', v_edited)",
    );
    expect(ask).toBeGreaterThan(-1);
    const update = flatText.indexOf("update public.documents d");
    const insert = flatText.indexOf("insert into public.generation_jobs");
    expect(update).toBeGreaterThan(ask);
    expect(insert).toBeGreaterThan(ask);
    expect(flatText).toContain(
      "if p_kind is null then update public.documents d set detail_level = p_detail_level, output_language = p_output_language where d.id = v_document_id and d.user_id = v_uid; end if;",
    );
    expect(flatText.match(/update public\.documents/g)).toHaveLength(1);
  });

  it("inserts the job with its planned steps and edit_baseline_at = clock_timestamp()", () => {
    const flatText = flat(text);
    expect(flatText).toContain(
      "insert into public.generation_jobs ( user_id, document_id, detail_level, output_language, planned_steps, edit_baseline_at ) values ( v_uid, v_document_id, p_detail_level, p_output_language, case when p_kind is null then array['summaries', 'key_concepts', 'flashcards', 'quiz', 'grounding'] else array[p_kind, 'grounding'] end, clock_timestamp() )",
    );
    expect(flatText).not.toMatch(/now\(\)/);
  });

  it("one kind keeps the Document's stored language (AD-6, 22023)", () => {
    expect(flat(text)).toContain(
      "if v_document_language is null or v_document_language <> p_output_language then raise exception 'start_generation_job: output language locked' using errcode = '22023';",
    );
  });
});

describe("replace_material: the AS104 guard before each delete", () => {
  const text = definition("replace_material");
  const flatText = flat(text);

  it("stays security invoker (service_role only)", () => {
    expect(flatText).toContain("security invoker set search_path = ''");
    expect(FLAT).not.toMatch(/grant [^;]* on function public\.replace_material[^;]* to authenticated/);
  });

  it.each(KINDS)("%s: for update lock, then edited_at > edit_baseline_at raises AS104, then the delete", (kind) => {
    const { table, alias } = TABLES[kind];
    const lock = flatText.indexOf(
      `perform 1 from public.${table} ${alias} where ${alias}.document_id = v_job.document_id for update;`,
    );
    const guard = flatText.indexOf(
      `if exists ( select 1 from public.${table} ${alias} where ${alias}.document_id = v_job.document_id and ${alias}.edited_at > v_job.edit_baseline_at ) then raise exception 'replace_material: edited after the job was created' using errcode = 'AS104';`,
    );
    const del = flatText.indexOf(
      `delete from public.${table} ${alias} where ${alias}.document_id = v_job.document_id;`,
    );
    expect(lock, `${kind} lock`).toBeGreaterThan(-1);
    expect(guard, `${kind} guard`).toBeGreaterThan(lock);
    expect(del, `${kind} delete`).toBeGreaterThan(guard);
  });

  it("every delete has its guard right before it (4 guards, 4 deletes)", () => {
    expect(flatText.match(/errcode = 'AS104'/g)).toHaveLength(4);
    const deletes = [...flatText.matchAll(/delete from public\.(\w+)/g)];
    expect(deletes).toHaveLength(4);
    for (const match of deletes) {
      const before = flatText.slice(0, match.index);
      const lastGuard = before.lastIndexOf("errcode = 'AS104'");
      const lastDelete = before.lastIndexOf("delete from public.");
      expect(lastGuard, match[1]).toBeGreaterThan(lastDelete);
    }
  });
});

describe("retry_generation_job(p_job_id, p_confirm)", () => {
  const text = definition("retry_generation_job");
  const flatText = flat(text);

  it("replaces the old signature (drop, then create)", () => {
    expect(FLAT).toContain("drop function public.retry_generation_job(uuid);");
    expect(flatText).toContain(
      "create function public.retry_generation_job(p_job_id uuid, p_confirm boolean default false)",
    );
    expect(flatText).toContain("security definer set search_path = ''");
    expect(flatText).toContain("where j.id = p_job_id and j.user_id = (select auth.uid()) for update;");
  });

  it("AS105 for an edit-conflict job without confirmation, before anything changes", () => {
    const conflict = flatText.indexOf(
      "v_edit_conflict := v_job.status = 'failed' and v_job.failure_code is not distinct from 'edit_conflict';",
    );
    const as105 = flatText.indexOf(
      "if v_edit_conflict and not coalesce(p_confirm, false) then raise exception 'retry_generation_job: confirmation required' using errcode = 'AS105';",
    );
    const update = flatText.indexOf("update public.generation_jobs j");
    expect(conflict).toBeGreaterThan(-1);
    expect(as105).toBeGreaterThan(conflict);
    expect(update).toBeGreaterThan(as105);
  });

  it("an edit conflict is exempt from the 3-retry limit like a time-budget stop, and does not count", () => {
    expect(flatText).toContain(
      "if not (v_time_budget_stop or v_edit_conflict) and v_job.retry_count >= 3 then raise exception 'retry_generation_job: retry limit reached' using errcode = 'AS103';",
    );
    expect(flatText).toContain(
      "retry_count = case when v_time_budget_stop or v_edit_conflict then j.retry_count else j.retry_count + 1 end",
    );
  });

  it("H1: AS106 at 5 confirmed conflict retries, only for an edit_conflict job, before AS105 and before anything changes", () => {
    const conflict = flatText.indexOf("v_edit_conflict := v_job.status = 'failed'");
    const as106 = flatText.indexOf(
      "if v_edit_conflict and v_job.conflict_retry_count >= 5 then raise exception 'retry_generation_job: edit conflict retry limit reached' using errcode = 'AS106';",
    );
    const as105 = flatText.indexOf("using errcode = 'AS105'");
    expect(as106).toBeGreaterThan(conflict);
    expect(as105).toBeGreaterThan(as106);
    expect(flatText.indexOf("update public.generation_jobs j")).toBeGreaterThan(as105);
    expect(flatText.match(/AS106/g)).toHaveLength(1);
  });

  it("H1: conflict_retry_count is incremented only for an edit_conflict retry; retry_count never for one", () => {
    expect(flatText).toContain(
      "conflict_retry_count = case when v_edit_conflict then j.conflict_retry_count + 1 else j.conflict_retry_count end",
    );
    expect(flatText.match(/conflict_retry_count =/g)).toHaveLength(1);
  });

  it("a confirmed edit-conflict retry locks the remaining kinds (for share) and sets a new baseline with clock_timestamp()", () => {
    expect(flatText.match(/for share/g)).toHaveLength(4);
    const lastShare = flatText.lastIndexOf("for share");
    const baseline = flatText.indexOf(
      "edit_baseline_at = case when v_edit_conflict then clock_timestamp() else j.edit_baseline_at end",
    );
    expect(baseline).toBeGreaterThan(lastShare);
  });
});

describe("clock_timestamp(), not now(), for edited_at and edit_baseline_at", () => {
  it("the four edit RPCs set edited_at = clock_timestamp() together with edited_by_user", () => {
    for (const name of ["edit_summary_point", "edit_key_concept", "edit_flashcard", "edit_question"]) {
      const text = flat(definition(name));
      expect(text, name).toContain("edited_by_user = true, edited_at = clock_timestamp()");
    }
    // edit_question has two update branches.
    expect(flat(definition("edit_question")).match(/edited_at = clock_timestamp\(\)/g)).toHaveLength(2);
    // 5 in the edit RPCs, 4 in the one-time transition (H3), none elsewhere.
    const inFunctions = EDIT_RPCS.map((name) => flat(definition(name)))
      .join(" ")
      .match(/edited_at = clock_timestamp\(\)/g);
    expect(inFunctions).toHaveLength(5);
    expect(FLAT.match(/edited_at = clock_timestamp\(\)/g)).toHaveLength(9);
  });

  it("neither column is ever set from now()", () => {
    expect(FLAT).not.toMatch(/edited_at\s*=\s*now\(\)/);
    expect(FLAT).not.toMatch(/edit_baseline_at\s*=\s*now\(\)/);
    expect(FLAT).not.toMatch(/edit_baseline_at[^;]*default now\(\)/);
  });

  it("replace_material never writes edited_at", () => {
    expect(flat(definition("replace_material"))).not.toMatch(/edited_at\s*=/);
  });
});

describe("V2: the redefined bodies equal the previous ones, apart from Story 5.1's additions", () => {
  const OLD_EDIT = migration("20261125115808_material_edit.sql");
  const OLD_QUIZ = migration("20261115133737_quiz.sql");
  /** Whitespace collapsed; "create or replace" and "create" compare equal. */
  const normalise = (text: string) =>
    flat(text).replace(/^create (or replace )?function/, "create function");
  const EDITED_AT = ", edited_at = clock_timestamp()";

  it.each(EDIT_RPCS)("%s: only `, edited_at = clock_timestamp()` was added", (name) => {
    const now = definition(name);
    const additions = now.split(EDITED_AT).length - 1;
    expect(additions).toBe(name === "edit_question" ? 2 : 1);
    expect(normalise(now.split(EDITED_AT).join(""))).toBe(normalise(definition(name, OLD_EDIT)));
  });

  it.each(EDIT_RPCS)("%s: the row is locked (for update) before the update", (name) => {
    const { table, alias } = Object.values(TABLES).find((t) => t.table === EDIT_TABLE[name])!;
    const text = flat(definition(name));
    const lock = text.indexOf(`where ${alias}.id = p_id and ${alias}.user_id = v_uid for update;`);
    const update = text.search(new RegExp(`update public\\.${table} ${alias} set `));
    expect(lock, name).toBeGreaterThan(-1);
    expect(update, name).toBeGreaterThan(lock);
  });

  it("replace_material: only the four AS104 guards were added", () => {
    const guard =
      /perform 1 from public\.(\w+) (\w+) where \2\.document_id = v_job\.document_id for update; if exists \( select 1 from public\.\1 \2 where \2\.document_id = v_job\.document_id and \2\.edited_at > v_job\.edit_baseline_at \) then raise exception 'replace_material: edited after the job was created' using errcode = 'AS104'; end if; /g;
    const now = normalise(definition("replace_material"));
    expect(now.match(guard)?.length).toBe(4);
    expect(now.replace(guard, "")).toBe(normalise(definition("replace_material", OLD_QUIZ)));
  });
});

describe("function rights", () => {
  it("the two job RPCs are revoked from public, anon and authenticated, then granted to authenticated only", () => {
    for (const fn of [
      "start_generation_job(uuid, text, text, text, boolean)",
      "retry_generation_job(uuid, boolean)",
    ]) {
      const revoke = FLAT.indexOf(`revoke all on function public.${fn} from public, anon, authenticated;`);
      const grant = FLAT.indexOf(`grant execute on function public.${fn} to authenticated;`);
      expect(revoke, fn).toBeGreaterThan(-1);
      expect(grant, fn).toBeGreaterThan(revoke);
    }
    expect(FLAT).not.toMatch(/grant [^;]* to (anon|public)\b/);
  });
});
