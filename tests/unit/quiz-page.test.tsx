// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Component, type ComponentProps, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import QuizPage from "@/app/documents/[documentId]/quiz/[attemptId]/page";
import { QuizContent } from "@/app/documents/[documentId]/quiz/[attemptId]/quiz-content";
import type { DocumentDetails } from "@/features/documents/queries";
import type { SourceViewProvider } from "@/features/material";
import {
  EMPTY_QUIZ,
  MESSAGE_GENERIC,
  MESSAGE_QUIZ_GONE,
  MESSAGE_START_NO_QUESTIONS,
  MESSAGE_START_SESSION_GONE,
} from "@/features/quiz/messages";
import { QuizSkeleton } from "@/features/quiz/quiz-skeleton";
import { StartQuizItem } from "@/features/quiz/start-quiz-button";
import { ACTION_SESSION_EXPIRED } from "@/lib/supabase/session-expired";

// The wiring of the Story 3.2 pages. /documents/[documentId]/quiz/
// [attemptId]: the page is a static shell whose Suspense fallback is the
// Question-shaped Skeleton; QuizContent (inside the Suspense) calls
// loadQuiz with the request's user-session client and both route params,
// wraps the session in a SourceViewProvider titled "Quiz", and passes a
// finished attempt's stored score. The Document page's "Ta quiz"
// (StartQuizItem): its own <li> with a <form> button, shown only when the
// Document has multiple-choice Questions; a refusal is shown inline, a
// gone session with a login link, and the redirect to the new attempt is
// handed back to Next.js (unstable_rethrow). loadQuiz, startQuiz,
// createClient and the source view's server dependencies are mocked.

const loadQuiz = vi.hoisted(() => vi.fn());
vi.mock("@/features/quiz/load-quiz", () => ({ loadQuiz }));
const startQuiz = vi.hoisted(() => vi.fn());
vi.mock("@/features/quiz/start-quiz-action", () => ({ startQuiz }));
vi.mock("@/features/quiz/answer-action", () => ({ answerQuestion: vi.fn() }));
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
const rethrow = vi.hoisted(() =>
  vi.fn((error: unknown) => {
    if (error instanceof Error && error.message === "NEXT_REDIRECT") throw error;
  }),
);
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  unstable_rethrow: rethrow,
  redirect: vi.fn(),
  notFound: vi.fn(),
}));
vi.mock("@/components/app-header", () => ({ AppHeader: () => <header>AI Study Buddy</header> }));
vi.mock("@/features/documents/source-view-actions", () => ({
  createSourceSignedUrl: vi.fn(async () => ({ ok: true, data: { url: "https://dev.example/sign/1" } })),
}));
vi.mock("@/features/documents/queries", () => ({ getDocumentPageText: vi.fn(async () => "") }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/features/material/components/source-view-pdf", () => ({
  SourceViewPdf: () => <div data-testid="pdf-page" />,
}));

const DOC_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const ATTEMPT_ID = "a0a0a0a0-1111-4222-8333-444455556666";
const COURSE_ID = "c0c0c0c0-1111-4222-8333-444455556666";

const DOCUMENT = {
  id: DOC_ID,
  course_id: COURSE_ID,
  file_name: "uke5.pdf",
  page_count: 9,
  status: "ready",
  created_at: "2026-11-16T09:00:00Z",
  detected_language: "nb",
  detail_level: "standard",
  output_language: "nb",
} as DocumentDetails;

const QUESTION = {
  id: "q1",
  question: "Hva er en primærnøkkel?",
  options: ["A", "B", "C", "D"],
  lang: "nb" as const,
  verificationStatus: "verified" as const,
  unverifiedReason: null,
  editedByUser: false,
  jobEnded: true,
};

const OPEN_ATTEMPT = {
  id: ATTEMPT_ID,
  finishedAt: null,
  score: null,
  total: null,
  weakPointCountAfter: null,
};

const params = () => Promise.resolve({ documentId: DOC_ID, attemptId: ATTEMPT_ID });

afterEach(() => {
  cleanup();
  loadQuiz.mockReset();
  startQuiz.mockReset();
  rethrow.mockClear();
  providerProps.length = 0;
});

describe("/documents/[documentId]/quiz/[attemptId]", () => {
  it("the page: a static shell whose Suspense fallback is the Question-shaped Skeleton", () => {
    const pending = new Promise<{ documentId: string; attemptId: string }>(() => {});
    const { container } = render(<QuizPage params={pending} />);
    // QuizContent suspends on params, so the fallback shows.
    const skeleton = container.querySelector("[data-quiz-skeleton]");
    expect(skeleton).not.toBeNull();
    expect(skeleton?.querySelectorAll("[data-skeleton-option]")).toHaveLength(4);
    expect(screen.getByText("Laster spørsmålet …")).toBeTruthy();
    expect(screen.queryByText("Laster …")).toBeNull();
    expect(loadQuiz).not.toHaveBeenCalled();
  });

  it("QuizSkeleton: title, heading, Question text, four option rows and Svar, hidden from assistive technology", () => {
    const { container } = render(<QuizSkeleton />);
    expect(container.querySelector("[aria-hidden='true']")?.querySelectorAll(".animate-pulse").length).toBe(8);
    expect(container.querySelector("[aria-busy='true']")).not.toBeNull();
  });

  it("QuizContent calls loadQuiz with both params, titles the source view Quiz and shows the first Question", async () => {
    loadQuiz.mockResolvedValue({
      document: DOCUMENT,
      attempt: OPEN_ATTEMPT,
      questions: [QUESTION],
      answeredIds: [],
    });
    render(await QuizContent({ params: params() }));
    expect(loadQuiz).toHaveBeenCalledWith(supabase, DOC_ID, ATTEMPT_ID);
    expect(providerProps).toHaveLength(1);
    expect(providerProps[0].title).toBe("Quiz");
    expect(providerProps[0].document).toEqual({
      id: DOC_ID,
      fileName: "uke5.pdf",
      pageCount: 9,
      detectedLanguage: "nb",
    });
    expect(screen.getByRole("heading", { level: 1, name: "Quiz" })).toBeTruthy();
    expect(screen.getByText("uke5.pdf")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Spørsmål 1 av 1" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Hva er en primærnøkkel?" })).toBeTruthy();
  });

  it("a finished attempt: the stored score and the link to the Document's course", async () => {
    loadQuiz.mockResolvedValue({
      document: DOCUMENT,
      attempt: { ...OPEN_ATTEMPT, finishedAt: "2026-11-18T10:00:00Z", score: 8.5, total: 12, weakPointCountAfter: 2 },
      questions: [QUESTION],
      answeredIds: ["q1"],
    });
    render(await QuizContent({ params: params() }));
    expect(screen.getByRole("heading", { level: 2, name: "8,5 av 12" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Tilbake til kurset" }).getAttribute("href")).toBe(
      `/courses/${COURSE_ID}`,
    );
  });

  it("a Document without multiple-choice Questions: ONLY 'Ingen flervalgsspørsmål ennå.' and Tilbake til dokumentet (I/O 24, 31)", async () => {
    loadQuiz.mockResolvedValue({ document: DOCUMENT, attempt: OPEN_ATTEMPT, questions: [], answeredIds: [] });
    render(await QuizContent({ params: params() }));
    expect(screen.getByText(EMPTY_QUIZ)).toBeTruthy();
    expect(screen.queryByText(MESSAGE_QUIZ_GONE)).toBeNull();
    expect(screen.queryByRole("button", { name: "Last siden på nytt" })).toBeNull();
    expect(screen.getByRole("link", { name: "Tilbake til dokumentet" }).getAttribute("href")).toBe(
      `/documents/${DOC_ID}`,
    );
  });

  it("every local Question answered, attempt not finished: the reload-class message with Last siden på nytt (I/O 32)", async () => {
    loadQuiz.mockResolvedValue({ document: DOCUMENT, attempt: OPEN_ATTEMPT, questions: [QUESTION], answeredIds: ["q1"] });
    render(await QuizContent({ params: params() }));
    expect(screen.getByText(MESSAGE_QUIZ_GONE)).toBeTruthy();
    expect(screen.queryByText(EMPTY_QUIZ)).toBeNull();
    expect(screen.getByRole("button", { name: "Last siden på nytt" })).toBeTruthy();
  });

  it("a guard that throws (redirect / notFound) is not caught", async () => {
    loadQuiz.mockRejectedValue(new Error("NOT_FOUND"));
    await expect(QuizContent({ params: params() })).rejects.toThrow("NOT_FOUND");
  });
});

class Boundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(error: Error) {
    return { error: error.message };
  }
  render() {
    return this.state.error ? <p data-testid="boundary">{this.state.error}</p> : this.props.children;
  }
}

function renderItem(questionCount: number) {
  const user = userEvent.setup();
  const view = render(
    <Boundary>
      <ul>
        <StartQuizItem documentId={DOC_ID} questionCount={questionCount} />
      </ul>
    </Boundary>,
  );
  return { user, ...view };
}

describe("Document page: Ta quiz", () => {
  it("is its own list item with a form submit button when the Document has multiple-choice Questions", () => {
    const { container } = renderItem(3);
    const start = screen.getByRole("button", { name: "Ta quiz" });
    expect(start.getAttribute("type")).toBe("submit");
    expect(start.closest("form")).not.toBeNull();
    expect(start.closest("li")?.parentElement?.tagName).toBe("UL");
    expect(screen.queryByRole("link", { name: "Ta quiz" })).toBeNull();
    expect(container.querySelectorAll("li")).toHaveLength(1);
  });

  it("is hidden (no list item at all) when the Document has none", () => {
    const { container } = renderItem(0);
    expect(screen.queryByRole("button", { name: "Ta quiz" })).toBeNull();
    expect(container.querySelectorAll("li")).toHaveLength(0);
  });

  it("calls startQuiz with the Document id; a refusal is shown inline", async () => {
    startQuiz.mockResolvedValue({ ok: false, error: MESSAGE_START_NO_QUESTIONS });
    const { user } = renderItem(3);
    await user.click(screen.getByRole("button", { name: "Ta quiz" }));
    expect(startQuiz).toHaveBeenCalledWith(DOC_ID);
    expect((await screen.findByRole("alert")).textContent).toBe(MESSAGE_START_NO_QUESTIONS);
  });

  it("aria-disabled while the action runs", async () => {
    let resolve!: (value: unknown) => void;
    startQuiz.mockImplementation(() => new Promise((r) => (resolve = r)));
    const { user } = renderItem(3);
    await user.click(screen.getByRole("button", { name: "Ta quiz" }));
    expect(screen.getByRole("button", { name: "Ta quiz" }).getAttribute("aria-disabled")).toBe("true");
    await act(async () => resolve({ ok: false, error: MESSAGE_GENERIC }));
    expect(screen.getByRole("button", { name: "Ta quiz" }).getAttribute("aria-disabled")).toBeNull();
  });

  it("V12: two quick clicks before React re-renders call startQuiz once; after a refusal it can be clicked again", async () => {
    let resolve!: (value: unknown) => void;
    startQuiz.mockImplementation(() => new Promise((r) => (resolve = r)));
    renderItem(3);
    const start = screen.getByRole("button", { name: "Ta quiz" });
    // Both clicks in one act: no re-render (so no `pending`) between them.
    await act(async () => {
      start.click();
      start.click();
    });
    await act(async () => resolve({ ok: false, error: MESSAGE_GENERIC }));
    await act(async () => {});
    expect(startQuiz).toHaveBeenCalledTimes(1);
    expect((await screen.findByRole("alert")).textContent).toBe(MESSAGE_GENERIC);
    // The guard is released once the action settled without navigating.
    startQuiz.mockResolvedValue({ ok: false, error: MESSAGE_START_NO_QUESTIONS });
    await act(async () => screen.getByRole("button", { name: "Ta quiz" }).click());
    await act(async () => {});
    expect(startQuiz).toHaveBeenCalledTimes(2);
  });

  it("the proxy refused the call (401): the session message with a login link", async () => {
    startQuiz.mockRejectedValue(new Error(ACTION_SESSION_EXPIRED));
    const { user } = renderItem(3);
    await user.click(screen.getByRole("button", { name: "Ta quiz" }));
    expect((await screen.findByRole("alert")).textContent).toBe(MESSAGE_START_SESSION_GONE);
    expect(screen.getByRole("link", { name: "Logg inn på nytt" }).getAttribute("href")).toBe("/auth/login");
  });

  it("a network failure: the generic message", async () => {
    startQuiz.mockRejectedValue(new TypeError("Failed to fetch"));
    const { user } = renderItem(3);
    await user.click(screen.getByRole("button", { name: "Ta quiz" }));
    expect((await screen.findByRole("alert")).textContent).toBe(MESSAGE_GENERIC);
  });

  it("the redirect to the new attempt is rethrown to Next.js, not shown as an error", async () => {
    const redirectError = new Error("NEXT_REDIRECT");
    startQuiz.mockRejectedValue(redirectError);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { user } = renderItem(3);
    await user.click(screen.getByRole("button", { name: "Ta quiz" }));
    expect((await screen.findByTestId("boundary")).textContent).toBe("NEXT_REDIRECT");
    expect(rethrow).toHaveBeenCalledWith(redirectError);
    expect(screen.queryByRole("alert")).toBeNull();
    vi.restoreAllMocks();
  });
});
