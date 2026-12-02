// The Norwegian texts of account deletion (Story 7.1, spec 7.1 section 7,
// UX-DR18). Pure: no Supabase, Next.js or server imports, so the client
// dialog can use them.

export const DELETE_ACCOUNT_TRIGGER = "Slett kontoen";
export const DELETE_ACCOUNT_TITLE = "Slette kontoen din?";
export const DELETE_ACCOUNT_DESCRIPTION =
  "Alle kurs, dokumenter, opplastede filer, studiemateriell og quizresultater slettes for godt. Dette kan ikke angres.";
export const DELETE_ACCOUNT_LOADING_EMAIL = "Henter e-postadressen …";
export const DELETE_ACCOUNT_CONFIRM = "Slett kontoen";
export const DELETE_ACCOUNT_BUSY = "Sletter …";
export const DELETE_ACCOUNT_CANCEL = "Avbryt";
export const DELETE_ACCOUNT_DONE = "Kontoen din og alt innholdet er slettet.";

export const MESSAGE_EMAIL_MISMATCH = "E-postadressen stemmer ikke med kontoen din.";
export const MESSAGE_GENERIC = "Noe gikk galt. Prøv igjen.";
export const MESSAGE_SESSION_GONE = "Du må logge inn på nytt.";

/** The label of the confirmation field (Decision 7). */
export function confirmLabel(email: string): string {
  return `Skriv inn ${email} for å bekrefte`;
}

export const DELETE_ACCOUNT_RETRY = "Prøv igjen";

/**
 * Trimmed, Unicode NFC and lower-case: the comparison of the client and the
 * server (Decisions 5, 7; review T6/H3: "å" typed as a + combining ring
 * and the precomposed "å" compare equal).
 */
export function normaliseEmail(email: string): string {
  return email.trim().normalize("NFC").toLowerCase();
}

/** True when the typed text is the account's email (trim, case-insensitive). */
export function emailMatches(typed: string, email: string): boolean {
  const target = normaliseEmail(email);
  return target.length > 0 && normaliseEmail(typed) === target;
}
