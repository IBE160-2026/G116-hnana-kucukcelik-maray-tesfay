import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeTextPdf } from "../helpers/pdf";

// Fix 2026-12-01 (Story 2.6 Decision 2 addendum): pdfjs-dist 6.3.289's
// modern build calls recent TC39 APIs without a check; Chrome 138 on Android
// lacks them, so the source view failed there. features/material/
// pdfjs-polyfills.ts installs guarded polyfills on the main thread and in
// the worker (pdf-worker.ts).
//
// - Each polyfill does the right thing, and never replaces a native one.
// - pdf.js itself, run in Node with these APIs removed (Node 24 lacks them
//   all, like Chrome 138): loading a PDF fails without the polyfills with
//   the phone's error, and works with them (text and operator list).
// - The recent APIs pdf.js uses are listed, so an upgrade of pdfjs-dist
//   that starts using another one fails here until it is reviewed.

/** [owner, member] for each polyfilled API, in PDFJS_POLYFILLED_APIS order. */
const OWNERS: [object, string][] = [
  [Map.prototype, "getOrInsertComputed"],
  [Map.prototype, "getOrInsert"],
  [WeakMap.prototype, "getOrInsertComputed"],
  [WeakMap.prototype, "getOrInsert"],
  [Uint8Array.prototype, "toHex"],
  [Uint8Array.prototype, "toBase64"],
  [Uint8Array, "fromBase64"],
  [Math, "sumPrecise"],
];

type Saved = { owner: object; name: string; descriptor?: PropertyDescriptor };
let saved: Saved[] = [];

/** Removes every API the polyfills cover (a phone without them). */
function removeApis() {
  for (const [owner, name] of OWNERS) delete (owner as Record<string, unknown>)[name];
}

beforeAll(() => {
  saved = OWNERS.map(([owner, name]) => ({
    owner,
    name,
    descriptor: Object.getOwnPropertyDescriptor(owner, name),
  }));
  removeApis();
});

afterAll(() => {
  // Back to exactly what the runtime had (native or absent).
  for (const { owner, name, descriptor } of saved) {
    delete (owner as Record<string, unknown>)[name];
    if (descriptor) Object.defineProperty(owner, name, descriptor);
  }
});

const pdfjsDir = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const PDF = makeTextPdf(["Fremmednokler sikrer referanseintegritet."]);

type PdfJs = typeof import("pdfjs-dist");

async function loadPdfJs(): Promise<PdfJs> {
  const pdfjs = (await import("pdfjs-dist")) as PdfJs;
  // In Node pdf.js runs its worker code in this thread (a "fake worker"),
  // so the polyfills on this global scope reach it, as pdf-worker.ts does
  // in the browser.
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(pdfjsDir, "build/pdf.worker.mjs")).href;
  return pdfjs;
}

async function readFirstPage(pdfjs: PdfJs) {
  const task = pdfjs.getDocument({ data: PDF.slice(), disableFontFace: true, useSystemFonts: false });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const text = await page.getTextContent();
    // The operator list is what page.render() draws from; it goes through
    // the same intent-state Map.getOrInsertComputed call as render().
    const operators = await page.getOperatorList();
    return {
      pages: doc.numPages,
      fingerprint: doc.fingerprints[0],
      text: text.items.map((item) => ("str" in item ? item.str : "")).join(""),
      operators: operators.fnArray.length,
    };
  } finally {
    await task.destroy();
  }
}

describe("pdf.js with the recent APIs missing (Chrome 138 on Android)", () => {
  it("without the polyfills, loading a PDF fails with the phone's error", async () => {
    const pdfjs = await loadPdfJs();
    await expect(readFirstPage(pdfjs)).rejects.toThrow(/toHex is not a function/);
  });

  it("with the polyfills, the PDF loads: page count, fingerprint, text and operators", async () => {
    const { installPdfjsPolyfills, PDFJS_POLYFILLED_APIS } = await import(
      "@/features/material/pdfjs-polyfills"
    );
    // The import installed them all (every one was missing).
    expect(installPdfjsPolyfills()).toEqual([]);
    for (const [owner, name] of OWNERS) {
      expect(typeof (owner as Record<string, unknown>)[name], name).toBe("function");
    }
    expect(PDFJS_POLYFILLED_APIS).toHaveLength(OWNERS.length);

    const pdfjs = await loadPdfJs();
    const result = await readFirstPage(pdfjs);
    expect(result.pages).toBe(1);
    expect(result.fingerprint).toMatch(/^[0-9a-f]{32}$/);
    expect(result.text).toBe("Fremmednokler sikrer referanseintegritet.");
    expect(result.operators).toBeGreaterThan(0);
  });
});

describe("installPdfjsPolyfills", () => {
  it("installs exactly the listed APIs when all are missing", async () => {
    const { installPdfjsPolyfills, PDFJS_POLYFILLED_APIS } = await import(
      "@/features/material/pdfjs-polyfills"
    );
    removeApis();
    expect(installPdfjsPolyfills()).toEqual([...PDFJS_POLYFILLED_APIS]);
    // A second call changes nothing.
    expect(installPdfjsPolyfills()).toEqual([]);
  });

  it("never replaces an API the browser already has", async () => {
    const { installPdfjsPolyfills } = await import("@/features/material/pdfjs-polyfills");
    const natives = OWNERS.map(([owner, name]) => {
      const native = function native() {
        return "native";
      };
      Object.defineProperty(owner, name, { value: native, writable: true, configurable: true });
      return native;
    });
    expect(installPdfjsPolyfills()).toEqual([]);
    OWNERS.forEach(([owner, name], i) => {
      expect((owner as Record<string, unknown>)[name], name).toBe(natives[i]);
    });
    // Back to the polyfills for the tests below.
    removeApis();
    installPdfjsPolyfills();
  });

  it("Uint8Array: toHex, toBase64 and fromBase64 give the standard results", () => {
    const bytes = new Uint8Array([0x00, 0x01, 0x0f, 0xab, 0xff]);
    const u8 = bytes as unknown as { toHex(): string; toBase64(): string };
    expect(u8.toHex()).toBe("00010fabff");
    expect((new Uint8Array(0) as unknown as { toHex(): string }).toHex()).toBe("");
    const hello = new TextEncoder().encode("Hello") as unknown as { toBase64(): string };
    expect(hello.toBase64()).toBe("SGVsbG8=");
    expect(u8.toBase64()).toBe(Buffer.from(bytes).toString("base64"));
    const fromBase64 = (Uint8Array as unknown as { fromBase64(text: string): Uint8Array }).fromBase64;
    expect([...fromBase64("SGVsbG8=")]).toEqual([...new TextEncoder().encode("Hello")]);
    // Large input (more than one 0x8000 chunk) round-trips.
    const big = new Uint8Array(100_000).map((_, i) => i % 256);
    const bigText = (big as unknown as { toBase64(): string }).toBase64();
    expect(bigText).toBe(Buffer.from(big).toString("base64"));
    expect(fromBase64(bigText)).toEqual(big);
  });

  it("Math.sumPrecise sums any iterable of numbers", () => {
    const sumPrecise = (Math as unknown as { sumPrecise(values: Iterable<number>): number }).sumPrecise;
    expect(sumPrecise([1, 2, 3.5])).toBe(6.5);
    expect(sumPrecise([])).toBe(0);
    expect(sumPrecise(new Set([4, 5]))).toBe(9);
    expect(sumPrecise([1, 2, 3].map((n) => n * 2))).toBe(12);
  });

  it("Map/WeakMap: getOrInsertComputed computes once; getOrInsert keeps the first value", () => {
    type Upsert<K> = {
      getOrInsertComputed(key: K, callback: (key: K) => unknown): unknown;
      getOrInsert(key: K, value: unknown): unknown;
    };
    const map = new Map<string, unknown>() as Map<string, unknown> & Upsert<string>;
    let calls = 0;
    const first = map.getOrInsertComputed("a", (key) => {
      calls += 1;
      return [key];
    });
    const second = map.getOrInsertComputed("a", () => {
      calls += 1;
      return ["other"];
    });
    expect(first).toEqual(["a"]);
    expect(second).toBe(first);
    expect(calls).toBe(1);
    expect(map.getOrInsert("b", 1)).toBe(1);
    expect(map.getOrInsert("b", 2)).toBe(1);
    expect(map.get("b")).toBe(1);

    const key = {};
    const weak = new WeakMap<object, unknown>() as WeakMap<object, unknown> & Upsert<object>;
    expect(weak.getOrInsertComputed(key, () => "x")).toBe("x");
    expect(weak.getOrInsertComputed(key, () => "y")).toBe("x");
    const other = {};
    expect(weak.getOrInsert(other, 1)).toBe(1);
    expect(weak.getOrInsert(other, 2)).toBe(1);
  });
});

describe("the recent APIs pdfjs-dist uses (review after any upgrade)", () => {
  // Recent JavaScript APIs (ES2023 and later, and TC39 proposals), with how
  // each is found in pdf.js's build. If pdfjs-dist starts or stops using one,
  // the expected list below no longer matches: check the new API's browser
  // support (Chrome 138 on Android is the oldest seen in use) and polyfill
  // it in features/material/pdfjs-polyfills.ts if it is missing there.
  const CANDIDATES: Record<string, RegExp> = {
    "Uint8Array.prototype.toHex": /\.toHex\(/,
    "Uint8Array.prototype.toBase64": /\.toBase64\(/,
    "Uint8Array.fromBase64": /Uint8Array\.fromBase64\(/,
    "Uint8Array.fromHex": /Uint8Array\.fromHex\(/,
    "Uint8Array.prototype.setFromBase64/Hex": /\.setFrom(Base64|Hex)\(/,
    "Math.sumPrecise": /Math\.sumPrecise\(/,
    "Map.prototype.getOrInsertComputed": /\.getOrInsertComputed\(/,
    "Map.prototype.getOrInsert": /\.getOrInsert\(/,
    "Promise.withResolvers": /Promise\.withResolvers\(/,
    "Promise.try": /Promise\.try\(/,
    "URL.parse": /URL\.parse\(/,
    Float16Array: /\bFloat16Array\b/,
    "Math.f16round": /Math\.f16round/,
    "Iterator (global)": /\bIterator\./,
    "Iterator.prototype.toArray": /\.toArray\(\)/,
    "Iterator.prototype.take/drop": /\.(take|drop)\(/,
    "Iterator.concat": /Iterator\.concat\(/,
    "Set.prototype.union etc.": /\.(union|intersection|difference|symmetricDifference|isSubsetOf|isSupersetOf|isDisjointFrom)\(/,
    "Array.fromAsync": /Array\.fromAsync\(/,
    "Object.groupBy/Map.groupBy": /(Object|Map)\.groupBy\(/,
    "RegExp.escape": /RegExp\.escape\(/,
    "Error.isError": /Error\.isError\(/,
    "ArrayBuffer.prototype.transfer": /\.transfer(ToFixedLength)?\(/,
    "Response/Blob.prototype.bytes": /\.bytes\(\)/,
    "AbortSignal.any": /AbortSignal\.any\(/,
    "Array.prototype.findLast": /\.findLast(Index)?\(/,
    "Array.prototype.toSorted etc.": /\.(toSorted|toReversed|toSpliced)\(/,
    "Atomics.pause": /Atomics\.pause/,
    "Math.clamp": /Math\.clamp\(/,
    "JSON.rawJSON": /JSON\.(rawJSON|isRawJSON)/,
    "Intl.DurationFormat": /Intl\.DurationFormat/,
  };

  /** Used by pdfjs-dist 6.3.289 and polyfilled. */
  const POLYFILLED = [
    "Uint8Array.prototype.toHex",
    "Uint8Array.prototype.toBase64",
    "Uint8Array.fromBase64",
    "Math.sumPrecise",
    "Map.prototype.getOrInsertComputed",
    "Map.prototype.getOrInsert",
  ];
  /** Used by pdfjs-dist 6.3.289 and present in Chrome 138 (the probe). */
  const SUPPORTED = [
    "Promise.withResolvers",
    "Promise.try",
    "URL.parse",
    "Float16Array",
    "Iterator (global)",
    "Iterator.prototype.toArray",
    "Iterator.prototype.take/drop",
    "Set.prototype.union etc.",
    "ArrayBuffer.prototype.transfer",
    "Response/Blob.prototype.bytes",
    "AbortSignal.any",
    "Array.prototype.findLast",
  ];

  it("pdfjs-dist is still 6.3.289 (on upgrade, review this list and the polyfills)", () => {
    const pkg = JSON.parse(readFileSync(path.join(pdfjsDir, "package.json"), "utf8")) as { version: string };
    expect(pkg.version).toBe("6.3.289");
  });

  it("every recent API the build uses is either polyfilled or known to be supported", () => {
    const source = ["build/pdf.min.mjs", "build/pdf.worker.min.mjs"]
      .map((file) => readFileSync(path.join(pdfjsDir, file), "utf8"))
      .join("\n");
    const used = Object.entries(CANDIDATES)
      .filter(([, pattern]) => pattern.test(source))
      .map(([name]) => name)
      .sort();
    expect(used).toEqual([...POLYFILLED, ...SUPPORTED].sort());
  });

  it("every polyfilled API is one the build uses", async () => {
    const { PDFJS_POLYFILLED_APIS } = await import("@/features/material/pdfjs-polyfills");
    const names = new Set(PDFJS_POLYFILLED_APIS.map((name) => name.replace(/^WeakMap\./, "Map.")));
    expect([...names].sort()).toEqual([...POLYFILLED].sort());
  });
});
