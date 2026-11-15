// The verification badge state of one item (Story 2.5, UX-DR3, decision 6).
// Pure: no Supabase or Next.js imports, so components and tests can use it.

export type BadgeState = "checking" | "not_checked" | "verified" | "unverified";

export type ItemVerificationStatus = "pending" | "verified" | "unverified";

export const BADGE_TEXT: Record<BadgeState, string> = {
  checking: "Sjekkes",
  not_checked: "Ikke sjekket",
  verified: "Verifisert",
  unverified: "Ikke verifisert",
};

/** The muted line under "Ikke sjekket", only for an item that was edited. */
export const EDITED_BEFORE_CHECK = "Redigert før sjekken ble ferdig.";

/** The badge of one item and whether it shows the edited line. */
export type BadgeView = { state: BadgeState; editedLine: boolean };

/**
 * Decision 6. verified / unverified map directly, whatever edited_by_user
 * says. A pending item is "Sjekkes" while its job is queued or running, and
 * "Ikke sjekket" once the job has ended (completed, failed or stale). Only
 * then, and only when the item was actually edited, does the badge show
 * "Redigert før sjekken ble ferdig."; a pending item of a pre-2.5 job, a job
 * that failed before grounding or a language-gated job gets no such line.
 */
export function badgeStateFor(
  status: ItemVerificationStatus,
  jobEnded: boolean,
  editedByUser: boolean,
): BadgeView {
  if (status === "verified" || status === "unverified") {
    return { state: status, editedLine: false };
  }
  if (!jobEnded) return { state: "checking", editedLine: false };
  return { state: "not_checked", editedLine: editedByUser };
}
