// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EDITED_BEFORE_CHECK } from "@/features/material/badge-state";
import { EditedByYou } from "@/features/material/components/edited-by-you";
import { VerificationBadge } from "@/features/material/components/verification-badge";
import type { ItemVerificationStatus } from "@/features/material";

// Story 4.1 (human decision 2026-11-25): "Redigert av deg" is hidden when the
// badge already shows "Redigert før sjekken ble ferdig." (pending item whose
// job ended); every other edited state shows it, an unedited item never.

afterEach(cleanup);

function renderBoth(status: ItemVerificationStatus, jobEnded: boolean, editedByUser: boolean) {
  render(
    <div>
      <VerificationBadge status={status} jobEnded={jobEnded} editedByUser={editedByUser} />
      <EditedByYou status={status} jobEnded={jobEnded} editedByUser={editedByUser} />
    </div>,
  );
  return {
    editedByYou: screen.queryByText("Redigert av deg"),
    editedBeforeCheck: screen.queryByText(EDITED_BEFORE_CHECK),
  };
}

describe("EditedByYou next to the VerificationBadge", () => {
  it("pending + job ended + edited: only «Redigert før sjekken ble ferdig.»", () => {
    const shown = renderBoth("pending", true, true);
    expect(shown.editedBeforeCheck).not.toBeNull();
    expect(shown.editedByYou).toBeNull();
  });

  it.each([
    ["verified", true],
    ["verified", false],
    ["unverified", true],
    ["pending", false],
  ] as [ItemVerificationStatus, boolean][])("%s (job ended %s) + edited: «Redigert av deg», never both lines", (status, jobEnded) => {
    const shown = renderBoth(status, jobEnded, true);
    expect(shown.editedByYou).not.toBeNull();
    expect(shown.editedBeforeCheck).toBeNull();
  });

  it.each([
    ["verified", true],
    ["unverified", true],
    ["pending", true],
    ["pending", false],
  ] as [ItemVerificationStatus, boolean][])("%s (job ended %s), not edited: no «Redigert av deg»", (status, jobEnded) => {
    expect(renderBoth(status, jobEnded, false).editedByYou).toBeNull();
  });
});
