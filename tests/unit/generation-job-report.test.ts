import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  REPORT_QUERY,
  fetchReport,
  formatReport,
  isEntryPoint,
  main,
  resolveTarget,
} from "../../scripts/generation-job-report.mjs";

// Story 7.3 (spec 7.3 §5.3, §5.4): the report script's pure parts, with no
// network and no environment: the table, the target project and the fetch
// body (read_only: true).

const DEV = "abcdefghijabcdefghij";
const PROD = "zyxwvutsrqzyxwvutsrq";

// As the Management API returns them: numeric and bigint as strings or numbers.
const GROUNDED = {
  job_id: "ed8b3fb5-b835-4afd-878f-ebd2f4d2c8c1",
  status: "completed",
  created_at: "2026-12-03T16:07:12.345+00:00",
  wall_duration_ms: 28_300,
  failure_code: null,
  failure_reason: null,
  retry_count: 0,
  conflict_retry_count: 0,
  call_count: 4,
  input_tokens: 8036,
  output_tokens: 5392,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
  cost_estimate_usd: "0.003500",
  sum_call_duration_ms: 24_500,
  grounded_checked_count: 38,
  grounded_flagged_count: 1,
  flagged_share: "0.0263",
};
const GATED = {
  ...GROUNDED,
  job_id: "41bd622e-d519-4924-8471-901dc87638d3",
  status: "failed",
  wall_duration_ms: "4500",
  failure_code: "error",
  failure_reason: "Vi fikk et ugyldig svar fra KI-tjenesten. Prøv igjen.",
  retry_count: 1,
  call_count: 1,
  input_tokens: 1992,
  output_tokens: 830,
  cost_estimate_usd: "0.000614",
  grounded_checked_count: null,
  grounded_flagged_count: null,
  flagged_share: null,
};

describe("formatReport", () => {
  it("prints one aligned line per job with duration, tokens, cost, share and failure", () => {
    const lines = formatReport([GROUNDED, GATED]).split("\n");
    expect(lines[0]).toMatch(/^Opprettet \(UTC\)\s+Jobb\s+Status\s+Varighet s\s+Kall\s+Input\s+Output/);
    expect(lines[0]).toMatch(/USD\s+KI-tid s\s+Sjekket\s+Flagget\s+Andel uverifisert\s+Forsøk\s+Feil$/);
    expect(lines[1]).toMatch(/^-+( {2}-+)+$/);
    const grounded = lines[2].split(/\s{2,}/);
    expect(grounded).toEqual([
      "2026-12-03 16:07",
      "ed8b3fb5",
      "completed",
      "28.3",
      "4",
      "8036",
      "5392",
      "0/0",
      "0.003500",
      "24.5",
      "38",
      "1",
      "2.6 %",
      "0/0",
    ]);
    const gated = lines[3].split(/\s{2,}/);
    expect(gated.slice(1, 4)).toEqual(["41bd622e", "failed", "4.5"]);
    expect(gated.slice(10, 13)).toEqual(["–", "–", "–"]);
    expect(gated.at(-1)).toBe("error: Vi fikk et ugyldig svar fra KI-tjenesten. Prøv igjen.");
    // Columns line up: every line has "USD" values ending at the same place.
    expect(lines[2].indexOf("0.003500") + 8).toBe(lines[3].indexOf("0.000614") + 8);
  });

  it("ends with totals and the meaning of «–»; a 0-of-0 share is «–», not 0 %", () => {
    const out = formatReport([GROUNDED, GATED, { ...GROUNDED, grounded_checked_count: 0, grounded_flagged_count: 0, flagged_share: null }]);
    expect(out).toContain("3 jobber (2 med kvalitetssjekk lagret). Sum: 18064 input-tokens, 11614 output-tokens, 0.007614 USD.");
    expect(out).toContain("«–» i Sjekket og Flagget betyr ikke sjekket");
    expect(out).toContain("«–» i Andel uverifisert betyr ikke sjekket, eller 0 av 0 sjekket.");
    expect(out).not.toContain("0.0 %");
  });

  it("computes the share from the two counts, rounded once (not from the view's rounded share)", () => {
    // 1 of 2222 is 0.045 %: the view's 4-decimal 0.0005 would print 0.1 %.
    const row = { ...GROUNDED, grounded_checked_count: 2222, grounded_flagged_count: 1, flagged_share: "0.0005" };
    const cells = formatReport([row]).split("\n")[2].split(/\s{2,}/);
    expect(cells[12]).toBe("0.0 %");
  });

  it("no rows: a plain message", () => {
    expect(formatReport([])).toBe("Ingen Generation Jobs.");
  });

  it("never prints more of an id than its first 8 characters", () => {
    expect(formatReport([GROUNDED])).not.toContain(GROUNDED.job_id);
  });
});

describe("resolveTarget", () => {
  it("defaults to SUPABASE_DEV_PROJECT_REF (dev)", () => {
    expect(resolveTarget([], { SUPABASE_DEV_PROJECT_REF: DEV })).toEqual({ ref: DEV, isDev: true });
  });

  it("an explicit ref wins; another project is not dev (the script warns PROD)", () => {
    expect(resolveTarget([PROD], { SUPABASE_DEV_PROJECT_REF: DEV })).toEqual({ ref: PROD, isDev: false });
    expect(resolveTarget([DEV], { SUPABASE_DEV_PROJECT_REF: DEV })).toEqual({ ref: DEV, isDev: true });
    // Without the dev ref in the environment nothing counts as dev.
    expect(resolveTarget([DEV], {})).toEqual({ ref: DEV, isDev: false });
  });

  it("stops without any ref, and on a malformed one", () => {
    expect(() => resolveTarget([], {})).toThrow(/Ingen prosjekt-ref/);
    expect(() => resolveTarget(["https://x.supabase.co"], {})).toThrow(/Ugyldig prosjekt-ref/);
    expect(() => resolveTarget([DEV.toUpperCase()], {})).toThrow(/Ugyldig prosjekt-ref/);
  });

  it("`prod` is looked up in the environment, and is never dev", () => {
    const env = { SUPABASE_DEV_PROJECT_REF: DEV, SUPABASE_PROD_PROJECT_REF: PROD };
    expect(resolveTarget(["prod"], env)).toEqual({ ref: PROD, isDev: false });
    expect(() => resolveTarget(["prod"], { SUPABASE_DEV_PROJECT_REF: DEV })).toThrow(/SUPABASE_PROD_PROJECT_REF mangler/);
    // A misconfigured prod ref equal to dev is refused, not shown as dev without the PROD warning.
    expect(() => resolveTarget(["prod"], { SUPABASE_DEV_PROJECT_REF: DEV, SUPABASE_PROD_PROJECT_REF: DEV })).toThrow(
      /er lik SUPABASE_DEV_PROJECT_REF/,
    );
  });

  it("an argument that is given but empty stops; it never falls back to dev (E1)", () => {
    // What an unexported "$SUPABASE_PROD_PROJECT_REF" becomes in the shell.
    expect(() => resolveTarget([""], { SUPABASE_DEV_PROJECT_REF: DEV })).toThrow(/Tomt argument/);
    expect(() => resolveTarget([PROD, DEV], { SUPABASE_DEV_PROJECT_REF: DEV })).toThrow(/For mange argumenter/);
  });
});

describe("fetchReport", () => {
  it("posts the report query to the project's query endpoint with read_only: true", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify([GROUNDED]), { status: 200 }));
    expect(await fetchReport(PROD, "token-value", fetchImpl)).toEqual([GROUNDED]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.supabase.com/v1/projects/${PROD}/database/query`);
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ Authorization: "Bearer token-value" });
    expect(JSON.parse(String(init.body))).toEqual({ query: REPORT_QUERY, read_only: true });
    expect(REPORT_QUERY).toMatch(/from public\.generation_job_report/);
  });

  it("an HTTP error stops with the status, plus the API's own message when there is one", async () => {
    const plain = vi.fn(async () => new Response("details", { status: 401 }));
    await expect(fetchReport(DEV, "t", plain)).rejects.toThrow(/^Management API svarte HTTP 401\.$/);
    const missingView = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: 'relation "public.generation_job_report" does not exist' }), {
          status: 400,
        }),
    );
    await expect(fetchReport(DEV, "t", missingView)).rejects.toThrow(
      'Management API svarte HTTP 400. relation "public.generation_job_report" does not exist',
    );
  });

  it("the API message is cut to 300 characters", async () => {
    const long = vi.fn(async () => new Response(JSON.stringify({ message: "x".repeat(1000) }), { status: 400 }));
    await expect(fetchReport(DEV, "t", long)).rejects.toThrow(/^Management API svarte HTTP 400\. x{300}$/);
  });

  it("a 2xx answer that is not JSON, or not a list of rows, stops with a clear message", async () => {
    const notJson = vi.fn(async () => new Response("<html>", { status: 200 }));
    await expect(fetchReport(DEV, "t", notJson)).rejects.toThrow("Uventet svar fra Management API (ikke JSON).");
    const notList = vi.fn(async () => new Response(JSON.stringify({ message: "x" }), { status: 200 }));
    await expect(fetchReport(DEV, "t", notList)).rejects.toThrow(
      "Uventet svar fra Management API (ikke en liste med rader).",
    );
  });
});

describe("main", () => {
  const okFetch = () => vi.fn(async () => new Response(JSON.stringify([GROUNDED]), { status: 200 }));

  it("prod: warns PROD before it fetches, then prints the table; never prints the token", async () => {
    const order: string[] = [];
    const log = vi.fn((line: string) => order.push(`log:${line}`));
    const fetchImpl = vi.fn(async () => {
      order.push("fetch");
      return new Response(JSON.stringify([GROUNDED]), { status: 200 });
    });
    const env = { SUPABASE_DEV_PROJECT_REF: DEV, SUPABASE_PROD_PROJECT_REF: PROD, SUPABASE_ACCESS_TOKEN: "secret-token" };
    await main(["prod"], env, fetchImpl, log);
    expect(order.slice(0, 4)).toEqual([`log:Prosjekt: ${PROD}`, "log:Spør PROD — read-only", "log:", "fetch"]);
    expect(order.at(-1)).toMatch(/^log:Opprettet \(UTC\)/);
    expect(order.join("\n")).not.toContain("secret-token");
  });

  it("dev: no PROD warning", async () => {
    const log = vi.fn();
    await main([], { SUPABASE_DEV_PROJECT_REF: DEV, SUPABASE_ACCESS_TOKEN: "t" }, okFetch(), log);
    expect(log.mock.calls.map((call) => call[0])).not.toContain("Spør PROD — read-only");
    expect(log.mock.calls[0][0]).toBe(`Prosjekt: ${DEV} (dev)`);
  });

  it("stops before any fetch without a token, or with an empty argument", async () => {
    const fetchImpl = okFetch();
    await expect(main([], { SUPABASE_DEV_PROJECT_REF: DEV }, fetchImpl, vi.fn())).rejects.toThrow(
      /SUPABASE_ACCESS_TOKEN mangler/,
    );
    await expect(
      main([""], { SUPABASE_DEV_PROJECT_REF: DEV, SUPABASE_ACCESS_TOKEN: "t" }, fetchImpl, vi.fn()),
    ).rejects.toThrow(/Tomt argument/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("isEntryPoint", () => {
  it("matches the started file, also through a symlink and in another letter case on Windows", () => {
    const dir = mkdtempSync(join(tmpdir(), "report-entry-"));
    try {
      const file = join(dir, "script.mjs");
      writeFileSync(file, "");
      const url = pathToFileURL(file).href;
      expect(isEntryPoint(url, file)).toBe(true);
      expect(isEntryPoint(url, undefined)).toBe(false);
      expect(isEntryPoint(url, join(dir, "missing.mjs"))).toBe(false);
      if (process.platform === "win32") expect(isEntryPoint(url, file.toUpperCase(), "win32")).toBe(true);
      const link = join(dir, "link.mjs");
      let linked = true;
      try {
        symlinkSync(file, link);
      } catch {
        linked = false; // Windows without the symlink privilege.
      }
      if (linked) expect(isEntryPoint(url, link)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
