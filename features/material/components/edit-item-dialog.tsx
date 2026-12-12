"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { Pencil } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  editFlashcard,
  editKeyConcept,
  editQuestion,
  editSummaryPoint,
  getQuestionEditDetail,
  type EditFailureCode,
  type EditResult,
  type QuestionEditDetail,
} from "../edit-actions";
import {
  DIALOG_TITLES,
  FIELD_LABELS,
  FIELD_MAX,
  MATERIAL_EDIT_TEXT,
  MESSAGE_ANSWERED,
  MESSAGE_LOAD_FAILED,
  MESSAGE_SAVE_FAILED,
  optionLabel,
} from "../messages";
import { chipPages } from "../source-document";
import { UnverifiedReason } from "./unverified-reason";

// "Rediger" on a material item (Story 4.1, FR28, UX-DR16, spec-4 sections
// 3–5): a Dialog with the fields of the item's type plus "Lagre" and
// "Avbryt". The fields start from the item's current values every time the
// dialog opens (the form is mounted only while open). A save calls the
// type's Server Action; a failure shows the server's message inline
// (role="alert") and keeps the text as typed; success closes the dialog
// (the action refreshes the list, focus returns to "Rediger").
// Double-click guards (as Story 3.2/3.4): a ref, not state, so two quick
// "Lagre" clicks send one action; while it runs the dialog cannot be closed
// (Esc, "Avbryt", outside); a press outside within DOUBLE_CLICK_GUARD_MS of
// opening is the rest of the click that opened it (E5), not a close.
// The Question dialog loads its values (the answer key, the one AD-9
// exception) through getQuestionEditDetail only when it opens; it also
// shows the source pages and, while unverified, the reason (decision 9),
// and a locked state when the Question already has an answer (decision 12).
// Field text carries the item's Output Language; labels are UI text (nb).
// Review patch round: "Lagre" with nothing changed (after the server's
// trimming) closes without any action call (E1: a no-op is not a save, so
// edited_by_user and the badge stay); aria-invalid only on the field a
// 23505 concerns (B4b/E7); a 55000 locks the Question dialog (E3); each
// "Riktig svar" radio is described by its option text (E8); the answered
// "Rediger" is aria-disabled and stays in the tab order (B4a).

/** A press outside this soon after opening is the opening click's rest (E5). */
export const DOUBLE_CLICK_GUARD_MS = 500;

/** A value as the edit RPCs store it: JavaScript's trim (= _material_trim). */
export function trimmed(value: string): string {
  return value.trim();
}

/** A key concept term as edit_key_concept stores it (= _material_collapse). */
export function collapsed(value: string): string {
  return value.trim().replace(/\s+/gu, " ");
}

type FormContext = {
  /** Set while a save runs: blocks a second save and every close. */
  busy: { current: boolean };
  close: () => void;
};

/**
 * `locked` (a Question with an answer, decision 12 / review B4a): while the
 * dialog is closed, "Rediger" is aria-disabled with "Besvart — kan ikke
 * redigeres" as its description, stays in the tab order, and has no click
 * handler, no DialogTrigger and no aria-haspopup. While the dialog is open
 * it stays mounted even if `locked` turns true underneath it (the list is
 * revalidated after a 55000, review E3), so the locked state inside the
 * dialog is shown; on close, focus goes to whichever "Rediger" now exists.
 */
function EditDialog({
  title,
  children,
  locked = false,
}: {
  title: string;
  children: (context: FormContext) => ReactNode;
  locked?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const busy = useRef(false);
  const openedAt = useRef(0);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const hintId = useId();

  const onOpenChange = (next: boolean) => {
    if (busy.current) return;
    if (next) openedAt.current = Date.now();
    setOpen(next);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {locked && !open ? (
        <span lang="nb" className="inline-flex items-center gap-2">
          <Button
            ref={buttonRef}
            type="button"
            variant="ghost"
            size="sm"
            aria-disabled="true"
            aria-describedby={hintId}
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          >
            <Pencil aria-hidden="true" />
            {MATERIAL_EDIT_TEXT.edit}
          </Button>
          <span id={hintId} className="text-xs text-muted-foreground">
            {MATERIAL_EDIT_TEXT.answeredHint}
          </span>
        </span>
      ) : (
        <DialogTrigger asChild>
          <Button ref={buttonRef} type="button" variant="ghost" size="sm" lang="nb">
            <Pencil aria-hidden="true" />
            {MATERIAL_EDIT_TEXT.edit}
          </Button>
        </DialogTrigger>
      )}
      {/* The stock close button (English sr-only label) is hidden; "Avbryt"
          and Esc still close the dialog. */}
      <DialogContent
        lang="nb"
        aria-describedby={undefined}
        className="max-h-[90svh] overflow-y-auto [&>button:last-child]:hidden"
        onPointerDownOutside={(event) => {
          if (busy.current || Date.now() - openedAt.current < DOUBLE_CLICK_GUARD_MS) {
            event.preventDefault();
          }
        }}
        onCloseAutoFocus={(event) => {
          // The trigger may have been replaced by the locked button meanwhile
          // (E3): focus whichever "Rediger" exists after the re-render.
          event.preventDefault();
          setTimeout(() => buttonRef.current?.focus(), 0);
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {children({ busy, close: () => setOpen(false) })}
      </DialogContent>
    </Dialog>
  );
}

/** Focuses the element once, when it mounts. */
function focusOnMount(element: HTMLElement | null): void {
  element?.focus();
}

/**
 * "Avbryt" (always) and "Lagre" (unless `canSave` is false). `focusCancel`:
 * the body replaced a form that had focus (E3 lock), so focus "Avbryt".
 */
function Footer({
  saving,
  canSave = true,
  focusCancel = false,
}: {
  saving: boolean;
  canSave?: boolean;
  focusCancel?: boolean;
}) {
  return (
    <DialogFooter className="gap-2">
      <DialogClose asChild>
        <Button type="button" variant="outline" ref={focusCancel ? focusOnMount : undefined}>
          {MATERIAL_EDIT_TEXT.cancel}
        </Button>
      </DialogClose>
      {canSave && (
        <Button
          type="submit"
          aria-disabled={saving || undefined}
          aria-busy={saving || undefined}
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        >
          {MATERIAL_EDIT_TEXT.save}
        </Button>
      )}
    </DialogFooter>
  );
}

type FieldState = {
  saving: boolean;
  /** The inline error's id while one is shown: every field points at it. */
  describedBy: string | undefined;
  /** The error is a duplicate (23505): only the term / Question text field is invalid. */
  duplicate: boolean;
};

type FormError = { message: string; code?: EditFailureCode };

/**
 * The form of a dialog: runs `save` once at a time, shows its error inline
 * and closes the dialog on success. The values live in the caller, so a
 * failure keeps them. `unchanged` (E1): nothing differs from the values
 * the dialog opened with, as the server would store them, so "Lagre"
 * closes without calling the action. `onAnswered` (E3): a 55000 replaces
 * the form with the locked state instead of an inline error.
 */
function SaveForm({
  context,
  save,
  unchanged,
  onAnswered,
  children,
}: {
  context: FormContext;
  save: () => Promise<EditResult<unknown>>;
  unchanged: () => boolean;
  onAnswered?: () => void;
  children: (state: FieldState) => ReactNode;
}) {
  const errorId = useId();
  const [error, setError] = useState<FormError | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (context.busy.current) return;
    if (unchanged()) {
      context.close();
      return;
    }
    context.busy.current = true;
    setError(null);
    setSaving(true);
    let saved = false;
    let answered = false;
    try {
      const result = await save();
      if (result.ok) saved = true;
      else if (result.code === "answered" && onAnswered) answered = true;
      else setError({ message: result.error, code: result.code });
    } catch {
      setError({ message: MESSAGE_SAVE_FAILED });
    } finally {
      context.busy.current = false;
      setSaving(false);
    }
    if (saved) context.close();
    if (answered) onAnswered?.();
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {children({
        saving,
        describedBy: error ? errorId : undefined,
        duplicate: error?.code === "duplicate",
      })}
      {error && (
        <p id={errorId} role="alert" className="text-sm text-destructive-text">
          {error.message}
        </p>
      )}
      <Footer saving={saving} />
    </form>
  );
}

function TextField({
  label,
  value,
  onChange,
  max,
  multiline,
  lang,
  state,
  fieldRef,
  id: givenId,
  duplicateField = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  max: number;
  multiline?: boolean;
  lang: string;
  state: FieldState;
  fieldRef?: (element: HTMLElement | null) => void;
  /** An id another element refers to (E8: the option text of a radio). */
  id?: string;
  /** The field a duplicate (23505) concerns: the term or the Question text. */
  duplicateField?: boolean;
}) {
  const ownId = useId();
  const id = givenId ?? ownId;
  const shared = {
    id,
    value,
    lang,
    maxLength: max,
    readOnly: state.saving,
    autoComplete: "off",
    // B4b/E7: only the field the error concerns is invalid; a 22023 the
    // server cannot attribute, 55000, P0002 or a network error marks none.
    "aria-invalid": state.duplicate && duplicateField ? true : undefined,
    "aria-describedby": state.describedBy,
  } as const;
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      {multiline ? (
        <Textarea {...shared} ref={fieldRef} rows={3} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <Input {...shared} ref={fieldRef} onChange={(event) => onChange(event.target.value)} />
      )}
    </div>
  );
}

export function EditSummaryPointButton({ id, text, lang }: { id: string; text: string; lang: string }) {
  return (
    <EditDialog title={DIALOG_TITLES.summaryPoint}>
      {(context) => <SummaryPointForm context={context} id={id} text={text} lang={lang} />}
    </EditDialog>
  );
}

function SummaryPointForm({
  context,
  id,
  text,
  lang,
}: {
  context: FormContext;
  id: string;
  text: string;
  lang: string;
}) {
  const [value, setValue] = useState(text);
  return (
    <SaveForm
      context={context}
      save={() => editSummaryPoint(id, value)}
      unchanged={() => trimmed(value) === trimmed(text)}
    >
      {(state) => (
        <TextField
          label={FIELD_LABELS.text}
          value={value}
          onChange={setValue}
          max={FIELD_MAX.text}
          multiline
          lang={lang}
          state={state}
        />
      )}
    </SaveForm>
  );
}

export function EditKeyConceptButton({
  id,
  term,
  definition,
  lang,
}: {
  id: string;
  term: string;
  definition: string;
  lang: string;
}) {
  return (
    <EditDialog title={DIALOG_TITLES.keyConcept}>
      {(context) => (
        <KeyConceptForm context={context} id={id} term={term} definition={definition} lang={lang} />
      )}
    </EditDialog>
  );
}

function KeyConceptForm({
  context,
  id,
  term,
  definition,
  lang,
}: {
  context: FormContext;
  id: string;
  term: string;
  definition: string;
  lang: string;
}) {
  const [termValue, setTerm] = useState(term);
  const [definitionValue, setDefinition] = useState(definition);
  return (
    <SaveForm
      context={context}
      save={() => editKeyConcept(id, termValue, definitionValue)}
      unchanged={() =>
        collapsed(termValue) === collapsed(term) && trimmed(definitionValue) === trimmed(definition)
      }
    >
      {(state) => (
        <>
          <TextField
            label={FIELD_LABELS.term}
            value={termValue}
            onChange={setTerm}
            max={FIELD_MAX.term}
            lang={lang}
            state={state}
            duplicateField
          />
          <TextField
            label={FIELD_LABELS.definition}
            value={definitionValue}
            onChange={setDefinition}
            max={FIELD_MAX.definition}
            multiline
            lang={lang}
            state={state}
          />
        </>
      )}
    </SaveForm>
  );
}

export function EditFlashcardButton({
  id,
  front,
  back,
  lang,
}: {
  id: string;
  front: string;
  back: string;
  lang: string;
}) {
  return (
    <EditDialog title={DIALOG_TITLES.flashcard}>
      {(context) => <FlashcardForm context={context} id={id} front={front} back={back} lang={lang} />}
    </EditDialog>
  );
}

function FlashcardForm({
  context,
  id,
  front,
  back,
  lang,
}: {
  context: FormContext;
  id: string;
  front: string;
  back: string;
  lang: string;
}) {
  const [frontValue, setFront] = useState(front);
  const [backValue, setBack] = useState(back);
  return (
    <SaveForm
      context={context}
      save={() => editFlashcard(id, frontValue, backValue)}
      unchanged={() => trimmed(frontValue) === trimmed(front) && trimmed(backValue) === trimmed(back)}
    >
      {(state) => (
        <>
          <TextField
            label={FIELD_LABELS.front}
            value={frontValue}
            onChange={setFront}
            max={FIELD_MAX.front}
            multiline
            lang={lang}
            state={state}
          />
          <TextField
            label={FIELD_LABELS.back}
            value={backValue}
            onChange={setBack}
            max={FIELD_MAX.back}
            multiline
            lang={lang}
            state={state}
          />
        </>
      )}
    </SaveForm>
  );
}

/**
 * "Rediger" on a Question. `answered` (listQuestions' hasAnswers): the
 * button is aria-disabled with "Besvart — kan ikke redigeres" next to it
 * as its description (decision 12, review B4a): it stays in the tab order
 * so the hint is read when tabbing, but it has no click handler, no
 * DialogTrigger and no aria-haspopup, so no dialog or read can happen.
 */
export function EditQuestionButton({
  id,
  lang,
  answered,
}: {
  id: string;
  lang: string;
  answered: boolean;
}) {
  return (
    <EditDialog title={DIALOG_TITLES.question} locked={answered}>
      {(context) => <QuestionDialogBody context={context} id={id} lang={lang} />}
    </EditDialog>
  );
}

type Loaded =
  | { status: "loading" }
  | { status: "failed"; message: string }
  | { status: "ready"; detail: QuestionEditDetail }
  /** "Lagre" got 55000: answered in another tab meanwhile (E3). */
  | { status: "answered" };

function QuestionDialogBody({ context, id, lang }: { context: FormContext; id: string; lang: string }) {
  const [state, setState] = useState<Loaded>({ status: "loading" });

  useEffect(() => {
    let live = true;
    getQuestionEditDetail(id).then(
      (result) => {
        if (!live) return;
        setState(result.ok ? { status: "ready", detail: result.data } : { status: "failed", message: result.error });
      },
      () => {
        if (live) setState({ status: "failed", message: MESSAGE_LOAD_FAILED });
      },
    );
    return () => {
      live = false;
    };
  }, [id]);

  if (state.status === "loading") {
    return (
      <>
        <p aria-busy="true" className="text-muted-foreground">
          {MATERIAL_EDIT_TEXT.loading}
        </p>
        <Footer saving={false} canSave={false} />
      </>
    );
  }
  if (state.status !== "ready" || state.detail.hasAnswers) {
    return (
      <>
        <p role="alert" className="text-sm">
          {state.status === "failed" ? state.message : MESSAGE_ANSWERED}
        </p>
        <Footer saving={false} canSave={false} focusCancel={state.status === "answered"} />
      </>
    );
  }
  return (
    <QuestionForm
      context={context}
      detail={state.detail}
      lang={lang}
      onAnswered={() => setState({ status: "answered" })}
    />
  );
}

function QuestionForm({
  context,
  detail,
  lang,
  onAnswered,
}: {
  context: FormContext;
  detail: QuestionEditDetail;
  lang: string;
  onAnswered: () => void;
}) {
  const multipleChoice = detail.type === "multiple_choice";
  const [question, setQuestion] = useState(detail.question);
  const [options, setOptions] = useState<string[]>(() =>
    Array.from({ length: 4 }, (_, index) => detail.options?.[index] ?? ""),
  );
  const [correctOption, setCorrectOption] = useState(detail.correctOption ?? 0);
  const [explanation, setExplanation] = useState(detail.explanation ?? "");
  const [modelAnswer, setModelAnswer] = useState(detail.modelAnswer ?? "");
  const correctLabelId = useId();
  const pages = chipPages(detail.sourcePages);

  // The values replace the loading text: focus the first field.
  const focused = useRef(false);
  const focusFirst = (element: HTMLElement | null) => {
    if (element && !focused.current) {
      focused.current = true;
      element.focus();
    }
  };

  const save = () =>
    editQuestion(
      detail.id,
      multipleChoice
        ? { type: "multiple_choice", question, options, correctOption, explanation }
        : { type: "short_answer", question, modelAnswer },
    );

  // E1: the type's fields as the RPC would store them, against the loaded values.
  const unchanged = () =>
    trimmed(question) === trimmed(detail.question) &&
    (multipleChoice
      ? options.every((option, index) => trimmed(option) === trimmed(detail.options?.[index] ?? "")) &&
        correctOption === (detail.correctOption ?? 0) &&
        trimmed(explanation) === trimmed(detail.explanation ?? "")
      : trimmed(modelAnswer) === trimmed(detail.modelAnswer ?? ""));

  return (
    <SaveForm context={context} save={save} unchanged={unchanged} onAnswered={onAnswered}>
      {(state) => (
        <>
          {(pages.length > 0 || detail.unverifiedReason) && (
            <div className="flex flex-col gap-1">
              {pages.length > 0 && (
                <p className="text-sm text-muted-foreground">Kilde: s. {pages.join(", ")}</p>
              )}
              {detail.unverifiedReason && <UnverifiedReason reason={detail.unverifiedReason} lang={lang} />}
            </div>
          )}
          <TextField
            label={FIELD_LABELS.question}
            value={question}
            onChange={setQuestion}
            max={FIELD_MAX.question}
            multiline
            lang={lang}
            state={state}
            fieldRef={focusFirst}
            duplicateField
          />
          {multipleChoice ? (
            <>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-sm font-medium">{FIELD_LABELS.options}</legend>
                {options.map((option, index) => (
                  <TextField
                    key={index}
                    label={optionLabel(index)}
                    value={option}
                    onChange={(value) =>
                      setOptions((current) => current.map((item, i) => (i === index ? value : item)))
                    }
                    max={FIELD_MAX.option}
                    lang={lang}
                    state={state}
                  />
                ))}
              </fieldset>
              <div className="flex flex-col gap-2">
                <Label id={correctLabelId}>{FIELD_LABELS.correctOption}</Label>
                <RadioGroup
                  aria-labelledby={correctLabelId}
                  value={String(correctOption)}
                  onValueChange={(value) => {
                    if (!state.saving) setCorrectOption(Number(value));
                  }}
                  aria-readonly={state.saving || undefined}
                  className="flex flex-wrap gap-4"
                >
                  {options.map((option, index) => (
                    <CorrectOptionItem key={index} index={index} text={option} lang={lang} />
                  ))}
                </RadioGroup>
              </div>
              <TextField
                label={FIELD_LABELS.explanation}
                value={explanation}
                onChange={setExplanation}
                max={FIELD_MAX.explanation}
                multiline
                lang={lang}
                state={state}
              />
            </>
          ) : (
            <TextField
              label={FIELD_LABELS.modelAnswer}
              value={modelAnswer}
              onChange={setModelAnswer}
              max={FIELD_MAX.modelAnswer}
              multiline
              lang={lang}
              state={state}
            />
          )}
        </>
      )}
    </SaveForm>
  );
}

/**
 * One "Riktig svar" radio, named "Alternativ N" and described by a hidden
 * copy of that option's current text (E8), so a screen reader says which
 * answer it is. A hidden element still counts when referenced by
 * aria-describedby, and it is never read on its own.
 */
function CorrectOptionItem({ index, text, lang }: { index: number; text: string; lang: string }) {
  const id = useId();
  const textId = useId();
  return (
    <div className="flex items-center gap-2">
      <RadioGroupItem id={id} value={String(index)} aria-describedby={textId} />
      <Label htmlFor={id} className="font-normal">
        {optionLabel(index)}
      </Label>
      <span id={textId} lang={lang} hidden>
        {text}
      </span>
    </div>
  );
}
