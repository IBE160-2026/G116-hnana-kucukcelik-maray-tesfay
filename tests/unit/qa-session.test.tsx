// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AskResult, QaShownAnswer } from "@/features/qa/answer";
import { QaSession } from "@/features/qa/components/qa-session";
import { QaSessionReset } from "@/features/qa/components/qa-session-reset";
import { MESSAGE_QA_CAPPED, QA_LOADING } from "@/features/qa/messages";
import {
  ensureQaSession,
  getQaSession,
  historyFor,
  isWithinDocument,
  resetQaSession,
  resetQaSessionForTests,
} from "@/features/qa/session-store";
import { QA_HISTORY_MAX_TURNS } from "@/lib/ai/schemas";

// Story 6.1 + 6.2 (spec 6, 5.5 and Decision 5): the Q&A page in the DOM.
// - a found Answer: badge (Verifisert / Ikke verifisert, never Sjekkes),
//   reason when unverified, source pages; a not-found Answer: text only;
// - waiting: "Leter i dokumentet …", "Spør" aria-disabled, Textarea readOnly;
// - the history sent with each question (empty first, then the pairs, at
//   most QA_HISTORY_MAX_TURNS); errors inline with the question kept; at the
//   cap "Spør" stays aria-disabled for the session (no more calls);
// - the session store: kept for the same Document, emptied for another
//   Document and when the path leaves the Document (QaSessionReset); an
//   Answer that comes back after a reset is dropped.
// The Server Action is mocked; the source chip renders as plain text
// without a SourceViewProvider.

const ask = vi.hoisted(() => vi.fn());
vi.mock("@/features/qa/ask-action", () => ({ askDocument: ask }));
const nav = vi.hoisted(() => ({ pathname: "/documents/doc-a/spor-dokumentet" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));

const DOC_A = "doc-a";
const DOC_B = "doc-b";

const verified: QaShownAnswer = {
  found: true,
  text: "Fremmednøkler sikrer referanseintegritet.",
  sourcePages: [2, 4],
  status: "verified",
  reason: null,
};
const unverified: QaShownAnswer = {
  found: true,
  text: "Noe annet.",
  sourcePages: [3],
  status: "unverified",
  reason: "Innholdet samsvarer ikke tydelig med teksten på side 3.",
};
const notFound: QaShownAnswer = { found: false, text: "Dokumentet sier ikke noe om dette.", sourcePages: [], status: null, reason: null };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => {
  resetQaSessionForTests();
  ask.mockReset();
  nav.pathname = "/documents/doc-a/spor-dokumentet";
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function renderQa(documentId = DOC_A) {
  const user = userEvent.setup();
  const view = render(<QaSession documentId={documentId} lang="nb" />);
  return { user, ...view };
}

/** The Answer text in the conversation (the live region repeats it once). */
async function findAnswer(text: string): Promise<HTMLElement> {
  const list = await screen.findByRole("list", { name: "Samtalen" });
  return within(list).findByText(text);
}

async function askQuestion(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.type(screen.getByLabelText("Ditt spørsmål"), text);
  await user.click(screen.getByRole("button", { name: "Spør" }));
}

describe("QaSession", () => {
  it("a found, verified Answer: badge Verifisert and its source pages; the first question sends no history", async () => {
    ask.mockResolvedValueOnce({ ok: true, answer: verified } satisfies AskResult);
    const { user } = renderQa();
    expect(screen.getByText(/Still et spørsmål om dokumentet/)).toBeTruthy();
    await askQuestion(user, "Hva gjør fremmednøkler?");
    const text = await findAnswer(verified.text);
    expect(ask).toHaveBeenCalledWith(DOC_A, "Hva gjør fremmednøkler?", []);
    const card = text.closest("[data-qa-answer]") as HTMLElement;
    expect(card.getAttribute("data-qa-answer")).toBe("verified");
    expect(within(card).getByText("Verifisert")).toBeTruthy();
    expect(within(card).queryByText("Sjekkes")).toBeNull();
    expect(within(card).getByText("Kilde: s. 2, 4")).toBeTruthy();
    expect(text.getAttribute("lang")).toBe("nb");
    // The input is cleared and focused again.
    expect((screen.getByLabelText("Ditt spørsmål") as HTMLTextAreaElement).value).toBe("");
    expect(document.activeElement).toBe(screen.getByLabelText("Ditt spørsmål"));
  });

  it("an unverified Answer shows its reason; a not-found Answer has no badge and no source", async () => {
    ask.mockResolvedValueOnce({ ok: true, answer: unverified }).mockResolvedValueOnce({ ok: true, answer: notFound });
    const { user } = renderQa();
    await askQuestion(user, "Første?");
    expect(await screen.findByText(unverified.reason!)).toBeTruthy();
    expect(screen.getByText("Ikke verifisert")).toBeTruthy();
    await askQuestion(user, "Andre?");
    const card = (await findAnswer(notFound.text)).closest("[data-qa-answer]") as HTMLElement;
    expect(card.getAttribute("data-qa-answer")).toBe("not-found");
    expect(within(card).queryByText(/Verifisert|Ikke verifisert|Sjekkes/)).toBeNull();
    expect(within(card).queryByText(/Kilde/)).toBeNull();
  });

  it("while waiting: Leter i dokumentet …, Spør aria-disabled, the Textarea readOnly; follow-ups send the history", async () => {
    const first = deferred<AskResult>();
    ask.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ ok: true, answer: notFound });
    const { user } = renderQa();
    await askQuestion(user, "Hva gjør fremmednøkler?");
    expect(screen.getByText(QA_LOADING)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Spør" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByLabelText("Ditt spørsmål").hasAttribute("readonly")).toBe(true);
    // A second click while waiting does nothing.
    await user.click(screen.getByRole("button", { name: "Spør" }));
    expect(ask).toHaveBeenCalledTimes(1);
    await act(async () => first.resolve({ ok: true, answer: verified }));
    expect(screen.queryByText(QA_LOADING)).toBeNull();
    await askQuestion(user, "Forklar det enklere.");
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    expect(ask).toHaveBeenLastCalledWith(DOC_A, "Forklar det enklere.", [
      { question: "Hva gjør fremmednøkler?", answer: verified.text },
    ]);
  });

  it("Ctrl+Enter submits from the Textarea", async () => {
    ask.mockResolvedValueOnce({ ok: true, answer: verified });
    const { user } = renderQa();
    await user.type(screen.getByLabelText("Ditt spørsmål"), "Hva?");
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(ask).toHaveBeenCalledWith(DOC_A, "Hva?", []));
  });

  it("an error is shown inline and the question is kept; an empty question is not sent", async () => {
    ask.mockResolvedValueOnce({ ok: false, error: "Det tok for lang tid å finne svaret. Prøv igjen." });
    const { user } = renderQa();
    await user.click(screen.getByRole("button", { name: "Spør" }));
    expect(screen.getByRole("alert").textContent).toBe("Skriv et spørsmål først.");
    expect(ask).not.toHaveBeenCalled();
    await askQuestion(user, "Hva?");
    expect((await screen.findByRole("alert")).textContent).toBe("Det tok for lang tid å finne svaret. Prøv igjen.");
    expect((screen.getByLabelText("Ditt spørsmål") as HTMLTextAreaElement).value).toBe("Hva?");
    expect(screen.getByRole("button", { name: "Spør" }).getAttribute("aria-disabled")).toBe("false");
  });

  it("at the cap: the limit message, and Spør stays aria-disabled for the session (no more calls)", async () => {
    ask.mockResolvedValueOnce({ ok: false, error: MESSAGE_QA_CAPPED, capped: true });
    const { user } = renderQa();
    await askQuestion(user, "Hva?");
    expect((await screen.findByRole("alert")).textContent).toBe(MESSAGE_QA_CAPPED);
    expect(screen.getByRole("button", { name: "Spør" }).getAttribute("aria-disabled")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Spør" }));
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("an Answer that comes back after the session was reset is dropped", async () => {
    const pending = deferred<AskResult>();
    ask.mockReturnValueOnce(pending.promise);
    const { user } = renderQa();
    await askQuestion(user, "Hva?");
    act(() => {
      resetQaSession();
      ensureQaSession(DOC_A);
    });
    await act(async () => pending.resolve({ ok: true, answer: verified }));
    expect(screen.queryByText(verified.text)).toBeNull();
    expect(getQaSession().turns).toEqual([]);
    expect(screen.queryByText(QA_LOADING)).toBeNull();
  });
});

describe("the session store and QaSessionReset (Decision 5)", () => {
  it("another Document empties the session; the same Document keeps it", async () => {
    ask.mockResolvedValue({ ok: true, answer: verified });
    const { user, unmount } = renderQa(DOC_A);
    await askQuestion(user, "Hva?");
    await findAnswer(verified.text);
    unmount();
    // Back on the same Document (S1): kept.
    renderQa(DOC_A);
    expect(await findAnswer(verified.text)).toBeTruthy();
    cleanup();
    // Another Document: a new, empty session.
    renderQa(DOC_B);
    expect(screen.queryByText(verified.text)).toBeNull();
    expect(getQaSession()).toMatchObject({ documentId: DOC_B, turns: [] });
  });

  it("QaSessionReset empties the session when the path leaves the Document, not for its subpages", () => {
    ensureQaSession(DOC_A);
    const before = getQaSession().sessionId;
    nav.pathname = "/documents/doc-a/sammendrag";
    const { rerender } = render(<QaSessionReset />);
    expect(getQaSession()).toMatchObject({ documentId: DOC_A, sessionId: before });
    nav.pathname = "/documents/doc-a";
    rerender(<QaSessionReset />);
    expect(getQaSession().documentId).toBe(DOC_A);
    nav.pathname = "/courses/course-1";
    rerender(<QaSessionReset />);
    expect(getQaSession()).toMatchObject({ documentId: null, turns: [] });
    expect(getQaSession().sessionId).toBe(before + 1);
  });

  it("isWithinDocument matches the Document page and its subpages only", () => {
    expect(isWithinDocument("/documents/doc-a", DOC_A)).toBe(true);
    expect(isWithinDocument("/documents/doc-a/spor-dokumentet", DOC_A)).toBe(true);
    expect(isWithinDocument("/documents/doc-ab", DOC_A)).toBe(false);
    expect(isWithinDocument("/documents/doc-b/sammendrag", DOC_A)).toBe(false);
    expect(isWithinDocument("/courses", DOC_A)).toBe(false);
  });

  it("sends at most QA_HISTORY_MAX_TURNS earlier pairs, the newest ones", () => {
    const turns = Array.from({ length: QA_HISTORY_MAX_TURNS + 3 }, (_, i) => ({
      id: i,
      question: `Q${i}`,
      answer: { ...verified, text: `A${i}` },
    }));
    const history = historyFor(turns);
    expect(history).toHaveLength(QA_HISTORY_MAX_TURNS);
    expect(history[0]).toEqual({ question: "Q3", answer: "A3" });
    expect(history.at(-1)).toEqual({ question: `Q${QA_HISTORY_MAX_TURNS + 2}`, answer: `A${QA_HISTORY_MAX_TURNS + 2}` });
  });
});

// Review patch (2026-12-02): B4/E6/V1, E1/B7, E2/V10, E5, E9d, V2, V6, V8, V9.
describe("review patch: session state, cap, announcements", () => {
  const live = () => document.querySelector("[data-qa-live]") as HTMLElement;

  it("B4/V1: a reset clears the typed draft and the live region (the page instance kept, as under Activity)", async () => {
    ask.mockResolvedValueOnce({ ok: true, answer: verified });
    const { user } = renderQa();
    await askQuestion(user, "Hva?");
    await findAnswer(verified.text);
    expect(live().textContent).toBe(verified.text);
    await user.type(screen.getByLabelText("Ditt spørsmål"), "Et utkast");
    // Leaving the Document and coming back: same component, new session.
    act(() => {
      resetQaSession();
      ensureQaSession(DOC_A);
    });
    await waitFor(() => expect((screen.getByLabelText("Ditt spørsmål") as HTMLTextAreaElement).value).toBe(""));
    expect(live().textContent).toBe("");
    expect(screen.queryByRole("list", { name: "Samtalen" })).toBeNull();
  });

  it("E1/B7: a remount while waiting keeps the busy state; no second request", async () => {
    const pending = deferred<AskResult>();
    ask.mockReturnValueOnce(pending.promise);
    const { user, unmount } = renderQa();
    await askQuestion(user, "Hva?");
    unmount();
    const again = renderQa();
    expect(screen.getByText(QA_LOADING)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Spør" }).getAttribute("aria-disabled")).toBe("true");
    await again.user.type(screen.getByLabelText("Ditt spørsmål"), "Nytt?");
    await again.user.click(screen.getByRole("button", { name: "Spør" }));
    expect(ask).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve({ ok: true, answer: verified }));
    expect(await findAnswer(verified.text)).toBeTruthy();
    expect(screen.queryByText(QA_LOADING)).toBeNull();
  });

  it("E2/V10: at the cap the Textarea is aria-disabled and readOnly too", async () => {
    ask.mockResolvedValueOnce({ ok: false, error: MESSAGE_QA_CAPPED, capped: true });
    const { user } = renderQa();
    await askQuestion(user, "Hva?");
    await screen.findByRole("alert");
    const input = screen.getByLabelText("Ditt spørsmål");
    expect(input.getAttribute("aria-disabled")).toBe("true");
    expect(input.hasAttribute("readonly")).toBe(true);
  });

  it("V6: the cap flag is cleared with the session", async () => {
    ask.mockResolvedValueOnce({ ok: false, error: MESSAGE_QA_CAPPED, capped: true }).mockResolvedValueOnce({ ok: true, answer: verified });
    const { user } = renderQa();
    await askQuestion(user, "Hva?");
    await screen.findByRole("alert");
    act(() => {
      resetQaSession();
      ensureQaSession(DOC_A);
    });
    expect(screen.getByRole("button", { name: "Spør" }).getAttribute("aria-disabled")).toBe("false");
    expect(screen.queryByRole("alert")).toBeNull();
    await askQuestion(user, "Igjen?");
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
  });

  it("V8: two equal Answers in a row are both announced (a new live-region node each time)", async () => {
    ask.mockResolvedValue({ ok: true, answer: notFound });
    const { user } = renderQa();
    await askQuestion(user, "Første?");
    await waitFor(() => expect(live().textContent).toBe(notFound.text));
    const firstNode = live().firstElementChild;
    await askQuestion(user, "Andre?");
    await waitFor(() => expect(screen.getAllByText(notFound.text).length).toBeGreaterThanOrEqual(3));
    expect(live().textContent).toBe(notFound.text);
    expect(live().firstElementChild).not.toBe(firstNode);
  });

  it("V2: A → B → A starts an empty session on A again", async () => {
    ask.mockResolvedValue({ ok: true, answer: verified });
    const first = renderQa(DOC_A);
    await askQuestion(first.user, "Hva?");
    await findAnswer(verified.text);
    first.unmount();
    renderQa(DOC_B);
    expect(getQaSession().documentId).toBe(DOC_B);
    cleanup();
    renderQa(DOC_A);
    expect(screen.queryByRole("list", { name: "Samtalen" })).toBeNull();
    expect(getQaSession()).toMatchObject({ documentId: DOC_A, turns: [] });
  });

  it("E5: an upper-case id in the path is the same Document; Spør never returns silently", async () => {
    expect(isWithinDocument("/documents/DOC-A/spor-dokumentet", DOC_A)).toBe(true);
    ask.mockResolvedValueOnce({ ok: true, answer: verified });
    const { user } = renderQa(DOC_A);
    // The store was reset behind the page's back (e.g. by the path listener).
    act(() => resetQaSession());
    await askQuestion(user, "Hva?");
    expect(await findAnswer(verified.text)).toBeTruthy();
    expect(ask).toHaveBeenCalledWith(DOC_A, "Hva?", []);
  });

  it("E9d: Ctrl+Enter while an IME is composing does not submit", () => {
    renderQa();
    const input = screen.getByLabelText("Ditt spørsmål");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, isComposing: true, bubbles: true }));
    expect(ask).not.toHaveBeenCalled();
  });

  it("V9: the 10 s hint appears while waiting", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const pending = deferred<AskResult>();
    ask.mockReturnValueOnce(pending.promise);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<QaSession documentId={DOC_A} lang="nb" />);
    await user.type(screen.getByLabelText("Ditt spørsmål"), "Hva?");
    await user.click(screen.getByRole("button", { name: "Spør" }));
    expect(screen.queryByText("Dette tar litt lenger tid enn vanlig.")).toBeNull();
    act(() => vi.advanceTimersByTime(10_000));
    expect(screen.getByText("Dette tar litt lenger tid enn vanlig.")).toBeTruthy();
    await act(async () => pending.resolve({ ok: true, answer: verified }));
    expect(screen.queryByText("Dette tar litt lenger tid enn vanlig.")).toBeNull();
  });
});
