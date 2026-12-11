"use client";

import { Button } from "@/components/ui/button";
import { isActionSessionExpired } from "@/lib/supabase/session-expired";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { useActionState, useRef } from "react";
import {
  MESSAGE_GENERIC,
  MESSAGE_START_SESSION_GONE,
  QUIZ_TEXT,
  failureKindOf,
} from "./messages";
import { startQuiz, type StartQuizResult } from "./start-quiz-action";

// "Ta quiz" on the Document page (Story 3.2, Decision 3): its own <li> in
// the "Studiemateriell" list with a <form> button (it creates an attempt,
// so it is not a link), shown only while the Document has Questions of
// either type (questionCount from countQuizQuestions, Story 3.3), independent
// of the job-driven material links. The Server Action navigates to the new
// attempt; a refusal is shown inline (role="alert"), with a login link when
// the session is gone. The button is aria-disabled while the action runs.

export function StartQuizItem({
  documentId,
  questionCount,
}: {
  documentId: string;
  questionCount: number;
}) {
  if (questionCount <= 0) return null;
  return (
    <li>
      <StartQuizForm documentId={documentId} />
    </li>
  );
}

/**
 * Minimal+ (2026-12-11): the same "Ta quiz" form as a large primary button
 * at the top of the Document page once the job is done (not in a list).
 */
export function StartQuizButton({
  documentId,
  questionCount,
}: {
  documentId: string;
  questionCount: number;
}) {
  if (questionCount <= 0) return null;
  return <StartQuizForm documentId={documentId} size="lg" />;
}

function StartQuizForm({ documentId, size }: { documentId: string; size?: "lg" }) {
  // A ref, not `pending`: two quick clicks before React re-renders must not
  // both submit (each would create an attempt). Set on the submitting click,
  // cleared when the action has settled without navigating (as the
  // in-flight ref in Story 3.1's review session).
  const starting = useRef(false);
  const [state, formAction, pending] = useActionState(
    async (): Promise<StartQuizResult | null> => {
      try {
        const result = await startQuiz(documentId);
        starting.current = false;
        return result;
      } catch (error) {
        // The redirect to the new attempt rejects the call on the client;
        // Next.js must handle it (the guard stays set while it navigates).
        unstable_rethrow(error);
        starting.current = false;
        return {
          ok: false,
          error: isActionSessionExpired(error) ? MESSAGE_START_SESSION_GONE : MESSAGE_GENERIC,
        };
      }
    },
    null,
  );
  return (
    <form action={formAction} className="flex flex-col items-start gap-2">
      <Button
        type="submit"
        size={size}
        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        aria-disabled={pending || undefined}
        onClick={(event) => {
          if (pending || starting.current) {
            event.preventDefault();
            return;
          }
          starting.current = true;
        }}
      >
        {QUIZ_TEXT.start}
      </Button>
      {state && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive-text">
            {state.error}
          </p>
          {failureKindOf(state.error) === "login" && (
            <Link href="/auth/login" className="text-sm underline underline-offset-4">
              {QUIZ_TEXT.login}
            </Link>
          )}
        </div>
      )}
    </form>
  );
}
