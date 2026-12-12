import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { DAILY_QA_CAP } from "@/features/qa/cap";

// Structural guards for Document Q&A (Story 6.1 + 6.2, spec 6), by scanning
// the source (tests excluded):
// - Decision 3: features/qa never imports the admin client and never writes
//   ai_calls itself (only through rpc("reserve_qa_call"/"finish_qa_call"));
// - Decision 13: no Q&A content in any log call of features/qa or
//   lib/ai/qa.ts (no question, history, Answer text or draft; counts,
//   ids, reasons and verdicts only);
// - Decision 9: the cap in features/qa/cap.ts is the number the migration
//   enforces; the migration's two functions are security definer, bound to
//   auth.uid() (no p_user_id), executable by authenticated only, with the
//   per-user advisory lock; ai_calls table grants are not widened.

const ROOT = process.cwd();
const MIGRATION = "supabase/migrations/20261201170000_qa_calls.sql";

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

function qaFiles(): string[] {
  return [...listFiles(join(ROOT, "features", "qa")), join(ROOT, "lib", "ai", "qa.ts")]
    .filter((file) => /\.(ts|tsx)$/.test(file))
    .map((file) => relative(ROOT, file).split(sep).join("/"));
}

function read(file: string): string {
  return readFileSync(join(ROOT, file), "utf8").replace(/\r\n/g, "\n");
}

/** The source without comments. */
function code(file: string): string {
  return read(file)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

describe("features/qa structure", () => {
  it("finds the Q&A files", () => {
    expect(qaFiles()).toEqual(
      expect.arrayContaining([
        "features/qa/ask-action.ts",
        "features/qa/call-log.ts",
        "features/qa/session-store.ts",
        "features/qa/components/qa-session.tsx",
        "lib/ai/qa.ts",
      ]),
    );
  });

  it("never imports the admin client (Decision 3)", () => {
    const offenders = qaFiles().filter((file) => /supabase\/admin/.test(read(file)));
    expect(offenders).toEqual([]);
  });

  it("writes ai_calls only through the two RPCs (Decision 3)", () => {
    for (const file of qaFiles()) {
      expect(code(file), file).not.toMatch(/from\(\s*["']ai_calls["']\s*\)/);
    }
    const rpcs = [...code("features/qa/call-log.ts").matchAll(/\.rpc\(\s*["'](\w+)["']/g)].map((m) => m[1]);
    expect(rpcs.sort()).toEqual(["finish_qa_call", "reserve_qa_call"]);
  });

  it("logs no Q&A content (Decision 13)", () => {
    // Review V5: also a bare `history`, `answer`, `rows` or `pages`, any
    // `input.data` (spread or field) and an error's `.message`.
    const content =
      /\b(question|questions|draft|turns|prompt|history|answer|rows|pages|announcement)\b|\.text\b|input\.data\b|\.message\b/;
    const calls: string[] = [];
    for (const file of qaFiles()) {
      for (const match of code(file).matchAll(/\b(console\.\w+|logQa|logCallLog|logAi|logEvent)\(([\s\S]*?)\);/g)) {
        calls.push(`${file}: ${match[0]}`);
        expect(match[2], `${file}: ${match[0]}`).not.toMatch(content);
      }
    }
    expect(calls.length).toBeGreaterThan(3);
  });
});

describe("the qa_calls migration (Decisions 3 and 9)", () => {
  const sql = read(MIGRATION).replace(/--.*$/gm, "");

  it("enforces the same cap as DAILY_QA_CAP", () => {
    const enforced = /v_used\s*>=\s*(\d+)/.exec(sql);
    expect(enforced).not.toBeNull();
    expect(Number(enforced![1])).toBe(DAILY_QA_CAP);
  });

  it.each(["reserve_qa_call", "finish_qa_call"])("%s: security definer, empty search_path, auth.uid(), no p_user_id", (name) => {
    const start = sql.indexOf(`create function public.${name}(`);
    expect(start).toBeGreaterThan(-1);
    const body = sql.slice(start, sql.indexOf("$$;", start));
    expect(body).toMatch(/security definer/);
    expect(body).toMatch(/set search_path = ''/);
    expect(body).toMatch(/v_uid uuid := auth\.uid\(\)/);
    expect(body).toMatch(/errcode = '28000'/);
    expect(body).not.toMatch(/p_user_id/);
    expect(sql).toMatch(new RegExp(`revoke all on function public\\.${name}\\([^)]*\\)\\s+from public, anon, authenticated;`));
    expect(sql).toMatch(new RegExp(`grant execute on function public\\.${name}\\([^)]*\\)\\s+to authenticated;`));
  });

  it("reserve_qa_call takes the per-user lock before counting", () => {
    const lock = sql.indexOf("pg_advisory_xact_lock");
    const count = sql.indexOf("select count(*) into v_used");
    expect(lock).toBeGreaterThan(-1);
    expect(count).toBeGreaterThan(lock);
  });

  it("does not widen ai_calls table grants or policies, nor its outcome check", () => {
    expect(sql).not.toMatch(/grant\s+(insert|update|delete|all)[^;]*on\s+(table\s+)?public\.ai_calls/i);
    expect(sql).not.toMatch(/create\s+policy[^;]*ai_calls/i);
    expect(sql).not.toMatch(/outcome\s+in\s*\(/i);
  });
});
