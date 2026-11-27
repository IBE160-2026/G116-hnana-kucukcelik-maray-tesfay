// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuizQuestionView } from "@/features/generation/queries";
import { SourceViewProvider } from "@/features/material";
import type { SourceDocument } from "@/features/material/source-document";
import type { AnswerData, AnswerResult } from "@/features/quiz/answer-action";
import {
  EMPTY_QUIZ,
  MESSAGE_ATTEMPT_FINISHED,
  MESSAGE_GENERIC,
  MESSAGE_QUESTION_NOT_FOUND,
  MESSAGE_QUIZ_GONE,
  MESSAGE_SESSION_GONE,
} from "@/features/quiz/messages";
import {
  ANSWER_TIMEOUT_MS,
  QuizSession,
  SLOW_AFTER_MS,
  type QuizScore,
} from "@/features/quiz/quiz-session";
import { ACTION_SESSION_EXPIRED } from "@/lib/supabase/session-expired";

// The quiz session (features/quiz/quiz-session.tsx, Story 3.2) in the DOM:
// "Spørsmål N av M" with focus on it (also the first Question), the
// RadioGroup labelled by the Question text, keys 1–4 only inside the group
// and without modifiers (focus follows), no global Enter handler, the badge
// before the answer and the reason only in the feedback, "Svar" sending
// only the chosen option, aria-disabled "Sjekker …" with an aria-readonly,
// locked group while in flight, the 10 s line and the 20 s timeout, inline
// errors (retry / reload / login, also the proxy's 401) with focus kept on
// "Svar", the feedback (order, both marks on a correct choice, no
// green/red, no live region, focus on the verdict with "Neste" last in the
// tab order, the alreadyAnswered replay), "Neste", the score screen, the
// reload rebuild and the empty / gone states, and the source chip pinning
// the Question with its correct answer. Patch round (pass 1): "Svar"
// aria-disabled after a reload/login failure (E4), "Last siden på nytt"
// next to "Svar" after the 20 s timeout only (E1/V5), an answer's
// unverified reason shows the Question as unverified (E3), the empty list
// shows only the empty text (E6), and a return through the history
// (Activity re-show, remount, bfcache pageshow) refreshes once (E2).
// answerQuestion, the router, the full reload,
// the source view's Server Action, the browser client and the lazy PDF
// component are mocked.

const answerMock = vi.hoisted(() =>
  vi.fn<(attemptId: string, questionId: string, option: number) => Promise<AnswerResult>>(),
);
vi.mock("@/features/quiz/answer-action", () => ({ answerQuestion: answerMock }));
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

function question(n: number, extra: Partial<QuizQuestionView> = {}): QuizQuestionView {
  return {
    id: `q${n}`,
    type: "multiple_choice",
    question: `Spørsmål nummer ${n}?`,
    options: [`A${n}`, `B${n}`, `C${n}`, `D${n}`],
    lang: "nb",
    verificationStatus: "verified",
    unverifiedReason: null,
    editedByUser: false,
    jobEnded: true,
    ...extra,
  };
}

function answer(questionId: string, extra: Partial<AnswerData> = {}): AnswerData {
  return {
    questionId,
    verdict: "incorrect",
    chosenOption: 1,
    correctOption: 2,
    explanation: "Forklaringen her.",
    sourcePages: [4],
    unverifiedReason: null,
    alreadyAnswered: false,
    finished: false,
    score: null,
    total: null,
    weakPointCountAfter: null,
    previousWeakPointCount: null,
    ...extra,
  };
}

/** The RPC's verdict for a choice, with option C (index 2) correct. */
function byChoice(questionId: string, option: number, extra: Partial<AnswerData> = {}): AnswerResult {
  return {
    ok: true,
    data: answer(questionId, {
      chosenOption: option,
      verdict: option === 2 ? "correct" : "incorrect",
      ...extra,
    }),
  };
}

beforeEach(() => {
  answerMock.mockImplementation(async (_attempt, questionId, option) => byChoice(questionId, option));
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
  reloadPage.mockReset();
  refresh.mockReset();
});

function renderSession(
  questions: QuizQuestionView[],
  options: { answeredIds?: string[]; finished?: QuizScore | null; attemptId?: string } = {},
) {
  const user = userEvent.setup();
  render(
    <SourceViewProvider document={DOC} title="Quiz">
      <QuizSession
        attemptId={options.attemptId ?? ATTEMPT}
        courseId={COURSE}
        documentId={DOC.id}
        questions={questions}
        answeredIds={options.answeredIds ?? []}
        finished={options.finished ?? null}
      />
    </SourceViewProvider>,
  );
  return user;
}

const heading = (level: number) => screen.getByRole("heading", { level });
const button = (name: string) => screen.getByRole("button", { name });
const queryButton = (name: string) => screen.queryByRole("button", { name });
const radios = () => screen.getAllByRole("radio");
const group = () => screen.getByRole("radiogroup");
const checked = () => radios().map((radio) => radio.getAttribute("aria-checked") === "true");

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("QuizSession: the question", () => {
  it("'Spørsmål 1 av M' with focus, a RadioGroup labelled by the Question text, the badge; Svar waits for a choice", async () => {
    const user = renderSession([question(1), question(2), question(3)]);
    expect(heading(2).textContent).toBe("Spørsmål 1 av 3");
    expect(document.activeElement).toBe(heading(2));
    expect(screen.getByRole("radiogroup", { name: "Spørsmål nummer 1?" })).toBeTruthy();
    expect(radios()).toHaveLength(4);
    expect(checked()).toEqual([false, false, false, false]);
    expect(screen.getByRole("radio", { name: "C1" })).toBeTruthy();
    expect(screen.getByText("Spørsmål nummer 1?").getAttribute("lang")).toBe("nb");
    expect(screen.getByText("Verifisert")).toBeTruthy();
    expect(button("Svar").getAttribute("aria-disabled")).toBe("true");
    await user.click(button("Svar"));
    expect(answerMock).not.toHaveBeenCalled();
    expect(document.querySelector("[aria-live]")).toBeNull();
  });

  it("an unverified Question shows its badge before the answer, but no reason (it is not even loaded)", () => {
    renderSession([question(1, { verificationStatus: "unverified" })]);
    expect(screen.getByText("Ikke verifisert")).toBeTruthy();
    expect(heading(2).nextElementSibling?.className).toContain("border-l-4");
    expect(screen.queryByText(/side \d/)).toBeNull();
  });

  it("all four badge states can show before the answer", () => {
    renderSession([question(1, { verificationStatus: "pending", jobEnded: false })]);
    expect(screen.getByText("Sjekkes")).toBeTruthy();
    cleanup();
    renderSession([question(1, { verificationStatus: "pending", jobEnded: true })]);
    expect(screen.getByText("Ikke sjekket")).toBeTruthy();
  });

  it("clicking an option label selects it; Svar sends only the chosen option index", async () => {
    const user = renderSession([question(1), question(2)]);
    await user.click(screen.getByText("B1"));
    expect(checked()).toEqual([false, true, false, false]);
    expect(button("Svar").getAttribute("aria-disabled")).toBeNull();
    await user.click(button("Svar"));
    expect(answerMock).toHaveBeenCalledTimes(1);
    expect(answerMock).toHaveBeenCalledWith(ATTEMPT, "q1", 1);
  });
});

describe("QuizSession: keys 1–4 (Decision 10)", () => {
  it("inside the group, 3 selects option 3 and moves focus to it", async () => {
    const user = renderSession([question(1)]);
    await user.click(screen.getByRole("radio", { name: "A1" }));
    await user.keyboard("3");
    expect(checked()).toEqual([false, false, true, false]);
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "C1" }));
    await user.keyboard("1");
    expect(checked()).toEqual([true, false, false, false]);
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "A1" }));
  });

  it.each(["{Control>}2{/Control}", "{Alt>}2{/Alt}", "{Meta>}2{/Meta}", "{Shift>}2{/Shift}"])(
    "with a modifier (%s) nothing happens",
    async (keys) => {
      const user = renderSession([question(1)]);
      await user.click(screen.getByRole("radio", { name: "A1" }));
      await user.keyboard(keys);
      expect(checked()).toEqual([true, false, false, false]);
      expect(document.activeElement).toBe(screen.getByRole("radio", { name: "A1" }));
    },
  );

  it("outside the group the keys do nothing (focus on the heading or on Svar)", async () => {
    const user = renderSession([question(1)]);
    await user.keyboard("2");
    expect(checked()).toEqual([false, false, false, false]);
    await user.click(screen.getByRole("radio", { name: "A1" }));
    button("Svar").focus();
    await user.keyboard("2");
    expect(checked()).toEqual([true, false, false, false]);
  });

  it("a key beyond the options or another key does nothing", async () => {
    const user = renderSession([question(1, { options: ["A", "B", "C"] })]);
    await user.click(screen.getByRole("radio", { name: "A" }));
    await user.keyboard("4");
    await user.keyboard("5");
    await user.keyboard("x");
    expect(checked()).toEqual([true, false, false]);
  });

  it("no global Enter handler: Enter on the heading, a radio or the page submits nothing", async () => {
    const user = renderSession([question(1)]);
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("radio", { name: "B1" }));
    await user.keyboard("{Enter}");
    fireEvent.keyDown(document.body, { key: "Enter" });
    fireEvent.keyDown(document, { key: "Enter" });
    expect(answerMock).not.toHaveBeenCalled();
    expect(button("Svar")).toBeTruthy();
  });
});

describe("QuizSession: submitting", () => {
  it("in flight: 'Sjekker …' aria-disabled, the group aria-readonly and locked (clicks and keys), one call only", async () => {
    const pending = deferred<AnswerResult>();
    answerMock.mockImplementationOnce(() => pending.promise);
    const user = renderSession([question(1), question(2)]);
    await user.click(screen.getByRole("radio", { name: "B1" }));
    await user.click(button("Svar"));
    const submitButton = button("Sjekker …");
    expect(submitButton.getAttribute("aria-disabled")).toBe("true");
    expect(submitButton.hasAttribute("disabled")).toBe(false);
    expect(submitButton.hasAttribute("aria-readonly")).toBe(false);
    expect(group().getAttribute("aria-readonly")).toBe("true");
    await user.click(screen.getByRole("radio", { name: "D1" }));
    expect(checked()).toEqual([false, true, false, false]);
    screen.getByRole("radio", { name: "B1" }).focus();
    await user.keyboard("3");
    expect(checked()).toEqual([false, true, false, false]);
    await user.click(submitButton);
    expect(answerMock).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve(byChoice("q1", 1)));
    expect(screen.getByRole("heading", { level: 3, name: "Feil" })).toBeTruthy();
  });

  it("after SLOW_AFTER_MS the slow line shows; after ANSWER_TIMEOUT_MS a retry error, and the same choice succeeds", async () => {
    vi.useFakeTimers();
    answerMock.mockImplementationOnce(() => new Promise<AnswerResult>(() => {}));
    renderSession([question(1), question(2)]);
    fireEvent.click(screen.getByRole("radio", { name: "C1" }));
    button("Svar").focus();
    fireEvent.click(button("Svar"));
    await act(async () => vi.advanceTimersByTime(SLOW_AFTER_MS - 1));
    expect(screen.queryByText("Dette tar litt lenger tid enn vanlig.")).toBeNull();
    await act(async () => vi.advanceTimersByTime(1));
    expect(screen.getByText("Dette tar litt lenger tid enn vanlig.")).toBeTruthy();
    await act(async () => vi.advanceTimersByTime(ANSWER_TIMEOUT_MS - SLOW_AFTER_MS - 1));
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => vi.advanceTimersByTime(1));
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_GENERIC);
    expect(screen.queryByText("Dette tar litt lenger tid enn vanlig.")).toBeNull();
    expect(button("Svar").getAttribute("aria-disabled")).toBeNull();
    expect(group().hasAttribute("aria-readonly")).toBe(false);
    expect(checked()).toEqual([false, false, true, false]);
    // Standardvalg "Tidsavbrudd (20 s)": still a retry, with "Last siden på
    // nytt" next to "Svar"; focus stays on "Svar".
    expect(document.activeElement).toBe(button("Svar"));
    const reload = button("Last siden på nytt");
    expect(reload.parentElement).toBe(button("Svar").parentElement);
    fireEvent.click(reload);
    expect(reloadPage).toHaveBeenCalledTimes(1);
    // The retry (idempotent on the server) succeeds.
    fireEvent.click(button("Svar"));
    await act(async () => {});
    expect(answerMock).toHaveBeenLastCalledWith(ATTEMPT, "q1", 2);
    expect(screen.getByRole("heading", { level: 3, name: "Riktig" })).toBeTruthy();
    expect(queryButton("Last siden på nytt")).toBeNull();
  });

  it("a timed-out retry that fails again for another reason drops the timeout's reload button", async () => {
    vi.useFakeTimers();
    answerMock.mockImplementationOnce(() => new Promise<AnswerResult>(() => {}));
    answerMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_GENERIC });
    renderSession([question(1)]);
    fireEvent.click(screen.getByRole("radio", { name: "C1" }));
    fireEvent.click(button("Svar"));
    await act(async () => vi.advanceTimersByTime(ANSWER_TIMEOUT_MS));
    expect(button("Last siden på nytt")).toBeTruthy();
    fireEvent.click(button("Svar"));
    // While the retry is in flight, only "Sjekker …".
    expect(queryButton("Last siden på nytt")).toBeNull();
    await act(async () => {});
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_GENERIC);
    expect(queryButton("Last siden på nytt")).toBeNull();
    expect(button("Svar").getAttribute("aria-disabled")).toBeNull();
  });

  it("a failed answer: inline alert, focus stays on Svar, choice kept, Svar works again", async () => {
    answerMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_GENERIC });
    const user = renderSession([question(1), question(2)]);
    await user.click(screen.getByRole("radio", { name: "B1" }));
    await user.click(button("Svar"));
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_GENERIC);
    expect(document.activeElement).toBe(button("Svar"));
    expect(button("Svar").getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
    expect(checked()).toEqual([false, true, false, false]);
    expect(heading(2).textContent).toBe("Spørsmål 1 av 2");
    expect(queryButton("Last siden på nytt")).toBeNull();
    await user.click(button("Svar"));
    expect(answerMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("heading", { level: 3, name: "Feil" })).toBeTruthy();
  });

  it("a rejected call (network) is the generic retry error", async () => {
    answerMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const user = renderSession([question(1)]);
    await user.click(screen.getByRole("radio", { name: "B1" }));
    await user.click(button("Svar"));
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_GENERIC);
    expect(document.activeElement).toBe(button("Svar"));
  });

  it.each([MESSAGE_QUESTION_NOT_FOUND, MESSAGE_ATTEMPT_FINISHED])(
    "Question or attempt gone (%s): Svar aria-disabled (focus stays on it), 'Last siden på nytt' reloads the page",
    async (message) => {
      answerMock.mockResolvedValueOnce({ ok: false, error: message });
      const user = renderSession([question(1)]);
      await user.click(screen.getByRole("radio", { name: "B1" }));
      await user.click(button("Svar"));
      expect(screen.getByRole("alert").textContent).toBe(message);
      expect(document.activeElement).toBe(button("Svar"));
      // E4: one way on — Svar is aria-disabled (not disabled) and does nothing.
      expect(button("Svar").getAttribute("aria-disabled")).toBe("true");
      expect(button("Svar").hasAttribute("disabled")).toBe(false);
      await user.click(button("Svar"));
      await user.click(screen.getByRole("radio", { name: "C1" }));
      await user.click(button("Svar"));
      expect(answerMock).toHaveBeenCalledTimes(1);
      expect(button("Svar").getAttribute("aria-disabled")).toBe("true");
      await user.click(button("Last siden på nytt"));
      expect(reloadPage).toHaveBeenCalledTimes(1);
    },
  );

  it("a retry-class failure leaves Svar usable (not aria-disabled)", async () => {
    answerMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_GENERIC });
    const user = renderSession([question(1)]);
    await user.click(screen.getByRole("radio", { name: "B1" }));
    await user.click(button("Svar"));
    expect(button("Svar").getAttribute("aria-disabled")).toBeNull();
  });

  it.each([
    ["the action found no user", () => answerMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_SESSION_GONE })],
    ["the proxy refused the call (401)", () => answerMock.mockRejectedValueOnce(new Error(ACTION_SESSION_EXPIRED))],
  ])("session gone (%s): a login link, no feedback", async (_, fail) => {
    fail();
    const user = renderSession([question(1)]);
    await user.click(screen.getByRole("radio", { name: "B1" }));
    await user.click(button("Svar"));
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_SESSION_GONE);
    expect(screen.getByRole("link", { name: "Logg inn på nytt" }).getAttribute("href")).toBe("/auth/login");
    expect(screen.queryByRole("heading", { level: 3 })).toBeNull();
    // E4: Svar is aria-disabled, focus stays on it, and it sends nothing more.
    expect(document.activeElement).toBe(button("Svar"));
    expect(button("Svar").getAttribute("aria-disabled")).toBe("true");
    await user.click(button("Svar"));
    expect(answerMock).toHaveBeenCalledTimes(1);
  });

  it("a reload-class failure after a retry failure moves focus to its action", async () => {
    answerMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_GENERIC });
    answerMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_QUESTION_NOT_FOUND });
    const user = renderSession([question(1)]);
    await user.click(screen.getByRole("radio", { name: "B1" }));
    await user.click(button("Svar"));
    expect(document.activeElement).toBe(button("Svar"));
    await user.click(button("Svar"));
    expect(document.activeElement).toBe(button("Last siden på nytt"));
  });
});

describe("QuizSession: feedback (UX-DR14)", () => {
  it("a correct answer: 'Riktig' with the Check icon, both marks on the chosen option, focus on the verdict, Neste last", async () => {
    const user = renderSession([question(1), question(2)]);
    await user.click(screen.getByRole("radio", { name: "C1" }));
    await user.click(button("Svar"));
    const verdict = screen.getByRole("heading", { level: 3, name: "Riktig" });
    expect(document.activeElement).toBe(verdict);
    expect(verdict.querySelector("svg.lucide-check")).not.toBeNull();
    expect(screen.queryByRole("radiogroup")).toBeNull();
    const correct = screen.getByText("C1").closest("li")!;
    expect(within(correct).getByText("✓ Riktig svar")).toBeTruthy();
    expect(within(correct).getByText("Ditt svar")).toBeTruthy();
    expect(screen.getAllByText("✓ Riktig svar")).toHaveLength(1);
    expect(screen.getAllByText("Ditt svar")).toHaveLength(1);
    // UX-DR14 order: verdict → options → explanation → source chip → Neste,
    // with Neste the last element (and so the last tab stop) of the feedback.
    const feedback = verdict.closest("[data-answer-feedback]")!;
    const next = button("Neste");
    expect(feedback.lastElementChild).toBe(next);
    expect(feedback.firstElementChild).toBe(verdict);
    const source = within(feedback as HTMLElement).getByText(/Kilde:/);
    expect(source.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Tab order from the verdict: the source chip's page button(s), then Neste.
    const chipButtons = within(feedback as HTMLElement)
      .getAllByRole("button")
      .filter((b) => b !== next);
    expect(chipButtons.length).toBeGreaterThan(0);
    for (const chip of chipButtons) {
      await user.tab();
      expect(document.activeElement).toBe(chip);
    }
    await user.tab();
    expect(document.activeElement).toBe(next);
  });

  it("a wrong answer: 'Feil' with the X icon, the two marks on their own options", async () => {
    const user = renderSession([question(1), question(2)]);
    await user.click(screen.getByRole("radio", { name: "A1" }));
    await user.click(button("Svar"));
    const verdict = screen.getByRole("heading", { level: 3, name: "Feil" });
    expect(verdict.querySelector("svg.lucide-x")).not.toBeNull();
    expect(within(screen.getByText("C1").closest("li")!).getByText("✓ Riktig svar")).toBeTruthy();
    expect(within(screen.getByText("C1").closest("li")!).queryByText("Ditt svar")).toBeNull();
    expect(within(screen.getByText("A1").closest("li")!).getByText("Ditt svar")).toBeTruthy();
    expect(within(screen.getByText("B1").closest("li")!).queryByText(/Riktig svar|Ditt svar/)).toBeNull();
  });

  it("order: verdict, options, explanation, unverified reason, source chip; no green, red or live region", async () => {
    answerMock.mockImplementationOnce(async (_a, questionId, option) =>
      byChoice(questionId, option, { unverifiedReason: "Ikke støttet av teksten på side 4." }),
    );
    const user = renderSession([question(1, { verificationStatus: "unverified" })]);
    expect(screen.queryByText("Ikke støttet av teksten på side 4.")).toBeNull();
    await user.click(screen.getByRole("radio", { name: "B1" }));
    await user.click(button("Svar"));
    const block = document.querySelector<HTMLElement>("[data-answer-feedback]")!;
    const order = [
      screen.getByRole("heading", { level: 3, name: "Feil" }),
      screen.getByText("A1"),
      screen.getByText("Forklaringen her."),
      screen.getByText("Ikke støttet av teksten på side 4."),
      screen.getByRole("button", { name: "s. 4, åpne side 4" }),
    ];
    for (const element of order) expect(block.contains(element)).toBe(true);
    for (let i = 1; i < order.length; i++) {
      expect(
        order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    expect(screen.getByText("Forklaringen her.").getAttribute("lang")).toBe("nb");
    const classes = [block, ...block.querySelectorAll("*")]
      .filter((element) => !element.closest("p.text-status-unverified"))
      .map((element) => element.getAttribute("class") ?? "")
      .join(" ");
    expect(classes).not.toMatch(/green|red|destructive|emerald|status-verified/);
    expect(document.querySelector("[aria-live]")).toBeNull();
    // The badge stays shown with the feedback.
    expect(screen.getByText("Ikke verifisert")).toBeTruthy();
  });

  it.each([
    ["pending (Sjekkes)", { verificationStatus: "pending" as const, jobEnded: false }, "Sjekkes"],
    ["verified", { verificationStatus: "verified" as const }, "Verifisert"],
  ])(
    "E3: %s at load but the answer has an unverified reason → badge, border and pinned card unverified",
    async (_, extra, before) => {
      answerMock.mockImplementationOnce(async (_a, questionId, option) =>
        byChoice(questionId, option, { unverifiedReason: "Ikke støttet av teksten på side 4." }),
      );
      const user = renderSession([question(1, extra), question(2)]);
      expect(screen.getByText(before)).toBeTruthy();
      expect(heading(2).nextElementSibling?.className).not.toContain("border-l-4");
      await user.click(screen.getByRole("radio", { name: "B1" }));
      await user.click(button("Svar"));
      expect(screen.getByText("Ikke verifisert")).toBeTruthy();
      expect(screen.queryByText(before)).toBeNull();
      expect(heading(2).nextElementSibling?.className).toContain("border-l-4");
      await user.click(button("s. 4, åpne side 4"));
      const layer = document.querySelector<HTMLElement>("[data-source-view]")!;
      const pinned = within(layer).getByText("Spørsmål nummer 1?").parentElement!;
      expect(pinned.className).toContain("border-l-4");
      await user.keyboard("{Escape}");
      // The next Question keeps its own status from the load.
      await user.click(button("Neste"));
      expect(screen.getByText("Verifisert")).toBeTruthy();
      expect(heading(2).nextElementSibling?.className).not.toContain("border-l-4");
    },
  );

  it("E3: no unverified reason in the answer keeps the status from the load", async () => {
    const user = renderSession([question(1, { verificationStatus: "pending", jobEnded: false })]);
    await user.click(screen.getByRole("radio", { name: "B1" }));
    await user.click(button("Svar"));
    expect(screen.getByText("Sjekkes")).toBeTruthy();
    expect(screen.queryByText("Ikke verifisert")).toBeNull();
  });

  it("alreadyAnswered: the feedback is for the stored choice, with a note", async () => {
    answerMock.mockResolvedValueOnce({
      ok: true,
      data: answer("q1", { chosenOption: 0, verdict: "incorrect", alreadyAnswered: true }),
    });
    const user = renderSession([question(1), question(2)]);
    await user.click(screen.getByRole("radio", { name: "C1" }));
    await user.click(button("Svar"));
    expect(screen.getByRole("heading", { level: 3, name: "Feil" })).toBeTruthy();
    expect(within(screen.getByText("A1").closest("li")!).getByText("Ditt svar")).toBeTruthy();
    expect(within(screen.getByText("C1").closest("li")!).queryByText("Ditt svar")).toBeNull();
    expect(
      screen.getByText("Du hadde allerede svart på dette spørsmålet. Her er svaret som ble lagret."),
    ).toBeTruthy();
  });

  it("the source chip opens the source view with the Question and its correct answer pinned", async () => {
    const user = renderSession([question(1), question(2)]);
    await user.click(screen.getByRole("radio", { name: "A1" }));
    await user.click(button("Svar"));
    await user.click(button("s. 4, åpne side 4"));
    const layer = document.querySelector<HTMLElement>("[data-source-view]")!;
    expect(layer).not.toBeNull();
    expect(within(layer).getByRole("heading", { name: "Side 4 av 9" })).toBeTruthy();
    expect(within(layer).getByText("Spørsmål nummer 1?")).toBeTruthy();
    expect(within(layer).getByText("✓ Riktig svar:")).toBeTruthy();
    expect(within(layer).getByText("C1")).toBeTruthy();
    expect(within(layer).queryByText("A1")).toBeNull();
    expect(within(layer).getByRole("heading", { level: 1, name: "Quiz" })).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(document.querySelector("[data-source-view]")).toBeNull();
    // The quiz state survived.
    expect(screen.getByRole("heading", { level: 3, name: "Feil" })).toBeTruthy();
  });
});

describe("QuizSession: Neste and the score screen", () => {
  it("Neste shows the next Question with focus on its heading and no choice", async () => {
    const user = renderSession([question(1), question(2), question(3)]);
    await user.click(screen.getByRole("radio", { name: "A1" }));
    await user.click(button("Svar"));
    await user.click(button("Neste"));
    expect(heading(2).textContent).toBe("Spørsmål 2 av 3");
    expect(document.activeElement).toBe(heading(2));
    expect(checked()).toEqual([false, false, false, false]);
    expect(button("Svar").getAttribute("aria-disabled")).toBe("true");
  });

  it("the last answer comes back finished: Neste shows the score with focus and Tilbake til kurset", async () => {
    answerMock.mockImplementation(async (_a, questionId, option) =>
      byChoice(questionId, option, questionId === "q2" ? { finished: true, score: 1, total: 2 } : {}),
    );
    const user = renderSession([question(1), question(2)]);
    await user.click(screen.getByRole("radio", { name: "C1" }));
    await user.click(button("Svar"));
    await user.click(button("Neste"));
    await user.click(screen.getByRole("radio", { name: "A2" }));
    await user.click(button("Svar"));
    await user.click(button("Neste"));
    const score = heading(2);
    expect(score.textContent).toBe("1 av 2");
    expect(document.activeElement).toBe(score);
    expect(screen.getByRole("link", { name: "Tilbake til kurset" }).getAttribute("href")).toBe(
      `/courses/${COURSE}`,
    );
    expect(screen.queryByRole("radiogroup")).toBeNull();
  });

  it("a half score is shown with a decimal comma", async () => {
    answerMock.mockResolvedValueOnce({
      ok: true,
      data: answer("q1", { finished: true, score: 8.5, total: 12 }),
    });
    const user = renderSession([question(1)]);
    await user.click(screen.getByRole("radio", { name: "A1" }));
    await user.click(button("Svar"));
    await user.click(button("Neste"));
    expect(heading(2).textContent).toBe("8,5 av 12");
  });

  it("finished in the RPC's answer before the end of the local list: Neste goes to the score", async () => {
    answerMock.mockResolvedValueOnce({
      ok: true,
      data: answer("q1", { finished: true, score: 0, total: 1, alreadyAnswered: true }),
    });
    const user = renderSession([question(1), question(2)]);
    await user.click(screen.getByRole("radio", { name: "A1" }));
    await user.click(button("Svar"));
    await user.click(button("Neste"));
    expect(heading(2).textContent).toBe("0 av 1");
  });

  it("the last local Question answered but not finished (regenerated): the reload-class message (I/O 32)", async () => {
    const user = renderSession([question(1)]);
    await user.click(screen.getByRole("radio", { name: "A1" }));
    await user.click(button("Svar"));
    await user.click(button("Neste"));
    const message = screen.getByText(MESSAGE_QUIZ_GONE);
    expect(document.activeElement).toBe(message);
    expect(screen.queryByText(EMPTY_QUIZ)).toBeNull();
    await user.click(button("Last siden på nytt"));
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });
});

describe("QuizSession: reload rebuild and special states (Decision 9)", () => {
  it("answered Questions are skipped: the first unanswered one is shown with its number", () => {
    renderSession([question(1), question(2), question(3)], { answeredIds: ["q1", "q2"] });
    expect(heading(2).textContent).toBe("Spørsmål 3 av 3");
    expect(document.activeElement).toBe(heading(2));
  });

  it("an unanswered first Question stays the first", () => {
    renderSession([question(1), question(2)], { answeredIds: [] });
    expect(heading(2).textContent).toBe("Spørsmål 1 av 2");
  });

  it("a finished attempt shows its stored score at once, with focus", () => {
    renderSession([question(1), question(2)], {
      answeredIds: ["q1", "q2"],
      finished: { score: 8.5, total: 12, weakPointCountAfter: 0, previousWeakPointCount: null },
    });
    expect(heading(2).textContent).toBe("8,5 av 12");
    expect(document.activeElement).toBe(heading(2));
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.getByRole("link", { name: "Tilbake til kurset" })).toBeTruthy();
  });

  it("a finished attempt with an empty list still shows the score", () => {
    renderSession([], { finished: { score: 2, total: 3, weakPointCountAfter: 0, previousWeakPointCount: null } });
    expect(heading(2).textContent).toBe("2 av 3");
  });

  it("no multiple-choice Questions and the attempt not finished: ONLY the empty text and Tilbake til dokumentet (I/O 24, 31)", () => {
    renderSession([]);
    const empty = screen.getByText(EMPTY_QUIZ);
    expect(document.activeElement).toBe(empty);
    expect(screen.queryByText(MESSAGE_QUIZ_GONE)).toBeNull();
    expect(queryButton("Last siden på nytt")).toBeNull();
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Tilbake til dokumentet" }).getAttribute("href")).toBe(
      `/documents/${DOC.id}`,
    );
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("all Questions answered but not finished: the reload-class message with Last siden på nytt, not a hanging page (I/O 32)", async () => {
    const user = renderSession([question(1)], { answeredIds: ["q1"] });
    expect(screen.getByText(MESSAGE_QUIZ_GONE)).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByText(MESSAGE_QUIZ_GONE));
    expect(screen.queryByText(EMPTY_QUIZ)).toBeNull();
    expect(screen.getByRole("link", { name: "Tilbake til dokumentet" })).toBeTruthy();
    await user.click(button("Last siden på nytt"));
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });
});

describe("QuizSession: back/forward to the attempt (E2, I/O 23)", () => {
  const props = (attemptId: string, finished: QuizScore | null = null) => ({
    attemptId,
    courseId: COURSE,
    documentId: DOC.id,
    questions: [question(1), question(2)],
    answeredIds: [] as string[],
    finished,
  });
  /** Lets the cleanup's macrotask (the attempt marked as left) run. */
  const tick = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 5)));

  it("a normal first load (also under StrictMode) does not refresh", async () => {
    render(
      <StrictMode>
        <QuizSession {...props("e2-first")} />
      </StrictMode>,
    );
    await tick();
    expect(refresh).not.toHaveBeenCalled();
    expect(heading(2).textContent).toBe("Spørsmål 1 av 2");
  });

  it("shown again after Activity hid it (back/forward): one refresh; the refreshed data shows the stored score", async () => {
    const view = render(
      <Activity mode="visible">
        <QuizSession {...props("e2-activity")} />
      </Activity>,
    );
    await tick();
    view.rerender(
      <Activity mode="hidden">
        <QuizSession {...props("e2-activity")} />
      </Activity>,
    );
    await tick();
    expect(refresh).not.toHaveBeenCalled();
    view.rerender(
      <Activity mode="visible">
        <QuizSession {...props("e2-activity")} />
      </Activity>,
    );
    await tick();
    expect(refresh).toHaveBeenCalledTimes(1);
    // The refreshed server data: the attempt was finished meanwhile.
    view.rerender(
      <Activity mode="visible">
        <QuizSession {...props("e2-activity", { score: 1.5, total: 2, weakPointCountAfter: 0, previousWeakPointCount: null })} />
      </Activity>,
    );
    await tick();
    expect(heading(2).textContent).toBe("1,5 av 2");
    expect(document.activeElement).toBe(heading(2));
    // No loop: the new props did not refresh again.
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("remounted from the client cache after leaving: one refresh", async () => {
    const first = render(<QuizSession {...props("e2-remount")} />);
    await tick();
    first.unmount();
    await tick();
    render(<QuizSession {...props("e2-remount")} />);
    await tick();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("no refresh when the score is shown", async () => {
    const view = render(
      <Activity mode="visible">
        <QuizSession {...props("e2-finished", { score: 2, total: 2, weakPointCountAfter: 0, previousWeakPointCount: null })} />
      </Activity>,
    );
    await tick();
    view.rerender(
      <Activity mode="hidden">
        <QuizSession {...props("e2-finished", { score: 2, total: 2, weakPointCountAfter: 0, previousWeakPointCount: null })} />
      </Activity>,
    );
    await tick();
    view.rerender(
      <Activity mode="visible">
        <QuizSession {...props("e2-finished", { score: 2, total: 2, weakPointCountAfter: 0, previousWeakPointCount: null })} />
      </Activity>,
    );
    await tick();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("restored from the browser's bfcache (pageshow persisted): refresh; a normal pageshow does not", async () => {
    render(<QuizSession {...props("e2-bfcache")} />);
    await tick();
    const pageshow = (persisted: boolean) => {
      const event = new Event("pageshow");
      Object.defineProperty(event, "persisted", { value: persisted });
      window.dispatchEvent(event);
    };
    pageshow(false);
    expect(refresh).not.toHaveBeenCalled();
    pageshow(true);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
