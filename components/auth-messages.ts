// Pure helpers for the sign-up and login forms: client-side validation and
// mapping of Supabase Auth error codes to safe Norwegian messages.
// Never show Supabase's raw error message to the user.

export const MIN_PASSWORD_LENGTH = 8;

export const MESSAGE_INVALID_EMAIL = "Skriv inn en gyldig e-postadresse.";
export const MESSAGE_SHORT_PASSWORD = "Passordet må ha minst 8 tegn.";
export const MESSAGE_PASSWORD_MISMATCH = "Passordene er ikke like.";
export const MESSAGE_EMAIL_TAKEN =
  "Det finnes allerede en konto med denne e-postadressen.";
export const MESSAGE_GENERIC = "Noe gikk galt. Prøv igjen.";
// One message for every login failure, so we never reveal whether an
// email address has an account.
export const MESSAGE_LOGIN_FAILED = "Feil e-post eller passord.";

/**
 * The named fields' current values, read from the form itself (FormData) at
 * submit (Story 5.5, H1). The inputs are uncontrolled, so a value set before
 * hydration (iOS AutoFill, a password manager) is what gets submitted. A
 * missing or non-text field reads as "", which the validation then rejects.
 */
export function readAuthFields<K extends string>(
  form: HTMLFormElement,
  names: readonly K[],
): Record<K, string> {
  const data = new FormData(form);
  const values = {} as Record<K, string>;
  for (const name of names) {
    const value = data.get(name);
    values[name] = typeof value === "string" ? value : "";
  }
  return values;
}

/** Returns an error message, or null when the sign-up input is valid. */
export function validateSignUp(input: {
  email: string;
  password: string;
  repeatPassword: string;
}): string | null {
  if (!/^\S+@\S+\.\S+$/.test(input.email.trim())) return MESSAGE_INVALID_EMAIL;
  if (input.password.length < MIN_PASSWORD_LENGTH) return MESSAGE_SHORT_PASSWORD;
  if (input.password !== input.repeatPassword) return MESSAGE_PASSWORD_MISMATCH;
  return null;
}

/** Returns an error message, or null when the login input can be submitted. */
export function validateLogin(input: {
  email: string;
  password: string;
}): string | null {
  if (!input.email.trim() || !input.password) return MESSAGE_LOGIN_FAILED;
  return null;
}

export function signUpErrorMessage(code: string | undefined): string {
  switch (code) {
    case "user_already_exists":
    case "email_exists":
      return MESSAGE_EMAIL_TAKEN;
    case "weak_password":
      return MESSAGE_SHORT_PASSWORD;
    case "email_address_invalid":
      return MESSAGE_INVALID_EMAIL;
    default:
      return MESSAGE_GENERIC;
  }
}

// The code is accepted only to make the point explicit: every login failure
// gets the same message.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function loginErrorMessage(_code?: string): string {
  return MESSAGE_LOGIN_FAILED;
}

// --- Submit logic, kept out of the components so it can be unit-tested. ---

export const AFTER_AUTH_REDIRECT = "/courses";

export type SubmitResult =
  | { ok: true; redirect: typeof AFTER_AUTH_REDIRECT }
  | { ok: false; error: string };

type AuthResult = {
  data: { session: unknown | null };
  error: { code?: string } | null;
};

/** The part of supabase.auth that the sign-up form needs. */
export type SignUpAuth = {
  signUp(credentials: { email: string; password: string }): Promise<AuthResult>;
};

/** The part of supabase.auth that the login form needs. */
export type LoginAuth = {
  signInWithPassword(credentials: {
    email: string;
    password: string;
  }): Promise<AuthResult>;
};

export async function submitSignUp(
  auth: SignUpAuth,
  input: { email: string; password: string; repeatPassword: string },
): Promise<SubmitResult> {
  const validationError = validateSignUp(input);
  if (validationError) return { ok: false, error: validationError };

  try {
    const { data, error } = await auth.signUp({
      email: input.email.trim(),
      password: input.password,
    });
    if (error) return { ok: false, error: signUpErrorMessage(error.code) };
    // Email confirmation is off, so a successful sign-up returns a session.
    if (!data.session) return { ok: false, error: MESSAGE_GENERIC };
    return { ok: true, redirect: AFTER_AUTH_REDIRECT };
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}

export async function submitLogin(
  auth: LoginAuth,
  input: { email: string; password: string },
): Promise<SubmitResult> {
  const validationError = validateLogin(input);
  if (validationError) return { ok: false, error: validationError };

  try {
    const { data, error } = await auth.signInWithPassword({
      email: input.email.trim(),
      password: input.password,
    });
    if (error || !data.session) {
      return { ok: false, error: loginErrorMessage(error?.code) };
    }
    return { ok: true, redirect: AFTER_AUTH_REDIRECT };
  } catch {
    return { ok: false, error: loginErrorMessage() };
  }
}
