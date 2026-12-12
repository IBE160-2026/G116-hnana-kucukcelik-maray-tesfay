// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuizQuestionView } from "@/features/generation/queries";
import { SourceViewProvider } from "@/features/material";
import type { SourceDocument } from "@/features/material/source-document";
import type { AnswerResult } from "@/features/quiz/answer-action";
import {
  EMPTY_QUIZ,
  MESSAGE_EVALUATION_FAILED,
  MESSAGE_FEEDBACK_CAPPED,
  MESSAGE_GENERIC,
  MESSAGE_QUESTION_NOT_FOUND,
  MESSAGE_SESSION_GONE,
} from "@/features/quiz/messages";
import {
  ANSWER_TIMEOUT_MS,
  QuizSession,
  SLOW_AFTER_MS,
  type QuizScore,
} from "@/features/quiz/quiz-session";
import type { ShortAnswerActionResult, ShortAnswerData } from "@/features/quiz/short-answer-result";

// Short answers in the quiz session (features/quiz/quiz-session.tsx, Story
// 3.3) in the DOM, in the same attempt as multiple choice: the Textarea
// with its Label (I/O 4), "Svar" aria-disabled while empty or blank (I/O
// 29), Ctrl+Enter (I/O 5; plain Enter does nothing), in flight "Vurderer
// svaret ditt …" with a readOnly Textarea and one call only (I/O 6, the
// double-click guard), the 10 s line and the 20 s timeout (I/O 7, 8), a
// failed evaluation with the text kept and "Hopp over" (I/O 14), no "Hopp
// over" before a failure (Decision 4), the feedback block (I/O 17:
// CircleMinus for "Delvis riktig", the AI feedback, the reason, the source
// chip, no option marks, focus on the verdict, Neste last), the cap (I/O 9,
// 31: "Svar" aria-disabled, "Hopp over", later short answers capped at
// once, multiple choice unaffected), "Hopp over" (I/O 18: on to the next
// Question, to the score, or the stored feedback when the answer was stored
// after all), the reload/login classes, the reload rebuild with skipped
// Questions (I/O 24), "Spørsmål N av M" over both types, and the score
// screen with total 0 (I/O 32). The Server Actions, the router, the full
// reload, the source view's Server Action, the browser client and the lazy
// PDF component are mocked.

const answerMock = vi.hoisted(() =>
  vi.fn<(attemptId: string, questionId: string, option: number) => Promise<AnswerResult>>(),
);
vi.mock("@/features/quiz/answer-action", () => ({ answerQuestion: answerMock }));
const shortMock = vi.hoisted(() =>
  vi.fn<(attemptId: string, questionId: string, text: string) => Promise<ShortAnswerActionResult>>(),
);
vi.mock("@/features/quiz/short-answer-action", () => ({ submitShortAnswer: shortMock }));
const skipMock = vi.hoisted(() =>
  vi.fn<(attemptId: string, questionId: string) => Promise<ShortAnswerActionResult>>(),
);
vi.mock("@/features/quiz/skip-action", () => ({ skipQuestion: skipMock }));
const reloadPage = vi.hoisted(() => vi.fn());
vi.mock("@/features/quiz/reload-page", () => ({ reloadPage }));
const refresh = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ refresh }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/features/documents/source-view-actions", () => ({
  createSourceSignedUrl: vi.fn(async () => ({ ok: true, data: { url: "https://dev.example/sign/1" } })),
}));
vi.mock("@/features/documents/queries", () => ({ getDocumentPageText: vi.fn(async () => "") }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/features/material/components/source-view-pdf", () => ({
  SourceViewPdf: () => <div data-testid="pdf-page" />,
}));

const DOC: SourceDocument = {
  id: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  fileName: "uke5.pdf",
  pageCount: 9,
  detectedLanguage: "nb",
};
const COURSE = "c0c0c0c0-1111-4222-8333-444455556666";
const ATTEMPT = "a0a0a0a0-1111-4222-8333-444455556666";
const SLOW = "Dette tar litt lenger tid enn vanlig.";

function mc(n: number): QuizQuestionView {
  return {
    id: `m${n}`,
    type: "multiple_choice",
    question: `Flervalg ${n}?`,
    options: [`A${n}`, `B${n}`, `C${n}`, `D${n}`],
    lang: "nb",
    verificationStatus: "verified",
    unverifiedReason: null,
    editedByUser: false,
    jobEnded: true,
  };
}

function sa(n: number, extra: Partial<QuizQuestionView> = {}): QuizQuestionView {
  return {
    id: `s${n}`,
    type: "short_answer",
    question: `Forklar begrep ${n}.`,
    options: [],
    lang: "nb",
    verificationStatus: "verified",
    unverifiedReason: null,
    editedByUser: false,
    jobEnded: true,
    ...extra,
  };
}

function data(questionId: string, extra: Partial<ShortAnswerData> = {}): ShortAnswerData {
  return {
    questionId,
    verdict: "partly_correct",
    feedback: "Du nevner nøklene, men ikke hvorfor de trengs.",
    answerText: "Nøkler",
    sourcePages: [3],
    unverifiedReason: null,
    alreadyAnswered: false,
    alreadySkipped: false,
    finished: false,
    score: null,
    total: null,
    weakPointCountAfter: null,
    previousWeakPointCount: null,
    ...extra,
  };
}

/** A fresh skip as skip_question answers it (no verdict). */
function skipped(questionId: string, extra: Partial<ShortAnswerData> = {}): ShortAnswerData {
  return data(questionId, {
    verdict: null,
    feedback: null,
    answerText: null,
    sourcePages: [],
    ...extra,
  });
}

beforeEach(() => {
  answerMock.mockImplementation(async (_attempt, questionId, option) => ({
    ok: true,
    data: {
      questionId,
      verdict: option === 2 ? "correct" : "incorrect",
      chosenOption: option,
      correctOption: 2,
      explanation: "Forklaring.",
      sourcePages: [1],
      unverifiedReason: null,
      alreadyAnswered: false,
      finished: false,
      score: null,
      total: null,
      weakPointCountAfter: null,
      previousWeakPointCount: null,
    },
  }));
  shortMock.mockImplementation(async (_attempt, questionId) => ({ ok: true, data: data(questionId) }));
  skipMock.mockImplementation(async (_attempt, questionId) => ({ ok: true, data: skipped(questionId) }));
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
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
  answerMock.mockReset();
  shortMock.mockReset();
  skipMock.mockReset();
  reloadPage.mockReset();
  refresh.mockReset();
});

function renderSession(
  questions: QuizQuestionView[],
  options: { answeredIds?: string[]; skippedIds?: string[]; finished?: QuizScore | null } = {},
) {
  const user = userEvent.setup();
  render(
    <SourceViewProvider document={DOC} title="Quiz">
      <QuizSession
        attemptId={ATTEMPT}
        courseId={COURSE}
        documentId={DOC.id}
        questions={questions}
        answeredIds={options.answeredIds ?? []}
        skippedIds={options.skippedIds}
        finished={options.finished ?? null}
      />
    </SourceViewProvider>,
  );
  return user;
}

const heading = (level: number) => screen.getByRole("heading", { level });
const button = (name: string) => screen.getByRole("button", { name });
const queryButton = (name: string) => screen.queryByRole("button", { name });
const textarea = () => screen.getByRole("textbox", { name: "Svaret ditt" }) as HTMLTextAreaElement;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("short answer: the question (I/O 4, 29)", () => {
  it("a Textarea with its Label, 'Spørsmål N av M' over both types, Svar aria-disabled while empty or blank, no Hopp over", async () => {
    const user = renderSession([mc(1), sa(1), mc(2)], { answeredIds: ["m1"] });
    expect(heading(2).textContent).toBe("Spørsmål 2 av 3");
    expect(document.activeElement).toBe(heading(2));
    const field = textarea();
    expect(field.tagName).toBe("TEXTAREA");
    expect(field.maxLength).toBe(4000);
    expect(field.readOnly).toBe(false);
    expect(field.getAttribute("aria-describedby")).toContain(screen.getByText("Forklar begrep 1.").id);
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.queryByText(/tastene 1–4/)).toBeNull();
    expect(screen.getByText("Trykk Ctrl+Enter for å sende svaret.")).toBeTruthy();
    expect(button("Svar").getAttribute("aria-disabled")).toBe("true");
    expect(queryButton("Hopp over")).toBeNull();
    await user.click(button("Svar"));
    await user.type(field, "   ");
    expect(button("Svar").getAttribute("aria-disabled")).toBe("true");
    await user.click(button("Svar"));
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(shortMock).not.toHaveBeenCalled();
    await user.type(field, "Nøkler");
    expect(button("Svar").getAttribute("aria-disabled")).toBeNull();
    expect(queryButton("Hopp over")).toBeNull();
  });

  it("Ctrl+Enter in the Textarea submits the text; plain Enter is a new line (I/O 5)", async () => {
    const user = renderSession([sa(1), sa(2)]);
    await user.type(textarea(), "Første linje{Enter}andre");
    expect(shortMock).not.toHaveBeenCalled();
    expect(textarea().value).toBe("Første linje\nandre");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(shortMock).toHaveBeenCalledTimes(1);
    expect(shortMock).toHaveBeenCalledWith(ATTEMPT, "s1", "Første linje\nandre");
    expect(screen.getByRole("heading", { level: 3, name: "Delvis riktig" })).toBeTruthy();
  });
});

describe("short answer: submitting (I/O 6–8, Decision 11)", () => {
  it("in flight: 'Vurderer svaret ditt …' aria-disabled, the Textarea readOnly and unchanged, one call for many clicks", async () => {
    const pending = deferred<ShortAnswerActionResult>();
    shortMock.mockImplementationOnce(() => pending.promise);
    const user = renderSession([sa(1), sa(2)]);
    await user.type(textarea(), "Nøkler");
    await user.click(button("Svar"));
    const svar = button("Vurderer svaret ditt …");
    expect(svar.getAttribute("aria-disabled")).toBe("true");
    expect(svar.hasAttribute("disabled")).toBe(false);
    expect(textarea().readOnly).toBe(true);
    expect(textarea().hasAttribute("disabled")).toBe(false);
    await user.type(textarea(), " mer");
    expect(textarea().value).toBe("Nøkler");
    await user.click(svar);
    fireEvent.click(svar);
    fireEvent.keyDown(textarea(), { key: "Enter", ctrlKey: true });
    expect(shortMock).toHaveBeenCalledTimes(1);
    expect(queryButton("Hopp over")).toBeNull();
    await act(async () => pending.resolve({ ok: true, data: data("s1") }));
    expect(screen.getByRole("heading", { level: 3, name: "Delvis riktig" })).toBeTruthy();
  });

  it("a double click before React re-renders still sends one call (the ref guard)", async () => {
    const pending = deferred<ShortAnswerActionResult>();
    shortMock.mockImplementationOnce(() => pending.promise);
    const user = renderSession([sa(1)]);
    await user.type(textarea(), "Nøkler");
    const svar = button("Svar");
    act(() => {
      svar.click();
      svar.click();
    });
    expect(shortMock).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve({ ok: true, data: data("s1") }));
  });

  it("the 10 s line, then the 20 s timeout: retry error with Hopp over, the text kept; the retry replays the stored answer", async () => {
    vi.useFakeTimers();
    shortMock.mockImplementationOnce(() => new Promise<ShortAnswerActionResult>(() => {}));
    shortMock.mockResolvedValueOnce({ ok: true, data: data("s1", { alreadyAnswered: true, answerText: "Nøkler" }) });
    renderSession([sa(1), sa(2)]);
    fireEvent.change(textarea(), { target: { value: "Nøkler" } });
    button("Svar").focus();
    fireEvent.click(button("Svar"));
    await act(async () => vi.advanceTimersByTime(SLOW_AFTER_MS - 1));
    expect(screen.queryByText(SLOW)).toBeNull();
    await act(async () => vi.advanceTimersByTime(1));
    expect(screen.getByText(SLOW)).toBeTruthy();
    expect(queryButton("Hopp over")).toBeNull();
    await act(async () => vi.advanceTimersByTime(ANSWER_TIMEOUT_MS - SLOW_AFTER_MS));
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_GENERIC);
    expect(screen.queryByText(SLOW)).toBeNull();
    expect(textarea().value).toBe("Nøkler");
    expect(textarea().readOnly).toBe(false);
    expect(button("Svar").getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(button("Svar"));
    expect(button("Hopp over")).toBeTruthy();
    expect(button("Last siden på nytt")).toBeTruthy();
    fireEvent.click(button("Svar"));
    await act(async () => {});
    expect(shortMock).toHaveBeenCalledTimes(2);
    const verdict = screen.getByRole("heading", { level: 3, name: "Delvis riktig" });
    const block = verdict.closest("[data-answer-feedback]") as HTMLElement;
    expect(within(block).getByText(/Du hadde allerede svart/)).toBeTruthy();
    expect(within(block).getByText("Svaret som ble lagret:")).toBeTruthy();
    expect(within(block).getByText("Nøkler")).toBeTruthy();
  });
});

describe("short answer: a failed evaluation (I/O 14, Decision 4)", () => {
  it("the message inline under Svar, the text kept, Svar works again, Hopp over offered", async () => {
    shortMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_EVALUATION_FAILED });
    const user = renderSession([sa(1), mc(1)]);
    await user.type(textarea(), "Mitt svar");
    await user.click(button("Svar"));
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("Kunne ikke vurdere svaret ditt. Prøv igjen, eller hopp over.");
    expect(button("Svar").getAttribute("aria-describedby")).toBe(alert.id);
    expect(textarea().getAttribute("aria-describedby")).toContain(alert.id);
    expect(textarea().value).toBe("Mitt svar");
    expect(document.activeElement).toBe(button("Svar"));
    expect(button("Svar").getAttribute("aria-disabled")).toBeNull();
    const skip = button("Hopp over");
    expect(skip.parentElement).toBe(button("Svar").parentElement);
    expect(queryButton("Last siden på nytt")).toBeNull();
    // Retry succeeds.
    await user.click(button("Svar"));
    expect(shortMock).toHaveBeenCalledTimes(2);
    expect(shortMock).toHaveBeenLastCalledWith(ATTEMPT, "s1", "Mitt svar");
    expect(screen.getByRole("heading", { level: 3, name: "Delvis riktig" })).toBeTruthy();
  });

  it("a rejected call (network) is a retry with Hopp over; the proxy's 401 is login without Hopp over", async () => {
    shortMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    const user = renderSession([sa(1)]);
    await user.type(textarea(), "Svar");
    await user.click(button("Svar"));
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_GENERIC);
    expect(button("Hopp over")).toBeTruthy();
    shortMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_SESSION_GONE });
    await user.click(button("Svar"));
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_SESSION_GONE);
    expect(queryButton("Hopp over")).toBeNull();
    expect(screen.getByRole("link", { name: "Logg inn på nytt" })).toBeTruthy();
    expect(button("Svar").getAttribute("aria-disabled")).toBe("true");
  });

  it("a reload-class failure: Last siden på nytt, no Hopp over, Svar aria-disabled", async () => {
    shortMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_QUESTION_NOT_FOUND });
    const user = renderSession([sa(1)]);
    await user.type(textarea(), "Svar");
    await user.click(button("Svar"));
    expect(queryButton("Hopp over")).toBeNull();
    expect(button("Svar").getAttribute("aria-disabled")).toBe("true");
    await user.click(button("Last siden på nytt"));
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });
});

describe("short answer: the feedback (I/O 17, UX-DR14)", () => {
  it("'Delvis riktig' with CircleMinus, the AI feedback, the reason, the source chip, no option marks, focus on the verdict, Neste last", async () => {
    shortMock.mockResolvedValueOnce({
      ok: true,
      data: data("s1", { unverifiedReason: "Ikke støttet av side 3." }),
    });
    const user = renderSession([sa(1), mc(1)]);
    await user.type(textarea(), "Nøkler");
    await user.click(button("Svar"));
    const verdict = screen.getByRole("heading", { level: 3, name: "Delvis riktig" });
    expect(document.activeElement).toBe(verdict);
    expect(verdict.querySelector("svg.lucide-circle-minus")).not.toBeNull();
    const block = verdict.closest("[data-answer-feedback]") as HTMLElement;
    expect(block.firstElementChild).toBe(verdict);
    expect(block.lastElementChild).toBe(button("Neste"));
    const feedback = within(block).getByText("Du nevner nøklene, men ikke hvorfor de trengs.");
    expect(feedback.getAttribute("lang")).toBe("nb");
    expect(within(block).getByText("Ikke støttet av side 3.")).toBeTruthy();
    expect(within(block).getByText(/Kilde:/)).toBeTruthy();
    expect(block.querySelector("[data-mark]")).toBeNull();
    expect(block.querySelector("ul")).toBeNull();
    expect(within(block).queryByText("Svaret som ble lagret:")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("Ikke verifisert")).toBeTruthy();
    expect(document.querySelector("[aria-live]")).toBeNull();
    expect(block.className).not.toMatch(/green|red/);
    // Order: verdict → feedback → reason → source → Neste.
    const reason = within(block).getByText("Ikke støttet av side 3.");
    expect(feedback.compareDocumentPosition(reason) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(button("Neste"));
    expect(heading(2).textContent).toBe("Spørsmål 2 av 2");
    expect(document.activeElement).toBe(heading(2));
    expect(screen.getByRole("radiogroup")).toBeTruthy();
  });

  it.each([
    ["correct", "Riktig", "svg.lucide-check"],
    ["incorrect", "Feil", "svg.lucide-x"],
  ] as const)("%s → '%s' with its icon", async (verdictValue, text, icon) => {
    shortMock.mockResolvedValueOnce({ ok: true, data: data("s1", { verdict: verdictValue }) });
    const user = renderSession([sa(1)]);
    await user.type(textarea(), "x");
    await user.click(button("Svar"));
    const verdict = screen.getByRole("heading", { level: 3, name: text });
    expect(verdict.querySelector(icon)).not.toBeNull();
  });

  it("the last answer finishes the attempt: Neste shows the score with a half point", async () => {
    shortMock.mockResolvedValueOnce({
      ok: true,
      data: data("s1", { finished: true, score: 1.5, total: 2, weakPointCountAfter: 1 }),
    });
    const user = renderSession([mc(1), sa(1)], { answeredIds: ["m1"] });
    await user.type(textarea(), "x");
    await user.click(button("Svar"));
    await user.click(button("Neste"));
    expect(heading(2).textContent).toBe("1,5 av 2");
    expect(document.activeElement).toBe(heading(2));
  });
});

describe("short answer: the feedback cap (I/O 9, 31, Decision 8)", () => {
  it("capped: the message, Svar aria-disabled, Hopp over; later short answers capped at once; multiple choice unaffected", async () => {
    shortMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_FEEDBACK_CAPPED });
    const user = renderSession([sa(1), mc(1), sa(2)]);
    await user.type(textarea(), "Svar");
    await user.click(button("Svar"));
    expect(screen.getByRole("alert").textContent).toBe(
      "Du har brukt dagens 200 tilbakemeldinger. Prøv igjen i morgen.",
    );
    expect(button("Svar").getAttribute("aria-disabled")).toBe("true");
    await user.click(button("Svar"));
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(shortMock).toHaveBeenCalledTimes(1);
    // Hopp over → the multiple-choice Question, which works as before.
    await user.click(button("Hopp over"));
    expect(skipMock).toHaveBeenCalledWith(ATTEMPT, "s1");
    expect(heading(2).textContent).toBe("Spørsmål 2 av 3");
    expect(document.activeElement).toBe(heading(2));
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("radio", { name: "C1" }));
    expect(button("Svar").getAttribute("aria-disabled")).toBeNull();
    await user.click(button("Svar"));
    expect(answerMock).toHaveBeenCalledTimes(1);
    await user.click(button("Neste"));
    // I/O 31: the later short answer shows the cap at once, no submission.
    expect(heading(2).textContent).toBe("Spørsmål 3 av 3");
    expect(document.activeElement).toBe(heading(2));
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_FEEDBACK_CAPPED);
    expect(button("Hopp over")).toBeTruthy();
    await user.type(textarea(), "Noe");
    expect(button("Svar").getAttribute("aria-disabled")).toBe("true");
    await user.click(button("Svar"));
    expect(shortMock).toHaveBeenCalledTimes(1);
    skipMock.mockResolvedValueOnce({
      ok: true,
      data: skipped("s2", { finished: true, score: 1, total: 1, weakPointCountAfter: 0 }),
    });
    await user.click(button("Hopp over"));
    expect(heading(2).textContent).toBe("1 av 1");
  });
});

describe("short answer: Hopp over (I/O 18)", () => {
  async function failFirst(user: ReturnType<typeof userEvent.setup>) {
    shortMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_EVALUATION_FAILED });
    await user.type(textarea(), "Svar");
    await user.click(button("Svar"));
  }

  it("moves on to the next Question without feedback, focus on its heading", async () => {
    const user = renderSession([sa(1), sa(2)]);
    await failFirst(user);
    await user.click(button("Hopp over"));
    expect(skipMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("heading", { level: 3 })).toBeNull();
    expect(heading(2).textContent).toBe("Spørsmål 2 av 2");
    expect(document.activeElement).toBe(heading(2));
    expect(textarea().value).toBe("");
    expect(queryButton("Hopp over")).toBeNull();
  });

  it("in flight: Svar and Hopp over aria-disabled, the Textarea readOnly, one call", async () => {
    const pending = deferred<ShortAnswerActionResult>();
    skipMock.mockImplementationOnce(() => pending.promise);
    const user = renderSession([sa(1), sa(2)]);
    await failFirst(user);
    await user.click(button("Hopp over"));
    expect(button("Hopp over").getAttribute("aria-disabled")).toBe("true");
    expect(button("Svar").getAttribute("aria-disabled")).toBe("true");
    expect(textarea().readOnly).toBe(true);
    await user.click(button("Hopp over"));
    await user.click(button("Svar"));
    expect(skipMock).toHaveBeenCalledTimes(1);
    expect(shortMock).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve({ ok: true, data: skipped("s1") }));
    expect(heading(2).textContent).toBe("Spørsmål 2 av 2");
  });

  it("the skip that finishes the attempt goes to the score screen", async () => {
    skipMock.mockResolvedValueOnce({
      ok: true,
      data: skipped("s1", { finished: true, score: 1, total: 1, weakPointCountAfter: 0 }),
    });
    const user = renderSession([mc(1), sa(1)], { answeredIds: ["m1"] });
    await failFirst(user);
    await user.click(button("Hopp over"));
    expect(heading(2).textContent).toBe("1 av 1");
    expect(document.activeElement).toBe(heading(2));
  });

  it("alreadyAnswered from skip_question: the stored feedback is shown, not 'skipped'", async () => {
    skipMock.mockResolvedValueOnce({
      ok: true,
      data: data("s1", { verdict: "correct", feedback: "Godt forklart.", alreadyAnswered: true, answerText: "Tidligere svar" }),
    });
    const user = renderSession([sa(1), sa(2)]);
    await failFirst(user);
    await user.click(button("Hopp over"));
    const verdict = screen.getByRole("heading", { level: 3, name: "Riktig" });
    expect(document.activeElement).toBe(verdict);
    expect(screen.getByText("Godt forklart.")).toBeTruthy();
    expect(screen.getByText("Tidligere svar")).toBeTruthy();
    expect(screen.getByText(/Du hadde allerede svart/)).toBeTruthy();
    await user.click(button("Neste"));
    expect(heading(2).textContent).toBe("Spørsmål 2 av 2");
  });

  it("a failed skip: the message with Svar and Hopp over still offered (retry); reload-class: Last siden på nytt only", async () => {
    skipMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_GENERIC });
    skipMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_QUESTION_NOT_FOUND });
    const user = renderSession([sa(1)]);
    await failFirst(user);
    await user.click(button("Hopp over"));
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_GENERIC);
    expect(button("Hopp over")).toBeTruthy();
    expect(button("Svar").getAttribute("aria-disabled")).toBeNull();
    await user.click(button("Hopp over"));
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_QUESTION_NOT_FOUND);
    expect(queryButton("Hopp over")).toBeNull();
    // A reload failure after an earlier failure moves focus to its action.
    expect(document.activeElement).toBe(button("Last siden på nytt"));
  });

  it("a submit that finds the Question skipped (another tab) moves on", async () => {
    shortMock.mockResolvedValueOnce({ ok: true, data: skipped("s1", { alreadySkipped: true }) });
    const user = renderSession([sa(1), sa(2)]);
    await user.type(textarea(), "Svar");
    await user.click(button("Svar"));
    expect(heading(2).textContent).toBe("Spørsmål 2 av 2");
  });
});

describe("short answer: reload rebuild and the score screen (I/O 24, 32)", () => {
  it("skipped and answered Questions are handled: the first unhandled one is shown with its number", () => {
    renderSession([mc(1), sa(1), sa(2), mc(2)], { answeredIds: ["m1"], skippedIds: ["s1"] });
    expect(heading(2).textContent).toBe("Spørsmål 3 av 4");
    expect(screen.getByText("Forklar begrep 2.")).toBeTruthy();
  });

  it("every Question handled but not finished: the reload-class message", () => {
    renderSession([sa(1), mc(1)], { answeredIds: ["m1"], skippedIds: ["s1"] });
    expect(button("Last siden på nytt")).toBeTruthy();
  });

  it("total 0 (every Question skipped): 'Ingen spørsmål ble besvart i dette forsøket.' instead of a score, Tilbake til kurset", () => {
    renderSession([sa(1)], { skippedIds: ["s1"], finished: { score: 0, total: 0, weakPointCountAfter: 0, previousWeakPointCount: null } });
    const score = heading(2);
    expect(score.textContent).toBe("Ingen spørsmål ble besvart i dette forsøket.");
    expect(document.activeElement).toBe(score);
    expect(screen.queryByText("0 av 0")).toBeNull();
    expect(screen.getByRole("link", { name: "Tilbake til kurset" }).getAttribute("href")).toBe(`/courses/${COURSE}`);
  });

  it("total 0 reached in the session by a skip", async () => {
    shortMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_FEEDBACK_CAPPED });
    skipMock.mockResolvedValueOnce({
      ok: true,
      data: skipped("s1", { finished: true, score: 0, total: 0, weakPointCountAfter: 0 }),
    });
    const user = renderSession([sa(1)]);
    await user.type(textarea(), "x");
    await user.click(button("Svar"));
    await user.click(button("Hopp over"));
    expect(heading(2).textContent).toBe("Ingen spørsmål ble besvart i dette forsøket.");
  });

  it("an empty list: only 'Ingen spørsmål ennå.'", () => {
    renderSession([]);
    expect(screen.getByText(EMPTY_QUIZ).textContent).toBe("Ingen spørsmål ennå.");
  });
});

describe("review patch round: focus after a failed skip in a capped session (E2), IME (E5)", () => {
  it("capped session, a later short answer: Hopp over fails with reload → focus moves to Last siden på nytt, not <body>", async () => {
    shortMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_FEEDBACK_CAPPED });
    skipMock.mockResolvedValueOnce({ ok: true, data: skipped("s1") });
    skipMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_QUESTION_NOT_FOUND });
    const user = renderSession([sa(1), sa(2)]);
    await user.type(textarea(), "x");
    await user.click(button("Svar"));
    await user.click(button("Hopp over"));
    // The second short answer is capped at once (synthetic failure).
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_FEEDBACK_CAPPED);
    await user.click(button("Hopp over"));
    expect(queryButton("Hopp over")).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(button("Last siden på nytt"));
  });

  it("capped session: Hopp over fails with login → focus moves to the login link", async () => {
    shortMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_FEEDBACK_CAPPED });
    skipMock.mockResolvedValueOnce({ ok: true, data: skipped("s1") });
    skipMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_SESSION_GONE });
    const user = renderSession([sa(1), sa(2)]);
    await user.type(textarea(), "x");
    await user.click(button("Svar"));
    await user.click(button("Hopp over"));
    await user.click(button("Hopp over"));
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Logg inn på nytt" }));
  });

  it("a first reload failure from Svar keeps focus on Svar (unchanged 3.2 rule)", async () => {
    shortMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_QUESTION_NOT_FOUND });
    const user = renderSession([sa(1)]);
    await user.type(textarea(), "x");
    await user.click(button("Svar"));
    expect(document.activeElement).toBe(button("Svar"));
  });

  it("Ctrl+Enter while an IME composition is open does not submit; after it, it does", () => {
    renderSession([sa(1)]);
    fireEvent.change(textarea(), { target: { value: "かな" } });
    fireEvent.keyDown(textarea(), { key: "Enter", ctrlKey: true, isComposing: true });
    fireEvent.keyDown(textarea(), { key: "Enter", ctrlKey: true, keyCode: 229 });
    expect(shortMock).not.toHaveBeenCalled();
    fireEvent.keyDown(textarea(), { key: "Enter", ctrlKey: true });
    expect(shortMock).toHaveBeenCalledTimes(1);
  });
});
