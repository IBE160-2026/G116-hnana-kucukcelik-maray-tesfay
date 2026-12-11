// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JobProgress } from "@/features/generation/components/job-progress";
import {
  SummaryPointPreview,
  pickExamplePoints,
} from "@/features/generation/components/summary-list";
import { MESSAGE_COMPLETED } from "@/features/generation/messages";
import type { SummaryPointView, SummarySectionView } from "@/features/generation/queries";

// Minimal+ (2026-12-11): the Document page's finished layout. The example
// points (first unverified, then first verified), the preview card without
// "Rediger" / "Slett", JobProgress leaving out the completion line only when
// the page shows it above and only while the job is completed, and the
// order of the finished layout and the landing page's content in source.

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("@/features/generation/actions", () => ({
  startGeneration: vi.fn(),
  regenerateMaterial: vi.fn(),
  retryGeneration: vi.fn(),
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const channel = { on: () => channel, subscribe: () => channel };
    return { channel: () => channel, removeChannel: async () => {} };
  },
}));

afterEach(cleanup);

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

function point(id: string, status: SummaryPointView["verificationStatus"], extra: Partial<SummaryPointView> = {}): SummaryPointView {
  return {
    id,
    text: `Punkt ${id}`,
    sourcePages: [12],
    verificationStatus: status,
    unverifiedReason: null,
    editedByUser: false,
    jobEnded: true,
    ...extra,
  };
}

function section(index: number, lang: "nb" | "en", points: SummaryPointView[]): SummarySectionView {
  return { index, title: `Del ${index}`, firstPage: 1, lastPage: 2, lang, points };
}

describe("pickExamplePoints", () => {
  it("puts the first unverified point before the first verified one, with its section's lang", () => {
    const picked = pickExamplePoints([
      section(0, "nb", [point("a", "verified"), point("b", "verified")]),
      section(1, "en", [point("c", "unverified"), point("d", "unverified")]),
    ]);
    expect(picked.map((p) => [p.point.id, p.lang])).toEqual([
      ["c", "en"],
      ["a", "nb"],
    ]);
  });

  it("skips pending points (not checked or still checking), and returns fewer when one kind is missing", () => {
    const picked = pickExamplePoints([
      section(0, "nb", [point("a", "pending"), point("b", "pending", { jobEnded: false }), point("c", "verified")]),
    ]);
    expect(picked.map((p) => p.point.id)).toEqual(["c"]);
    expect(pickExamplePoints([])).toEqual([]);
  });
});

describe("SummaryPointPreview", () => {
  it("shows the badge, the reason and the source pages, without «Rediger» or «Slett»", () => {
    render(
      <ul>
        <SummaryPointPreview
          point={point("x", "unverified", {
            sourcePages: [18],
            unverifiedReason: "Vi fant ikke dette på side 18.",
          })}
          lang="nb"
        />
      </ul>,
    );
    const item = screen.getByRole("listitem");
    expect(item.className).toContain("border-l-4");
    expect(screen.getByText("Ikke verifisert")).toBeTruthy();
    expect(screen.getByText("Vi fant ikke dette på side 18.")).toBeTruthy();
    expect(item.textContent).toContain("s. 18");
    expect(screen.queryByRole("button", { name: /Rediger|Slett/ })).toBeNull();
  });
});

describe("JobProgress completionShownAbove", () => {
  const completed = {
    id: "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
    status: "completed",
    steps_done: ["summaries", "key_concepts", "flashcards", "quiz", "grounding"],
    planned_steps: ["summaries", "key_concepts", "flashcards", "quiz", "grounding"],
    failure_reason: null,
    failure_code: null,
    heartbeat_at: new Date().toISOString(),
    retry_count: 0,
  };
  const DOC = "0b5f8a8e-3c1d-4e2f-9a6b-7c8d9e0f1a2b";

  it("leaves out the completion line of a completed job when the page shows it above", () => {
    render(<JobProgress job={completed} documentId={DOC} serverNow={Date.now()} completionShownAbove />);
    expect(screen.getByRole("heading", { name: "Fremdrift" })).toBeTruthy();
    expect(screen.queryByText(MESSAGE_COMPLETED)).toBeNull();
  });

  it("keeps the completion line without the prop", () => {
    render(<JobProgress job={completed} documentId={DOC} serverNow={Date.now()} />);
    expect(screen.getByText(MESSAGE_COMPLETED)).toBeTruthy();
  });

  it("keeps the status line of a running job even with the prop", () => {
    render(
      <JobProgress
        job={{ ...completed, status: "running", steps_done: ["summaries"] }}
        documentId={DOC}
        serverNow={Date.now()}
        completionShownAbove
      />,
    );
    expect(screen.getByText("Studiemateriellet lages nå.")).toBeTruthy();
  });
});

describe("finished layout and landing page (source order)", () => {
  it("the finished Document page: completion, Ta quiz, Studiemateriell, examples, Fremdrift, the form", () => {
    const file = read("app/documents/[documentId]/finished-document.tsx");
    // The component itself, not the header comment.
    const src = file.slice(file.indexOf("export function FinishedDocument"));
    const order = [
      "completionText(job.planned_steps, counts, grounding)",
      "<StartQuizButton",
      "Studiemateriell",
      "Åpne spørsmålene",
      "Spør dokumentet",
      "Fra sammendraget",
      "<JobProgress",
      "completionShownAbove",
      "<GenerationForm",
    ].map((needle) => src.indexOf(needle));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("the Document page uses the finished layout only for a completed job and keeps the old list otherwise", () => {
    const page = read("app/documents/[documentId]/page.tsx");
    expect(page).toMatch(/const finished = document\.status === "ready" && job !== null && job\.status === "completed";/);
    expect(page).toMatch(/\{!finished && \(kinds\.length > 0 \|\| quizQuestionCount > 0\) && \(/);
    expect(page).toContain("<SourceViewProvider document={sourceDocumentOf(document)}");
  });

  it("the landing page keeps its h1 and button names and shows the real badges", () => {
    const home = read("app/page.tsx");
    expect(home).toMatch(/>\s*AI Study Buddy\s*<\/h1>/);
    expect(home).toContain("Last opp pensum og øv med sammendrag, kort og quiz.");
    expect(home).toContain('<Link href="/auth/login">Logg inn</Link>');
    expect(home).toContain('<Link href="/auth/sign-up">Registrer deg</Link>');
    expect(home).toContain('<VerificationBadge status="verified"');
    expect(home).toContain('<VerificationBadge status="unverified"');
  });
});
