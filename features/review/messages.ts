// UI text and safe Norwegian messages for the review (Story 3.1). Pure: no
// Supabase or Next.js imports, so the Server Action, the client component
// and the tests can all use it.

export const REVIEW_TITLE = "Repetisjon";

export const REVIEW_TEXT = {
  start: "Start repetisjon",
  reveal: "Vis baksiden",
  knew: "Kunne den",
  didNotKnow: "Kunne den ikke",
  exit: "Avslutt repetisjon",
  retry: "Prøv igjen",
  /** The card is gone: a full reload rebuilds the queue from the database. */
  reload: "Last siden på nytt",
  /** The session is gone: to the login page. */
  login: "Logg inn på nytt",
  front: "Forside",
  back: "Bakside",
  backShown: "Baksiden vises.",
  queueEmpty: "Du har gått gjennom alle kortene denne runden.",
  saving: "Lagrer …",
} as const;

/** "X av Y kort igjen" (Decision 7). */
export function progressText(left: number, total: number): string {
  return `${left} av ${total} kort igjen`;
}

/** The card's heading: its number in the Document's order. */
export function cardHeading(number: number): string {
  return `Kort ${number}`;
}

export const MESSAGE_GENERIC = "Noe gikk galt. Prøv igjen.";
/** The session is gone (the action found no user, or the proxy refused the call). */
export const MESSAGE_SESSION_GONE =
  "Du er ikke lenger logget inn. Merkene som alt er lagret, er tatt vare på.";
/** The card is gone (flashcards regenerated mid-session) or not the caller's. */
export const MESSAGE_CARD_NOT_FOUND =
  "Fant ikke kortet. Det kan ha blitt erstattet av nye flashcards.";

/**
 * What a failed save offers: "Prøv igjen" (network, server, timeout),
 * "Last siden på nytt" (the card is gone, a retry can never succeed) or a
 * login link (the session is gone).
 */
export type FailureKind = "retry" | "reload" | "login";

export function failureKindOf(message: string): FailureKind {
  if (message === MESSAGE_CARD_NOT_FOUND) return "reload";
  if (message === MESSAGE_SESSION_GONE) return "login";
  return "retry";
}
