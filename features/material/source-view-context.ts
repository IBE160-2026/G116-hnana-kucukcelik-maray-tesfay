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

export type SourceViewControls = {
  open: (page: number, options?: OpenSourceOptions) => void;
};

export const SourceViewContext = createContext<SourceViewControls | null>(null);

/** The page's source view, or null outside a SourceViewProvider. */
export function useSourceView(): SourceViewControls | null {
  return useContext(SourceViewContext);
}

/** Marks the source view's own DOM (desktop layer and mobile Sheet). */
export const SOURCE_VIEW_ATTRIBUTE = "data-source-view";
