"use client";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  ItemSourceChip,
  UnverifiedReason,
  VerificationBadge,
  isSourceViewOpen,
  itemCardClass,
} from "@/features/material";
import { QA_QUESTION_MAX } from "@/lib/ai/schemas";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { QaShownAnswer } from "../answer";
import { askDocument } from "../ask-action";
import {
  MESSAGE_GENERIC,
  MESSAGE_QUESTION_EMPTY,
  QA_EMPTY,
  QA_LABEL,
  QA_LOADING,
  QA_SLOW,
  QA_SUBMIT,
  QA_YOU,
} from "../messages";
import {
  answerQaRequest,
  beginQaRequest,
  ensureQaSession,
  failQaRequest,
  getQaSession,
  getServerQaSession,
  historyFor,
  isQaSessionFor,
  setQaError,
  subscribeQaSession,
  type QaTurn,
} from "../session-store";

// "Spør dokumentet" (Story 6.1 + 6.2, FR30-FR32, UX-DR3-5, UX-DR17,
// UX-DR20; spec 6, 5.5). The conversation is a list of questions and
// Answers from the session store (Decision 5); under it a Textarea and
// "Spør". While waiting: "Spør" aria-disabled, the Textarea readOnly and
// "Leter i dokumentet …", plus a hint after 10 s. A found Answer shows its
// badge (only Verifisert / Ikke verifisert), the reason when unverified and
// a source chip that opens the source view with the Answer pinned; a
// not-found Answer is text only (Decision 6). Errors are shown inline under
// "Spør" and keep the question; at the daily cap the input and "Spør" stay
// aria-disabled for the session. A new Answer is announced once in a polite
// live region; focus stays in the Textarea (unless the source view is open); Ctrl+Enter submits (not while an
// IME is composing). Answer text carries the Document's language (Decision
// 2); UI text is nb.
// Review patch (2026-12-02): the busy state, the error and the announcement
// live in the session store (E1/B7, V8), so Activity hiding and showing the
// page or a remount never loses them; the draft is local and cleared only
// when the session really changes (B4/E6/V1); the Textarea is also
// aria-disabled at the cap (E2/V10).

/** After this long the "takes longer than usual" line appears (as in the quiz). */
export const QA_SLOW_AFTER_MS = 10_000;

function AnswerBody({ answer, lang }: { answer: QaShownAnswer; lang: string }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        <p lang={lang} className="min-w-0 whitespace-pre-line break-words">
          {answer.text}
        </p>
        {answer.found && (
          <VerificationBadge status={answer.status} jobEnded editedByUser={false} className="shrink-0" />
        )}
      </div>
      {answer.found && answer.status === "unverified" && answer.reason && (
        <UnverifiedReason reason={answer.reason} lang={lang} />
      )}
    </div>
  );
}

function AnswerCard({ turn, lang }: { turn: QaTurn; lang: string }) {
  const { answer } = turn;
  const cardClass = itemCardClass(answer.found && answer.status === "unverified");
  if (!answer.found) {
    return (
      <div className={cardClass} data-qa-answer="not-found">
        <AnswerBody answer={answer} lang={lang} />
      </div>
    );
  }
  const pinned = (
    <div className={cardClass}>
      <AnswerBody answer={answer} lang={lang} />
      <ItemSourceChip sourcePages={answer.sourcePages} className="mt-2" />
    </div>
  );
  return (
    <div className={cardClass} data-qa-answer={answer.status}>
      <AnswerBody answer={answer} lang={lang} />
      <ItemSourceChip sourcePages={answer.sourcePages} item={pinned} className="mt-2" />
    </div>
  );
}

export function QaSession({ documentId, lang }: { documentId: string; lang: string }) {
  const session = useSyncExternalStore(subscribeQaSession, getQaSession, getServerQaSession);
  const inputId = useId();
  const errorId = useId();
  const [draft, setDraft] = useState("");
  const [slow, setSlow] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // The session belongs to this Document; another Document's is emptied. Runs
  // again whenever the page is shown (Activity re-runs effects on show).
  useLayoutEffect(() => {
    ensureQaSession(documentId);
  }, [documentId]);

  // A real session change (not an Activity re-run) drops the local draft.
  const sessionId = session.sessionId;
  const seenSession = useRef(sessionId);
  useEffect(() => {
    if (seenSession.current === sessionId) return;
    seenSession.current = sessionId;
    setDraft("");
  }, [sessionId]);

  const current = isQaSessionFor(session, documentId);
  const turns = current ? session.turns : [];
  const capped = current && session.capped;
  const busy = current && session.pending;
  const error = current ? session.error : null;
  const announcement = current ? session.announcement : null;
  const disabled = busy || capped;

  useEffect(() => {
    setSlow(false);
    if (!busy) return;
    const timer = setTimeout(() => setSlow(true), QA_SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [busy]);

  async function submit() {
    // Never a silent no-op: if the store lost this Document's session (it
    // was reset while the page stayed open), open it again first.
    ensureQaSession(documentId);
    const asked = getQaSession();
    if (asked.pending || asked.capped) return;
    const question = draft.trim();
    if (question.length === 0) {
      setQaError(asked.sessionId, MESSAGE_QUESTION_EMPTY);
      return;
    }
    if (!beginQaRequest(asked.sessionId)) return;
    let result: Awaited<ReturnType<typeof askDocument>>;
    try {
      result = await askDocument(documentId, question, historyFor(asked.turns));
    } catch {
      result = { ok: false, error: MESSAGE_GENERIC };
    }
    // A reset while waiting: the Answer belongs to a session that is gone.
    if (result.ok) {
      if (answerQaRequest(asked.sessionId, question, result.answer)) setDraft("");
    } else {
      failQaRequest(asked.sessionId, result.error, result.capped === true);
    }
    // Not while the source view is open (review E9c): on a phone it is a
    // full-screen Sheet, and focus stays there; closing it returns focus to
    // the chip that opened it.
    if (getQaSession().sessionId === asked.sessionId && !isSourceViewOpen()) inputRef.current?.focus();
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      {turns.length === 0 ? (
        <p className="text-muted-foreground">{QA_EMPTY}</p>
      ) : (
        <ol className="flex flex-col gap-4" aria-label="Samtalen">
          {turns.map((turn) => (
            <li key={turn.id} className="flex flex-col gap-2">
              <div className="muted-surface self-end max-w-[85%] rounded-lg bg-muted px-3 py-2">
                <p className="text-xs text-muted-foreground">{QA_YOU}</p>
                <p className="whitespace-pre-line break-words">{turn.question}</p>
              </div>
              <AnswerCard turn={turn} lang={lang} />
            </li>
          ))}
        </ol>
      )}

      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Label htmlFor={inputId}>{QA_LABEL}</Label>
        <Textarea
          id={inputId}
          ref={inputRef}
          value={draft}
          maxLength={QA_QUESTION_MAX}
          readOnly={disabled}
          aria-disabled={capped ? true : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
            // Review E9d: never while an IME is composing.
            if (event.nativeEvent.isComposing) return;
            event.preventDefault();
            void submit();
          }}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" aria-disabled={disabled} aria-busy={busy}>
            {QA_SUBMIT}
          </Button>
          {busy && <span className="text-sm text-muted-foreground">{QA_LOADING}</span>}
          {busy && slow && <span className="text-sm text-muted-foreground">{QA_SLOW}</span>}
        </div>
        {error && (
          <p id={errorId} role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        )}
      </form>

      {/* A new child per Answer (keyed by its id), so an equal text is announced again (V8). */}
      <div aria-live="polite" className="sr-only" lang={lang} data-qa-live>
        {announcement && <p key={announcement.id}>{announcement.text}</p>}
      </div>
    </div>
  );
}
