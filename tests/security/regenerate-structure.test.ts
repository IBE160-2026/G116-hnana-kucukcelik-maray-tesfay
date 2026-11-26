import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// Structural guards for Story 5.1 (spec-5-1 sections 0–3), by scanning the
// app's source (tests excluded):
// - Jobs are created only through start_generation_job (decision 5): no app
//   code inserts or upserts into generation_jobs, and the RPC is called only
//   in features/generation/start.ts.
// - retry_generation_job is called with the new signature (p_job_id,
//   p_confirm), only in features/generation/retry.ts.
// - The runner reads edit_baseline_at and maps AS104 to edit_conflict.
// - The Server Actions stay a "use server" module with the user-session
//   client only (AD-3), and regenerateMaterial is public.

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

const FILES = sourceFiles();

/** Every `.from("generation_jobs")` chain, up to the end of its statement. */
function jobChains(text: string): string[] {
  const chains: string[] = [];
  const pattern = /\.from\(\s*["'`]generation_jobs["'`]\s*\)/g;
  for (const match of text.matchAll(pattern)) {
    const rest = text.slice(match.index);
    const end = rest.indexOf(";");
    chains.push(end === -1 ? rest : rest.slice(0, end));
  }
  return chains;
}

describe("job creation only through start_generation_job", () => {
  it("the scan finds the app's generation code", () => {
    expect(FILES).toContain("features/generation/start.ts");
    expect(FILES).toContain("features/generation/runner.ts");
  });

  it("no app code inserts or upserts into generation_jobs", () => {
    const offenders: string[] = [];
    for (const file of FILES) {
      for (const chain of jobChains(code(file))) {
        if (/\.(insert|upsert)\(/.test(chain)) offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("start_generation_job is called only in features/generation/start.ts, with every argument", () => {
    const callers = FILES.filter((file) => code(file).includes('"start_generation_job"'));
    expect(callers).toEqual(["features/generation/start.ts"]);
    const start = code("features/generation/start.ts");
    const call = start.slice(start.indexOf('rpc("start_generation_job"'));
    const args = call.slice(0, call.indexOf("});"));
    for (const name of ["p_document_id", "p_kind", "p_detail_level", "p_output_language", "p_confirm"]) {
      expect(args).toContain(`${name}:`);
    }
  });

  it("start.ts no longer writes the Document's settings itself (decision 14: the RPC does)", () => {
    const start = code("features/generation/start.ts");
    expect(start).not.toMatch(/\.from\(\s*"documents"\s*\)\s*\.update\(/);
    expect(start).not.toMatch(/\.from\(\s*"documents"\s*\)[^;]*\.update\(/);
  });
});

describe("retry_generation_job's new signature", () => {
  it("is called only in features/generation/retry.ts, always with p_job_id and p_confirm", () => {
    const callers = FILES.filter((file) => code(file).includes('"retry_generation_job"'));
    expect(callers).toEqual(["features/generation/retry.ts"]);
    const retry = code("features/generation/retry.ts");
    const calls = [...retry.matchAll(/rpc\("retry_generation_job",\s*\{([^}]*)\}/g)].map((m) => m[1]);
    expect(calls.length).toBeGreaterThan(0);
    for (const args of calls) {
      expect(args).toMatch(/\bp_job_id:/);
      expect(args).toMatch(/\bp_confirm:/);
      expect(args).not.toMatch(/(^|[\s,{])job_id:/);
    }
    // AS105 leads to the confirmation answer, not an error text.
    expect(retry).toContain('"AS105"');
    expect(retry).toContain("needsConfirmation: true");
  });
});

describe("the runner (Story 5.1 decision 6)", () => {
  const runner = code("features/generation/runner.ts");

  it("reads edit_baseline_at with the job and pre-checks edited_at > baseline before the Claude call", () => {
    expect(runner).toMatch(/"id, user_id, document_id, status, detail_level, output_language, planned_steps, edit_baseline_at"/);
    expect(runner).toMatch(/\.gt\("edited_at", ctx\.editBaselineAt\)/);
    const runStep = runner.slice(runner.indexOf("async function runStep("));
    expect(runStep.indexOf("editedSinceBaseline(ctx, step)")).toBeGreaterThan(-1);
    expect(runStep.indexOf("editedSinceBaseline(ctx, step)")).toBeLessThan(
      runStep.indexOf("await call(ctx, document"),
    );
  });

  it("maps AS104 from replace_material to edit_conflict", () => {
    expect(runner).toContain('saved.error.code === "AS104"');
    expect(runner).toMatch(/reason: REASON_EDIT_CONFLICT,\s*code: "edit_conflict"/);
  });
});

describe("the Server Actions", () => {
  const actions = read("features/generation/actions.ts");

  it("are a use server module with the user-session client only, exporting regenerateMaterial", () => {
    expect(actions.trimStart().startsWith('"use server";')).toBe(true);
    expect(actions).toContain('from "@/lib/supabase/server"');
    expect(actions).not.toMatch(/supabase\/admin|SUPABASE_SECRET_KEY|createAdminClient/);
    expect(actions).toMatch(/export async function regenerateMaterial\(/);
    expect(read("features/generation/index.ts")).toMatch(/regenerateMaterial/);
  });
});
