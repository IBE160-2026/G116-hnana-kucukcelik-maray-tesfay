"use client";

import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { startGeneration } from "../actions";
import { MESSAGE_GENERIC, MESSAGE_STARTED } from "../messages";

// The settings form on the Document page (FR-10): Detail Level and Output
// Language, then "Lag studiemateriell". Errors show inline, never as a
// toast; a successful start shows the "Du kan gå videre" toast (Story 2.2).

type DetailLevel = "kort" | "standard" | "detaljert";
type OutputLanguage = "nb" | "en";

const DETAIL_OPTIONS: { value: DetailLevel; label: string; hint: string }[] = [
  { value: "kort", label: "Kort", hint: "omtrent 3 punkter per del" },
  { value: "standard", label: "Standard", hint: "omtrent 6 punkter per del" },
  { value: "detaljert", label: "Detaljert", hint: "omtrent 12 punkter per del" },
];

const LANGUAGE_OPTIONS: { value: OutputLanguage; label: string }[] = [
  { value: "nb", label: "Norsk" },
  { value: "en", label: "Engelsk" },
];

export function GenerationForm({
  documentId,
  defaultDetailLevel,
  defaultOutputLanguage,
}: {
  documentId: string;
  defaultDetailLevel: DetailLevel;
  defaultOutputLanguage: OutputLanguage;
}) {
  const router = useRouter();
  const errorId = useId();
  const [detailLevel, setDetailLevel] = useState<DetailLevel>(defaultDetailLevel);
  const [outputLanguage, setOutputLanguage] =
    useState<OutputLanguage>(defaultOutputLanguage);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const busy = useRef(false);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setError(null);
    setIsLoading(true);
    try {
      const result = await startGeneration(documentId, {
        detailLevel,
        outputLanguage,
      });
      if (result.ok) {
        toast(MESSAGE_STARTED);
        router.refresh();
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
    <form onSubmit={submit} className="flex flex-col gap-4" aria-busy={isLoading}>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-medium">Detaljnivå</legend>
        {DETAIL_OPTIONS.map((option) => (
          <label key={option.value} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="detailLevel"
              value={option.value}
              checked={detailLevel === option.value}
              onChange={() => setDetailLevel(option.value)}
            />
            <span>
              {option.label}{" "}
              <span className="text-muted-foreground">({option.hint})</span>
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-medium">Språk på studiemateriellet</legend>
        {LANGUAGE_OPTIONS.map((option) => (
          <label key={option.value} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="outputLanguage"
              value={option.value}
              checked={outputLanguage === option.value}
              onChange={() => setOutputLanguage(option.value)}
            />
            {option.label}
          </label>
        ))}
      </fieldset>
      <Button
        type="submit"
        className="self-start"
        aria-disabled={isLoading}
        aria-describedby={error ? errorId : undefined}
      >
        {isLoading ? "Starter …" : "Lag studiemateriell"}
      </Button>
      {error && (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
