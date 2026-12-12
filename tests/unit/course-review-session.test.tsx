// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CourseReviewContent } from "@/app/courses/[courseId]/repetisjon/review-content";
import { EMPTY_FLASHCARDS } from "@/features/generation/components/flashcard-list";
import { countCourseFlashcardsOrZero, type CourseFlashcardView } from "@/features/generation/queries";
import type { GenerationClient } from "@/features/generation/start";
import type { SourceViewProvider } from "@/features/material";
import type { SourceDocument } from "@/features/material/source-document";
import type { FlashcardView } from "@/features/generation/queries";
import type { MarkResult } from "@/features/review/mark-actions";
import { MESSAGE_CARD_NOT_FOUND } from "@/features/review/messages";
import type { StoredMark } from "@/features/review/queue";
import { ReviewSession, type CourseReviewCard } from "@/features/review/review-session";
import { StartCourseReviewLink } from "@/features/review/start-review-link";

// Story 5.4 in the DOM (spec decisions 9–11, 16, 19, 20; scenario matrix
// rows 3, 5–8, 10, 11, 15). ReviewSession in Course mode: the h1
// "Repetisjon" with the Course name, "Kort N" in the Course's order and
// "X av Y kort igjen" with Y = every card of the Course, the chip naming
// the card's Document, one source view per shown card's Document (rebuilt
// on a Document change, the live region never remounted), a missed card
// coming back across Documents, "Avslutt repetisjon" waiting for an
// in-flight save and going to the Course page. The route's content
// (CourseReviewContent) with loadCourseReview mocked: the wiring and the
// empty state. The Course page's "Start repetisjon": shown only with
// cards, and hidden when the count fails. The Document mode stays as it was
// (its own suite, tests/unit/review-session.test.tsx, runs unchanged).
// markFlashcard, the router, the source view's Server Action, the browser
// client and the lazy PDF component are mocked.

const markMock = vi.hoisted(() => vi.fn<(id: string, mark: string) => Promise<MarkResult>>());
vi.mock("@/features/review/mark-actions", () => ({ markFlashcard: markMock }));
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
const reloadPage = vi.hoisted(() => vi.fn());
vi.mock("@/features/review/reload-page", () => ({ reloadPage }));
const loadCourseReview = vi.hoisted(() => vi.fn());
vi.mock("@/features/review/load-course-review", () => ({ loadCourseReview }));
const supabase = vi.hoisted(() => ({ marker: "user-session client" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => supabase) }));
const signedUrl = vi.hoisted(() =>
  vi.fn<(documentId: string) => Promise<{ ok: true; data: { url: string } }>>(async () => ({
    ok: true,
    data: { url: "https://dev.example/sign/1" },
  })),
);
vi.mock("@/features/documents/source-view-actions", () => ({ createSourceSignedUrl: signedUrl }));
vi.mock("@/features/documents/queries", () => ({ getDocumentPageText: vi.fn(async () => "") }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/features/material/components/source-view-pdf", () => ({
  SourceViewPdf: () => <div data-testid="pdf-page" />,
}));
/** Every render's props, and every mount (by Document id), of the source view. */
const providerProps = vi.hoisted(() => [] as Record<string, unknown>[]);
const providerMounts = vi.hoisted(() => [] as string[]);
vi.mock("@/features/material", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/material")>();
  const Provider = actual.SourceViewProvider;
  function SpiedProvider(props: ComponentProps<typeof SourceViewProvider>) {
    providerProps.push(props);
    const id = props.document.id;
    useEffect(() => {
      providerMounts.push(id);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return <Provider {...props} />;
  }
  return { ...actual, SourceViewProvider: SpiedProvider };
});

const COURSE = { id: "c0c0c0c0-1111-4222-8333-444455556666", name: "IBE160 Databaser" };
const COURSE_HREF = `/courses/${COURSE.id}`;
const DOC_A: SourceDocument = {
  id: "00000000-0000-4000-8000-00000000000a",
  fileName: "nyeste.pdf",
  pageCount: 3,
  detectedLanguage: "nb",
};
const DOC_B: SourceDocument = {
  id: "00000000-0000-4000-8000-00000000000b",
  fileName: "eldre.pdf",
  pageCount: 5,
  detectedLanguage: "nb",
};

const verified = {
  verificationStatus: "verified" as const,
  unverifiedReason: null,
  editedByUser: false,
  jobEnded: true,
};

function card(n: number, document: SourceDocument): CourseReviewCard {
  return {
    ...verified,
    id: `c${n}`,
    front: `Spørsmål ${n}?`,
    back: `Svar ${n}.`,
    sourcePages: [n % 3 === 0 ? 3 : n % 3],
    lang: "nb",
    document,
  };
}

/** The Course in its order: 2 cards of the newest Document, then 2 of the older. */
const FOUR = [card(1, DOC_A), card(2, DOC_A), card(3, DOC_B), card(4, DOC_B)];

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
  vi.restoreAllMocks();
  markMock.mockReset();
  push.mockReset();
  loadCourseReview.mockReset();
  signedUrl.mockClear();
  reloadPage.mockReset();
  providerProps.length = 0;
  providerMounts.length = 0;
});

function renderCourse(cards: CourseReviewCard[], marks: StoredMark[] = []) {
  const user = userEvent.setup();
  render(<ReviewSession course={COURSE} cards={cards} marks={marks} emptyText={EMPTY_FLASHCARDS} />);
  return user;
}

const heading = () => screen.getByRole("heading", { level: 2 });
const button = (name: string) => screen.getByRole("button", { name });
const visible = (text: string) =>
  screen.getAllByText(text).filter((el) => !el.hasAttribute("aria-live"));
const liveRegion = () => document.querySelector<HTMLElement>('[aria-live="polite"]');

async function mark(user: ReturnType<typeof userEvent.setup>, name: "Kunne den" | "Kunne den ikke") {
  await user.click(button("Vis baksiden"));
  await user.click(button(name));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("ReviewSession in Course mode: the frame (decisions 10, 16)", () => {
  it("draws the h1 'Repetisjon' with the Course name under it, one card at a time, front first", async () => {
    const user = renderCourse(FOUR);
    expect(screen.getByRole("heading", { level: 1, name: "Repetisjon" })).toBeTruthy();
    expect(screen.getByText(COURSE.name)).toBeTruthy();
    expect(heading().textContent).toBe("Kort 1");
    expect(document.activeElement).toBe(heading());
    expect(screen.getByText("Spørsmål 1?")).toBeTruthy();
    expect(screen.queryByText("Svar 1.")).toBeNull();
    expect(screen.getAllByText("Verifisert")).toHaveLength(1);
    await user.click(button("Vis baksiden"));
    expect(screen.getByText("Svar 1.")).toBeTruthy();
    expect(screen.getAllByText("Verifisert")).toHaveLength(2);
    expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
  });
});

describe("ReviewSession in Course mode: numbering and progress (decision 9, matrix row 6)", () => {
  it("'Kort N' is the card's place in the Course's order; Y of 'X av Y kort igjen' is every card of the Course", async () => {
    // c3 (the older Document's first card) was missed last: it comes first.
    const user = renderCourse(FOUR, [
      { flashcardId: "c3", mark: "did_not_know", markedAt: "2026-11-29T10:00:00Z" },
    ]);
    expect(heading().textContent).toBe("Kort 3");
    expect(visible("4 av 4 kort igjen")).toHaveLength(1);
    await mark(user, "Kunne den");
    expect(heading().textContent).toBe("Kort 1");
    expect(visible("3 av 4 kort igjen")).toHaveLength(1);
    await mark(user, "Kunne den");
    await mark(user, "Kunne den");
    expect(heading().textContent).toBe("Kort 4");
    expect(visible("1 av 4 kort igjen")).toHaveLength(1);
    await mark(user, "Kunne den");
    expect(screen.getByText("Du har gått gjennom alle kortene denne runden.")).toBeTruthy();
    expect(button("Avslutt repetisjon")).toBeTruthy();
    // The frame stays without a card (no source view needed).
    expect(screen.getByRole("heading", { level: 1, name: "Repetisjon" })).toBeTruthy();
  });

  it("a missed card comes back after at most 5 other cards, also across Documents (matrix row 3)", async () => {
    const cards = [
      card(1, DOC_A),
      card(2, DOC_A),
      card(3, DOC_A),
      card(4, DOC_B),
      card(5, DOC_B),
      card(6, DOC_B),
      card(7, DOC_B),
    ];
    const user = renderCourse(cards);
    await mark(user, "Kunne den ikke");
    expect(markMock).toHaveBeenLastCalledWith("c1", "did_not_know");
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) {
      seen.push(heading().textContent ?? "");
      await mark(user, "Kunne den");
    }
    expect(seen).toEqual(["Kort 2", "Kort 3", "Kort 4", "Kort 5", "Kort 6"]);
    expect(heading().textContent).toBe("Kort 1");
    expect(providerProps.at(-1)?.document).toEqual(DOC_A);
    expect(screen.getByText("Kilde: nyeste.pdf,")).toBeTruthy();
  });
});

describe("ReviewSession in Course mode: the source chip and the source view (decision 11, matrix row 5)", () => {
  it("the chip names the card's Document before the page; the view opens that Document, titled 'Repetisjon'", async () => {
    const user = renderCourse(FOUR);
    expect(screen.getByText("Kilde: nyeste.pdf,")).toBeTruthy();
    expect(providerProps.at(-1)?.document).toEqual(DOC_A);
    expect(providerProps.at(-1)?.title).toBe("Repetisjon");
    await user.click(button("s. 1, åpne side 1"));
    const layer = document.querySelector<HTMLElement>("[data-source-view]")!;
    expect(within(layer).getByRole("heading", { name: "Side 1 av 3" })).toBeTruthy();
    expect(signedUrl).toHaveBeenLastCalledWith(DOC_A.id);
    await user.click(within(layer).getByRole("button", { name: "Lukk" }));

    await mark(user, "Kunne den");
    await mark(user, "Kunne den");
    expect(heading().textContent).toBe("Kort 3");
    expect(screen.getByText("Kilde: eldre.pdf,")).toBeTruthy();
    expect(screen.queryByText("Kilde: nyeste.pdf,")).toBeNull();
    expect(providerProps.at(-1)?.document).toEqual(DOC_B);
    await user.click(button("s. 3, åpne side 3"));
    const second = document.querySelector<HTMLElement>("[data-source-view]")!;
    expect(within(second).getByRole("heading", { name: "Side 3 av 5" })).toBeTruthy();
    expect(signedUrl).toHaveBeenLastCalledWith(DOC_B.id);
  });

  it("the provider is rebuilt on a Document change only; the live region is never remounted", async () => {
    const user = renderCourse(FOUR);
    const region = liveRegion();
    expect(providerMounts).toEqual([DOC_A.id]);
    await mark(user, "Kunne den");
    expect(heading().textContent).toBe("Kort 2");
    expect(providerMounts).toEqual([DOC_A.id]);
    await mark(user, "Kunne den");
    expect(heading().textContent).toBe("Kort 3");
    expect(providerMounts).toEqual([DOC_A.id, DOC_B.id]);
    expect(document.activeElement).toBe(heading());
    expect(liveRegion()).toBe(region);
    await mark(user, "Kunne den");
    await mark(user, "Kunne den");
    expect(liveRegion()).toBe(region);
    expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
  });
});

describe("ReviewSession in Course mode: Avslutt repetisjon (decisions 15, 16, matrix row 7)", () => {
  it("with no save in flight: to the Course page at once", async () => {
    const user = renderCourse(FOUR);
    await user.click(button("Avslutt repetisjon"));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith(COURSE_HREF);
  });

  it("waits for an in-flight save (the mark is saved), then goes to the Course page once", async () => {
    const pending = deferred<MarkResult>();
    markMock.mockImplementationOnce(() => pending.promise);
    const user = renderCourse(FOUR);
    await user.click(button("Vis baksiden"));
    await user.click(button("Kunne den"));
    await user.dblClick(button("Avslutt repetisjon"));
    expect(push).not.toHaveBeenCalled();
    expect(button("Avslutt repetisjon").getAttribute("aria-disabled")).toBe("true");
    await act(async () => pending.resolve(ok("c1", "knew")));
    expect(markMock).toHaveBeenCalledWith("c1", "knew");
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith(COURSE_HREF);
  });
});

// ---- Review pass 1: V1 (live region text), V5 (focus), V6 (card gone). ----

/** Every text the live region holds from now on, in order. */
function recordLiveRegion() {
  const region = liveRegion()!;
  const texts: string[] = [];
  const observer = new MutationObserver(() => texts.push(region.textContent ?? ""));
  observer.observe(region, { childList: true, characterData: true, subtree: true });
  return { region, texts, observer };
}

/** Reveals the back (and waits for its announcement), then records only the mark's. */
async function markRecorded(
  user: ReturnType<typeof userEvent.setup>,
  record: ReturnType<typeof recordLiveRegion>,
  name: "Kunne den" | "Kunne den ikke",
  expected: string,
) {
  await user.click(button("Vis baksiden"));
  await waitFor(() => expect(record.region.textContent).toBe("Baksiden vises."));
  record.texts.length = 0;
  await user.click(button(name));
  await waitFor(() => expect(record.region.textContent).toBe(expected));
  return [...record.texts];
}

describe("ReviewSession in Course mode: the live region and focus across Documents (review V1, V5)", () => {
  it("a Document change is announced exactly once: emptied, then the progress", async () => {
    const user = renderCourse(FOUR);
    const record = recordLiveRegion();
    expect(await markRecorded(user, record, "Kunne den", "3 av 4 kort igjen")).toEqual(["", "3 av 4 kort igjen"]);
    // Kort 2 (nyeste.pdf) → Kort 3 (eldre.pdf): a new provider, the same region.
    expect(await markRecorded(user, record, "Kunne den", "2 av 4 kort igjen")).toEqual(["", "2 av 4 kort igjen"]);
    expect(providerMounts).toEqual([DOC_A.id, DOC_B.id]);
    expect(liveRegion()).toBe(record.region);
    record.observer.disconnect();
  });

  it("back to the first Document after a miss, then the empty queue: the exact texts, focus on the heading, then on the round message", async () => {
    // nyeste.pdf's card, then two of eldre.pdf's.
    const user = renderCourse([card(1, DOC_A), card(2, DOC_B), card(3, DOC_B)]);
    const record = recordLiveRegion();
    expect(await markRecorded(user, record, "Kunne den ikke", "3 av 3 kort igjen")).toEqual([
      "",
      "3 av 3 kort igjen",
    ]);
    expect(heading().textContent).toBe("Kort 2");
    expect(await markRecorded(user, record, "Kunne den", "2 av 3 kort igjen")).toEqual(["", "2 av 3 kort igjen"]);
    // The missed card is back: the first Document again.
    expect(await markRecorded(user, record, "Kunne den", "1 av 3 kort igjen")).toEqual(["", "1 av 3 kort igjen"]);
    expect(heading().textContent).toBe("Kort 1");
    expect(document.activeElement).toBe(heading());
    expect(providerProps.at(-1)?.document).toEqual(DOC_A);
    expect(providerMounts).toEqual([DOC_A.id, DOC_B.id, DOC_A.id]);
    const done = "Du har gått gjennom alle kortene denne runden.";
    expect(await markRecorded(user, record, "Kunne den", done)).toEqual(["", done]);
    const message = screen.getAllByText(done).find((el) => !el.hasAttribute("aria-live"))!;
    expect(document.activeElement).toBe(message);
    expect(liveRegion()).toBe(record.region);
    expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
    record.observer.disconnect();
  });
});

describe("ReviewSession in Course mode: a card gone mid-session (review V6, matrix row 13)", () => {
  it("MESSAGE_CARD_NOT_FOUND keeps the card and its source view, and offers «Last siden på nytt»", async () => {
    markMock.mockImplementationOnce(async () => ({ ok: false, error: MESSAGE_CARD_NOT_FOUND }));
    const user = renderCourse(FOUR);
    await mark(user, "Kunne den");
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_CARD_NOT_FOUND);
    expect(heading().textContent).toBe("Kort 1");
    expect(providerMounts).toEqual([DOC_A.id]);
    expect(providerProps.at(-1)?.document).toEqual(DOC_A);
    await user.click(button("Last siden på nytt"));
    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
  });
});

// ---- The route's content (decisions 1, 20, 21; matrix row 11). ----

const DOCUMENT_ROWS = [DOC_A, DOC_B].map((document) => ({
  id: document.id,
  course_id: COURSE.id,
  file_name: document.fileName,
  page_count: document.pageCount,
  detected_language: document.detectedLanguage,
  status: "ready",
  created_at: "2026-11-20T10:00:00Z",
}));

/** A card without its Document (as the Document review and the loader have it). */
function plainCard(n: number): FlashcardView {
  const { document, ...rest } = card(n, DOC_A);
  void document;
  return rest;
}

function courseCard(n: number, documentId: string): CourseFlashcardView {
  return { ...plainCard(n), documentId };
}

describe("/courses/[courseId]/repetisjon: CourseReviewContent", () => {
  it("calls loadCourseReview with the user session and the route's id; every card gets its own Document", async () => {
    loadCourseReview.mockResolvedValue({
      course: { ...COURSE, created_at: "2026-11-01T10:00:00Z" },
      documents: DOCUMENT_ROWS,
      cards: [courseCard(1, DOC_A.id), courseCard(3, DOC_B.id)],
      marks: [{ flashcardId: "c3", mark: "did_not_know", markedAt: "2026-11-29T10:00:00Z" }],
    });
    render(await CourseReviewContent({ params: Promise.resolve({ courseId: COURSE.id }) }));
    expect(loadCourseReview).toHaveBeenCalledTimes(1);
    expect(loadCourseReview).toHaveBeenCalledWith(supabase, COURSE.id);
    expect(screen.getByRole("heading", { level: 1, name: "Repetisjon" })).toBeTruthy();
    expect(screen.getByText(COURSE.name)).toBeTruthy();
    // The stored miss comes first; "Kort 2" is its place in the Course.
    expect(heading().textContent).toBe("Kort 2");
    expect(visible("2 av 2 kort igjen")).toHaveLength(1);
    expect(screen.getByText("Kilde: eldre.pdf,")).toBeTruthy();
    expect(providerProps.at(-1)?.document).toEqual(DOC_B);
  });

  it("a Course with no cards: 'Ingen flashcards ennå.' and 'Avslutt repetisjon' to the Course page (decision 20)", async () => {
    loadCourseReview.mockResolvedValue({
      course: { ...COURSE, created_at: "2026-11-01T10:00:00Z" },
      documents: DOCUMENT_ROWS,
      cards: [],
      marks: [],
    });
    const user = userEvent.setup();
    render(await CourseReviewContent({ params: Promise.resolve({ courseId: COURSE.id }) }));
    expect(screen.getByText(EMPTY_FLASHCARDS)).toBeTruthy();
    expect(EMPTY_FLASHCARDS).toBe("Ingen flashcards ennå.");
    expect(screen.getByRole("heading", { level: 1, name: "Repetisjon" })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
    expect(providerProps).toEqual([]);
    await user.click(button("Avslutt repetisjon"));
    expect(push).toHaveBeenCalledWith(COURSE_HREF);
  });

  it("a guard that throws (redirect / notFound) is not caught", async () => {
    loadCourseReview.mockRejectedValue(new Error("NOT_FOUND"));
    await expect(CourseReviewContent({ params: Promise.resolve({ courseId: "unknown" }) })).rejects.toThrow(
      "NOT_FOUND",
    );
  });
});

// ---- The Course page's "Start repetisjon" (decisions 3, 4, 19; matrix rows 8, 10). ----

/** A user-session client whose head count on flashcards answers `answer`. */
function countClient(answer: () => Promise<{ count: number | null; error: { code: string } | null }>) {
  const builder = {
    select: () => builder,
    eq: () => builder,
    then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) => answer().then(ok, fail),
  };
  return { from: () => builder } as unknown as GenerationClient;
}

describe("the Course page: Start repetisjon", () => {
  it("is shown when the Course has cards and links to the Course review", async () => {
    const count = await countCourseFlashcardsOrZero(countClient(async () => ({ count: 7, error: null })), COURSE.id);
    render(<StartCourseReviewLink courseId={COURSE.id} cardCount={count} />);
    const link = screen.getByRole("link", { name: "Start repetisjon" });
    expect(link.getAttribute("href")).toBe(`/courses/${COURSE.id}/repetisjon`);
  });

  it("is not shown for a Course without cards", () => {
    const { container } = render(<StartCourseReviewLink courseId={COURSE.id} cardCount={0} />);
    expect(screen.queryByRole("link", { name: "Start repetisjon" })).toBeNull();
    expect(container.innerHTML).toBe("");
  });

  it("is not shown when the count fails (logged; the failed count gives 0)", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const count = await countCourseFlashcardsOrZero(
      countClient(async () => ({ count: null, error: { code: "57014" } })),
      COURSE.id,
    );
    expect(count).toBe(0);
    expect(info).toHaveBeenCalledTimes(1);
    const { container } = render(<StartCourseReviewLink courseId={COURSE.id} cardCount={count} />);
    expect(container.innerHTML).toBe("");
  });
});

describe("the Document mode is unchanged (decision 16, matrix row 15)", () => {
  it("no h1 or frame of its own, no provider of its own, the chip without a Document name, exit to the flashcard list", async () => {
    const DOC_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
    const plain = plainCard(1);
    const user = userEvent.setup();
    render(<ReviewSession documentId={DOC_ID} cards={[plain]} marks={[]} emptyText={EMPTY_FLASHCARDS} />);
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(providerProps).toEqual([]);
    expect(heading().textContent).toBe("Kort 1");
    expect(screen.getByText("Kilde: s. 1")).toBeTruthy();
    expect(screen.queryByText(/nyeste\.pdf/)).toBeNull();
    await user.click(button("Avslutt repetisjon"));
    expect(push).toHaveBeenCalledWith(`/documents/${DOC_ID}/flashcards`);
  });
});
