"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";
import { useRef, useState, type MouseEvent, type RefObject } from "react";
import { MESSAGE_GENERIC, REGENERATE_TEXT, messageConfirmEdits } from "../messages";

// The confirmation before edited items are replaced (Story 5.1, AD-11,
// EXPERIENCE.md): an AlertDialog "Du har redigert N elementer som blir
// erstattet. Fortsette?", inflected "1 element" when N = 1 and "N elementer"
// otherwise (messageConfirmEdits; spec 5.1 v2.2, human decision
// 2026-11-26), with "Avbryt" and "Fortsett". Shared by the
// generation form (all four kinds or one) and by "Prøv igjen" after an edit
// conflict; the caller opens it only when N > 0 (decision 16), with the N
// the server counted. As in Story 4: the dialog stays open until the
// action has answered, so an error shows inline (role="alert"); a ref
// guards against a double click (one action call); while it runs, Esc and
// "Avbryt" are ignored. On "Avbryt" focus returns to the trigger; after a
// confirmed start the trigger is about to disappear (the job is active), so
// focus moves to the page heading instead.

/** The page's h1, focusable from script only. */
function focusPageHeading(): void {
  const heading = document.querySelector<HTMLElement>("main h1");
  if (!heading) return;
  if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
  heading.focus();
}

export function ConfirmEditsDialog({
  editedCount,
  onConfirm,
  onClose,
  returnFocusTo,
}: {
  /** The edited items that would be replaced; null keeps the dialog closed. */
  editedCount: number | null;
  /** Starts (or retries) with confirmation: an error text, or null when started. */
  onConfirm: () => Promise<string | null>;
  /** The dialog closed ("Avbryt", Esc, or a confirmed start). */
  onClose: () => void;
  /** The button that led here ("Lag på nytt" / "Prøv igjen"). */
  returnFocusTo: RefObject<HTMLElement | null>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const busy = useRef(false);
  const started = useRef(false);
  // The last N, so the title does not go blank while the dialog closes.
  const [shownCount, setShownCount] = useState(editedCount);
  if (editedCount !== null && editedCount !== shownCount) setShownCount(editedCount);

  const close = () => {
    setError(null);
    onClose();
  };

  const onOpenChange = (next: boolean) => {
    if (next || busy.current) return;
    close();
  };

  const confirm = async (event: MouseEvent<HTMLButtonElement>) => {
    // Keep the dialog open until the action has answered.
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setError(null);
    setConfirming(true);
    let ok = false;
    try {
      const failure = await onConfirm();
      if (failure === null) ok = true;
      else setError(failure);
    } catch {
      setError(MESSAGE_GENERIC);
    } finally {
      busy.current = false;
      setConfirming(false);
    }
    if (ok) {
      started.current = true;
      close();
    }
  };

  return (
    <AlertDialog open={editedCount !== null} onOpenChange={onOpenChange}>
      <AlertDialogContent
        lang="nb"
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (started.current) {
            started.current = false;
            focusPageHeading();
          } else {
            returnFocusTo.current?.focus();
          }
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            {shownCount !== null ? messageConfirmEdits(shownCount) : ""}
          </AlertDialogTitle>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{REGENERATE_TEXT.cancel}</AlertDialogCancel>
          <AlertDialogAction
            onClick={confirm}
            aria-disabled={confirming || undefined}
            aria-busy={confirming || undefined}
            className={buttonVariants({
              className: "aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
            })}
          >
            {REGENERATE_TEXT.confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
