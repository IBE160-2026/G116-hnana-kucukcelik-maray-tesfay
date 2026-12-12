"use client";

import { Button } from "@/components/ui/button";
import {
  ItemSourceChip,
  SourceViewProvider,
  itemCardClass,
  useSourceView,
  type SourceViewControls,
} from "@/features/material";
// Story 5.2: the button's own module (a client component and its Server
// Action), not the features/quiz index, which also carries server-only reads.
import { StartWeakPointsQuizButton } from "@/features/quiz/start-weak-points-quiz-button";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { EMPTY_WEAK_POINTS, WEAK_POINTS_TEXT, weakPointsHeading } from "../messages";
import type { WeakPointGroup, WeakPointView, WeakPointsData } from "../queries";
import { useCoursePageFrame } from "./course-page-frame";
import { PointQuestion, PointReason } from "./point-question";
import { WeakPointDetailSheet, type DetailTarget } from "./weak-point-detail-sheet";

// The Course's Weak Points on the Course page (Story 3.4, FR26, UX-DR5),
// right under "Last opp" and above the Documents (Decision 15). N = 0 shows
// no heading and no groups: since Story 5.2 (decision 13) only the
// aria-disabled "Øv på svake punkter" with «Ingen svake punkter akkurat nå.
// Bra jobba!» once next to it (see below); otherwise the heading
// "N svake punkter" / "1 svakt punkt" with "Øv på svake punkter" next to
// it, and one group per Document (sorted by
// the query), each in its own SourceViewProvider since the provider takes
// one Document (Decision 14). Every Weak Point shows its Question, the
// verification badge and, when unverified, the reason (Decision 13), the
// source chip with the Document name before the page (Decision 5) and
// "Vis spørsmålet", which opens the read-only panel. The panel and a source
// view are never open together, both ways (Decision 14, I/O 6–7): a chip in
// the panel closes the panel, then opens the page; "Vis spørsmålet" (also
// on the copy pinned next to an open page) closes every source view, then
// opens the panel. No Realtime: the list follows navigation and reloads
// (Decision 6).
//
// Review patch (2026-11-24): only one source view at a time — opening any
// group's view (a chip in the list, in the panel or on the pinned copy)
// first closes every other group's view (B2/E2). While a group's desktop
// split view is open, the list hides its heading and the other groups and
// tells the Course page's frame, which hides the rest of the page and gives
// the view the full width, as on the material pages (B3/E3/V10); mobile
// (the Sheet) is unchanged. The source text gets the Document's own
// detected language (B4). The panel and the pinned copy show the badge and
// the reason too, and the pinned copy is named by the page's title (B5).
// "Vis spørsmålet" ignores a second click while the panel is open, so a
// double click fires one Server Action and does not close the panel (E5).
//
// Story 5.2 (FR27, spec 5.2 decision 13; supersedes the empty state above):
// "Øv på svake punkter" (StartWeakPointsQuizButton) stands next to the
// "N svake punkter" heading, above the groups, and is hidden with the
// heading while a desktop source view is open. With 0 Weak Points there is
// still no heading: the button is shown aria-disabled, described
// (aria-describedby) by «Ingen svake punkter akkurat nå. Bra jobba!» next to
// it — the text is shown once, there and nowhere else (the list's own
// empty-state paragraph from Story 3.4 is gone). That empty block carries
// no data-weak-points attribute (there is no list).

export function WeakPointsList({
  courseId,
  data,
  pageCounts = {},
  detectedLanguages = {},
  title,
}: {
  /** The Course whose Weak Points these are: "Øv på svake punkter" starts its quiz (Story 5.2). */
  courseId: string;
  data: WeakPointsData;
  /** documents.page_count by Document id, for "Side N av M" in the source view. */
  pageCounts?: Readonly<Record<string, number | null>>;
  /** documents.detected_language by Document id: the source text's lang. */
  detectedLanguages?: Readonly<Record<string, string | null>>;
  /**
   * The page's title (the Course name, its h1). The h1 is hidden while a
   * desktop source view is open, so the view repeats it as a visually hidden
   * h1 that also names the pinned copy's region (as on the material pages).
   */
  title?: string;
}) {
  const headingId = useId();
  const emptyId = useId();
  const [target, setTarget] = useState<(DetailTarget & { documentId: string }) | null>(null);
  // The group whose desktop split view is open, if any (B3).
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const frame = useCoursePageFrame();
  const views = useRef(new Map<string, SourceViewControls>());
  const openButtons = useRef(new Map<string, HTMLButtonElement>());
  // Set when the panel closes for a source chip: the view takes focus then.
  const toSource = useRef(false);
  const seq = useRef(0);
  // The Weak Point of the last opening, for focus after the panel closes.
  const lastQuestion = useRef<string | null>(null);
  // E5: a ref, not `target`, so two clicks before React re-renders open the
  // panel (and call the Server Action) once; set on opening, cleared when
  // the panel closes (the same ref guard as Story 3.2's V12 and 3.3's "Svar").
  const panelOpen = useRef(false);

  const register = useCallback((documentId: string, view: SourceViewControls | null) => {
    if (view) views.current.set(documentId, view);
    else views.current.delete(documentId);
  }, []);

  const registerButton = useCallback((questionId: string, element: HTMLButtonElement | null) => {
    if (element) openButtons.current.set(questionId, element);
    else openButtons.current.delete(questionId);
  }, []);

  // B2: before a group's view opens, every other group's view closes
  // (focus stays with the view that opens). In the same render, the group
  // that opens is no longer hidden behind the old one, so its "Side N av M"
  // heading can take focus; the new view then reports itself (B3).
  const closeOtherViews = useCallback((documentId: string) => {
    for (const [id, view] of views.current) {
      if (id !== documentId) view.close({ returnFocus: false });
    }
    setOpenGroup((previous) => (previous !== null && previous !== documentId ? null : previous));
  }, []);

  const setGroupOpen = useCallback((documentId: string, open: boolean) => {
    setOpenGroup((previous) => (open ? documentId : previous === documentId ? null : previous));
  }, []);

  // B3: the Course page hides everything else while a view is open.
  const setFrameOpen = frame?.setViewOpen;
  const viewOpen = openGroup !== null;
  useLayoutEffect(() => {
    if (!viewOpen || !setFrameOpen) return;
    setFrameOpen(true);
    return () => setFrameOpen(false);
  }, [viewOpen, setFrameOpen]);

  const openDetail = useCallback(
    (documentId: string, documentName: string, point: WeakPointView) => {
      if (panelOpen.current) return;
      panelOpen.current = true;
      // Decision 14: an open source view (any group) closes first; the
      // panel takes focus, and gives it back to "Vis spørsmålet" on close.
      for (const view of views.current.values()) view.close({ returnFocus: false });
      seq.current += 1;
      lastQuestion.current = point.questionId;
      setTarget({ point, documentName, documentId, seq: seq.current, openedAt: Date.now() });
    },
    [],
  );

  const closeDetail = useCallback(() => {
    panelOpen.current = false;
    setTarget(null);
  }, []);

  const openSourceFromPanel = (page: number) => {
    if (!target) return;
    const view = views.current.get(target.documentId);
    const trigger = openButtons.current.get(target.point.questionId) ?? null;
    // Decision 14: the panel closes first, then the page opens.
    toSource.current = true;
    panelOpen.current = false;
    setTarget(null);
    const { documentId, documentName, point } = target;
    view?.open(page, {
      item: (
        <PinnedPoint point={point} onOpenDetail={() => openDetail(documentId, documentName, point)} />
      ),
      trigger,
    });
  };

  const closeAutoFocus = (event: Event) => {
    event.preventDefault();
    if (toSource.current) {
      // The source view moves focus to its "Side N av M" heading.
      toSource.current = false;
      return;
    }
    const questionId = lastQuestion.current;
    const button = questionId ? openButtons.current.get(questionId) : undefined;
    if (button && button.isConnected) button.focus();
  };

  if (data.total === 0) {
    // Story 5.2 decision 13: the unavailable button with the text once.
    return (
      <div className="flex flex-wrap items-center gap-3" data-weak-points-empty="">
        <StartWeakPointsQuizButton courseId={courseId} unavailable describedBy={emptyId} />
        <p id={emptyId} className="text-muted-foreground">
          {EMPTY_WEAK_POINTS}
        </p>
      </div>
    );
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4" data-weak-points="">
      {/* The class, not only the attribute: .flex would beat [hidden]. */}
      <div
        className={viewOpen ? "hidden" : "flex flex-wrap items-start justify-between gap-3"}
        hidden={viewOpen}
      >
        <h2 id={headingId} className="text-xl font-semibold">
          {weakPointsHeading(data.total)}
        </h2>
        <StartWeakPointsQuizButton courseId={courseId} />
      </div>
      {data.groups.map((group) => (
        <WeakPointGroupView
          key={group.documentId}
          group={group}
          hidden={viewOpen && openGroup !== group.documentId}
          pageCount={pageCounts[group.documentId] ?? null}
          detectedLanguage={detectedLanguages[group.documentId] ?? null}
          title={title}
          register={register}
          registerButton={registerButton}
          onBeforeOpen={closeOtherViews}
          onDesktopOpenChange={setGroupOpen}
          onOpenDetail={openDetail}
        />
      ))}
      <WeakPointDetailSheet
        target={target}
        onClose={closeDetail}
        onOpenSource={openSourceFromPanel}
        onCloseAutoFocus={closeAutoFocus}
      />
    </section>
  );
}

function WeakPointGroupView({
  group,
  hidden,
  pageCount,
  detectedLanguage,
  title,
  register,
  registerButton,
  onBeforeOpen,
  onDesktopOpenChange,
  onOpenDetail,
}: {
  group: WeakPointGroup;
  /** Another group's desktop source view is open (B3). */
  hidden: boolean;
  pageCount: number | null;
  detectedLanguage: string | null;
  title?: string;
  register: (documentId: string, view: SourceViewControls | null) => void;
  registerButton: (questionId: string, element: HTMLButtonElement | null) => void;
  onBeforeOpen: (documentId: string) => void;
  onDesktopOpenChange: (documentId: string, open: boolean) => void;
  onOpenDetail: (documentId: string, documentName: string, point: WeakPointView) => void;
}) {
  const groupHeadingId = useId();
  const { documentId } = group;
  const beforeOpen = useCallback(() => onBeforeOpen(documentId), [onBeforeOpen, documentId]);
  const desktopOpenChange = useCallback(
    (open: boolean) => onDesktopOpenChange(documentId, open),
    [onDesktopOpenChange, documentId],
  );
  return (
    <section
      aria-labelledby={groupHeadingId}
      // The class, not only the attribute: .flex would beat [hidden].
      className={hidden ? "hidden" : "flex flex-col gap-3"}
      hidden={hidden}
      data-document-id={documentId}
    >
      <SourceViewProvider
        document={{
          id: documentId,
          fileName: group.fileName,
          pageCount,
          detectedLanguage,
        }}
        title={title}
        onBeforeOpen={beforeOpen}
        onDesktopOpenChange={desktopOpenChange}
      >
        <ViewBridge documentId={documentId} register={register} />
        <h3 id={groupHeadingId} className="break-words font-medium">
          {group.fileName}
        </h3>
        <ul className="flex flex-col gap-3">
          {group.points.map((point) => (
            <WeakPointItem
              key={point.questionId}
              point={point}
              documentName={group.fileName}
              registerButton={registerButton}
              onOpenDetail={() => onOpenDetail(documentId, group.fileName, point)}
            />
          ))}
        </ul>
      </SourceViewProvider>
    </section>
  );
}

/** Hands the group's source view controls to the list (Decision 14). */
function ViewBridge({
  documentId,
  register,
}: {
  documentId: string;
  register: (documentId: string, view: SourceViewControls | null) => void;
}) {
  const view = useSourceView();
  useEffect(() => {
    register(documentId, view);
    return () => register(documentId, null);
  }, [documentId, view, register]);
  return null;
}

function WeakPointItem({
  point,
  documentName,
  registerButton,
  onOpenDetail,
}: {
  point: WeakPointView;
  documentName: string;
  registerButton: (questionId: string, element: HTMLButtonElement | null) => void;
  onOpenDetail: () => void;
}) {
  const textId = useId();
  const unverified = point.verificationStatus === "unverified";
  return (
    <li className={itemCardClass(unverified, "flex flex-col gap-3")} data-question-id={point.questionId}>
      <PointQuestion point={point} textId={textId} />
      <PointReason point={point} />
      <ItemSourceChip
        sourcePages={point.sourcePages}
        documentName={documentName}
        item={<PinnedPoint point={point} onOpenDetail={onOpenDetail} />}
      />
      <Button
        ref={(element) => registerButton(point.questionId, element)}
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        aria-describedby={textId}
        onClick={onOpenDetail}
      >
        {WEAK_POINTS_TEXT.open}
      </Button>
    </li>
  );
}

/**
 * The copy pinned next to the source page: the Question with its badge and
 * reason (B5) and "Vis spørsmålet", which closes the view and opens the
 * panel (I/O 7).
 */
function PinnedPoint({ point, onOpenDetail }: { point: WeakPointView; onOpenDetail: () => void }) {
  const unverified = point.verificationStatus === "unverified";
  return (
    <div className={itemCardClass(unverified, "flex flex-col gap-3")} data-pinned-point="">
      <PointQuestion point={point} />
      <PointReason point={point} />
      <Button type="button" variant="outline" size="sm" className="self-start" onClick={onOpenDetail}>
        {WEAK_POINTS_TEXT.open}
      </Button>
    </div>
  );
}
