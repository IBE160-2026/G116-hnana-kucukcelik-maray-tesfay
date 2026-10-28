"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useId, useRef, useState } from "react";
import { createCourse } from "../actions";
import { MESSAGE_GENERIC } from "../course-input";

export function CreateCourseForm() {
  const inputId = useId();
  const errorId = useId();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  // Guards against repeat submits while the Course is being created.
  const busy = useRef(false);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setError(null);
    setIsLoading(true);
    try {
      const result = await createCourse(name);
      if (result.ok) {
        setName("");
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
          value={name}
          onChange={(event) => setName(event.target.value)}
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
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
