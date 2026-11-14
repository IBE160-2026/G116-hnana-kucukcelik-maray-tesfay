import { describe, expect, it } from "vitest";
import {
  GENERATION_STEPS,
  STEP_LABELS,
  STEP_STATE_TEXT,
  announcementFor,
  canRetry,
  effectiveNow,
  parseJobPayload,
  pickNewerRow,
  shouldRefreshOnEnd,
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
  over: { failure_reason?: string | null; heartbeat_at?: string } = {},
) {
  return { status, steps_done, failure_reason: null, heartbeat_at: at(1), ...over };
}

describe("GENERATION_STEPS", () => {
  it("holds only summaries for now, with the Norwegian labels", () => {
    expect(GENERATION_STEPS).toEqual(["summaries"]);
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
});

describe("parseJobPayload retry_count", () => {
  const base = { status: "failed", steps_done: [], heartbeat_at: "2026-11-13T12:00:00Z", failure_reason: "x" };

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
    failure_reason: null,
    heartbeat_at: at(0),
  };

  it("returns the row fields of a valid payload", () => {
    expect(parseJobPayload(valid)).toEqual({
      status: "running",
      steps_done: ["summaries"],
      failure_reason: null,
      heartbeat_at: at(0),
      retry_count: 0,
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
