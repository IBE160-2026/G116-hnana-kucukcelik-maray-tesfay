// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Story 2.6 review patch (V3/B3, E4, V11): the real SourceViewPdf against a
// mocked react-pdf (pdf.js does not render in jsdom). The mock hands the
// component's own canvasRef to a real <canvas>, records the props it gets
// and lets the tests fire react-pdf's error callbacks, so the aria-hidden
// canvas, the error wiring, the file/pageNumber pass-through, the stable
// loading options and the local worker are the component's, not the mock's.
// Fix 2026-12-01 (Decision 2 addendum): the worker is now a module worker
// on our own entry, features/material/pdf-worker.ts.

type Recorded = Record<string, unknown> & { children?: unknown };

const pdf = vi.hoisted(() => {
  // jsdom has no Worker; the component creates its pdf.js worker when the
  // module loads (Decision 2 addendum), so a recording fake is installed
  // before the import.
  class FakeWorker {
    constructor(
      public url: URL | string,
      public options?: WorkerOptions,
    ) {}
  }
  (globalThis as { Worker?: unknown }).Worker = FakeWorker;
  return {
    documentProps: [] as Record<string, unknown>[],
    pageProps: [] as Record<string, unknown>[],
    workerOptions: { workerSrc: "", workerPort: null as unknown },
    FakeWorker,
  };
});

vi.mock("react-pdf", () => ({
  pdfjs: { GlobalWorkerOptions: pdf.workerOptions },
  Document: (props: Recorded) => {
    pdf.documentProps.push(props);
    return (
      <div data-testid="document" data-file={String(props.file)}>
        {props.children as React.ReactNode}
      </div>
    );
  },
  Page: (props: Recorded) => {
    pdf.pageProps.push(props);
    return (
      <div data-testid="page" data-page={String(props.pageNumber)} data-width={String(props.width)}>
        <canvas ref={props.canvasRef as React.Ref<HTMLCanvasElement>} />
      </div>
    );
  },
}));

import { PDF_OPTIONS, SourceViewPdf } from "@/features/material/components/source-view-pdf";

class FakeResizeObserver {
  static last: FakeResizeObserver | null = null;
  constructor(public callback: () => void) {
    FakeResizeObserver.last = this;
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

let width = 640;

beforeEach(() => {
  pdf.documentProps.length = 0;
  pdf.pageProps.length = 0;
  width = 640;
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const URL_1 = "https://dev.example/sign/1";

describe("SourceViewPdf (react-pdf mocked)", () => {
  it("passes the signed URL and the page through, at the panel's width", () => {
    render(<SourceViewPdf url={URL_1} pageNumber={7} onError={() => {}} />);
    expect(screen.getByTestId("document").getAttribute("data-file")).toBe(URL_1);
    expect(screen.getByTestId("page").getAttribute("data-page")).toBe("7");
    expect(screen.getByTestId("page").getAttribute("data-width")).toBe("640");
  });

  it("the real canvasRef hides the drawn canvas from screen readers", () => {
    render(<SourceViewPdf url={URL_1} pageNumber={1} onError={() => {}} />);
    const canvas = screen.getByTestId("page").querySelector("canvas");
    expect(canvas?.getAttribute("aria-hidden")).toBe("true");
  });

  it("every react-pdf load, source and render error reaches onError", () => {
    const onError = vi.fn();
    render(<SourceViewPdf url={URL_1} pageNumber={1} onError={onError} />);
    const documentProps = pdf.documentProps.at(-1)!;
    const pageProps = pdf.pageProps.at(-1)!;
    (documentProps.onLoadError as (error: Error) => void)(new Error("load"));
    (documentProps.onSourceError as (error: Error) => void)(new Error("source"));
    (pageProps.onLoadError as (error: Error) => void)(new Error("page"));
    (pageProps.onRenderError as (error: Error) => void)(new Error("render"));
    expect(onError).toHaveBeenCalledTimes(4);
  });

  it("loads only the needed ranges: no streaming, no auto-fetch, one stable options object", () => {
    expect(PDF_OPTIONS).toEqual({ disableAutoFetch: true, disableStream: true });
    const { rerender } = render(<SourceViewPdf url={URL_1} pageNumber={1} onError={() => {}} />);
    rerender(<SourceViewPdf url={URL_1} pageNumber={1} onError={() => {}} />);
    rerender(<SourceViewPdf url="https://dev.example/sign/2" pageNumber={2} onError={() => {}} />);
    expect(pdf.documentProps.length).toBeGreaterThanOrEqual(3);
    for (const props of pdf.documentProps) expect(props.options).toBe(PDF_OPTIONS);
  });

  it("re-measures at most once per frame while the panel is resized", async () => {
    let frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    render(<SourceViewPdf url={URL_1} pageNumber={1} onError={() => {}} />);
    width = 500.7;
    const observer = FakeResizeObserver.last!;
    observer.callback();
    observer.callback();
    observer.callback();
    expect(frames).toHaveLength(1);
    expect(screen.getByTestId("page").getAttribute("data-width")).toBe("640");
    await act(async () => {
      const pending = frames;
      frames = [];
      pending.forEach((callback) => callback(0));
    });
    expect(screen.getByTestId("page").getAttribute("data-width")).toBe("500");
  });

  it("the worker is our own module worker (pdf-worker.ts, polyfills first), never a CDN", () => {
    // Decision 2 addendum (2026-12-01): a port, not a workerSrc.
    expect(pdf.workerOptions.workerSrc).toBe("");
    const port = pdf.workerOptions.workerPort as InstanceType<typeof pdf.FakeWorker>;
    expect(port).toBeInstanceOf(pdf.FakeWorker);
    expect(port.options).toEqual({ type: "module" });
    const src = String(port.url);
    expect(new URL(src, window.location.href).pathname).toBe("/features/material/pdf-worker.ts");
    expect(src).not.toMatch(/unpkg|jsdelivr|cdnjs|cdn\./i);
    // Resolved by the bundler next to the app (here Vite's own origin).
    expect(new URL(src, window.location.href).origin).toBe(window.location.origin);
  });
});
