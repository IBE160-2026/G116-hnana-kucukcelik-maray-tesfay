// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FlashcardView } from "@/features/generation/queries";
import { SourceViewProvider } from "@/features/material";
import type { SourceDocument } from "@/features/material/source-document";
import type { MarkResult } from "@/features/review/mark-actions";
import { EMPTY_FLASHCARDS } from "@/features/generation/components/flashcard-list";
import {
  MESSAGE_CARD_NOT_FOUND,
  MESSAGE_GENERIC,
  MESSAGE_SESSION_GONE,
} from "@/features/review/messages";
import type { StoredMark } from "@/features/review/queue";
import { ReviewSession, SAVE_TIMEOUT_MS } from "@/features/review/review-session";
import { ACTION_SESSION_EXPIRED } from "@/lib/supabase/session-expired";

// The review session (features/review/review-session.tsx, Story 3.1) in the
// DOM: one card at a time, front first, back on request, the badge on both
// sides and the UX-DR4 reason, "X av Y kort igjen", the polite live region,
// focus to the card heading on each new card, the queue moving only after a
// saved mark, inline error on a failed save with one way on per kind of
// failure ("Prøv igjen" for network/server/timeout, "Last siden på nytt"
// when the card is gone, a login link when the session is gone, also when
// the proxy refused the call), focus after a repeated failure,
// aria-disabled while saving, the save timeout, "Avslutt repetisjon"
// waiting for an in-flight save (once, however often it is clicked), the
// empty queue (with the same live region) and the empty Document, and the
// one source chip per card opening the page's source view (blocked while
// saving). markFlashcard, the router, the full reload, the source view's
// Server Action, the browser client and the lazy PDF component are mocked.

const markMock = vi.hoisted(() => vi.fn<(id: string, mark: string) => Promise<MarkResult>>());
vi.mock("@/features/review/mark-actions", () => ({ markFlashcard: markMock }));
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
const reloadPage = vi.hoisted(() => vi.fn());
vi.mock("@/features/review/reload-page", () => ({ reloadPage }));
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
const LIST_HREF = `/documents/${DOC.id}/flashcards`;

const verified = {
  verificationStatus: "verified" as const,
  unverifiedReason: null,
  editedByUser: false,
  jobEnded: true,
};

function card(n: number, extra: Partial<FlashcardView> = {}): FlashcardView {
  return {
    ...verified,
    id: `c${n}`,
    front: `Spørsmål ${n}?`,
    back: `Svar ${n}.`,
    sourcePages: [n],
    lang: "nb",
    ...extra,
  };
}

const ok = (id: string, mark: string): MarkResult => ({
  ok: true,
  data: { flashcardId: id, mark: mark as "knew" | "did_not_know" },
});

beforeEach(() => {
  markMock.mockImplementation(async (id, mark) => ok(id, mark));
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  markMock.mockReset();
  push.mockReset();
  reloadPage.mockReset();
});

function renderSession(cards: FlashcardView[], marks: StoredMark[] = []) {
  const user = userEvent.setup();
  render(
    <SourceViewProvider document={DOC} title="Repetisjon">
      <ReviewSession documentId={DOC.id} cards={cards} marks={marks} emptyText={EMPTY_FLASHCARDS} />
    </SourceViewProvider>,
  );
  return user;
}

const heading = () => screen.getByRole("heading", { level: 2 });
const button = (name: string) => screen.getByRole("button", { name });
const queryButton = (name: string) => screen.queryByRole("button", { name });
/** The visible text (not the live region's copy of it). */
const visible = (text: string) =>
  screen.getAllByText(text).filter((el) => !el.hasAttribute("aria-live"));
const liveRegion = () => document.querySelector<HTMLElement>('[aria-live="polite"]');

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("ReviewSession: one card at a time", () => {
  it("shows the front first with its badge, focus on the heading, progress X av Y", () => {
    renderSession([card(1), card(2), card(3)]);
    expect(heading().textContent).toBe("Kort 1");
    expect(document.activeElement).toBe(heading());
    expect(screen.getByText("Spørsmål 1?").getAttribute("lang")).toBe("nb");
    expect(screen.queryByText("Svar 1.")).toBeNull();
    expect(screen.getAllByText("Verifisert")).toHaveLength(1);
    expect(visible("3 av 3 kort igjen")).toHaveLength(1);
    expect(queryButton("Kunne den")).toBeNull();
    expect(queryButton("Kunne den ikke")).toBeNull();
    expect(queryButton("Rediger")).toBeNull();
    expect(button("Avslutt repetisjon")).toBeTruthy();
    expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
  });

  it("Vis baksiden reveals the back with the badge again, announces it, and offers the two marks", async () => {
    const user = renderSession([card(1), card(2)]);
    await user.click(button("Vis baksiden"));
    expect(screen.getByText("Svar 1.").getAttribute("lang")).toBe("nb");
    expect(screen.getAllByText("Verifisert")).toHaveLength(2);
    await waitFor(() => expect(liveRegion()?.textContent).toBe("Baksiden vises."));
    expect(queryButton("Vis baksiden")).toBeNull();
    expect(button("Kunne den")).toBeTruthy();
    expect(button("Kunne den ikke")).toBeTruthy();
    // Focus is not lost with the reveal button: it is on the back.
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Bakside");
  });

  it("an unverified card: amber border and the reason line, badge on both sides", async () => {
    const user = renderSession([
      card(1, {
        verificationStatus: "unverified",
        unverifiedReason: "Kilden sier noe annet.",
      }),
    ]);
    const article = heading().closest("article")!;
    expect(article.parentElement?.className).toContain("border-l-4");
    expect(screen.getByText("Kilden sier noe annet.")).toBeTruthy();
    expect(screen.getAllByText("Ikke verifisert")).toHaveLength(1);
    await user.click(button("Vis baksiden"));
    expect(screen.getAllByText("Ikke verifisert")).toHaveLength(2);
  });
});

describe("ReviewSession: marks and the queue", () => {
  it("Kunne den saves the mark, drops the card, shows the next one with focus and announces the progress", async () => {
    const user = renderSession([card(1), card(2), card(3)]);
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den"));
    expect(markMock).toHaveBeenCalledWith("c1", "knew");
    expect(heading().textContent).toBe("Kort 2");
    expect(document.activeElement).toBe(heading());
    expect(screen.queryByText("Svar 2.")).toBeNull();
    expect(visible("2 av 3 kort igjen")).toHaveLength(1);
    await waitFor(() => expect(liveRegion()?.textContent).toBe("2 av 3 kort igjen"));
  });

  it("the same progress text twice in a row is announced again: the region is emptied, then refilled", async () => {
    const user = renderSession([card(1), card(2), card(3)]);
    const region = liveRegion()!;
    // Every text the live region holds, in order.
    const texts: string[] = [];
    const observer = new MutationObserver(() => texts.push(region.textContent ?? ""));
    observer.observe(region, { childList: true, characterData: true, subtree: true });
    for (let i = 0; i < 2; i++) {
      await user.click(button("Vis baksiden"));
      await user.click(button("Kunne den"));
    }
    await waitFor(() => expect(region.textContent).toBe("1 av 3 kort igjen"));
    texts.length = 0;
    // The last card missed: it comes straight back and the progress is the
    // same "1 av 3 kort igjen" again.
    await user.click(button("Vis baksiden"));
    await waitFor(() => expect(region.textContent).toBe("Baksiden vises."));
    texts.length = 0;
    await user.click(button("Kunne den ikke"));
    await waitFor(() => expect(region.textContent).toBe("1 av 3 kort igjen"));
    observer.disconnect();
    // Emptied before being set again, so screen readers read it once more.
    expect(texts).toContain("");
    expect(texts.at(-1)).toBe("1 av 3 kort igjen");
    expect(texts.indexOf("")).toBeLessThan(texts.lastIndexOf("1 av 3 kort igjen"));
  });

  it("missing the second-to-last card repeats '2 av 3 kort igjen' and it is announced again", async () => {
    const user = renderSession([card(1), card(2), card(3)]);
    const region = liveRegion()!;
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den"));
    await waitFor(() => expect(region.textContent).toBe("2 av 3 kort igjen"));
    const texts: string[] = [];
    const observer = new MutationObserver(() => texts.push(region.textContent ?? ""));
    observer.observe(region, { childList: true, characterData: true, subtree: true });
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den ikke"));
    await waitFor(() => expect(region.textContent).toBe("2 av 3 kort igjen"));
    observer.disconnect();
    // After "Baksiden vises." the region is emptied, then the same progress
    // text is set again.
    const emptied = texts.lastIndexOf("");
    expect(emptied).toBeGreaterThan(texts.indexOf("Baksiden vises."));
    expect(emptied).toBeLessThan(texts.lastIndexOf("2 av 3 kort igjen"));
  });

  it("Kunne den ikke saves the mark and brings the card back after the others (min(5, remaining))", async () => {
    const user = renderSession([card(1), card(2), card(3)]);
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den ikke"));
    expect(markMock).toHaveBeenCalledWith("c1", "did_not_know");
    expect(visible("3 av 3 kort igjen")).toHaveLength(1);
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) {
      seen.push(heading().textContent!);
      await user.click(button("Vis baksiden"));
      await user.click(button("Kunne den"));
    }
    expect(seen).toEqual(["Kort 2", "Kort 3", "Kort 1"]);
  });

  it("the only card left, missed, comes straight back with focus on its heading again", async () => {
    const user = renderSession([card(1)]);
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den ikke"));
    expect(heading().textContent).toBe("Kort 1");
    expect(document.activeElement).toBe(heading());
    expect(screen.queryByText("Svar 1.")).toBeNull();
  });

  it("starts with the cards last marked Kunne den ikke, newest first", () => {
    renderSession(
      [card(1), card(2), card(3)],
      [
        { flashcardId: "c2", mark: "did_not_know", markedAt: "2026-11-16T10:00:00Z" },
        { flashcardId: "c3", mark: "did_not_know", markedAt: "2026-11-16T11:00:00Z" },
        { flashcardId: "c1", mark: "knew", markedAt: "2026-11-16T12:00:00Z" },
      ],
    );
    expect(heading().textContent).toBe("Kort 3");
  });

  it("the queue empties: the round message with Avslutt repetisjon still shown, the same live region", async () => {
    const user = renderSession([card(1), card(2)]);
    const region = liveRegion();
    for (let i = 0; i < 2; i++) {
      await user.click(button("Vis baksiden"));
      await user.click(button("Kunne den"));
    }
    const [done] = visible("Du har gått gjennom alle kortene denne runden.");
    expect(document.activeElement).toBe(done);
    // Not remounted in the empty-queue branch: the same node announces it.
    expect(liveRegion()).toBe(region);
    expect(region?.isConnected).toBe(true);
    expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
    await waitFor(() =>
      expect(region?.textContent).toBe("Du har gått gjennom alle kortene denne runden."),
    );
    expect(button("Avslutt repetisjon")).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
  });
});

describe("ReviewSession: saving and errors", () => {
  it("aria-disabled while a save is in flight; a second click writes nothing more", async () => {
    const pending = deferred<MarkResult>();
    markMock.mockImplementationOnce(() => pending.promise);
    const user = renderSession([card(1), card(2)]);
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den"));
    expect(button("Kunne den").getAttribute("aria-disabled")).toBe("true");
    expect(button("Kunne den ikke").getAttribute("aria-disabled")).toBe("true");
    await user.click(button("Kunne den"));
    await user.click(button("Kunne den ikke"));
    expect(markMock).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve(ok("c1", "knew")));
    expect(heading().textContent).toBe("Kort 2");
  });

  it("a failed save keeps the card, shows the error and Prøv igjen sends the same mark again", async () => {
    markMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_GENERIC });
    const user = renderSession([card(1), card(2)]);
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den ikke"));
    expect(heading().textContent).toBe("Kort 1");
    expect(screen.getByText("Svar 1.")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_GENERIC);
    expect(button("Kunne den ikke").getAttribute("aria-disabled")).toBeNull();
    await user.click(button("Prøv igjen"));
    expect(markMock).toHaveBeenNthCalledWith(2, "c1", "did_not_know");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(heading().textContent).toBe("Kort 2");
  });

  it.each([
    ["network", new TypeError("Failed to fetch")],
    ["unexpected response", new Error("An unexpected response was received from the server.")],
  ])("a rejected Server Action call (%s) is the generic error with Prøv igjen, the card stays", async (_, error) => {
    markMock.mockRejectedValueOnce(error);
    const user = renderSession([card(1), card(2)]);
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den"));
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_GENERIC);
    expect(button("Prøv igjen")).toBeTruthy();
    expect(queryButton("Last siden på nytt")).toBeNull();
    expect(screen.queryByRole("link", { name: "Logg inn på nytt" })).toBeNull();
    expect(heading().textContent).toBe("Kort 1");
  });

  it("the card is gone: Last siden på nytt (a full reload) instead of Prøv igjen, no skip", async () => {
    markMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_CARD_NOT_FOUND });
    const user = renderSession([card(1), card(2)]);
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den ikke"));
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_CARD_NOT_FOUND);
    expect(queryButton("Prøv igjen")).toBeNull();
    expect(heading().textContent).toBe("Kort 1");
    await user.click(button("Last siden på nytt"));
    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(markMock).toHaveBeenCalledTimes(1);
    expect(heading().textContent).toBe("Kort 1");
  });

  it.each([
    [
      "the action found no user",
      () => markMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_SESSION_GONE }),
    ],
    [
      "the proxy refused the call (401)",
      () => markMock.mockRejectedValueOnce(new Error(ACTION_SESSION_EXPIRED)),
    ],
  ])("the session is gone (%s): a login link instead of Prøv igjen, no skip", async (_, fail) => {
    fail();
    const user = renderSession([card(1), card(2)]);
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den"));
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_SESSION_GONE);
    const login = screen.getByRole("link", { name: "Logg inn på nytt" });
    expect(login.getAttribute("href")).toBe("/auth/login");
    expect(queryButton("Prøv igjen")).toBeNull();
    expect(queryButton("Last siden på nytt")).toBeNull();
    expect(heading().textContent).toBe("Kort 1");
  });

  it("Prøv igjen stays mounted (aria-disabled) while retrying; after a repeated failure focus is on it and the alert is new", async () => {
    markMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_GENERIC });
    const retry = deferred<MarkResult>();
    markMock.mockImplementationOnce(() => retry.promise);
    const user = renderSession([card(1), card(2)]);
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den"));
    const firstAlert = screen.getByRole("alert");
    await user.click(button("Prøv igjen"));
    // In flight: the retry button is still there, focused and aria-disabled.
    expect(button("Prøv igjen").getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(button("Prøv igjen"));
    await act(async () => retry.resolve({ ok: false, error: MESSAGE_GENERIC }));
    expect(button("Prøv igjen").getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(button("Prøv igjen"));
    // Remounted, so the same message is announced again.
    expect(screen.getByRole("alert")).not.toBe(firstAlert);
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_GENERIC);
    expect(heading().textContent).toBe("Kort 1");
  });

  it("a repeated failure of another kind moves focus to the new action", async () => {
    markMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_GENERIC });
    markMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_CARD_NOT_FOUND });
    const user = renderSession([card(1), card(2)]);
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den"));
    await user.click(button("Prøv igjen"));
    expect(queryButton("Prøv igjen")).toBeNull();
    expect(document.activeElement).toBe(button("Last siden på nytt"));
  });

  it("a double click on Prøv igjen sends one retry", async () => {
    markMock.mockResolvedValueOnce({ ok: false, error: MESSAGE_GENERIC });
    const retry = deferred<MarkResult>();
    markMock.mockImplementationOnce(() => retry.promise);
    const user = renderSession([card(1), card(2)]);
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den ikke"));
    await user.dblClick(button("Prøv igjen"));
    expect(markMock).toHaveBeenCalledTimes(2);
    await act(async () => retry.resolve(ok("c1", "did_not_know")));
    expect(markMock).toHaveBeenCalledTimes(2);
    expect(heading().textContent).toBe("Kort 2");
  });

  it("a save that hangs fails after SAVE_TIMEOUT_MS with Prøv igjen; the waiting Avslutt is released and then leaves", async () => {
    // fireEvent (synchronous): user-event and Testing Library wait on real
    // timers, which the fake clock would never fire.
    vi.useFakeTimers();
    markMock.mockImplementationOnce(() => new Promise<MarkResult>(() => {}));
    renderSession([card(1), card(2)]);
    fireEvent.click(button("Vis baksiden"));
    fireEvent.click(button("Kunne den"));
    fireEvent.click(button("Avslutt repetisjon"));
    expect(button("Avslutt repetisjon").getAttribute("aria-disabled")).toBe("true");
    await act(async () => vi.advanceTimersByTime(SAVE_TIMEOUT_MS - 1));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(push).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(1));
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_GENERIC);
    expect(button("Prøv igjen")).toBeTruthy();
    expect(heading().textContent).toBe("Kort 1");
    expect(push).not.toHaveBeenCalled();
    expect(button("Avslutt repetisjon").getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(button("Avslutt repetisjon"));
    expect(push).toHaveBeenCalledWith(LIST_HREF);
  });
});

describe("ReviewSession: Avslutt repetisjon", () => {
  it("with no save in flight: back to the flashcard list at once", async () => {
    const user = renderSession([card(1)]);
    await user.click(button("Avslutt repetisjon"));
    expect(push).toHaveBeenCalledWith(LIST_HREF);
  });

  it("waits for an in-flight save before it leaves", async () => {
    const pending = deferred<MarkResult>();
    markMock.mockImplementationOnce(() => pending.promise);
    const user = renderSession([card(1), card(2)]);
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den"));
    await user.click(button("Avslutt repetisjon"));
    expect(push).not.toHaveBeenCalled();
    expect(button("Avslutt repetisjon").getAttribute("aria-disabled")).toBe("true");
    await act(async () => pending.resolve(ok("c1", "knew")));
    expect(push).toHaveBeenCalledWith(LIST_HREF);
  });

  it("two clicks while waiting for a save navigate once", async () => {
    const pending = deferred<MarkResult>();
    markMock.mockImplementationOnce(() => pending.promise);
    const user = renderSession([card(1), card(2)]);
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den"));
    await user.dblClick(button("Avslutt repetisjon"));
    await act(async () => pending.resolve(ok("c1", "knew")));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith(LIST_HREF);
  });

  it("a double click with no save in flight navigates once", async () => {
    const user = renderSession([card(1)]);
    await user.dblClick(button("Avslutt repetisjon"));
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("if the awaited save fails: stays with the error; a new click leaves", async () => {
    const pending = deferred<MarkResult>();
    markMock.mockImplementationOnce(() => pending.promise);
    const user = renderSession([card(1), card(2)]);
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den"));
    await user.click(button("Avslutt repetisjon"));
    await act(async () => pending.resolve({ ok: false, error: MESSAGE_GENERIC }));
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_GENERIC);
    expect(button("Prøv igjen")).toBeTruthy();
    await user.click(button("Avslutt repetisjon"));
    expect(push).toHaveBeenCalledWith(LIST_HREF);
  });
});

describe("ReviewSession: empty Document", () => {
  it("shows the same message as the list, no queue, Avslutt repetisjon", () => {
    renderSession([]);
    expect(screen.getByText(EMPTY_FLASHCARDS)).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
    expect(queryButton("Vis baksiden")).toBeNull();
    expect(screen.queryByText(/kort igjen/)).toBeNull();
    expect(button("Avslutt repetisjon")).toBeTruthy();
  });
});

describe("ReviewSession: source view", () => {
  it("one chip per card (shared by both sides); it opens the page with the card pinned as shown", async () => {
    const user = renderSession([card(1, { sourcePages: [4] }), card(2)]);
    const chips = () => screen.getAllByRole("button", { name: /åpne side/ });
    expect(chips()).toHaveLength(1);
    await user.click(button("Vis baksiden"));
    expect(chips()).toHaveLength(1);
    await user.click(button("s. 4, åpne side 4"));
    const layer = document.querySelector<HTMLElement>("[data-source-view]");
    expect(layer).not.toBeNull();
    expect(within(layer!).getByRole("heading", { name: "Side 4 av 9" })).toBeTruthy();
    // The pinned copy: front and the revealed back, no mark buttons.
    expect(within(layer!).getByText("Spørsmål 1?")).toBeTruthy();
    expect(within(layer!).getByText("Svar 1.")).toBeTruthy();
    expect(within(layer!).queryByRole("button", { name: "Kunne den" })).toBeNull();
    expect(within(layer!).getByRole("heading", { level: 1, name: "Repetisjon" })).toBeTruthy();
    // Esc closes it; focus back on the chip, the session unchanged.
    await user.keyboard("{Escape}");
    expect(document.querySelector("[data-source-view]")).toBeNull();
    expect(document.activeElement).toBe(button("s. 4, åpne side 4"));
    expect(heading().textContent).toBe("Kort 1");
    expect(screen.getByText("Svar 1.")).toBeTruthy();
    expect(button("Kunne den")).toBeTruthy();
  });

  it("while a save is in flight the chip is inert and does not open the source view", async () => {
    const pending = deferred<MarkResult>();
    markMock.mockImplementationOnce(() => pending.promise);
    const user = renderSession([card(1, { sourcePages: [4] }), card(2)]);
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den"));
    const chip = button("s. 4, åpne side 4");
    expect(chip.closest("[data-review-chip]")?.hasAttribute("inert")).toBe(true);
    await user.click(chip);
    expect(document.querySelector("[data-source-view]")).toBeNull();
    await act(async () => pending.resolve(ok("c1", "knew")));
    expect(heading().textContent).toBe("Kort 2");
    const next = button("s. 2, åpne side 2");
    expect(next.closest("[data-review-chip]")?.hasAttribute("inert")).toBe(false);
    await user.click(next);
    expect(document.querySelector("[data-source-view]")).not.toBeNull();
  });
});
