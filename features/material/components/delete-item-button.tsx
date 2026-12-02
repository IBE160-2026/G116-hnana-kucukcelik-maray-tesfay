"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Trash2 } from "lucide-react";
import { useRef, useState, type MouseEvent } from "react";
import {
  deleteFlashcard,
  deleteKeyConcept,
  deleteQuestion,
  deleteSummaryPoint,
  type DeleteResult,
} from "../delete-actions";
import { MATERIAL_EDIT_TEXT, MESSAGE_SAVE_FAILED } from "../messages";

// "Slett" on a material item (Story 4.2, FR29, spec-4 section 5): an
// AlertDialog "Slette dette elementet?" with "Avbryt" and a destructive
// "Slett". Deleting is permanent (decision 8). The dialog stays open until
// the Server Action has answered, so an error shows inline (role="alert");
// a ref guards against a double click (one action call), and while it runs
// the dialog cannot be closed. On success the action refreshes the list and
// the item (with this button) is gone, so focus moves to the page heading
// instead of the removed trigger.

export type MaterialItemKind = "summary_point" | "key_concept" | "flashcard" | "question";

const DELETE_ACTIONS: Record<MaterialItemKind, (id: string) => Promise<DeleteResult>> = {
  summary_point: deleteSummaryPoint,
  key_concept: deleteKeyConcept,
  flashcard: deleteFlashcard,
  question: deleteQuestion,
};

/** The page's h1, focusable from script only (the trigger is gone). */
function focusPageHeading(): void {
  const heading = document.querySelector<HTMLElement>("main h1");
  if (!heading) return;
  if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
  heading.focus();
}

export function DeleteItemButton({ kind, id }: { kind: MaterialItemKind; id: string }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const busy = useRef(false);
  const deleted = useRef(false);

  const onOpenChange = (next: boolean) => {
    if (busy.current) return;
    setOpen(next);
    if (next) setError(null);
  };

  const confirm = async (event: MouseEvent<HTMLButtonElement>) => {
    // Keep the dialog open until the action has answered.
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setError(null);
    setDeleting(true);
    let ok = false;
    try {
      const result = await DELETE_ACTIONS[kind](id);
      if (result.ok) ok = true;
      else setError(result.error);
    } catch {
      setError(MESSAGE_SAVE_FAILED);
    } finally {
      busy.current = false;
      setDeleting(false);
    }
    if (ok) {
      deleted.current = true;
      setOpen(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="ghost" size="sm" lang="nb">
          <Trash2 aria-hidden="true" />
          {MATERIAL_EDIT_TEXT.delete}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent
        lang="nb"
        onCloseAutoFocus={(event) => {
          if (!deleted.current) return;
          event.preventDefault();
          focusPageHeading();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{MATERIAL_EDIT_TEXT.deleteTitle}</AlertDialogTitle>
          <AlertDialogDescription>{MATERIAL_EDIT_TEXT.deleteDescription}</AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{MATERIAL_EDIT_TEXT.cancel}</AlertDialogCancel>
          <AlertDialogAction
            onClick={confirm}
            aria-disabled={deleting || undefined}
            aria-busy={deleting || undefined}
            className={buttonVariants({
              variant: "destructive",
              className: "aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
            })}
          >
            {MATERIAL_EDIT_TEXT.delete}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
