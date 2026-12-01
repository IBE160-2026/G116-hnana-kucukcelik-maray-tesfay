// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ItemSourceChip, SourceChip } from "@/features/material/components/source-chip";

// Story 5.5, decision 2 / 5.2 (deferred Story 5.2 E7/H5): a long, unbroken
// Document name must wrap inside the source chip instead of running past a
// 360 px screen. jsdom cannot measure layout, so this checks the classes
// that make it wrap: the element carrying the name has min-w-0 and
// break-words, and the chip's flex row has min-w-0 so it may shrink in a
// flex parent. tests/e2e/mobile-layout.spec.ts checks the real overflow
// with a long, unbroken file name in three engines.

const LONG_NAME = `Forelesning_uke_5_${"datamodellering_".repeat(8)}final.pdf`;

afterEach(cleanup);

function classesOf(element: HTMLElement): string[] {
  return element.className.split(/\s+/);
}

describe("source chip wraps a long Document name (Story 5.5)", () => {
  it("the button form: the label wraps and the row may shrink", () => {
    render(<SourceChip sourcePages={[2, 3]} documentName={LONG_NAME} onOpen={vi.fn()} />);
    const label = screen.getByText(`Kilde: ${LONG_NAME},`);
    expect(classesOf(label)).toEqual(expect.arrayContaining(["min-w-0", "break-words"]));
    const row = label.parentElement!;
    expect(classesOf(row)).toEqual(expect.arrayContaining(["flex", "flex-wrap", "min-w-0"]));
    // The page buttons are unchanged.
    expect(screen.getByRole("button", { name: /^s\. 2/ })).toBeTruthy();
  });

  it("the plain-text form (outside a SourceViewProvider) wraps too", () => {
    render(<ItemSourceChip sourcePages={[4]} documentName={LONG_NAME} />);
    const text = screen.getByText(`Kilde: ${LONG_NAME}, s. 4`);
    expect(text.tagName).toBe("P");
    expect(classesOf(text)).toEqual(expect.arrayContaining(["min-w-0", "break-words"]));
  });

  it("a caller's className is still merged in", () => {
    render(<SourceChip sourcePages={[1]} onOpen={vi.fn()} className="mt-2" />);
    const row = screen.getByText("Kilde:").parentElement!;
    expect(classesOf(row)).toEqual(expect.arrayContaining(["mt-2", "min-w-0"]));
  });
});
