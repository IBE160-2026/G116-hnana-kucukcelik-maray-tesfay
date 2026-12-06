"use client";

import { createContext, useContext, type ReactNode } from "react";

// The link between a material list's source chips and the one SourceView of
// the page (Story 2.6). Kept apart from the view itself, so a chip does not
// pull in the view (and its lazy PDF renderer) just to open it.

export type OpenSourceOptions = {
  /**
   * The item to pin next to the page (Decision 7). Omitted by the chips of
   * the pinned item itself: the view then keeps the item it shows.
   */
  item?: ReactNode;
  /** The chip button that was clicked; focus returns here on close. */
  trigger?: HTMLElement | null;
};

export type CloseSourceOptions = {
  /**
   * false: focus does not go back to the chip that opened the view, because
   * something else takes it at once (Story 3.4: the Weak Point panel, or
   * another group's source view). Default true.
   */
  returnFocus?: boolean;
};

export type SourceViewControls = {
  open: (page: number, options?: OpenSourceOptions) => void;
  /**
   * Closes the view (a no-op while it is closed). Story 3.4: the Weak Point
   * panel closes the view before it opens (Decision 14), and opening one
   * group's view closes every other group's view first (only one at a time).
   */
  close: (options?: CloseSourceOptions) => void;
};

export const SourceViewContext = createContext<SourceViewControls | null>(null);

/** The page's source view, or null outside a SourceViewProvider. */
export function useSourceView(): SourceViewControls | null {
  return useContext(SourceViewContext);
}

/** Marks the source view's own DOM (desktop layer and mobile Sheet). */
export const SOURCE_VIEW_ATTRIBUTE = "data-source-view";

/**
 * True while a source view is open on the page (its DOM exists only then).
 * Code that would move focus on its own (Document Q&A after an Answer)
 * checks this first, so it never pulls focus out from under the view.
 */
export function isSourceViewOpen(): boolean {
  return typeof document !== "undefined" && document.querySelector(`[${SOURCE_VIEW_ATTRIBUTE}]`) !== null;
}
