import { describe, expect, it } from "vitest";
import {
  loginErrorMessage,
  signUpErrorMessage,
  submitLogin,
  submitSignUp,
  validateLogin,
  validateSignUp,
  type LoginAuth,
  type SignUpAuth,
} from "@/components/auth-messages";

// Exact strings from the spec's I/O & Edge-Case Matrix.
const SHORT_PASSWORD = "Passordet må ha minst 8 tegn.";
const EMAIL_TAKEN = "Det finnes allerede en konto med denne e-postadressen.";
const GENERIC = "Noe gikk galt. Prøv igjen.";
const LOGIN_FAILED = "Feil e-post eller passord.";
const INVALID_EMAIL = "Skriv inn en gyldig e-postadresse.";
// A raw Supabase message that must never reach the user.
const RAW = "User already registered (raw Supabase message)";

describe("validateSignUp", () => {
  const valid = {
    email: "ola@eksempel.no",
    password: "12345678",
    repeatPassword: "12345678",
  };

  it("accepts a valid email, an 8-char password and a matching repeat", () => {
    expect(validateSignUp(valid)).toBeNull();
  });

  it("rejects a password shorter than 8 chars (matrix: Short password)", () => {
    expect(
      validateSignUp({ ...valid, password: "1234567", repeatPassword: "1234567" }),
    ).toBe(SHORT_PASSWORD);
    expect(
      validateSignUp({ ...valid, password: "", repeatPassword: "" }),
    ).toBe(SHORT_PASSWORD);
  });

  it("rejects a repeat password that does not match", () => {
    expect(validateSignUp({ ...valid, repeatPassword: "87654321" })).toBe(
      "Passordene er ikke like.",
    );
  });

  it("rejects an email without a valid shape", () => {
    for (const email of ["", "ola", "ola@", "ola@eksempel", "ola @eksempel.no"]) {
      expect(validateSignUp({ ...valid, email })).toBe(
        "Skriv inn en gyldig e-postadresse.",
      );
    }
  });
});

describe("signUpErrorMessage", () => {
  it("maps an existing email to the email-taken message (matrix: Email taken)", () => {
    expect(signUpErrorMessage("user_already_exists")).toBe(EMAIL_TAKEN);
    expect(signUpErrorMessage("email_exists")).toBe(EMAIL_TAKEN);
  });

  it("maps weak_password to the 8-char message (matrix: Short password)", () => {
    expect(signUpErrorMessage("weak_password")).toBe(SHORT_PASSWORD);
  });

  it("maps email_address_invalid to the invalid-email message", () => {
    expect(signUpErrorMessage("email_address_invalid")).toBe(INVALID_EMAIL);
  });

  it("maps unknown or missing codes to the generic message", () => {
    expect(signUpErrorMessage("over_request_rate_limit")).toBe(GENERIC);
    expect(signUpErrorMessage("something_new")).toBe(GENERIC);
    expect(signUpErrorMessage(undefined)).toBe(GENERIC);
  });
});

describe("login messages (matrix: Login wrong)", () => {
  it("gives the same generic message for every login failure", () => {
    for (const code of [
      "invalid_credentials",
      "user_not_found",
      "email_not_confirmed",
      "over_request_rate_limit",
      undefined,
    ]) {
      expect(loginErrorMessage(code)).toBe(LOGIN_FAILED);
    }
  });

  it("rejects empty login input with the same generic message", () => {
    expect(validateLogin({ email: "", password: "x" })).toBe(LOGIN_FAILED);
    expect(validateLogin({ email: "ola@eksempel.no", password: "" })).toBe(
      LOGIN_FAILED,
    );
    expect(
      validateLogin({ email: "ola@eksempel.no", password: "x" }),
    ).toBeNull();
  });
});

// --- Submit logic with a stub supabase.auth ---

type StubResult = Awaited<ReturnType<SignUpAuth["signUp"]>>;
const SESSION = { access_token: "x" };

function signUpStub(result: StubResult | Error) {
  const calls: { email: string; password: string }[] = [];
  const auth: SignUpAuth = {
    async signUp(credentials) {
      calls.push(credentials);
      if (result instanceof Error) throw result;
      return result;
    },
  };
  return { auth, calls };
}

function loginStub(result: StubResult | Error) {
  const calls: { email: string; password: string }[] = [];
  const auth: LoginAuth = {
    async signInWithPassword(credentials) {
      calls.push(credentials);
      if (result instanceof Error) throw result;
      return result;
    },
  };
  return { auth, calls };
}

const signUpInput = {
  email: "  ola@eksempel.no ",
  password: "12345678",
  repeatPassword: "12345678",
};
const loginInput = { email: "ola@eksempel.no", password: "12345678" };

function authError(code: string | undefined) {
  return { data: { session: null }, error: { code, message: RAW } };
}

describe("submitSignUp", () => {
  it("success with a session redirects to /courses (matrix: Register OK)", async () => {
    const { auth, calls } = signUpStub({ data: { session: SESSION }, error: null });
    expect(await submitSignUp(auth, signUpInput)).toEqual({
      ok: true,
      redirect: "/courses",
    });
    expect(calls).toEqual([{ email: "ola@eksempel.no", password: "12345678" }]);
  });

  it("does not call Supabase when validation fails", async () => {
    const { auth, calls } = signUpStub({ data: { session: SESSION }, error: null });
    expect(
      await submitSignUp(auth, { ...signUpInput, password: "1234567", repeatPassword: "1234567" }),
    ).toEqual({ ok: false, error: SHORT_PASSWORD });
    expect(calls).toEqual([]);
  });

  it.each([
    ["user_already_exists", EMAIL_TAKEN],
    ["email_exists", EMAIL_TAKEN],
    ["weak_password", SHORT_PASSWORD],
    ["email_address_invalid", INVALID_EMAIL],
    ["over_request_rate_limit", GENERIC],
    [undefined, GENERIC],
  ])("maps %s to the Norwegian message, never the raw one", async (code, expected) => {
    const { auth } = signUpStub(authError(code));
    const result = await submitSignUp(auth, signUpInput);
    expect(result).toEqual({ ok: false, error: expected });
    expect(JSON.stringify(result)).not.toContain(RAW);
  });

  it("no session without an error gives the generic message and no redirect", async () => {
    const { auth } = signUpStub({ data: { session: null }, error: null });
    expect(await submitSignUp(auth, signUpInput)).toEqual({ ok: false, error: GENERIC });
  });

  it("a thrown error gives the generic message", async () => {
    const { auth } = signUpStub(new Error(RAW));
    const result = await submitSignUp(auth, signUpInput);
    expect(result).toEqual({ ok: false, error: GENERIC });
  });
});

describe("submitLogin", () => {
  it("success with a session redirects to /courses", async () => {
    const { auth, calls } = loginStub({ data: { session: SESSION }, error: null });
    expect(await submitLogin(auth, loginInput)).toEqual({ ok: true, redirect: "/courses" });
    expect(calls).toEqual([loginInput]);
  });

  it.each(["invalid_credentials", "user_not_found", "over_request_rate_limit", undefined])(
    "error %s gives the generic login message, never the raw one (matrix: Login wrong)",
    async (code) => {
      const { auth } = loginStub(authError(code));
      const result = await submitLogin(auth, loginInput);
      expect(result).toEqual({ ok: false, error: LOGIN_FAILED });
      expect(JSON.stringify(result)).not.toContain(RAW);
    },
  );

  it("no session without an error gives the generic message and no redirect", async () => {
    const { auth } = loginStub({ data: { session: null }, error: null });
    expect(await submitLogin(auth, loginInput)).toEqual({ ok: false, error: LOGIN_FAILED });
  });

  it("a thrown error gives the generic message", async () => {
    const { auth } = loginStub(new Error(RAW));
    expect(await submitLogin(auth, loginInput)).toEqual({ ok: false, error: LOGIN_FAILED });
  });

  it("does not call Supabase for empty input", async () => {
    const { auth, calls } = loginStub({ data: { session: SESSION }, error: null });
    expect(await submitLogin(auth, { email: "", password: "" })).toEqual({
      ok: false,
      error: LOGIN_FAILED,
    });
    expect(calls).toEqual([]);
  });
});
