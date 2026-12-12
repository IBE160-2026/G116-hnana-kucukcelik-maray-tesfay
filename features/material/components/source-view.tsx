"use client";

import { Button } from "@/components/ui/button";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  MESSAGE_DOCUMENT_NOT_FOUND,
  MESSAGE_SESSION_GONE,
} from "@/features/documents/document-input";
import { getDocumentPageText } from "@/features/documents/queries";
import { createSourceSignedUrl } from "@/features/documents/source-view-actions";
import { createClient } from "@/lib/supabase/client";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  newTabUrl,
  pageHeading,
  sourceKindOf,
  totalPagesOf,
  type SourceDocument,
} from "../source-document";
import {
  SOURCE_VIEW_ATTRIBUTE,
  SourceViewContext,
  type CloseSourceOptions,
  type OpenSourceOptions,
  type SourceViewControls,
} from "../source-view-context";
import { PdfErrorBoundary } from "./pdf-error-boundary";
import { PageSkeleton, SourceViewText } from "./source-view-text";

// The source view (Story 2.6, FR18, UX-DR6, UX-DR7, UX-DR19): the referenced
// page next to the item. One per material page, opened by the source chips
// below it. On >= lg it is a full-width split view that replaces the list
// while open, with only the clicked item pinned on the left (Decision 7) and
// the page on the right (50/50, at least 30 % each, labelled resize handle);
// on < lg a full-screen Sheet with the item pinned at the top (at most 30 %
// high, collapsible). Not a dialog on desktop: no focus trap; focus moves to
// the "Side N av M" heading on open and back to the chip on close; Esc closes
// it from anywhere while it is open; ←/→ change the page only from the
// header. A PDF page is rendered from a signed URL fetched fresh on every
// open, page change and retry; any text shown comes from document_pages
// (AD-5). "Vis som tekst" belongs to the page shown: it resets to the PDF on
// every page change (Decision 1).
//
// Review patch (2026-11-16): Esc is left alone when another layer (a Radix
// menu, the Sheet itself) already handled it or an IME is composing, so one
// Esc closes one level; the URL fetch after a page change waits
// PAGE_CHANGE_DEBOUNCE_MS, so rapid page changes fetch only the page the
// user lands on (opening and "Prøv igjen" fetch at once); the page region
// carries the Document's language ("" when unknown); a blocked popup is
// reported without minting a URL; a gone session or Document says so
// instead of offering a retry that cannot succeed.

export const SOURCE_VIEW_TEXT = {
  previous: "Forrige side",
  next: "Neste side",
  showText: "Vis som tekst",
  newTab: "Åpne i ny fane",
  close: "Lukk",
  loadFailed: "Vi fikk ikke vist siden.",
  retry: "Prøv igjen",
  hideItem: "Skjul kortet",
  showItem: "Vis kortet",
  resizeHandle: "Endre bredde på kildevisningen",
  popupBlocked: "Nettleseren blokkerte den nye fanen.",
} as const;

/** The breakpoint of the split view (Tailwind lg). */
export const DESKTOP_QUERY = "(min-width: 1024px)";

/** How long a page change waits before it fetches the page's signed URL. */
export const PAGE_CHANGE_DEBOUNCE_MS = 250;

/** Action errors a retry cannot fix: shown as they are, without "Prøv igjen". */
const FINAL_ERRORS: readonly string[] = [MESSAGE_SESSION_GONE, MESSAGE_DOCUMENT_NOT_FOUND];

function finalError(message: string | undefined): string | undefined {
  return message !== undefined && FINAL_ERRORS.includes(message) ? message : undefined;
}

/** The page buttons are aria-disabled (never disabled), so they dim themselves. */
const ARIA_DISABLED_CLASS = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

const SourceViewPdf = dynamic(
  () => import("./source-view-pdf").then((module) => module.SourceViewPdf),
  { ssr: false, loading: () => <PageSkeleton /> },
);

function subscribeDesktop(onChange: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const query = window.matchMedia(DESKTOP_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function isDesktopNow() {
  return typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(DESKTOP_QUERY).matches;
}

function useIsDesktop() {
  return useSyncExternalStore(subscribeDesktop, isDesktopNow, () => false);
}

type OpenState = {
  page: number;
  item: ReactNode;
  /** Increases on every open (also a chip of the pinned item). */
  seq: number;
};

export function SourceViewProvider({
  document,
  title,
  onBeforeOpen,
  onDesktopOpenChange,
  children,
}: {
  document: SourceDocument;
  /**
   * The page's title (its h1). The list, h1 included, is hidden while the
   * desktop view is open, so the view repeats it as a visually hidden h1,
   * which also names the pinned item's region.
   */
  title?: string;
  /**
   * Story 3.4: called at the start of every open, before this view's state
   * changes (the Course page closes every other group's view there, so only
   * one is ever open).
   */
  onBeforeOpen?: () => void;
  /**
   * Story 3.4: true when the desktop split view opens, false when it closes
   * (or the provider unmounts while it is open), so a page with several
   * providers can hide the rest of itself, as the material pages do.
   */
  onDesktopOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const [state, setState] = useState<OpenState | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  // Set by close({ returnFocus: false }), cleared by the next open.
  const skipReturnFocus = useRef(false);
  const beforeOpen = useRef(onBeforeOpen);
  const desktopOpenChange = useRef(onDesktopOpenChange);
  useLayoutEffect(() => {
    beforeOpen.current = onBeforeOpen;
    desktopOpenChange.current = onDesktopOpenChange;
  });
  const isDesktop = useIsDesktop();
  const titleId = useId();

  const open = useCallback((page: number, options: OpenSourceOptions = {}) => {
    beforeOpen.current?.();
    skipReturnFocus.current = false;
    const { item, trigger } = options;
    // A chip inside the view (the pinned item's) only switches the page;
    // focus still returns to the chip in the list that opened the view.
    if (trigger && !trigger.closest(`[${SOURCE_VIEW_ATTRIBUTE}]`)) {
      returnFocus.current = trigger;
    }
    setState((previous) => ({
      page,
      item: item === undefined ? (previous?.item ?? null) : item,
      seq: (previous?.seq ?? 0) + 1,
    }));
  }, []);

  const close = useCallback((options?: CloseSourceOptions) => {
    skipReturnFocus.current = options?.returnFocus === false;
    setState(null);
  }, []);
  // The view's own ways out ("Lukk", Esc, the mobile Sheet): focus returns.
  const dismiss = useCallback(() => close(), [close]);

  const setPage = useCallback((page: number) => {
    setState((previous) => (previous ? { ...previous, page } : previous));
  }, []);

  const restoreFocus = useCallback(() => {
    if (skipReturnFocus.current) return;
    const target = returnFocus.current;
    if (target && target.isConnected) target.focus();
  }, []);

  // Back to the chip once the view has closed (the list is visible again).
  useEffect(() => {
    if (state) {
      wasOpen.current = true;
    } else if (wasOpen.current) {
      wasOpen.current = false;
      restoreFocus();
    }
  }, [state, restoreFocus]);

  // Esc closes the view wherever focus is, while it is open. An Esc another
  // layer already handled (Radix DismissableLayer: an open menu, the mobile
  // Sheet itself) or one that ends an IME composition is not ours: one Esc
  // closes one level.
  const isOpen = state !== null;
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      dismiss();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, dismiss]);

  const controls = useMemo<SourceViewControls>(() => ({ open, close }), [open, close]);
  const desktopOpen = state !== null && isDesktop;

  // Story 3.4: reported before paint, so the rest of the page is hidden in
  // the same frame the split view appears in (and shown again on close).
  useLayoutEffect(() => {
    if (!desktopOpen) return;
    const report = desktopOpenChange.current;
    report?.(true);
    return () => report?.(false);
  }, [desktopOpen]);

  return (
    <SourceViewContext.Provider value={controls}>
      {/* The class, not only the attribute: .flex would beat [hidden]. */}
      <div className={desktopOpen ? "hidden" : "flex flex-1 flex-col"} hidden={desktopOpen}>
        {children}
      </div>
      {state && isDesktop && (
        <div
          {...{ [SOURCE_VIEW_ATTRIBUTE]: "" }}
          className="h-[calc(100svh-4rem-1px)] w-full"
        >
          {title && (
            <h1 id={titleId} className="sr-only">
              {title}
            </h1>
          )}
          <ResizablePanelGroup direction="horizontal">
            <ResizablePanel defaultSize={50} minSize={30}>
              <section
                aria-labelledby={title ? titleId : undefined}
                className="h-full overflow-auto p-6"
              >
                <div className="mx-auto flex max-w-3xl flex-col gap-4">{state.item}</div>
              </section>
            </ResizablePanel>
            <ResizableHandle withHandle aria-label={SOURCE_VIEW_TEXT.resizeHandle} />
            <ResizablePanel defaultSize={50} minSize={30}>
              <SourcePane
                document={document}
                page={state.page}
                seq={state.seq}
                onPageChange={setPage}
                onClose={dismiss}
              />
            </ResizablePanel>
          </ResizablePanelGroup>
        </div>
      )}
      {!isDesktop && (
        <Sheet open={state !== null} onOpenChange={(next) => !next && dismiss()}>
          {state && (
            <SheetContent
              side="bottom"
              {...{ [SOURCE_VIEW_ATTRIBUTE]: "" }}
              aria-describedby={undefined}
              // The stock X (English "Close") is replaced by the header's "Lukk".
              className="flex h-svh flex-col gap-0 p-0 [&>button:first-child]:hidden"
              onOpenAutoFocus={(event) => event.preventDefault()}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                restoreFocus();
              }}
            >
              <PinnedItem item={state.item} />
              <SourcePane
                document={document}
                page={state.page}
                seq={state.seq}
                onPageChange={setPage}
                onClose={dismiss}
                inSheet
              />
            </SheetContent>
          )}
        </Sheet>
      )}
    </SourceViewContext.Provider>
  );
}

/** Mobile: the item pinned above the page, at most 30 % high, collapsible. */
function PinnedItem({ item }: { item: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const id = useId();
  return (
    <div className="flex max-h-[30svh] shrink-0 flex-col border-b px-4 pb-3 pt-2">
      <Button
        type="button"
        variant="link"
        size="sm"
        className="self-start px-0"
        aria-expanded={!collapsed}
        aria-controls={id}
        onClick={() => setCollapsed((value) => !value)}
      >
        {collapsed ? SOURCE_VIEW_TEXT.showItem : SOURCE_VIEW_TEXT.hideItem}
      </Button>
      <div id={id} hidden={collapsed} className="min-h-0 overflow-auto">
        {item}
      </div>
    </div>
  );
}

/** The header and the page: the right column on desktop, the Sheet body on mobile. */
export function SourcePane({
  document,
  page,
  seq,
  onPageChange,
  onClose,
  inSheet = false,
}: {
  document: SourceDocument;
  page: number;
  seq: number;
  onPageChange: (page: number) => void;
  onClose: () => void;
  inSheet?: boolean;
}) {
  const kind = sourceKindOf(document);
  const total = totalPagesOf(document, page);
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  // The heading names the page region. In the Sheet it is the SheetTitle and
  // keeps the id Radix gives it (the dialog is labelled by that id).
  const [labelId, setLabelId] = useState<string | undefined>(undefined);
  const setHeading = useCallback((element: HTMLHeadingElement | null) => {
    headingRef.current = element;
    setLabelId(element?.id || undefined);
  }, []);
  // "Vis som tekst" holds for one page of one opening only (Decision 1).
  const pageKey = `${seq}:${page}`;
  const [textFor, setTextFor] = useState<string | null>(null);
  const showText = kind === "pdf" && textFor === pageKey;
  const [attempt, setAttempt] = useState(0);
  // The page reached with Forrige/Neste/←/→: its URL fetch is debounced.
  // Opening (a new seq), "Prøv igjen" and the text toggle fetch at once.
  const [navigatedTo, setNavigatedTo] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [newTabError, setNewTabError] = useState<string | null>(null);

  const focusHeading = useCallback(() => headingRef.current?.focus(), []);

  // Focus moves to "Side N av M" on every open (also a new chip while open).
  useEffect(() => {
    focusHeading();
  }, [seq, focusHeading]);

  const goTo = (target: number) => {
    if (target < 1 || target > total || target === page) return;
    setNewTabError(null);
    // A new page always starts as the PDF, also when going back (Decision 1).
    setTextFor(null);
    setNavigatedTo(`${seq}:${target}`);
    onPageChange(target);
  };

  const onHeaderKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      goTo(page - 1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      goTo(page + 1);
    }
  };

  const toggleText = () => {
    setNavigatedTo(null);
    setTextFor(showText ? null : pageKey);
  };

  const retry = () => {
    setNavigatedTo(null);
    setAttempt((value) => value + 1);
    focusHeading();
  };

  const showTextFromError = () => {
    setNavigatedTo(null);
    setTextFor(pageKey);
    focusHeading();
  };

  // Decision 6: the tab is opened synchronously in the click, before any
  // await, so popup blockers allow it; its address is set once the fresh
  // signed URL is ready. A blocked popup (null) mints no URL at all; a tab
  // the user closed before the URL arrived is left alone, silently.
  const openInNewTab = () => {
    if (opening) return;
    const tab = window.open("", "_blank");
    if (!tab) {
      setNewTabError(SOURCE_VIEW_TEXT.popupBlocked);
      return;
    }
    tab.opener = null;
    setOpening(true);
    setNewTabError(null);
    const target = page;
    createSourceSignedUrl(document.id)
      .then(
        (result) => {
          if (tab.closed) return;
          if (result.ok) {
            tab.location.href = newTabUrl(result.data.url, target);
          } else {
            tab.close();
            setNewTabError(finalError(result.error) ?? SOURCE_VIEW_TEXT.loadFailed);
          }
        },
        () => {
          if (tab.closed) return;
          tab.close();
          setNewTabError(SOURCE_VIEW_TEXT.loadFailed);
        },
      )
      .finally(() => setOpening(false));
  };

  const atFirst = page <= 1;
  const atLast = page >= total;
  const headingText = pageHeading(page, total);
  const headingClass = "mr-auto text-base font-semibold focus:outline-none";
  const contentKey = `${pageKey}:${attempt}`;
  const fetchDelay = navigatedTo === pageKey ? PAGE_CHANGE_DEBOUNCE_MS : 0;
  // The page's own language; "" (explicitly unknown) rather than inheriting nb.
  const contentLang = document.detectedLanguage ?? "";

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col" lang="nb">
      <div
        className="flex shrink-0 flex-wrap items-center gap-2 border-b p-3"
        onKeyDown={onHeaderKeyDown}
      >
        {inSheet ? (
          <SheetTitle ref={setHeading} tabIndex={-1} className={headingClass}>
            {headingText}
          </SheetTitle>
        ) : (
          <h2 ref={setHeading} id={headingId} tabIndex={-1} className={headingClass}>
            {headingText}
          </h2>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={ARIA_DISABLED_CLASS}
          aria-disabled={atFirst}
          onClick={() => goTo(page - 1)}
        >
          <ChevronLeft aria-hidden="true" />
          {SOURCE_VIEW_TEXT.previous}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={ARIA_DISABLED_CLASS}
          aria-disabled={atLast}
          onClick={() => goTo(page + 1)}
        >
          {SOURCE_VIEW_TEXT.next}
          <ChevronRight aria-hidden="true" />
        </Button>
        {kind === "pdf" && (
          <Button
            type="button"
            variant={showText ? "secondary" : "outline"}
            size="sm"
            aria-pressed={showText}
            onClick={toggleText}
          >
            {SOURCE_VIEW_TEXT.showText}
          </Button>
        )}
        {kind === "pdf" && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={ARIA_DISABLED_CLASS}
            aria-busy={opening}
            aria-disabled={opening}
            onClick={openInNewTab}
          >
            {SOURCE_VIEW_TEXT.newTab}
          </Button>
        )}
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          <X aria-hidden="true" />
          {SOURCE_VIEW_TEXT.close}
        </Button>
        {newTabError && (
          <p role="alert" className="basis-full text-sm text-muted-foreground">
            {newTabError}
          </p>
        )}
      </div>
      <div className="min-h-0 flex-1">
        {kind === "pdf" && !showText ? (
          <PdfPage
            key={contentKey}
            documentId={document.id}
            page={page}
            lang={contentLang}
            delayMs={fetchDelay}
            labelledBy={labelId}
            onRetry={retry}
            onShowText={showTextFromError}
          />
        ) : (
          <TextPage
            key={contentKey}
            documentId={document.id}
            page={page}
            lang={contentLang}
            labelledBy={labelId}
            onRetry={retry}
          />
        )}
      </div>
    </div>
  );
}

function LoadError({
  message,
  onRetry,
  onShowText,
}: {
  /** The action's message; a final one (session or Document gone) offers no retry. */
  message?: string;
  onRetry: () => void;
  onShowText?: () => void;
}) {
  const final = finalError(message);
  return (
    <div role="alert" lang="nb" className="flex flex-col items-start gap-3 p-4">
      <p>{final ?? SOURCE_VIEW_TEXT.loadFailed}</p>
      {!final && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={onRetry}>
            {SOURCE_VIEW_TEXT.retry}
          </Button>
          {onShowText && (
            <Button type="button" variant="outline" size="sm" onClick={onShowText}>
              {SOURCE_VIEW_TEXT.showText}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

type Loaded<T> =
  | { status: "loading" }
  | { status: "ready"; value: T }
  | { status: "failed"; message?: string };

/** What a load gives: the value, or a failure with the action's message. */
type LoadResult<T> = { ok: true; value: T } | { ok: false; message?: string };

/**
 * Runs `load` once per mount, after `delayMs` (fixed at mount), and ignores
 * a late answer after unmount; an unmount during the delay never loads. The
 * callers are keyed by opening, page and attempt, so every open, page change
 * and retry is a fresh mount and a fresh request.
 */
function useLoadOnMount<T>(
  load: () => Promise<LoadResult<T>>,
  delayMs = 0,
): [Loaded<T>, () => void] {
  const [state, setState] = useState<Loaded<T>>({ status: "loading" });
  const loadRef = useRef(load);
  const delayRef = useRef(delayMs);
  useEffect(() => {
    let live = true;
    const run = () => {
      loadRef.current().then(
        (result) => {
          if (!live) return;
          setState(
            result.ok
              ? { status: "ready", value: result.value }
              : { status: "failed", message: result.message },
          );
        },
        () => {
          if (live) setState({ status: "failed" });
        },
      );
    };
    const delay = delayRef.current;
    const timer = delay > 0 ? setTimeout(run, delay) : undefined;
    if (delay <= 0) run();
    return () => {
      live = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, []);
  const fail = useCallback(() => setState({ status: "failed" }), []);
  return [state, fail];
}

function PdfPage({
  documentId,
  page,
  lang,
  delayMs,
  labelledBy,
  onRetry,
  onShowText,
}: {
  documentId: string;
  page: number;
  /** The Document's language for the text layer; "" when unknown. */
  lang: string;
  /** The wait before the signed URL is fetched (page changes only). */
  delayMs: number;
  labelledBy?: string;
  onRetry: () => void;
  onShowText: () => void;
}) {
  const [url, fail] = useLoadOnMount<string>(async () => {
    const result = await createSourceSignedUrl(documentId);
    return result.ok ? { ok: true, value: result.data.url } : { ok: false, message: result.error };
  }, delayMs);
  return (
    <div
      tabIndex={0}
      role="region"
      lang={lang}
      aria-labelledby={labelledBy}
      aria-busy={url.status === "loading"}
      // A stable gutter: a classic scrollbar appearing must not narrow the
      // page, which would re-measure it and could oscillate.
      className="h-full overflow-auto bg-muted p-4 [scrollbar-gutter:stable] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {url.status === "failed" ? (
        <LoadError message={url.message} onRetry={onRetry} onShowText={onShowText} />
      ) : url.status === "loading" ? (
        <PageSkeleton />
      ) : (
        // Anything the PDF component throws (a failed chunk import, a
        // synchronous pdf.js error react-pdf does not catch) becomes this
        // view's error state, never the route's error page.
        <PdfErrorBoundary onError={fail} fallback={<PageSkeleton />}>
          <SourceViewPdf url={url.value} pageNumber={page} onError={fail} />
        </PdfErrorBoundary>
      )}
    </div>
  );
}

function TextPage({
  documentId,
  page,
  lang,
  labelledBy,
  onRetry,
}: {
  documentId: string;
  page: number;
  /** The Document's language; "" when unknown. */
  lang: string;
  labelledBy?: string;
  onRetry: () => void;
}) {
  const [text] = useLoadOnMount<string>(async () => {
    const value = await getDocumentPageText(createClient(), documentId, page);
    return value === null ? { ok: false } : { ok: true, value };
  });
  if (text.status === "failed") return <LoadError onRetry={onRetry} />;
  if (text.status === "loading") return <PageSkeleton />;
  return <SourceViewText text={text.value} lang={lang} labelledBy={labelledBy} />;
}
