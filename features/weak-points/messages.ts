// UI text and safe Norwegian messages for the Weak Point list and its panel
// (Story 3.4). Pure: no Supabase or Next.js imports, so the Server Action,
// the client components and the tests can all use it.

/**
 * The Course without Weak Points (Story 3.4 Standardvalg, I/O 1). Story 5.2
 * decision 13: shown once, next to the aria-disabled "Øv på svake punkter",
 * which it describes.
 */
export const EMPTY_WEAK_POINTS = "Ingen svake punkter akkurat nå. Bra jobba!";

/** "1 svakt punkt", "N svake punkter" (N ≥ 2). */
export function weakPointsHeading(count: number): string {
  return count === 1 ? "1 svakt punkt" : `${count} svake punkter`;
}

export const WEAK_POINTS_TEXT = {
  /** The button on each Weak Point (and on its copy next to the source page). */
  open: "Vis spørsmålet",
  /** The panel's title. */
  panelTitle: "Svakt punkt",
  close: "Lukk",
  loading: "Laster spørsmålet …",
  correctMark: "✓ Riktig svar",
  yourMark: "Ditt svar",
  /** Before the student's own short answer. */
  yourAnswer: "Svaret ditt",
  /** Before the AI's feedback on a short answer. */
  feedback: "Tilbakemelding",
  /** Before the verdict of the latest answer. */
  latestVerdict: "Siste svar:",
  login: "Logg inn på nytt",
} as const;

/** The verdict of the latest answer, as in the quiz (UX-DR14). */
export const WEAK_POINT_VERDICT_TEXT = {
  correct: "Riktig",
  partly_correct: "Delvis riktig",
  incorrect: "Feil",
} as const;

export type WeakPointVerdict = keyof typeof WEAK_POINT_VERDICT_TEXT;

export const MESSAGE_GENERIC = "Noe gikk galt. Prøv igjen.";
/** 28000, no user in the action, or the proxy refused the call: log in again. */
export const MESSAGE_SESSION_GONE = "Du er ikke lenger logget inn.";
/** P0002: not found, not the caller's, or never answered (one text for all three). */
export const MESSAGE_NOT_FOUND = "Fant ikke spørsmålet.";

/** The message for a failed weak_point_detail call, by SQLSTATE. */
export function detailErrorMessage(code: string | undefined): string {
  switch (code) {
    case "28000":
      return MESSAGE_SESSION_GONE;
    case "P0002":
      return MESSAGE_NOT_FOUND;
    default:
      return MESSAGE_GENERIC;
  }
}

/** A failure offers the login link (session gone) or only "Lukk". */
export function detailFailureKind(message: string): "login" | "close" {
  return message === MESSAGE_SESSION_GONE ? "login" : "close";
}
