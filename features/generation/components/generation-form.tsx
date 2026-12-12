"use client";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { regenerateMaterial, startGeneration } from "../actions";
import { choiceFields, type KindChoice } from "../form-state";
import { MESSAGE_GENERIC, MESSAGE_STARTED, REGENERATE_TEXT } from "../messages";
import type { StartResult } from "../start";
import { MATERIAL_KINDS, STEP_LABELS } from "../steps";
import { ConfirmEditsDialog } from "./confirm-edits-dialog";

// The settings form on the Document page (FR-10): Detail Level and Output
// Language, then "Lag studiemateriell". Errors show inline, never as a
// toast; a successful start shows the "Du kan gå videre" toast (Story 2.2).
// Story 5.1 (FR16, decisions 9, 12, 16, 17): once the Document was
// generated (a stored Output Language), the form gains "Hvilken type?"
// (Alt / one kind, default Alt) and the button reads "Lag på nytt". Detail
// Level is shown only for Alt and Sammendrag; the language can be chosen
// only with Alt (AD-6), and is shown as text for one kind. When the server
// answers that edited items would be replaced (N > 0), the confirmation
// dialog asks first and "Fortsett" sends the same request confirmed.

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

const KIND_OPTIONS: { value: KindChoice; label: string }[] = [
  { value: "all", label: REGENERATE_TEXT.kindAll },
  ...MATERIAL_KINDS.map((kind) => ({ value: kind, label: STEP_LABELS[kind] })),
];

function isKindChoice(value: string): value is KindChoice {
  return KIND_OPTIONS.some((option) => option.value === value);
}

type Request = { choice: KindChoice; detailLevel: DetailLevel; outputLanguage: OutputLanguage };

function send(documentId: string, request: Request, confirmed: boolean): Promise<StartResult> {
  return request.choice === "all"
    ? startGeneration(
        documentId,
        { detailLevel: request.detailLevel, outputLanguage: request.outputLanguage },
        confirmed,
      )
    : regenerateMaterial(documentId, request.choice, request.detailLevel, confirmed);
}

export function GenerationForm({
  documentId,
  defaultDetailLevel,
  defaultOutputLanguage,
  storedOutputLanguage,
}: {
  documentId: string;
  defaultDetailLevel: DetailLevel;
  defaultOutputLanguage: OutputLanguage;
  /**
   * The language of the last full generation; null before the first.
   * Required (review V6), so the page cannot forget it and silently show
   * the first-generation form.
   */
  storedOutputLanguage: OutputLanguage | null;
}) {
  const router = useRouter();
  const errorId = useId();
  const kindLegendId = useId();
  const kindIdPrefix = useId();
  const [choice, setChoice] = useState<KindChoice>("all");
  const [detailLevel, setDetailLevel] = useState<DetailLevel>(defaultDetailLevel);
  const [outputLanguage, setOutputLanguage] =
    useState<OutputLanguage>(defaultOutputLanguage);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  // The request waiting for confirmation and its N (dialog open when set).
  const [pending, setPending] = useState<{ request: Request; editedCount: number } | null>(
    null,
  );
  const busy = useRef(false);
  const submitRef = useRef<HTMLButtonElement>(null);

  const regenerating = storedOutputLanguage !== null;
  // Before the first generation the form is as before: all four kinds.
  const effectiveChoice: KindChoice = regenerating ? choice : "all";
  const fields = choiceFields(effectiveChoice);

  const started = () => {
    toast(MESSAGE_STARTED);
    router.refresh();
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setError(null);
    setIsLoading(true);
    const request: Request = {
      choice: effectiveChoice,
      detailLevel,
      // One kind keeps the Document's language (decision 9).
      outputLanguage:
        effectiveChoice === "all" ? outputLanguage : (storedOutputLanguage ?? outputLanguage),
    };
    try {
      const result = await send(documentId, request, false);
      if (result.ok) {
        started();
      } else if ("needsConfirmation" in result) {
        setPending({ request, editedCount: result.editedCount });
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

  const confirm = async (): Promise<string | null> => {
    if (!pending) return MESSAGE_GENERIC;
    const result = await send(documentId, pending.request, true);
    if (result.ok) {
      started();
      return null;
    }
    return "error" in result ? result.error : MESSAGE_GENERIC;
  };

  return (
    <>
      <form onSubmit={submit} className="flex flex-col gap-4" aria-busy={isLoading}>
        {regenerating && (
          <fieldset className="flex flex-col gap-2">
            <legend id={kindLegendId} className="mb-1 font-medium">
              {REGENERATE_TEXT.kindLegend}
            </legend>
            <RadioGroup
              aria-labelledby={kindLegendId}
              value={choice}
              onValueChange={(value) => {
                if (isKindChoice(value)) setChoice(value);
              }}
              className="flex flex-col gap-2"
            >
              {KIND_OPTIONS.map((option) => {
                const id = `${kindIdPrefix}-${option.value}`;
                return (
                  <div key={option.value} className="flex items-center gap-2">
                    <RadioGroupItem id={id} value={option.value} />
                    <Label htmlFor={id} className="font-normal">
                      {option.label}
                    </Label>
                  </div>
                );
              })}
            </RadioGroup>
          </fieldset>
        )}
        {fields.detailLevel && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-medium">Detaljnivå</legend>
            {DETAIL_OPTIONS.map((option) => (
              <label key={option.value} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  className="accent-primary"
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
        )}
        {fields.outputLanguage ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-medium">Språk på studiemateriellet</legend>
            {LANGUAGE_OPTIONS.map((option) => (
              <label key={option.value} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  className="accent-primary"
                  name="outputLanguage"
                  value={option.value}
                  checked={outputLanguage === option.value}
                  onChange={() => setOutputLanguage(option.value)}
                />
                {option.label}
              </label>
            ))}
          </fieldset>
        ) : (
          <p className="text-sm">
            {storedOutputLanguage === "en"
              ? REGENERATE_TEXT.languageEn
              : REGENERATE_TEXT.languageNb}
          </p>
        )}
        <Button
          ref={submitRef}
          type="submit"
          variant={regenerating ? "outline" : "default"}
          className="self-start"
          aria-disabled={isLoading}
          aria-describedby={error ? errorId : undefined}
        >
          {isLoading
            ? REGENERATE_TEXT.starting
            : regenerating
              ? REGENERATE_TEXT.againButton
              : REGENERATE_TEXT.firstButton}
        </Button>
        {error && (
          <p id={errorId} role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        )}
      </form>
      <ConfirmEditsDialog
        editedCount={pending?.editedCount ?? null}
        onConfirm={confirm}
        onClose={() => setPending(null)}
        returnFocusTo={submitRef}
      />
    </>
  );
}
