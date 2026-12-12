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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useId, useRef, useState } from "react";
import { renameCourse } from "../actions";
import { MESSAGE_GENERIC, type Course } from "../course-input";

export function RenameCourseDialog({ course }: { course: Course }) {
  const inputId = useId();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(course.name);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const busy = useRef(false);

  const onOpenChange = (next: boolean) => {
    if (busy.current) return;
    setOpen(next);
    if (next) {
      // Start from the current name every time the dialog opens.
      setName(course.name);
      setError(null);
    }
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setError(null);
    setIsLoading(true);
    let saved = false;
    try {
      const result = await renameCourse(course.id, name);
      if (result.ok) saved = true;
      else setError(result.error);
    } catch {
      setError(MESSAGE_GENERIC);
    } finally {
      busy.current = false;
      setIsLoading(false);
    }
    if (saved) setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          Endre navn
          <span className="sr-only"> på {course.name}</span>
        </Button>
      </DialogTrigger>
      {/* Hide the stock close button (English sr-only label); "Avbryt" and
          Esc still close the dialog. */}
      <DialogContent className="[&>button:last-child]:hidden">
        <form onSubmit={submit} className="flex min-w-0 flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Endre navn</DialogTitle>
            <DialogDescription className="break-words">
              Gi kurset «{course.name}» et nytt navn.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor={inputId}>Kursnavn</Label>
            <Input
              id={inputId}
              name="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoComplete="off"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              readOnly={isLoading}
            />
            {error && (
              <p id={errorId} role="alert" className="text-sm text-destructive-text">
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="gap-2">
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Avbryt
              </Button>
            </DialogClose>
            <Button
              type="submit"
              aria-disabled={isLoading}
              aria-busy={isLoading}
            >
              Lagre
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
