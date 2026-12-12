// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ItemSourceChip } from "@/features/material/components/source-chip";
import { SourceViewProvider } from "@/features/material/components/source-view";
import type { SourceDocument } from "@/features/material/source-document";

// Story 2.6: real DOM tests (jsdom + Testing Library, Decision 8) of the
// source chip and the source view's orchestration: focus, Esc, arrow keys
// only in the header, "Vis som tekst" reset per page (Decision 1), skeleton
// and error states, the empty-text fallback, text Documents (Decision 5),
// the desktop split view vs. the mobile Sheet, and the synchronous popup for
// "Åpne i ny fane" (Decision 6). pdf.js does not render in jsdom, so the PDF
// component boundary (the module next/dynamic loads) is mocked; the Server
// Action and the page-text query are mocked at their modules. Review patch
// (2026-11-16): one Esc per level (a real Radix menu), the debounced URL
// fetch after page changes, never-reused URLs, late answers, the page
// language, blocked/closed popups, final action errors, the split-view
// sizes and sorted chips.

const mocks = vi.hoisted(() => ({
  createSourceSignedUrl: vi.fn(),
  getDocumentPageText: vi.fn(),
  pdfProps: [] as { url: string; pageNumber: number }[],
  /** How the mocked PDF component throws (fix/source-view-pdf-errors). */
  pdfThrow: "none" as "none" | "render" | "effect",
}));

vi.mock("@/features/documents/source-view-actions", () => ({
  createSourceSignedUrl: mocks.createSourceSignedUrl,
}));

vi.mock("@/features/documents/queries", () => ({
  getDocumentPageText: mocks.getDocumentPageText,
}));

vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ browser: true }) }));

// Vitest resolves react-resizable-panels' "node" build, which leaves out the
// handle's window-splitter behaviour (aria-value*, keyboard resizing). The
// browser build is what the app ships, so the split-view tests use it.
vi.mock("react-resizable-panels", async () =>
  // @ts-expect-error -- the dist file has no own .d.ts; the package's types are the same API.
  import("../../node_modules/react-resizable-panels/dist/react-resizable-panels.browser.development.esm.js"),
);

/** Throws in an effect, as react-pdf's Canvas does when page.render() throws. */
function ThrowInEffect() {
  useEffect(() => {
    throw new TypeError("this.x.getOrInsertComputed is not a function");
  }, []);
  return null;
}

vi.mock("@/features/material/components/source-view-pdf", () => ({
  SourceViewPdf: (props: { url: string; pageNumber: number; onError: () => void }) => {
    mocks.pdfProps.push({ url: props.url, pageNumber: props.pageNumber });
    if (mocks.pdfThrow === "render") throw new ReferenceError("Iterator is not defined");
    if (mocks.pdfThrow === "effect") return <ThrowInEffect />;
    return (
      <div data-testid="pdf-page" data-url={props.url} data-page={props.pageNumber}>
        <canvas aria-hidden="true" />
        <button type="button" onClick={props.onError}>
          simuler renderfeil
        </button>
      </div>
    );
  },
}));

const DOC = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const PDF: SourceDocument = { id: DOC, fileName: "uke5.pdf", pageCount: 5, detectedLanguage: "nb" };
const TEXT: SourceDocument = { id: DOC, fileName: "notes.txt", pageCount: 3, detectedLanguage: "en" };

let urlCount = 0;
function signedOk() {
  urlCount += 1;
  return Promise.resolve({ ok: true, data: { url: `https://dev.example/sign/${urlCount}` } });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function setDesktop(desktop: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: desktop,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  urlCount = 0;
  mocks.pdfProps.length = 0;
  mocks.pdfThrow = "none";
  mocks.createSourceSignedUrl.mockReset().mockImplementation(signedOk);
  mocks.getDocumentPageText.mockReset().mockResolvedValue("Fremmednøkler sikrer referanseintegritet.");
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  setDesktop(true);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderView(document: SourceDocument = PDF, beside?: ReactNode) {
  const pinned = (
    <div data-testid="pinned-item">
      <p>Hva er en fremmednøkkel?</p>
      <ItemSourceChip sourcePages={[2, 4]} />
    </div>
  );
  const user = userEvent.setup();
  render(
    <>
      {beside}
      <SourceViewProvider document={document} title="Nøkkelbegreper">
      <ul data-testid="list">
        <li>
          <p>Hva er en fremmednøkkel?</p>
          <ItemSourceChip sourcePages={[2, 4]} item={pinned} />
        </li>
        <li>
          <p>Hva er en primærnøkkel?</p>
          <ItemSourceChip sourcePages={[1]} item={<div data-testid="pinned-other">Primærnøkkel</div>} />
        </li>
      </ul>
      </SourceViewProvider>
    </>,
  );
  return user;
}

const listChip = (page: number) =>
  within(screen.getByTestId("list")).getByRole("button", { name: `s. ${page}, åpne side ${page}` });

async function openAt(user: ReturnType<typeof userEvent.setup>, page: number) {
  await user.click(listChip(page));
  return screen.findByRole("heading", { name: new RegExp(`^Side ${page} av`) });
}

describe("SourceChip", () => {
  it('"Kilde:" in front, one button per page, the name starting with the visible text', () => {
    renderView();
    const list = screen.getByTestId("list");
    expect(within(list).getAllByText("Kilde:")).toHaveLength(2);
    const button = listChip(2);
    expect(button.textContent).toBe("s. 2");
    expect(button.getAttribute("aria-label")).toBe("s. 2, åpne side 2");
    expect(button.getAttribute("aria-label")!.startsWith(button.textContent!)).toBe(true);
    expect(listChip(4)).toBeTruthy();
    expect(button.closest("[lang]")?.getAttribute("lang")).toBe("nb");
  });

  it("outside a source view the pages are plain text", () => {
    render(<ItemSourceChip sourcePages={[3, 5]} />);
    expect(screen.getByText("Kilde: s. 3, 5")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("each page once, in ascending order (also as plain text)", () => {
    render(
      <SourceViewProvider document={PDF}>
        <ItemSourceChip sourcePages={[3, 1, 3, 2]} />
      </SourceViewProvider>,
    );
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "s. 1",
      "s. 2",
      "s. 3",
    ]);
    cleanup();
    render(<ItemSourceChip sourcePages={[5, 3, 5]} />);
    expect(screen.getByText("Kilde: s. 3, 5")).toBeTruthy();
  });
});

describe("source view, desktop (>= lg)", () => {
  it("opens at the chip's page: heading focused, list replaced by the pinned item and the page", async () => {
    const user = renderView();
    const heading = await openAt(user, 2);
    expect(heading.textContent).toBe("Side 2 av 5");
    expect(document.activeElement).toBe(heading);
    expect(screen.getByTestId("list").closest("[hidden]")).not.toBeNull();
    expect(screen.getByTestId("pinned-item")).toBeTruthy();
    expect(screen.queryByTestId("pinned-other")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("separator", { name: "Endre bredde på kildevisningen" })).toBeTruthy();
    const pdf = await screen.findByTestId("pdf-page");
    expect(pdf.getAttribute("data-page")).toBe("2");
    expect(pdf.getAttribute("data-url")).toBe("https://dev.example/sign/1");
    // Only the Document id is sent (no page parameter).
    expect(mocks.createSourceSignedUrl).toHaveBeenCalledTimes(1);
    expect(mocks.createSourceSignedUrl).toHaveBeenCalledWith(DOC);
    for (const name of ["Forrige side", "Neste side", "Vis som tekst", "Åpne i ny fane", "Lukk"]) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
  });

  it("shows a page-sized Skeleton while the signed URL is on its way", async () => {
    const pending = deferred<{ ok: true; data: { url: string } }>();
    mocks.createSourceSignedUrl.mockReturnValueOnce(pending.promise);
    const user = renderView();
    await openAt(user, 2);
    expect(screen.getByTestId("source-page-skeleton")).toBeTruthy();
    expect(screen.queryByTestId("pdf-page")).toBeNull();
    await act(async () => pending.resolve({ ok: true, data: { url: "https://dev.example/sign/late" } }));
    expect((await screen.findByTestId("pdf-page")).getAttribute("data-url")).toBe(
      "https://dev.example/sign/late",
    );
  });

  it("the desktop layer repeats the page title as a hidden h1 naming the pinned item's region", async () => {
    const user = renderView();
    await openAt(user, 2);
    const h1 = screen.getByRole("heading", { level: 1, name: "Nøkkelbegreper" });
    expect(h1.className).toContain("sr-only");
    const region = screen.getByRole("region", { name: "Nøkkelbegreper" });
    expect(within(region).getByTestId("pinned-item")).toBeTruthy();
  });

  it("split view 50/50 with at least 30 % per side; the handle's keys stop at 30", async () => {
    const user = renderView();
    await openAt(user, 2);
    const handle = screen.getByRole("separator", { name: "Endre bredde på kildevisningen" });
    await waitFor(() => expect(handle.getAttribute("aria-valuenow")).toBe("50"));
    expect(handle.getAttribute("aria-valuemin")).toBe("30");
    expect(handle.getAttribute("aria-valuemax")).toBe("70");
    handle.focus();
    for (let i = 0; i < 5; i += 1) await user.keyboard("{ArrowLeft}");
    expect(Number(handle.getAttribute("aria-valuenow"))).toBe(30);
    for (let i = 0; i < 6; i += 1) await user.keyboard("{ArrowRight}");
    expect(Number(handle.getAttribute("aria-valuenow"))).toBe(70);
    // The handle's arrows resize; they never change the page.
    expect(screen.getByRole("heading", { name: "Side 2 av 5" })).toBeTruthy();
  });

  it("a fresh signed URL on every page change, fetched after a short debounce; the page count is the whole Document", async () => {
    const user = renderView();
    await openAt(user, 2);
    await screen.findByTestId("pdf-page");
    expect(mocks.createSourceSignedUrl).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Neste side" }));
    expect(screen.getByRole("heading", { name: "Side 3 av 5" })).toBeTruthy();
    // Debounced: the skeleton, no request yet.
    expect(mocks.createSourceSignedUrl).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("source-page-skeleton")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("pdf-page").getAttribute("data-page")).toBe("3"));
    expect(screen.getByTestId("pdf-page").getAttribute("data-url")).toBe("https://dev.example/sign/2");
    expect(mocks.createSourceSignedUrl).toHaveBeenCalledTimes(2);
    // Rapid page changes: only the page the user lands on is fetched.
    await user.click(screen.getByRole("button", { name: "Neste side" }));
    await user.click(screen.getByRole("button", { name: "Neste side" }));
    expect(screen.getByRole("heading", { name: "Side 5 av 5" })).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("pdf-page").getAttribute("data-page")).toBe("5"));
    expect(screen.getByTestId("pdf-page").getAttribute("data-url")).toBe("https://dev.example/sign/3");
    expect(mocks.createSourceSignedUrl).toHaveBeenCalledTimes(3);
  });

  it("never reuses a URL: back to a page visited before and reopening the same page both fetch again", async () => {
    const user = renderView();
    await openAt(user, 2);
    await screen.findByTestId("pdf-page");
    await user.click(screen.getByRole("button", { name: "Neste side" }));
    await waitFor(() => expect(screen.getByTestId("pdf-page").getAttribute("data-page")).toBe("3"));
    await user.click(screen.getByRole("button", { name: "Forrige side" }));
    await waitFor(() => expect(screen.getByTestId("pdf-page").getAttribute("data-page")).toBe("2"));
    expect(mocks.createSourceSignedUrl).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId("pdf-page").getAttribute("data-url")).toBe("https://dev.example/sign/3");

    cleanup();
    mocks.createSourceSignedUrl.mockClear();
    const again = renderView();
    await openAt(again, 2);
    expect((await screen.findByTestId("pdf-page")).getAttribute("data-url")).toBe(
      "https://dev.example/sign/4",
    );
    await again.click(screen.getByRole("button", { name: "Lukk" }));
    await openAt(again, 2);
    expect((await screen.findByTestId("pdf-page")).getAttribute("data-url")).toBe(
      "https://dev.example/sign/5",
    );
    expect(mocks.createSourceSignedUrl).toHaveBeenCalledTimes(2);
  });

  it("opening and Prøv igjen fetch at once (no debounce)", async () => {
    mocks.createSourceSignedUrl.mockResolvedValueOnce({ ok: false, error: "Noe gikk galt. Prøv igjen." });
    const user = renderView();
    await openAt(user, 2);
    expect(mocks.createSourceSignedUrl).toHaveBeenCalledTimes(1);
    const alert = await screen.findByRole("alert");
    fireEvent.click(within(alert).getByRole("button", { name: "Prøv igjen" }));
    expect(mocks.createSourceSignedUrl).toHaveBeenCalledTimes(2);
  });

  it("a late URL for a page the user has left is ignored", async () => {
    const user = renderView();
    await openAt(user, 2);
    await screen.findByTestId("pdf-page");
    const late = deferred<{ ok: true; data: { url: string } }>();
    mocks.createSourceSignedUrl.mockReturnValueOnce(late.promise);
    await user.click(screen.getByRole("button", { name: "Neste side" }));
    await waitFor(() => expect(mocks.createSourceSignedUrl).toHaveBeenCalledTimes(2));
    // Page 3's request is still out when the user moves on to page 4.
    await user.click(screen.getByRole("button", { name: "Neste side" }));
    await waitFor(() => expect(screen.getByTestId("pdf-page").getAttribute("data-page")).toBe("4"));
    const shown = screen.getByTestId("pdf-page").getAttribute("data-url");
    await act(async () => late.resolve({ ok: true, data: { url: "https://dev.example/sign/stale" } }));
    expect(screen.getAllByTestId("pdf-page")).toHaveLength(1);
    expect(screen.getByTestId("pdf-page").getAttribute("data-page")).toBe("4");
    expect(screen.getByTestId("pdf-page").getAttribute("data-url")).toBe(shown);
    expect(mocks.pdfProps.some((props) => props.url.endsWith("/stale"))).toBe(false);
  });

  it("the page region carries the Document's language, '' when unknown (never an inherited nb)", async () => {
    const user = renderView({ ...PDF, detectedLanguage: "en" });
    await openAt(user, 2);
    await screen.findByTestId("pdf-page");
    expect(screen.getByRole("region", { name: "Side 2 av 5" }).getAttribute("lang")).toBe("en");
    cleanup();
    const unknown = renderView({ ...PDF, detectedLanguage: null });
    await openAt(unknown, 2);
    await screen.findByTestId("pdf-page");
    const region = screen.getByRole("region", { name: "Side 2 av 5" });
    expect(region.getAttribute("lang")).toBe("");
    // The UI around it stays Norwegian.
    expect(screen.getByRole("heading", { name: "Side 2 av 5" }).closest("[lang]")?.getAttribute("lang")).toBe("nb");
    // "Vis som tekst" on an unknown language: lang="" as well.
    await unknown.click(screen.getByRole("button", { name: "Vis som tekst" }));
    const text = await screen.findByText("Fremmednøkler sikrer referanseintegritet.");
    expect(text.getAttribute("lang")).toBe("");
  });

  it("aria-disabled (never disabled) at the first and last page; a click there does nothing", async () => {
    const user = renderView();
    await user.click(listChip(4));
    await screen.findByRole("heading", { name: "Side 4 av 5" });
    await user.click(screen.getByRole("button", { name: "Neste side" }));
    const next = screen.getByRole("button", { name: "Neste side" });
    expect(next.getAttribute("aria-disabled")).toBe("true");
    expect(next.hasAttribute("disabled")).toBe(false);
    // Dimmed like a disabled button (the stock styles key on disabled: only).
    expect(next.className).toContain("aria-disabled:opacity-50");
    expect(next.className).toContain("aria-disabled:cursor-not-allowed");
    await user.click(next);
    expect(screen.getByRole("heading", { name: "Side 5 av 5" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Lukk" }));
    await user.click(listChip(2));
    await user.click(screen.getByRole("button", { name: "Forrige side" }));
    const previous = screen.getByRole("button", { name: "Forrige side" });
    expect(previous.getAttribute("aria-disabled")).toBe("true");
    expect(previous.hasAttribute("disabled")).toBe(false);
    expect(screen.getByRole("heading", { name: "Side 1 av 5" })).toBeTruthy();
  });

  it("←/→ change the page only while focus is in the header", async () => {
    const user = renderView();
    await openAt(user, 2);
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("heading", { name: "Side 3 av 5" })).toBeTruthy();
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(screen.getByRole("heading", { name: "Side 1 av 5" })).toBeTruthy();
    // With a modifier the keys are left alone.
    await user.keyboard("{Alt>}{ArrowRight}{/Alt}");
    expect(screen.getByRole("heading", { name: "Side 1 av 5" })).toBeTruthy();
    // Inside the page itself the arrows scroll: no page change.
    const region = await screen.findByRole("region", { name: "Side 1 av 5" });
    region.focus();
    expect(document.activeElement).toBe(region);
    await user.keyboard("{ArrowRight}{ArrowDown}{ArrowLeft}");
    expect(screen.getByRole("heading", { name: "Side 1 av 5" })).toBeTruthy();
  });

  it("Esc closes from anywhere and focus returns to the chip that opened it", async () => {
    const user = renderView();
    await openAt(user, 2);
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("heading", { name: /^Side/ })).toBeNull();
    expect(screen.getByTestId("list").closest("[hidden]")).toBeNull();
    expect(document.activeElement).toBe(listChip(2));
  });

  it("one Esc closes one level: an open Radix menu first, then the view", async () => {
    const menu = (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button">Tema</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Lys</DropdownMenuItem>
          <DropdownMenuItem>Mørk</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
    const user = renderView(PDF, menu);
    await openAt(user, 2);
    screen.getByRole("button", { name: "Tema" }).focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("menu")).toBeTruthy();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    // Only the menu closed: the view is still open.
    expect(screen.getByRole("heading", { name: "Side 2 av 5" })).toBeTruthy();
    expect(screen.getByTestId("list").closest("[hidden]")).not.toBeNull();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("heading", { name: /^Side/ })).toBeNull();
    expect(document.activeElement).toBe(listChip(2));
  });

  it("an Esc that ends an IME composition or that another handler took is ignored", async () => {
    const user = renderView();
    await openAt(user, 2);
    fireEvent.keyDown(document.body, { key: "Escape", isComposing: true });
    expect(screen.getByRole("heading", { name: "Side 2 av 5" })).toBeTruthy();
    const taken = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    taken.preventDefault();
    document.body.dispatchEvent(taken);
    expect(screen.getByRole("heading", { name: "Side 2 av 5" })).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("heading", { name: /^Side/ })).toBeNull();
  });

  it('"Lukk" closes too and returns focus to the chip', async () => {
    const user = renderView();
    await openAt(user, 4);
    await user.click(screen.getByRole("button", { name: "Lukk" }));
    expect(screen.queryByRole("heading", { name: /^Side/ })).toBeNull();
    expect(document.activeElement).toBe(listChip(4));
  });

  it("a chip of the pinned item switches the page in the same view; focus still returns to the list chip", async () => {
    const user = renderView();
    await openAt(user, 2);
    const pinned = screen.getByTestId("pinned-item");
    await user.click(within(pinned).getByRole("button", { name: "s. 4, åpne side 4" }));
    const heading = screen.getByRole("heading", { name: "Side 4 av 5" });
    expect(document.activeElement).toBe(heading);
    expect(screen.getAllByRole("heading", { name: /^Side/ })).toHaveLength(1);
    expect(screen.getByTestId("pinned-item")).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(document.activeElement).toBe(listChip(2));
  });

  it('"Vis som tekst" shows the document_pages text and resets to the PDF on every page change', async () => {
    const user = renderView();
    await openAt(user, 2);
    await screen.findByTestId("pdf-page");
    const toggle = screen.getByRole("button", { name: "Vis som tekst" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    await user.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    const text = await screen.findByText("Fremmednøkler sikrer referanseintegritet.");
    expect(text.getAttribute("lang")).toBe("nb");
    expect(mocks.getDocumentPageText).toHaveBeenCalledWith({ browser: true }, DOC, 2);
    expect(screen.queryByTestId("pdf-page")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Neste side" }));
    expect(screen.getByRole("button", { name: "Vis som tekst" }).getAttribute("aria-pressed")).toBe("false");
    await waitFor(() => expect(screen.getByTestId("pdf-page").getAttribute("data-page")).toBe("3"));
    expect(screen.queryByText("Fremmednøkler sikrer referanseintegritet.")).toBeNull();

    // Back to page 2: still the PDF, the earlier text mode is not remembered.
    await user.click(screen.getByRole("button", { name: "Forrige side" }));
    await waitFor(() => expect(screen.getByTestId("pdf-page").getAttribute("data-page")).toBe("2"));
    expect(screen.getByRole("button", { name: "Vis som tekst" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("a failed signed URL: error with Prøv igjen and Vis som tekst; retry fetches a new URL", async () => {
    mocks.createSourceSignedUrl.mockResolvedValueOnce({ ok: false, error: "Noe gikk galt. Prøv igjen." });
    const user = renderView();
    await openAt(user, 2);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Vi fikk ikke vist siden.");
    expect(within(alert).getByRole("button", { name: "Prøv igjen" })).toBeTruthy();
    expect(within(alert).getByRole("button", { name: "Vis som tekst" })).toBeTruthy();
    await user.click(within(alert).getByRole("button", { name: "Prøv igjen" }));
    expect(await screen.findByTestId("pdf-page")).toBeTruthy();
    expect(mocks.createSourceSignedUrl).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Side 2 av 5" }));
  });

  it("a gone session or Document says so, without a Prøv igjen that cannot succeed", async () => {
    for (const message of ["Du må logge inn på nytt.", "Fant ikke dokumentet."]) {
      mocks.createSourceSignedUrl.mockResolvedValueOnce({ ok: false, error: message });
      const user = renderView();
      await openAt(user, 2);
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toBe(message);
      expect(alert.getAttribute("lang")).toBe("nb");
      expect(within(alert).queryByRole("button")).toBeNull();
      cleanup();
    }
  });

  it("a thrown Server Action call is the same error state", async () => {
    mocks.createSourceSignedUrl.mockRejectedValueOnce(new Error("network"));
    const user = renderView();
    await openAt(user, 2);
    expect((await screen.findByRole("alert")).textContent).toContain("Vi fikk ikke vist siden.");
  });

  it("a react-pdf load/render error is the same error state; Vis som tekst from there shows the text", async () => {
    const user = renderView();
    await openAt(user, 2);
    await user.click(await screen.findByRole("button", { name: "simuler renderfeil" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Vi fikk ikke vist siden.");
    await user.click(within(alert).getByRole("button", { name: "Vis som tekst" }));
    expect(await screen.findByText("Fremmednøkler sikrer referanseintegritet.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Vis som tekst" }).getAttribute("aria-pressed")).toBe("true");
    // Focus goes back to the heading (the button it was on is gone).
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Side 2 av 5" }));
  });

  // fix/source-view-pdf-errors: an exception from the PDF component itself
  // (in render, or in an effect like react-pdf's page.render() call) stays in
  // the source view; the page around it (the list) is still there.
  for (const where of ["render", "effect"] as const) {
    it(`an exception thrown by the PDF component (${where}) is the view's error state, not a crash`, async () => {
      // React logs caught errors to console.error; keep the output clean.
      vi.spyOn(console, "error").mockImplementation(() => {});
      const user = renderView();
      await openAt(user, 2);
      mocks.pdfThrow = where;
      // A retry remounts the page, so the next mount throws.
      await user.click(screen.getByRole("button", { name: "Neste side" }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Vi fikk ikke vist siden.");
      expect(within(alert).getByRole("button", { name: "Prøv igjen" })).toBeTruthy();
      expect(screen.getByTestId("list")).toBeTruthy();
      expect(screen.getByRole("heading", { name: "Side 3 av 5" })).toBeTruthy();
      // "Vis som tekst" from there still shows the page's text.
      await user.click(within(alert).getByRole("button", { name: "Vis som tekst" }));
      expect(await screen.findByText("Fremmednøkler sikrer referanseintegritet.")).toBeTruthy();
    });
  }

  it("a failed page-text read in text mode: error with Prøv igjen only", async () => {
    mocks.getDocumentPageText.mockRejectedValueOnce(new Error("getDocumentPageText failed: 500"));
    const user = renderView();
    await openAt(user, 2);
    await user.click(screen.getByRole("button", { name: "Vis som tekst" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Vi fikk ikke vist siden.");
    expect(within(alert).getByRole("button", { name: "Prøv igjen" })).toBeTruthy();
    expect(within(alert).queryByRole("button", { name: "Vis som tekst" })).toBeNull();
    await user.click(within(alert).getByRole("button", { name: "Prøv igjen" }));
    expect(await screen.findByText("Fremmednøkler sikrer referanseintegritet.")).toBeTruthy();
  });
});
// The canvas aria-hidden and the react-pdf error wiring are tested against
// the real SourceViewPdf (react-pdf mocked) in source-view-pdf.test.tsx.

describe("text Documents (Decision 5)", () => {
  it("always the document_pages text with the detected language; no Vis som tekst, no new tab, no signed URL", async () => {
    const user = renderView(TEXT);
    const heading = await openAt(user, 2);
    expect(heading.textContent).toBe("Side 2 av 3");
    const text = await screen.findByText("Fremmednøkler sikrer referanseintegritet.");
    expect(text.getAttribute("lang")).toBe("en");
    expect(screen.queryByRole("button", { name: "Vis som tekst" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Åpne i ny fane" })).toBeNull();
    expect(screen.getByRole("button", { name: "Lukk" })).toBeTruthy();
    expect(mocks.createSourceSignedUrl).not.toHaveBeenCalled();
    expect(screen.queryByTestId("pdf-page")).toBeNull();
  });

  it('an unknown language is lang="" on the text, not an inherited nb', async () => {
    const user = renderView({ ...TEXT, detectedLanguage: null });
    await openAt(user, 2);
    const text = await screen.findByText("Fremmednøkler sikrer referanseintegritet.");
    expect(text.getAttribute("lang")).toBe("");
  });

  it('an empty page shows "Denne siden har ingen tekst."', async () => {
    mocks.getDocumentPageText.mockResolvedValue("  \n ");
    const user = renderView(TEXT);
    await openAt(user, 2);
    expect(await screen.findByText("Denne siden har ingen tekst.")).toBeTruthy();
  });

  it("a missing page row or a failed read: error with Prøv igjen, no Vis som tekst", async () => {
    mocks.getDocumentPageText.mockResolvedValueOnce(null);
    const user = renderView(TEXT);
    await openAt(user, 2);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Vi fikk ikke vist siden.");
    expect(within(alert).queryByRole("button", { name: "Vis som tekst" })).toBeNull();
    await user.click(within(alert).getByRole("button", { name: "Prøv igjen" }));
    expect(await screen.findByText("Fremmednøkler sikrer referanseintegritet.")).toBeTruthy();
    expect(mocks.getDocumentPageText).toHaveBeenCalledTimes(2);
  });

  it("the skeleton while the text loads", async () => {
    const pending = deferred<string>();
    mocks.getDocumentPageText.mockReturnValueOnce(pending.promise);
    const user = renderView(TEXT);
    await openAt(user, 1);
    expect(screen.getByTestId("source-page-skeleton")).toBeTruthy();
    await act(async () => pending.resolve("Første segment."));
    expect(await screen.findByText("Første segment.")).toBeTruthy();
  });
});

describe('"Åpne i ny fane" (Decision 6)', () => {
  function fakeTab() {
    return { opener: {} as unknown, closed: false, location: { href: "" }, close: vi.fn() };
  }

  it("opens the tab synchronously in the click, then sets the fresh signed URL with #page=N", async () => {
    const user = renderView();
    await openAt(user, 2);
    await screen.findByTestId("pdf-page");
    const tab = fakeTab();
    const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const pending = deferred<{ ok: true; data: { url: string } }>();
    mocks.createSourceSignedUrl.mockReturnValueOnce(pending.promise);

    // A synchronous click: the tab must be open when the handler returns.
    fireEvent.click(screen.getByRole("button", { name: "Åpne i ny fane" }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith("", "_blank");
    expect(open.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.createSourceSignedUrl.mock.invocationCallOrder.at(-1)!,
    );
    expect(tab.opener).toBeNull();
    expect(tab.location.href).toBe("");
    expect(screen.getByRole("button", { name: "Åpne i ny fane" }).getAttribute("aria-busy")).toBe("true");

    await act(async () => pending.resolve({ ok: true, data: { url: "https://dev.example/sign/tab" } }));
    expect(tab.location.href).toBe("https://dev.example/sign/tab#page=2");
    expect(tab.close).not.toHaveBeenCalled();
    expect(mocks.createSourceSignedUrl).toHaveBeenLastCalledWith(DOC);
    expect(screen.getByRole("button", { name: "Åpne i ny fane" }).getAttribute("aria-busy")).toBe("false");
  });

  it("each click fetches a fresh URL; a failure closes the empty tab and says so", async () => {
    const user = renderView();
    await openAt(user, 4);
    await screen.findByTestId("pdf-page");
    const tab = fakeTab();
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    mocks.createSourceSignedUrl.mockResolvedValueOnce({ ok: false, error: "Noe gikk galt. Prøv igjen." });
    const before = mocks.createSourceSignedUrl.mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Åpne i ny fane" }));
    await waitFor(() => expect(tab.close).toHaveBeenCalled());
    expect(mocks.createSourceSignedUrl.mock.calls.length).toBe(before + 1);
    expect(tab.location.href).toBe("");
    expect((await screen.findByRole("alert")).textContent).toBe("Vi fikk ikke vist siden.");
  });

  it("a gone Document or session is named as such", async () => {
    const user = renderView();
    await openAt(user, 2);
    await screen.findByTestId("pdf-page");
    const tab = fakeTab();
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    mocks.createSourceSignedUrl.mockResolvedValueOnce({ ok: false, error: "Fant ikke dokumentet." });
    await user.click(screen.getByRole("button", { name: "Åpne i ny fane" }));
    await waitFor(() => expect(tab.close).toHaveBeenCalled());
    expect((await screen.findByRole("alert")).textContent).toBe("Fant ikke dokumentet.");
  });

  it("a blocked popup mints no URL and says the browser blocked it", async () => {
    const user = renderView();
    await openAt(user, 2);
    await screen.findByTestId("pdf-page");
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const before = mocks.createSourceSignedUrl.mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Åpne i ny fane" }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(mocks.createSourceSignedUrl.mock.calls.length).toBe(before);
    expect((await screen.findByRole("alert")).textContent).toBe("Nettleseren blokkerte den nye fanen.");
    expect(screen.getByRole("button", { name: "Åpne i ny fane" }).getAttribute("aria-busy")).toBe("false");
  });

  it("a tab the user closed before the URL arrived: nothing is shown", async () => {
    const user = renderView();
    await openAt(user, 2);
    await screen.findByTestId("pdf-page");
    for (const answer of [
      Promise.resolve({ ok: true, data: { url: "https://dev.example/sign/tab" } }),
      Promise.resolve({ ok: false, error: "Noe gikk galt. Prøv igjen." }),
    ]) {
      const tab = fakeTab();
      vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
      const pending = deferred<unknown>();
      mocks.createSourceSignedUrl.mockReturnValueOnce(pending.promise);
      await user.click(screen.getByRole("button", { name: "Åpne i ny fane" }));
      tab.closed = true;
      await act(async () => pending.resolve(await answer));
      expect(tab.location.href).toBe("");
      expect(tab.close).not.toHaveBeenCalled();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("button", { name: "Åpne i ny fane" }).getAttribute("aria-busy")).toBe("false");
    }
  });
});

describe("source view, mobile (< lg)", () => {
  beforeEach(() => setDesktop(false));

  it("a full-screen Sheet with the pinned item, the heading as its title and focused", async () => {
    const user = renderView();
    await user.click(listChip(2));
    const dialog = await screen.findByRole("dialog");
    const heading = within(dialog).getByRole("heading", { name: "Side 2 av 5" });
    expect(dialog.getAttribute("aria-labelledby")).toBe(heading.id);
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(within(dialog).getByTestId("pinned-item")).toBeTruthy();
    // The list stays under the Sheet (not replaced), and there is no split view.
    expect(screen.getByTestId("list").closest("[hidden]")).toBeNull();
    expect(screen.queryByRole("separator", { name: "Endre bredde på kildevisningen" })).toBeNull();
    // Only the Norwegian "Lukk", not the stock English "Close".
    expect(within(dialog).getByRole("button", { name: "Lukk" })).toBeTruthy();
  });

  it('"Skjul kortet" / "Vis kortet" collapses and expands the pinned item', async () => {
    const user = renderView();
    await user.click(listChip(2));
    const dialog = await screen.findByRole("dialog");
    const hide = within(dialog).getByRole("button", { name: "Skjul kortet" });
    expect(hide.getAttribute("aria-expanded")).toBe("true");
    await user.click(hide);
    const show = within(dialog).getByRole("button", { name: "Vis kortet" });
    expect(show.getAttribute("aria-expanded")).toBe("false");
    expect(within(dialog).getByTestId("pinned-item").closest("[hidden]")).not.toBeNull();
    await user.click(show);
    expect(within(dialog).getByTestId("pinned-item").closest("[hidden]")).toBeNull();
  });

  it("a chip of the pinned item switches the page inside the one Sheet (never a second dialog)", async () => {
    const user = renderView();
    await user.click(listChip(2));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "s. 4, åpne side 4" }));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    const heading = within(screen.getByRole("dialog")).getByRole("heading", { name: "Side 4 av 5" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(listChip(2)));
  });

  it("Esc and Lukk close the Sheet and return focus to the chip", async () => {
    const user = renderView();
    await user.click(listChip(4));
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(listChip(4)));

    await user.click(listChip(2));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Lukk" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(listChip(2)));
  });
});
