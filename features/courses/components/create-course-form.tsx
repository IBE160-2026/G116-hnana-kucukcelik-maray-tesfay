"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useId, useRef, useState } from "react";
import { createCourse } from "../actions";
import { MESSAGE_GENERIC } from "../course-input";

// Story 5.5 (review H3): the input is uncontrolled and the name is read
// from the form itself (FormData) on submit, not from React state. A value
// typed or filled in before hydration (seen in WebKit) stays in the field
// but never reached the state of a controlled input, so the Course was
// refused as empty although the field showed a name. Same fix as the auth
// forms (components/login-form.tsx, sign-up-form.tsx).
export function CreateCourseForm() {
  const inputId = useId();
  const errorId = useId();
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  // Guards against repeat submits while the Course is being created.
  const busy = useRef(false);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy.current) return;
    const form = event.currentTarget;
    const value = new FormData(form).get("name");
    const name = typeof value === "string" ? value : "";
    busy.current = true;
    setError(null);
    setIsLoading(true);
    try {
      const result = await createCourse(name);
      if (result.ok) {
        form.reset();
      } else {
        setError(result.error);
      }
    } catch {
      setError(MESSAGE_GENERIC);
    } finally {
      busy.current = false;
      setIsLoading(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-2" noValidate>
      <Label htmlFor={inputId}>Nytt kurs</Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={inputId}
          name="name"
          placeholder="For eksempel IBE160"
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          readOnly={isLoading}
        />
        <Button type="submit" aria-disabled={isLoading} aria-busy={isLoading}>
          Opprett kurs
        </Button>
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-sm text-destructive-text">
          {error}
        </p>
      )}
    </form>
  );
}
