// The pdf.js worker entry (Story 2.6 Decision 2, addendum 2026-12-01): the
// polyfills first, then pdf.js's own worker code. ES module imports run in
// order, and the worker has its own global scope, so the main thread's
// polyfills never reach it. The worker calls Uint8Array.prototype.toHex on
// every Document load (see pdfjs-polyfills.ts). Still the local pdfjs-dist
// file, bundled with the app, never a CDN.
import "./pdfjs-polyfills";
import "pdfjs-dist/build/pdf.worker.min.mjs";
