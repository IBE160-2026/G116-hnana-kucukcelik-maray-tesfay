"use client";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { SourceChip } from "@/features/material";
import { isActionSessionExpired } from "@/lib/supabase/session-expired";
import { cn } from "@/lib/utils";
import { Check, CircleMinus, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { getWeakPointDetail, type WeakPointDetail } from "../detail-action";
import {
  MESSAGE_GENERIC,
  MESSAGE_SESSION_GONE,
  WEAK_POINTS_TEXT,
  WEAK_POINT_VERDICT_TEXT,
  detailFailureKind,
  type WeakPointVerdict,
} from "../messages";
import type { WeakPointView } from "../queries";
import { PointQuestion, PointReason } from "./point-question";

// The Weak Point panel (Story 3.4, Decisions 1, 2, 14): a read-only Sheet
// with the Question and the student's latest answer, as shown right after
// that answer — for multiple choice the options with the correct one and
// the student's choice marked, and the explanation; for a short answer the
// student's own answer, the feedback and the verdict, never the model
// answer (the Server Action never returns it). The same width rules as the
// source view: a side panel on >= lg, full screen below. Fetched through
// the Server Action on every opening. A failure is one message
// (role="alert") with "Lukk", plus the login link when the session is gone.
// Its source chip never opens the source view on top of the panel: it
// calls onOpenSource, and the list closes the panel first (Decision 14).
//
// Review patch (2026-11-24): the Question carries its verification badge
// and, while unverified, the reason, as in the list (B5); the student's own
// short answer gets the Output Language's lang like the other answer text,
// not an inherited nb (B4); a pointer press outside within
// DOUBLE_CLICK_GUARD_MS of opening (the second click of a double click on
// "Vis spørsmålet") does not close it (E5).
//
// Story 7.2 (Decision 7): focus moves to the panel's heading on opening
// (tabIndex -1, like "Side N av M" in the source view), no longer to "Lukk".

/**
 * A press outside the panel this soon after it opened is the rest of the
 * click that opened it, not a request to close (the usual double-click
 * interval is 500 ms).
 */
export const DOUBLE_CLICK_GUARD_MS = 500;

/** What the panel opens on: the Weak Point and its Document. */
export type DetailTarget = {
  point: WeakPointView;
  documentName: string;
  /** Increases on every opening, so each one fetches afresh. */
  seq: number;
  /** Date.now() at the opening (E5). */
  openedAt: number;
};

type Loaded =
  | { status: "loading" }
  | { status: "ready"; detail: WeakPointDetail }
  | { status: "failed"; message: string };

export function WeakPointDetailSheet({
  target,
  onClose,
  onOpenSource,
  onCloseAutoFocus,
}: {
  target: DetailTarget | null;
  onClose: () => void;
  /** A chip in the panel: the list closes the panel, then opens the page. */
  onOpenSource: (page: number) => void;
  /** Where focus goes when the panel has closed (the list decides). */
  onCloseAutoFocus: (event: Event) => void;
}) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  return (
    <Sheet open={target !== null} onOpenChange={(next) => !next && onClose()}>
      {target && (
        <SheetContent
          side="right"
          aria-describedby={undefined}
          // The stock X (English "Close") is replaced by the header's "Lukk".
          className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-none lg:w-1/2 lg:max-w-2xl [&>button:first-child]:hidden"
          onOpenAutoFocus={(event) => {
            // The heading, not the hidden stock X that comes first in the DOM.
            event.preventDefault();
            headingRef.current?.focus();
          }}
          onPointerDownOutside={(event) => {
            if (Date.now() - target.openedAt < DOUBLE_CLICK_GUARD_MS) event.preventDefault();
          }}
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <div lang="nb" className="flex shrink-0 items-center gap-2 border-b p-3">
            <SheetTitle ref={headingRef} tabIndex={-1} className="mr-auto text-base font-semibold focus:outline-none">
              {WEAK_POINTS_TEXT.panelTitle}
            </SheetTitle>
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              <X aria-hidden="true" />
              {WEAK_POINTS_TEXT.close}
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-4">
            <DetailBody
              key={`${target.point.questionId}:${target.seq}`}
              target={target}
              onClose={onClose}
              onOpenSource={onOpenSource}
            />
          </div>
        </SheetContent>
      )}
    </Sheet>
  );
}

function DetailBody({
  target,
  onClose,
  onOpenSource,
}: {
  target: DetailTarget;
  onClose: () => void;
  onOpenSource: (page: number) => void;
}) {
  const { point } = target;
  const [state, setState] = useState<Loaded>({ status: "loading" });

  useEffect(() => {
    let live = true;
    getWeakPointDetail(point.questionId).then(
      (result) => {
        if (!live) return;
        setState(
          result.ok
            ? { status: "ready", detail: result.data }
            : { status: "failed", message: result.error },
        );
      },
      (error: unknown) => {
        if (!live) return;
        setState({
          status: "failed",
          message: isActionSessionExpired(error) ? MESSAGE_SESSION_GONE : MESSAGE_GENERIC,
        });
      },
    );
    return () => {
      live = false;
    };
  }, [point.questionId]);

  if (state.status === "loading") {
    return (
      <p lang="nb" aria-busy="true" className="text-muted-foreground">
        {WEAK_POINTS_TEXT.loading}
      </p>
    );
  }
  if (state.status === "failed") {
    const kind = detailFailureKind(state.message);
    return (
      <div lang="nb" className="flex flex-col items-start gap-3">
        <p role="alert">{state.message}</p>
        <div className="flex flex-wrap gap-2">
          {kind === "login" && (
            <Button asChild variant="outline">
              <Link href="/auth/login">{WEAK_POINTS_TEXT.login}</Link>
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onClose}>
            {WEAK_POINTS_TEXT.close}
          </Button>
        </div>
      </div>
    );
  }

  const { detail } = state;
  return (
    <div className="flex flex-col gap-4" data-weak-point-detail="">
      <PointQuestion point={point} text={detail.question} />
      <p lang="nb" className="text-sm">
        <span className="text-muted-foreground">{WEAK_POINTS_TEXT.latestVerdict}</span>{" "}
        <span className="inline-flex items-center gap-1 align-middle font-semibold" data-verdict={detail.verdict}>
          <VerdictIcon verdict={detail.verdict} />
          {WEAK_POINT_VERDICT_TEXT[detail.verdict]}
        </span>
      </p>
      {detail.type === "multiple_choice" ? (
        <>
          <ul className="flex flex-col gap-1.5">
            {detail.options.map((option, index) => {
              const isCorrect = index === detail.correctOption;
              const isChosen = index === detail.chosenOption;
              return (
                <li
                  key={index}
                  className={cn(
                    "flex items-start justify-between gap-3 rounded-md border bg-background px-3 py-2 text-sm",
                    isCorrect && "border-foreground",
                  )}
                >
                  <span lang={point.lang}>{option}</span>
                  {(isCorrect || isChosen) && (
                    <span lang="nb" className="flex shrink-0 flex-col items-end text-xs font-semibold">
                      {isCorrect && <span data-mark="correct">{WEAK_POINTS_TEXT.correctMark}</span>}
                      {isChosen && <span data-mark="chosen">{WEAK_POINTS_TEXT.yourMark}</span>}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {detail.explanation && <p lang={point.lang}>{detail.explanation}</p>}
        </>
      ) : (
        <>
          <div className="flex flex-col gap-1 text-sm">
            <p lang="nb" className="font-semibold">
              {WEAK_POINTS_TEXT.yourAnswer}
            </p>
            <p
              className="whitespace-pre-wrap rounded-md border bg-background px-3 py-2"
              lang={point.lang}
              data-answer-text=""
            >
              {detail.answerText}
            </p>
          </div>
          {detail.feedback && (
            <div className="flex flex-col gap-1 text-sm">
              <p lang="nb" className="font-semibold">
                {WEAK_POINTS_TEXT.feedback}
              </p>
              <p lang={point.lang} data-ai-feedback="">
                {detail.feedback}
              </p>
            </div>
          )}
        </>
      )}
      <PointReason point={point} />
      <SourceChip
        sourcePages={point.sourcePages}
        documentName={target.documentName}
        onOpen={(page) => onOpenSource(page)}
      />
    </div>
  );
}

/**
 * The verdict's icon, the same lucide icons as the quiz's answer feedback
 * (Check, CircleMinus, X; UX-DR14), decorative next to the verdict text
 * (Polering 3, Impeccable D21). Never a colour alone.
 */
const VERDICT_ICONS = {
  correct: Check,
  partly_correct: CircleMinus,
  incorrect: X,
} as const;

function VerdictIcon({ verdict }: { verdict: WeakPointVerdict }) {
  const Icon = VERDICT_ICONS[verdict];
  return <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />;
}
