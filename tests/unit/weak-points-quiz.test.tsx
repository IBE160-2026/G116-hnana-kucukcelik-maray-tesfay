// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Component, type ComponentProps, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CourseQuizPage, { maxDuration } from "@/app/courses/[courseId]/quiz/[attemptId]/page";
import { CourseQuizContent } from "@/app/courses/[courseId]/quiz/[attemptId]/quiz-content";
import type { QuizQuestionWithDocument } from "@/features/generation/queries";
import type { SourceViewProvider } from "@/features/material";
import type { AnswerData, AnswerResult } from "@/features/quiz/answer-action";
import {
  MESSAGE_GENERIC,
  MESSAGE_COURSE_QUIZ_GONE,
  MESSAGE_QUIZ_GONE,
  MESSAGE_START_NO_WEAK_POINTS,
  MESSAGE_START_SESSION_GONE,
} from "@/features/quiz/messages";
import { QuizSession } from "@/features/quiz/quiz-session";
import { WeakPointsList } from "@/features/weak-points/components/weak-points-list";
import type { WeakPointView, WeakPointsData } from "@/features/weak-points/queries";
import { ACTION_SESSION_EXPIRED } from "@/lib/supabase/session-expired";

// Story 5.2 (FR27, spec decisions 2, 6, 7, 8, 13, UX-DR5, UX-DR19) in jsdom:
// - the Course page section: "Øv på svake punkter" next to "N svake
//   punkter", above the groups; a click calls startWeakPointsQuiz with the
//   Course id; aria-disabled (never disabled) while it runs; a refusal
//   inline (role="alert"), with a login link for a gone session; two quick
//   clicks start once; with 0 Weak Points the button is aria-disabled,
//   described by the empty text, which is shown once, and a click does
//   nothing.
// - QuizSession across Documents (documentId null): the h1 and the Course
//   name, "Spørsmål N av M" from the snapshot order, a reload rebuild that
//   starts at the first unhandled Question, the chip with each Question's
//   own Document name, one source view per Document (the shown Question's),
//   the generic score screen with "Tilbake til kurset", "Tilbake til
//   kurset" in the gone state (also an empty snapshot), and the Document
//   quiz unchanged ("Tilbake til dokumentet", no own frame, no name).
// - The course route: the static shell with the Skeleton, maxDuration 30,
//   CourseQuizContent calling loadCourseQuiz with both params and passing
//   the Course name and documentId null, a finished attempt's score, a
//   throwing guard not caught.
// The Server Actions, the loader, the router, the browser client and the
// lazy PDF component are mocked.

const startWeakPointsMock = vi.hoisted(() => vi.fn());
vi.mock("@/features/quiz/start-weak-points-quiz-action", () => ({ startWeakPointsQuiz: startWeakPointsMock }));
vi.mock("@/features/weak-points/detail-action", () => ({ getWeakPointDetail: vi.fn() }));
const answerMock = vi.hoisted(() =>
  vi.fn<(attemptId: string, questionId: string, option: number) => Promise<AnswerResult>>(),
);
vi.mock("@/features/quiz/answer-action", () => ({ answerQuestion: answerMock }));
const loadCourseQuiz = vi.hoisted(() => vi.fn());
vi.mock("@/features/quiz/load-course-quiz", () => ({ loadCourseQuiz }));
const supabase = vi.hoisted(() => ({ marker: "user-session client" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => supabase) }));
const reloadPage = vi.hoisted(() => vi.fn());
vi.mock("@/features/quiz/reload-page", () => ({ reloadPage }));
const rethrow = vi.hoisted(() =>
  vi.fn((error: unknown) => {
    if (error instanceof Error && error.message === "NEXT_REDIRECT") throw error;
  }),
);
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  unstable_rethrow: rethrow,
  redirect: vi.fn(),
  notFound: vi.fn(),
}));
vi.mock("@/components/app-header", () => ({ AppHeader: () => <header>AI Study Buddy</header> }));
const signedUrl = vi.hoisted(() => vi.fn(async () => ({ ok: true, data: { url: "https://dev.example/sign/1" } })));
vi.mock("@/features/documents/source-view-actions", () => ({ createSourceSignedUrl: signedUrl }));
vi.mock("@/features/documents/queries", () => ({ getDocumentPageText: vi.fn(async () => "") }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/features/material/components/source-view-pdf", () => ({
  SourceViewPdf: () => <div data-testid="pdf-page" />,
}));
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

const COURSE = "c0c0c0c0-1111-4222-8333-444455556666";
const ATTEMPT = "a0a0a0a0-1111-4222-8333-444455556666";
const DOC_A = "00000000-0000-4000-8000-00000000000a";
const DOC_B = "00000000-0000-4000-8000-00000000000b";
const EMPTY = "Ingen svake punkter akkurat nå. Bra jobba!";
const PRACTICE = "Øv på svake punkter";

const DOCS: Record<string, QuizQuestionWithDocument["document"]> = {
  [DOC_A]: { id: DOC_A, fileName: "algebra.pdf", pageCount: 3, detectedLanguage: "nb" },
  [DOC_B]: { id: DOC_B, fileName: "Økonomi.pdf", pageCount: 5, detectedLanguage: "en" },
};

function question(id: string, documentId: string): QuizQuestionWithDocument {
  return {
    id,
    type: "multiple_choice",
    question: `Spørsmål ${id}?`,
    options: [`A ${id}`, `B ${id}`, `C ${id}`, `D ${id}`],
    lang: "nb",
    verificationStatus: "verified",
    unverifiedReason: null,
    editedByUser: false,
    jobEnded: true,
    document: DOCS[documentId],
  };
}

/** The snapshot order: B's Question first, then A's, then B's again. */
const SNAPSHOT = [question("q3", DOC_B), question("q1", DOC_A), question("q2", DOC_B)];

function answer(questionId: string, extra: Partial<AnswerData> = {}): AnswerData {
  return {
    questionId,
    verdict: "incorrect",
    chosenOption: 1,
    correctOption: 2,
    explanation: "Forklaringen.",
    sourcePages: [2],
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

function point(id: string): WeakPointView {
  return {
    questionId: id,
    question: `Svakt ${id}?`,
    sourcePages: [1],
    answeredAt: "2026-11-26T10:00:00+00:00",
    verdict: "incorrect",
    lang: "nb",
    verificationStatus: "verified",
    unverifiedReason: null,
    editedByUser: false,
    jobEnded: true,
  };
}

const TWO: WeakPointsData = {
  total: 2,
  groups: [
    { documentId: DOC_A, fileName: "algebra.pdf", points: [point("q1")] },
    { documentId: DOC_B, fileName: "Økonomi.pdf", points: [point("q2")] },
  ],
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
  answerMock.mockImplementation(async (_attempt, questionId) => ({ ok: true, data: answer(questionId) }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  startWeakPointsMock.mockReset();
  answerMock.mockReset();
  loadCourseQuiz.mockReset();
  signedUrl.mockClear();
  rethrow.mockClear();
  refresh.mockClear();
  providerProps.length = 0;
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

function renderList(data: WeakPointsData) {
  const user = userEvent.setup();
  const view = render(
    <Boundary>
      <WeakPointsList courseId={COURSE} data={data} pageCounts={{ [DOC_A]: 3, [DOC_B]: 5 }} />
    </Boundary>,
  );
  return { user, ...view };
}

describe("Course page: Øv på svake punkter (decision 13)", () => {
  it("stands next to the 'N svake punkter' heading, above the groups, usable, a form submit button", () => {
    const { container } = renderList(TWO);
    const button = screen.getByRole("button", { name: PRACTICE });
    expect(button.getAttribute("aria-disabled")).toBeNull();
    expect(button.getAttribute("type")).toBe("submit");
    expect(button.closest("form")).not.toBeNull();
    const heading = screen.getByRole("heading", { level: 2, name: "2 svake punkter" });
    // Same row as the heading, before the first group.
    const row = heading.parentElement!;
    expect(row.contains(button)).toBe(true);
    const firstGroup = container.querySelector("[data-document-id]")!;
    expect(row.compareDocumentPosition(firstGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText(EMPTY)).toBeNull();
  });

  it("a click calls startWeakPointsQuiz with the Course id; a refusal (AS201) is shown inline", async () => {
    startWeakPointsMock.mockResolvedValue({ ok: false, error: MESSAGE_START_NO_WEAK_POINTS });
    const { user } = renderList(TWO);
    await user.click(screen.getByRole("button", { name: PRACTICE }));
    expect(startWeakPointsMock).toHaveBeenCalledWith(COURSE);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Du har ingen svake punkter i dette kurset akkurat nå.",
    );
    // E3: the stale section is refreshed from the server.
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("E3: other refusals do not refresh the page", async () => {
    for (const error of [MESSAGE_GENERIC, MESSAGE_START_SESSION_GONE, "Fant ikke kurset."]) {
      startWeakPointsMock.mockResolvedValueOnce({ ok: false, error });
    }
    const { user } = renderList(TWO);
    for (let i = 0; i < 3; i++) {
      await user.click(screen.getByRole("button", { name: PRACTICE }));
      await screen.findByRole("alert");
    }
    expect(startWeakPointsMock).toHaveBeenCalledTimes(3);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("aria-disabled (not disabled) while the action runs", async () => {
    let resolve!: (value: unknown) => void;
    startWeakPointsMock.mockImplementation(() => new Promise((r) => (resolve = r)));
    const { user } = renderList(TWO);
    await user.click(screen.getByRole("button", { name: PRACTICE }));
    const button = screen.getByRole("button", { name: PRACTICE });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.hasAttribute("disabled")).toBe(false);
    await act(async () => resolve({ ok: false, error: MESSAGE_GENERIC }));
    expect(screen.getByRole("button", { name: PRACTICE }).getAttribute("aria-disabled")).toBeNull();
  });

  it("two quick clicks before React re-renders start once; after a refusal it can be clicked again", async () => {
    let resolve!: (value: unknown) => void;
    startWeakPointsMock.mockImplementation(() => new Promise((r) => (resolve = r)));
    renderList(TWO);
    const button = screen.getByRole("button", { name: PRACTICE });
    await act(async () => {
      button.click();
      button.click();
    });
    await act(async () => resolve({ ok: false, error: MESSAGE_GENERIC }));
    await act(async () => {});
    expect(startWeakPointsMock).toHaveBeenCalledTimes(1);
    expect((await screen.findByRole("alert")).textContent).toBe(MESSAGE_GENERIC);
    startWeakPointsMock.mockResolvedValue({ ok: false, error: MESSAGE_START_NO_WEAK_POINTS });
    await act(async () => screen.getByRole("button", { name: PRACTICE }).click());
    await act(async () => {});
    expect(startWeakPointsMock).toHaveBeenCalledTimes(2);
  });

  it("the proxy refused the call (401): the session message with a login link", async () => {
    startWeakPointsMock.mockRejectedValue(new Error(ACTION_SESSION_EXPIRED));
    const { user } = renderList(TWO);
    await user.click(screen.getByRole("button", { name: PRACTICE }));
    expect((await screen.findByRole("alert")).textContent).toBe(MESSAGE_START_SESSION_GONE);
    expect(screen.getByRole("link", { name: "Logg inn på nytt" }).getAttribute("href")).toBe("/auth/login");
  });

  it("the redirect to the new attempt is handed to Next.js, not shown as an error", async () => {
    const redirectError = new Error("NEXT_REDIRECT");
    startWeakPointsMock.mockRejectedValue(redirectError);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { user } = renderList(TWO);
    await user.click(screen.getByRole("button", { name: PRACTICE }));
    expect((await screen.findByTestId("boundary")).textContent).toBe("NEXT_REDIRECT");
    expect(rethrow).toHaveBeenCalledWith(redirectError);
    vi.restoreAllMocks();
  });

  it("0 Weak Points: aria-disabled, described by the empty text, which is shown once; a click does nothing", async () => {
    const { user, container } = renderList({ total: 0, groups: [] });
    const button = screen.getByRole("button", { name: PRACTICE });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(button.closest("form")).toBeNull();
    const described = document.getElementById(button.getAttribute("aria-describedby") ?? "");
    expect(described?.textContent).toBe(EMPTY);
    expect(screen.getAllByText(EMPTY)).toHaveLength(1);
    expect(screen.queryByRole("heading")).toBeNull();
    expect(container.querySelector("[data-weak-points]")).toBeNull();
    await user.click(button);
    expect(startWeakPointsMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

function renderSession(props: Partial<ComponentProps<typeof QuizSession>> = {}) {
  const user = userEvent.setup();
  const view = render(
    <QuizSession
      attemptId={ATTEMPT}
      courseId={COURSE}
      documentId={null}
      courseName="IBE160 Databaser"
      questions={SNAPSHOT}
      answeredIds={[]}
      finished={null}
      {...props}
    />,
  );
  return { user, ...view };
}

async function answerShown(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getAllByRole("radio")[1]);
  await user.click(screen.getByRole("button", { name: "Svar" }));
  await screen.findByRole("heading", { level: 3, name: "Feil" });
}

describe("QuizSession: a weak-points quiz across Documents (decisions 7, 8)", () => {
  it("the h1 'Øv på svake punkter' with the Course name under it; 'Spørsmål N av M' in the snapshot order", async () => {
    const { user } = renderSession();
    expect(screen.getByRole("heading", { level: 1, name: PRACTICE })).toBeTruthy();
    expect(screen.getByText("IBE160 Databaser")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Spørsmål 1 av 3" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Spørsmål q3?" })).toBeTruthy();
    await answerShown(user);
    await user.click(screen.getByRole("button", { name: "Neste" }));
    expect(screen.getByRole("heading", { level: 2, name: "Spørsmål 2 av 3" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Spørsmål q1?" })).toBeTruthy();
    expect(answerMock).toHaveBeenCalledWith(ATTEMPT, "q3", 1);
  });

  it("a reload rebuild starts at the first unhandled Question of the snapshot", () => {
    renderSession({ answeredIds: ["q3"], skippedIds: ["q1"] });
    expect(screen.getByRole("heading", { level: 2, name: "Spørsmål 3 av 3" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Spørsmål q2?" })).toBeTruthy();
  });

  it("the source chip shows each Question's own Document name before the page (UX-DR5)", async () => {
    const { user } = renderSession();
    await answerShown(user);
    expect(screen.getByText("Kilde: Økonomi.pdf,")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Neste" }));
    await answerShown(user);
    expect(screen.getByText("Kilde: algebra.pdf,")).toBeTruthy();
    expect(screen.queryByText("Kilde: Økonomi.pdf,")).toBeNull();
  });

  it("one source view per Document: the shown Question's, titled 'Øv på svake punkter'", async () => {
    const { user } = renderSession();
    expect(providerProps.at(-1)?.document).toEqual(DOCS[DOC_B]);
    expect(providerProps.at(-1)?.title).toBe(PRACTICE);
    await answerShown(user);
    await user.click(screen.getByRole("button", { name: "s. 2, åpne side 2" }));
    const layer = document.querySelector<HTMLElement>("[data-source-view]")!;
    expect(within(layer).getByRole("heading", { name: "Side 2 av 5" })).toBeTruthy();
    expect(signedUrl).toHaveBeenLastCalledWith(DOC_B);
    await user.click(within(layer).getByRole("button", { name: "Lukk" }));
    await user.click(screen.getByRole("button", { name: "Neste" }));
    // The next Question is in algebra.pdf: its own provider.
    expect(providerProps.at(-1)?.document).toEqual(DOCS[DOC_A]);
    await answerShown(user);
    await user.click(screen.getByRole("button", { name: "s. 2, åpne side 2" }));
    const second = document.querySelector<HTMLElement>("[data-source-view]")!;
    expect(within(second).getByRole("heading", { name: "Side 2 av 3" })).toBeTruthy();
    expect(signedUrl).toHaveBeenLastCalledWith(DOC_A);
  });

  it("V5: focus moves to the new 'Spørsmål N av M' heading after Neste to another Document, and to the score heading", async () => {
    const { user } = renderSession({ answeredIds: ["q2"] });
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Spørsmål 1 av 3" }));
    await answerShown(user);
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 3, name: "Feil" }));
    await user.click(screen.getByRole("button", { name: "Neste" }));
    // q1 is in algebra.pdf: a new provider (remount), focus on its heading.
    expect(providerProps.at(-1)?.document).toEqual(DOCS[DOC_A]);
    const heading = screen.getByRole("heading", { level: 2, name: "Spørsmål 2 av 3" });
    expect(document.activeElement).toBe(heading);
    expect(heading.isConnected).toBe(true);
    answerMock.mockResolvedValue({
      ok: true,
      data: answer("q1", { finished: true, score: 0, total: 3, weakPointCountAfter: 3 }),
    });
    await answerShown(user);
    await user.click(screen.getByRole("button", { name: "Neste" }));
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "0 av 3" }));
  });

  it("V6: the desktop split view hides the h1 and the Course name, and repeats the title as a hidden h1 naming the pinned region", async () => {
    const { user } = renderSession();
    const h1 = screen.getByRole("heading", { level: 1, name: PRACTICE });
    const courseName = screen.getByText("IBE160 Databaser");
    await answerShown(user);
    await user.click(screen.getByRole("button", { name: "s. 2, åpne side 2" }));
    const layer = document.querySelector<HTMLElement>("[data-source-view]")!;
    expect(layer).not.toBeNull();
    expect(h1.closest("[hidden]")).not.toBeNull();
    expect(courseName.closest("[hidden]")).not.toBeNull();
    const repeated = within(layer).getByRole("heading", { level: 1, name: PRACTICE });
    expect(repeated.className).toContain("sr-only");
    const region = within(layer).getByRole("region", { name: PRACTICE });
    expect(within(region).getByText("Spørsmål q3?")).toBeTruthy();
    await user.click(within(layer).getByRole("button", { name: "Lukk" }));
    expect(document.querySelector("[data-source-view]")).toBeNull();
    expect(h1.closest("[hidden]")).toBeNull();
  });

  it("the score screen is the generic one: 'X av Y' and 'Tilbake til kurset' (decision 2); Story 5.3: no trend without a previous attempt, and 'Øv på svake punkter' with Y > 0", async () => {
    answerMock.mockResolvedValue({
      ok: true,
      data: answer("q2", { finished: true, score: 1, total: 3, weakPointCountAfter: 2, previousWeakPointCount: null }),
    });
    const { user } = renderSession({ answeredIds: ["q3", "q1"] });
    await answerShown(user);
    await user.click(screen.getByRole("button", { name: "Neste" }));
    expect(screen.getByRole("heading", { level: 2, name: "1 av 3" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Tilbake til kurset" }).getAttribute("href")).toBe(`/courses/${COURSE}`);
    // Story 5.3 (decision 8): the first finished attempt in the Course has no trend.
    expect(screen.queryByText(/→/)).toBeNull();
    // Story 5.3 (decision 15, superseding 5.2's deferral): the button, available (Y = 2).
    const practice = screen.getByRole("button", { name: PRACTICE });
    expect(practice.getAttribute("aria-disabled")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: PRACTICE })).toBeTruthy();
  });

  it("H2: every snapshot Question handled but not finished, or an empty snapshot: the course text, no reload hint or button, only 'Tilbake til kurset'", () => {
    expect(MESSAGE_COURSE_QUIZ_GONE).toBe("Fant ingen flere spørsmål i denne quizen. Spørsmålene kan ha blitt slettet.");
    const { unmount } = renderSession({ answeredIds: ["q1", "q2", "q3"] });
    expect(screen.getByText(MESSAGE_COURSE_QUIZ_GONE)).toBeTruthy();
    expect(screen.queryByText(MESSAGE_QUIZ_GONE)).toBeNull();
    expect(screen.queryByText(/erstattet/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Last siden på nytt" })).toBeNull();
    expect(screen.getByRole("link", { name: "Tilbake til kurset" }).getAttribute("href")).toBe(`/courses/${COURSE}`);
    expect(screen.queryByRole("link", { name: "Tilbake til dokumentet" })).toBeNull();
    // Focus on the message, as in the Document quiz's gone state.
    expect(document.activeElement?.textContent).toBe(MESSAGE_COURSE_QUIZ_GONE);
    unmount();
    renderSession({ questions: [] });
    expect(screen.getByText(MESSAGE_COURSE_QUIZ_GONE)).toBeTruthy();
    expect(screen.queryByText("Ingen spørsmål ennå.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Last siden på nytt" })).toBeNull();
    expect(screen.getByRole("link", { name: "Tilbake til kurset" })).toBeTruthy();
  });

  it("H2: the Document quiz keeps its gone state (MESSAGE_QUIZ_GONE with 'Last siden på nytt')", () => {
    const plain = SNAPSHOT.map((item) => {
      const copy: Partial<QuizQuestionWithDocument> = { ...item };
      delete copy.document;
      return copy as QuizQuestionWithDocument;
    });
    renderSession({ documentId: DOC_A, questions: plain, answeredIds: ["q1", "q2", "q3"] });
    expect(screen.getByText(MESSAGE_QUIZ_GONE)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Last siden på nytt" })).toBeTruthy();
    expect(screen.queryByText(MESSAGE_COURSE_QUIZ_GONE)).toBeNull();
  });

  it("the Document quiz is unchanged: no own frame or provider, no Document name on the chip, 'Tilbake til dokumentet'", async () => {
    const plain = SNAPSHOT.map((item) => {
      const copy: Partial<QuizQuestionWithDocument> = { ...item };
      delete copy.document;
      return copy as QuizQuestionWithDocument;
    });
    const { user, unmount } = renderSession({ documentId: DOC_A, courseName: undefined, questions: plain });
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(providerProps).toHaveLength(0);
    await answerShown(user);
    expect(screen.getByText("Kilde: s. 2")).toBeTruthy();
    unmount();
    renderSession({ documentId: DOC_A, questions: plain, answeredIds: ["q1", "q2", "q3"] });
    expect(screen.getByRole("link", { name: "Tilbake til dokumentet" }).getAttribute("href")).toBe(`/documents/${DOC_A}`);
  });
});

const params = () => Promise.resolve({ courseId: COURSE, attemptId: ATTEMPT });
const COURSE_ROW = { id: COURSE, name: "IBE160 Databaser", created_at: "2026-11-01T10:00:00Z" };
const OPEN_ATTEMPT = { id: ATTEMPT, finishedAt: null, score: null, total: null, weakPointCountAfter: null };

describe("/courses/[courseId]/quiz/[attemptId] (decision 6)", () => {
  it("the page: a static shell whose Suspense fallback is the Question-shaped Skeleton; maxDuration 30", () => {
    const pending = new Promise<{ courseId: string; attemptId: string }>(() => {});
    const { container } = render(<CourseQuizPage params={pending} />);
    expect(container.querySelector("[data-quiz-skeleton]")).not.toBeNull();
    expect(loadCourseQuiz).not.toHaveBeenCalled();
    expect(maxDuration).toBe(30);
  });

  it("CourseQuizContent calls loadCourseQuiz with both params and shows the heading, the Course name and the first Question", async () => {
    loadCourseQuiz.mockResolvedValue({
      course: COURSE_ROW,
      attempt: OPEN_ATTEMPT,
      questions: SNAPSHOT,
      answeredIds: [],
      skippedIds: [],
    });
    render(await CourseQuizContent({ params: params() }));
    expect(loadCourseQuiz).toHaveBeenCalledWith(supabase, COURSE, ATTEMPT);
    expect(screen.getByRole("heading", { level: 1, name: PRACTICE })).toBeTruthy();
    expect(screen.getByText("IBE160 Databaser")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Spørsmål 1 av 3" })).toBeTruthy();
    expect(providerProps.at(-1)?.document).toEqual(DOCS[DOC_B]);
  });

  it("a finished attempt: its stored score and 'Tilbake til kurset'", async () => {
    loadCourseQuiz.mockResolvedValue({
      course: COURSE_ROW,
      attempt: { ...OPEN_ATTEMPT, finishedAt: "2026-11-26T10:00:00Z", score: 2.5, total: 4, weakPointCountAfter: 1 },
      questions: SNAPSHOT,
      answeredIds: ["q1", "q2", "q3"],
      skippedIds: [],
    });
    render(await CourseQuizContent({ params: params() }));
    expect(screen.getByRole("heading", { level: 2, name: "2,5 av 4" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Tilbake til kurset" }).getAttribute("href")).toBe(`/courses/${COURSE}`);
  });

  it("a guard that throws (redirect / notFound) is not caught", async () => {
    loadCourseQuiz.mockRejectedValue(new Error("NOT_FOUND"));
    await expect(CourseQuizContent({ params: params() })).rejects.toThrow("NOT_FOUND");
  });
});
