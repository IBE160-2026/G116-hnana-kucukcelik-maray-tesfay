"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useId, useRef, useState } from "react";
import { acknowledgeProcessingNotice } from "../actions";
import { MESSAGE_GENERIC, NOTICE_TEXT, NOTICE_TITLE } from "../notice";

type Props = {
  acknowledged: boolean;
  onAcknowledged: () => void;
};

/**
 * The "Om databehandling" link and its Dialog. Opens by itself on arrival
 * while the notice is unacknowledged; afterwards the link reopens it with
 * "Lukk". The trigger is always rendered, so focus returns to it on close.
 */
export function NoticeDialog({ acknowledged, onAcknowledged }: Props) {
  const errorId = useId();
  const [open, setOpen] = useState(!acknowledged);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  // Guards against repeat clicks and closing while the action runs.
  const busy = useRef(false);

  const onOpenChange = (next: boolean) => {
    if (busy.current) return;
    setOpen(next);
    if (next) setError(null);
  };

  const acknowledge = async () => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    setIsLoading(true);
    let done = false;
    try {
      const result = await acknowledgeProcessingNotice();
      if (result.ok) done = true;
      else setError(result.error);
    } catch {
      setError(MESSAGE_GENERIC);
    } finally {
      busy.current = false;
      setIsLoading(false);
    }
    if (done) {
      onAcknowledged();
      setOpen(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="link" className="h-auto self-start px-0 py-0 underline">
          {NOTICE_TITLE}
        </Button>
      </DialogTrigger>
      {/* Hide the stock close button (English sr-only label); Esc still
          closes the dialog. */}
      <DialogContent className="[&>button:last-child]:hidden">
        <DialogHeader>
          <DialogTitle>{NOTICE_TITLE}</DialogTitle>
          <DialogDescription className="text-base text-foreground">
            {NOTICE_TEXT}
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p id={errorId} role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        )}
        <DialogFooter className="gap-2">
          {acknowledged ? (
            <DialogClose asChild>
              <Button type="button">Lukk</Button>
            </DialogClose>
          ) : (
            <Button
              type="button"
              onClick={acknowledge}
              aria-disabled={isLoading}
              aria-busy={isLoading}
              aria-describedby={error ? errorId : undefined}
            >
              Jeg forstår
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
