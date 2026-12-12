"use client";

import { Button } from "@/components/ui/button";
import type { FlashcardView } from "@/features/generation";
import {
  ItemSourceChip,
  SourceViewProvider,
  UnverifiedReason,
  VerificationBadge,
  itemCardClass,
  type SourceDocument,
} from "@/features/material";
import { isActionSessionExpired } from "@/lib/supabase/session-expired";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from "react";
import { markFlashcard, type MarkResult } from "./mark-actions";
import {
  MESSAGE_GENERIC,
  MESSAGE_SESSION_GONE,
  REVIEW_TEXT,
  REVIEW_TITLE,
  cardHeading,
  failureKindOf,
  progressText,
} from "./messages";
import { afterMark, initialQueue, type Mark, type StoredMark } from "./queue";
import { reloadPage } from "./reload-page";

// One review session of a Document's flashcards (Story 3.1, FR20, FR21).
// One card at a time, front first; "Vis baksiden" reveals the back, then
// "Kunne den" / "Kunne den ikke" saves the mark at once (markFlashcard, the
// user-session Server Action) and only then moves the queue on: "Kunne den"
// drops the card for the rest of the session, "Kunne den ikke" brings it
// back after at most 5 other cards (queue.ts, all ordering on the client,
// AD-11). A failed save leaves the card where it is with an inline error
// (never an automatic skip) and one way on: "Prøv igjen" (same mark again)
// for a network/server failure or a save that took longer than
// SAVE_TIMEOUT_MS, "Last siden på nytt" when the card is gone (a full
// reload rebuilds the queue), a login link when the session is gone. The
// mark buttons, "Prøv igjen" and the source chip are blocked while a save
// is in flight. "Avslutt repetisjon" is always shown and waits for an
// in-flight save (at most SAVE_TIMEOUT_MS) before it navigates back to the
// flashcard list; if that save fails the page stays with the error, and a
// new click leaves. Focus moves to the card's heading on every new card;
// one polite live region (in the same place whether or not the queue is
// empty) announces the progress and the revealed back. Each card has one
// source chip (shared by front and back); the source view pins the card as
// shown. No edit button (Epic 4), no scheduling.
//
// Story 5.4 (FR20, FR21, UX-DR5, spec decisions 9–11, 13, 16, 20): an
// optional Course mode for the review of a whole Course, the same component
// (never a copy). With `course` (id and name) every card carries its own
// Document; the queue rules, the texts and the saves are the same. "Kort N"
// is the card's place in the Course's order and Y of "X av Y kort igjen" is
// every card of the Course (both already follow `cards`). The session draws
// its own frame (CourseReviewFrame, after 5.2's CourseQuizFrame): the h1
// "Repetisjon" with the Course name under it, inside one SourceViewProvider
// titled "Repetisjon" for the shown card's Document, keyed by the Document
// so it is rebuilt when the next card is from another Document; the chip
// names the Document before the page ("Kilde: name, s. N"). The polite live
// region stays outside that keyed provider, so a Document change never
// remounts it. "Avslutt repetisjon" keeps its text and its wait for an
// in-flight save, and goes to the Course page. Without `course` (the
// Document review) nothing changes: no frame (the page draws it and wraps
// the session in its one provider) and the same output.

export type ReviewCourse = { id: string; name: string };

/**
 * A card of the Course review: it always carries its own Document (review
 * E3: the type makes a Course-mode card without a Document, which would
 * lose the chip's Document name, a compile error).
 */
export type CourseReviewCard = FlashcardView & { document: SourceDocument };

/** A card as the session handles it: a Document card, or a Course card. */
type ReviewCard = FlashcardView & { document?: SourceDocument };

const COURSE_REVIEW_SECTION_CLASS = "mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-10";

const ARIA_DISABLED_CLASS = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

/** Clear the live region, then set the text, so a repeated text is announced again. */
export const ANNOUNCE_DELAY_MS = 100;

/**
 * A save not settled after this long counts as failed ("Prøv igjen"), so
 * "Avslutt repetisjon" can always finish. Server Actions have no client
 * timeout of their own; a late answer is ignored (a retry upserts again).
 */
export const SAVE_TIMEOUT_MS = 20_000;

/** `attempt` counts failures in a row, so a repeated one is announced and focused again. */
type Failure = { mark: Mark; message: string; attempt: number };

/** markFlashcard, never rejecting and settled within SAVE_TIMEOUT_MS. */
function saveMark(flashcardId: string, mark: Mark): Promise<MarkResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<MarkResult>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, error: MESSAGE_GENERIC }), SAVE_TIMEOUT_MS);
  });
  const call = markFlashcard(flashcardId, mark).catch(
    (error: unknown): MarkResult => ({
      ok: false,
      // The proxy refuses an action call without a session with a 401 the
      // Next.js client turns into this error (lib/supabase/session-expired).
      error: isActionSessionExpired(error) ? MESSAGE_SESSION_GONE : MESSAGE_GENERIC,
    }),
  );
  return Promise.race([call, timeout]).finally(() => clearTimeout(timer));
}

/**
 * A fresh session on every fresh navigation to the review (Story 5.4 prod
 * fix). With cacheComponents, Next.js keeps up to 3 visited routes hidden
 * in React <Activity> and shows them again with their client state, so
 * "Start repetisjon" after a finished round (a push to the same URL) would
 * show the old, empty queue. Keying the session on the router's
 * bfcacheId (changes on push/replace, also <Link> clicks; stays the same
 * on back/forward and router.refresh()) remounts it with a new queue from
 * the server's fresh cards and marks, and keeps the state on back/forward,
 * as node_modules/next/dist/docs/01-app/02-guides/preserving-ui-state.md
 * recommends. Same for the Document review (Story 3.1).
 */
export function ReviewSession(props: ComponentProps<typeof ReviewSessionState>) {
  const { bfcacheId } = useRouter();
  return <ReviewSessionState key={bfcacheId} {...props} />;
}

function ReviewSessionState({
  documentId,
  course,
  cards: cardsProp,
  marks,
  emptyText,
}: (
  | {
      documentId: string;
      course?: undefined;
      /** The Document's cards in position order (listFlashcards). */
      cards: FlashcardView[];
    }
  | {
      documentId?: undefined;
      /** Story 5.4: the Course mode (the review of a whole Course). */
      course: ReviewCourse;
      /** Every card of the Course in the Course's order, each with its Document. */
      cards: CourseReviewCard[];
    }
) & {
  /** The stored marks of these cards. */
  marks: StoredMark[];
  /** Shown instead of a queue when there are no cards. */
  emptyText: string;
}) {
  const cards: ReviewCard[] = cardsProp;
  const router = useRouter();
  const listHref = course ? `/courses/${course.id}` : `/documents/${documentId}/flashcards`;
  const byId = useMemo(
    () => new Map(cards.map((card, index) => [card.id, { card, number: index + 1 }])),
    [cards],
  );
  const [queue, setQueue] = useState<string[]>(() =>
    initialQueue(
      cards.map((card) => card.id),
      marks,
    ),
  );
  const [revealed, setRevealed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [exiting, setExiting] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  // Increases on every new card (also the same card coming straight back),
  // so focus moves to its heading each time.
  const [turn, setTurn] = useState(0);
  const inFlight = useRef<Promise<MarkResult> | null>(null);
  // A ref, not state: two quick clicks on "Avslutt repetisjon" must not
  // both pass before a re-render.
  const exitingRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const doneRef = useRef<HTMLParagraphElement | null>(null);
  const backRef = useRef<HTMLElement | null>(null);
  const failureActionRef = useRef<HTMLElement | null>(null);
  const errorId = useId();

  // The exit guard is reset when the page is hidden (a navigation away,
  // which Activity turns into a hide, not an unmount), so a session shown
  // again by back/forward can still be left with "Avslutt repetisjon".
  // useLayoutEffect, so the cleanup runs before the page is hidden.
  useLayoutEffect(
    () => () => {
      exitingRef.current = false;
      setExiting(false);
    },
    [],
  );

  // Clear the live region, then set the text a moment later, so the same
  // text twice in a row ("1 av 3 kort igjen" after missing the last card)
  // is announced again (same pattern as the generation progress).
  const announceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const announce = useCallback((text: string) => {
    clearTimeout(announceTimer.current);
    setAnnouncement("");
    announceTimer.current = setTimeout(() => setAnnouncement(text), ANNOUNCE_DELAY_MS);
  }, []);
  useEffect(() => () => clearTimeout(announceTimer.current), []);

  const current = queue.length > 0 ? byId.get(queue[0]) : undefined;

  useEffect(() => {
    (headingRef.current ?? doneRef.current)?.focus();
  }, [turn]);

  // After a repeated failure, focus goes to its action ("Prøv igjen", or
  // the button/link that replaced it), so a keyboard user is not lost.
  const failureAttempt = failure?.attempt ?? 0;
  useEffect(() => {
    if (failureAttempt > 1) failureActionRef.current?.focus();
  }, [failureAttempt]);

  const leave = useCallback(() => router.push(listHref), [router, listHref]);

  const reveal = useCallback(() => {
    setRevealed(true);
    announce(REVIEW_TEXT.backShown);
  }, [announce]);

  // The "Vis baksiden" button is gone once the back is shown; focus moves
  // to the back, so it is not lost.
  useEffect(() => {
    if (revealed) backRef.current?.focus();
  }, [revealed]);

  const save = useCallback(
    async (mark: Mark) => {
      if (!current || inFlight.current) return;
      const flashcardId = current.card.id;
      setSaving(true);
      // A shown failure stays (with "Prøv igjen" aria-disabled) until this
      // attempt is settled, so the focused retry button is not unmounted.
      const request = saveMark(flashcardId, mark);
      inFlight.current = request;
      const result = await request;
      inFlight.current = null;
      setSaving(false);
      if (!result.ok) {
        setFailure((previous) => ({
          mark,
          message: result.error,
          attempt: (previous?.attempt ?? 0) + 1,
        }));
        return;
      }
      setFailure(null);
      const next = afterMark(queue, mark);
      setQueue(next);
      setRevealed(false);
      setTurn((value) => value + 1);
      announce(
        next.length > 0 ? progressText(next.length, cards.length) : REVIEW_TEXT.queueEmpty,
      );
    },
    [current, queue, cards.length, announce],
  );

  const exit = useCallback(async () => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    const pending = inFlight.current;
    if (!pending) {
      leave();
      return;
    }
    setExiting(true);
    const result = await pending;
    if (result.ok) {
      leave();
      return;
    }
    // A failed save keeps the page with its error; a new click on
    // "Avslutt repetisjon" then leaves.
    exitingRef.current = false;
    setExiting(false);
  }, [leave]);

  // While a save is in flight the source view must not pin the card the
  // queue is about to move away from: the chip is inert and a click on it
  // is stopped before it reaches the chip (ItemSourceChip is reused as is).
  const blockWhileSaving = useCallback((event: MouseEvent) => {
    if (inFlight.current) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, []);

  const exitButton = (
    <Button
      type="button"
      variant="outline"
      className={`self-start ${ARIA_DISABLED_CLASS}`}
      aria-disabled={exiting || undefined}
      onClick={exit}
    >
      {REVIEW_TEXT.exit}
    </Button>
  );

  const liveRegion = (
    <p aria-live="polite" className="sr-only">
      {announcement}
    </p>
  );

  // The live region and "Avslutt repetisjon" stay in the same place in
  // every state, so the region is not remounted when the queue empties.
  // Story 5.4: in Course mode the column is drawn inside CourseReviewFrame
  // (keyed by the shown card's Document) and the live region is its
  // sibling, outside the keyed provider, so it is never remounted.
  const frame = (body: ReactNode) =>
    course ? (
      <>
        <CourseReviewFrame document={current?.card.document ?? null} courseName={course.name}>
          <div className="flex flex-col gap-4">
            {body}
            {exitButton}
          </div>
        </CourseReviewFrame>
        {liveRegion}
      </>
    ) : (
      <div className="flex flex-col gap-4">
        {body}
        {exitButton}
        {liveRegion}
      </div>
    );

  if (cards.length === 0) {
    return frame(<p className="text-muted-foreground">{emptyText}</p>);
  }

  if (!current) {
    return frame(
      <p ref={doneRef} tabIndex={-1} className="focus:outline-none">
        {REVIEW_TEXT.queueEmpty}
      </p>,
    );
  }

  const { card, number } = current;
  // Story 5.4: the chip names the card's Document in Course mode (UX-DR5).
  const documentName = card.document?.fileName;
  const cardClass = itemCardClass(card.verificationStatus === "unverified");
  const pinned = (
    <div className={cardClass}>
      <CardFaces
        card={card}
        heading={<h2 className="text-base font-semibold">{cardHeading(number)}</h2>}
        revealed={revealed}
        chip={<ItemSourceChip sourcePages={card.sourcePages} documentName={documentName} />}
      />
    </div>
  );

  let failureAction: ReactNode = null;
  if (failure) {
    const kind = failureKindOf(failure.message);
    if (kind === "reload") {
      failureAction = (
        <Button
          ref={failureActionRef as Ref<HTMLButtonElement>}
          type="button"
          variant="outline"
          onClick={reloadPage}
        >
          {REVIEW_TEXT.reload}
        </Button>
      );
    } else if (kind === "login") {
      failureAction = (
        <Button asChild variant="outline">
          <Link ref={failureActionRef as Ref<HTMLAnchorElement>} href="/auth/login">
            {REVIEW_TEXT.login}
          </Link>
        </Button>
      );
    } else {
      const retryMark = failure.mark;
      failureAction = (
        <Button
          ref={failureActionRef as Ref<HTMLButtonElement>}
          type="button"
          variant="outline"
          className={ARIA_DISABLED_CLASS}
          aria-disabled={saving || undefined}
          onClick={() => save(retryMark)}
        >
          {REVIEW_TEXT.retry}
        </Button>
      );
    }
  }

  return frame(
    <>
      <p className="text-sm text-muted-foreground">
        {progressText(queue.length, cards.length)}
      </p>
      <div className={cardClass}>
        <CardFaces
          card={card}
          heading={
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="text-base font-semibold focus:outline-none"
            >
              {cardHeading(number)}
            </h2>
          }
          revealed={revealed}
          backRef={backRef}
          chip={
            <div
              data-review-chip=""
              inert={saving || undefined}
              onClickCapture={blockWhileSaving}
            >
              <ItemSourceChip
                sourcePages={card.sourcePages}
                documentName={documentName}
                item={pinned}
              />
            </div>
          }
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!revealed ? (
          <Button type="button" onClick={reveal}>
            {REVIEW_TEXT.reveal}
          </Button>
        ) : (
          <>
            <Button
              type="button"
              className={ARIA_DISABLED_CLASS}
              aria-disabled={saving || undefined}
              aria-describedby={failure ? errorId : undefined}
              onClick={() => save("knew")}
            >
              {REVIEW_TEXT.knew}
            </Button>
            <Button
              type="button"
              variant="secondary"
              className={ARIA_DISABLED_CLASS}
              aria-disabled={saving || undefined}
              aria-describedby={failure ? errorId : undefined}
              onClick={() => save("did_not_know")}
            >
              {REVIEW_TEXT.didNotKnow}
            </Button>
          </>
        )}
        {saving && (
          <span className="text-sm text-muted-foreground">{REVIEW_TEXT.saving}</span>
        )}
      </div>
      {failure && (
        <div className="flex flex-col items-start gap-2">
          {/* Remounted on each failure, so a repeated message is announced again. */}
          <p key={failure.attempt} id={errorId} role="alert" className="text-sm text-destructive-text">
            {failure.message}
          </p>
          {failureAction}
        </div>
      )}
    </>,
  );
}

/**
 * Story 5.4: the Course review's frame (after 5.2's CourseQuizFrame): the
 * h1 "Repetisjon" with the Course name under it, inside one
 * SourceViewProvider titled "Repetisjon" for the shown card's Document,
 * keyed by the Document (rebuilt on a Document change). Without a card
 * shown (no cards, or the queue is empty) only the column.
 */
function CourseReviewFrame({
  document,
  courseName,
  children,
}: {
  document: SourceDocument | null;
  courseName: string;
  children: ReactNode;
}) {
  const column = (
    <section className={COURSE_REVIEW_SECTION_CLASS}>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">{REVIEW_TITLE}</h1>
        <p className="break-words text-sm text-muted-foreground">{courseName}</p>
      </div>
      {children}
    </section>
  );
  if (!document) return column;
  return (
    <SourceViewProvider key={document.id} document={document} title={REVIEW_TITLE}>
      {column}
    </SourceViewProvider>
  );
}

/**
 * The card as shown: its heading, the front with the verification badge,
 * the back (once revealed) with the badge again, the UX-DR4 reason line and
 * one source chip for both sides. Card text carries the job's `lang`.
 */
function CardFaces({
  card,
  heading,
  revealed,
  backRef,
  chip,
}: {
  card: FlashcardView;
  heading: ReactNode;
  revealed: boolean;
  backRef?: Ref<HTMLElement>;
  chip: ReactNode;
}) {
  const unverified = card.verificationStatus === "unverified";
  const badge = (
    <VerificationBadge
      status={card.verificationStatus}
      jobEnded={card.jobEnded}
      editedByUser={card.editedByUser}
    />
  );
  return (
    <article className="flex flex-col gap-3">
      {heading}
      <section className="flex items-start justify-between gap-3" aria-label={REVIEW_TEXT.front}>
        <div>
          <p className="text-xs uppercase text-muted-foreground">{REVIEW_TEXT.front}</p>
          <p className="font-medium" lang={card.lang}>
            {card.front}
          </p>
        </div>
        {badge}
      </section>
      {revealed && (
        <section
          ref={backRef}
          tabIndex={backRef ? -1 : undefined}
          className="flex items-start justify-between gap-3 focus:outline-none"
          aria-label={REVIEW_TEXT.back}
        >
          <div>
            <p className="text-xs uppercase text-muted-foreground">{REVIEW_TEXT.back}</p>
            <p lang={card.lang}>{card.back}</p>
          </div>
          {badge}
        </section>
      )}
      {unverified && card.unverifiedReason && (
        <UnverifiedReason reason={card.unverifiedReason} lang={card.lang} />
      )}
      {chip}
    </article>
  );
}
