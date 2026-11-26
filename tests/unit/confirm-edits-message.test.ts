import { describe, expect, it } from "vitest";
import { messageConfirmEdits } from "@/features/generation/messages";

// Spec 5.1 v2.2 section 5 (human decision 2026-11-26): the confirmation is
// inflected — "1 element", otherwise "N elementer".
describe("messageConfirmEdits", () => {
  it("singular for one edited item", () => {
    expect(messageConfirmEdits(1)).toBe("Du har redigert 1 element som blir erstattet. Fortsette?");
  });

  it.each([2, 7, 12])("plural for %i edited items", (n) => {
    expect(messageConfirmEdits(n)).toBe(`Du har redigert ${n} elementer som blir erstattet. Fortsette?`);
  });
});
