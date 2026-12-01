// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { lazy, Suspense, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PdfErrorBoundary } from "@/features/material/components/pdf-error-boundary";

// fix/source-view-pdf-errors: whatever the PDF component throws (a failed
// lazy import of the pdf.js chunk, a throw in render or in an effect) reaches
// onError exactly once and shows the fallback; the page around it stays.

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Thrower(): never {
  throw new TypeError("Map.prototype.getOrInsertComputed is not a function");
}

function EffectThrower() {
  useEffect(() => {
    throw new TypeError("this.x.getOrInsertComputed is not a function");
  }, []);
  return <p>tegnet</p>;
}

const FailedImport = lazy(() => Promise.reject(new ReferenceError("Iterator is not defined")));

describe("PdfErrorBoundary", () => {
  it.each([
    ["a throw in render", <Thrower key="r" />],
    ["a throw in an effect", <EffectThrower key="e" />],
    ["a rejected lazy import", <FailedImport key="l" />],
  ])("%s calls onError once and shows the fallback; the page stays", async (_label, child) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const onError = vi.fn();
    render(
      <main>
        <h1>Kurssiden</h1>
        <PdfErrorBoundary onError={onError} fallback={<p>reserve</p>}>
          <Suspense fallback={<p>laster</p>}>{child}</Suspense>
        </PdfErrorBoundary>
      </main>,
    );
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(screen.getByText("reserve")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Kurssiden" })).toBeTruthy();
  });

  it("renders the children when nothing throws", () => {
    const onError = vi.fn();
    render(
      <PdfErrorBoundary onError={onError} fallback={<p>reserve</p>}>
        <p>siden</p>
      </PdfErrorBoundary>,
    );
    expect(screen.getByText("siden")).toBeTruthy();
    expect(onError).not.toHaveBeenCalled();
  });
});
