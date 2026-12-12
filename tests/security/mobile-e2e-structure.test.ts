import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// Story 5.5, decisions 4 and 7 (review V6, E9): the shape of the Playwright
// setup the mobile-layout test relies on, and what the test must keep
// checking. Three projects (Edge as "chromium", Firefox, WebKit);
// core-loop.spec.ts only in chromium unless E2E_CORE_ALL_ENGINES is 1 or
// true; the mobile-layout test visits one route per app/**/page.tsx, checks
// overflow and the viewport meta on each, never signs up through the UI and
// runs at 360×740.

const ROOT = process.cwd();
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

/** Every app route, from app/**\/page.tsx ("/courses/[courseId]", …). */
function appRoutePatterns(): string[] {
  return listFiles(join(ROOT, "app"))
    .map((file) => relative(join(ROOT, "app"), file).split(sep).join("/"))
    .filter((file) => file === "page.tsx" || file.endsWith("/page.tsx"))
    .map((file) => `/${file.replace(/\/?page\.tsx$/, "")}`)
    .sort();
}

describe("Story 5.5: Playwright projects", () => {
  const config = read("playwright.config.ts");

  it("three projects; Edge only in chromium; core-loop ignored in firefox and webkit by default", () => {
    expect(config).toMatch(/\{ name: "chromium", use: \{ browserName: "chromium", channel: "msedge" \} \}/);
    expect(config).toMatch(/\{ name: "firefox", use: \{ browserName: "firefox" \}, testIgnore: CHROMIUM_ONLY \}/);
    expect(config).toMatch(/\{ name: "webkit", use: \{ browserName: "webkit" \}, testIgnore: CHROMIUM_ONLY \}/);
    expect(config.match(/channel: "msedge"/g)).toHaveLength(1);
    // Story 7.2 (Decision 4): a11y.spec.ts is chromium only, whatever E2E_CORE_ALL_ENGINES says.
    expect(config).toMatch(/const A11Y_CHROMIUM_ONLY = \["\*\*\/a11y\.spec\.ts"\];/);
    expect(config).toMatch(
      /const CHROMIUM_ONLY = \[\.\.\.\(CORE_ALL_ENGINES \? \[\] : \["\*\*\/core-loop\.spec\.ts"\]\), \.\.\.A11Y_CHROMIUM_ONLY\];/,
    );
  });

  it("E2E_CORE_ALL_ENGINES accepts 1 or true, any case (review E9)", () => {
    const match = config.match(/const CORE_ALL_ENGINES = \/(.+)\/(\w*)\.test\(process\.env\.E2E_CORE_ALL_ENGINES\?\.trim\(\) \?\? ""\);/);
    expect(match).not.toBeNull();
    const pattern = new RegExp(match![1], match![2]);
    for (const on of ["1", "true", "TRUE", "True"]) expect(pattern.test(on), on).toBe(true);
    for (const off of ["", "0", "false", "yes", "11", "truex"]) expect(pattern.test(off), off).toBe(false);
  });
});

describe("Story 5.5: the mobile-layout test", () => {
  const spec = read("tests/e2e/mobile-layout.spec.ts");
  const seed = read("tests/e2e/mobile-seed.ts");

  it("the app has 16 routes, and the test visits each one (review V6)", () => {
    const routes = appRoutePatterns();
    // Story 6.1 + 6.2 added /documents/[documentId]/spor-dokumentet (15 → 16).
    expect(routes).toHaveLength(16);
    // Each route entry: `pattern: "…"`, or `material("…", …)` for the four lists and Q&A.
    const visited = new Set([...spec.matchAll(/(?:pattern: |material\()"([^"]+)"/g)].map((m) => m[1]));
    expect(routes.filter((route) => !visited.has(route))).toEqual([]);
    expect([...visited].filter((route) => !routes.includes(route))).toEqual([]);
  });

  it("each route is checked for sideways scrolling and the viewport meta", () => {
    expect(spec).toMatch(/scrollWidth: document\.documentElement\.scrollWidth/);
    expect(spec).toMatch(/expect\(scrollWidth, `\$\{label\} scrolls sideways`\)\.toBeLessThanOrEqual\(innerWidth\);/);
    expect(spec).toMatch(/document\.querySelectorAll\('meta\[name="viewport"\]'\)/);
    expect(spec).toMatch(/expect\(metas, label\)\.toHaveLength\(1\);/);
    expect(spec).toMatch(/not\.toMatch\(\/maximum-scale\/i\)/);
    expect(spec).toMatch(/not\.toMatch\(\/user-scalable\/i\)/);
    // checkRoute runs both on every route.
    expect(spec).toMatch(/async function checkRoute[\s\S]*?await expectPageFits\(page,/);
  });

  it("360×740, its own admin-created user, never a sign-up through the UI", () => {
    expect(spec).toMatch(/const VIEWPORT = \{ width: 360, height: 740 \};/);
    expect(spec).not.toMatch(/Registrer deg/);
    expect(spec).not.toMatch(/auth\.signUp|signUp\(/);
    // /auth/sign-up only as a route to look at.
    expect(spec.match(/\/auth\/sign-up/g)).toHaveLength(2);
    expect(seed).toMatch(/auth\.admin\.createUser\(\{ email, password, email_confirm: true \}\)/);
    expect(seed).not.toMatch(/auth\.signUp\(/);
    // Never prod: the dev guard comes before any client is built.
    expect(seed.indexOf("assertDevSupabase(process.env);")).toBeGreaterThan(-1);
    expect(seed.indexOf("assertDevSupabase(process.env);")).toBeLessThan(seed.indexOf("createClient("));
  });

  it("the login is not re-filled (review H1): one fill per field", () => {
    const login = spec.match(/async function logIn[\s\S]*?\n\}/)![0];
    expect(login.match(/\.fill\(/g)).toHaveLength(2);
    expect(login).not.toMatch(/toPass/);
  });
});
