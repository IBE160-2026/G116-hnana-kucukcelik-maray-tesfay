"use client";

// The polyfills first, before pdf.js (Decision 2 addendum, pdfjs-polyfills.ts).
import "../pdfjs-polyfills";
import { useCallback, useEffect, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import "react-pdf/dist/Page/AnnotationLayer.css";
import { PageSkeleton } from "./source-view-text";

// One page of a PDF Document, drawn with react-pdf (pdf.js) in the browser
// with its text layer (Story 2.6, AD-5, UX-DR6). Loaded only through
// next/dynamic(..., { ssr: false }) from source-view.tsx, so pdf.js never runs
// on the server. The worker is the local pdfjs-dist file, never a CDN
// (Decision 2, validated in a real browser under Turbopack and next build).
// The page fits the panel width; the canvas is aria-hidden and the text
// layer follows it in the reading order. Load and render errors go to
// onError, which shows the source view's error state. Zoom is never blocked.
//
// Decision 2 addendum (2026-12-01): the worker is our own entry,
// ../pdf-worker.ts, which installs the polyfills inside the worker before
// pdf.js's worker code (the worker has its own global scope). Turbopack
// bundles it from the literal `new Worker(new URL(...), { type: "module" })`.
// One worker for the page's lifetime; pdf.js reuses a given port across
// Documents. Anything this throws fails the chunk import, which the source
// view's PdfErrorBoundary turns into its own error state.
if (typeof Worker !== "undefined") {
  pdfjs.GlobalWorkerOptions.workerPort = new Worker(new URL("../pdf-worker.ts", import.meta.url), {
    type: "module",
  });
}

/**
 * pdf.js loading options (review patch E4): no streaming and no background
 * fetch of the whole file, so with a fresh signed URL per page only the byte
 * ranges the shown page needs are downloaded (when Storage serves Range
 * requests). A module-level constant: a new object per render would make
 * react-pdf load the Document again.
 */
export const PDF_OPTIONS = { disableAutoFetch: true, disableStream: true };

/** Hides the drawn page from screen readers; the text layer carries it. */
function hideCanvas(canvas: HTMLCanvasElement | null) {
  canvas?.setAttribute("aria-hidden", "true");
}

export function SourceViewPdf({
  url,
  pageNumber,
  onError,
}: {
  /** A fresh signed URL for the Document's file. */
  url: string;
  pageNumber: number;
  onError: () => void;
}) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);

  // The width is measured at once, then at most once per frame while the
  // panel is resized (the canvas re-renders on every change of width).
  useEffect(() => {
    if (!container) return;
    const measure = () => setWidth(Math.floor(container.clientWidth));
    measure();
    let frame: number | null = null;
    const observer = new ResizeObserver(() => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        measure();
      });
    });
    observer.observe(container);
    return () => {
      observer.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [container]);

  const handleError = useCallback(() => onError(), [onError]);

  return (
    <div ref={setContainer} className="w-full">
      {width === null || width <= 0 ? (
        <PageSkeleton />
      ) : (
        <Document
          file={url}
          options={PDF_OPTIONS}
          loading={<PageSkeleton />}
          error={<PageSkeleton />}
          onLoadError={handleError}
          onSourceError={handleError}
        >
          <Page
            pageNumber={pageNumber}
            width={width}
            loading={<PageSkeleton />}
            error={<PageSkeleton />}
            canvasRef={hideCanvas}
            onLoadError={handleError}
            onRenderError={handleError}
            className="mx-auto shadow-sm"
          />
        </Document>
      )}
    </div>
  );
}
