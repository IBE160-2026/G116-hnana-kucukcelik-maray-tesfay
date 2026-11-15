import { describe, expect, it } from "vitest";
import {
  BADGE_TEXT,
  EDITED_BEFORE_CHECK,
  badgeStateFor,
} from "@/features/material/badge-state";

// badgeStateFor (features/material/badge-state.ts, Story 2.5, UX-DR3,
// decision 6): the badge of one item from its verification_status, whether
// its job has ended and edited_by_user.

describe("badgeStateFor", () => {
  it("pending while the job is queued or running → Sjekkes (never the edited line)", () => {
    expect(badgeStateFor("pending", false, false)).toEqual({ state: "checking", editedLine: false });
    expect(badgeStateFor("pending", false, true)).toEqual({ state: "checking", editedLine: false });
  });

  it("pending, job ended, edited → Ikke sjekket with the edited line", () => {
    expect(badgeStateFor("pending", true, true)).toEqual({
      state: "not_checked",
      editedLine: true,
    });
  });

  it("pending, job ended, not edited (pre-2.5 job, failed before grounding, language gate) → Ikke sjekket without the edited line", () => {
    expect(badgeStateFor("pending", true, false)).toEqual({
      state: "not_checked",
      editedLine: false,
    });
  });

  it("verified and unverified map directly, whatever edited_by_user and the job say", () => {
    for (const jobEnded of [true, false]) {
      for (const edited of [true, false]) {
        expect(badgeStateFor("verified", jobEnded, edited)).toEqual({
          state: "verified",
          editedLine: false,
        });
        expect(badgeStateFor("unverified", jobEnded, edited)).toEqual({
          state: "unverified",
          editedLine: false,
        });
      }
    }
  });

  it("the Norwegian texts match UX-DR3", () => {
    expect(BADGE_TEXT).toEqual({
      checking: "Sjekkes",
      not_checked: "Ikke sjekket",
      verified: "Verifisert",
      unverified: "Ikke verifisert",
    });
    expect(EDITED_BEFORE_CHECK).toBe("Redigert før sjekken ble ferdig.");
  });
});
