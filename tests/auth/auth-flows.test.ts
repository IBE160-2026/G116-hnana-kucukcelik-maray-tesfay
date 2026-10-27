import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  loginErrorMessage,
  signUpErrorMessage,
} from "@/components/auth-messages";
import {
  deleteTestUsers,
  randomEmail,
  randomPassword,
  signUpRandomUser,
  userClient,
  type TestUser,
} from "../helpers/supabase";

// Pins the Supabase dev project behaviour that the form error mapping relies
// on (spec I/O matrix rows Register OK, Short password, Email taken, Login
// wrong). Uses one real account; every created user is deleted in afterAll.
// About 5 auth requests per run (dev limit: ~30 per 5 min per IP).

const created: string[] = [];
let user: TestUser;

beforeAll(async () => {
  user = await signUpRandomUser("auth");
  created.push(user.id);
});

afterAll(async () => {
  await deleteTestUsers(created);
});

describe("auth against the dev project", () => {
  it("Register OK: sign-up returns a session and creates a profile row", async () => {
    // signUpRandomUser throws unless sign-up returned a user and a session.
    const { data: session } = await user.client.auth.getSession();
    expect(session.session?.user.id).toBe(user.id);

    const { data, error } = await user.client
      .from("profiles")
      .select("user_id")
      .eq("user_id", user.id);
    expect(error).toBeNull();
    expect(data).toEqual([{ user_id: user.id }]);
  });

  it("Short password: a 7-char password is rejected as weak_password", async () => {
    const { data, error } = await userClient().auth.signUp({
      email: randomEmail("auth-short"),
      password: "1234567",
    });
    if (data.user) created.push(data.user.id);
    expect(error?.code).toBe("weak_password");
    expect(signUpErrorMessage(error?.code)).toBe("Passordet må ha minst 8 tegn.");
  });

  it("Email taken: a duplicate email creates no new account", async () => {
    const { data, error } = await userClient().auth.signUp({
      email: user.email,
      password: randomPassword(),
    });
    if (data.user && data.user.id !== user.id) created.push(data.user.id);
    expect(["user_already_exists", "email_exists"]).toContain(error?.code);
    expect(data.session).toBeNull();
    expect(signUpErrorMessage(error?.code)).toBe(
      "Det finnes allerede en konto med denne e-postadressen.",
    );
  });

  it("Login wrong: wrong password and unknown email fail the same way", async () => {
    const wrongPassword = await userClient().auth.signInWithPassword({
      email: user.email,
      password: "feil-passord",
    });
    const unknownEmail = await userClient().auth.signInWithPassword({
      email: randomEmail("auth-unknown"),
      password: "feil-passord",
    });

    expect(wrongPassword.data.session).toBeNull();
    expect(unknownEmail.data.session).toBeNull();
    expect(wrongPassword.error).not.toBeNull();
    expect(unknownEmail.error).not.toBeNull();
    // Same code and status, so nothing reveals whether the email exists.
    expect(wrongPassword.error?.code).toBe(unknownEmail.error?.code);
    expect(wrongPassword.error?.status).toBe(unknownEmail.error?.status);
    expect(loginErrorMessage(wrongPassword.error?.code)).toBe(
      "Feil e-post eller passord.",
    );
    expect(loginErrorMessage(unknownEmail.error?.code)).toBe(
      loginErrorMessage(wrongPassword.error?.code),
    );
  });
});
