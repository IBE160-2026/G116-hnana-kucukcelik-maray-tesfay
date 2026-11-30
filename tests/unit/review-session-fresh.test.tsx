// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_FLASHCARDS } from "@/features/generation/components/flashcard-list";
import type { FlashcardView } from "@/features/generation/queries";
import type { SourceDocument } from "@/features/material/source-document";
import type { MarkResult } from "@/features/review/mark-actions";
import { ReviewSession, type CourseReviewCard } from "@/features/review/review-session";

// Story 5.4 prod fix: a finished review shown again after "Avslutt
// repetisjon" → "Start repetisjon" (a push to the same URL) kept its empty
// queue and a dead "Avslutt", because cacheComponents keeps visited routes
// in React <Activity> with their client state. ReviewSession is now keyed
// on the router's bfcacheId (new on push/replace, the same on back/forward)
// and resets its exit guard when hidden. Covered here: (a) "Kunne den
// ikke" keeps the count and the card comes back within 5 other cards, also
// across a Document boundary in Course mode; (b) "Avslutt repetisjon" on
// the done screen leaves, also after the page was hidden and shown again;
// (c) a fresh navigation after a finished round builds a fresh queue, while
// back/forward (same bfcacheId) keeps the state. Both modes.

const markMock = vi.hoisted(() => vi.fn<(id: string, mark: string) => Promise<MarkResult>>());
vi.mock("@/features/review/mark-actions", () => ({ markFlashcard: markMock }));
const router = vi.hoisted(() => ({ push: vi.fn(), bfcacheId: "nav-1" }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/features/review/reload-page", () => ({ reloadPage: vi.fn() }));
vi.mock("@/features/documents/source-view-actions", () => ({
  createSourceSignedUrl: vi.fn(async () => ({ ok: true, data: { url: "https://dev.example/sign/1" } })),
}));
vi.mock("@/features/documents/queries", () => ({ getDocumentPageText: vi.fn(async () => "") }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/features/material/components/source-view-pdf", () => ({
  SourceViewPdf: () => <div data-testid="pdf-page" />,
}));

const COURSE = { id: "c0c0c0c0-1111-4222-8333-444455556666", name: "hhh" };
const COURSE_HREF = `/courses/${COURSE.id}`;
const DOC_ID = "00000000-0000-4000-8000-0000000000d0";
const LIST_HREF = `/documents/${DOC_ID}/flashcards`;
const DOC_B: SourceDocument = { id: "00000000-0000-4000-8000-00000000000b", fileName: "b.pdf", pageCount: 9, detectedLanguage: "nb" };
const DOC_A: SourceDocument = { id: "00000000-0000-4000-8000-00000000000a", fileName: "a.pdf", pageCount: 9, detectedLanguage: "nb" };
const verified = { verificationStatus: "verified" as const, unverifiedReason: null, editedByUser: false, jobEnded: true };
const flashcard = (id: string): FlashcardView => ({ ...verified, id, front: `Forside ${id}`, back: `Bakside ${id}`, sourcePages: [1], lang: "nb" });
const courseCard = (id: string, document: SourceDocument): CourseReviewCard => ({ ...flashcard(id), document });

// The Course "hhh" in its order: 6 cards of b.pdf (newest), then 5 of a.pdf.
const ELEVEN = [
  ...["b1", "b2", "b3", "b4", "b5", "b6"].map((id) => courseCard(id, DOC_B)),
  ...["a1", "a2", "a3", "a4", "a5"].map((id) => courseCard(id, DOC_A)),
];
const DOC_CARDS = ["d1", "d2", "d3"].map(flashcard);

beforeEach(() => {
  markMock.mockImplementation(async (id, mark) => ({ ok: true, data: { flashcardId: id, mark: mark as "knew" | "did_not_know" } }));
  router.bfcacheId = "nav-1";
  window.matchMedia = ((query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  markMock.mockReset();
  router.push.mockReset();
});

const front = () => screen.getByText(/^Forside /).textContent?.replace("Forside ", "");
const progress = () => screen.getAllByText(/^\d+ av \d+ kort igjen$/).find((el) => !el.hasAttribute("aria-live"))?.textContent;
const done = () => screen.queryAllByText("Du har gått gjennom alle kortene denne runden.").some((el) => !el.hasAttribute("aria-live"));
async function mark(user: ReturnType<typeof userEvent.setup>, name: "Kunne den" | "Kunne den ikke") {
  await user.click(screen.getByRole("button", { name: "Vis baksiden" }));
  await user.click(screen.getByRole("button", { name }));
}
async function finish(user: ReturnType<typeof userEvent.setup>) {
  for (let i = 0; i < 40 && !done(); i++) await mark(user, "Kunne den");
  expect(done()).toBe(true);
}

const courseSession = () => <ReviewSession course={COURSE} cards={ELEVEN} marks={[]} emptyText={EMPTY_FLASHCARDS} />;
const documentSession = () => <ReviewSession documentId={DOC_ID} cards={DOC_CARDS} marks={[]} emptyText={EMPTY_FLASHCARDS} />;
/** The page as Next.js shows it: inside an Activity that is hidden on navigation away. */
const page = (mode: "visible" | "hidden", session: ReactNode) => <Activity mode={mode}>{session}</Activity>;

describe("(a) «Kunne den ikke» keeps the count and the card comes back within 5 other cards, also across a Document boundary (FR21)", () => {
  it("Course mode: misses on the last card of b.pdf and the first of a.pdf", async () => {
    const user = userEvent.setup();
    render(courseSession());
    for (let i = 0; i < 5; i++) await mark(user, "Kunne den");
    expect([front(), progress()]).toEqual(["b6", "6 av 11 kort igjen"]);
    await mark(user, "Kunne den ikke");
    // The count does not go down; the next card is from the other Document.
    expect([front(), progress()]).toEqual(["a1", "6 av 11 kort igjen"]);
    await mark(user, "Kunne den ikke");
    expect([front(), progress()]).toEqual(["a2", "6 av 11 kort igjen"]);
    const seen: string[] = [];
    while (!done()) {
      seen.push(front()!);
      await mark(user, "Kunne den");
    }
    // b6 comes back after exactly 5 other cards (a1, a2, a3, a4, a5), a1 after 5 (a2–a5, b6).
    expect(seen).toEqual(["a2", "a3", "a4", "a5", "b6", "a1"]);
    expect(markMock).toHaveBeenCalledWith("b6", "did_not_know");
    expect(markMock).toHaveBeenCalledWith("a1", "did_not_know");
  });

  it("Document mode (the 3.1 reference): the count does not go down on a miss", async () => {
    const user = userEvent.setup();
    render(documentSession());
    await mark(user, "Kunne den ikke");
    expect([front(), progress()]).toEqual(["d2", "3 av 3 kort igjen"]);
  });
});

describe("(b) «Avslutt repetisjon» on the done screen leaves", () => {
  it.each([
    ["Course mode", courseSession, COURSE_HREF],
    ["Document mode", documentSession, LIST_HREF],
  ] as const)("%s: leaves on the first round, and again after the page was hidden and shown (back/forward)", async (_mode, session, href) => {
    const user = userEvent.setup();
    const { rerender } = render(page("visible", session()));
    await finish(user);
    await user.click(screen.getByRole("button", { name: "Avslutt repetisjon" }));
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenLastCalledWith(href);
    // Next.js hides the route (Activity) on navigation away; back/forward shows it
    // again with the same bfcacheId, so the finished state is kept …
    rerender(page("hidden", session()));
    rerender(page("visible", session()));
    expect(done()).toBe(true);
    // … and "Avslutt repetisjon" still works (before the fix the exit guard stayed set).
    await user.click(screen.getByRole("button", { name: "Avslutt repetisjon" }));
    expect(router.push).toHaveBeenCalledTimes(2);
    expect(router.push).toHaveBeenLastCalledWith(href);
  });
});

describe("(c) a fresh navigation after a finished round builds a fresh queue", () => {
  it.each([
    ["Course mode", courseSession, "b1", "11 av 11 kort igjen", COURSE_HREF],
    ["Document mode", documentSession, "d1", "3 av 3 kort igjen", LIST_HREF],
  ] as const)("%s: «Start repetisjon» (push, new bfcacheId) starts over; the exit works", async (_mode, session, first, total, href) => {
    const user = userEvent.setup();
    const { rerender } = render(page("visible", session()));
    await finish(user);
    await user.click(screen.getByRole("button", { name: "Avslutt repetisjon" }));
    rerender(page("hidden", session()));
    // A push to the same URL: Next.js shows the preserved route with a new bfcacheId.
    router.bfcacheId = "nav-2";
    await act(async () => rerender(page("visible", session())));
    expect(done()).toBe(false);
    expect([front(), progress()]).toEqual([first, total]);
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2 }));
    await finish(user);
    await user.click(screen.getByRole("button", { name: "Avslutt repetisjon" }));
    expect(router.push).toHaveBeenLastCalledWith(href);
  });

  it("a re-render with the same bfcacheId (router.refresh, back/forward) keeps the session", async () => {
    const user = userEvent.setup();
    const { rerender } = render(page("visible", courseSession()));
    await mark(user, "Kunne den");
    await mark(user, "Kunne den ikke");
    expect([front(), progress()]).toEqual(["b3", "10 av 11 kort igjen"]);
    rerender(page("visible", courseSession()));
    expect([front(), progress()]).toEqual(["b3", "10 av 11 kort igjen"]);
  });
});
