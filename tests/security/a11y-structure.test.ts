import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// Story 7.2 (spec 7.2 5.1, 5.3, 5.5; Decisions 1, 4, 5, 6): the shape of the
// accessibility fixes and of the axe scan, read from the source.
// - tests/e2e/a11y.spec.ts covers one route per app/**/page.tsx plus
//   not-found, runs only the four WCAG 2.0/2.1 A/AA tags (no best-practice),
//   fails on violations and runs in chromium only;
// - the contrast fix is local: .muted-surface on the two bg-muted surfaces
//   with dimmed text, the global --muted-foreground unchanged, and the
//   toast cancel button on text-foreground;
// - a link's keyboard focus ring is the buttons' ring-1 (base layer, at
//   :where() specificity so a link's own utilities win).
// Review pass 1: comments are ignored when reading the route list, the
// loops must walk the whole lists, every open state is scanned, every
// scanning test ends in expectNoViolations, and each scan checks the theme.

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

/** The source without whole-line // comments and /* … *\/ blocks that start a line (review V1). */
function withoutComments(source: string): string {
  return source.replace(/^\s*\/\*[\s\S]*?\*\/\s*$/gm, "").replace(/^\s*\/\/.*$/gm, "");
}

describe("Story 7.2: the axe scan (tests/e2e/a11y.spec.ts)", () => {
  const spec = withoutComments(read("tests/e2e/a11y.spec.ts"));

  it("visits every app route once or more, plus not-found, and nothing else", () => {
    const routes = appRoutePatterns();
    expect(routes).toHaveLength(16);
    const visited = new Set([...spec.matchAll(/pattern: "([^"]+)"/g)].map((m) => m[1]));
    expect(routes.filter((route) => !visited.has(route))).toEqual([]);
    expect([...visited].filter((route) => !routes.includes(route))).toEqual(["not-found"]);
  });

  it("the scan loops walk the whole route lists (review V1)", () => {
    expect(spec).toMatch(/for \(const route of PUBLIC_ROUTES\) \{[\s\S]*?await scan\(page,/);
    expect(spec).toMatch(/for \(const route of appRoutes\(s\)\) \{[\s\S]*?await scan\(page,/);
    expect(spec).not.toMatch(/(PUBLIC_ROUTES|appRoutes\(s\))\.(slice|filter|splice)\(/);
  });

  it("scans every open state of spec 5.5, and each scanning test ends in expectNoViolations (review V2)", () => {
    const states = [...spec.matchAll(/await scan\(page, at\("([^"]+)"\), found\);/g)].map((m) => m[1]);
    expect(states.sort()).toEqual(
      [
        "Q&A with an answer",
        "Weak Point panel",
        "delete Course dialog",
        "delete Document dialog",
        "delete account dialog",
        "edit item dialog",
        "rename Course dialog",
        "review card, back side",
        "source view",
      ].sort(),
    );
    expect(spec).toMatch(/await scan\(page, `quiz feedback \(\$\{variant\.name\}\)`, found\);/);
    // Public pages, app pages, open states, quiz feedback.
    expect(spec.match(/^\s*expectNoViolations\(found\);$/gm)).toHaveLength(4);
    // Every violation axe reports is kept (no filtering before the push).
    expect(spec).toMatch(/for \(const v of result\.violations\) \{\s*found\.push\(/);
  });

  it("each scan first checks the variant's theme class on <html> (review B4 = V3 = E3)", () => {
    expect(spec).toMatch(/async function scan[\s\S]*?toHaveClass\([\s\S]*?\)[\s\S]*?analyze\(\)/);
    expect(spec).toMatch(/currentScheme = variant\.scheme;/);
  });

  it("runs exactly the WCAG 2.0/2.1 A and AA tags, never best-practice, and fails on violations", () => {
    expect(spec).toMatch(/const WCAG_TAGS = \["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"\];/);
    expect(spec).toMatch(/new AxeBuilder\(\{ page \}\)\.withTags\(WCAG_TAGS\)\.analyze\(\)/);
    expect(spec).not.toMatch(/best-practice"|wcag22/);
    expect(spec).not.toMatch(/disableRules|\.exclude\(/);
    expect(spec).toMatch(/expect\(lines, "WCAG 2\.1 AA violations"\)\.toEqual\(\[\]\);/);
  });

  it("light and dark at 1280 px, light at 360 px; waits for animations before each scan", () => {
    expect(spec).toMatch(/\{ name: "1280 light", viewport: DESKTOP, scheme: "light" \}/);
    expect(spec).toMatch(/\{ name: "1280 dark", viewport: DESKTOP, scheme: "dark" \}/);
    expect(spec).toMatch(/\{ name: "360 light", viewport: PHONE, scheme: "light" \}/);
    expect(spec).toMatch(/async function scan[\s\S]*?await waitForAnimations\(page\);[\s\S]*?analyze\(\)/);
  });

  it("chromium only, whatever E2E_CORE_ALL_ENGINES says (Decision 4)", () => {
    const config = read("playwright.config.ts");
    expect(config).toMatch(/const A11Y_CHROMIUM_ONLY = \["\*\*\/a11y\.spec\.ts"\];/);
    expect(config).toMatch(/\.\.\.A11Y_CHROMIUM_ONLY\]/);
  });

  it("@axe-core/playwright is a pinned devDependency", () => {
    const pkg = JSON.parse(read("package.json")) as { devDependencies: Record<string, string> };
    expect(pkg.devDependencies["@axe-core/playwright"]).toBe("4.10.2");
  });
});

describe("Story 7.2: contrast and focus fixes", () => {
  const css = read("app/globals.css");

  it("the global --muted-foreground tokens are unchanged (Decision 1)", () => {
    expect(css.match(/--muted-foreground: 0 0% 45\.1%;/g)).toHaveLength(1);
    expect(css.match(/--muted-foreground: 0 0% 63\.9%;/g)).toHaveLength(2);
  });

  it(".muted-surface lowers --muted-foreground to 40 % in light mode only", () => {
    expect(css).toMatch(/\.muted-surface \{\s*--muted-foreground: 0 0% 40%;\s*\}/);
    expect(css).toMatch(/\.dark \.muted-surface \{\s*--muted-foreground: 0 0% 63\.9%;\s*\}/);
  });

  it("the Q&A question bubble and the quiz answer feedback use .muted-surface on bg-muted", () => {
    expect(read("features/qa/components/qa-session.tsx")).toMatch(/className="muted-surface [^"]*\bbg-muted\b/);
    expect(read("features/quiz/quiz-session.tsx")).toMatch(
      /data-answer-feedback="" className="muted-surface [^"]*\bbg-muted\b/,
    );
  });

  it("the toast cancel button is text-foreground on bg-muted (U1)", () => {
    expect(read("components/ui/sonner.tsx")).toMatch(
      /cancelButton:[\s\S]*?"group-\[\.toast\]:bg-muted group-\[\.toast\]:text-foreground"/,
    );
  });

  // Decision 8 (H1, after the freeze): axe leaves this contrast "incomplete"
  // (overlap) in the dialogs instead of failing, so the exact values are
  // pinned here. Light: one red for text (5.22:1) and the button (5.00:1).
  // Dark: the button keeps 30.6 % (9.60:1); text gets 60 % (5.21:1).
  it("the destructive tokens meet 4.5:1 for text and for the button in both themes (Decision 8)", () => {
    const block = (selector: string) =>
      css.match(new RegExp(`^  ${selector} \\{([\\s\\S]*?)^  \\}`, "m"))?.[1] ?? "";
    const light = block(":root");
    const dark = block("\\.dark");
    expect(light).toMatch(/--destructive: 0 84\.2% 46%;/);
    expect(light).toMatch(/--destructive-foreground: 0 0% 98%;/);
    expect(light).toMatch(/--destructive-text: 0 84\.2% 46%;/);
    expect(dark).toMatch(/--destructive: 0 62\.8% 30\.6%;/);
    expect(dark).toMatch(/--destructive-foreground: 0 0% 98%;/);
    expect(dark).toMatch(/--destructive-text: 0 62\.8% 60%;/);
    for (const name of ["destructive", "destructive-foreground", "destructive-text"]) {
      expect(css.match(new RegExp(`--${name}:`, "g")), name).toHaveLength(2);
    }
    expect(read("tailwind.config.ts")).toMatch(/"destructive-text": "hsl\(var\(--destructive-text\)\)"/);
  });

  it("red text uses text-destructive-text, never text-destructive (Decision 8)", () => {
    const files = ["app", "components", "features"].flatMap((dir) => listFiles(join(ROOT, dir)));
    const offenders = files
      .filter((f) => /\.tsx?$/.test(f))
      .filter((f) => /(^|[\s"'`:])text-destructive(?![-\w/])/.test(readFileSync(f, "utf8")))
      .map((f) => relative(ROOT, f));
    expect(offenders).toEqual([]);
    expect(
      files.filter((f) => /\.tsx?$/.test(f) && readFileSync(f, "utf8").includes("text-destructive-text")).length,
    ).toBeGreaterThanOrEqual(20);
  });

  // A narrow guard (review B3 = E5 = V6): it only sees both classes in one
  // string literal on the same element. A bg-muted parent with a dimmed
  // child (the bug fixed here), classes split across cn() arguments or a
  // conditional bg-muted pass it; the axe scan is the real guard.
  // Red text is covered too: dark --destructive-text (60 %) on --muted
  // (14.9 %) is only 3.98:1.
  it("no single class string puts text-muted-foreground or text-destructive-text on bg-muted itself", () => {
    const files = ["app", "components", "features"].flatMap((dir) => listFiles(join(ROOT, dir)));
    const offenders: string[] = [];
    for (const file of files.filter((f) => f.endsWith(".tsx"))) {
      for (const literal of readFileSync(file, "utf8").match(/"[^"\n]*"/g) ?? []) {
        const classes = literal.slice(1, -1).split(/\s+/);
        const onMuted = classes.some((c) => /(^|:)bg-muted$/.test(c));
        const lowContrast = classes.some((c) => /(^|:)text-(muted-foreground|destructive-text)$/.test(c));
        if (onMuted && lowContrast) offenders.push(`${relative(ROOT, file)}: ${literal}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the red status badge has no hover style (4.00:1 on hover, below 4.5:1)", () => {
    const destructive = read("components/ui/badge.tsx").match(/destructive:\s*(?:\/\/[^\n]*\n\s*)*"([^"]*)"/);
    expect(destructive?.[1]).toContain("bg-destructive text-destructive-foreground");
    expect(destructive?.[1]).not.toMatch(/hover:/);
  });

  it("a link focused from the keyboard gets the buttons' ring-1, at :where() specificity (Decision 6, review B1)", () => {
    expect(css).toMatch(
      /@layer base \{[\s\S]*?:where\(a\):focus-visible \{\s*@apply rounded-sm outline-none ring-1 ring-ring;\s*\}/,
    );
    // Never the bare selector, which would beat a link's own utilities.
    expect(css).not.toMatch(/(^|[\s,}])a:focus-visible/);
    expect(read("components/ui/button.tsx")).toMatch(/focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/);
  });
});
