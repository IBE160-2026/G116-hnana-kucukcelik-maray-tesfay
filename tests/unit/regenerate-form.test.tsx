// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GenerationForm } from "@/features/generation/components/generation-form";
import { JobProgress } from "@/features/generation/components/job-progress";
import {
  MESSAGE_CONFLICT_RETRY_LIMIT,
  REASON_EDIT_CONFLICT,
} from "@/features/generation/messages";
import type { StartResult } from "@/features/generation/start";

// Story 5.1 in jsdom: the generation form's two states (before the first
// generation exactly as before: no type choice, "Lag studiemateriell";
// afterwards "Hvilken type?" with Alt / Sammendrag / Nøkkelbegreper /
// Flashcards / Quiz and "Lag på nytt"), Detail Level only for Alt and
// Sammendrag, the language radios only for Alt and "Språk: …" as text for
// one kind, the request each choice sends, and the confirmation dialog:
// shown only when the server answers ConfirmationNeeded (N > 0), "Fortsett"
// resends the same request confirmed (once, even on a double click; Esc and
// "Avbryt" ignored while it runs), "Avbryt" returns focus to the trigger,
// a confirmed start moves focus to the page heading, an error stays inline.
// "Prøv igjen" after an edit conflict opens the same dialog and retries
// confirmed. Review pass 2: H1 (no «Prøv igjen» after 5 confirmed conflict
// retries, the limit text instead) and V9 («Avbryt» ignored while
// «Fortsett» runs, an inline error from the retry dialog, the rendered
// title for N = 1, arrow keys in «Hvilken type?», an inline form error in
// the regeneration state). The Server Actions, the router, the toast and
// the browser client are mocked.

const actions = vi.hoisted(() => ({
  startGeneration: vi.fn<(...args: unknown[]) => Promise<StartResult>>(),
  regenerateMaterial: vi.fn<(...args: unknown[]) => Promise<StartResult>>(),
  retryGeneration: vi.fn<(...args: unknown[]) => Promise<StartResult>>(),
}));
vi.mock("@/features/generation/actions", () => actions);
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const toast = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const channel = { on: () => channel, subscribe: () => channel };
    return { channel: () => channel, removeChannel: async () => {} };
  },
}));

const DOCUMENT = "0b5f8a8e-3c1d-4e2f-9a6b-7c8d9e0f1a2b";
const JOB = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const STARTED: StartResult = { ok: true, data: { jobId: JOB } };
const ASK = (n: number): StartResult => ({ ok: false, needsConfirmation: true, editedCount: n });

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const mock of Object.values(actions)) mock.mockReset();
  refresh.mockReset();
  toast.mockReset();
});

function renderForm(stored: "nb" | "en" | null, detail: "kort" | "standard" | "detaljert" = "kort") {
  return render(
    <main>
      <h1>uke7.pdf</h1>
      <GenerationForm
        documentId={DOCUMENT}
        defaultDetailLevel={detail}
        defaultOutputLanguage={stored ?? "nb"}
        storedOutputLanguage={stored}
      />
    </main>,
  );
}

const radio = (name: string) => screen.getByRole("radio", { name });
const queryDetail = () => screen.queryByRole("group", { name: "Detaljnivå" });
const queryLanguage = () => screen.queryByRole("group", { name: "Språk på studiemateriellet" });

describe("GenerationForm: before the first generation (unchanged)", () => {
  it("has no type choice, the Detail Level and language radios, and «Lag studiemateriell»", () => {
    renderForm(null);
    expect(screen.queryByRole("radiogroup", { name: "Hvilken type?" })).toBeNull();
    expect(screen.queryByText("Hvilken type?")).toBeNull();
    expect(queryDetail()).toBeTruthy();
    expect(queryLanguage()).toBeTruthy();
    expect(screen.getByRole("button", { name: "Lag studiemateriell" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Lag på nytt" })).toBeNull();
    expect(screen.queryByText(/^Språk: /)).toBeNull();
  });

  it("starts all four kinds without a dialog when the server starts the job", async () => {
    const user = userEvent.setup();
    actions.startGeneration.mockResolvedValue(STARTED);
    renderForm(null, "standard");
    await user.click(radio("Engelsk"));
    await user.click(screen.getByRole("button", { name: "Lag studiemateriell" }));
    expect(actions.startGeneration).toHaveBeenCalledWith(
      DOCUMENT,
      { detailLevel: "standard", outputLanguage: "en" },
      false,
    );
    expect(actions.regenerateMaterial).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(toast).toHaveBeenCalledWith("Du kan gå videre, vi jobber i bakgrunnen.");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("a double click on the button sends one request", async () => {
    const user = userEvent.setup();
    let resolve: (value: StartResult) => void = () => {};
    actions.startGeneration.mockImplementation(() => new Promise((r) => (resolve = r)));
    renderForm(null);
    await user.dblClick(screen.getByRole("button", { name: "Lag studiemateriell" }));
    expect(actions.startGeneration).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Starter …" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
    await act(async () => resolve(STARTED));
  });

  it("an error shows inline (role=alert), no dialog", async () => {
    const user = userEvent.setup();
    actions.startGeneration.mockResolvedValue({ ok: false, error: "Fant ikke dokumentet." });
    renderForm(null);
    await user.click(screen.getByRole("button", { name: "Lag studiemateriell" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Fant ikke dokumentet.");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("GenerationForm: after a generation (Story 5.1)", () => {
  it("shows «Hvilken type?» with the five choices (Alt checked) and «Lag på nytt»", () => {
    renderForm("en");
    const group = screen.getByRole("radiogroup", { name: "Hvilken type?" });
    const choices = within(group).getAllByRole("radio");
    expect(choices).toHaveLength(5);
    for (const name of ["Alt", "Sammendrag", "Nøkkelbegreper", "Flashcards", "Quiz"]) {
      expect(within(group).getByRole("radio", { name })).toBeTruthy();
    }
    expect(within(group).getByRole("radio", { name: "Alt" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(screen.getByRole("button", { name: "Lag på nytt" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Lag studiemateriell" })).toBeNull();
    // Alt: Detail Level and the language radios, as before.
    expect(queryDetail()).toBeTruthy();
    expect(queryLanguage()).toBeTruthy();
    expect(screen.queryByText(/^Språk: /)).toBeNull();
  });

  it("Sammendrag: Detail Level, the language as text; sends regenerateMaterial(summaries, level)", async () => {
    const user = userEvent.setup();
    actions.regenerateMaterial.mockResolvedValue(STARTED);
    renderForm("en", "kort");
    await user.click(radio("Sammendrag"));
    expect(queryDetail()).toBeTruthy();
    expect(queryLanguage()).toBeNull();
    expect(screen.getByText("Språk: Engelsk")).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: /^Detaljert/ }));
    await user.click(screen.getByRole("button", { name: "Lag på nytt" }));
    expect(actions.regenerateMaterial).toHaveBeenCalledWith(DOCUMENT, "summaries", "detaljert", false);
    expect(actions.startGeneration).not.toHaveBeenCalled();
  });

  it.each([
    ["Nøkkelbegreper", "key_concepts"],
    ["Flashcards", "flashcards"],
    ["Quiz", "quiz"],
  ] as const)("%s: no Detail Level, «Språk: Norsk» as text; sends regenerateMaterial(%s)", async (label, kind) => {
    const user = userEvent.setup();
    actions.regenerateMaterial.mockResolvedValue(STARTED);
    renderForm("nb", "standard");
    await user.click(radio(label));
    expect(queryDetail()).toBeNull();
    expect(queryLanguage()).toBeNull();
    expect(screen.getByText("Språk: Norsk")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Lag på nytt" }));
    expect(actions.regenerateMaterial).toHaveBeenCalledWith(DOCUMENT, kind, "standard", false);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("V9: arrow keys move the choice in «Hvilken type?» and the fields follow", async () => {
    const user = userEvent.setup();
    actions.regenerateMaterial.mockResolvedValue(STARTED);
    renderForm("nb", "standard");
    // Radix moves focus in a timeout and selects on focus only while the
    // arrow key is still down (as in a browser): press, then release.
    const arrow = async (key: string) => {
      await user.keyboard(`{${key}>}`);
      await user.keyboard(`{/${key}}`);
    };
    const group = screen.getByRole("radiogroup", { name: "Hvilken type?" });
    await user.click(within(group).getByRole("radio", { name: "Alt" }));
    expect(document.activeElement).toBe(within(group).getByRole("radio", { name: "Alt" }));
    await arrow("ArrowDown");
    const summaries = within(group).getByRole("radio", { name: "Sammendrag" });
    expect(document.activeElement).toBe(summaries);
    expect(summaries.getAttribute("aria-checked")).toBe("true");
    expect(queryDetail()).toBeTruthy();
    expect(queryLanguage()).toBeNull();
    await arrow("ArrowDown");
    expect(
      within(group).getByRole("radio", { name: "Nøkkelbegreper" }).getAttribute("aria-checked"),
    ).toBe("true");
    expect(queryDetail()).toBeNull();
    await arrow("ArrowUp");
    await arrow("ArrowUp");
    expect(within(group).getByRole("radio", { name: "Alt" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(queryLanguage()).toBeTruthy();
    await arrow("ArrowDown");
    await arrow("ArrowDown");
    await arrow("ArrowDown");
    await user.click(screen.getByRole("button", { name: "Lag på nytt" }));
    expect(actions.regenerateMaterial).toHaveBeenCalledWith(DOCUMENT, "flashcards", "standard", false);
  });

  it("V9: an error in the regeneration state shows inline (role=alert), no dialog", async () => {
    const user = userEvent.setup();
    actions.regenerateMaterial.mockResolvedValue({
      ok: false,
      error: "Studiemateriell lages allerede for dette dokumentet.",
    });
    renderForm("en");
    await user.click(radio("Quiz"));
    await user.click(screen.getByRole("button", { name: "Lag på nytt" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Studiemateriell lages allerede for dette dokumentet.");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(toast).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Lag på nytt" }).getAttribute("aria-describedby"),
    ).toBe(alert.id);
  });

  it("Alt: the language can still be changed (AD-6); sends startGeneration", async () => {
    const user = userEvent.setup();
    actions.startGeneration.mockResolvedValue(STARTED);
    renderForm("nb", "kort");
    await user.click(radio("Engelsk"));
    await user.click(screen.getByRole("button", { name: "Lag på nytt" }));
    expect(actions.startGeneration).toHaveBeenCalledWith(
      DOCUMENT,
      { detailLevel: "kort", outputLanguage: "en" },
      false,
    );
  });
});

describe("Confirmation dialog (decision 16)", () => {
  it("N > 0: the dialog asks; «Fortsett» resends the same request confirmed, once; focus moves to the heading", async () => {
    const user = userEvent.setup();
    let resolve: (value: StartResult) => void = () => {};
    actions.regenerateMaterial
      .mockResolvedValueOnce(ASK(3))
      .mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    renderForm("nb", "standard");
    await user.click(radio("Quiz"));
    await user.click(screen.getByRole("button", { name: "Lag på nytt" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByRole("heading", {
        name: "Du har redigert 3 elementer som blir erstattet. Fortsette?",
      }),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Avbryt" })).toBeTruthy();
    // Nothing started yet.
    expect(toast).not.toHaveBeenCalled();

    await user.dblClick(within(dialog).getByRole("button", { name: "Fortsett" }));
    expect(actions.regenerateMaterial).toHaveBeenCalledTimes(2);
    expect(actions.regenerateMaterial).toHaveBeenLastCalledWith(DOCUMENT, "quiz", "standard", true);
    // Esc cannot close it while the action runs.
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(
      within(dialog).getByRole("button", { name: "Fortsett" }).getAttribute("aria-disabled"),
    ).toBe("true");

    await act(async () => resolve(STARTED));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(toast).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(document.activeElement?.tagName).toBe("H1"));
  });

  it("«Alt» with edits: the same dialog; confirmation resends startGeneration with the same settings", async () => {
    const user = userEvent.setup();
    actions.startGeneration.mockResolvedValueOnce(ASK(7)).mockResolvedValueOnce(STARTED);
    renderForm("en", "detaljert");
    await user.click(screen.getByRole("button", { name: "Lag på nytt" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Du har redigert 7 elementer som blir erstattet. Fortsette?");
    await user.click(within(dialog).getByRole("button", { name: "Fortsett" }));
    expect(actions.startGeneration).toHaveBeenLastCalledWith(
      DOCUMENT,
      { detailLevel: "detaljert", outputLanguage: "en" },
      true,
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("«Avbryt» sends nothing more and returns focus to «Lag på nytt»", async () => {
    const user = userEvent.setup();
    actions.regenerateMaterial.mockResolvedValueOnce(ASK(1));
    renderForm("nb");
    await user.click(radio("Flashcards"));
    const trigger = screen.getByRole("button", { name: "Lag på nytt" });
    await user.click(trigger);
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Avbryt" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(actions.regenerateMaterial).toHaveBeenCalledTimes(1);
    expect(toast).not.toHaveBeenCalled();
  });

  it("V9: N = 1 renders the singular title", async () => {
    const user = userEvent.setup();
    actions.regenerateMaterial.mockResolvedValueOnce(ASK(1));
    renderForm("nb");
    await user.click(radio("Flashcards"));
    await user.click(screen.getByRole("button", { name: "Lag på nytt" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByRole("heading", {
        name: "Du har redigert 1 element som blir erstattet. Fortsette?",
      }),
    ).toBeTruthy();
  });

  it("V9: «Avbryt» clicked while «Fortsett» is pending is ignored; the dialog closes only when the action answers", async () => {
    const user = userEvent.setup();
    let resolve: (value: StartResult) => void = () => {};
    actions.regenerateMaterial
      .mockResolvedValueOnce(ASK(2))
      .mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    renderForm("nb");
    await user.click(radio("Quiz"));
    await user.click(screen.getByRole("button", { name: "Lag på nytt" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Fortsett" }));
    await user.click(within(dialog).getByRole("button", { name: "Avbryt" }));
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(actions.regenerateMaterial).toHaveBeenCalledTimes(2);
    expect(toast).not.toHaveBeenCalled();
    await act(async () => resolve(STARTED));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(toast).toHaveBeenCalledTimes(1);
    // A confirmed start, not a cancel: focus goes to the heading.
    await waitFor(() => expect(document.activeElement?.tagName).toBe("H1"));
  });

  it("an error on «Fortsett» shows inline (role=alert) and the dialog stays open", async () => {
    const user = userEvent.setup();
    actions.regenerateMaterial
      .mockResolvedValueOnce(ASK(2))
      .mockResolvedValueOnce({ ok: false, error: "Studiemateriell lages allerede for dette dokumentet." });
    renderForm("nb");
    await user.click(radio("Sammendrag"));
    await user.click(screen.getByRole("button", { name: "Lag på nytt" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Fortsett" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Studiemateriell lages allerede for dette dokumentet.",
    );
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(toast).not.toHaveBeenCalled();
  });
});

describe("«Prøv igjen» after an edit conflict (job-progress)", () => {
  const conflicted = {
    id: JOB,
    status: "failed",
    steps_done: ["summaries"],
    planned_steps: ["summaries", "key_concepts", "flashcards", "quiz", "grounding"],
    failure_reason: REASON_EDIT_CONFLICT,
    failure_code: "edit_conflict",
    heartbeat_at: new Date().toISOString(),
    // Decision 2: an edit conflict never uses up a retry.
    retry_count: 3,
  };

  function renderProgress(
    job: typeof conflicted & { conflict_retry_count?: number } = conflicted,
  ) {
    return render(
      <main>
        <h1>uke7.pdf</h1>
        <JobProgress job={job} documentId={DOCUMENT} serverNow={Date.now()} />
      </main>,
    );
  }

  it("H1: at 4 confirmed conflict retries «Prøv igjen» is still offered", () => {
    renderProgress({ ...conflicted, conflict_retry_count: 4 });
    expect(screen.getByRole("button", { name: "Prøv igjen" })).toBeTruthy();
    expect(screen.queryByText(MESSAGE_CONFLICT_RETRY_LIMIT)).toBeNull();
  });

  it("H1: at 5 confirmed conflict retries there is no «Prøv igjen», the limit text instead", () => {
    renderProgress({ ...conflicted, conflict_retry_count: 5 });
    expect(screen.getByText(REASON_EDIT_CONFLICT)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Prøv igjen" })).toBeNull();
    expect(
      screen.getByText(
        "Materiellet ble redigert for mange ganger mens det ble laget på nytt. Bruk «Lag på nytt» for å starte en ny generering.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Du har prøvd denne genereringen 3 ganger/)).toBeNull();
  });

  it("V9: an error from the retry dialog's «Fortsett» shows inline (role=alert); the dialog stays open", async () => {
    const user = userEvent.setup();
    actions.retryGeneration
      .mockResolvedValueOnce(ASK(1))
      .mockResolvedValueOnce({ ok: false, error: MESSAGE_CONFLICT_RETRY_LIMIT });
    renderProgress();
    await user.click(screen.getByRole("button", { name: "Prøv igjen" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByRole("heading", {
        name: "Du har redigert 1 element som blir erstattet. Fortsette?",
      }),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Fortsett" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      MESSAGE_CONFLICT_RETRY_LIMIT,
    );
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(toast).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("shows the reason and «Prøv igjen» (even at retry_count 3); the dialog asks, «Fortsett» retries confirmed", async () => {
    const user = userEvent.setup();
    actions.retryGeneration.mockResolvedValueOnce(ASK(2)).mockResolvedValueOnce(STARTED);
    renderProgress();
    expect(screen.getByText(REASON_EDIT_CONFLICT)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Prøv igjen" }));
    expect(actions.retryGeneration).toHaveBeenCalledWith(JOB);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Du har redigert 2 elementer som blir erstattet. Fortsette?");
    await user.click(within(dialog).getByRole("button", { name: "Fortsett" }));
    expect(actions.retryGeneration).toHaveBeenLastCalledWith(JOB, true);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(toast).toHaveBeenCalledWith("Du kan gå videre, vi jobber i bakgrunnen.");
    expect(refresh).toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement?.tagName).toBe("H1"));
  });

  it("«Avbryt» returns focus to «Prøv igjen»; nothing retried", async () => {
    const user = userEvent.setup();
    actions.retryGeneration.mockResolvedValueOnce(ASK(1));
    renderProgress();
    const trigger = screen.getByRole("button", { name: "Prøv igjen" });
    await user.click(trigger);
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Avbryt" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(actions.retryGeneration).toHaveBeenCalledTimes(1);
  });

  it("a double click on «Fortsett» retries once", async () => {
    const user = userEvent.setup();
    let resolve: (value: StartResult) => void = () => {};
    actions.retryGeneration
      .mockResolvedValueOnce(ASK(4))
      .mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    renderProgress();
    await user.click(screen.getByRole("button", { name: "Prøv igjen" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.dblClick(within(dialog).getByRole("button", { name: "Fortsett" }));
    expect(actions.retryGeneration).toHaveBeenCalledTimes(2);
    await act(async () => resolve(STARTED));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("a retry the server starts directly (N = 0, or another failure) opens no dialog", async () => {
    const user = userEvent.setup();
    actions.retryGeneration.mockResolvedValueOnce(STARTED);
    renderProgress();
    await user.click(screen.getByRole("button", { name: "Prøv igjen" }));
    expect(actions.retryGeneration).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(toast).toHaveBeenCalledTimes(1);
  });
});
