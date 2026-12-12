// Story 7.3 (spec 7.3, Decisions 2 and 4): the cost and quality overview per
// Generation Job, for the PD-2 / PD-3 material and the model choice.
//
// A developer tool, not part of the app. It reads public.generation_job_report
// through the Supabase Management API with read_only: true (it runs as
// supabase_read_only_user and can change nothing) and prints a plain table.
// No Document content: the view holds ids, numbers, status and the fixed
// failure texts only.
//
// Usage (dev is the default; prod needs the literal argument `prod`):
//   node --env-file=.env.local scripts/generation-job-report.mjs
//   node --env-file=.env.local --env-file=.env.prod.local scripts/generation-job-report.mjs prod
// `prod` is looked up as SUPABASE_PROD_PROJECT_REF inside node, so it needs
// .env.prod.local. A bare 20-letter project ref also works. An argument that is
// given but empty stops the script instead of falling back to dev.
// Needs SUPABASE_ACCESS_TOKEN (account level, in .env.local) and, without an
// argument, SUPABASE_DEV_PROJECT_REF.

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const REPORT_QUERY = `select
  job_id, status, created_at, wall_duration_ms, failure_code, failure_reason,
  retry_count, conflict_retry_count, call_count, input_tokens, output_tokens,
  cache_creation_input_tokens, cache_read_input_tokens, cost_estimate_usd,
  sum_call_duration_ms, grounded_checked_count, grounded_flagged_count, flagged_share
from public.generation_job_report
order by created_at`;

/** A project ref is 20 lowercase letters (Supabase). */
const REF_PATTERN = /^[a-z]{20}$/;

/**
 * Which project to read:
 * - no argument: SUPABASE_DEV_PROJECT_REF;
 * - `prod`: SUPABASE_PROD_PROJECT_REF from the environment;
 * - anything else: a project ref.
 * An argument that is given but empty, a second argument, a missing variable or
 * a malformed ref all throw; nothing falls back to dev in silence.
 */
export function resolveTarget(args, env) {
  const devRef = env.SUPABASE_DEV_PROJECT_REF || null;
  if (args.length > 1) throw new Error("For mange argumenter: gi ingen, `prod` eller én prosjekt-ref.");
  let ref;
  if (args.length === 0) {
    ref = devRef;
    if (!ref) {
      throw new Error(
        "Ingen prosjekt-ref: sett SUPABASE_DEV_PROJECT_REF (for eksempel med --env-file=.env.local), eller gi `prod` eller en ref som argument.",
      );
    }
  } else if (args[0] === "prod") {
    ref = env.SUPABASE_PROD_PROJECT_REF || null;
    if (!ref) throw new Error("SUPABASE_PROD_PROJECT_REF mangler (for eksempel --env-file=.env.prod.local).");
    if (ref === devRef) throw new Error("SUPABASE_PROD_PROJECT_REF er lik SUPABASE_DEV_PROJECT_REF: sjekk miljøfilene.");
  } else {
    ref = args[0];
    if (!ref) throw new Error("Tomt argument: gi `prod` eller en prosjekt-ref, eller ingen argumenter for dev.");
  }
  if (!REF_PATTERN.test(ref)) throw new Error("Ugyldig prosjekt-ref (forventet 20 små bokstaver).");
  return { ref, isDev: devRef !== null && ref === devRef };
}

const num = (value) => (value === null || value === undefined ? null : Number(value));

const seconds = (ms) => (ms === null ? "–" : (ms / 1000).toFixed(1));

const integer = (value) => (value === null ? "–" : String(value));

/**
 * Flagged / checked as a percentage with one decimal, computed here from the
 * two counts (not from the view's rounded share, so it is rounded once).
 * Not checked, or 0 of 0, is "–" (U1).
 */
const share = (checked, flagged) =>
  checked === null || flagged === null || checked === 0 ? "–" : `${((flagged / checked) * 100).toFixed(1)} %`;

const COLUMNS = [
  { title: "Opprettet (UTC)", value: (r) => String(r.created_at).slice(0, 16).replace("T", " ") },
  { title: "Jobb", value: (r) => String(r.job_id).slice(0, 8) },
  { title: "Status", value: (r) => r.status },
  { title: "Varighet s", value: (r) => seconds(num(r.wall_duration_ms)), right: true },
  { title: "Kall", value: (r) => integer(num(r.call_count)), right: true },
  { title: "Input", value: (r) => integer(num(r.input_tokens)), right: true },
  { title: "Output", value: (r) => integer(num(r.output_tokens)), right: true },
  {
    title: "Cache s/l",
    value: (r) => `${num(r.cache_creation_input_tokens) ?? 0}/${num(r.cache_read_input_tokens) ?? 0}`,
    right: true,
  },
  { title: "USD", value: (r) => (num(r.cost_estimate_usd) ?? 0).toFixed(6), right: true },
  { title: "KI-tid s", value: (r) => seconds(num(r.sum_call_duration_ms)), right: true },
  { title: "Sjekket", value: (r) => integer(num(r.grounded_checked_count)), right: true },
  { title: "Flagget", value: (r) => integer(num(r.grounded_flagged_count)), right: true },
  {
    title: "Andel uverifisert",
    value: (r) => share(num(r.grounded_checked_count), num(r.grounded_flagged_count)),
    right: true,
  },
  { title: "Forsøk", value: (r) => `${num(r.retry_count) ?? 0}/${num(r.conflict_retry_count) ?? 0}`, right: true },
  {
    title: "Feil",
    value: (r) => (r.failure_code || r.failure_reason ? `${r.failure_code ?? "–"}: ${r.failure_reason ?? ""}` : ""),
  },
];

/**
 * Rows from generation_job_report → a plain-text table with a totals line.
 * Pure: no network or environment, so it is unit tested on its own.
 */
export function formatReport(rows) {
  if (rows.length === 0) return "Ingen Generation Jobs.";
  const cells = rows.map((row) => COLUMNS.map((column) => String(column.value(row))));
  const widths = COLUMNS.map((column, i) => Math.max(column.title.length, ...cells.map((line) => line[i].length)));
  const render = (values) =>
    values
      .map((value, i) => (COLUMNS[i].right ? value.padStart(widths[i]) : value.padEnd(widths[i])))
      .join("  ")
      .trimEnd();
  const totalUsd = rows.reduce((sum, row) => sum + (num(row.cost_estimate_usd) ?? 0), 0);
  const totalIn = rows.reduce((sum, row) => sum + (num(row.input_tokens) ?? 0), 0);
  const totalOut = rows.reduce((sum, row) => sum + (num(row.output_tokens) ?? 0), 0);
  const checked = rows.filter((row) => num(row.grounded_checked_count) !== null).length;
  return [
    render(COLUMNS.map((column) => column.title)),
    render(widths.map((width) => "-".repeat(width))),
    ...cells.map(render),
    "",
    `${rows.length} jobber (${checked} med kvalitetssjekk lagret). Sum: ${totalIn} input-tokens, ${totalOut} output-tokens, ${totalUsd.toFixed(6)} USD.`,
    "Andel uverifisert = flagget / sjekket. «–» i Sjekket og Flagget betyr ikke sjekket (språk, ikke planlagt, ikke nådd, eller jobb fra før Story 7.3).",
    "«–» i Andel uverifisert betyr ikke sjekket, eller 0 av 0 sjekket.",
  ].join("\n");
}

/** The API's own error text (Postgres's message), short; never rows. */
async function apiMessage(response) {
  try {
    const body = await response.json();
    return body && typeof body.message === "string" ? ` ${body.message.slice(0, 300)}` : "";
  } catch {
    return "";
  }
}

/** Reads the view through the Management API, always read_only: true. */
export async function fetchReport(ref, token, fetchImpl = fetch) {
  const response = await fetchImpl(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: REPORT_QUERY, read_only: true }),
  });
  if (!response.ok) throw new Error(`Management API svarte HTTP ${response.status}.${await apiMessage(response)}`);
  let rows;
  try {
    rows = await response.json();
  } catch {
    throw new Error("Uventet svar fra Management API (ikke JSON).");
  }
  if (!Array.isArray(rows)) throw new Error("Uventet svar fra Management API (ikke en liste med rader).");
  return rows;
}

/** The whole run, with its inputs passed in so it can be unit tested. */
export async function main(argv, env, fetchImpl = fetch, log = console.log) {
  const { ref, isDev } = resolveTarget(argv, env);
  const token = env.SUPABASE_ACCESS_TOKEN;
  if (!token) throw new Error("SUPABASE_ACCESS_TOKEN mangler (for eksempel --env-file=.env.local).");
  log(`Prosjekt: ${ref}${isDev ? " (dev)" : ""}`);
  if (!isDev) log("Spør PROD — read-only");
  log("");
  log(formatReport(await fetchReport(ref, token, fetchImpl)));
}

/** True when this file is the one node was started with (also via a symlink, or another letter case on Windows). */
export function isEntryPoint(moduleUrl, argv1, platform = process.platform) {
  if (!argv1) return false;
  try {
    const real = (path) => realpathSync(path);
    const self = real(fileURLToPath(moduleUrl));
    const started = real(argv1);
    return platform === "win32" ? self.toLowerCase() === started.toLowerCase() : self === started;
  } catch {
    return false;
  }
}

if (isEntryPoint(import.meta.url, process.argv[1])) {
  main(process.argv.slice(2), process.env).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
