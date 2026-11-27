// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuizContent } from "@/app/documents/[documentId]/quiz/[attemptId]/quiz-content";
import { CourseQuizContent } from "@/app/courses/[courseId]/quiz/[attemptId]/quiz-content";
import type { DocumentDetails } from "@/features/documents";
import type { QuizQuestionView, QuizQuestionWithDocument } from "@/features/generation/queries";
import { SourceViewProvider } from "@/features/material";
import type { SourceDocument } from "@/features/material/source-document";
import type { AnswerData, AnswerResult } from "@/features/quiz/answer-action";
import type { QuizHistoryEntry } from "@/features/quiz/queries";
import { QuizHistory } from "@/features/quiz/quiz-history";
import { QuizSession, type QuizScore } from "@/features/quiz/quiz-session";
import type { ShortAnswerActionResult, ShortAnswerData } from "@/features/quiz/short-answer-result";
import { MESSAGE_EVALUATION_FAILED, MESSAGE_START_NO_WEAK_POINTS } from "@/features/quiz/messages";
import { CoursePageFrame, HideWhileSourceView } from "@/features/weak-points/components/course-page-frame";
import { WeakPointsList } from "@/features/weak-points/components/weak-points-list";
import type { WeakPointsData } from "@/features/weak-points/queries";

// Story 5.3 in the DOM (FR25, UX-DR15, spec decisions 2, 3, 5, 6, 8, 15,
// 16, 18, section 5):
// - the score screen of a Document quiz and of a weak-points quiz: the
//   score (focused), "Quizen er ferdig.", the trend "Svake punkter: X → Y"
//   (arrow aria-hidden, "Svake punkter: fra X til Y" for a screen reader)
//   only when X is known, then "Øv på svake punkter" and "Tilbake til
//   kurset", in that order; with Y = 0 the button is aria-disabled and
//   described by «Ingen svake punkter akkurat nå. Bra jobba!», shown once;
//   with Y > 0 it starts the Course's weak-points quiz;
// - "Tidligere quizer" on the Course page with 0, 1 and 2+ attempts, and
//   hidden while a Weak Point group's desktop source view is open;
// - key={attempt.id} on both quiz pages: a new attempt on the same route
//   (as "Øv på svake punkter" from a weak-points score screen gives)
//   starts from question 1 with nothing of the previous session; without
//   a key the same element would keep the old score screen.
// Patch round after review pass 1: a null Y (B6 = E4 = V3) gives no trend
// and the unavailable button on the score screen, and no Course trend when
// row 1 or 2 has no count; a rerender of the SAME attempt (router.refresh()
// after AS201) keeps the session's state (V5); the «Hopp over» path to the
// score screen shows the trend (V6).
// The Server Actions, the loaders, the router and the source view's
// network parts are mocked.

const answerMock = vi.hoisted(() =>
  vi.fn<(attemptId: string, questionId: string, option: number) => Promise<AnswerResult>>(),
);
vi.mock("@/features/quiz/answer-action", () => ({ answerQuestion: answerMock }));
// Review V6: the «Hopp over» path to the score screen.
const shortMock = vi.hoisted(() =>
  vi.fn<(attemptId: string, questionId: string, text: string) => Promise<ShortAnswerActionResult>>(),
);
vi.mock("@/features/quiz/short-answer-action", () => ({ submitShortAnswer: shortMock }));
const skipMock = vi.hoisted(() =>
  vi.fn<(attemptId: string, questionId: string) => Promise<ShortAnswerActionResult>>(),
);
vi.mock("@/features/quiz/skip-action", () => ({ skipQuestion: skipMock }));
const startWeakPointsMock = vi.hoisted(() => vi.fn());
vi.mock("@/features/quiz/start-weak-points-quiz-action", () => ({ startWeakPointsQuiz: startWeakPointsMock }));
vi.mock("@/features/weak-points/detail-action", () => ({ getWeakPointDetail: vi.fn() }));
const loadQuiz = vi.hoisted(() => vi.fn());
vi.mock("@/features/quiz/load-quiz", () => ({ loadQuiz }));
const loadCourseQuiz = vi.hoisted(() => vi.fn());
vi.mock("@/features/quiz/load-course-quiz", () => ({ loadCourseQuiz }));
const supabase = vi.hoisted(() => ({ marker: "user-session client" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => supabase) }));
vi.mock("@/features/quiz/reload-page", () => ({ reloadPage: vi.fn() }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  unstable_rethrow: vi.fn(),
  redirect: vi.fn(),
  notFound: vi.fn(),
}));
vi.mock("@/features/documents/source-view-actions", () => ({
  createSourceSignedUrl: vi.fn(async () => ({ ok: true, data: { url: "https://dev.example/sign/1" } })),
}));
vi.mock("@/features/documents/queries", () => ({ getDocumentPageText: vi.fn(async () => "") }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/features/material/components/source-view-pdf", () => ({
  SourceViewPdf: () => <div data-testid="pdf-page" />,
}));

const COURSE = "c0c0c0c0-1111-4222-8333-444455556666";
const ATTEMPT = "a0a0a0a0-1111-4222-8333-444455556666";
const NEXT_ATTEMPT = "b0b0b0b0-1111-4222-8333-444455556666";
const DOC_A = "00000000-0000-4000-8000-00000000000a";
const DOC_B = "00000000-0000-4000-8000-00000000000b";
const PRACTICE = "Øv på svake punkter";
const EMPTY = "Ingen svake punkter akkurat nå. Bra jobba!";

const DOC: SourceDocument = { id: DOC_A, fileName: "algebra.pdf", pageCount: 3, detectedLanguage: "nb" };

function question(id: string): QuizQuestionView {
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
  };
}

const withDocument = (id: string): QuizQuestionWithDocument => ({ ...question(id), document: DOC });

function answer(questionId: string, extra: Partial<AnswerData> = {}): AnswerData {
  return {
    questionId,
    verdict: "correct",
    chosenOption: 2,
    correctOption: 2,
    explanation: "Forklaringen.",
    sourcePages: [1],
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

const score = (extra: Partial<QuizScore> = {}): QuizScore => ({
  score: 3,
  total: 5,
  weakPointCountAfter: 3,
  previousWeakPointCount: 7,
  ...extra,
});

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
  answerMock.mockReset();
  shortMock.mockReset();
  skipMock.mockReset();
  startWeakPointsMock.mockReset();
  loadQuiz.mockReset();
  loadCourseQuiz.mockReset();
  refresh.mockClear();
});

function renderDocumentScore(finished: QuizScore) {
  return render(
    <SourceViewProvider document={DOC} title="Quiz">
      <QuizSession
        attemptId={ATTEMPT}
        courseId={COURSE}
        documentId={DOC_A}
        questions={[question("q1")]}
        answeredIds={["q1"]}
        finished={finished}
      />
    </SourceViewProvider>,
  );
}

const trendLine = () => document.querySelector<HTMLElement>("[data-weak-point-trend]");
const follows = (a: Node, b: Node) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

describe("the score screen (decisions 3, 5, 13, 15; section 5)", () => {
  it("a Document quiz: score, 'Quizen er ferdig.', the trend, 'Øv på svake punkter', 'Tilbake til kurset' in that order; focus on the score", () => {
    renderDocumentScore(score());
    const heading = screen.getByRole("heading", { level: 2, name: "3 av 5" });
    expect(document.activeElement).toBe(heading);
    const done = screen.getByText("Quizen er ferdig.");
    const trend = trendLine()!;
    const practice = screen.getByRole("button", { name: PRACTICE });
    const back = screen.getByRole("link", { name: "Tilbake til kurset" });
    expect(back.getAttribute("href")).toBe(`/courses/${COURSE}`);
    for (const [a, b] of [[heading, done], [done, trend], [trend, practice], [practice, back]] as const) {
      expect(follows(a, b)).toBe(true);
    }
    // Y = 3 > 0: available, nothing describes it, no empty text.
    expect(practice.getAttribute("aria-disabled")).toBeNull();
    expect(screen.queryByText(EMPTY)).toBeNull();
  });

  it("the trend: 'Svake punkter: 7 → 3' drawn with the arrow aria-hidden, 'Svake punkter: fra 7 til 3' for a screen reader", () => {
    renderDocumentScore(score());
    const trend = trendLine()!;
    const drawn = within(trend).getByText("Svake punkter: 7 → 3");
    expect(drawn.getAttribute("aria-hidden")).toBe("true");
    const spoken = within(trend).getByText("Svake punkter: fra 7 til 3");
    expect(spoken.className).toContain("sr-only");
    expect(spoken.closest("[aria-hidden]")).toBeNull();
    // Rising and unchanged counts use the same form.
    cleanup();
    renderDocumentScore(score({ previousWeakPointCount: 3, weakPointCountAfter: 5 }));
    expect(within(trendLine()!).getByText("Svake punkter: 3 → 5")).toBeTruthy();
    cleanup();
    renderDocumentScore(score({ previousWeakPointCount: 2, weakPointCountAfter: 2 }));
    expect(within(trendLine()!).getByText("Svake punkter: fra 2 til 2")).toBeTruthy();
  });

  it("the first finished attempt (X null): no trend, only the score and the buttons (decision 8)", () => {
    renderDocumentScore(score({ previousWeakPointCount: null }));
    expect(trendLine()).toBeNull();
    expect(screen.queryByText(/→|Svake punkter: fra/)).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "3 av 5" })).toBeTruthy();
    expect(screen.getByRole("button", { name: PRACTICE })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Tilbake til kurset" })).toBeTruthy();
  });

  it("Y = 0: 'Øv på svake punkter' aria-disabled (never disabled), described by the empty text shown once; a click does nothing", async () => {
    const user = userEvent.setup();
    const { container } = renderDocumentScore(score({ previousWeakPointCount: 2, weakPointCountAfter: 0 }));
    const practice = screen.getByRole("button", { name: PRACTICE });
    expect(practice.getAttribute("aria-disabled")).toBe("true");
    expect(practice.hasAttribute("disabled")).toBe(false);
    const text = screen.getByText(EMPTY);
    expect(practice.getAttribute("aria-describedby")).toBe(text.id);
    expect(text.id).not.toBe("");
    expect(container.textContent?.split(EMPTY)).toHaveLength(2);
    expect(within(trendLine()!).getByText("Svake punkter: 2 → 0")).toBeTruthy();
    await user.click(practice);
    expect(startWeakPointsMock).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(document.body);
  });

  it("0 av 0 (every Question skipped): the unchanged text, then the trend and the buttons", () => {
    renderDocumentScore(score({ score: 0, total: 0, previousWeakPointCount: 4, weakPointCountAfter: 4 }));
    const heading = screen.getByRole("heading", { level: 2, name: "Ingen spørsmål ble besvart i dette forsøket." });
    expect(document.activeElement).toBe(heading);
    expect(within(trendLine()!).getByText("Svake punkter: 4 → 4")).toBeTruthy();
    expect(screen.getByRole("button", { name: PRACTICE }).getAttribute("aria-disabled")).toBeNull();
  });

  it("Y > 0: 'Øv på svake punkter' starts the Course's weak-points quiz", async () => {
    startWeakPointsMock.mockResolvedValue({ ok: false, error: "Noe gikk galt. Prøv igjen." });
    const user = userEvent.setup();
    renderDocumentScore(score());
    await user.click(screen.getByRole("button", { name: PRACTICE }));
    expect(startWeakPointsMock).toHaveBeenCalledWith(COURSE);
    expect((await screen.findByRole("alert")).textContent).toBe("Noe gikk galt. Prøv igjen.");
  });

  it("a weak-points quiz finished in this session: the trend from the action's result, the button and focus on the score", async () => {
    answerMock.mockResolvedValue({
      ok: true,
      data: answer("q1", { finished: true, score: 1, total: 1, weakPointCountAfter: 2, previousWeakPointCount: 5 }),
    });
    const user = userEvent.setup();
    render(
      <QuizSession
        attemptId={ATTEMPT}
        courseId={COURSE}
        documentId={null}
        courseName="IBE160"
        questions={[withDocument("q1")]}
        answeredIds={[]}
        finished={null}
      />,
    );
    await user.click(screen.getAllByRole("radio")[2]);
    await user.click(screen.getByRole("button", { name: "Svar" }));
    await user.click(await screen.findByRole("button", { name: "Neste" }));
    const heading = screen.getByRole("heading", { level: 2, name: "1 av 1" });
    expect(document.activeElement).toBe(heading);
    expect(screen.getByRole("heading", { level: 1, name: PRACTICE })).toBeTruthy();
    expect(within(trendLine()!).getByText("Svake punkter: fra 5 til 2")).toBeTruthy();
    expect(screen.getByRole("button", { name: PRACTICE }).getAttribute("aria-disabled")).toBeNull();
    expect(follows(trendLine()!, screen.getByRole("link", { name: "Tilbake til kurset" }))).toBe(true);
  });

  it("a weak-points quiz's stored score with Y = 0: no trend without X, the unavailable button and the text once", () => {
    const { container } = render(
      <QuizSession
        attemptId={ATTEMPT}
        courseId={COURSE}
        documentId={null}
        courseName="IBE160"
        questions={[withDocument("q1")]}
        answeredIds={["q1"]}
        finished={score({ score: 4, total: 4, weakPointCountAfter: 0, previousWeakPointCount: null })}
      />,
    );
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "4 av 4" }));
    expect(trendLine()).toBeNull();
    expect(screen.getByRole("button", { name: PRACTICE }).getAttribute("aria-disabled")).toBe("true");
    expect(container.textContent?.split(EMPTY)).toHaveLength(2);
  });
});

// ---- "Tidligere quizer" (decision 18). ----

function entry(id: string, extra: Partial<QuizHistoryEntry> = {}): QuizHistoryEntry {
  return {
    id,
    documentId: DOC_A,
    documentName: "algebra.pdf",
    finishedAt: "2026-11-27T10:00:00+00:00",
    score: 3,
    total: 5,
    weakPointCountAfter: 3,
    ...extra,
  };
}

const THREE = [
  entry("a3", { weakPointCountAfter: 3 }),
  entry("a2", { documentId: null, documentName: null, finishedAt: "2026-11-26T23:30:00Z", score: 4, total: 7, weakPointCountAfter: 7 }),
  entry("a1", { finishedAt: "2026-11-20T08:00:00Z", score: 0, total: 0, weakPointCountAfter: 5 }),
];

describe("QuizHistory: 'Tidligere quizer' on the Course page (decisions 1, 6, 8, 9, 18)", () => {
  it("no finished attempt: no section at all", () => {
    const { container } = render(<QuizHistory entries={[]} />);
    expect(container.innerHTML).toBe("");
  });

  it("one attempt: the heading and its row, no trend", () => {
    render(<QuizHistory entries={[entry("a1")]} />);
    const section = screen.getByRole("region", { name: "Tidligere quizer" });
    expect(within(section).getByRole("heading", { level: 2, name: "Tidligere quizer" })).toBeTruthy();
    expect(within(section).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "27.11.2026 · algebra.pdf · 3 av 5",
    ]);
    expect(trendLine()).toBeNull();
  });

  it("2+ attempts: the Course trend from rows 2 (X) and 1 (Y), then every row newest first with date, type and score", () => {
    render(<QuizHistory entries={THREE} />);
    const section = screen.getByRole("region", { name: "Tidligere quizer" });
    const trend = trendLine()!;
    expect(section.contains(trend)).toBe(true);
    expect(within(trend).getByText("Svake punkter: 7 → 3").getAttribute("aria-hidden")).toBe("true");
    expect(within(trend).getByText("Svake punkter: fra 7 til 3")).toBeTruthy();
    expect(within(section).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "27.11.2026 · algebra.pdf · 3 av 5",
      "27.11.2026 · Øv på svake punkter · 4 av 7",
      "20.11.2026 · algebra.pdf · 0 av 0",
    ]);
    // The order is heading, trend, list.
    expect(follows(within(section).getByRole("heading"), trend)).toBe(true);
    expect(follows(trend, within(section).getByRole("list"))).toBe(true);
  });

  it("hidden with the rest of the page while a Weak Point group's desktop source view is open", async () => {
    const data: WeakPointsData = {
      total: 1,
      groups: [
        {
          documentId: DOC_A,
          fileName: "algebra.pdf",
          points: [
            {
              questionId: "q1",
              question: "Første spørsmål?",
              sourcePages: [2],
              answeredAt: "2026-11-26T10:00:00+00:00",
              verdict: "incorrect",
              lang: "nb",
              verificationStatus: "verified",
              unverifiedReason: null,
              editedByUser: false,
              jobEnded: true,
            },
          ],
        },
      ],
    };
    const user = userEvent.setup();
    render(
      <CoursePageFrame>
        <WeakPointsList courseId={COURSE} data={data} pageCounts={{ [DOC_A]: 3, [DOC_B]: 5 }} title="IBE160" />
        <HideWhileSourceView>
          <QuizHistory entries={THREE} />
          <ul aria-label="Dokumenter">
            <li>algebra.pdf</li>
          </ul>
        </HideWhileSourceView>
      </CoursePageFrame>,
    );
    const section = screen.getByRole("region", { name: "Tidligere quizer" });
    expect(section.closest("[hidden]")).toBeNull();
    await user.click(screen.getByRole("button", { name: "s. 2, åpne side 2" }));
    expect(document.querySelector("[data-source-view]")).not.toBeNull();
    expect(section.closest("[hidden]")).not.toBeNull();
    await user.click(within(document.querySelector<HTMLElement>("[data-source-view]")!).getByRole("button", { name: "Lukk" }));
    expect(section.closest("[hidden]")).toBeNull();
  });
});

// ---- key={attempt.id} (decision 16). ----

const COURSE_ROW = { id: COURSE, name: "IBE160 Databaser", created_at: "2026-11-01T10:00:00Z" };
const attempt = (id: string) => ({ id, finishedAt: null, score: null, total: null, weakPointCountAfter: null });

/** Answers the shown Question correctly and goes on with "Neste". */
async function answerAndNext(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getAllByRole("radio")[2]);
  await user.click(screen.getByRole("button", { name: "Svar" }));
  await user.click(await screen.findByRole("button", { name: "Neste" }));
}

describe("a new attempt on the same route starts a fresh session (decision 16)", () => {
  it("the weak-points route: after the score screen, the next attempt shows Spørsmål 1 with nothing of the last one", async () => {
    answerMock.mockResolvedValue({
      ok: true,
      data: answer("q1", { finished: true, score: 1, total: 1, weakPointCountAfter: 2, previousWeakPointCount: 4 }),
    });
    loadCourseQuiz.mockResolvedValueOnce({
      course: COURSE_ROW,
      attempt: attempt(ATTEMPT),
      questions: [withDocument("q1")],
      answeredIds: [],
      skippedIds: [],
      previousWeakPointCount: null,
    });
    const user = userEvent.setup();
    const { rerender } = render(await CourseQuizContent({ params: Promise.resolve({ courseId: COURSE, attemptId: ATTEMPT }) }));
    await answerAndNext(user);
    expect(screen.getByRole("heading", { level: 2, name: "1 av 1" })).toBeTruthy();
    // "Øv på svake punkter" navigated to a new attempt on the same route.
    loadCourseQuiz.mockResolvedValueOnce({
      course: COURSE_ROW,
      attempt: attempt(NEXT_ATTEMPT),
      questions: [withDocument("q1"), withDocument("q2")],
      answeredIds: [],
      skippedIds: [],
      previousWeakPointCount: null,
    });
    const next = await CourseQuizContent({ params: Promise.resolve({ courseId: COURSE, attemptId: NEXT_ATTEMPT }) });
    await act(async () => rerender(next));
    const heading = screen.getByRole("heading", { level: 2, name: "Spørsmål 1 av 2" });
    expect(document.activeElement).toBe(heading);
    expect(screen.queryByText("Quizen er ferdig.")).toBeNull();
    expect(trendLine()).toBeNull();
    expect(screen.getAllByRole("radio").some((radio) => radio.getAttribute("aria-checked") === "true")).toBe(false);
  });

  it("the Document route is keyed the same way", async () => {
    answerMock.mockResolvedValue({
      ok: true,
      data: answer("q1", { finished: true, score: 1, total: 1, weakPointCountAfter: 0, previousWeakPointCount: 1 }),
    });
    const documentRow = {
      id: DOC_A,
      course_id: COURSE,
      file_name: "algebra.pdf",
      page_count: 3,
      status: "ready",
      created_at: "2026-11-16T09:00:00Z",
      detected_language: "nb",
      detail_level: "standard",
      output_language: "nb",
    } as DocumentDetails;
    const data = (id: string) => ({
      document: documentRow,
      attempt: attempt(id),
      questions: [question("q1")],
      answeredIds: [],
      skippedIds: [],
      previousWeakPointCount: null,
    });
    loadQuiz.mockResolvedValueOnce(data(ATTEMPT));
    const user = userEvent.setup();
    const { rerender } = render(await QuizContent({ params: Promise.resolve({ documentId: DOC_A, attemptId: ATTEMPT }) }));
    await answerAndNext(user);
    expect(screen.getByRole("heading", { level: 2, name: "1 av 1" })).toBeTruthy();
    loadQuiz.mockResolvedValueOnce(data(NEXT_ATTEMPT));
    const next = await QuizContent({ params: Promise.resolve({ documentId: DOC_A, attemptId: NEXT_ATTEMPT }) });
    await act(async () => rerender(next));
    expect(screen.getByRole("heading", { level: 2, name: "Spørsmål 1 av 1" })).toBeTruthy();
    expect(screen.queryByText("Quizen er ferdig.")).toBeNull();
  });

  it("the control: without a key the same QuizSession keeps the previous attempt's score screen", async () => {
    answerMock.mockResolvedValue({
      ok: true,
      data: answer("q1", { finished: true, score: 1, total: 1, weakPointCountAfter: 2, previousWeakPointCount: null }),
    });
    const props = (attemptId: string) => ({
      attemptId,
      courseId: COURSE,
      documentId: null,
      courseName: "IBE160",
      questions: [withDocument("q1")],
      answeredIds: [] as string[],
      finished: null,
    });
    const user = userEvent.setup();
    const { rerender } = render(<QuizSession {...props(ATTEMPT)} />);
    await answerAndNext(user);
    await act(async () => rerender(<QuizSession {...props(NEXT_ATTEMPT)} />));
    expect(screen.getByRole("heading", { level: 2, name: "1 av 1" })).toBeTruthy();
    await act(async () => rerender(<QuizSession key={NEXT_ATTEMPT} {...props(NEXT_ATTEMPT)} />));
    expect(screen.getByRole("heading", { level: 2, name: "Spørsmål 1 av 1" })).toBeTruthy();
  });
});

// ---- Patch round after review pass 1. ----

describe("B6 = E4 = V3: a finished attempt without its count (null Y)", () => {
  it("the score screen: no trend, the unavailable button with the text once (UI unchanged)", () => {
    const { container } = renderDocumentScore(score({ weakPointCountAfter: null, previousWeakPointCount: 3 }));
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "3 av 5" }));
    expect(trendLine()).toBeNull();
    expect(screen.queryByText(/→|Svake punkter: fra/)).toBeNull();
    const practice = screen.getByRole("button", { name: PRACTICE });
    expect(practice.getAttribute("aria-disabled")).toBe("true");
    expect(practice.getAttribute("aria-describedby")).toBe(screen.getByText(EMPTY).id);
    expect(container.textContent?.split(EMPTY)).toHaveLength(2);
  });

  it("QuizHistory: no Course trend when row 1 or row 2 has no count; the rows are still listed", () => {
    render(<QuizHistory entries={[entry("a3", { weakPointCountAfter: null }), ...THREE.slice(1)]} />);
    expect(trendLine()).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    cleanup();
    render(<QuizHistory entries={[THREE[0], entry("a2", { weakPointCountAfter: null }), THREE[2]]} />);
    expect(trendLine()).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });
});

describe("V5: a rerender of the SAME attempt keeps the session (the key must not reset it)", () => {
  it("router.refresh() after AS201 on the score screen: the score screen and the inline message stay", async () => {
    answerMock.mockResolvedValue({
      ok: true,
      data: answer("q1", { finished: true, score: 1, total: 1, weakPointCountAfter: 2, previousWeakPointCount: 4 }),
    });
    startWeakPointsMock.mockResolvedValue({ ok: false, error: MESSAGE_START_NO_WEAK_POINTS });
    const open = {
      course: COURSE_ROW,
      attempt: attempt(ATTEMPT),
      questions: [withDocument("q1")],
      answeredIds: [],
      skippedIds: [],
      previousWeakPointCount: null,
    };
    loadCourseQuiz.mockResolvedValueOnce(open);
    const params = () => Promise.resolve({ courseId: COURSE, attemptId: ATTEMPT });
    const user = userEvent.setup();
    const { rerender } = render(await CourseQuizContent({ params: params() }));
    await answerAndNext(user);
    const heading = screen.getByRole("heading", { level: 2, name: "1 av 1" });
    // Earlier tests mounted this attempt id too, so QuizSession's own
    // history-return refresh (Story 3.2 E2) may already have run once.
    const refreshesBefore = refresh.mock.calls.length;
    await user.click(screen.getByRole("button", { name: PRACTICE }));
    expect((await screen.findByRole("alert")).textContent).toBe(MESSAGE_START_NO_WEAK_POINTS);
    expect(refresh).toHaveBeenCalledTimes(refreshesBefore + 1);
    // The refreshed server data of the same attempt (here even still the
    // stale, unfinished one): the same key, so nothing is remounted.
    loadCourseQuiz.mockResolvedValueOnce(open);
    const same = await CourseQuizContent({ params: params() });
    await act(async () => rerender(same));
    expect(screen.getByRole("heading", { level: 2, name: "1 av 1" })).toBe(heading);
    expect(screen.getByRole("alert").textContent).toBe(MESSAGE_START_NO_WEAK_POINTS);
    expect(within(trendLine()!).getByText("Svake punkter: 4 → 2")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Spørsmål/ })).toBeNull();
  });
});

describe("V6: the «Hopp over» path to the score screen shows the trend", () => {
  it("a failed evaluation, «Hopp over» finishes the attempt: «Svake punkter: 4 → 1» and the button", async () => {
    const shortQuestion: QuizQuestionView = { ...question("s1"), type: "short_answer", options: [] };
    shortMock.mockResolvedValue({ ok: false, error: MESSAGE_EVALUATION_FAILED });
    const skipped: ShortAnswerData = {
      questionId: "s1",
      verdict: null,
      feedback: null,
      answerText: null,
      sourcePages: [],
      unverifiedReason: null,
      alreadyAnswered: false,
      alreadySkipped: false,
      finished: true,
      score: 0,
      total: 0,
      weakPointCountAfter: 1,
      previousWeakPointCount: 4,
    };
    skipMock.mockResolvedValue({ ok: true, data: skipped });
    const user = userEvent.setup();
    render(
      <SourceViewProvider document={DOC} title="Quiz">
        <QuizSession
          attemptId={ATTEMPT}
          courseId={COURSE}
          documentId={DOC_A}
          questions={[shortQuestion]}
          answeredIds={[]}
          finished={null}
        />
      </SourceViewProvider>,
    );
    await user.type(screen.getByLabelText("Svaret ditt"), "Mitt svar");
    await user.click(screen.getByRole("button", { name: "Svar" }));
    expect((await screen.findByRole("alert")).textContent).toBe(MESSAGE_EVALUATION_FAILED);
    await user.click(screen.getByRole("button", { name: "Hopp over" }));
    const heading = await screen.findByRole("heading", { level: 2, name: "Ingen spørsmål ble besvart i dette forsøket." });
    expect(document.activeElement).toBe(heading);
    expect(skipMock).toHaveBeenCalledWith(ATTEMPT, "s1");
    const trend = trendLine()!;
    expect(within(trend).getByText("Svake punkter: 4 → 1").getAttribute("aria-hidden")).toBe("true");
    expect(within(trend).getByText("Svake punkter: fra 4 til 1")).toBeTruthy();
    expect(screen.getByRole("button", { name: PRACTICE }).getAttribute("aria-disabled")).toBeNull();
    expect(screen.getByRole("link", { name: "Tilbake til kurset" })).toBeTruthy();
  });
});
