"use client";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import type { QuizQuestionDocument, QuizQuestionView } from "@/features/generation";
import {
  ItemSourceChip,
  SourceViewProvider,
  UnverifiedReason,
  VerificationBadge,
  itemCardClass,
} from "@/features/material";
import { cn } from "@/lib/utils";
import { isActionSessionExpired } from "@/lib/supabase/session-expired";
import { Check, CircleMinus, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { answerQuestion, type AnswerData } from "./answer-action";
import { ANSWER_MAX_LENGTH } from "./cap";
import { formatScore } from "./format-score";
import {
  EMPTY_QUIZ,
  MESSAGE_FEEDBACK_CAPPED,
  MESSAGE_GENERIC,
  MESSAGE_COURSE_QUIZ_GONE,
  MESSAGE_QUIZ_GONE,
  MESSAGE_SESSION_GONE,
  QUIZ_TEXT,
  VERDICT_TEXT,
  WEAK_POINTS_QUIZ_TITLE,
  failureKindOf,
  questionHeading,
  type Verdict,
} from "./messages";
import { firstUnanswered, questionNumber } from "./order";
import { reloadPage } from "./reload-page";
import { submitShortAnswer } from "./short-answer-action";
import type { ShortAnswerData } from "./short-answer-result";
import { skipQuestion } from "./skip-action";
import { StartWeakPointsQuizButton } from "./start-weak-points-quiz-button";
import { WeakPointTrend } from "./weak-point-trend";

// One quiz attempt of a Document's Questions, multiple choice and short
// answer in one list (Story 3.2, FR22, FR23, UX-DR13–UX-DR15; Story 3.3,
// FR24). One Question at a time under "Spørsmål N av M" (N and M among the
// Document's Questions of both types, in position order).
// Multiple choice: the options are a RadioGroup labelled by the Question
// text; keys 1–4 select an option only while focus is inside the group and
// no modifier key is held (Decision 10), and there is no global Enter
// handler. "Svar" sends only the chosen option (answerQuestion, the
// user-session Server Action around the answer_question RPC).
// Short answer (Story 3.3): a Textarea with a Label (maxLength 4000);
// Ctrl+Enter inside it submits (the only Enter handling). "Svar" is
// aria-disabled while the text is empty or blank and sends only the text
// (submitShortAnswer: the server evaluates it with Claude and stores it);
// while it is in flight "Svar" shows "Vurderer svaret ditt …" and the
// Textarea is readOnly. A failed evaluation (retry) or the day's feedback
// cap (capped) shows the message inline and offers "Hopp over"
// (skipQuestion), never before such a failure (Decision 4). Once the cap is
// reached it holds for the rest of the session: every later short answer
// shows the cap message and "Hopp over" at once with "Svar" aria-disabled
// (I/O 31); multiple choice is not affected. A skip moves on without
// feedback (or to the score screen); a skip answered with the stored answer
// (alreadyAnswered: an answer that timed out was stored anyway) shows that
// stored feedback instead (I/O 18).
// Both types: while an answer is in flight "Svar" is aria-disabled, a ref
// guards against double clicks, a line appears after SLOW_AFTER_MS and the
// call counts as failed after ANSWER_TIMEOUT_MS (a retry is safe: the RPCs
// are idempotent). A failure shows the message inline (role="alert"), keeps
// the choice or the text and focus where it was, and offers one way on:
// "Svar" again (retry), "Last siden på nytt" (reload: Question or attempt
// gone) or a login link (login: session gone); for reload and login "Svar"
// is aria-disabled, so the action next to the message is the only way on.
// A timed-out answer is a retry that also offers "Last siden på nytt"
// (Standardvalg "Tidsavbrudd (20 s)"): Next.js sends Server Actions one at a
// time, so a new "Svar" can queue behind the call that hangs, and a reload
// resets that queue.
// The feedback (AnswerFeedback) replaces the input: the verdict as icon and
// text (no green or red; CircleMinus for "Delvis riktig"), for multiple
// choice the options marked "✓ Riktig svar" / "Ditt svar" and the
// explanation, for a short answer the AI's feedback (never the model
// answer), then the unverified reason and the source chip, all from the
// RPC's answer only. Focus moves to the "Spørsmål N av M" heading on every
// Question (also the first), to the verdict heading on feedback ("Neste" is
// the last tab stop in it) and to the score heading on the score screen. No
// live region. A reload rebuilds the attempt from the database: answered
// and skipped Questions are handled, a finished attempt shows its stored
// score, with "Ingen spørsmål ble besvart i dette forsøket." when every
// Question was skipped (total 0, I/O 32). Coming back to the attempt
// through the browser history (the route kept hidden by Activity, remounted
// from the client cache, or restored from the browser's bfcache) refreshes
// the server data once while no score is shown, so an attempt finished
// meanwhile shows its score (I/O 23). An answer's unverified reason shows
// the Question as unverified even if it was not at load (grounding ended
// mid-quiz). An empty list shows only "Ingen spørsmål ennå."; every local
// Question handled without a finished attempt shows the reload-class
// message.
//
// Story 5.2 (FR27, spec decisions 2, 7, 8): the same session runs a
// weak-points quiz when `documentId` is null. Its Questions come from the
// attempt's snapshot in position order (firstUnanswered and "Spørsmål N av
// M" work on that list unchanged) and each carries its own Document. Then
// the session draws its own frame (CourseQuizFrame): the h1 "Øv på svake
// punkter" with the Course name under it, inside one SourceViewProvider for
// the Document of the Question shown (keyed by the Document, as Story 3.4
// has one provider per Document), so a source chip opens that Document;
// the chip shows the Document name before the pages (UX-DR5); the way back
// is "Tilbake til kurset" where the Document quiz shows "Tilbake til
// dokumentet"; the score screen is the generic one. Every snapshot Question
// handled without a finished attempt, or an empty snapshot (Questions
// deleted since the start), shows MESSAGE_COURSE_QUIZ_GONE with only
// "Tilbake til kurset" (review H2: a reload never brings new Questions into
// a snapshot), not "Ingen spørsmål ennå.". With a `documentId` nothing changes: no frame (the
// page draws it and wraps it in its one provider) and the same output.
//
// Story 5.3 (FR25, UX-DR15, spec decisions 2, 3, 5, 8, 13–15): the score
// screen of both quiz types shows, in this order, the score (unchanged,
// also the 0-of-0 text), "Quizen er ferdig.", the trend "Svake punkter:
// X → Y" (X: the previous finished attempt's stored count in the Course,
// from the server; Y: this attempt's; only when X is known, so never for
// the first finished attempt), "Øv på svake punkter" (available when
// Y > 0; otherwise aria-disabled and described by «Ingen svake punkter
// akkurat nå. Bra jobba!», shown once next to it) and "Tilbake til
// kurset". Focus still goes to the score heading. Both quiz pages key the
// session by the attempt (decision 16), so "Øv på svake punkter" from a
// weak-points score screen (same route, new attempt) starts from a fresh
// session.

/** The slow-state line next to "Svar" appears after this long (UX-DR15). */
export const SLOW_AFTER_MS = 10_000;

/**
 * An answer not settled after this long counts as failed (retry), as
 * SAVE_TIMEOUT_MS in Story 3.1. Server Actions have no client timeout of
 * their own; a late answer is ignored (a retry returns the stored result).
 */
export const ANSWER_TIMEOUT_MS = 20_000;

const ARIA_DISABLED_CLASS = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

/** Keys 1–4 select options 1–4 (Decision 10). */
const OPTION_KEYS = ["1", "2", "3", "4"];

/**
 * `attempt` counts failures in a row, so a repeated message is announced
 * again; `timedOut` marks the client's own ANSWER_TIMEOUT_MS.
 */
type Failure = { message: string; attempt: number; timedOut: boolean };

/** The stored result of a finished attempt. */
export type QuizScore = {
  score: number;
  total: number;
  /** Story 5.3: Y, the Course's Weak Point count when this attempt finished. */
  weakPointCountAfter: number | null;
  /** Story 5.3: X, the previous finished attempt's count; null → no trend. */
  previousWeakPointCount: number | null;
};

/** The score screen's values from a finished action result (Story 5.3). */
function scoreOf(data: {
  score: number | null;
  total: number | null;
  weakPointCountAfter: number | null;
  previousWeakPointCount: number | null;
}): QuizScore {
  return {
    score: data.score ?? 0,
    total: data.total ?? 0,
    weakPointCountAfter: data.weakPointCountAfter,
    previousWeakPointCount: data.previousWeakPointCount,
  };
}

/** A short answer's result with its verdict (an answer, not a skip). */
export type ShortAnswerFeedback = ShortAnswerData & { verdict: Verdict; feedback: string };

/** The feedback shown for one answered Question. */
export type ShownFeedback =
  | { type: "multiple_choice"; data: AnswerData }
  | { type: "short_answer"; data: ShortAnswerFeedback };

type Failed = { ok: false; error: string };
type TimedOut = Failed & { timedOut: true };

/**
 * The attempts whose session was hidden or unmounted for real (not React's
 * StrictMode re-run): showing one of them again means the browser history
 * brought it back, maybe with stale server data (E2, I/O 23).
 */
const leftAttempts = new Set<string>();

/** A Server Action's result, never rejecting and settled within ANSWER_TIMEOUT_MS. */
function settle<T extends { ok: true } | Failed>(call: Promise<T>): Promise<T | Failed | TimedOut> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<TimedOut>((resolve) => {
    timer = setTimeout(
      () => resolve({ ok: false, error: MESSAGE_GENERIC, timedOut: true }),
      ANSWER_TIMEOUT_MS,
    );
  });
  const safe = call.catch(
    (error: unknown): Failed => ({
      ok: false,
      // The proxy refuses an action call without a session with a 401 the
      // Next.js client turns into this error (lib/supabase/session-expired).
      error: isActionSessionExpired(error) ? MESSAGE_SESSION_GONE : MESSAGE_GENERIC,
    }),
  );
  return Promise.race([safe, timeout]).finally(() => clearTimeout(timer));
}

/** True for a short-answer result with a verdict (an answer, not a skip). */
function isAnswer(data: ShortAnswerData): data is ShortAnswerFeedback {
  return data.verdict !== null && data.feedback !== null;
}

/** A quiz Question, with its own Document in a weak-points quiz (Story 5.2). */
export type SessionQuestion = QuizQuestionView & { document?: QuizQuestionDocument };

export function QuizSession({
  attemptId,
  courseId,
  documentId,
  questions,
  answeredIds,
  skippedIds = [],
  finished,
  courseName,
}: {
  attemptId: string;
  courseId: string;
  /** The Document of a Document quiz; null for a weak-points quiz (Story 5.2). */
  documentId: string | null;
  /**
   * The Document's Questions of both types in position order
   * (listQuizQuestions), or a weak-points attempt's snapshot in position
   * order, each with its Document (listQuizQuestionsByIds).
   */
  questions: SessionQuestion[];
  /** The Questions this attempt already has an answer for (reload rebuild). */
  answeredIds: string[];
  /** The short-answer Questions this attempt has skipped (reload rebuild). */
  skippedIds?: string[];
  /** The stored score when the attempt is already finished. */
  finished: QuizScore | null;
  /** A weak-points quiz: the Course name under its h1 (spec 5.2, section 5). */
  courseName?: string;
}) {
  const courseQuiz = documentId === null;
  // Where the quiz leads back to: the Document, or the Course (Story 5.2).
  const back = courseQuiz
    ? { href: `/courses/${courseId}`, label: QUIZ_TEXT.backToCourse }
    : { href: `/documents/${documentId}`, label: QUIZ_TEXT.backToDocument };
  const ids = useMemo(() => questions.map((question) => question.id), [questions]);
  const byId = useMemo(
    () => new Map(questions.map((question) => [question.id, question])),
    [questions],
  );
  // Answered or skipped: a reload counts both as handled (Decision 9).
  const [handled, setHandled] = useState<ReadonlySet<string>>(
    () => new Set([...answeredIds, ...skippedIds]),
  );
  const [currentId, setCurrentId] = useState<string | null>(() =>
    finished ? null : firstUnanswered(ids, new Set([...answeredIds, ...skippedIds])),
  );
  // The score reached in this session, else the stored one from the server
  // (also when a refresh after a return through the history brings it, E2).
  const [result, setResult] = useState<QuizScore | null>(null);
  const shownScore = result ?? finished;
  const [selected, setSelected] = useState<number | null>(null);
  const [answerText, setAnswerText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [slow, setSlow] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [feedback, setFeedback] = useState<ShownFeedback | null>(null);
  // The day's feedback cap was reached in this session (I/O 31).
  const [capped, setCapped] = useState(false);
  // A ref, not state: two quick clicks on "Svar" (or "Hopp over") must not
  // both pass before a re-render, and the input ignores changes at once.
  const inFlight = useRef(false);
  const slowTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(slowTimer.current), []);

  // E2 (I/O 23, Decision 9): back/forward to this attempt can show it from
  // the client cache (Activity keeps the route hidden, or a cached RSC
  // payload remounts it) or from the browser's bfcache, with the server
  // data of the first load. While no score is shown, a return refetches it
  // once (router.refresh); a finished attempt then shows its stored score.
  // The cleanup marks the attempt as left only after a macrotask, so
  // StrictMode's immediate re-run (and a re-run for changed deps) is not a
  // return, and a normal first load never refreshes. A refresh does not
  // hide the session, so it cannot loop.
  const router = useRouter();
  const showingScore = shownScore !== null;
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    clearTimeout(leaveTimer.current);
    if (leftAttempts.delete(attemptId) && !showingScore) router.refresh();
    return () => {
      leaveTimer.current = setTimeout(() => leftAttempts.add(attemptId), 0);
    };
  }, [attemptId, router, showingScore]);
  useEffect(() => {
    if (showingScore) return;
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) router.refresh();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [router, showingScore]);

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const verdictRef = useRef<HTMLHeadingElement | null>(null);
  const scoreRef = useRef<HTMLHeadingElement | null>(null);
  const goneRef = useRef<HTMLParagraphElement | null>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const failureActionRef = useRef<HTMLElement | null>(null);
  const baseId = useId();
  const questionTextId = `${baseId}-question`;
  const errorId = `${baseId}-error`;
  const answerId = `${baseId}-answer`;
  const hintId = `${baseId}-hint`;
  const noWeakPointsId = `${baseId}-no-weak-points`;

  const current = currentId ? byId.get(currentId) : undefined;
  const isShort = current?.type === "short_answer";

  // Focus follows the view: the question heading on every new Question
  // (also the first), the verdict heading on feedback, the score heading on
  // the score screen. A failed answer does not change the view, so focus
  // stays where it was ("Svar", or the Textarea after Ctrl+Enter).
  const view = shownScore
    ? "score"
    : feedback
      ? `feedback:${feedback.data.questionId}`
      : current
        ? `question:${current.id}`
        : "gone";
  useEffect(() => {
    if (view === "score") scoreRef.current?.focus();
    else if (view.startsWith("feedback:")) verdictRef.current?.focus();
    else if (view.startsWith("question:")) headingRef.current?.focus();
    else goneRef.current?.focus();
  }, [view]);

  // I/O 31: in a capped session a later short answer shows the cap message
  // at once (no submission), with "Hopp over".
  const shownFailure: Failure | null =
    failure ??
    (isShort && capped && !feedback
      ? { message: MESSAGE_FEEDBACK_CAPPED, attempt: 0, timedOut: false }
      : null);

  // A failure leaves focus where it was (Decision 11). Only a reload or
  // login failure that follows an earlier failure in a row (a retry first,
  // so "Svar" was usable again) moves focus to its action ("Last siden på
  // nytt" or the login link), so a keyboard user is not lost.
  const failureAttempt = failure?.attempt ?? 0;
  const failureKind = shownFailure ? failureKindOf(shownFailure.message) : null;
  // E4: after a reload or login failure, "Svar" is aria-disabled and does
  // nothing; the action next to the message is the one way on. The cap
  // blocks only short answers (multiple choice is not affected).
  const answerBlocked =
    failureKind === "reload" || failureKind === "login" || (isShort && capped);
  // Also when focus was lost: a failed "Hopp over" in a capped session
  // (review E2) removes the focused button, and focus would fall to <body>.
  useEffect(() => {
    if (failureKind !== "reload" && failureKind !== "login") return;
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (failureAttempt > 1 || (failureAttempt > 0 && lost)) failureActionRef.current?.focus();
  }, [failureAttempt, failureKind]);

  const choose = useCallback((index: number) => {
    if (inFlight.current) return;
    setSelected(index);
  }, []);

  // Decision 10: 1–4 select an option (and move focus to it, so Radix's
  // roving tab stop matches the choice) only from inside the group, without
  // Ctrl/Alt/Meta (or Shift) and never while an answer is in flight.
  const onGroupKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      const target = event.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
      const index = OPTION_KEYS.indexOf(event.key);
      if (index < 0 || !current || index >= current.options.length) return;
      event.preventDefault();
      if (inFlight.current) return;
      setSelected(index);
      optionRefs.current[index]?.focus();
    },
    [current],
  );

  const fail = useCallback((error: string, timedOut: boolean) => {
    if (error === MESSAGE_FEEDBACK_CAPPED) setCapped(true);
    setFailure((previous) => ({
      message: error,
      attempt: (previous?.attempt ?? 0) + 1,
      timedOut,
    }));
  }, []);

  /** Moves on after a skip (or a Question found skipped): next Question or the score. */
  const moveOn = useCallback(
    (data: ShortAnswerData) => {
      const next = new Set(handled).add(data.questionId);
      setHandled(next);
      if (data.finished) {
        setResult(scoreOf(data));
      } else {
        setCurrentId(firstUnanswered(ids, next));
      }
      setFeedback(null);
      setSelected(null);
      setAnswerText("");
      setFailure(null);
    },
    [handled, ids],
  );

  const begin = useCallback(() => {
    inFlight.current = true;
    setSubmitting(true);
    setSlow(false);
    clearTimeout(slowTimer.current);
    slowTimer.current = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
  }, []);

  const end = useCallback(() => {
    clearTimeout(slowTimer.current);
    inFlight.current = false;
    setSubmitting(false);
    setSlow(false);
  }, []);

  const submitChoice = useCallback(async () => {
    if (!current || selected === null || inFlight.current || answerBlocked) return;
    begin();
    const answer = await settle(answerQuestion(attemptId, current.id, selected));
    end();
    if (!answer.ok) {
      fail(answer.error, "timedOut" in answer && answer.timedOut);
      return;
    }
    setFailure(null);
    setHandled((previous) => new Set(previous).add(current.id));
    setFeedback({ type: "multiple_choice", data: answer.data });
  }, [attemptId, current, selected, answerBlocked, begin, end, fail]);

  const submitText = useCallback(async () => {
    if (!current || !answerText.trim() || inFlight.current || answerBlocked) return;
    begin();
    const answer = await settle(submitShortAnswer(attemptId, current.id, answerText));
    end();
    if (!answer.ok) {
      fail(answer.error, "timedOut" in answer && answer.timedOut);
      return;
    }
    if (!isAnswer(answer.data)) {
      // Skipped meanwhile (another tab): handled, move on.
      moveOn(answer.data);
      return;
    }
    setFailure(null);
    setHandled((previous) => new Set(previous).add(current.id));
    setFeedback({ type: "short_answer", data: answer.data });
  }, [attemptId, current, answerText, answerBlocked, begin, end, fail, moveOn]);

  const submit = isShort ? submitText : submitChoice;

  const skip = useCallback(async () => {
    if (!current || inFlight.current) return;
    inFlight.current = true;
    setSkipping(true);
    const skipped = await settle(skipQuestion(attemptId, current.id));
    inFlight.current = false;
    setSkipping(false);
    if (!skipped.ok) {
      fail(skipped.error, "timedOut" in skipped && skipped.timedOut);
      return;
    }
    if (isAnswer(skipped.data)) {
      // I/O 18: an answer that timed out was stored after all; show it.
      setFailure(null);
      setHandled((previous) => new Set(previous).add(current.id));
      setFeedback({ type: "short_answer", data: skipped.data });
      return;
    }
    moveOn(skipped.data);
  }, [attemptId, current, fail, moveOn]);

  // Ctrl+Enter inside the Textarea submits (UX-DR13); no other Enter handling.
  const onTextKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
      // Not while an IME composition is open (review E5).
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      void submitText();
    },
    [submitText],
  );

  const next = useCallback(() => {
    if (!feedback) return;
    if (feedback.data.finished) {
      setResult(scoreOf(feedback.data));
    } else {
      setCurrentId(firstUnanswered(ids, handled));
    }
    setFeedback(null);
    setSelected(null);
    setAnswerText("");
    setFailure(null);
  }, [feedback, ids, handled]);

  // Story 5.2: a weak-points quiz draws its own frame, with the source view
  // of the shown Question's Document; a Document quiz is returned as is.
  const frame = (node: ReactNode): ReactNode =>
    courseQuiz ? (
      <CourseQuizFrame document={shownScore ? null : (current?.document ?? null)} courseName={courseName}>
        {node}
      </CourseQuizFrame>
    ) : (
      node
    );

  if (shownScore) {
    // Story 5.3: Y and X (decisions 5, 13); the button needs Y > 0 (decision 15).
    const after = shownScore.weakPointCountAfter;
    const before = shownScore.previousWeakPointCount;
    const hasWeakPoints = after !== null && after > 0;
    return frame(
      <div className="flex flex-col gap-3">
        <h2
          ref={scoreRef}
          tabIndex={-1}
          className={cn(
            "font-bold tracking-tight focus:outline-none",
            shownScore.total === 0 ? "text-xl" : "text-4xl",
          )}
        >
          {shownScore.total === 0
            ? QUIZ_TEXT.noneAnswered
            : formatScore(shownScore.score, shownScore.total)}
        </h2>
        <p className="text-muted-foreground">{QUIZ_TEXT.finished}</p>
        {before !== null && after !== null && <WeakPointTrend previous={before} current={after} />}
        <div className="flex flex-col items-start gap-3" data-score-actions="">
          {hasWeakPoints ? (
            <StartWeakPointsQuizButton courseId={courseId} />
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <StartWeakPointsQuizButton courseId={courseId} unavailable describedBy={noWeakPointsId} />
              <p id={noWeakPointsId} className="text-muted-foreground">
                {QUIZ_TEXT.noWeakPoints}
              </p>
            </div>
          )}
          <Button asChild variant="outline">
            <Link href={`/courses/${courseId}`}>{QUIZ_TEXT.backToCourse}</Link>
          </Button>
        </div>
      </div>,
    );
  }

  if (questions.length === 0 && !courseQuiz) {
    // The Document has no Questions (none from the start or none left after
    // a regeneration): only the empty text and the way back; a reload could
    // never change this (Standardvalg "Tom tilstand").
    return (
      <div className="flex flex-col items-start gap-3">
        <p ref={goneRef} tabIndex={-1} className="focus:outline-none">
          {EMPTY_QUIZ}
        </p>
        <Button asChild variant="link" className="px-0">
          <Link href={back.href}>{back.label}</Link>
        </Button>
      </div>
    );
  }

  if (!current) {
    // Every local Question is handled but the attempt is not finished (the
    // Questions were regenerated, or a race): a reload-class message instead
    // of a page that hangs (Decision 9). Story 5.2: also an empty
    // weak-points snapshot (its Questions were deleted since the start).
    // H2: a weak-points snapshot never gets new Questions, so there it is
    // its own text without the reload hint, and no "Last siden på nytt".
    return frame(
      <div className="flex flex-col items-start gap-3">
        <p ref={goneRef} tabIndex={-1} className="text-sm focus:outline-none">
          {courseQuiz ? MESSAGE_COURSE_QUIZ_GONE : MESSAGE_QUIZ_GONE}
        </p>
        <div className="flex flex-wrap gap-2">
          {!courseQuiz && (
            <Button type="button" variant="outline" onClick={reloadPage}>
              {QUIZ_TEXT.reload}
            </Button>
          )}
          <Button asChild variant="link">
            <Link href={back.href}>{back.label}</Link>
          </Button>
        </div>
      </div>,
    );
  }

  const number = questionNumber(ids, current.id);
  // E3: the badge comes from the load; an answer with an unverified reason
  // shows the Question as unverified (badge, card border and the pinned
  // card), also when grounding ended mid-quiz.
  const verificationStatus =
    feedback?.data.questionId === current.id && feedback.data.unverifiedReason
      ? "unverified"
      : current.verificationStatus;
  const unverified = verificationStatus === "unverified";

  let failureAction: ReactNode = null;
  if (shownFailure && failureKind === "reload") {
    failureAction = (
      <Button
        ref={failureActionRef as Ref<HTMLButtonElement>}
        type="button"
        variant="outline"
        onClick={reloadPage}
      >
        {QUIZ_TEXT.reload}
      </Button>
    );
  } else if (shownFailure && failureKind === "login") {
    failureAction = (
      <Button asChild variant="outline">
        <Link ref={failureActionRef as Ref<HTMLAnchorElement>} href="/auth/login">
          {QUIZ_TEXT.login}
        </Link>
      </Button>
    );
  }
  // Standardvalg "Tidsavbrudd (20 s)", E1/V5: a timed-out answer is still a
  // retry through "Svar", with "Last siden på nytt" next to it: Next.js
  // sends Server Actions one at a time, so a new "Svar" can queue behind
  // the call that hangs, and a reload resets that queue.
  const timeoutReload =
    shownFailure?.timedOut && failureKind === "retry" && !submitting && !skipping ? (
      <Button type="button" variant="outline" onClick={reloadPage}>
        {QUIZ_TEXT.reload}
      </Button>
    ) : null;
  // Decision 4: "Hopp over" only for a short answer after a failed
  // evaluation (retry) or at the feedback cap (capped), never before.
  const skipButton =
    isShort && (failureKind === "retry" || failureKind === "capped") ? (
      <Button
        type="button"
        variant="outline"
        className={ARIA_DISABLED_CLASS}
        aria-disabled={submitting || skipping || undefined}
        onClick={skip}
      >
        {QUIZ_TEXT.skip}
      </Button>
    ) : null;

  const svarDisabled =
    submitting ||
    skipping ||
    answerBlocked ||
    (isShort ? !answerText.trim() : selected === null);

  return frame(
    <div className="flex flex-col gap-4">
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="text-base font-semibold focus:outline-none"
      >
        {questionHeading(number, ids.length)}
      </h2>
      <div className={cn(itemCardClass(unverified), "flex flex-col gap-4")}>
        <div className="flex items-start justify-between gap-3">
          <p id={questionTextId} className="font-medium" lang={current.lang}>
            {current.question}
          </p>
          <VerificationBadge
            status={verificationStatus}
            jobEnded={current.jobEnded}
            editedByUser={current.editedByUser}
          />
        </div>
        {feedback ? (
          <AnswerFeedback
            question={current}
            verificationStatus={verificationStatus}
            feedback={feedback}
            verdictRef={verdictRef}
            onNext={next}
            documentName={courseQuiz ? current.document?.fileName : undefined}
          />
        ) : isShort ? (
          <div className="flex flex-col gap-2">
            <Label htmlFor={answerId}>{QUIZ_TEXT.answerLabel}</Label>
            <Textarea
              id={answerId}
              value={answerText}
              maxLength={ANSWER_MAX_LENGTH}
              rows={5}
              readOnly={submitting || skipping}
              aria-describedby={[questionTextId, hintId, ...(shownFailure ? [errorId] : [])].join(" ")}
              onChange={(event) => {
                if (inFlight.current) return;
                setAnswerText(event.target.value);
              }}
              onKeyDown={onTextKeyDown}
            />
            <p id={hintId} className="text-xs text-muted-foreground">
              {QUIZ_TEXT.submitHint}
            </p>
          </div>
        ) : (
          <>
            <RadioGroup
              aria-labelledby={questionTextId}
              aria-readonly={submitting || undefined}
              value={selected === null ? null : String(selected)}
              onValueChange={(value) => choose(Number(value))}
              onKeyDown={onGroupKeyDown}
              className="gap-2"
            >
              {current.options.map((option, index) => {
                const optionId = `${baseId}-option-${index}`;
                return (
                  <div
                    key={index}
                    className="flex items-start gap-3 rounded-md border px-3 py-2"
                  >
                    <RadioGroupItem
                      id={optionId}
                      value={String(index)}
                      className="mt-0.5"
                      ref={(element) => {
                        optionRefs.current[index] = element;
                      }}
                    />
                    <Label
                      htmlFor={optionId}
                      lang={current.lang}
                      className="flex-1 cursor-pointer font-normal leading-snug"
                    >
                      {option}
                    </Label>
                  </div>
                );
              })}
            </RadioGroup>
            <p className="text-xs text-muted-foreground">{QUIZ_TEXT.keysHint}</p>
          </>
        )}
      </div>
      {!feedback && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            className={ARIA_DISABLED_CLASS}
            aria-disabled={svarDisabled || undefined}
            aria-describedby={shownFailure ? errorId : undefined}
            onClick={submit}
          >
            {submitting ? (isShort ? QUIZ_TEXT.evaluating : QUIZ_TEXT.checking) : QUIZ_TEXT.submit}
          </Button>
          {skipButton}
          {timeoutReload}
          {slow && <span className="text-sm text-muted-foreground">{QUIZ_TEXT.slow}</span>}
        </div>
      )}
      {shownFailure && !feedback && (
        <div className="flex flex-col items-start gap-2">
          {/* Remounted on each failure, so a repeated message is announced again. */}
          <p
            key={shownFailure.attempt}
            id={errorId}
            role="alert"
            className="text-sm text-destructive-text"
          >
            {shownFailure.message}
          </p>
          {failureAction}
        </div>
      )}
    </div>,
  );
}

/** The page column of the quiz routes (as SECTION_CLASS in the Document quiz's content). */
const COURSE_QUIZ_SECTION_CLASS = "mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-10";

/**
 * Story 5.2: the weak-points quiz's frame: the h1 "Øv på svake punkter" with
 * the Course name under it, inside one SourceViewProvider for `document`
 * (the shown Question's Document; none on the score screen). Keyed by the
 * Document, so moving to a Question of another Document gives a fresh
 * provider (any open view of the previous Document is gone). While the
 * desktop split view is open the provider hides the whole column, h1
 * included, and repeats the title as a visually hidden h1, as on the
 * Document quiz.
 */
function CourseQuizFrame({
  document,
  courseName,
  children,
}: {
  document: QuizQuestionDocument | null;
  courseName?: string;
  children: ReactNode;
}) {
  const column = (
    <section className={COURSE_QUIZ_SECTION_CLASS}>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">{WEAK_POINTS_QUIZ_TITLE}</h1>
        {courseName !== undefined && (
          <p className="break-words text-sm text-muted-foreground">{courseName}</p>
        )}
      </div>
      {children}
    </section>
  );
  if (!document) return column;
  return (
    <SourceViewProvider key={document.id} document={document} title={WEAK_POINTS_QUIZ_TITLE}>
      {column}
    </SourceViewProvider>
  );
}

/** The verdict's icon (UX-DR14): Check, CircleMinus, X; never a colour alone. */
const VERDICT_ICONS = {
  correct: Check,
  partly_correct: CircleMinus,
  incorrect: X,
} as const;

/**
 * The feedback of one answered Question (UX-DR14), on a muted block in
 * place of the input, in this order: the verdict heading (focused), for
 * multiple choice the options with their marks and the explanation, for a
 * short answer the AI's feedback (no option marks, never the model answer;
 * with an alreadyAnswered replay also the stored answer), then the
 * unverified reason, the source chip and last "Neste" (the last tab stop in
 * the feedback, so the reading and tab order match UX-DR14). Everything
 * about the answer comes from the RPC's result (`feedback`), including the
 * chosen option (the stored one when alreadyAnswered). No live region.
 */
export function AnswerFeedback({
  question,
  verificationStatus,
  feedback,
  verdictRef,
  onNext,
  documentName,
}: {
  question: QuizQuestionView;
  /** The Question's status as shown now (unverified once the answer has a reason, E3). */
  verificationStatus: QuizQuestionView["verificationStatus"];
  feedback: ShownFeedback;
  verdictRef: Ref<HTMLHeadingElement>;
  onNext: () => void;
  /** Story 5.2: the Question's Document, before the pages in the chip (UX-DR5). */
  documentName?: string;
}) {
  const data = feedback.data;
  const Icon = VERDICT_ICONS[data.verdict];
  const choice = feedback.type === "multiple_choice" ? feedback.data : null;
  const correctText =
    choice && choice.correctOption !== null ? question.options[choice.correctOption] : undefined;
  const pinned = (
    <div className={itemCardClass(verificationStatus === "unverified", "flex flex-col gap-2")}>
      <p className="font-medium" lang={question.lang}>
        {question.question}
      </p>
      {correctText !== undefined && (
        <p className="text-sm">
          <span lang="nb" className="font-semibold">
            {QUIZ_TEXT.pinnedCorrect}
          </span>{" "}
          <span lang={question.lang}>{correctText}</span>
        </p>
      )}
    </div>
  );
  return (
    <div data-answer-feedback="" className="muted-surface flex flex-col gap-3 rounded-lg bg-muted p-4">
      <h3
        ref={verdictRef}
        tabIndex={-1}
        className="flex items-center gap-2 text-base font-bold focus:outline-none"
      >
        <Icon aria-hidden="true" className="h-5 w-5 shrink-0" />
        {VERDICT_TEXT[data.verdict]}
      </h3>
      {data.alreadyAnswered && (
        <p className="text-sm text-muted-foreground">{QUIZ_TEXT.alreadyAnswered}</p>
      )}
      {feedback.type === "short_answer" && feedback.data.alreadyAnswered && (
        <div className="flex flex-col gap-1 text-sm">
          <p className="font-semibold">{QUIZ_TEXT.storedAnswer}</p>
          <p className="whitespace-pre-wrap rounded-md border bg-background px-3 py-2">
            {feedback.data.answerText}
          </p>
        </div>
      )}
      {choice && (
        <ul className="flex flex-col gap-1.5">
          {question.options.map((option, index) => {
            const isCorrect = index === choice.correctOption;
            const isChosen = index === choice.chosenOption;
            return (
              <li
                key={index}
                className={cn(
                  "flex items-start justify-between gap-3 rounded-md border bg-background px-3 py-2 text-sm",
                  isCorrect && "border-foreground",
                )}
              >
                <span lang={question.lang}>{option}</span>
                {(isCorrect || isChosen) && (
                  <span className="flex shrink-0 flex-col items-end text-xs font-semibold">
                    {isCorrect && <span data-mark="correct">{QUIZ_TEXT.correctMark}</span>}
                    {isChosen && <span data-mark="chosen">{QUIZ_TEXT.yourMark}</span>}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {choice?.explanation && <p lang={question.lang}>{choice.explanation}</p>}
      {feedback.type === "short_answer" && (
        <p lang={question.lang} data-ai-feedback="">
          {feedback.data.feedback}
        </p>
      )}
      {data.unverifiedReason && (
        <UnverifiedReason reason={data.unverifiedReason} lang={question.lang} />
      )}
      <ItemSourceChip sourcePages={data.sourcePages} documentName={documentName} item={pinned} />
      <Button type="button" className="self-start" onClick={onNext}>
        {QUIZ_TEXT.next}
      </Button>
    </div>
  );
}
