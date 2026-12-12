import { describe, expect, it } from "vitest";
import {
  GENERATION_STEPS,
  STEP_LABELS,
  STEP_ROUTES,
  STEP_STATE_TEXT,
  STATUS_TEXT,
  announcementFor,
  canRetry,
  completionFollowUp,
  completionText,
  effectiveNow,
  orderedSteps,
  parseJobPayload,
  retryLimitText,
  groundingJustDone,
  pickNewerRow,
  refreshAfter,
  shouldRefreshOnEnd,
  statusLineText,
  stepHref,
  stepStates,
} from "@/features/generation/steps";
import { REASON_STALE, REASON_TIME_BUDGET } from "@/features/generation/messages";

// stepStates and announcementFor (features/generation/steps.ts), the pure
// logic behind the Document page's step list and its live region (Story 2.2).

const NOW = new Date("2026-11-13T10:00:00.000Z");
const at = (minutesAgo: number) =>
  new Date(NOW.getTime() - minutesAgo * 60_000).toISOString();

function job(
  status: string,
  steps_done: string[] = [],
  over: {
    failure_reason?: string | null;
    heartbeat_at?: string;
    planned_steps?: string[];
  } = {},
) {
  // A Story 2.1/2.2 job planned summaries only (the migration backfill).
  return {
    status,
    steps_done,
    planned_steps: ["summaries"],
    failure_reason: null,
    heartbeat_at: at(1),
    ...over,
  };
}

describe("GENERATION_STEPS", () => {
  it("plans summaries, key_concepts, flashcards, quiz and grounding (Story 2.5), with the Norwegian labels", () => {
    expect(GENERATION_STEPS).toEqual(["summaries", "key_concepts", "flashcards", "quiz", "grounding"]);
    // Now the whole canonical order.
    expect(orderedSteps(GENERATION_STEPS)).toEqual([...GENERATION_STEPS]);
    expect(STEP_LABELS).toEqual({
      summaries: "Sammendrag",
      key_concepts: "Nøkkelbegreper",
      flashcards: "Flashcards",
      quiz: "Quiz",
      grounding: "Kvalitetssjekk",
    });
    expect(STEP_STATE_TEXT).toEqual({
      done: "ferdig",
      active: "pågår",
      queued: "I kø",
      waiting: "venter",
    });
  });
});

describe("stepStates", () => {
  it("queued: steps not done are I kø", () => {
    expect(stepStates(job("queued"), NOW)).toEqual({
      status: "queued",
      stale: false,
      failureReason: null,
      steps: [{ step: "summaries", label: "Sammendrag", state: "queued" }],
    });
  });

  it("queued after a retry: done steps stay ferdig", () => {
    expect(stepStates(job("queued", ["summaries"]), NOW).steps[0].state).toBe("done");
  });

  it("running: the first step not done is pågår", () => {
    expect(stepStates(job("running"), NOW)).toMatchObject({
      status: "running",
      steps: [{ step: "summaries", state: "active" }],
    });
  });

  it("completed: every step in steps_done is ferdig", () => {
    expect(stepStates(job("completed", ["summaries"]), NOW)).toMatchObject({
      status: "completed",
      failureReason: null,
      steps: [{ state: "done" }],
    });
  });

  it("failed: the reason, steps not done venter", () => {
    expect(
      stepStates(job("failed", [], { failure_reason: "KI-tjenesten er opptatt." }), NOW),
    ).toEqual({
      status: "failed",
      stale: false,
      failureReason: "KI-tjenesten er opptatt.",
      steps: [{ step: "summaries", label: "Sammendrag", state: "waiting" }],
    });
  });

  it("stale (heartbeat 7 min old): failed with tidsgrense – prøv igjen", () => {
    for (const status of ["queued", "running"]) {
      expect(stepStates(job(status, [], { heartbeat_at: at(7) }), NOW)).toEqual({
        status: "failed",
        stale: true,
        failureReason: "tidsgrense – prøv igjen",
        steps: [{ step: "summaries", label: "Sammendrag", state: "waiting" }],
      });
    }
    expect(REASON_STALE).toBe(REASON_TIME_BUDGET);
  });

  it("a running job 5 min since its heartbeat is not stale", () => {
    expect(stepStates(job("running", [], { heartbeat_at: at(5) }), NOW).status).toBe(
      "running",
    );
  });

  it("an unknown status is shown as failed", () => {
    expect(stepStates(job("done"), NOW).status).toBe("failed");
  });
});

describe("announcementFor", () => {
  const view = (...args: Parameters<typeof job>) => stepStates(job(...args), NOW);

  it("nothing for an unchanged view or queued → running", () => {
    expect(announcementFor(view("running"), view("running"))).toBeNull();
    expect(announcementFor(view("queued"), view("running"))).toBeNull();
  });

  it("a newly finished step", () => {
    expect(announcementFor(view("running"), view("running", ["summaries"]))).toBe(
      "Sammendrag er ferdig.",
    );
  });

  it("the step and the end together, once", () => {
    expect(announcementFor(view("running"), view("completed", ["summaries"]))).toBe(
      "Sammendrag er ferdig. Studiemateriellet er klart.",
    );
    expect(
      announcementFor(view("completed", ["summaries"]), view("completed", ["summaries"])),
    ).toBeNull();
  });

  it("a failure with its reason", () => {
    expect(
      announcementFor(view("running"), view("failed", [], { failure_reason: "Noe gikk galt." })),
    ).toBe("Genereringen feilet: Noe gikk galt.");
    expect(
      announcementFor(view("running"), view("running", [], { heartbeat_at: at(7) })),
    ).toBe("Genereringen feilet: tidsgrense – prøv igjen");
  });

  it("a retry (failed → queued) announces nothing", () => {
    expect(
      announcementFor(
        view("failed", ["summaries"], { failure_reason: "x" }),
        view("queued", ["summaries"]),
      ),
    ).toBeNull();
  });
});

describe("canRetry (max 3 retries per job)", () => {
  it("allows 0, 1 and 2 earlier retries and a missing counter", () => {
    expect(canRetry({ retry_count: 0 })).toBe(true);
    expect(canRetry({ retry_count: 2 })).toBe(true);
    expect(canRetry({})).toBe(true);
  });

  it("refuses once the job has been retried 3 times", () => {
    expect(canRetry({ retry_count: 3 })).toBe(false);
  });

  it("Story 2.3: a failed time-budget stop stays retryable at retry_count 3", () => {
    expect(canRetry({ status: "failed", failure_code: "time_budget", retry_count: 3 })).toBe(true);
  });

  it("Story 2.3: any other code (or a non-failed row) at 3 is refused", () => {
    for (const failure_code of ["error", "stale", null]) {
      expect(canRetry({ status: "failed", failure_code, retry_count: 3 })).toBe(false);
    }
    // A stale running job is not a time-budget stop.
    expect(canRetry({ status: "running", failure_code: "time_budget", retry_count: 3 })).toBe(
      false,
    );
    expect(canRetry({ status: "failed", failure_code: "error", retry_count: 2 })).toBe(true);
  });
});

describe("parseJobPayload failure_code (Story 2.3)", () => {
  const base = { status: "failed", steps_done: [], planned_steps: ["summaries"], heartbeat_at: "2026-11-13T12:00:00Z", failure_reason: "x" };

  it("keeps a string failure_code; anything else is null", () => {
    expect(parseJobPayload({ ...base, failure_code: "time_budget" })?.failure_code).toBe(
      "time_budget",
    );
    expect(parseJobPayload(base)?.failure_code).toBeNull();
    expect(parseJobPayload({ ...base, failure_code: 1 })?.failure_code).toBeNull();
  });

  it("a time-budget payload at the limit keeps Prøv igjen", () => {
    const row = parseJobPayload({ ...base, failure_code: "time_budget", retry_count: 3 });
    expect(row && canRetry(row)).toBe(true);
  });
});

describe("parseJobPayload retry_count", () => {
  const base = { status: "failed", steps_done: [], planned_steps: ["summaries"], heartbeat_at: "2026-11-13T12:00:00Z", failure_reason: "x" };

  it("keeps a numeric retry_count", () => {
    expect(parseJobPayload({ ...base, retry_count: 3 })?.retry_count).toBe(3);
  });

  it("treats a missing or non-numeric retry_count as 0", () => {
    expect(parseJobPayload(base)?.retry_count).toBe(0);
    expect(parseJobPayload({ ...base, retry_count: "3" })?.retry_count).toBe(0);
  });
});

describe("parseJobPayload", () => {
  const valid = {
    id: "x",
    status: "running",
    steps_done: ["summaries"],
    planned_steps: ["summaries", "key_concepts", "flashcards"],
    failure_reason: null,
    heartbeat_at: at(0),
  };

  it("returns the row fields of a valid payload", () => {
    expect(parseJobPayload(valid)).toEqual({
      status: "running",
      steps_done: ["summaries"],
      planned_steps: ["summaries", "key_concepts", "flashcards"],
      failure_reason: null,
      heartbeat_at: at(0),
      retry_count: 0,
      failure_code: null,
      conflict_retry_count: 0,
    });
    expect(parseJobPayload({ ...valid, failure_reason: "Feil" })?.failure_reason).toBe("Feil");
    expect(parseJobPayload({ ...valid, failure_reason: undefined })?.failure_reason).toBeNull();
  });

  it("null unless status string, steps_done array and heartbeat_at string", () => {
    expect(parseJobPayload(null)).toBeNull();
    expect(parseJobPayload(undefined)).toBeNull();
    expect(parseJobPayload("running")).toBeNull();
    expect(parseJobPayload({})).toBeNull();
    expect(parseJobPayload({ ...valid, status: 1 })).toBeNull();
    expect(parseJobPayload({ ...valid, steps_done: "summaries" })).toBeNull();
    expect(parseJobPayload({ ...valid, steps_done: [1] })).toBeNull();
    expect(parseJobPayload({ ...valid, heartbeat_at: null })).toBeNull();
  });

  it("null without a planned_steps string array (Story 2.3)", () => {
    expect(parseJobPayload({ ...valid, planned_steps: undefined })).toBeNull();
    expect(parseJobPayload({ ...valid, planned_steps: "summaries" })).toBeNull();
    expect(parseJobPayload({ ...valid, planned_steps: [1] })).toBeNull();
  });
});

describe("planned steps (Story 2.3)", () => {
  const ALL = ["summaries", "key_concepts", "flashcards"];

  it("a new job lists its three planned steps in order", () => {
    expect(
      stepStates(job("running", ["summaries"], { planned_steps: ALL }), NOW).steps,
    ).toEqual([
      { step: "summaries", label: "Sammendrag", state: "done" },
      { step: "key_concepts", label: "Nøkkelbegreper", state: "active" },
      { step: "flashcards", label: "Flashcards", state: "waiting" },
    ]);
  });

  it("an old completed job shows only Sammendrag — ferdig, nothing venter", () => {
    const view = stepStates(job("completed", ["summaries"]), NOW);
    expect(view.steps).toEqual([{ step: "summaries", label: "Sammendrag", state: "done" }]);
    expect(view.steps.some((s) => s.state === "waiting")).toBe(false);
  });

  it("planned steps follow the canonical AD-6 order; unknown names are dropped", () => {
    expect(orderedSteps(["flashcards", "summaries", "nonsense", "key_concepts"])).toEqual(ALL);
    expect(orderedSteps(["grounding", "quiz", "summaries"])).toEqual([
      "summaries",
      "quiz",
      "grounding",
    ]);
    expect(orderedSteps([])).toEqual([]);
  });

  it("a time-budget stop: done steps ferdig, the rest venter", () => {
    const view = stepStates(
      job("failed", ["summaries"], {
        planned_steps: ALL,
        failure_reason: REASON_TIME_BUDGET,
      }),
      NOW,
    );
    expect(view.failureReason).toBe("tidsgrense – prøv igjen");
    expect(view.steps.map((s) => s.state)).toEqual(["done", "waiting", "waiting"]);
  });

  it("each finished kind's announcement uses its label", () => {
    const before = stepStates(job("running", ["summaries"], { planned_steps: ALL }), NOW);
    const after = stepStates(
      job("completed", ["summaries", "key_concepts", "flashcards"], { planned_steps: ALL }),
      NOW,
    );
    expect(announcementFor(before, after)).toBe(
      "Nøkkelbegreper er ferdig. Flashcards er ferdig. Studiemateriellet er klart.",
    );
  });

  it("Åpne links: one route per material kind", () => {
    expect(STEP_ROUTES).toEqual({
      summaries: "sammendrag",
      key_concepts: "nokkelbegreper",
      flashcards: "flashcards",
    });
    expect(stepHref("doc-1", "summaries")).toBe("/documents/doc-1/sammendrag");
    expect(stepHref("doc-1", "key_concepts")).toBe("/documents/doc-1/nokkelbegreper");
    expect(stepHref("doc-1", "flashcards")).toBe("/documents/doc-1/flashcards");
    // Kinds of later stories have no page yet.
    expect(stepHref("doc-1", "quiz")).toBeNull();
    expect(stepHref("doc-1", "grounding")).toBeNull();
  });
});

describe("quiz step (Story 2.4)", () => {
  const OLD = ["summaries", "key_concepts", "flashcards"];
  const NEW = ["summaries", "key_concepts", "flashcards", "quiz"];
  const COUNTS = { flashcards: 20, questions: 15 };

  it("a new job lists four steps; quiz is pågår after flashcards", () => {
    expect(
      stepStates(job("running", OLD, { planned_steps: NEW }), NOW).steps,
    ).toEqual([
      { step: "summaries", label: "Sammendrag", state: "done" },
      { step: "key_concepts", label: "Nøkkelbegreper", state: "done" },
      { step: "flashcards", label: "Flashcards", state: "done" },
      { step: "quiz", label: "Quiz", state: "active" },
    ]);
  });

  it("a pre-2.4 job (no quiz planned) shows no quiz step, nothing venter", () => {
    const view = stepStates(job("completed", OLD, { planned_steps: OLD }), NOW);
    expect(view.steps.map((s) => s.step)).toEqual(OLD);
    expect(view.steps.some((s) => s.state === "waiting")).toBe(false);
  });

  it("quiz has no route: no Åpne link (decision 2)", () => {
    expect(STEP_ROUTES.quiz).toBeUndefined();
    expect(stepHref("doc-1", "quiz")).toBeNull();
  });

  it("completionText: counts only when quiz is planned and counts are known", () => {
    expect(completionText(NEW, COUNTS)).toBe("Ferdig! Du har 20 kort og 15 spørsmål klare.");
    expect(completionText(NEW, null)).toBe("Studiemateriellet er klart.");
    expect(completionText(OLD, COUNTS)).toBe("Studiemateriellet er klart.");
    expect(completionText(OLD, null)).toBe("Studiemateriellet er klart.");
  });

  it("the completion announcement uses the given completion text", () => {
    const before = stepStates(job("running", OLD, { planned_steps: NEW }), NOW);
    const after = stepStates(job("completed", NEW, { planned_steps: NEW }), NOW);
    expect(announcementFor(before, after, completionText(NEW, COUNTS))).toBe(
      "Quiz er ferdig. Ferdig! Du har 20 kort og 15 spørsmål klare.",
    );
    // Counts not known yet on the client: the generic text, never guessed counts.
    expect(announcementFor(before, after, completionText(NEW, null))).toBe(
      "Quiz er ferdig. Studiemateriellet er klart.",
    );
    // Default stays the generic text (pre-2.4 jobs).
    expect(announcementFor(before, after)).toBe("Quiz er ferdig. Studiemateriellet er klart.");
  });

  it("no completion text when the job did not complete", () => {
    const before = stepStates(job("running", OLD, { planned_steps: NEW }), NOW);
    const failed = stepStates(
      job("failed", OLD, { planned_steps: NEW, failure_reason: "Feil" }),
      NOW,
    );
    expect(announcementFor(before, failed, completionText(NEW, COUNTS))).toBe(
      "Genereringen feilet: Feil",
    );
  });

  it("statusLineText: the visible line of a completed job is completionText", () => {
    expect(statusLineText("completed", NEW, COUNTS)).toBe(completionText(NEW, COUNTS));
    expect(statusLineText("completed", NEW, COUNTS)).toBe(
      "Ferdig! Du har 20 kort og 15 spørsmål klare.",
    );
    expect(statusLineText("completed", NEW, null)).toBe("Studiemateriellet er klart.");
    expect(statusLineText("completed", OLD, COUNTS)).toBe("Studiemateriellet er klart.");
    expect(statusLineText("running", NEW, COUNTS)).toBe(STATUS_TEXT.running);
    expect(statusLineText("queued", NEW, null)).toBe(STATUS_TEXT.queued);
    expect(statusLineText("failed", NEW, COUNTS)).toBe(STATUS_TEXT.failed);
  });

  // The follow-up announcement as JobProgress drives it: on the render where
  // the status flips to completed it records the completion text it
  // announced; on every render it asks completionFollowUp and records what
  // it announces. Returns the follow-up announcements only.
  function followUps(
    planned: string[],
    renders: { status: "queued" | "running" | "completed" | "failed"; counts: typeof COUNTS | null }[],
  ): string[] {
    const said: string[] = [];
    let announced: string | null = null;
    let before = renders[0].status;
    for (const { status, counts } of renders) {
      if (before !== "completed" && status === "completed") {
        announced = completionText(planned, counts);
      }
      before = status;
      const text = completionFollowUp(announced, status, planned, counts);
      if (text) {
        announced = text;
        said.push(text);
      }
    }
    return said;
  }

  it("completionFollowUp: counts arriving after the completion flip are announced once", () => {
    expect(
      followUps(NEW, [
        { status: "running", counts: null },
        { status: "completed", counts: null },
        { status: "completed", counts: COUNTS },
        // Repeated renders (and refreshes with the same counts): nothing more.
        { status: "completed", counts: COUNTS },
        { status: "completed", counts: { ...COUNTS } },
      ]),
    ).toEqual(["Ferdig! Du har 20 kort og 15 spørsmål klare."]);
    // Directly: once announced, the same sentence is not returned again.
    const sentence = completionText(NEW, COUNTS);
    expect(completionFollowUp("Studiemateriellet er klart.", "completed", NEW, COUNTS)).toBe(
      sentence,
    );
    expect(completionFollowUp(sentence, "completed", NEW, COUNTS)).toBeNull();
  });

  it("completionFollowUp: nothing on a page that loaded with the job completed", () => {
    expect(
      followUps(NEW, [
        { status: "completed", counts: COUNTS },
        { status: "completed", counts: COUNTS },
      ]),
    ).toEqual([]);
    expect(completionFollowUp(null, "completed", NEW, COUNTS)).toBeNull();
  });

  it("completionFollowUp: nothing while the counts are null", () => {
    expect(
      followUps(NEW, [
        { status: "running", counts: null },
        { status: "completed", counts: null },
        { status: "completed", counts: null },
      ]),
    ).toEqual([]);
    // Not even after a count sentence was announced and a later read failed.
    expect(
      completionFollowUp(completionText(NEW, COUNTS), "completed", NEW, null),
    ).toBeNull();
  });

  it("completionFollowUp: nothing for a job without quiz planned", () => {
    expect(
      followUps(OLD, [
        { status: "running", counts: null },
        { status: "completed", counts: null },
        { status: "completed", counts: COUNTS },
      ]),
    ).toEqual([]);
    expect(completionFollowUp("Studiemateriellet er klart.", "completed", OLD, COUNTS)).toBeNull();
  });

  it("completionFollowUp: nothing unless the job is completed", () => {
    expect(completionFollowUp("Studiemateriellet er klart.", "failed", NEW, COUNTS)).toBeNull();
    expect(completionFollowUp("Studiemateriellet er klart.", "running", NEW, COUNTS)).toBeNull();
  });
});

describe("grounding step (Story 2.5)", () => {
  const PRE = ["summaries", "key_concepts", "flashcards", "quiz"];
  const ALL = [...PRE, "grounding"];
  const COUNTS = { flashcards: 30, questions: 12 };
  const GROUNDED = { unverified: 3 };

  it("a new job lists five steps; Kvalitetssjekk is pågår after quiz, then ferdig", () => {
    expect(stepStates(job("running", PRE, { planned_steps: ALL }), NOW).steps.at(-1)).toEqual({
      step: "grounding",
      label: "Kvalitetssjekk",
      state: "active",
    });
    expect(stepStates(job("completed", ALL, { planned_steps: ALL }), NOW).steps.at(-1)).toEqual({
      step: "grounding",
      label: "Kvalitetssjekk",
      state: "done",
    });
    // No material page of its own.
    expect(stepHref("doc-1", "grounding")).toBeNull();
  });

  it("a pre-2.5 job (no grounding planned) shows no Kvalitetssjekk step", () => {
    const view = stepStates(job("completed", PRE, { planned_steps: PRE }), NOW);
    expect(view.steps.map((s) => s.step)).toEqual(PRE);
  });

  it("completionText: one combined sentence with the unverified count", () => {
    expect(completionText(ALL, COUNTS, GROUNDED)).toBe(
      "Ferdig! Du har 30 kort og 12 spørsmål klare. 3 ikke verifisert.",
    );
    expect(completionText(ALL, null, GROUNDED)).toBe("Studiemateriellet er klart. 3 ikke verifisert.");
    expect(completionText(["summaries", "grounding"], COUNTS, GROUNDED)).toBe(
      "Studiemateriellet er klart. 3 ikke verifisert.",
    );
    // Zero unverified: the unverified part is left out (review pass 1, B6/E6).
    expect(completionText(ALL, COUNTS, { unverified: 0 })).toBe(
      "Ferdig! Du har 30 kort og 12 spørsmål klare.",
    );
    expect(completionText(ALL, null, { unverified: 0 })).toBe("Studiemateriellet er klart.");
    expect(completionText(ALL, COUNTS, { unverified: 1 })).toBe(
      "Ferdig! Du har 30 kort og 12 spørsmål klare. 1 ikke verifisert.",
    );
    // Not known (failed read) or skipped by the language gate: no count.
    expect(completionText(ALL, COUNTS, null)).toBe("Ferdig! Du har 30 kort og 12 spørsmål klare.");
    expect(completionText(ALL, COUNTS)).toBe("Ferdig! Du har 30 kort og 12 spørsmål klare.");
    // A pre-2.5 job never gets it, even with a summary.
    expect(completionText(PRE, COUNTS, GROUNDED)).toBe(
      "Ferdig! Du har 30 kort og 12 spørsmål klare.",
    );
    expect(statusLineText("completed", ALL, COUNTS, GROUNDED)).toBe(
      "Ferdig! Du har 30 kort og 12 spørsmål klare. 3 ikke verifisert.",
    );
    expect(statusLineText("running", ALL, COUNTS, GROUNDED)).toBe(STATUS_TEXT.running);
  });

  it("the completion announcement is the one combined sentence", () => {
    const before = stepStates(job("running", PRE, { planned_steps: ALL }), NOW);
    const after = stepStates(job("completed", ALL, { planned_steps: ALL }), NOW);
    // Grounding is the last planned step: no "Kvalitetssjekk er ferdig." of its own.
    expect(announcementFor(before, after, completionText(ALL, COUNTS, GROUNDED))).toBe(
      "Ferdig! Du har 30 kort og 12 spørsmål klare. 3 ikke verifisert.",
    );
  });

  // The page's sequence (job-progress.tsx): announcementFor on every view
  // change, the announced completion recorded, completionFollowUp once the
  // refresh delivers counts/summary. Returns everything announced.
  function simulate(
    events: { done: string[]; status: string; counts: typeof COUNTS | null; grounding: typeof GROUNDED | null }[],
  ): string[] {
    const said: string[] = [];
    let announced: string | null = null;
    let before = stepStates(job("running", PRE, { planned_steps: ALL }), NOW);
    for (const event of events) {
      const after = stepStates(job(event.status, event.done, { planned_steps: ALL }), NOW);
      const completion = completionText(ALL, event.counts, event.grounding);
      const text = announcementFor(before, after, completion);
      if (text) said.push(text);
      if (before.status !== "completed" && after.status === "completed") announced = completion;
      const follow = completionFollowUp(announced, after.status, ALL, event.counts, event.grounding);
      if (follow) {
        announced = follow;
        said.push(follow);
      }
      before = after;
    }
    return said;
  }

  it("two updates (grounding done, then completed), summary read before the completion: one message", () => {
    expect(
      simulate([
        // steps_done gains grounding: nothing announced; the refresh reads counts + summary.
        { done: ALL, status: "running", counts: null, grounding: null },
        { done: ALL, status: "running", counts: COUNTS, grounding: GROUNDED },
        { done: ALL, status: "completed", counts: COUNTS, grounding: GROUNDED },
        // The end refresh brings the same values: nothing more.
        { done: ALL, status: "completed", counts: COUNTS, grounding: GROUNDED },
      ]),
    ).toEqual(["Ferdig! Du har 30 kort og 12 spørsmål klare. 3 ikke verifisert."]);
  });

  it("two updates, summary arriving only after the completion: the generic text, then the combined sentence once", () => {
    expect(
      simulate([
        { done: ALL, status: "running", counts: null, grounding: null },
        { done: ALL, status: "completed", counts: null, grounding: null },
        { done: ALL, status: "completed", counts: COUNTS, grounding: GROUNDED },
        { done: ALL, status: "completed", counts: COUNTS, grounding: GROUNDED },
      ]),
    ).toEqual([
      "Studiemateriellet er klart.",
      "Ferdig! Du har 30 kort og 12 spørsmål klare. 3 ikke verifisert.",
    ]);
  });

  it("two updates with zero unverified: one message without the unverified part", () => {
    expect(
      simulate([
        { done: ALL, status: "running", counts: COUNTS, grounding: { unverified: 0 } },
        { done: ALL, status: "completed", counts: COUNTS, grounding: { unverified: 0 } },
      ]),
    ).toEqual(["Ferdig! Du har 30 kort og 12 spørsmål klare."]);
  });

  it("grounding done, then the job fails: only the failure is announced", () => {
    const grounded = stepStates(job("running", ALL, { planned_steps: ALL }), NOW);
    const failed = stepStates(
      job("failed", ALL, { planned_steps: ALL, failure_reason: REASON_TIME_BUDGET }),
      NOW,
    );
    expect(announcementFor(grounded, failed)).toBe(`Genereringen feilet: ${REASON_TIME_BUDGET}`);
    // Earlier steps are still announced as before.
    const pre = stepStates(job("running", ["summaries"], { planned_steps: ALL }), NOW);
    const next = stepStates(job("running", ["summaries", "key_concepts"], { planned_steps: ALL }), NOW);
    expect(announcementFor(pre, next)).toBe("Nøkkelbegreper er ferdig.");
  });

  it("completionFollowUp: the combined sentence follows the generic text once", () => {
    const sentence = completionText(ALL, COUNTS, GROUNDED);
    expect(
      completionFollowUp("Studiemateriellet er klart.", "completed", ALL, COUNTS, GROUNDED),
    ).toBe(sentence);
    // After the counts alone were announced, the count sentence follows once.
    expect(
      completionFollowUp(completionText(ALL, COUNTS), "completed", ALL, COUNTS, GROUNDED),
    ).toBe(sentence);
    expect(completionFollowUp(sentence, "completed", ALL, COUNTS, GROUNDED)).toBeNull();
    // Only the unverified count known.
    expect(completionFollowUp("Studiemateriellet er klart.", "completed", ALL, null, GROUNDED)).toBe(
      "Studiemateriellet er klart. 3 ikke verifisert.",
    );
    // A page that loaded with the job completed, or nothing known: nothing.
    expect(completionFollowUp(null, "completed", ALL, COUNTS, GROUNDED)).toBeNull();
    expect(completionFollowUp("Studiemateriellet er klart.", "completed", ALL, null, null)).toBeNull();
    expect(completionFollowUp("Studiemateriellet er klart.", "running", ALL, COUNTS, GROUNDED)).toBeNull();
  });

  it("refreshAfter: once when grounding enters steps_done, once when the job ends", () => {
    const view = (status: string, done: string[]) =>
      stepStates(job(status, done, { planned_steps: ALL }), NOW);
    const running = view("running", PRE);
    const grounded = view("running", ALL);
    const completed = view("completed", ALL);
    expect(groundingJustDone(running, grounded)).toBe(true);
    expect(groundingJustDone(grounded, grounded)).toBe(false);
    expect(refreshAfter(running, grounded)).toBe("grounding");
    expect(refreshAfter(grounded, grounded)).toBeNull();
    expect(refreshAfter(grounded, completed)).toBe("end");
    // Both in one change: one refresh.
    expect(refreshAfter(running, completed)).toBe("end");
    // A step before grounding: no refresh.
    expect(refreshAfter(view("running", ["summaries"]), view("running", ["summaries", "key_concepts"]))).toBeNull();
    // Pre-2.5 jobs: unchanged (refresh only on end).
    const old = (status: string, done: string[]) =>
      stepStates(job(status, done, { planned_steps: PRE }), NOW);
    expect(refreshAfter(old("running", ["summaries"]), old("running", PRE))).toBeNull();
    expect(refreshAfter(old("running", PRE), old("completed", PRE))).toBe("end");
  });
});

describe("pickNewerRow", () => {
  const row = (heartbeat_at: string, status = "running") => ({ status, heartbeat_at });

  it("the candidate wins when newer or equal", () => {
    const current = row(at(2));
    const newer = row(at(1), "completed");
    expect(pickNewerRow(newer, current)).toBe(newer);
    const same = row(at(2), "completed");
    expect(pickNewerRow(same, current)).toBe(same);
  });

  it("an older candidate loses", () => {
    const current = row(at(1));
    expect(pickNewerRow(row(at(2), "queued"), current)).toBe(current);
  });

  it("an unparseable current heartbeat loses; an unparseable candidate loses", () => {
    const candidate = row(at(1));
    expect(pickNewerRow(candidate, row("nonsense"))).toBe(candidate);
    const current = row(at(1));
    expect(pickNewerRow(row("nonsense"), current)).toBe(current);
  });
});

describe("shouldRefreshOnEnd", () => {
  const view = (...args: Parameters<typeof job>) => stepStates(job(...args), NOW);

  it("refreshes when the job reaches completed or failed", () => {
    expect(shouldRefreshOnEnd(view("running"), view("completed", ["summaries"]))).toBe(true);
    expect(shouldRefreshOnEnd(view("queued"), view("failed", [], { failure_reason: "x" }))).toBe(
      true,
    );
  });

  it("not for an unchanged status, a running job or a local stale view", () => {
    expect(shouldRefreshOnEnd(view("completed"), view("completed"))).toBe(false);
    expect(shouldRefreshOnEnd(view("queued"), view("running"))).toBe(false);
    expect(
      shouldRefreshOnEnd(view("running"), view("running", [], { heartbeat_at: at(7) })),
    ).toBe(false);
  });
});

describe("effectiveNow", () => {
  it("adds the offset measured at mount to the browser clock", () => {
    // Server 5 s ahead of the browser at mount; 30 s later on the browser.
    expect(effectiveNow(105_000, 100_000, 130_000)).toBe(135_000);
    // Server behind the browser.
    expect(effectiveNow(90_000, 100_000, 100_000)).toBe(90_000);
  });
});

describe("Story 5.1: single-kind jobs and edit conflicts", () => {
  const COUNTS = { flashcards: 20, questions: 15 };

  it("completionText: the counts sentence only when the job planned both flashcards and quiz (decision 11)", () => {
    const full = ["summaries", "key_concepts", "flashcards", "quiz", "grounding"];
    expect(completionText(full, COUNTS)).toBe("Ferdig! Du har 20 kort og 15 spørsmål klare.");
    // A regenerated quiz would otherwise say "0 kort" (the job's own rows).
    expect(completionText(["quiz", "grounding"], { flashcards: 0, questions: 15 })).toBe(
      "Studiemateriellet er klart.",
    );
    expect(completionText(["flashcards", "grounding"], COUNTS)).toBe("Studiemateriellet er klart.");
    expect(completionText(["summaries", "grounding"], COUNTS)).toBe("Studiemateriellet er klart.");
  });

  it("completionText: a single-kind job still gets the unverified count", () => {
    expect(completionText(["quiz", "grounding"], COUNTS, { unverified: 2 })).toBe(
      "Studiemateriellet er klart. 2 ikke verifisert.",
    );
  });

  it("stepStates: a [kind, grounding] job lists exactly those two steps", () => {
    const view = stepStates(
      {
        status: "queued",
        steps_done: [],
        planned_steps: ["grounding", "flashcards"],
        failure_reason: null,
        heartbeat_at: new Date().toISOString(),
      },
      new Date(),
    );
    expect(view.steps.map((s) => s.label)).toEqual(["Flashcards", "Kvalitetssjekk"]);
  });

  it("canRetry: an edit conflict stays retryable at retry_count 3 (decision 2)", () => {
    expect(canRetry({ status: "failed", failure_code: "edit_conflict", retry_count: 3 })).toBe(true);
    expect(canRetry({ status: "running", failure_code: "edit_conflict", retry_count: 3 })).toBe(
      false,
    );
  });

  it("canRetry (review H1): an edit conflict is retryable at 4 confirmed conflict retries, not at 5", () => {
    const conflict = { status: "failed", failure_code: "edit_conflict" } as const;
    expect(canRetry({ ...conflict, conflict_retry_count: 0 })).toBe(true);
    expect(canRetry({ ...conflict, conflict_retry_count: 4 })).toBe(true);
    expect(canRetry({ ...conflict, conflict_retry_count: 4, retry_count: 3 })).toBe(true);
    expect(canRetry({ ...conflict, conflict_retry_count: 5 })).toBe(false);
    expect(canRetry({ ...conflict, conflict_retry_count: 5, retry_count: 0 })).toBe(false);
    expect(canRetry(conflict)).toBe(true);
  });

  it("canRetry (review H1): the conflict count does not touch the other limits", () => {
    // time_budget stays exempt; error follows the 3-retry limit only.
    expect(
      canRetry({ status: "failed", failure_code: "time_budget", retry_count: 3, conflict_retry_count: 5 }),
    ).toBe(true);
    expect(
      canRetry({ status: "failed", failure_code: "error", retry_count: 2, conflict_retry_count: 5 }),
    ).toBe(true);
    expect(
      canRetry({ status: "failed", failure_code: "error", retry_count: 3, conflict_retry_count: 0 }),
    ).toBe(false);
  });

  it("retryLimitText: the H1 text for an edit conflict, the 3-retry text otherwise", () => {
    expect(retryLimitText({ status: "failed", failure_code: "edit_conflict", conflict_retry_count: 5 })).toBe(
      "Materiellet ble redigert for mange ganger mens det ble laget på nytt. Bruk «Lag på nytt» for å starte en ny generering.",
    );
    expect(retryLimitText({ status: "failed", failure_code: "error", retry_count: 3 })).toBe(
      "Du har prøvd denne genereringen 3 ganger. Start en ny med «Lag studiemateriell».",
    );
  });

  it("parseJobPayload keeps a numeric conflict_retry_count; missing or non-numeric is 0", () => {
    const row = { status: "failed", steps_done: [], planned_steps: ["quiz"], heartbeat_at: at(0) };
    expect(parseJobPayload({ ...row, conflict_retry_count: 5 })?.conflict_retry_count).toBe(5);
    expect(parseJobPayload(row)?.conflict_retry_count).toBe(0);
    expect(parseJobPayload({ ...row, conflict_retry_count: "5" })?.conflict_retry_count).toBe(0);
  });
});
