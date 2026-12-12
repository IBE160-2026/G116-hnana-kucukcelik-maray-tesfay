// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDocumentPageText } from "@/features/documents/queries";
import {
  EDITED_BEFORE_CHECK,
  ItemSourceChip,
  SourceChip,
  SourceViewProvider,
  UNVERIFIED_CARD_BORDER,
} from "@/features/material";
import type { WeakPointDetail, WeakPointDetailResult } from "@/features/weak-points/detail-action";
import { CoursePageFrame, HideWhileSourceView } from "@/features/weak-points/components/course-page-frame";
import { DOUBLE_CLICK_GUARD_MS } from "@/features/weak-points/components/weak-point-detail-sheet";
import { WeakPointsList } from "@/features/weak-points/components/weak-points-list";
import type { WeakPointView, WeakPointsData } from "@/features/weak-points/queries";

// Story 3.4: the Weak Point list on the Course page and its panel, in jsdom.
// Covered: the empty state (I/O 1; since Story 5.2 decision 13 the text once,
// next to the aria-disabled "Øv på svake punkter"); the heading "1 svakt punkt" / "N
// svake punkter", one group per Document in the given order with the file
// name, the verification badge and the unverified reason, the source chip
// with the Document name (I/O 2, 3, 20); the panel for both types (I/O 4,
// 5: never the model answer); the panel's errors (role="alert", "Lukk", the
// login link for a gone session); the symmetric interplay with the source
// view (I/O 6, 7): never both open. The Server Actions, the browser client
// and the lazy PDF component are mocked.

const detailMock = vi.hoisted(() => vi.fn<(id: string) => Promise<WeakPointDetailResult>>());
vi.mock("@/features/weak-points/detail-action", () => ({ getWeakPointDetail: detailMock }));
// Story 5.2: "Øv på svake punkter" in the list calls this Server Action.
const startWeakPointsMock = vi.hoisted(() => vi.fn());
vi.mock("@/features/quiz/start-weak-points-quiz-action", () => ({ startWeakPointsQuiz: startWeakPointsMock }));
// Its button refreshes the page after AS201 (review E3), so it needs a router.
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/features/documents/source-view-actions", () => ({
  createSourceSignedUrl: vi.fn(async () => ({ ok: true, data: { url: "https://dev.example/sign/1" } })),
}));
vi.mock("@/features/documents/queries", () => ({ getDocumentPageText: vi.fn(async () => "") }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/features/material/components/source-view-pdf", () => ({
  SourceViewPdf: () => <div data-testid="pdf-page" />,
}));

const DOC_A = "00000000-0000-4000-8000-00000000000a";
const COURSE = "00000000-0000-4000-8000-0000000000c0";
const DOC_B = "00000000-0000-4000-8000-00000000000b";

function point(id: string, question: string, extra: Partial<WeakPointView> = {}): WeakPointView {
  return {
    questionId: id,
    question,
    sourcePages: [1],
    answeredAt: "2026-11-23T10:00:00+00:00",
    verdict: "incorrect",
    lang: "nb",
    verificationStatus: "verified",
    unverifiedReason: null,
    editedByUser: false,
    jobEnded: true,
    ...extra,
  };
}

const ONE: WeakPointsData = {
  total: 1,
  groups: [{ documentId: DOC_A, fileName: "e2e-databaser.pdf", points: [point("q1", "Hva identifiserer en primaernokkel?")] }],
};

const TWO_GROUPS: WeakPointsData = {
  total: 3,
  groups: [
    {
      documentId: DOC_A,
      fileName: "algebra.pdf",
      points: [
        point("q1", "Første spørsmål?", { sourcePages: [2, 1] }),
        point("q2", "Andre spørsmål?", {
          verificationStatus: "unverified",
          unverifiedReason: "Ikke støttet av teksten på side 3.",
        }),
      ],
    },
    { documentId: DOC_B, fileName: "Økonomi.pdf", points: [point("q3", "Kortsvar?", { sourcePages: [3] })] },
  ],
};

const MC_DETAIL: WeakPointDetailResult = {
  ok: true,
  data: {
    type: "multiple_choice",
    question: "Hva identifiserer en primaernokkel?",
    options: ["Hver rad i en tabell entydig", "En rad i en annen tabell", "Rekkefolgen paa radene", "Antall kolonner"],
    correctOption: 0,
    explanation: "En primaernokkel identifiserer hver rad.",
    chosenOption: 1,
    verdict: "incorrect",
    answeredAt: "2026-11-23T10:00:00+00:00",
  },
};

const SA_DETAIL: WeakPointDetailResult = {
  ok: true,
  data: {
    type: "short_answer",
    question: "Kortsvar?",
    answerText: "Mitt eget svar.",
    feedback: "Du mangler at den aldri kan være tom.",
    verdict: "partly_correct",
    answeredAt: "2026-11-23T10:00:00+00:00",
  },
};

let desktop = true;

beforeEach(() => {
  desktop = true;
  window.matchMedia = ((query: string) => ({
    matches: desktop,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  detailMock.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const sourceLayer = () => document.querySelector<HTMLElement>("[data-source-view]");
const chipButton = (container: HTMLElement, page: number) =>
  within(container).getByRole("button", { name: `s. ${page}, åpne side ${page}` });
const normalised = (element: Element) => element.textContent?.replace(/\s+/g, " ").trim();

function renderList(data: WeakPointsData) {
  const user = userEvent.setup();
  render(<WeakPointsList courseId={COURSE} data={data} pageCounts={{ [DOC_A]: 3, [DOC_B]: 5 }} />);
  return user;
}

describe("WeakPointsList: heading, empty state, groups", () => {
  // Story 5.2 decision 13 (supersedes Story 3.4 I/O 1 "only the text"): the
  // aria-disabled "Øv på svake punkter" described by the text, shown once.
  it("0 Weak Points: the empty-state text once, next to the aria-disabled 'Øv på svake punkter'; no heading and no groups (I/O 1, Story 5.2 decision 13)", () => {
    const { container } = render(<WeakPointsList courseId={COURSE} data={{ total: 0, groups: [] }} />);
    expect(container.textContent).toBe("Øv på svake punkterIngen svake punkter akkurat nå. Bra jobba!");
    expect(container.textContent?.split("Ingen svake punkter akkurat nå. Bra jobba!")).toHaveLength(2);
    const button = screen.getByRole("button", { name: "Øv på svake punkter" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      "Ingen svake punkter akkurat nå. Bra jobba!",
    );
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(container.querySelector("[data-weak-points]")).toBeNull();
  });

  it("1 Weak Point: '1 svakt punkt', its group and its chip with the Document name (I/O 2, 20)", () => {
    renderList(ONE);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("1 svakt punkt");
    expect(screen.getByRole("heading", { level: 3 }).textContent).toBe("e2e-databaser.pdf");
    const item = screen.getByRole("listitem");
    expect(within(item).getByText("Hva identifiserer en primaernokkel?")).toBeTruthy();
    expect(within(item).getByText("Verifisert")).toBeTruthy();
    expect(within(item).getByText("Kilde: e2e-databaser.pdf,")).toBeTruthy();
    expect(chipButton(item, 1).textContent).toBe("s. 1");
    expect(within(item).getByRole("button", { name: "Vis spørsmålet" })).toBeTruthy();
  });

  it("N Weak Points in two Documents: 'N svake punkter', groups in the given order, badge and reason (I/O 2, 3)", () => {
    renderList(TWO_GROUPS);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("3 svake punkter");
    expect(screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
      "algebra.pdf",
      "Økonomi.pdf",
    ]);
    const items = screen.getAllByRole("listitem");
    expect(items.map((item) => item.getAttribute("data-question-id"))).toEqual(["q1", "q2", "q3"]);
    expect(within(items[0]).getAllByRole("button", { name: /åpne side/ }).map((b) => b.textContent)).toEqual([
      "s. 1",
      "s. 2",
    ]);
    expect(within(items[1]).getByText("Ikke verifisert")).toBeTruthy();
    expect(within(items[1]).getByText("Ikke støttet av teksten på side 3.")).toBeTruthy();
    expect(within(items[0]).queryByText(/Ikke støttet/)).toBeNull();
    expect(within(items[2]).getByText("Kilde: Økonomi.pdf,")).toBeTruthy();
  });
});

describe("the panel (I/O 4, 5)", () => {
  it("multiple choice: the options with the correct one and the student's choice marked, the explanation, the verdict", async () => {
    detailMock.mockResolvedValue(MC_DETAIL);
    const user = renderList(ONE);
    await user.click(screen.getByRole("button", { name: "Vis spørsmålet" }));
    const dialog = await screen.findByRole("dialog", { name: "Svakt punkt" });
    await within(dialog).findByText("En primaernokkel identifiserer hver rad.");
    expect(detailMock).toHaveBeenCalledWith("q1");
    const options = within(dialog).getAllByRole("listitem");
    expect(options.map(normalised)).toEqual([
      "Hver rad i en tabell entydig✓ Riktig svar",
      "En rad i en annen tabellDitt svar",
      "Rekkefolgen paa radene",
      "Antall kolonner",
    ]);
    expect(within(dialog).getByText("Feil")).toBeTruthy();
    expect(within(dialog).getByText("Kilde: e2e-databaser.pdf,")).toBeTruthy();
    // Read-only: no answer controls.
    expect(within(dialog).queryByRole("radio")).toBeNull();
    expect(within(dialog).queryByRole("textbox")).toBeNull();
  });

  it("short answer: the student's answer, the feedback and the verdict, never a model answer", async () => {
    detailMock.mockResolvedValue(SA_DETAIL);
    const user = renderList(TWO_GROUPS);
    await user.click(within(screen.getAllByRole("listitem")[2]).getByRole("button", { name: "Vis spørsmålet" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Mitt eget svar.");
    expect(within(dialog).getByText("Du mangler at den aldri kan være tom.")).toBeTruthy();
    expect(within(dialog).getByText("Delvis riktig")).toBeTruthy();
    expect(within(dialog).getByText("Svaret ditt")).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/Modellsvar|model/i);
    expect(within(dialog).queryByRole("textbox")).toBeNull();
  });

  it("P0002: the message as an alert and 'Lukk', which closes the panel", async () => {
    detailMock.mockResolvedValue({ ok: false, error: "Fant ikke spørsmålet." });
    const user = renderList(ONE);
    const open = screen.getByRole("button", { name: "Vis spørsmålet" });
    await user.click(open);
    const dialog = await screen.findByRole("dialog");
    expect((await within(dialog).findByRole("alert")).textContent).toBe("Fant ikke spørsmålet.");
    expect(within(dialog).queryByRole("link")).toBeNull();
    const closeButtons = within(dialog).getAllByRole("button", { name: "Lukk" });
    await user.click(closeButtons[closeButtons.length - 1]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(open);
  });

  it("a gone session (28000 or a refused action call) offers 'Logg inn på nytt'", async () => {
    detailMock.mockRejectedValue(new Error("session_expired"));
    const user = renderList(ONE);
    await user.click(screen.getByRole("button", { name: "Vis spørsmålet" }));
    const dialog = await screen.findByRole("dialog");
    expect((await within(dialog).findByRole("alert")).textContent).toBe("Du er ikke lenger logget inn.");
    expect(within(dialog).getByRole("link", { name: "Logg inn på nytt" }).getAttribute("href")).toBe("/auth/login");
  });
});

describe("the panel and the source view are never open together (Decision 14)", () => {
  it("I/O 6: a chip in the panel closes the panel, then opens the page of the right Document", async () => {
    detailMock.mockResolvedValue(MC_DETAIL);
    const user = renderList(TWO_GROUPS);
    await user.click(within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: "Vis spørsmålet" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("En primaernokkel identifiserer hver rad.");
    expect(sourceLayer()).toBeNull();
    await user.click(chipButton(dialog, 2));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const layer = sourceLayer();
    expect(layer).not.toBeNull();
    expect(within(layer!).getByRole("heading", { name: "Side 2 av 3" })).toBeTruthy();
    // The group of algebra.pdf is the one that opened (its list is hidden), not Økonomi.pdf.
    const groups = document.querySelectorAll("[data-document-id]");
    expect(groups[0].contains(layer)).toBe(true);
    expect(groups[1].contains(layer)).toBe(false);
  });

  it("I/O 7: 'Vis spørsmålet' on the copy next to the open page closes the view, then opens the panel", async () => {
    detailMock.mockResolvedValue(MC_DETAIL);
    const user = renderList(ONE);
    await user.click(chipButton(screen.getByRole("listitem"), 1));
    const layer = sourceLayer();
    expect(layer).not.toBeNull();
    expect(within(layer!).getByRole("heading", { name: "Side 1 av 3" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(within(layer!).getByRole("button", { name: "Vis spørsmålet" }));
    await waitFor(() => expect(sourceLayer()).toBeNull());
    expect(await screen.findByRole("dialog", { name: "Svakt punkt" })).toBeTruthy();
    expect(detailMock).toHaveBeenCalledWith("q1");
  });

  it("I/O 7 across groups: opening a Weak Point of another Document closes the open view", async () => {
    detailMock.mockResolvedValue(SA_DETAIL);
    const user = renderList(TWO_GROUPS);
    await user.click(chipButton(screen.getAllByRole("listitem")[0], 1));
    expect(sourceLayer()).not.toBeNull();
    // Review patch B3: the other group is hidden while the first group's view
    // is open; its button is clicked directly, as any other path would.
    const other = document.querySelectorAll("[data-document-id]")[1] as HTMLElement;
    expect(other.hidden).toBe(true);
    const button = other.querySelector<HTMLButtonElement>("li > button")!;
    expect(button.textContent).toBe("Vis spørsmålet");
    await act(async () => button.click());
    await waitFor(() => expect(sourceLayer()).toBeNull());
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(detailMock).toHaveBeenCalledWith("q3");
  });

  it("mobile: the chip in the panel closes the panel and opens the source Sheet", async () => {
    desktop = false;
    detailMock.mockResolvedValue(MC_DETAIL);
    const user = renderList(ONE);
    await user.click(screen.getByRole("button", { name: "Vis spørsmålet" }));
    const dialog = await screen.findByRole("dialog", { name: "Svakt punkt" });
    await within(dialog).findByText("En primaernokkel identifiserer hver rad.");
    await user.click(chipButton(dialog, 1));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Svakt punkt" })).toBeNull());
    expect(await screen.findByRole("dialog", { name: "Side 1 av 3" })).toBeTruthy();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });
});

describe("the source chip's documentName (Decision 5, I/O 20)", () => {
  it("SourceChip: 'Kilde: <name>,' before the pages; without it unchanged 'Kilde:'", () => {
    const { container, rerender } = render(<SourceChip sourcePages={[12]} onOpen={() => {}} />);
    expect(container.querySelector("span")?.textContent).toBe("Kilde:");
    expect(normalised(container.firstElementChild!)).toBe("Kilde:s. 12");
    rerender(<SourceChip sourcePages={[12]} documentName="Uke 5 – Datamodellering" onOpen={() => {}} />);
    expect(container.querySelector("span")?.textContent).toBe("Kilde: Uke 5 – Datamodellering,");
    expect(screen.getByRole("button", { name: "s. 12, åpne side 12" }).textContent).toBe("s. 12");
  });

  it("ItemSourceChip outside a provider: plain text with and without the name", () => {
    const { container, rerender } = render(<ItemSourceChip sourcePages={[2, 1]} />);
    expect(container.textContent).toBe("Kilde: s. 1, 2");
    rerender(<ItemSourceChip sourcePages={[2, 1]} documentName="uke5.pdf" />);
    expect(container.textContent).toBe("Kilde: uke5.pdf, s. 1, 2");
  });

  it("ItemSourceChip inside a provider passes the name on to SourceChip", () => {
    render(
      <SourceViewProvider document={{ id: DOC_A, fileName: "uke5.pdf", pageCount: 3, detectedLanguage: "nb" }}>
        <ItemSourceChip sourcePages={[1]} documentName="uke5.pdf" />
      </SourceViewProvider>,
    );
    expect(screen.getByText("Kilde: uke5.pdf,")).toBeTruthy();
    expect(screen.getByRole("button", { name: "s. 1, åpne side 1" })).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Review patch (2026-11-24): B2, B3, B4, B5, E5, V4, V7, V8, V11.

const listItems = () => screen.getAllByRole("listitem");
const groupSections = () => [...document.querySelectorAll<HTMLElement>("[data-document-id]")];
const sourceLayers = () => document.querySelectorAll("[data-source-view]");
const mcData = (MC_DETAIL as { ok: true; data: Extract<WeakPointDetail, { type: "multiple_choice" }> }).data;

async function openPanelFor(user: ReturnType<typeof userEvent.setup>, item: HTMLElement, waitText: string) {
  await user.click(within(item).getByRole("button", { name: "Vis spørsmålet" }));
  const dialog = await screen.findByRole("dialog", { name: "Svakt punkt" });
  await within(dialog).findByText(waitText);
  return dialog;
}

/** A chip button of a (possibly hidden) group, clicked directly, as any other way in would. */
const hiddenChip = (section: HTMLElement, page: number) =>
  section.querySelector<HTMLButtonElement>(`button[aria-label="s. ${page}, åpne side ${page}"]`)!;

describe("B2: only one source view at a time", () => {
  it("desktop: opening another group's view closes the open one first; focus goes to the new page heading; one Esc closes it", async () => {
    const user = renderList(TWO_GROUPS);
    await user.click(chipButton(listItems()[0], 1));
    expect(sourceLayers()).toHaveLength(1);
    expect(groupSections()[0].contains(sourceLayer())).toBe(true);
    await act(async () => hiddenChip(groupSections()[1], 3).click());
    await waitFor(() => expect(groupSections()[1].contains(sourceLayer())).toBe(true));
    expect(sourceLayers()).toHaveLength(1);
    const heading = within(sourceLayer() as HTMLElement).getByRole("heading", { name: "Side 3 av 5" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(sourceLayers()).toHaveLength(0));
    expect(groupSections().every((section) => !section.hidden)).toBe(true);
  });

  it("mobile: a second group's Sheet replaces the first; only one is ever open", async () => {
    desktop = false;
    const user = renderList(TWO_GROUPS);
    await user.click(chipButton(listItems()[0], 1));
    expect(await screen.findByRole("dialog", { name: "Side 1 av 3" })).toBeTruthy();
    await act(async () => hiddenChip(groupSections()[1], 3).click());
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Side 1 av 3" })).toBeNull());
    expect(await screen.findByRole("dialog", { name: "Side 3 av 5" })).toBeTruthy();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("the panel's chip opens its group's view with no other view open", async () => {
    detailMock.mockResolvedValue(SA_DETAIL);
    const user = renderList(TWO_GROUPS);
    await user.click(chipButton(listItems()[0], 1));
    const button = groupSections()[1].querySelector<HTMLButtonElement>("li > button")!;
    await act(async () => button.click());
    const dialog = await screen.findByRole("dialog", { name: "Svakt punkt" });
    await within(dialog).findByText("Mitt eget svar.");
    expect(sourceLayers()).toHaveLength(0);
    await user.click(chipButton(dialog, 3));
    await waitFor(() => expect(groupSections()[1].contains(sourceLayer())).toBe(true));
    expect(sourceLayers()).toHaveLength(1);
  });
});

describe("B3: an open desktop view hides the rest of the Course page", () => {
  function renderPage(data: WeakPointsData = TWO_GROUPS) {
    const user = userEvent.setup();
    render(
      <CoursePageFrame>
        <HideWhileSourceView>
          <a href="#tilbake">Tilbake til kursene</a>
        </HideWhileSourceView>
        <HideWhileSourceView>
          <h1>IBE160</h1>
          <a href="#last-opp">Last opp</a>
        </HideWhileSourceView>
        <WeakPointsList
          courseId={COURSE}
          data={data}
          pageCounts={{ [DOC_A]: 3, [DOC_B]: 5 }}
          detectedLanguages={{ [DOC_A]: "nb", [DOC_B]: "en" }}
          title="IBE160"
        />
        <HideWhileSourceView>
          <ul aria-label="Dokumenter">
            <li>algebra.pdf</li>
          </ul>
        </HideWhileSourceView>
      </CoursePageFrame>,
    );
    return user;
  }

  const frame = () => document.body.querySelector<HTMLElement>("section")!;
  const isHidden = (element: Element) => element.closest("[hidden]") !== null;

  it("desktop: h1, 'Last opp', the back link, the heading, the other group and the Document list are hidden; the view gets the full width; all return on close with focus on the chip", async () => {
    const user = renderPage();
    const pageHeading = screen.getByRole("heading", { level: 1, name: "IBE160" });
    const upload = screen.getByRole("link", { name: "Last opp" });
    const back = screen.getByRole("link", { name: "Tilbake til kursene" });
    const listHeading = screen.getByRole("heading", { level: 2, name: "3 svake punkter" });
    const documents = screen.getByRole("list", { name: "Dokumenter" });
    // Story 5.2 review V6: the button next to the heading is hidden with it.
    const practice = screen.getByRole("button", { name: "Øv på svake punkter" });
    expect(frame().className).toContain("max-w-5xl");
    const chip = chipButton(screen.getAllByRole("listitem")[0], 2);
    await user.click(chip);
    expect(sourceLayer()).not.toBeNull();
    for (const element of [pageHeading, upload, back, listHeading, practice, documents, groupSections()[1]]) {
      expect(isHidden(element)).toBe(true);
    }
    // Only the open group (whose own list the provider hides) and its split view remain.
    expect(isHidden(groupSections()[0])).toBe(false);
    expect(isHidden(sourceLayer()!)).toBe(false);
    expect(frame().className).not.toContain("max-w-5xl");
    expect(frame().hasAttribute("data-source-view-open")).toBe(true);
    // The page's title is repeated as a hidden h1 and names the pinned copy (B5).
    const region = screen.getByRole("region", { name: "IBE160" });
    expect(within(region).getByText("Første spørsmål?")).toBeTruthy();
    await user.click(within(sourceLayer()!).getByRole("button", { name: "Lukk" }));
    await waitFor(() => expect(sourceLayer()).toBeNull());
    for (const element of [pageHeading, upload, back, listHeading, practice, documents, ...groupSections()]) {
      expect(isHidden(element)).toBe(false);
    }
    expect(frame().className).toContain("max-w-5xl");
    expect(frame().hasAttribute("data-source-view-open")).toBe(false);
    expect(document.activeElement).toBe(chip);
  });

  it("mobile: the Sheet opens over the page and nothing is hidden", async () => {
    desktop = false;
    const user = renderPage();
    await user.click(chipButton(screen.getAllByRole("listitem")[0], 1));
    expect(await screen.findByRole("dialog", { name: "Side 1 av 3" })).toBeTruthy();
    expect(document.querySelector("[data-source-view-open]")).toBeNull();
    expect(isHidden(document.querySelector("h1")!)).toBe(false);
    expect(groupSections().some((section) => section.hidden)).toBe(false);
  });
});

const EN_POINT = point("q-en", "What identifies a primary key?", { lang: "en", sourcePages: [1] });
const EN_DATA: WeakPointsData = { total: 1, groups: [{ documentId: DOC_A, fileName: "keys.pdf", points: [EN_POINT] }] };

describe("B4/V9: lang on the panel's text and the source text", () => {
  function renderEnglish() {
    const user = userEvent.setup();
    render(<WeakPointsList courseId={COURSE} data={EN_DATA} pageCounts={{ [DOC_A]: 3 }} detectedLanguages={{ [DOC_A]: "en" }} />);
    return user;
  }

  it("multiple choice: question, options and explanation carry lang=en; the UI text stays nb", async () => {
    detailMock.mockResolvedValue({
      ok: true,
      data: {
        ...mcData,
        question: "What identifies a primary key?",
        options: ["Each row", "A column", "The order", "Nothing"],
        explanation: "A primary key identifies each row.",
      },
    });
    const user = renderEnglish();
    const dialog = await openPanelFor(user, screen.getByRole("listitem"), "A primary key identifies each row.");
    expect(within(dialog).getByText("What identifies a primary key?").getAttribute("lang")).toBe("en");
    for (const option of ["Each row", "A column", "The order", "Nothing"]) {
      expect(within(dialog).getByText(option).getAttribute("lang")).toBe("en");
    }
    expect(within(dialog).getByText("A primary key identifies each row.").getAttribute("lang")).toBe("en");
    expect(within(dialog).getByText("✓ Riktig svar").closest("[lang]")?.getAttribute("lang")).toBe("nb");
  });

  it("short answer: the student's answer and the feedback carry lang=en (not an inherited nb)", async () => {
    detailMock.mockResolvedValue({
      ok: true,
      data: {
        type: "short_answer",
        question: "What identifies a primary key?",
        answerText: "It is unique.",
        feedback: "Also never empty.",
        verdict: "partly_correct",
        answeredAt: "2026-11-23T10:00:00+00:00",
      },
    });
    const user = renderEnglish();
    const dialog = await openPanelFor(user, screen.getByRole("listitem"), "It is unique.");
    expect(within(dialog).getByText("What identifies a primary key?").getAttribute("lang")).toBe("en");
    expect(within(dialog).getByText("It is unique.").getAttribute("lang")).toBe("en");
    expect(within(dialog).getByText("Also never empty.").getAttribute("lang")).toBe("en");
    expect(within(dialog).getByText("Svaret ditt").getAttribute("lang")).toBe("nb");
  });

  it("the source view's page region and its text carry the Document's detected language", async () => {
    vi.mocked(getDocumentPageText).mockResolvedValue("A primary key identifies each row.");
    try {
      const user = renderEnglish();
      await user.click(chipButton(screen.getByRole("listitem"), 1));
      const layer = sourceLayer()!;
      const pdfRegion = within(layer).getByRole("region", { name: "Side 1 av 3" });
      expect(pdfRegion.getAttribute("lang")).toBe("en");
      await user.click(within(layer).getByRole("button", { name: "Vis som tekst" }));
      const text = await within(layer).findByText("A primary key identifies each row.");
      expect(text.getAttribute("lang")).toBe("en");
    } finally {
      vi.mocked(getDocumentPageText).mockResolvedValue("");
    }
  });
});

describe("B5: the badge and the reason in the panel and on the pinned copy", () => {
  const UNVERIFIED: WeakPointsData = {
    total: 1,
    groups: [
      {
        documentId: DOC_A,
        fileName: "algebra.pdf",
        points: [
          point("q2", "Andre spørsmål?", { verificationStatus: "unverified", unverifiedReason: "Ikke støttet av side 3." }),
        ],
      },
    ],
  };

  it("the panel shows 'Ikke verifisert' and the reason, like the list item", async () => {
    detailMock.mockResolvedValue({ ok: true, data: { ...mcData, question: "Andre spørsmål?" } });
    const user = renderList(UNVERIFIED);
    const dialog = await openPanelFor(user, screen.getByRole("listitem"), "En primaernokkel identifiserer hver rad.");
    expect(within(dialog).getByText("Ikke verifisert")).toBeTruthy();
    expect(within(dialog).getByText("Ikke støttet av side 3.")).toBeTruthy();
  });

  it("the pinned copy shows the badge, the reason and the amber border, in a region named by the page title", async () => {
    const user = userEvent.setup();
    render(<WeakPointsList courseId={COURSE} data={UNVERIFIED} pageCounts={{ [DOC_A]: 3 }} title="IBE160" />);
    await user.click(chipButton(screen.getByRole("listitem"), 1));
    const region = screen.getByRole("region", { name: "IBE160" });
    expect(within(region).getByText("Ikke verifisert")).toBeTruthy();
    expect(within(region).getByText("Ikke støttet av side 3.")).toBeTruthy();
    expect(region.querySelector("[data-pinned-point]")!.className).toContain(UNVERIFIED_CARD_BORDER);
  });

  it("a verified Question shows 'Verifisert' in the panel and no reason", async () => {
    detailMock.mockResolvedValue(MC_DETAIL);
    const user = renderList(ONE);
    const dialog = await openPanelFor(user, screen.getByRole("listitem"), "En primaernokkel identifiserer hver rad.");
    expect(within(dialog).getByText("Verifisert")).toBeTruthy();
    expect(within(dialog).queryByText(/Ikke støttet/)).toBeNull();
  });
});

describe("E5: a double click on 'Vis spørsmålet'", () => {
  it("calls the Server Action once and leaves the panel open; a later press outside closes it", async () => {
    let resolve!: (value: WeakPointDetailResult) => void;
    detailMock.mockImplementation(() => new Promise((r) => (resolve = r)));
    renderList(ONE);
    const open = screen.getByRole("button", { name: "Vis spørsmålet" });
    // Both clicks in one act (no re-render between them), then a third
    // after the panel has rendered: still one opening, one Server Action.
    await act(async () => {
      open.click();
      open.click();
    });
    await act(async () => open.click());
    expect(detailMock).toHaveBeenCalledTimes(1);
    // The second click's press lands outside the new panel once Radix listens (after a tick).
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    // user-event's pointer (fireEvent's bare pointerdown does not reach Radix);
    // the modal Sheet sets pointer-events: none on the page behind it.
    const pointer = userEvent.setup({ pointerEventsCheck: 0 });
    await pointer.pointer({ keys: "[MouseLeft]", target: document.body });
    await act(async () => resolve(MC_DETAIL));
    const dialog = screen.getByRole("dialog", { name: "Svakt punkt" });
    expect(await within(dialog).findByText("En primaernokkel identifiserer hver rad.")).toBeTruthy();
    expect(detailMock).toHaveBeenCalledTimes(1);
    // After the guard window a press outside closes the panel as usual.
    const later = Date.now() + DOUBLE_CLICK_GUARD_MS + 1;
    const now = vi.spyOn(Date, "now").mockReturnValue(later);
    await pointer.pointer({ keys: "[MouseLeft]", target: document.body });
    now.mockRestore();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The guard is released: it opens again (one more call).
    detailMock.mockResolvedValue(MC_DETAIL);
    await act(async () => screen.getByRole("button", { name: "Vis spørsmålet" }).click());
    expect(await screen.findByRole("dialog", { name: "Svakt punkt" })).toBeTruthy();
    expect(detailMock).toHaveBeenCalledTimes(2);
  });
});

describe("V4: two Documents with the same file name", () => {
  const SAME_NAME: WeakPointsData = {
    total: 2,
    groups: [
      { documentId: DOC_A, fileName: "algebra.pdf", points: [point("qa", "Fra den første?", { sourcePages: [2] })] },
      { documentId: DOC_B, fileName: "algebra.pdf", points: [point("qb", "Fra den andre?", { sourcePages: [4] })] },
    ],
  };

  it("two groups with the same name stay apart; a chip opens the view inside its own [data-document-id] section", async () => {
    const user = renderList(SAME_NAME);
    expect(groupSections().map((section) => section.getAttribute("data-document-id"))).toEqual([DOC_A, DOC_B]);
    expect(screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
      "algebra.pdf",
      "algebra.pdf",
    ]);
    await user.click(chipButton(listItems()[1], 4));
    const layer = sourceLayer()!;
    expect(groupSections()[1].contains(layer)).toBe(true);
    expect(groupSections()[0].contains(layer)).toBe(false);
    // DOC_B's own page count (5), not DOC_A's (3).
    expect(within(layer).getByRole("heading", { name: "Side 4 av 5" })).toBeTruthy();
    expect(within(layer).getByText("Fra den andre?")).toBeTruthy();
  });
});

describe("V7: a Question that is no longer a Weak Point", () => {
  it("latest answer correct: 'Siste svar: Riktig', no error, the chosen option is the correct one", async () => {
    detailMock.mockResolvedValue({ ok: true, data: { ...mcData, chosenOption: 0, verdict: "correct" } });
    const user = renderList(ONE);
    const dialog = await openPanelFor(user, screen.getByRole("listitem"), "En primaernokkel identifiserer hver rad.");
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(normalised(within(dialog).getByText("Siste svar:").parentElement!)).toBe("Siste svar: Riktig");
    expect(dialog.querySelector('[data-verdict="correct"]')).not.toBeNull();
    const first = within(dialog).getAllByRole("listitem")[0];
    expect(first.querySelector('[data-mark="correct"]')).not.toBeNull();
    expect(first.querySelector('[data-mark="chosen"]')).not.toBeNull();
    expect(dialog.querySelectorAll('[data-mark="chosen"]')).toHaveLength(1);
  });
});

describe("V8: focus", () => {
  // Story 7.2 (Decision 7): the heading, as in the source view, not "Lukk".
  it("opening the panel moves focus to its heading; Escape returns it to 'Vis spørsmålet'", async () => {
    detailMock.mockResolvedValue(MC_DETAIL);
    const user = renderList(ONE);
    const dialog = await openPanelFor(user, screen.getByRole("listitem"), "En primaernokkel identifiserer hver rad.");
    const heading = within(dialog).getByRole("heading", { name: "Svakt punkt" });
    expect(document.activeElement).toBe(heading);
    expect(heading.getAttribute("tabindex")).toBe("-1");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(within(screen.getByRole("listitem")).getByRole("button", { name: "Vis spørsmålet" })),
    );
  });

  it("panel → chip: focus moves to the source view's 'Side N av M' heading", async () => {
    detailMock.mockResolvedValue(MC_DETAIL);
    const user = renderList(TWO_GROUPS);
    const dialog = await openPanelFor(user, listItems()[0], "En primaernokkel identifiserer hver rad.");
    await user.click(chipButton(dialog, 2));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const heading = within(sourceLayer()!).getByRole("heading", { name: "Side 2 av 3" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it("pinned copy → panel → close: focus returns to that Weak Point's 'Vis spørsmålet' in the list", async () => {
    detailMock.mockResolvedValue(MC_DETAIL);
    const user = renderList(TWO_GROUPS);
    await user.click(chipButton(listItems()[1], 1));
    await user.click(within(sourceLayer()!).getByRole("button", { name: "Vis spørsmålet" }));
    const dialog = await screen.findByRole("dialog", { name: "Svakt punkt" });
    await within(dialog).findByText("En primaernokkel identifiserer hver rad.");
    expect(detailMock).toHaveBeenCalledWith("q2");
    await user.click(within(dialog).getByRole("button", { name: "Lukk" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const second = screen.getAllByRole("listitem").find((item) => item.getAttribute("data-question-id") === "q2")!;
    await waitFor(() =>
      expect(document.activeElement).toBe(within(second).getByRole("button", { name: "Vis spørsmålet" })),
    );
  });
});

describe("V11: the visual states, the FR-27 button (Story 5.2) and no FR-25 text", () => {
  const STATES: WeakPointsData = {
    total: 4,
    groups: [
      {
        documentId: DOC_A,
        fileName: "algebra.pdf",
        points: [
          point("p1", "Sjekkes?", { verificationStatus: "pending", jobEnded: false }),
          point("p2", "Ikke sjekket?", { verificationStatus: "pending", jobEnded: true, editedByUser: true }),
          point("p3", "Verifisert?", { verificationStatus: "verified" }),
          point("p4", "Uverifisert?", { verificationStatus: "unverified", unverifiedReason: "Ikke støttet." }),
        ],
      },
    ],
  };

  it("badge texts per state, the edited line, the amber border only when unverified", () => {
    const { container } = render(<WeakPointsList courseId={COURSE} data={STATES} pageCounts={{ [DOC_A]: 3 }} />);
    const [checking, notChecked, verified, unverified] = listItems();
    expect(within(checking).getByText("Sjekkes")).toBeTruthy();
    expect(within(notChecked).getByText("Ikke sjekket")).toBeTruthy();
    expect(within(notChecked).getByText(EDITED_BEFORE_CHECK)).toBeTruthy();
    expect(within(checking).queryByText(EDITED_BEFORE_CHECK)).toBeNull();
    expect(within(verified).getByText("Verifisert")).toBeTruthy();
    expect(within(unverified).getByText("Ikke verifisert")).toBeTruthy();
    expect(within(unverified).getByText("Ikke støttet.")).toBeTruthy();
    expect(unverified.className).toContain(UNVERIFIED_CARD_BORDER);
    for (const item of [checking, notChecked, verified]) {
      expect(item.className).not.toContain("border-l-4");
      expect(within(item).queryByText(/Ikke støttet/)).toBeNull();
    }
    // Story 5.2 (FR-27 is built): "Øv på svake punkter" next to the heading,
    // usable; still no "Start quiz" and no "Svake punkter: X → Y" (FR-25).
    const practice = screen.getByRole("button", { name: "Øv på svake punkter" });
    expect(practice.getAttribute("aria-disabled")).toBeNull();
    expect(practice.closest("div")?.parentElement?.querySelector("h2")?.textContent).toBe("4 svake punkter");
    expect(container.textContent).not.toMatch(/Start quiz/i);
    expect(container.textContent).not.toContain("→");
  });
});
