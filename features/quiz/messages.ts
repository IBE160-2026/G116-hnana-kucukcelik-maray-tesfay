// UI text and safe Norwegian messages for the quiz (Story 3.2; short
// answers, "Hopp over" and the feedback cap from Story 3.3). Pure: no
// Supabase or Next.js imports, so the Server Actions, the client components
// and the tests can all use it.

export const QUIZ_TITLE = "Quiz";

/**
 * Story 5.2 (FR27): the button on the Course page and the h1 of the
 * weak-points quiz (/courses/[courseId]/quiz/[attemptId]), with the Course
 * name under it (spec 5.2, section 5).
 */
export const WEAK_POINTS_QUIZ_TITLE = "Øv på svake punkter";

export const QUIZ_TEXT = {
  start: "Ta quiz",
  submit: "Svar",
  /** "Svar" while the verdict is computed (UX-DR15). */
  checking: "Sjekker …",
  /** "Svar" while a short answer is evaluated (UX-DR15, Story 3.3). */
  evaluating: "Vurderer svaret ditt …",
  /** The Label of a short answer's Textarea (UX-DR13). */
  answerLabel: "Svaret ditt",
  /** Under the Textarea (UX-DR13). */
  submitHint: "Trykk Ctrl+Enter for å sende svaret.",
  /** Only after a failed evaluation or at the feedback cap (Decision 4). */
  skip: "Hopp over",
  /** The stored short answer, shown with an alreadyAnswered replay. */
  storedAnswer: "Svaret som ble lagret:",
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
  /** The score screen when every Question was skipped (total 0, I/O 32). */
  noneAnswered: "Ingen spørsmål ble besvart i dette forsøket.",
  backToCourse: "Tilbake til kurset",
  /**
   * Story 5.3 (spec 5.3 decision 15): next to the aria-disabled "Øv på
   * svake punkter" on the score screen when the attempt finished with 0
   * Weak Points. The same text as EMPTY_WEAK_POINTS on the Course page
   * (features/weak-points; a unit test keeps them equal); kept here so the
   * client score screen does not import the weak-points index, which also
   * carries its server reads.
   */
  noWeakPoints: "Ingen svake punkter akkurat nå. Bra jobba!",
  /** Story 5.3 (decision 18): the Course page section with the finished attempts. */
  historyHeading: "Tidligere quizer",
  backToDocument: "Tilbake til dokumentet",
  /** A full reload rebuilds the attempt from the database. */
  reload: "Last siden på nytt",
  login: "Logg inn på nytt",
  loading: "Laster spørsmålet …",
} as const;

/** Direct navigation to the quiz of a Document without Questions (Story 3.3, Decision 10). */
export const EMPTY_QUIZ = "Ingen spørsmål ennå.";

/** The verdict as text; each has its own icon in AnswerFeedback (UX-DR14). */
export const VERDICT_TEXT = {
  correct: "Riktig",
  partly_correct: "Delvis riktig",
  incorrect: "Feil",
} as const;

export type Verdict = keyof typeof VERDICT_TEXT;

/** "Spørsmål N av M": N is the Question's place among the Document's quiz Questions (both types). */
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
/**
 * The same state in a weak-points quiz (Story 5.2, human decision H2,
 * 2026-11-26): its snapshot never gets new Questions, so there is no hint
 * that they were replaced or that a reload helps; only the way back.
 */
export const MESSAGE_COURSE_QUIZ_GONE =
  "Fant ingen flere spørsmål i denne quizen. Spørsmålene kan ha blitt slettet.";
/** "Ta quiz" for a Document without Questions (Story 3.3, Decision 10). */
export const MESSAGE_START_NO_QUESTIONS = "Dokumentet har ingen spørsmål ennå.";
/** "Ta quiz" for an unknown or foreign Document. */
export const MESSAGE_START_DOCUMENT_NOT_FOUND = "Fant ikke dokumentet.";
/** "Øv på svake punkter" when the Course has no Weak Points now (AS201, spec 5.2 section 5). */
export const MESSAGE_START_NO_WEAK_POINTS = "Du har ingen svake punkter i dette kurset akkurat nå.";
/** "Øv på svake punkter" for an unknown, foreign or malformed Course (P0002). */
export const MESSAGE_START_COURSE_NOT_FOUND = "Fant ikke kurset.";
/** The session is gone when "Ta quiz" (or "Øv på svake punkter") is clicked. */
export const MESSAGE_START_SESSION_GONE = "Du er ikke lenger logget inn.";
/** The short-answer evaluation failed (Claude error, timeout, refusal, invalid output). */
export const MESSAGE_EVALUATION_FAILED = "Kunne ikke vurdere svaret ditt. Prøv igjen, eller hopp over.";
/** The day's feedback cap is reached (AD-7, Decision 8); names the limit. */
export const MESSAGE_FEEDBACK_CAPPED =
  "Du har brukt dagens 200 tilbakemeldinger. Prøv igjen i morgen.";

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
 * The message for a failed start_weak_points_quiz call (Story 5.2), by
 * SQLSTATE: 28000 (not signed in) → log in again; AS201 (no Weak Points in
 * the Course now) and P0002 (unknown or another user's Course, one text)
 * → their own message; anything else → try again.
 */
export function startWeakPointsErrorMessage(code: string | undefined): string {
  switch (code) {
    case "28000":
      return MESSAGE_START_SESSION_GONE;
    case "AS201":
      return MESSAGE_START_NO_WEAK_POINTS;
    case "P0002":
      return MESSAGE_START_COURSE_NOT_FOUND;
    default:
      return MESSAGE_GENERIC;
  }
}

/**
 * What a failed answer offers (as in Story 3.1): "Svar" again (network,
 * server, timeout, invalid option, failed evaluation), "Last siden på nytt"
 * (the Question or attempt is gone, a retry can never succeed), a login link
 * (the session is gone), or for a short answer at the day's feedback cap
 * (Story 3.3, Decision 8) only "Hopp over": short-answer "Svar" stays
 * aria-disabled for the rest of the session (multiple choice is not
 * affected). A short answer offers "Hopp over" with retry and capped.
 */
export type FailureKind = "retry" | "capped" | "reload" | "login";

export function failureKindOf(message: string): FailureKind {
  if (message === MESSAGE_FEEDBACK_CAPPED) return "capped";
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
