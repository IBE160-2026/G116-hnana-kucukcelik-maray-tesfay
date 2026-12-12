// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoginForm } from "@/components/login-form";
import { SignUpForm } from "@/components/sign-up-form";
import {
  MESSAGE_LOGIN_FAILED,
  MESSAGE_PASSWORD_MISMATCH,
  MESSAGE_SHORT_PASSWORD,
} from "@/components/auth-messages";

// Story 5.5, H1 (review B2 = E2 = V5): a value set in the field before
// React sees it (iOS/Safari AutoFill, a password manager, Playwright's
// fill() before hydration) must be the value that is submitted. The values
// are set with the native value setter and NO input event, so React's
// change path never runs (as before hydration); the forms read them from
// FormData at submit. Supabase Auth and the router are mocked.

const auth = vi.hoisted(() => ({
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth }) }));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

/** Sets the DOM value without any event, as an autofill before hydration does. */
function setSilently(input: HTMLElement, value: string) {
  nativeValue.call(input as HTMLInputElement, value);
}

function form(): HTMLFormElement {
  return screen.getByLabelText("E-post").closest("form")!;
}

const session = { data: { session: { access_token: "t" }, user: { id: "u" } }, error: null };

beforeEach(() => {
  auth.signInWithPassword.mockReset().mockResolvedValue(session);
  auth.signUp.mockReset().mockResolvedValue(session);
  router.push.mockReset();
  router.refresh.mockReset();
});
afterEach(cleanup);

describe("LoginForm reads the fields at submit (Story 5.5, H1)", () => {
  it("submits values set without a change event", async () => {
    render(<LoginForm />);
    setSilently(screen.getByLabelText("E-post"), " student@eksempel.no ");
    setSilently(screen.getByLabelText("Passord"), "hemmelig-passord");
    fireEvent.submit(form());
    await waitFor(() => expect(auth.signInWithPassword).toHaveBeenCalledTimes(1));
    expect(auth.signInWithPassword).toHaveBeenCalledWith({
      email: "student@eksempel.no",
      password: "hemmelig-passord",
    });
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/courses"));
  });

  it("the inputs are named and the form posts (never a GET with the password)", () => {
    render(<LoginForm />);
    expect(form().getAttribute("method")).toBe("post");
    expect(screen.getByLabelText("E-post").getAttribute("name")).toBe("email");
    expect(screen.getByLabelText("Passord").getAttribute("name")).toBe("password");
  });

  it("validation still runs on the submitted values", async () => {
    render(<LoginForm />);
    setSilently(screen.getByLabelText("E-post"), "   ");
    setSilently(screen.getByLabelText("Passord"), "hemmelig-passord");
    fireEvent.submit(form());
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", MESSAGE_LOGIN_FAILED);
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("typed values (change events) still work", async () => {
    render(<LoginForm />);
    fireEvent.change(screen.getByLabelText("E-post"), { target: { value: "a@b.no" } });
    fireEvent.change(screen.getByLabelText("Passord"), { target: { value: "passord123" } });
    fireEvent.submit(form());
    await waitFor(() =>
      expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: "a@b.no", password: "passord123" }),
    );
  });
});

describe("SignUpForm reads the fields at submit (Story 5.5, H1)", () => {
  it("submits values set without a change event", async () => {
    render(<SignUpForm />);
    setSilently(screen.getByLabelText("E-post"), "ny@eksempel.no");
    setSilently(screen.getByLabelText("Passord"), "langt-passord");
    setSilently(screen.getByLabelText("Gjenta passordet"), "langt-passord");
    fireEvent.submit(form());
    await waitFor(() => expect(auth.signUp).toHaveBeenCalledTimes(1));
    expect(auth.signUp).toHaveBeenCalledWith({ email: "ny@eksempel.no", password: "langt-passord" });
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/courses"));
  });

  it("the inputs are named and the form posts", () => {
    render(<SignUpForm />);
    expect(form().getAttribute("method")).toBe("post");
    expect(screen.getByLabelText("E-post").getAttribute("name")).toBe("email");
    expect(screen.getByLabelText("Passord").getAttribute("name")).toBe("password");
    expect(screen.getByLabelText("Gjenta passordet").getAttribute("name")).toBe("repeatPassword");
  });

  it("validation messages still work on submit", async () => {
    render(<SignUpForm />);
    setSilently(screen.getByLabelText("E-post"), "ny@eksempel.no");
    setSilently(screen.getByLabelText("Passord"), "kort");
    setSilently(screen.getByLabelText("Gjenta passordet"), "kort");
    fireEvent.submit(form());
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", MESSAGE_SHORT_PASSWORD);

    setSilently(screen.getByLabelText("Passord"), "langt-passord");
    setSilently(screen.getByLabelText("Gjenta passordet"), "annet-passord");
    fireEvent.submit(form());
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveProperty("textContent", MESSAGE_PASSWORD_MISMATCH),
    );
    expect(auth.signUp).not.toHaveBeenCalled();
  });
});
