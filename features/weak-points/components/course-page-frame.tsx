"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

// The Course page's frame (Story 3.4 review patch B3/E3/V10): the page is a
// Server Component, so this small client context lets a Weak Point group's
// desktop source view hide the rest of the page while it is open, as the
// material pages do (material-shell.tsx: the split view replaces the
// centred list and uses the full width, DESIGN.md "Source View"). The
// WeakPointsList reports whether one of its groups has the desktop view
// open; CoursePageFrame then drops the centred max-w-5xl column (so the
// split view gets the full width) and every HideWhileSourceView (the back
// link, the h1 and "Last opp", the Document list) is hidden. The list hides
// its own heading and the other groups. Mobile (the Sheet) never reports,
// so nothing is hidden there. Outside a frame (tests, other pages) the hook
// returns null and nothing changes.

const CENTRED_CLASS = "mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-10";
const FULL_WIDTH_CLASS = "flex w-full flex-1 flex-col";

type FrameValue = {
  /** True while a Weak Point group's desktop source view is open. */
  viewOpen: boolean;
  setViewOpen: (open: boolean) => void;
};

const FrameContext = createContext<FrameValue | null>(null);

/** The Course page's frame, or null outside CoursePageFrame. */
export function useCoursePageFrame(): FrameValue | null {
  return useContext(FrameContext);
}

export function CoursePageFrame({ children }: { children: ReactNode }) {
  const [viewOpen, setViewOpen] = useState(false);
  const value = useMemo(() => ({ viewOpen, setViewOpen }), [viewOpen]);
  return (
    <FrameContext.Provider value={value}>
      <section
        className={viewOpen ? FULL_WIDTH_CLASS : CENTRED_CLASS}
        data-source-view-open={viewOpen ? "" : undefined}
      >
        {children}
      </section>
    </FrameContext.Provider>
  );
}

/**
 * Its children, laid out as if this wrapper were not there (display:
 * contents), or hidden while a source view is open in the frame.
 */
export function HideWhileSourceView({ children }: { children: ReactNode }) {
  const hidden = useCoursePageFrame()?.viewOpen ?? false;
  return (
    // The class, not only the attribute: .contents would beat [hidden].
    <div className={hidden ? "hidden" : "contents"} hidden={hidden}>
      {children}
    </div>
  );
}
