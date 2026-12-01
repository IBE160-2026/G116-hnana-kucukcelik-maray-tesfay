// Guarded polyfills for the recent TC39 APIs that pdfjs-dist 6.3.289's
// modern build calls without a check of its own (Story 2.6 Decision 2,
// addendum 2026-12-01). Found on a Samsung Galaxy A20e (Chrome 138,
// Android 10) during Story 5.5's manual prod check: the source view failed
// there, because
// - the worker calls Uint8Array.prototype.toHex on every load
//   (PDFDocument.fingerprints), so getDocument rejects;
// - PDFPageProxy.render calls Map.prototype.getOrInsertComputed
//   synchronously on every page render.
// Each polyfill is installed only when the browser lacks the API (same
// pattern as pdf.js's own Iterator.prototype.join check), so a browser that
// has it keeps its native version. Loaded first on the main thread
// (components/source-view-pdf.tsx) and first inside the pdf.js worker
// (pdf-worker.ts), which has its own global scope.
//
// After an upgrade of pdfjs-dist, tests/unit/pdfjs-polyfills.test.ts lists
// the recent APIs the new build uses (it fails on one that is neither
// polyfilled nor known to be supported) and loads a PDF in Node with these
// APIs removed. A manual check in an old browser: open the source view in
// Chrome 138 (or remove the APIs before the page loads) and look for
// "is not a function" in the console.

type Computed = (key: unknown) => unknown;

/** The APIs this file polyfills, as "Owner.member" names. */
export const PDFJS_POLYFILLED_APIS = [
  "Map.prototype.getOrInsertComputed",
  "Map.prototype.getOrInsert",
  "WeakMap.prototype.getOrInsertComputed",
  "WeakMap.prototype.getOrInsert",
  "Uint8Array.prototype.toHex",
  "Uint8Array.prototype.toBase64",
  "Uint8Array.fromBase64",
  "Math.sumPrecise",
] as const;

/** Defines `name` on `owner` unless a function is already there. */
function define(owner: object, name: string, value: unknown, installed: string[], label: string) {
  if (typeof (owner as Record<string, unknown>)[name] === "function") return;
  Object.defineProperty(owner, name, { value, writable: true, configurable: true });
  installed.push(label);
}

/**
 * Installs every missing polyfill on the current global scope and returns
 * the ones it installed. Safe to call more than once.
 */
export function installPdfjsPolyfills(): string[] {
  const installed: string[] = [];

  for (const [owner, label] of [
    [Map.prototype, "Map"],
    [WeakMap.prototype, "WeakMap"],
  ] as const) {
    define(
      owner,
      "getOrInsertComputed",
      function getOrInsertComputed(this: Map<unknown, unknown>, key: unknown, callback: Computed) {
        if (this.has(key)) return this.get(key);
        const value = callback(key);
        this.set(key, value);
        return value;
      },
      installed,
      `${label}.prototype.getOrInsertComputed`,
    );
    define(
      owner,
      "getOrInsert",
      function getOrInsert(this: Map<unknown, unknown>, key: unknown, value: unknown) {
        if (this.has(key)) return this.get(key);
        this.set(key, value);
        return value;
      },
      installed,
      `${label}.prototype.getOrInsert`,
    );
  }

  define(
    Uint8Array.prototype,
    "toHex",
    function toHex(this: Uint8Array) {
      let out = "";
      for (let i = 0; i < this.length; i++) out += this[i].toString(16).padStart(2, "0");
      return out;
    },
    installed,
    "Uint8Array.prototype.toHex",
  );
  define(
    Uint8Array.prototype,
    "toBase64",
    function toBase64(this: Uint8Array) {
      let binary = "";
      for (let i = 0; i < this.length; i += 0x8000) {
        binary += String.fromCharCode(...this.subarray(i, i + 0x8000));
      }
      return btoa(binary);
    },
    installed,
    "Uint8Array.prototype.toBase64",
  );
  define(
    Uint8Array,
    "fromBase64",
    function fromBase64(text: string) {
      const binary = atob(text);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes;
    },
    installed,
    "Uint8Array.fromBase64",
  );
  // Plain summation: enough for pdf.js's uses (lengths, sizes and widths).
  define(
    Math,
    "sumPrecise",
    function sumPrecise(values: Iterable<number>) {
      let sum = 0;
      for (const value of values) sum += value;
      return sum;
    },
    installed,
    "Math.sumPrecise",
  );

  return installed;
}

installPdfjsPolyfills();
