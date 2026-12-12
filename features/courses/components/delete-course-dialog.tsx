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
import { Button } from "@/components/ui/button";
import { useRef, useState } from "react";
import { deleteCourse } from "../actions";
import { MESSAGE_GENERIC, type Course } from "../course-input";

export function DeleteCourseDialog({ course }: { course: Course }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const busy = useRef(false);

  const onOpenChange = (next: boolean) => {
    if (busy.current) return;
    setOpen(next);
    if (next) setError(null);
  };

  const confirm = async (event: React.MouseEvent<HTMLButtonElement>) => {
    // Keep the dialog open until the action has answered, so errors show here.
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setError(null);
    setIsLoading(true);
    let deleted = false;
    try {
      const result = await deleteCourse(course.id);
      if (result.ok) deleted = true;
      else setError(result.error);
    } catch {
      setError(MESSAGE_GENERIC);
    } finally {
      busy.current = false;
      setIsLoading(false);
    }
    if (deleted) setOpen(false);
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm">
          Slett
          <span className="sr-only"> {course.name}</span>
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader className="min-w-0">
          <AlertDialogTitle className="break-words">Slette kurset «{course.name}»?</AlertDialogTitle>
          <AlertDialogDescription>
            Kurset blir slettet for godt. Dette kan ikke angres.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Avbryt</AlertDialogCancel>
          <AlertDialogAction
            onClick={confirm}
            aria-disabled={isLoading}
            aria-busy={isLoading}
          >
            Slett kurs
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
