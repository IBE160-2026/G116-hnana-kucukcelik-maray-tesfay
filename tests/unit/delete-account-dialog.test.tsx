// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Story 7.1 (spec 7.1 5.2, task 3): the "Slett kontoen" dialog in the DOM.
// - opening it loads the email with the browser client and shows "Skriv inn
//   {e-post} for å bekrefte" (Decision 7); while loading, a line and an
//   aria-disabled button; a failed lookup shows the generic error;
// - "Slett kontoen" stays aria-disabled until the typed text matches (trim,
//   case-insensitive), and a click before that calls nothing;
// - success: the toast, then router.replace("/auth/login") (Decision 2);
// - an error stays inline in the open dialog and the button works again
//   (Decision 3); session gone: the message and /auth/login;
// - a double click while waiting sends one request.
// Review pass 1 (T1, T2/H1, T6/H3, T7/H4, T8): session gone (the action's
// flag or the proxy's 401 session_expired) closes the dialog with the toast
// "Du må logge inn på nytt."; a text field with inputMode email that gets
// focus; a polite live loading line; "Prøv igjen" after a failed lookup; a
// stale lookup dropped; close and reopen reloads; Escape blocked while busy;
// the server's mismatch text inline.

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  deleteAccount: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getUser: mocks.getUser } }) }));
vi.mock("@/features/account/delete-account-action", () => ({ deleteAccount: mocks.deleteAccount }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace, refresh: mocks.refresh }) }));
vi.mock("sonner", () => ({ toast: mocks.toast }));

import { DeleteAccountDialog } from "@/features/account/components/delete-account-dialog";

const EMAIL = "Student@Example.no";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.getUser.mockResolvedValue({ data: { user: { email: EMAIL } }, error: null });
});
afterEach(() => cleanup());

async function openDialog() {
  const user = userEvent.setup();
  render(<DeleteAccountDialog />);
  await user.click(screen.getByRole("button", { name: "Slett kontoen" }));
  return user;
}

const confirmButton = () => screen.getAllByRole("button", { name: /^(Slett kontoen|Sletter …)$/ }).at(-1)!;

describe("DeleteAccountDialog", () => {
  it("loads and shows the email; the button is aria-disabled until the text matches (trim, case)", async () => {
    const pending = deferred<unknown>();
    mocks.getUser.mockReturnValueOnce(pending.promise);
    const user = await openDialog();
    expect(screen.getByRole("alertdialog", { name: "Slette kontoen din?" })).toBeTruthy();
    expect(screen.getByText("Henter e-postadressen …")).toBeTruthy();
    expect(confirmButton().getAttribute("aria-disabled")).toBe("true");
    await act(async () => pending.resolve({ data: { user: { email: EMAIL } }, error: null }));
    const input = screen.getByLabelText(`Skriv inn ${EMAIL} for å bekrefte`);
    await user.type(input, "student@example");
    expect(confirmButton().getAttribute("aria-disabled")).toBe("true");
    await user.click(confirmButton());
    expect(mocks.deleteAccount).not.toHaveBeenCalled();
    await user.type(input, ".NO  ");
    expect(confirmButton().getAttribute("aria-disabled")).toBe("false");
  });

  it("a failed email lookup shows the generic error and keeps the button disabled", async () => {
    mocks.getUser.mockResolvedValueOnce({ data: { user: null }, error: { message: "x" } });
    await openDialog();
    expect((await screen.findByRole("alert")).textContent).toBe("Noe gikk galt. Prøv igjen.");
    expect(confirmButton().getAttribute("aria-disabled")).toBe("true");
  });

  it("success: one request, the toast, then /auth/login", async () => {
    const pending = deferred<unknown>();
    mocks.deleteAccount.mockReturnValueOnce(pending.promise);
    const user = await openDialog();
    await user.type(await screen.findByLabelText(`Skriv inn ${EMAIL} for å bekrefte`), EMAIL);
    await user.click(confirmButton());
    expect(confirmButton().textContent).toBe("Sletter …");
    expect(screen.getByLabelText(`Skriv inn ${EMAIL} for å bekrefte`).hasAttribute("readonly")).toBe(true);
    await user.click(confirmButton());
    expect(mocks.deleteAccount).toHaveBeenCalledTimes(1);
    expect(mocks.deleteAccount).toHaveBeenCalledWith(EMAIL);
    await act(async () => pending.resolve({ ok: true }));
    expect(mocks.toast).toHaveBeenCalledWith("Kontoen din og alt innholdet er slettet.");
    expect(mocks.replace).toHaveBeenCalledWith("/auth/login");
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it("an error stays inline in the open dialog, and the button works again", async () => {
    mocks.deleteAccount
      .mockResolvedValueOnce({ ok: false, error: "Noe gikk galt. Prøv igjen." })
      .mockResolvedValueOnce({ ok: true });
    const user = await openDialog();
    await user.type(await screen.findByLabelText(`Skriv inn ${EMAIL} for å bekrefte`), EMAIL);
    await user.click(confirmButton());
    expect((await screen.findByRole("alert")).textContent).toBe("Noe gikk galt. Prøv igjen.");
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(confirmButton().getAttribute("aria-disabled")).toBe("false");
    await user.click(confirmButton());
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/auth/login"));
  });

  it.each([
    ["the action's sessionGone", () => mocks.deleteAccount.mockResolvedValueOnce({ ok: false, error: "Du må logge inn på nytt.", sessionGone: true })],
    ["the proxy's 401 session_expired", () => mocks.deleteAccount.mockRejectedValueOnce(new Error("session_expired"))],
  ])("session gone (%s): the dialog closes, the toast, then /auth/login", async (_label, arrange) => {
    arrange();
    const user = await openDialog();
    await user.type(await screen.findByLabelText(`Skriv inn ${EMAIL} for å bekrefte`), EMAIL);
    await user.click(confirmButton());
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/auth/login"));
    expect(mocks.toast).toHaveBeenCalledTimes(1);
    expect(mocks.toast).toHaveBeenCalledWith("Du må logge inn på nytt.");
    expect(mocks.refresh).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("any other rejection: the generic message inline, no navigation", async () => {
    mocks.deleteAccount.mockRejectedValueOnce(new Error("An unexpected response was received from the server."));
    const user = await openDialog();
    await user.type(await screen.findByLabelText(`Skriv inn ${EMAIL} for å bekrefte`), EMAIL);
    await user.click(confirmButton());
    expect((await screen.findByRole("alert")).textContent).toBe("Noe gikk galt. Prøv igjen.");
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("the server's mismatch answer is shown inline and the field is marked invalid", async () => {
    mocks.deleteAccount.mockResolvedValueOnce({ ok: false, error: "E-postadressen stemmer ikke med kontoen din." });
    const user = await openDialog();
    const input = await screen.findByLabelText(`Skriv inn ${EMAIL} for å bekrefte`);
    await user.type(input, EMAIL);
    await user.click(confirmButton());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("E-postadressen stemmer ikke med kontoen din.");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(alert.id);
  });

  it("the field: type text, inputMode email, no autocapitalise or spellcheck, focused when the email is ready", async () => {
    await openDialog();
    const input = await screen.findByLabelText(`Skriv inn ${EMAIL} for å bekrefte`);
    expect(input.getAttribute("type")).toBe("text");
    expect(input.getAttribute("inputmode")).toBe("email");
    expect(input.getAttribute("autocapitalize")).toBe("none");
    expect(input.getAttribute("spellcheck")).toBe("false");
    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it("an æøå email (NFD typed, NFC stored) enables the button", async () => {
    const stored = "ola@blåbær.no".normalize("NFC");
    mocks.getUser.mockResolvedValueOnce({ data: { user: { email: stored } }, error: null });
    const user = await openDialog();
    const input = await screen.findByLabelText(`Skriv inn ${stored} for å bekrefte`);
    await user.click(input);
    await user.paste("OLA@BLÅBÆR.NO".normalize("NFD"));
    expect(confirmButton().getAttribute("aria-disabled")).toBe("false");
  });

  it("the loading line is a polite live region", async () => {
    mocks.getUser.mockReturnValueOnce(new Promise(() => {}));
    await openDialog();
    const line = screen.getByText("Henter e-postadressen …");
    expect(line.getAttribute("role")).toBe("status");
    expect(line.getAttribute("aria-live")).toBe("polite");
  });

  it("a lookup that throws shows the error and \"Prøv igjen\", which loads the email again", async () => {
    mocks.getUser.mockRejectedValueOnce(new Error("network"));
    const user = await openDialog();
    expect((await screen.findByRole("alert")).textContent).toBe("Noe gikk galt. Prøv igjen.");
    await user.click(screen.getByRole("button", { name: "Prøv igjen" }));
    expect(await screen.findByLabelText(`Skriv inn ${EMAIL} for å bekrefte`)).toBeTruthy();
    expect(mocks.getUser).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a stale lookup from an earlier opening is dropped; close and reopen loads again", async () => {
    const slow = deferred<unknown>();
    mocks.getUser.mockReturnValueOnce(slow.promise);
    mocks.getUser.mockResolvedValueOnce({ data: { user: { email: "ny@example.no" } }, error: null });
    const user = await openDialog();
    await user.click(screen.getByRole("button", { name: "Avbryt" }));
    await user.click(screen.getByRole("button", { name: "Slett kontoen" }));
    expect(await screen.findByLabelText("Skriv inn ny@example.no for å bekrefte")).toBeTruthy();
    await act(async () => slow.resolve({ data: { user: { email: "gammel@example.no" } }, error: null }));
    expect(screen.queryByLabelText("Skriv inn gammel@example.no for å bekrefte")).toBeNull();
    expect(screen.getByLabelText("Skriv inn ny@example.no for å bekrefte")).toBeTruthy();
    expect(mocks.getUser).toHaveBeenCalledTimes(2);
  });

  it("Escape and Avbryt do nothing while the deletion runs", async () => {
    const pending = deferred<unknown>();
    mocks.deleteAccount.mockReturnValueOnce(pending.promise);
    const user = await openDialog();
    await user.type(await screen.findByLabelText(`Skriv inn ${EMAIL} for å bekrefte`), EMAIL);
    await user.click(confirmButton());
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    await act(async () => pending.resolve({ ok: false, error: "Noe gikk galt. Prøv igjen." }));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });
});
