import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FlashcardList } from "@/features/generation/components/flashcard-list";
import type { FlashcardView } from "@/features/generation/queries";
import { BADGE_TEXT, EDITED_BEFORE_CHECK, type BadgeState } from "@/features/material";
import {
  BADGE_COLORS,
  BADGE_ICONS,
  BADGE_VARIANTS,
  VerificationBadge,
} from "@/features/material/components/verification-badge";
import {
  UNVERIFIED_CARD_BORDER,
  UnverifiedReason,
  itemCardClass,
} from "@/features/material/components/unverified-reason";
import { AlertTriangle, CheckCircle2, CircleDashed, Clock } from "lucide-react";

// The verification display (features/material, Story 2.5, UX-DR3, UX-DR4;
// review pass 1, V5): the icon/colour maps, the card border and a static
// render of the badge, the reason and a flashcard list. No DOM: server
// rendering to HTML in the node test environment.

const STATES: BadgeState[] = ["checking", "not_checked", "verified", "unverified"];

describe("badge maps", () => {
  it("one icon per state: Clock, CircleDashed, CheckCircle2, AlertTriangle", () => {
    expect(BADGE_ICONS).toEqual({
      checking: Clock,
      not_checked: CircleDashed,
      verified: CheckCircle2,
      unverified: AlertTriangle,
    });
  });

  it("never the destructive variant or a red colour", () => {
    for (const state of STATES) {
      expect(BADGE_VARIANTS[state]).not.toBe("destructive");
      expect(BADGE_COLORS[state]).not.toMatch(/destructive|red/);
    }
  });

  it("the verification green (status-verified) only on Verifisert; amber only on Ikke verifisert", () => {
    for (const state of STATES) {
      expect(BADGE_COLORS[state].includes("status-verified"), state).toBe(state === "verified");
      expect(BADGE_COLORS[state].includes("status-unverified"), state).toBe(state === "unverified");
    }
    expect(UNVERIFIED_CARD_BORDER).not.toMatch(/status-verified/);
  });
});

describe("itemCardClass", () => {
  it("the amber left border only when unverified", () => {
    expect(itemCardClass(true)).toContain("border-l-4");
    expect(itemCardClass(true)).toContain("border-l-status-unverified-border");
    expect(itemCardClass(false)).not.toContain("border-l-4");
    expect(itemCardClass(false)).toContain("rounded-lg border");
    expect(itemCardClass(false, "p-3")).toContain("p-3");
  });
});

describe("VerificationBadge (static render)", () => {
  const render = (status: "pending" | "verified" | "unverified", jobEnded: boolean, editedByUser: boolean) =>
    renderToStaticMarkup(createElement(VerificationBadge, { status, jobEnded, editedByUser }));

  it("icon and text together, lang nb, the icon hidden from screen readers", () => {
    const cases = [
      { html: render("pending", false, false), text: BADGE_TEXT.checking, icon: "lucide-clock" },
      { html: render("pending", true, false), text: BADGE_TEXT.not_checked, icon: "lucide-circle-dashed" },
      { html: render("verified", true, false), text: BADGE_TEXT.verified, icon: "lucide-circle-check" },
      { html: render("unverified", true, false), text: BADGE_TEXT.unverified, icon: "lucide-triangle-alert" },
    ];
    for (const { html, text, icon } of cases) {
      expect(html).toContain(text);
      expect(html).toContain('lang="nb"');
      expect(html).toContain('aria-hidden="true"');
      expect(html).toMatch(new RegExp(icon));
      expect(html).not.toMatch(/destructive/);
    }
    expect(cases[2].html).toContain("text-status-verified");
    for (const index of [0, 1, 3]) expect(cases[index].html).not.toContain("status-verified");
  });

  it("the edited line only for a not-checked item that was actually edited", () => {
    expect(render("pending", true, true)).toContain(EDITED_BEFORE_CHECK);
    expect(render("pending", true, false)).not.toContain(EDITED_BEFORE_CHECK);
    expect(render("pending", false, true)).not.toContain(EDITED_BEFORE_CHECK);
    expect(render("verified", true, true)).not.toContain(EDITED_BEFORE_CHECK);
  });
});

describe("UnverifiedReason (static render)", () => {
  it("the reason as text in amber with an AlertTriangle, in the given language", () => {
    const html = renderToStaticMarkup(
      createElement(UnverifiedReason, {
        reason: "Innholdet samsvarer ikke tydelig med teksten på side 2.",
        lang: "nb",
      }),
    );
    expect(html).toContain("Innholdet samsvarer ikke tydelig med teksten på side 2.");
    expect(html).toContain('lang="nb"');
    expect(html).toContain("text-sm");
    expect(html).toContain("text-status-unverified");
    expect(html).toMatch(/lucide-triangle-alert/);
    expect(html).not.toMatch(/destructive/);
  });
});

describe("FlashcardList (static render)", () => {
  const card = (over: Partial<FlashcardView>): FlashcardView => ({
    id: "c1",
    front: "Forside",
    back: "Bakside",
    sourcePages: [2],
    lang: "nb",
    verificationStatus: "verified",
    unverifiedReason: null,
    editedByUser: false,
    jobEnded: true,
    ...over,
  });
  const render = (cards: FlashcardView[]) => renderToStaticMarkup(createElement(FlashcardList, { cards }));

  it("unverified: amber left border and the reason under the content", () => {
    const html = render([
      card({
        verificationStatus: "unverified",
        unverifiedReason: "Innholdet samsvarer ikke tydelig med teksten på side 2.",
      }),
    ]);
    expect(html).toContain("border-l-4");
    expect(html).toContain("Ikke verifisert");
    expect(html).toContain("Innholdet samsvarer ikke tydelig med teksten på side 2.");
  });

  it("verified: no left border, no reason", () => {
    const html = render([card({})]);
    expect(html).not.toContain("border-l-4");
    expect(html).toContain("Verifisert");
    expect(html).not.toContain("Innholdet samsvarer");
  });

  it("unverified without a stored reason: the border and badge, no empty reason line", () => {
    // Grounding always writes a reason for unverified; this pins what a
    // missing one would look like.
    const html = render([card({ verificationStatus: "unverified", unverifiedReason: null })]);
    expect(html).toContain("border-l-4");
    expect(html).toContain("Ikke verifisert");
    expect(html.match(/lucide-triangle-alert/g)).toHaveLength(1); // the badge's icon only
  });
});
