import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Story 2.6 review patch (V8, V12): static guards for two rules that no
// rendering test can see. Zoom is never disabled (no viewport export or
// meta tag that caps scaling), and the two packages Decision 2 pins stay at
// their exact versions until someone upgrades them on purpose and adapts
// components/ui/resizable.tsx and sheet.tsx.

const ROOT = join(__dirname, "..", "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(tsx?|jsx?)$/.test(name) ? [path] : [];
  });
}

describe("zoom is never disabled", () => {
  it("the root layout exports no viewport that caps or blocks scaling", () => {
    const layout = readFileSync(join(ROOT, "app", "layout.tsx"), "utf8");
    expect(layout).not.toMatch(/maximumScale|userScalable|user-scalable/);
  });

  it("no app, component or feature code blocks zoom", () => {
    const offenders = ["app", "components", "features"]
      .flatMap((dir) => sourceFiles(join(ROOT, dir)))
      .filter((file) =>
        /maximumScale|userScalable\s*:\s*false|user-scalable\s*=\s*no|maximum-scale/.test(
          readFileSync(file, "utf8"),
        ),
      );
    expect(offenders).toEqual([]);
  });
});

describe("pinned package versions (Decision 2)", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const all = { ...pkg.dependencies, ...pkg.devDependencies };

  it("react-resizable-panels is exactly 2.1.9", () => {
    expect(all["react-resizable-panels"]).toBe("2.1.9");
  });

  it("@radix-ui/react-dialog is exactly 1.3.1", () => {
    expect(all["@radix-ui/react-dialog"]).toBe("1.3.1");
  });
});
