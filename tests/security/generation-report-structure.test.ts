import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Story 7.3 (spec 7.3, Decisions 4 and 5, §5.4): the shape of the report
// script and the migration, read from the source. The view's privileges are
// tested against dev in tests/isolation/generation-report.test.ts.

const ROOT = process.cwd();
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
const SCRIPT = "scripts/generation-job-report.mjs";
const MIGRATION = "supabase/migrations/20261203120000_generation_job_quality.sql";

describe("Story 7.3: scripts/generation-job-report.mjs", () => {
  const script = read(SCRIPT);

  it("sends read_only: true in the fetch body, to the Management API query endpoint", () => {
    expect(script).toMatch(/body: JSON\.stringify\(\{ query: REPORT_QUERY, read_only: true \}\)/);
    expect(script).toContain("https://api.supabase.com/v1/projects/${ref}/database/query");
    expect(script).not.toMatch(/read_only:\s*false/);
  });

  it("reads the token and the dev ref from the environment, never a literal", () => {
    expect(script).toMatch(/env\.SUPABASE_ACCESS_TOKEN/);
    expect(script).toMatch(/env\.SUPABASE_DEV_PROJECT_REF/);
    expect(script).toMatch(/env\.SUPABASE_PROD_PROJECT_REF/);
    // No project ref (20 lowercase letters in quotes or in a supabase host), JWT or key-like literal.
    expect(script).not.toMatch(/["'`][a-z]{20}["'`]/);
    expect(script).not.toMatch(/\b[a-z]{20}\.supabase/);
    expect(script).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}|sbp_[A-Za-z0-9]{10,}|sb_secret_|sk-ant-/);
  });

  it("warns when the target is not dev", () => {
    expect(script).toContain('if (!isDev) log("Spør PROD — read-only");');
    // The documented prod command uses the literal `prod`, not a shell variable (E1).
    expect(script).toContain("scripts/generation-job-report.mjs prod");
    expect(script).not.toContain('"$SUPABASE_PROD_PROJECT_REF"');
  });

  it("does not use the app's privileged client or the secret key", () => {
    expect(script).not.toMatch(/lib\/supabase\/admin|SUPABASE_SECRET_KEY|service_role/);
  });

  it("selects only from the report view, never writes", () => {
    expect(script).not.toMatch(/\b(insert|update|delete|alter|drop|truncate|grant)\b/i);
  });
});

describe("Story 7.3: the migration", () => {
  const sql = read(MIGRATION);

  it("the view is security_invoker, closed to anon and authenticated, open to service_role only", () => {
    expect(sql).toMatch(/create view public\.generation_job_report\s+with \(security_invoker = true\)/);
    expect(sql).toMatch(/revoke all on table public\.generation_job_report from public, anon, authenticated;/);
    expect(sql).toMatch(/grant select on table public\.generation_job_report to service_role;/);
    // The revoke comes after the view is created.
    const lower = sql.toLowerCase();
    expect(lower.indexOf("revoke all on table public.generation_job_report")).toBeGreaterThan(
      lower.indexOf("create view public.generation_job_report"),
    );
  });

  it("no migration grants the view to anon, authenticated or public, by name or via all tables", () => {
    const dir = join(ROOT, "supabase/migrations");
    const own = MIGRATION.split("/").at(-1)!;
    const files = readdirSync(dir).filter((name) => name.endsWith(".sql"));
    expect(files).toContain(own);
    const offending: string[] = [];
    let viewGrants = 0;
    for (const name of files) {
      const statements = readFileSync(join(dir, name), "utf8")
        .replace(/--.*$/gm, "")
        .split(";")
        .map((statement) => statement.replace(/\s+/g, " ").trim().toLowerCase());
      for (const statement of statements) {
        if (!statement.startsWith("grant ")) continue;
        const grantees = statement.split(" to ").slice(1).join(" to ");
        const opensUp = /\b(anon|authenticated|public)\b/.test(grantees);
        // "on all tables in schema public" only reaches the view in a migration that runs after it exists.
        const coversView =
          statement.includes("generation_job_report") || (name >= own && / on all tables in schema public\b/.test(statement));
        if (statement.includes("generation_job_report")) viewGrants += 1;
        if (coversView && opensUp) offending.push(`${name}: ${statement}`);
      }
    }
    expect(offending).toEqual([]);
    // The parser did see grants: at least this migration's grant to service_role.
    expect(viewGrants).toBeGreaterThanOrEqual(1);
  });

  it("states the rollout order: the migration runs in prod before the code is deployed", () => {
    expect(sql).toMatch(/ROLLOUT/);
    expect(sql.replace(/\s*--\s*/g, " ")).toMatch(/in prod before the code is deployed/i);
  });

  it("sums only 'generation' calls and keeps the duration a bigint", () => {
    expect(sql).toMatch(/from public\.ai_calls\s+where kind = 'generation'\s+group by job_id/);
    expect(sql).toMatch(/\* 1000\)::bigint\s+as wall_duration_ms/);
  });

  it("the two counts are paired, non-negative and flagged <= checked", () => {
    expect(sql).toMatch(/check \(\(grounded_checked_count is null\) = \(grounded_flagged_count is null\)\)/);
    expect(sql).toMatch(/check \(grounded_flagged_count is null or grounded_flagged_count <= grounded_checked_count\)/);
  });
});
