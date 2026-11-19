// UI text and safe Norwegian messages for the quiz (Story 3.2). Pure: no
// Supabase or Next.js imports, so the Server Actions, the client components
// and the tests can all use it.

export const QUIZ_TITLE = "Quiz";

export const QUIZ_TEXT = {
  start: "Ta quiz",
  submit: "Svar",
  /** "Svar" while the verdict is computed (UX-DR15). */
  checking: "Sjekker …",
  /** Next to "Svar" after SLOW_AFTER_MS (UX-DR15). */
  slow: "Dette tar litt lenger tid enn vanlig.",
  next: "Neste",
  /** Under the options (Decision 10). */
  keysHint: "Når du står i svarlisten, kan du også velge med tastene 1–4.",
  correctMark: "✓ Riktig svar",
  yourMark: "Ditt svar",
  /** Before the correct option's text in the item pinned next to the source page. */
  pinnedCorrect: "✓ Riktig svar:",
  /** The answer shown is the stored one, not the new choice (Decision 8). */
  alreadyAnswered: "Du hadde allerede svart på dette spørsmålet. Her er svaret som ble lagret.",
  finished: "Quizen er ferdig.",
  backToCourse: "Tilbake til kurset",
  backToDocument: "Tilbake til dokumentet",
  /** A full reload rebuilds the attempt from the database. */
  reload: "Last siden på nytt",
  login: "Logg inn på nytt",
  loading: "Laster spørsmålet …",
} as const;

/** Direct navigation to the quiz of a Document without multiple-choice Questions. */
export const EMPTY_QUIZ = "Ingen flervalgsspørsmål ennå.";

/** The verdict as text; each has its own icon in AnswerFeedback (UX-DR14). */
export const VERDICT_TEXT = {
  correct: "Riktig",
  partly_correct: "Delvis riktig",
  incorrect: "Feil",
} as const;

export type Verdict = keyof typeof VERDICT_TEXT;

/** "Spørsmål N av M": N is the Question's place among the Document's multiple-choice Questions. */
export function questionHeading(number: number, total: number): string {
  return `Spørsmål ${number} av ${total}`;
}

export const MESSAGE_GENERIC = "Noe gikk galt. Prøv igjen.";
/** The session is gone (the action found no user, or the proxy refused the call). */
export const MESSAGE_SESSION_GONE =
  "Du er ikke lenger logget inn. Svarene som alt er lagret, er tatt vare på.";
/** The Question or the attempt is gone (Questions regenerated) or not the caller's (P0002). */
export const MESSAGE_QUESTION_NOT_FOUND =
  "Fant ikke spørsmålet. Quizen kan ha fått nye spørsmål.";
/** A new answer on an attempt that is already finished (55000). */
export const MESSAGE_ATTEMPT_FINISHED = "Denne quizen er allerede ferdig.";
/** No unanswered Question is left, but the attempt is not finished (Decision 9). */
export const MESSAGE_QUIZ_GONE =
  "Fant ingen flere spørsmål i denne quizen. Spørsmålene kan ha blitt erstattet av nye.";
/** "Ta quiz" for a Document without multiple-choice Questions (Decision 2). */
export const MESSAGE_START_NO_QUESTIONS = "Dokumentet har ingen flervalgsspørsmål ennå.";
/** "Ta quiz" for an unknown or foreign Document. */
export const MESSAGE_START_DOCUMENT_NOT_FOUND = "Fant ikke dokumentet.";
/** The session is gone when "Ta quiz" is clicked. */
export const MESSAGE_START_SESSION_GONE = "Du er ikke lenger logget inn.";

/**
 * The message for a failed answer_question call, by SQLSTATE: 28000 (not
 * signed in) → log in again; P0002 (attempt or Question not found, also a
 * regenerated Question), 23503 (the Question was deleted by a regeneration
 * between the RPC's lookup and its insert, so the foreign key failed) and
 * 55000 (new answer on a finished attempt) → the page must be reloaded;
 * anything else (22023 invalid option, network, server) → try again.
 */
export function answerErrorMessage(code: string | undefined): string {
  switch (code) {
    case "28000":
      return MESSAGE_SESSION_GONE;
    case "P0002":
    case "23503":
      return MESSAGE_QUESTION_NOT_FOUND;
    case "55000":
      return MESSAGE_ATTEMPT_FINISHED;
    default:
      return MESSAGE_GENERIC;
  }
}

/**
 * What a failed answer offers (as in Story 3.1): "Svar" again (network,
 * server, timeout, invalid option), "Last siden på nytt" (the Question or
 * attempt is gone, a retry can never succeed) or a login link (the session
 * is gone).
 */
export type FailureKind = "retry" | "reload" | "login";

export function failureKindOf(message: string): FailureKind {
  if (
    message === MESSAGE_QUESTION_NOT_FOUND ||
    message === MESSAGE_ATTEMPT_FINISHED ||
    message === MESSAGE_QUIZ_GONE
  ) {
    return "reload";
  }
  if (message === MESSAGE_SESSION_GONE || message === MESSAGE_START_SESSION_GONE) {
    return "login";
  }
  return "retry";
}
