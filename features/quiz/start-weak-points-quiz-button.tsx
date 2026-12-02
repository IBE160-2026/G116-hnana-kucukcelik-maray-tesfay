"use client";

import { Button } from "@/components/ui/button";
import { isActionSessionExpired } from "@/lib/supabase/session-expired";
import Link from "next/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useActionState, useRef } from "react";
import {
  MESSAGE_GENERIC,
  MESSAGE_START_NO_WEAK_POINTS,
  MESSAGE_START_SESSION_GONE,
  QUIZ_TEXT,
  WEAK_POINTS_QUIZ_TITLE,
  failureKindOf,
} from "./messages";
import {
  startWeakPointsQuiz,
  type StartWeakPointsQuizResult,
} from "./start-weak-points-quiz-action";

// "Øv på svake punkter" on the Course page (Story 5.2, FR27, spec decision
// 13), rendered by the Weak Point section (features/weak-points) next to
// its "N svake punkter" heading. A <form> button, like "Ta quiz" (it
// creates an attempt, so it is not a link): the Server Action navigates to
// the new attempt; a refusal is shown inline (role="alert"), with a login
// link when the session is gone. aria-disabled (never disabled, UX-DR19)
// while the action runs, and a ref guards against a double click (the
// Story 3.2 V12 pattern). `unavailable` (the Course has no Weak Points):
// the button stays aria-disabled, does nothing, and is described by the
// element the caller names in `describedBy` (the empty-state text, shown
// once next to it).
// Review E3: an AS201 refusal (the Course has no Weak Points any more, e.g.
// after correct answers in another tab) refreshes the server data
// (router.refresh()), so the section shows the current count, or the
// unavailable button with its text.

const ARIA_DISABLED_CLASS = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

export function StartWeakPointsQuizButton({
  courseId,
  unavailable = false,
  describedBy,
}: {
  courseId: string;
  /** No Weak Points: aria-disabled, never calls the action. */
  unavailable?: boolean;
  /** The id of the text that explains why it is unavailable. */
  describedBy?: string;
}) {
  if (unavailable) {
    return (
      <Button
        type="button"
        size="sm"
        className={ARIA_DISABLED_CLASS}
        aria-disabled="true"
        aria-describedby={describedBy}
        onClick={(event) => event.preventDefault()}
      >
        {WEAK_POINTS_QUIZ_TITLE}
      </Button>
    );
  }
  return <StartWeakPointsQuizForm courseId={courseId} />;
}

function StartWeakPointsQuizForm({ courseId }: { courseId: string }) {
  // A ref, not `pending`: two quick clicks before React re-renders must not
  // both submit (each would create an attempt). Set on the submitting click,
  // cleared when the action has settled without navigating.
  const starting = useRef(false);
  const router = useRouter();
  const [state, formAction, pending] = useActionState(
    async (): Promise<StartWeakPointsQuizResult | null> => {
      try {
        const result = await startWeakPointsQuiz(courseId);
        starting.current = false;
        // E3: the list was stale; bring the section up to date.
        if (result.error === MESSAGE_START_NO_WEAK_POINTS) router.refresh();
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
        size="sm"
        className={ARIA_DISABLED_CLASS}
        aria-disabled={pending || undefined}
        onClick={(event) => {
          if (pending || starting.current) {
            event.preventDefault();
            return;
          }
          starting.current = true;
        }}
      >
        {WEAK_POINTS_QUIZ_TITLE}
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
