// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReviewContent } from "@/app/documents/[documentId]/repetisjon/review-content";
import type { DocumentDetails } from "@/features/documents/queries";
import { EMPTY_FLASHCARDS } from "@/features/generation/components/flashcard-list";
import type { SourceViewProvider } from "@/features/material";
import { StartReviewLink } from "@/features/review/start-review-link";

// The wiring of the Story 3.1 pages. /documents/[documentId]/repetisjon:
// ReviewContent (the part inside the page's Suspense) calls loadReview with
// the request's user-session client and the route's documentId, wraps the
// session in a SourceViewProvider titled "Repetisjon" and passes the
// flashcard list's own empty text. /documents/[documentId]/flashcards:
// "Start repetisjon" (StartReviewLink) links to the review and is not shown
// for a Document without cards. loadReview, createClient and the source
// view's server dependencies are mocked; SourceViewProvider is the real
// one, spied on for its props.

const loadReview = vi.hoisted(() => vi.fn());
vi.mock("@/features/review/load-review", () => ({ loadReview }));
const supabase = vi.hoisted(() => ({ marker: "user-session client" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => supabase) }));
const providerProps = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("@/features/material", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/material")>();
  const Provider = actual.SourceViewProvider;
  return {
    ...actual,
    SourceViewProvider: (props: ComponentProps<typeof SourceViewProvider>) => {
      providerProps.push(props);
      return <Provider {...props} />;
    },
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/features/documents/source-view-actions", () => ({
  createSourceSignedUrl: vi.fn(async () => ({ ok: true, data: { url: "https://dev.example/sign/1" } })),
}));
vi.mock("@/features/documents/queries", () => ({ getDocumentPageText: vi.fn(async () => "") }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/features/material/components/source-view-pdf", () => ({
  SourceViewPdf: () => <div data-testid="pdf-page" />,
}));

const DOC_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const DOCUMENT = {
  id: DOC_ID,
  course_id: "c0c0c0c0-1111-4222-8333-444455556666",
  file_name: "uke5.pdf",
  page_count: 9,
  status: "ready",
  created_at: "2026-11-16T09:00:00Z",
  detected_language: "nb",
  detail_level: "standard",
  output_language: "nb",
} as DocumentDetails;

afterEach(() => {
  cleanup();
  loadReview.mockReset();
  providerProps.length = 0;
});

describe("/documents/[documentId]/repetisjon: ReviewContent", () => {
  it("calls loadReview, titles the source view Repetisjon and uses the list's empty text", async () => {
    loadReview.mockResolvedValue({ document: DOCUMENT, cards: [], marks: [] });
    render(await ReviewContent({ params: Promise.resolve({ documentId: DOC_ID }) }));
    expect(loadReview).toHaveBeenCalledTimes(1);
    expect(loadReview).toHaveBeenCalledWith(supabase, DOC_ID);
    expect(providerProps).toHaveLength(1);
    expect(providerProps[0].title).toBe("Repetisjon");
    expect(providerProps[0].document).toEqual({
      id: DOC_ID,
      fileName: "uke5.pdf",
      pageCount: 9,
      detectedLanguage: "nb",
    });
    expect(screen.getByRole("heading", { level: 1, name: "Repetisjon" })).toBeTruthy();
    expect(screen.getByText("uke5.pdf")).toBeTruthy();
    expect(screen.getByText(EMPTY_FLASHCARDS)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Avslutt repetisjon" })).toBeTruthy();
  });

  it("a guard that throws (redirect / notFound) is not caught", async () => {
    loadReview.mockRejectedValue(new Error("NOT_FOUND"));
    await expect(
      ReviewContent({ params: Promise.resolve({ documentId: "unknown" }) }),
    ).rejects.toThrow("NOT_FOUND");
  });
});

describe("/documents/[documentId]/flashcards: Start repetisjon", () => {
  it("is shown at the top when the Document has cards and links to the review", () => {
    render(<StartReviewLink documentId={DOC_ID} cardCount={3} />);
    const link = screen.getByRole("link", { name: "Start repetisjon" });
    expect(link.getAttribute("href")).toBe(`/documents/${DOC_ID}/repetisjon`);
  });

  it("is hidden when the Document has no cards", () => {
    const { container } = render(<StartReviewLink documentId={DOC_ID} cardCount={0} />);
    expect(screen.queryByRole("link", { name: "Start repetisjon" })).toBeNull();
    expect(container.innerHTML).toBe("");
  });
});
