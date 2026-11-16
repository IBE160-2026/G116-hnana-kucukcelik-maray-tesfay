// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FlashcardList } from "@/features/generation/components/flashcard-list";
import { KeyConceptList } from "@/features/generation/components/key-concept-list";
import { SummaryList } from "@/features/generation/components/summary-list";
import type {
  FlashcardView,
  KeyConceptView,
  SummarySectionView,
} from "@/features/generation/queries";
import { SourceViewProvider } from "@/features/material";
import type { SourceDocument } from "@/features/material/source-document";

// Story 2.6 review patch (V1): the source chips wired into the three
// material lists. The lists are server components in the app, but plain
// React without server-only APIs, so they render here as they are, inside
// the page's SourceViewProvider (as MaterialShell nests them). A list that
// lost its chip, its item or the provider wiring fails here: one button
// "s. N, åpne side N" per page, the click opens "Side N av M" with the
// pinned copy, the key concept's copy is a valid <dl> of its own, and no
// inline "(s. N)" page reference is left on the cards. The Server Action,
// the browser client and the lazy PDF component are mocked.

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

const verified = {
  verificationStatus: "verified" as const,
  unverifiedReason: null,
  editedByUser: false,
  jobEnded: true,
};

beforeEach(() => {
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
});

function renderInView(list: ReactNode) {
  const user = userEvent.setup();
  render(
    <SourceViewProvider document={DOC} title="Materiale">
      <div data-testid="list">{list}</div>
    </SourceViewProvider>,
  );
  return user;
}

const chip = (container: HTMLElement, page: number) =>
  within(container).getByRole("button", { name: `s. ${page}, åpne side ${page}` });

/** The source view's own layer (desktop), where the pinned copy lives. */
function sourceLayer(): HTMLElement {
  const layer = document.querySelector<HTMLElement>("[data-source-view]");
  if (!layer) throw new Error("the source view is not open");
  return layer;
}

/** No inline "(s. N)" / "s. N, M" reference outside the chip buttons. */
function expectNoInlinePageReferences(item: HTMLElement) {
  const copy = item.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("button").forEach((button) => button.remove());
  expect(copy.textContent).not.toMatch(/s\.\s*\d/);
  expect(item.textContent).not.toMatch(/\(s\.\s*\d/);
}

describe("SummaryList with source chips", () => {
  const sections: SummarySectionView[] = [
    {
      index: 0,
      title: "Relasjonsmodellen",
      firstPage: 2,
      lastPage: 2,
      lang: "nb",
      points: [
        { ...verified, id: "p1", text: "Tabeller har rader og kolonner.", sourcePages: [2] },
        { ...verified, id: "p2", text: "Nøkler binder tabeller sammen.", sourcePages: [4, 3] },
      ],
    },
  ];

  it("a chip per page on every point; the click opens the page with the pinned copy", async () => {
    const user = renderInView(<SummaryList sections={sections} />);
    const items = within(screen.getByTestId("list")).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(chip(items[0], 2).textContent).toBe("s. 2");
    expect(within(items[1]).getAllByRole("button", { name: /åpne side/ }).map((b) => b.textContent)).toEqual([
      "s. 3",
      "s. 4",
    ]);
    for (const item of items) expectNoInlinePageReferences(item);

    await user.click(chip(items[1], 3));
    expect(await screen.findByRole("heading", { name: "Side 3 av 9" })).toBeTruthy();
    const layer = sourceLayer();
    expect(within(layer).getByText("Nøkler binder tabeller sammen.")).toBeTruthy();
    expect(within(layer).queryByText("Tabeller har rader og kolonner.")).toBeNull();
    // The pinned copy's own chips switch the page in the same view.
    await user.click(chip(layer, 4));
    expect(screen.getByRole("heading", { name: "Side 4 av 9" })).toBeTruthy();
  });
});

describe("KeyConceptList with source chips", () => {
  const concepts: KeyConceptView[] = [
    { ...verified, id: "k1", term: "Primærnøkkel", definition: "Identifiserer en rad.", sourcePages: [1], lang: "nb" },
    {
      ...verified,
      id: "k2",
      term: "Fremmednøkkel",
      definition: "Peker på en annen tabell.",
      sourcePages: [5],
      lang: "nb",
    },
  ];

  it("a chip on every concept; the pinned copy is a valid <dl> of its own", async () => {
    const user = renderInView(<KeyConceptList concepts={concepts} />);
    const list = screen.getByTestId("list");
    const cards = [...list.querySelectorAll<HTMLElement>("dl > div")];
    expect(cards).toHaveLength(2);
    expect(chip(cards[0], 1)).toBeTruthy();
    expect(chip(cards[1], 5)).toBeTruthy();
    for (const card of cards) expectNoInlinePageReferences(card);

    await user.click(chip(cards[1], 5));
    expect(await screen.findByRole("heading", { name: "Side 5 av 9" })).toBeTruthy();
    const layer = sourceLayer();
    const pinned = layer.querySelectorAll("dl");
    expect(pinned).toHaveLength(1);
    const children = [...pinned[0].children].map((child) => child.tagName);
    expect(children.length).toBeGreaterThan(0);
    expect(children.every((tag) => tag === "DT" || tag === "DD")).toBe(true);
    expect(within(pinned[0]).getByText("Fremmednøkkel").tagName).toBe("DT");
    expect(within(pinned[0]).getByText("Peker på en annen tabell.")).toBeTruthy();
    expect(chip(pinned[0], 5)).toBeTruthy();
    expect(within(layer).queryByText("Primærnøkkel")).toBeNull();
  });
});

describe("FlashcardList with source chips", () => {
  const cards: FlashcardView[] = [
    { ...verified, id: "f1", front: "Hva er SQL?", back: "Et spørrespråk.", sourcePages: [6], lang: "nb" },
    { ...verified, id: "f2", front: "Hva er en join?", back: "Kobler tabeller.", sourcePages: [7, 8], lang: "nb" },
  ];

  it("a chip per page on every card; the click opens the page with the pinned card", async () => {
    const user = renderInView(<FlashcardList cards={cards} />);
    const items = within(screen.getByTestId("list")).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(chip(items[0], 6)).toBeTruthy();
    expect(chip(items[1], 7)).toBeTruthy();
    expect(chip(items[1], 8)).toBeTruthy();
    for (const item of items) expectNoInlinePageReferences(item);

    await user.click(chip(items[1], 8));
    expect(await screen.findByRole("heading", { name: "Side 8 av 9" })).toBeTruthy();
    const layer = sourceLayer();
    expect(within(layer).getByRole("article", { name: "Kort 2" })).toBeTruthy();
    expect(within(layer).getByText("Hva er en join?")).toBeTruthy();
    expect(within(layer).queryByText("Hva er SQL?")).toBeNull();
  });
});
