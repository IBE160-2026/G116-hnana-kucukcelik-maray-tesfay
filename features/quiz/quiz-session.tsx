"use client";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { QuizQuestionView } from "@/features/generation";
import {
  ItemSourceChip,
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
import { answerQuestion, type AnswerData, type AnswerResult } from "./answer-action";
import { formatScore } from "./format-score";
import {
  EMPTY_QUIZ,
  MESSAGE_GENERIC,
  MESSAGE_QUIZ_GONE,
  MESSAGE_SESSION_GONE,
  QUIZ_TEXT,
  VERDICT_TEXT,
  failureKindOf,
  questionHeading,
} from "./messages";
import { firstUnanswered, questionNumber } from "./order";
import { reloadPage } from "./reload-page";

// One quiz attempt of a Document's multiple-choice Questions (Story 3.2,
// FR22, FR23, UX-DR13–UX-DR15). One Question at a time under "Spørsmål N
// av M" (N and M among the Document's multiple-choice Questions); the
// options are a RadioGroup labelled by the Question text; keys 1–4 select
// an option only while focus is inside the group and no modifier key is
// held (Decision 10), and there is no global Enter handler. "Svar" sends
// only the chosen option (answerQuestion, the user-session Server Action
// around the answer_question RPC); while it is in flight "Svar" is
// aria-disabled with "Sjekker …", the group is aria-readonly and ignores
// clicks and keys, a line appears after SLOW_AFTER_MS and the call counts as
// failed after ANSWER_TIMEOUT_MS (a retry is safe: the RPC is idempotent,
// Decision 8). A failure shows the message inline (role="alert"), keeps the
// choice and focus on "Svar", and offers one way on: "Svar" again (retry),
// "Last siden på nytt" (reload: Question or attempt gone) or a login link
// (login: session gone); for reload and login "Svar" is aria-disabled, so
// the action next to the message is the only way on. A timed-out answer is
// a retry that also offers "Last siden på nytt" (Standardvalg "Tidsavbrudd
// (20 s)"): Next.js sends Server Actions one at a time, so a new "Svar" can
// queue behind the call that hangs, and a reload resets that queue.
// The feedback (AnswerFeedback) replaces the group: the verdict as icon and
// text (no green or red), the options marked "✓ Riktig svar" / "Ditt svar"
// (both on one option when correct), the explanation, the unverified
// reason and the source chip, all from the RPC's answer only. Focus moves
// to the "Spørsmål N av M" heading on every Question (also the first), to
// the verdict heading on feedback ("Neste" is the last tab stop in it) and to the
// score heading on the score screen. No live region. A reload rebuilds the
// attempt from the database: answered Questions are skipped, a finished
// attempt shows its stored score (Decision 9). Coming back to the attempt
// through the browser history (the route kept hidden by Activity, remounted
// from the client cache, or restored from the browser's bfcache) refreshes
// the server data once while no score is shown, so an attempt finished
// meanwhile shows its score (I/O 23). An answer's unverified reason shows
// the Question as unverified even if it was not at load (grounding ended
// mid-quiz). An empty list shows only "Ingen flervalgsspørsmål ennå." (I/O
// 24, 31); every local Question answered without a finished attempt shows
// the reload-class message (I/O 32).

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
export type QuizScore = { score: number; total: number };

/** answerQuestion's result, or the client giving up after ANSWER_TIMEOUT_MS. */
type SendResult = AnswerResult | { ok: false; error: string; timedOut: true };

/**
 * The attempts whose session was hidden or unmounted for real (not React's
 * StrictMode re-run): showing one of them again means the browser history
 * brought it back, maybe with stale server data (E2, I/O 23).
 */
const leftAttempts = new Set<string>();

/** answerQuestion, never rejecting and settled within ANSWER_TIMEOUT_MS. */
function sendAnswer(
  attemptId: string,
  questionId: string,
  chosenOption: number,
): Promise<SendResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<SendResult>((resolve) => {
    timer = setTimeout(
      () => resolve({ ok: false, error: MESSAGE_GENERIC, timedOut: true }),
      ANSWER_TIMEOUT_MS,
    );
  });
  const call = answerQuestion(attemptId, questionId, chosenOption).catch(
    (error: unknown): AnswerResult => ({
      ok: false,
      // The proxy refuses an action call without a session with a 401 the
      // Next.js client turns into this error (lib/supabase/session-expired).
      error: isActionSessionExpired(error) ? MESSAGE_SESSION_GONE : MESSAGE_GENERIC,
    }),
  );
  return Promise.race([call, timeout]).finally(() => clearTimeout(timer));
}

export function QuizSession({
  attemptId,
  courseId,
  documentId,
  questions,
  answeredIds,
  finished,
}: {
  attemptId: string;
  courseId: string;
  documentId: string;
  /** The Document's multiple-choice Questions in position order (listQuizQuestions). */
  questions: QuizQuestionView[];
  /** The Questions this attempt already has an answer for (reload rebuild). */
  answeredIds: string[];
  /** The stored score when the attempt is already finished. */
  finished: QuizScore | null;
}) {
  const ids = useMemo(() => questions.map((question) => question.id), [questions]);
  const byId = useMemo(
    () => new Map(questions.map((question) => [question.id, question])),
    [questions],
  );
  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set(answeredIds));
  const [currentId, setCurrentId] = useState<string | null>(() =>
    finished ? null : firstUnanswered(ids, new Set(answeredIds)),
  );
  // The score reached in this session, else the stored one from the server
  // (also when a refresh after a return through the history brings it, E2).
  const [result, setResult] = useState<QuizScore | null>(null);
  const shownScore = result ?? finished;
  const [selected, setSelected] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [slow, setSlow] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [feedback, setFeedback] = useState<AnswerData | null>(null);
  // A ref, not state: two quick clicks on "Svar" must not both pass before
  // a re-render, and the group ignores changes at once.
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

  const current = currentId ? byId.get(currentId) : undefined;

  // Focus follows the view: the question heading on every new Question
  // (also the first), the verdict heading on feedback, the score heading on
  // the score screen. A failed answer does not change the view, so focus
  // stays on "Svar".
  const view = shownScore
    ? "score"
    : feedback
      ? `feedback:${feedback.questionId}`
      : current
        ? `question:${current.id}`
        : "gone";
  useEffect(() => {
    if (view === "score") scoreRef.current?.focus();
    else if (view.startsWith("feedback:")) verdictRef.current?.focus();
    else if (view.startsWith("question:")) headingRef.current?.focus();
    else goneRef.current?.focus();
  }, [view]);

  // A failure leaves focus on "Svar" (Decision 11). Only a reload or login
  // failure that follows an earlier failure in a row (a retry first, so
  // "Svar" was usable again) moves focus to its action ("Last siden på nytt"
  // or the login link), so a keyboard user is not lost.
  const failureAttempt = failure?.attempt ?? 0;
  const failureKind = failure ? failureKindOf(failure.message) : null;
  // E4: after a reload or login failure, "Svar" is aria-disabled and does
  // nothing; the action next to the message is the one way on.
  const answerBlocked = failureKind === "reload" || failureKind === "login";
  useEffect(() => {
    if (failureAttempt > 1 && failureKind !== "retry") failureActionRef.current?.focus();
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

  const submit = useCallback(async () => {
    if (!current || selected === null || inFlight.current || answerBlocked) return;
    inFlight.current = true;
    setSubmitting(true);
    setSlow(false);
    clearTimeout(slowTimer.current);
    slowTimer.current = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    const answer = await sendAnswer(attemptId, current.id, selected);
    clearTimeout(slowTimer.current);
    inFlight.current = false;
    setSubmitting(false);
    setSlow(false);
    if (!answer.ok) {
      const timedOut = "timedOut" in answer && answer.timedOut;
      setFailure((previous) => ({
        message: answer.error,
        attempt: (previous?.attempt ?? 0) + 1,
        timedOut,
      }));
      return;
    }
    setFailure(null);
    setAnswered((previous) => new Set(previous).add(current.id));
    setFeedback(answer.data);
  }, [attemptId, current, selected, answerBlocked]);

  const next = useCallback(() => {
    if (!feedback) return;
    if (feedback.finished) {
      setResult({ score: feedback.score ?? 0, total: feedback.total ?? 0 });
    } else {
      setCurrentId(firstUnanswered(ids, answered));
    }
    setFeedback(null);
    setSelected(null);
    setFailure(null);
  }, [feedback, ids, answered]);

  if (shownScore) {
    return (
      <div className="flex flex-col gap-3">
        <h2
          ref={scoreRef}
          tabIndex={-1}
          className="text-4xl font-bold tracking-tight focus:outline-none"
        >
          {formatScore(shownScore.score, shownScore.total)}
        </h2>
        <p className="text-muted-foreground">{QUIZ_TEXT.finished}</p>
        <Button asChild variant="outline" className="self-start">
          <Link href={`/courses/${courseId}`}>{QUIZ_TEXT.backToCourse}</Link>
        </Button>
      </div>
    );
  }

  if (questions.length === 0) {
    // The Document has no multiple-choice Questions (none from the start,
    // none left after a regeneration, or no Questions at all): only the
    // empty text and the way back; a reload could never change this (I/O
    // 24, 31, Standardvalg "Tomt dokument").
    return (
      <div className="flex flex-col items-start gap-3">
        <p ref={goneRef} tabIndex={-1} className="focus:outline-none">
          {EMPTY_QUIZ}
        </p>
        <Button asChild variant="link" className="px-0">
          <Link href={`/documents/${documentId}`}>{QUIZ_TEXT.backToDocument}</Link>
        </Button>
      </div>
    );
  }

  if (!current) {
    // Every local Question is answered but the attempt is not finished (the
    // Questions were regenerated, or a race): a reload-class message instead
    // of a page that hangs (Decision 9, I/O 32).
    return (
      <div className="flex flex-col items-start gap-3">
        <p ref={goneRef} tabIndex={-1} className="text-sm focus:outline-none">
          {MESSAGE_QUIZ_GONE}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={reloadPage}>
            {QUIZ_TEXT.reload}
          </Button>
          <Button asChild variant="link">
            <Link href={`/documents/${documentId}`}>{QUIZ_TEXT.backToDocument}</Link>
          </Button>
        </div>
      </div>
    );
  }

  const number = questionNumber(ids, current.id);
  // E3: the badge comes from the load; an answer with an unverified reason
  // shows the Question as unverified (badge, card border and the pinned
  // card), also when grounding ended mid-quiz.
  const verificationStatus =
    feedback?.questionId === current.id && feedback.unverifiedReason
      ? "unverified"
      : current.verificationStatus;
  const unverified = verificationStatus === "unverified";

  let failureAction: ReactNode = null;
  if (failure && failureKind === "reload") {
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
  } else if (failure && failureKind === "login") {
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
  // the call that hangs, and a reload resets that queue. Focus stays on
  // "Svar".
  const timeoutReload =
    failure?.timedOut && failureKind === "retry" && !submitting ? (
      <Button type="button" variant="outline" onClick={reloadPage}>
        {QUIZ_TEXT.reload}
      </Button>
    ) : null;

  return (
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
          />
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
            aria-disabled={submitting || selected === null || answerBlocked || undefined}
            aria-describedby={failure ? errorId : undefined}
            onClick={submit}
          >
            {submitting ? QUIZ_TEXT.checking : QUIZ_TEXT.submit}
          </Button>
          {timeoutReload}
          {slow &&<span className="text-sm text-muted-foreground">{QUIZ_TEXT.slow}</span>}
        </div>
      )}
      {failure && !feedback && (
        <div className="flex flex-col items-start gap-2">
          {/* Remounted on each failure, so a repeated message is announced again. */}
          <p key={failure.attempt} id={errorId} role="alert" className="text-sm text-destructive">
            {failure.message}
          </p>
          {failureAction}
        </div>
      )}
    </div>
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
 * place of the RadioGroup, in this order: the verdict heading (focused), the
 * options with their marks, the explanation, the unverified reason, the
 * source chip and last "Neste" (the last tab stop in the feedback, so the
 * reading and tab order match UX-DR14). Everything
 * about the answer comes from the RPC's result (`feedback`), including the
 * chosen option (the stored one when alreadyAnswered). No live region.
 */
export function AnswerFeedback({
  question,
  verificationStatus,
  feedback,
  verdictRef,
  onNext,
}: {
  question: QuizQuestionView;
  /** The Question's status as shown now (unverified once the answer has a reason, E3). */
  verificationStatus: QuizQuestionView["verificationStatus"];
  feedback: AnswerData;
  verdictRef: Ref<HTMLHeadingElement>;
  onNext: () => void;
}) {
  const Icon = VERDICT_ICONS[feedback.verdict];
  const correctText =
    feedback.correctOption !== null ? question.options[feedback.correctOption] : undefined;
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
    <div data-answer-feedback="" className="flex flex-col gap-3 rounded-lg bg-muted p-4">
      <h3
        ref={verdictRef}
        tabIndex={-1}
        className="flex items-center gap-2 text-base font-bold focus:outline-none"
      >
        <Icon aria-hidden="true" className="h-5 w-5 shrink-0" />
        {VERDICT_TEXT[feedback.verdict]}
      </h3>
      {feedback.alreadyAnswered && (
        <p className="text-sm text-muted-foreground">{QUIZ_TEXT.alreadyAnswered}</p>
      )}
      <ul className="flex flex-col gap-1.5">
        {question.options.map((option, index) => {
          const isCorrect = index === feedback.correctOption;
          const isChosen = index === feedback.chosenOption;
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
      {feedback.explanation && <p lang={question.lang}>{feedback.explanation}</p>}
      {feedback.unverifiedReason && (
        <UnverifiedReason reason={feedback.unverifiedReason} lang={question.lang} />
      )}
      <ItemSourceChip sourcePages={feedback.sourcePages} item={pinned} />
      <Button type="button" className="self-start" onClick={onNext}>
        {QUIZ_TEXT.next}
      </Button>
    </div>
  );
}
