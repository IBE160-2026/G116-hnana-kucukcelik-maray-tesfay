// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FlashcardList } from "@/features/generation/components/flashcard-list";
import { KeyConceptList } from "@/features/generation/components/key-concept-list";
import { QuestionList } from "@/features/generation/components/question-list";
import { SummaryList } from "@/features/generation/components/summary-list";
import type { QuestionListView } from "@/features/generation/queries";
import {
  DeleteItemButton,
  EditFlashcardButton,
  EditKeyConceptButton,
  EditQuestionButton,
  EditSummaryPointButton,
} from "@/features/material";
import { DOUBLE_CLICK_GUARD_MS } from "@/features/material/components/edit-item-dialog";
import type { DeleteResult } from "@/features/material/delete-actions";
import type { EditResult, QuestionEditDetail } from "@/features/material/edit-actions";
import {
  MESSAGE_ANSWERED,
  MESSAGE_DUPLICATE,
  MESSAGE_LOAD_FAILED,
  MESSAGE_SAVE_FAILED,
} from "@/features/material/messages";

// Story 4.1 + 4.2 in jsdom: the edit dialogs (fields and titles of section
// 5, save success closes, inline 23505/55000/generic errors keep the text,
// a double click on "Lagre" sends one action, the Question dialog loads its
// values only when opened and is locked when answered), the delete
// AlertDialog (cancel, confirm once, inline error) and the lists (buttons on
// every item, "Redigert av deg" only for edited items, a disabled "Rediger"
// with "Besvart — kan ikke redigeres" for answered Questions, "Slett" always
// active). The Server Actions are mocked.

const actions = vi.hoisted(() => ({
  editSummaryPoint: vi.fn<(id: string, text: string) => Promise<EditResult<unknown>>>(),
  editKeyConcept: vi.fn<(id: string, term: string, definition: string) => Promise<EditResult<unknown>>>(),
  editFlashcard: vi.fn<(id: string, front: string, back: string) => Promise<EditResult<unknown>>>(),
  editQuestion: vi.fn<(id: string, input: unknown) => Promise<EditResult<unknown>>>(),
  getQuestionEditDetail: vi.fn<(id: string) => Promise<EditResult<QuestionEditDetail>>>(),
}));
const deletes = vi.hoisted(() => ({
  deleteSummaryPoint: vi.fn<(id: string) => Promise<DeleteResult>>(),
  deleteKeyConcept: vi.fn<(id: string) => Promise<DeleteResult>>(),
  deleteFlashcard: vi.fn<(id: string) => Promise<DeleteResult>>(),
  deleteQuestion: vi.fn<(id: string) => Promise<DeleteResult>>(),
}));
vi.mock("@/features/material/edit-actions", () => actions);
vi.mock("@/features/material/delete-actions", () => deletes);
vi.mock("@/features/documents/source-view-actions", () => ({ createSourceSignedUrl: vi.fn() }));
vi.mock("@/features/documents/queries", () => ({ getDocumentPageText: vi.fn(async () => "") }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));

const ID = "5b0f7c39-3d7a-4c43-9e83-1f6a3b5c2d10";
const ok = { ok: true as const, data: {} };

const MC: QuestionEditDetail = {
  id: ID,
  type: "multiple_choice",
  question: "Hva er 2 + 2?",
  options: ["3", "4", "5", "6"],
  correctOption: 1,
  explanation: "Fordi.",
  modelAnswer: null,
  editedByUser: false,
  hasAnswers: false,
  sourcePages: [3, 1],
  unverifiedReason: "Fant ikke dette i kilden.",
};

const SA: QuestionEditDetail = {
  id: ID,
  type: "short_answer",
  question: "Forklar normalisering.",
  options: null,
  correctOption: null,
  explanation: null,
  modelAnswer: "Å fjerne redundans.",
  editedByUser: true,
  hasAnswers: false,
  sourcePages: [2],
  unverifiedReason: null,
};

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  for (const mock of [...Object.values(actions), ...Object.values(deletes)]) mock.mockReset();
});

/** Opens the dialog behind the first "Rediger" and waits past the E5 guard. */
async function openEdit(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Rediger" }));
  return screen.findByRole("dialog");
}

describe("EditItemDialog: summary point, key concept, flashcard", () => {
  it("opens with the title, the field and the current text; Lagre saves and closes", async () => {
    const user = userEvent.setup();
    actions.editSummaryPoint.mockResolvedValue(ok);
    render(<EditSummaryPointButton id={ID} text="Gammel tekst" lang="nb" />);
    const dialog = await openEdit(user);
    expect(within(dialog).getByRole("heading", { name: "Rediger sammendragspunkt" })).toBeTruthy();
    const field = within(dialog).getByLabelText("Tekst") as HTMLTextAreaElement;
    expect(field.value).toBe("Gammel tekst");
    expect(field.maxLength).toBe(4000);
    await user.clear(field);
    await user.type(field, "Ny tekst");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(actions.editSummaryPoint).toHaveBeenCalledWith(ID, "Ny tekst");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("Avbryt closes without saving; reopening starts from the stored text", async () => {
    const user = userEvent.setup();
    render(<EditSummaryPointButton id={ID} text="Lagret" lang="nb" />);
    let dialog = await openEdit(user);
    await user.type(within(dialog).getByLabelText("Tekst"), " endret");
    await user.click(within(dialog).getByRole("button", { name: "Avbryt" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    dialog = await openEdit(user);
    expect((within(dialog).getByLabelText("Tekst") as HTMLTextAreaElement).value).toBe("Lagret");
    expect(actions.editSummaryPoint).not.toHaveBeenCalled();
  });

  it.each([
    [MESSAGE_DUPLICATE, "duplicate" as const],
    [MESSAGE_SAVE_FAILED, undefined],
  ])("a failure (%s) is shown inline; the text is kept and the dialog stays open", async (message, code) => {
    const user = userEvent.setup();
    actions.editKeyConcept.mockResolvedValue({ ok: false, error: message, code });
    render(<EditKeyConceptButton id={ID} term="Begrep A" definition="Def" lang="nb" />);
    const dialog = await openEdit(user);
    expect(within(dialog).getByRole("heading", { name: "Rediger nøkkelbegrep" })).toBeTruthy();
    const term = within(dialog).getByLabelText("Begrep") as HTMLInputElement;
    await user.clear(term);
    await user.type(term, "Begrep B");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(message);
    expect(term.value).toBe("Begrep B");
    const definition = within(dialog).getByLabelText("Forklaring") as HTMLTextAreaElement;
    expect(definition.value).toBe("Def");
    // B4b/E7: only the term is invalid, and only for a duplicate; both
    // fields point at the alert.
    expect(term.getAttribute("aria-invalid")).toBe(code ? "true" : null);
    expect(definition.getAttribute("aria-invalid")).toBeNull();
    const alert = within(dialog).getByRole("alert");
    expect(term.getAttribute("aria-describedby")).toBe(alert.id);
    expect(definition.getAttribute("aria-describedby")).toBe(alert.id);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("a rejected action call shows the generic text", async () => {
    const user = userEvent.setup();
    actions.editFlashcard.mockRejectedValue(new Error("session_expired"));
    render(<EditFlashcardButton id={ID} front="F" back="B" lang="en" />);
    const dialog = await openEdit(user);
    expect(within(dialog).getByRole("heading", { name: "Rediger kort" })).toBeTruthy();
    expect(within(dialog).getByLabelText("Forside").getAttribute("lang")).toBe("en");
    expect(within(dialog).getByLabelText("Bakside")).toBeTruthy();
    await user.type(within(dialog).getByLabelText("Bakside"), "2");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(MESSAGE_SAVE_FAILED);
    for (const field of [within(dialog).getByLabelText("Forside"), within(dialog).getByLabelText("Bakside")]) {
      expect(field.getAttribute("aria-invalid")).toBeNull();
    }
  });

  it("a double click on Lagre sends one action; Esc cannot close while it runs", async () => {
    const user = userEvent.setup();
    let resolve: (value: EditResult<unknown>) => void = () => {};
    actions.editFlashcard.mockImplementation(() => new Promise((r) => (resolve = r)));
    render(<EditFlashcardButton id={ID} front="F" back="B" lang="nb" />);
    const dialog = await openEdit(user);
    await user.type(within(dialog).getByLabelText("Forside"), "2");
    const save = within(dialog).getByRole("button", { name: "Lagre" });
    await user.dblClick(save);
    fireEvent.click(save);
    expect(actions.editFlashcard).toHaveBeenCalledTimes(1);
    expect(save.getAttribute("aria-disabled")).toBe("true");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeTruthy();
    await act(async () => resolve(ok));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("E5: a press outside right after opening does not close the dialog", async () => {
    const user = userEvent.setup();
    render(<EditSummaryPointButton id={ID} text="T" lang="nb" />);
    await openEdit(user);
    expect(DOUBLE_CLICK_GUARD_MS).toBe(500);
    // Radix listens for a press outside after a tick; user-event's pointer
    // reaches it (fireEvent's bare pointerdown does not), as in
    // weak-points-list.test.tsx. The modal sets pointer-events: none behind it.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const pointer = userEvent.setup({ pointerEventsCheck: 0 });
    await pointer.pointer({ keys: "[MouseLeft]", target: document.body });
    expect(screen.getByRole("dialog")).toBeTruthy();
    // After the guard window the same press closes it.
    const later = Date.now() + DOUBLE_CLICK_GUARD_MS + 1;
    const now = vi.spyOn(Date, "now").mockReturnValue(later);
    await pointer.pointer({ keys: "[MouseLeft]", target: document.body });
    now.mockRestore();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("EditQuestionButton", () => {
  it("loads the values only when opened; multiple choice shows options, Riktig svar, Forklaring, source and reason", async () => {
    const user = userEvent.setup();
    actions.getQuestionEditDetail.mockResolvedValue({ ok: true, data: MC });
    actions.editQuestion.mockResolvedValue(ok);
    render(<EditQuestionButton id={ID} lang="nb" answered={false} />);
    expect(actions.getQuestionEditDetail).not.toHaveBeenCalled();
    const dialog = await openEdit(user);
    expect(within(dialog).getByRole("heading", { name: "Rediger spørsmål" })).toBeTruthy();
    expect(actions.getQuestionEditDetail).toHaveBeenCalledWith(ID);
    const question = (await within(dialog).findByLabelText("Spørsmål")) as HTMLTextAreaElement;
    expect(question.value).toBe("Hva er 2 + 2?");
    expect(within(dialog).getByRole("group", { name: "Svaralternativer" })).toBeTruthy();
    expect([1, 2, 3, 4].map((n) => (within(dialog).getByRole("textbox", { name: `Alternativ ${n}` }) as HTMLInputElement).value)).toEqual(["3", "4", "5", "6"]);
    const radios = within(within(dialog).getByRole("radiogroup", { name: "Riktig svar" })).getAllByRole("radio");
    expect(radios).toHaveLength(4);
    expect(radios[1].getAttribute("aria-checked")).toBe("true");
    expect((within(dialog).getByLabelText("Forklaring") as HTMLTextAreaElement).value).toBe("Fordi.");
    expect(within(dialog).getByText("Kilde: s. 1, 3")).toBeTruthy();
    expect(within(dialog).getByText("Fant ikke dette i kilden.")).toBeTruthy();
    expect(within(dialog).queryByLabelText("Fasitsvar")).toBeNull();

    await user.click(radios[2]);
    const option = within(dialog).getByRole("textbox", { name: "Alternativ 4" });
    await user.clear(option);
    await user.type(option, "7");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(actions.editQuestion).toHaveBeenCalledWith(ID, {
      type: "multiple_choice",
      question: "Hva er 2 + 2?",
      options: ["3", "4", "5", "7"],
      correctOption: 2,
      explanation: "Fordi.",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("short answer: Spørsmål and Fasitsvar only", async () => {
    const user = userEvent.setup();
    actions.getQuestionEditDetail.mockResolvedValue({ ok: true, data: SA });
    actions.editQuestion.mockResolvedValue(ok);
    render(<EditQuestionButton id={ID} lang="nb" answered={false} />);
    const dialog = await openEdit(user);
    const answer = (await within(dialog).findByLabelText("Fasitsvar")) as HTMLTextAreaElement;
    expect(answer.value).toBe("Å fjerne redundans.");
    expect(within(dialog).queryByRole("radiogroup")).toBeNull();
    expect(within(dialog).queryByLabelText("Forklaring")).toBeNull();
    await user.type(answer, " Mer.");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(actions.editQuestion).toHaveBeenCalledWith(ID, {
      type: "short_answer",
      question: "Forklar normalisering.",
      modelAnswer: "Å fjerne redundans. Mer.",
    });
  });

  it("E3: 55000 on save switches to the locked state: the 55000 text and only Avbryt (focused)", async () => {
    const user = userEvent.setup();
    actions.getQuestionEditDetail.mockResolvedValue({ ok: true, data: SA });
    actions.editQuestion.mockResolvedValue({ ok: false, error: MESSAGE_ANSWERED, code: "answered" });
    render(<EditQuestionButton id={ID} lang="nb" answered={false} />);
    const dialog = await openEdit(user);
    const question = (await within(dialog).findByLabelText("Spørsmål")) as HTMLTextAreaElement;
    await user.type(question, " Endret");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(MESSAGE_ANSWERED);
    expect(within(dialog).queryByLabelText("Spørsmål")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Lagre" })).toBeNull();
    // Only Avbryt (the stock close X is hidden by CSS, as in every dialog).
    expect(within(dialog).getAllByRole("button").filter((b) => b.textContent !== "Close").map((b) => b.textContent)).toEqual(["Avbryt"]);
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Avbryt" }));
    expect(actions.editQuestion).toHaveBeenCalledTimes(1);
  });

  it("E3 in the real app: the 55000 revalidation re-renders the list with answered=true while the dialog is open — the dialog stays, locked, and Avbryt moves focus to the aria-disabled Rediger", async () => {
    const user = userEvent.setup();
    actions.getQuestionEditDetail.mockResolvedValue({ ok: true, data: SA });
    actions.editQuestion.mockResolvedValue({ ok: false, error: MESSAGE_ANSWERED, code: "answered" });
    const view = render(<EditQuestionButton id={ID} lang="nb" answered={false} />);
    const dialog = await openEdit(user);
    const question = (await within(dialog).findByLabelText("Spørsmål")) as HTMLTextAreaElement;
    await user.type(question, " Endret");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(MESSAGE_ANSWERED);
    // revalidatePath re-renders QuestionList: hasAnswers is now true.
    view.rerender(<EditQuestionButton id={ID} lang="nb" answered />);
    const still = screen.getByRole("dialog");
    expect(within(still).getByRole("alert").textContent).toBe(MESSAGE_ANSWERED);
    await user.click(within(still).getByRole("button", { name: "Avbryt" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const rediger = screen.getByRole("button", { name: "Rediger" });
    expect(rediger.getAttribute("aria-disabled")).toBe("true");
    expect(rediger.hasAttribute("aria-haspopup")).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(rediger));
  });

  it("an answered Question (hasAnswers in the detail) is locked: the text and no Lagre", async () => {
    const user = userEvent.setup();
    actions.getQuestionEditDetail.mockResolvedValue({ ok: true, data: { ...MC, hasAnswers: true } });
    render(<EditQuestionButton id={ID} lang="nb" answered={false} />);
    const dialog = await openEdit(user);
    expect((await within(dialog).findByRole("alert")).textContent).toBe(MESSAGE_ANSWERED);
    expect(within(dialog).queryByRole("button", { name: "Lagre" })).toBeNull();
    expect(within(dialog).queryByLabelText("Spørsmål")).toBeNull();
  });

  it("a failed load shows the load text and Avbryt", async () => {
    const user = userEvent.setup();
    actions.getQuestionEditDetail.mockResolvedValue({ ok: false, error: MESSAGE_LOAD_FAILED });
    render(<EditQuestionButton id={ID} lang="nb" answered={false} />);
    const dialog = await openEdit(user);
    expect((await within(dialog).findByRole("alert")).textContent).toBe(MESSAGE_LOAD_FAILED);
    expect(within(dialog).getByRole("button", { name: "Avbryt" })).toBeTruthy();
  });

  it("answered in the list: Rediger is aria-disabled, focusable, described by the hint, and opens nothing", async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Før</button>
        <EditQuestionButton id={ID} lang="nb" answered />
      </>,
    );
    const button = screen.getByRole("button", { name: "Rediger" }) as HTMLButtonElement;
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.hasAttribute("aria-haspopup")).toBe(false);
    expect(button.hasAttribute("aria-expanded")).toBe(false);
    const hint = screen.getByText("Besvart — kan ikke redigeres");
    expect(button.getAttribute("aria-describedby")).toBe(hint.id);
    // In the tab order (B4a).
    screen.getByRole("button", { name: "Før" }).focus();
    await user.tab();
    expect(document.activeElement).toBe(button);
    // Not tautological (V5): with any disabled attribute removed, a click,
    // Enter and Space still open no dialog and load nothing.
    button.removeAttribute("disabled");
    expect(button.disabled).toBe(false);
    await user.click(button);
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    fireEvent.click(button);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.getQuestionEditDetail).not.toHaveBeenCalled();
  });
});

describe("DeleteItemButton", () => {
  it("asks first; Avbryt deletes nothing", async () => {
    const user = userEvent.setup();
    render(<DeleteItemButton kind="flashcard" id={ID} />);
    await user.click(screen.getByRole("button", { name: "Slett" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByRole("heading", { name: "Slette dette elementet?" })).toBeTruthy();
    expect(within(dialog).getByText("Dette fjerner det permanent. Handlingen kan ikke angres.")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Avbryt" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(deletes.deleteFlashcard).not.toHaveBeenCalled();
  });

  it.each([
    ["summary_point", "deleteSummaryPoint"],
    ["key_concept", "deleteKeyConcept"],
    ["flashcard", "deleteFlashcard"],
    ["question", "deleteQuestion"],
  ] as const)("%s: Slett (destructive) confirms once, even on a double click, and closes", async (kind, action) => {
    const user = userEvent.setup();
    let resolve: (value: DeleteResult) => void = () => {};
    deletes[action].mockImplementation(() => new Promise((r) => (resolve = r)));
    render(
      <main>
        <h1>Sammendrag</h1>
        <DeleteItemButton kind={kind} id={ID} />
      </main>,
    );
    await user.click(screen.getByRole("button", { name: "Slett" }));
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "Slett" });
    expect(confirm.className).toContain("bg-destructive");
    await user.dblClick(confirm);
    expect(deletes[action]).toHaveBeenCalledTimes(1);
    expect(deletes[action]).toHaveBeenCalledWith(ID);
    await act(async () => resolve({ ok: true }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(document.activeElement?.tagName).toBe("H1"));
  });

  it("a failure is shown inline and the dialog stays open", async () => {
    const user = userEvent.setup();
    deletes.deleteQuestion.mockResolvedValue({ ok: false, error: MESSAGE_SAVE_FAILED });
    render(<DeleteItemButton kind="question" id={ID} />);
    await user.click(screen.getByRole("button", { name: "Slett" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Slett" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(MESSAGE_SAVE_FAILED);
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });
});

const verification = (editedByUser: boolean) => ({
  verificationStatus: "verified" as const,
  unverifiedReason: null,
  editedByUser,
  jobEnded: true,
});

describe("the lists", () => {
  it("SummaryList, KeyConceptList and FlashcardList: Rediger and Slett on every item, Redigert av deg only when edited", () => {
    render(
      <>
        <SummaryList
          sections={[
            {
              index: 0,
              title: "Del 1",
              firstPage: 1,
              lastPage: 2,
              lang: "nb",
              points: [
                { id: "s1", text: "Punkt 1", sourcePages: [1], ...verification(true) },
                { id: "s2", text: "Punkt 2", sourcePages: [2], ...verification(false) },
              ],
            },
          ]}
        />
        <KeyConceptList
          concepts={[{ id: "k1", term: "T", definition: "D", sourcePages: [1], lang: "nb", ...verification(true) }]}
        />
        <FlashcardList
          cards={[{ id: "f1", front: "F", back: "B", sourcePages: [1], lang: "nb", ...verification(false) }]}
        />
      </>,
    );
    expect(screen.getAllByRole("button", { name: "Rediger" })).toHaveLength(4);
    expect(screen.getAllByRole("button", { name: "Slett" })).toHaveLength(4);
    const edited = screen.getAllByText("Redigert av deg");
    expect(edited).toHaveLength(2);
    for (const mark of edited) {
      expect(mark.className).toContain("text-xs");
      expect(mark.className).toContain("text-muted-foreground");
    }
  });

  it("QuestionList: text and badge only; answered → Rediger disabled with the hint; Slett always active", () => {
    const questions: QuestionListView[] = [
      { id: "q1", type: "multiple_choice", question: "Ubesvart?", lang: "nb", hasAnswers: false, ...verification(false) },
      { id: "q2", type: "short_answer", question: "Besvart?", lang: "en", hasAnswers: true, ...verification(true) },
    ];
    render(<QuestionList questions={questions} />);
    const [first, second] = screen.getAllByRole("article");
    expect(within(first).getByText("Ubesvart?")).toBeTruthy();
    expect((within(first).getByRole("button", { name: "Rediger" }) as HTMLButtonElement).disabled).toBe(false);
    expect(within(first).queryByText("Besvart — kan ikke redigeres")).toBeNull();
    expect(within(first).queryByText("Redigert av deg")).toBeNull();
    expect(within(second).getByText("Besvart?").getAttribute("lang")).toBe("en");
    expect(within(second).getByRole("button", { name: "Rediger" }).getAttribute("aria-disabled")).toBe("true");
    expect(within(first).getByRole("button", { name: "Rediger" }).hasAttribute("aria-disabled")).toBe(false);
    expect(within(second).getByText("Besvart — kan ikke redigeres")).toBeTruthy();
    expect(within(second).getByText("Redigert av deg")).toBeTruthy();
    for (const button of screen.getAllByRole("button", { name: "Slett" })) {
      expect((button as HTMLButtonElement).disabled).toBe(false);
    }
    expect(screen.getAllByText("Verifisert")).toHaveLength(2);
    expect(screen.queryByText(/Kilde/)).toBeNull();
    expect(actions.getQuestionEditDetail).not.toHaveBeenCalled();
  });

  it("QuestionList: the empty state", () => {
    render(<QuestionList questions={[]} />);
    expect(screen.getByText("Ingen spørsmål ennå.")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Review patch round (Pass 1 rows E1, B4b/E7/V6, E8, V1, V3, V7).

/** The four text inputs, the Riktig svar radios and the rest of the MC dialog. */
async function openQuestion(user: ReturnType<typeof userEvent.setup>, detail: QuestionEditDetail) {
  actions.getQuestionEditDetail.mockResolvedValue({ ok: true, data: detail });
  render(<EditQuestionButton id={ID} lang="nb" answered={false} />);
  const dialog = await openEdit(user);
  const question = (await within(dialog).findByLabelText("Spørsmål")) as HTMLTextAreaElement;
  return { dialog, question };
}

describe("E1: Lagre with nothing changed closes without an action call", () => {
  it("summary point: unchanged and whitespace-only changes call nothing; a real change calls", async () => {
    const user = userEvent.setup();
    actions.editSummaryPoint.mockResolvedValue(ok);
    render(<EditSummaryPointButton id={ID} text="Lagret tekst" lang="nb" />);
    let dialog = await openEdit(user);
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    dialog = await openEdit(user);
    const field = within(dialog).getByLabelText("Tekst");
    await user.type(field, "  {Enter}\t");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.editSummaryPoint).not.toHaveBeenCalled();
    dialog = await openEdit(user);
    await user.type(within(dialog).getByLabelText("Tekst"), "!");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(actions.editSummaryPoint).toHaveBeenCalledWith(ID, "Lagret tekst!");
  });

  it("key concept: inner whitespace of the term collapses as the server stores it; a case change is a change", async () => {
    const user = userEvent.setup();
    actions.editKeyConcept.mockResolvedValue(ok);
    render(<EditKeyConceptButton id={ID} term="Primær nøkkel" definition="En nøkkel." lang="nb" />);
    let dialog = await openEdit(user);
    const term = within(dialog).getByLabelText("Begrep");
    await user.clear(term);
    await user.type(term, "  Primær    nøkkel ");
    await user.type(within(dialog).getByLabelText("Forklaring"), "{Enter} ");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.editKeyConcept).not.toHaveBeenCalled();
    dialog = await openEdit(user);
    const again = within(dialog).getByLabelText("Begrep");
    await user.clear(again);
    await user.type(again, "primær nøkkel");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(actions.editKeyConcept).toHaveBeenCalledWith(ID, "primær nøkkel", "En nøkkel.");
  });

  it("flashcard: whitespace on both sides calls nothing; a changed back calls", async () => {
    const user = userEvent.setup();
    actions.editFlashcard.mockResolvedValue(ok);
    render(<EditFlashcardButton id={ID} front="Forside?" back="Bakside." lang="nb" />);
    let dialog = await openEdit(user);
    await user.type(within(dialog).getByLabelText("Forside"), " ");
    await user.type(within(dialog).getByLabelText("Bakside"), "{Enter}");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.editFlashcard).not.toHaveBeenCalled();
    dialog = await openEdit(user);
    await user.type(within(dialog).getByLabelText("Bakside"), "x");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(actions.editFlashcard).toHaveBeenCalledWith(ID, "Forside?", "Bakside.x");
  });

  it("multiple choice: trimmed options and text call nothing; only a new correct option calls", async () => {
    const user = userEvent.setup();
    actions.editQuestion.mockResolvedValue(ok);
    const { dialog, question } = await openQuestion(user, MC);
    await user.type(question, " ");
    for (const n of [1, 2, 3, 4]) await user.type(within(dialog).getByRole("textbox", { name: `Alternativ ${n}` }), " ");
    await user.type(within(dialog).getByLabelText("Forklaring"), "{Enter}");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.editQuestion).not.toHaveBeenCalled();
    const reopened = await openEdit(user);
    await within(reopened).findByLabelText("Spørsmål");
    await user.click(within(reopened).getAllByRole("radio")[3]);
    await user.click(within(reopened).getByRole("button", { name: "Lagre" }));
    expect(actions.editQuestion).toHaveBeenCalledWith(ID, {
      type: "multiple_choice",
      question: "Hva er 2 + 2?",
      options: ["3", "4", "5", "6"],
      correctOption: 3,
      explanation: "Fordi.",
    });
  });

  it("short answer: a whitespace-only change to the model answer calls nothing", async () => {
    const user = userEvent.setup();
    const { dialog } = await openQuestion(user, SA);
    await user.type(within(dialog).getByLabelText("Fasitsvar"), "  ");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.editQuestion).not.toHaveBeenCalled();
  });
});

describe("B4b/E7: aria-invalid only on the field the error concerns", () => {
  it.each([
    ["multiple choice", MC],
    ["short answer", SA],
  ])("%s: a duplicate marks only Spørsmål; a generic error marks nothing; every field points at the alert", async (_name, detail) => {
    const user = userEvent.setup();
    actions.editQuestion.mockResolvedValueOnce({ ok: false, error: MESSAGE_DUPLICATE, code: "duplicate" });
    actions.editQuestion.mockResolvedValueOnce({ ok: false, error: MESSAGE_SAVE_FAILED });
    const { dialog, question } = await openQuestion(user, detail);
    await user.type(question, " Endret");
    const fields = () => within(dialog).getAllByRole("textbox");
    expect(fields().length).toBe(detail.type === "multiple_choice" ? 6 : 2);

    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    let alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toBe(MESSAGE_DUPLICATE);
    for (const field of fields()) {
      expect(field.getAttribute("aria-invalid"), field.id).toBe(field === question ? "true" : null);
      expect(field.getAttribute("aria-describedby")).toBe(alert.id);
    }

    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toBe(MESSAGE_SAVE_FAILED));
    alert = within(dialog).getByRole("alert");
    for (const field of fields()) {
      expect(field.getAttribute("aria-invalid")).toBeNull();
      expect(field.getAttribute("aria-describedby")).toBe(alert.id);
    }
  });
});

describe("E8: each Riktig svar radio is described by its option text", () => {
  it("the radios keep the names Alternativ N and are described by the current option text", async () => {
    const user = userEvent.setup();
    const { dialog } = await openQuestion(user, MC);
    const group = within(within(dialog).getByRole("radiogroup", { name: "Riktig svar" }));
    expect(group.getAllByRole("radio")).toHaveLength(4);
    for (const [n, text] of [[1, "3"], [2, "4"], [3, "5"], [4, "6"]] as const) {
      expect(group.getByRole("radio", { name: `Alternativ ${n}`, description: text })).toBeTruthy();
    }
    const option = within(dialog).getByRole("textbox", { name: "Alternativ 4" });
    await user.clear(option);
    await user.type(option, "Sju");
    expect(group.getByRole("radio", { name: "Alternativ 4", description: "Sju" })).toBeTruthy();
  });
});

describe("V7: maxLength on every field (FIELD_MAX)", () => {
  it("summary point, key concept and flashcard", async () => {
    const user = userEvent.setup();
    render(
      <>
        <EditSummaryPointButton id={ID} text="T" lang="nb" />
        <EditKeyConceptButton id={ID} term="T" definition="D" lang="nb" />
        <EditFlashcardButton id={ID} front="F" back="B" lang="nb" />
      </>,
    );
    const expected: [number, Record<string, number>][] = [
      [0, { Tekst: 4000 }],
      [1, { Begrep: 200, Forklaring: 1000 }],
      [2, { Forside: 500, Bakside: 2000 }],
    ];
    for (const [index, fields] of expected) {
      await user.click(screen.getAllByRole("button", { name: "Rediger" })[index]);
      const dialog = await screen.findByRole("dialog");
      for (const [label, max] of Object.entries(fields)) {
        expect((within(dialog).getByLabelText(label) as HTMLInputElement).maxLength, label).toBe(max);
      }
      await user.click(within(dialog).getByRole("button", { name: "Avbryt" }));
    }
  });

  it("multiple choice and short answer", async () => {
    const user = userEvent.setup();
    const { dialog, question } = await openQuestion(user, MC);
    expect(question.maxLength).toBe(1000);
    for (const n of [1, 2, 3, 4]) {
      expect((within(dialog).getByRole("textbox", { name: `Alternativ ${n}` }) as HTMLInputElement).maxLength).toBe(500);
    }
    expect((within(dialog).getByLabelText("Forklaring") as HTMLTextAreaElement).maxLength).toBe(2000);
    cleanup();
    const short = await openQuestion(user, SA);
    expect(short.question.maxLength).toBe(1000);
    expect((within(short.dialog).getByLabelText("Fasitsvar") as HTMLTextAreaElement).maxLength).toBe(2000);
  });
});

describe("V1: focus", () => {
  it.each([
    ["summary point", () => <EditSummaryPointButton id={ID} text="T" lang="nb" />, "Tekst"],
    ["key concept", () => <EditKeyConceptButton id={ID} term="T" definition="D" lang="nb" />, "Begrep"],
    ["flashcard", () => <EditFlashcardButton id={ID} front="F" back="B" lang="nb" />, "Forside"],
  ])("%s: the first field is focused on open", async (_name, element, label) => {
    const user = userEvent.setup();
    render(element());
    const dialog = await openEdit(user);
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByLabelText(label)));
  });

  it("Question: Spørsmål is focused once the values are loaded", async () => {
    const user = userEvent.setup();
    const { question } = await openQuestion(user, MC);
    await waitFor(() => expect(document.activeElement).toBe(question));
  });

  it("focus returns to Rediger after Esc, after Avbryt and after a successful save", async () => {
    const user = userEvent.setup();
    actions.editSummaryPoint.mockResolvedValue(ok);
    render(<EditSummaryPointButton id={ID} text="T" lang="nb" />);
    const trigger = screen.getByRole("button", { name: "Rediger" });

    await openEdit(user);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));

    let dialog = await openEdit(user);
    await user.click(within(dialog).getByRole("button", { name: "Avbryt" }));
    await waitFor(() => expect(document.activeElement).toBe(trigger));

    dialog = await openEdit(user);
    await user.type(within(dialog).getByLabelText("Tekst"), " ny");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(actions.editSummaryPoint).toHaveBeenCalledWith(ID, "T ny");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});

describe("V3: list wiring (the right action with the item's id)", () => {
  /** Slett on item `index`, confirmed. */
  async function deleteAt(user: ReturnType<typeof userEvent.setup>, index: number) {
    await user.click(screen.getAllByRole("button", { name: "Slett" })[index]);
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Slett" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  }

  it("SummaryList", async () => {
    const user = userEvent.setup();
    deletes.deleteSummaryPoint.mockResolvedValue({ ok: true });
    actions.editSummaryPoint.mockResolvedValue(ok);
    render(
      <SummaryList
        sections={[
          {
            index: 0,
            title: "Del 1",
            firstPage: 1,
            lastPage: 2,
            lang: "nb",
            points: [
              { id: "s1", text: "Punkt 1", sourcePages: [1], ...verification(false) },
              { id: "s2", text: "Punkt 2", sourcePages: [2], ...verification(false) },
            ],
          },
        ]}
      />,
    );
    await deleteAt(user, 1);
    expect(deletes.deleteSummaryPoint).toHaveBeenCalledExactlyOnceWith("s2");
    await user.click(screen.getAllByRole("button", { name: "Rediger" })[1]);
    const dialog = await screen.findByRole("dialog");
    const field = within(dialog).getByLabelText("Tekst") as HTMLTextAreaElement;
    expect(field.value).toBe("Punkt 2");
    await user.type(field, "!");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(actions.editSummaryPoint).toHaveBeenCalledExactlyOnceWith("s2", "Punkt 2!");
  });

  it("KeyConceptList", async () => {
    const user = userEvent.setup();
    deletes.deleteKeyConcept.mockResolvedValue({ ok: true });
    actions.editKeyConcept.mockResolvedValue(ok);
    render(
      <KeyConceptList
        concepts={[
          { id: "k1", term: "Begrep 1", definition: "Def 1", sourcePages: [1], lang: "nb", ...verification(false) },
          { id: "k2", term: "Begrep 2", definition: "Def 2", sourcePages: [2], lang: "en", ...verification(false) },
        ]}
      />,
    );
    await deleteAt(user, 0);
    expect(deletes.deleteKeyConcept).toHaveBeenCalledExactlyOnceWith("k1");
    await user.click(screen.getAllByRole("button", { name: "Rediger" })[1]);
    const dialog = await screen.findByRole("dialog");
    const term = within(dialog).getByLabelText("Begrep") as HTMLInputElement;
    expect(term.value).toBe("Begrep 2");
    expect(term.getAttribute("lang")).toBe("en");
    expect((within(dialog).getByLabelText("Forklaring") as HTMLTextAreaElement).value).toBe("Def 2");
    await user.type(term, "b");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(actions.editKeyConcept).toHaveBeenCalledExactlyOnceWith("k2", "Begrep 2b", "Def 2");
  });

  it("FlashcardList", async () => {
    const user = userEvent.setup();
    deletes.deleteFlashcard.mockResolvedValue({ ok: true });
    actions.editFlashcard.mockResolvedValue(ok);
    render(
      <FlashcardList
        cards={[
          { id: "f1", front: "F1", back: "B1", sourcePages: [1], lang: "nb", ...verification(false) },
          { id: "f2", front: "F2", back: "B2", sourcePages: [2], lang: "nb", ...verification(false) },
        ]}
      />,
    );
    await deleteAt(user, 1);
    expect(deletes.deleteFlashcard).toHaveBeenCalledExactlyOnceWith("f2");
    await user.click(screen.getAllByRole("button", { name: "Rediger" })[0]);
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText("Forside") as HTMLTextAreaElement).value).toBe("F1");
    const back = within(dialog).getByLabelText("Bakside") as HTMLTextAreaElement;
    expect(back.value).toBe("B1");
    await user.type(back, "+");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(actions.editFlashcard).toHaveBeenCalledExactlyOnceWith("f1", "F1", "B1+");
  });

  it("QuestionList", async () => {
    const user = userEvent.setup();
    deletes.deleteQuestion.mockResolvedValue({ ok: true });
    actions.editQuestion.mockResolvedValue(ok);
    actions.getQuestionEditDetail.mockImplementation(async (id) => ({
      ok: true,
      data: { ...SA, id, question: `Tekst ${id}?` },
    }));
    render(
      <QuestionList
        questions={[
          { id: "q1", type: "short_answer", question: "Tekst q1?", lang: "nb", hasAnswers: false, ...verification(false) },
          { id: "q2", type: "short_answer", question: "Tekst q2?", lang: "nb", hasAnswers: false, ...verification(false) },
        ]}
      />,
    );
    await deleteAt(user, 0);
    expect(deletes.deleteQuestion).toHaveBeenCalledExactlyOnceWith("q1");
    await user.click(screen.getAllByRole("button", { name: "Rediger" })[1]);
    const dialog = await screen.findByRole("dialog");
    const question = (await within(dialog).findByLabelText("Spørsmål")) as HTMLTextAreaElement;
    expect(actions.getQuestionEditDetail).toHaveBeenCalledExactlyOnceWith("q2");
    expect(question.value).toBe("Tekst q2?");
    await user.type(question, "!");
    await user.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(actions.editQuestion).toHaveBeenCalledExactlyOnceWith("q2", {
      type: "short_answer",
      question: "Tekst q2?!",
      modelAnswer: "Å fjerne redundans.",
    });
  });
});
