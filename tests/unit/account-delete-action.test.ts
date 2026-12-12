import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Story 7.1 (spec 7.1 5.1, task 1): deleteAccount and removeUserObjects with
// the user-session client and the admin client mocked (no Supabase).
// - the order: email check → Storage → deleteUser → signOut;
// - a mismatching email (trim/case aside) deletes nothing;
// - a failed Storage list, remove or the final check stops before deleteUser;
// - a failed deleteUser gives the generic message; a failed signOut still ok;
// - invalid input stops before any client; no user → session gone;
// - Storage: folders followed, every page read, removal in batches, the
//   prefix built only from the session's user id;
// - the email never reaches a log line.
// Review pass 1 (T2/H1, T3/H2, T6/H3, T8): only a missing session or
// 401/403/404 from getUser is "session gone" (with signOut); 429, 400 and
// network errors are generic; a 404 from deleteUser counts as done; NFC; the
// Storage limits; the 320-character boundary.

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));

import { deleteAccount } from "@/features/account/delete-account-action";
import { MESSAGE_EMAIL_MISMATCH, MESSAGE_GENERIC, MESSAGE_SESSION_GONE } from "@/features/account/delete-messages";
import {
  LIST_PAGE_SIZE,
  MAX_DEPTH,
  MAX_LIST_PAGES,
  REMOVE_BATCH_SIZE,
  listObjectPaths,
  removeUserObjects,
} from "@/features/account/delete-storage";

const USER = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const EMAIL = "Student@Example.no";

type Entry = { name: string; id: string | null };

/** A fake bucket: a map from object path to true; list() derives folders. */
function fakeStorage(initial: string[], opts: { failList?: boolean; failRemove?: boolean; keep?: boolean } = {}) {
  const objects = new Set(initial);
  const log: string[] = [];
  const removed: string[][] = [];
  const bucket = {
    async list(prefix: string, { limit, offset }: { limit: number; offset: number }) {
      log.push(`list ${prefix} ${offset}`);
      if (opts.failList) return { data: null, error: { message: "x" } };
      const children = new Map<string, Entry>();
      for (const path of objects) {
        if (!path.startsWith(`${prefix}/`)) continue;
        const rest = path.slice(prefix.length + 1);
        const [head, ...tail] = rest.split("/");
        children.set(head, { name: head, id: tail.length > 0 ? null : `id-${path}` });
      }
      const all = [...children.values()].sort((a, b) => a.name.localeCompare(b.name));
      return { data: all.slice(offset, offset + limit), error: null };
    },
    async remove(paths: string[]) {
      log.push(`remove ${paths.length}`);
      removed.push(paths);
      if (opts.failRemove) return { data: null, error: { message: "x" } };
      if (!opts.keep) for (const p of paths) objects.delete(p);
      return { data: [], error: null };
    },
  };
  return { client: { storage: { from: () => bucket } }, objects, log, removed };
}

function sessionClient(user: { id: string; email?: string } | null, opts: { signOutError?: boolean; getUserError?: unknown } = {}) {
  const calls: string[] = [];
  return {
    calls,
    auth: {
      getUser: vi.fn(async () => {
        calls.push("getUser");
        if (opts.getUserError) return { data: { user: null }, error: opts.getUserError };
        return { data: { user }, error: user ? null : { name: "AuthSessionMissingError", status: 400 } };
      }),
      signOut: vi.fn(async (options: unknown) => {
        calls.push(`signOut ${JSON.stringify(options)}`);
        return { error: opts.signOutError ? { code: "x", status: 500 } : null };
      }),
    },
  };
}

function adminClient(storage: ReturnType<typeof fakeStorage>, opts: { deleteError?: boolean; notFound?: boolean } = {}) {
  const deleteUser = vi.fn(async (id: string) => {
    storage.log.push(`deleteUser ${id}`);
    if (opts.notFound) return { data: { user: null }, error: { code: "user_not_found", status: 404 } };
    return { data: {}, error: opts.deleteError ? { code: "unexpected_failure", status: 500 } : null };
  });
  return { ...storage.client, auth: { admin: { deleteUser } }, deleteUser };
}

let logs: string[] = [];
beforeEach(() => {
  logs = [];
  for (const level of ["info", "log", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
  }
  mocks.createClient.mockReset();
  mocks.createAdminClient.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe("deleteAccount", () => {
  it("email check → Storage (every object under the user's prefix) → deleteUser → signOut (local); ok", async () => {
    const storage = fakeStorage([`${USER}/doc-1/uke1.pdf`, `${USER}/doc-2/uke2.pdf`, `${USER}/orphan/x.pdf`, "other-user/doc/z.pdf"]);
    const admin = adminClient(storage);
    const session = sessionClient({ id: USER, email: EMAIL });
    mocks.createClient.mockResolvedValue(session);
    mocks.createAdminClient.mockReturnValue(admin);

    const result = await deleteAccount("  student@example.NO ");
    expect(result).toEqual({ ok: true });
    expect([...storage.objects]).toEqual(["other-user/doc/z.pdf"]);
    const deleteAt = storage.log.indexOf(`deleteUser ${USER}`);
    const lastRemove = storage.log.lastIndexOf("remove 3");
    expect(lastRemove).toBeGreaterThan(-1);
    expect(deleteAt).toBeGreaterThan(lastRemove);
    expect(session.calls).toEqual(["getUser", 'signOut {"scope":"local"}']);
    expect(storage.log.every((line) => !line.includes("other-user"))).toBe(true);
  });

  it("a mismatching email deletes nothing and never builds the admin client", async () => {
    mocks.createClient.mockResolvedValue(sessionClient({ id: USER, email: EMAIL }));
    expect(await deleteAccount("annen@example.no")).toEqual({ ok: false, error: MESSAGE_EMAIL_MISMATCH });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it("a user without an email is a mismatch", async () => {
    mocks.createClient.mockResolvedValue(sessionClient({ id: USER }));
    expect(await deleteAccount("x@example.no")).toEqual({ ok: false, error: MESSAGE_EMAIL_MISMATCH });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it.each([
    ["the listing fails", { failList: true }],
    ["a removal fails", { failRemove: true }],
    ["objects are still there afterwards", { keep: true }],
  ])("%s: the generic message, and deleteUser is never called", async (_label, opts) => {
    const storage = fakeStorage([`${USER}/doc-1/uke1.pdf`], opts);
    const admin = adminClient(storage);
    mocks.createClient.mockResolvedValue(sessionClient({ id: USER, email: EMAIL }));
    mocks.createAdminClient.mockReturnValue(admin);
    expect(await deleteAccount(EMAIL)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(admin.deleteUser).not.toHaveBeenCalled();
  });

  it("a failed deleteUser gives the generic message, no signOut; a retry runs both steps again", async () => {
    const storage = fakeStorage([`${USER}/doc-1/uke1.pdf`]);
    const session = sessionClient({ id: USER, email: EMAIL });
    mocks.createClient.mockResolvedValue(session);
    mocks.createAdminClient.mockReturnValue(adminClient(storage, { deleteError: true }));
    expect(await deleteAccount(EMAIL)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(session.auth.signOut).not.toHaveBeenCalled();
    // Retry: the prefix is already empty, the listing finds nothing, deleteUser runs.
    const retry = adminClient(storage);
    mocks.createAdminClient.mockReturnValue(retry);
    expect(await deleteAccount(EMAIL)).toEqual({ ok: true });
    expect(retry.deleteUser).toHaveBeenCalledWith(USER);
  });

  it("a failed signOut still returns ok (the account is gone)", async () => {
    mocks.createClient.mockResolvedValue(sessionClient({ id: USER, email: EMAIL }, { signOutError: true }));
    mocks.createAdminClient.mockReturnValue(adminClient(fakeStorage([])));
    expect(await deleteAccount(EMAIL)).toEqual({ ok: true });
  });

  it("no user in the session: session gone (and the flag for the client), and the cookie is cleared", async () => {
    const session = sessionClient(null);
    mocks.createClient.mockResolvedValue(session);
    expect(await deleteAccount(EMAIL)).toEqual({ ok: false, error: MESSAGE_SESSION_GONE, sessionGone: true });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(session.calls).toEqual(["getUser", 'signOut {"scope":"local"}']);
  });

  it.each([
    ["401", { name: "AuthApiError", status: 401, code: "no_authorization" }],
    ["403 (user deleted, bad JWT)", { name: "AuthApiError", status: 403, code: "user_not_found" }],
    ["404", { name: "AuthApiError", status: 404, code: "user_not_found" }],
  ])("getUser %s: session gone, signOut (local), nothing deleted", async (_label, getUserError) => {
    const session = sessionClient(null, { getUserError });
    mocks.createClient.mockResolvedValue(session);
    expect(await deleteAccount(EMAIL)).toEqual({ ok: false, error: MESSAGE_SESSION_GONE, sessionGone: true });
    expect(session.calls).toEqual(["getUser", 'signOut {"scope":"local"}']);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it.each([
    ["429 rate limit", { name: "AuthApiError", status: 429, code: "over_request_rate_limit" }],
    ["400 (not a missing session)", { name: "AuthApiError", status: 400, code: "validation_failed" }],
    ["a network error (retryable, status 0)", { name: "AuthRetryableFetchError", status: 0 }],
    ["a 5xx", { name: "AuthRetryableFetchError", status: 502 }],
  ])("getUser %s: the generic message, no signOut, nothing deleted (the student can try again)", async (_label, getUserError) => {
    const session = sessionClient(null, { getUserError });
    mocks.createClient.mockResolvedValue(session);
    expect(await deleteAccount(EMAIL)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(session.calls).toEqual(["getUser"]);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it("a signOut failure on the session-gone path still answers session gone", async () => {
    mocks.createClient.mockResolvedValue(sessionClient(null, { signOutError: true }));
    expect(await deleteAccount(EMAIL)).toEqual({ ok: false, error: MESSAGE_SESSION_GONE, sessionGone: true });
  });

  it("deleteUser 404 (already deleted by another tab or a lost response): done, signOut, ok", async () => {
    const storage = fakeStorage([]);
    const session = sessionClient({ id: USER, email: EMAIL });
    mocks.createClient.mockResolvedValue(session);
    mocks.createAdminClient.mockReturnValue(adminClient(storage, { notFound: true }));
    expect(await deleteAccount(EMAIL)).toEqual({ ok: true });
    expect(session.calls).toEqual(["getUser", 'signOut {"scope":"local"}']);
  });

  it("the mismatch text is the spec's text", () => {
    expect(MESSAGE_EMAIL_MISMATCH).toBe("E-postadressen stemmer ikke med kontoen din.");
  });

  it("NFC: a decomposed æøå domain matches the precomposed account email (and case)", async () => {
    const nfc = "Ola@Blåbær.no".normalize("NFC");
    const nfd = "ola@BLÅBÆR.NO".normalize("NFD");
    expect(nfd).not.toBe(nfd.normalize("NFC"));
    mocks.createClient.mockResolvedValue(sessionClient({ id: USER, email: nfc }));
    mocks.createAdminClient.mockReturnValue(adminClient(fakeStorage([])));
    expect(await deleteAccount(nfd)).toEqual({ ok: true });
  });

  it("320 characters after trim are accepted as input; 321 are not", async () => {
    const at320 = `${"x".repeat(315)}@a.no`;
    expect(at320).toHaveLength(320);
    mocks.createClient.mockResolvedValue(sessionClient({ id: USER, email: EMAIL }));
    expect(await deleteAccount(` ${at320} `)).toEqual({ ok: false, error: MESSAGE_EMAIL_MISMATCH });
    expect(mocks.createClient).toHaveBeenCalledTimes(1);
    expect(await deleteAccount(`x${at320}`)).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(mocks.createClient).toHaveBeenCalledTimes(1);
  });

  it.each([["empty", ""], ["blank", "   "], ["too long", `${"x".repeat(320)}@a.no`], ["U+0000", "a\u0000@b.no"]])(
    "invalid input (%s): the generic message before any client",
    async (_label, input) => {
      expect(await deleteAccount(input)).toEqual({ ok: false, error: MESSAGE_GENERIC });
      expect(mocks.createClient).not.toHaveBeenCalled();
    },
  );

  it("never logs the email", async () => {
    mocks.createClient.mockResolvedValue(sessionClient({ id: USER, email: EMAIL }));
    mocks.createAdminClient.mockReturnValue(adminClient(fakeStorage([`${USER}/d/f.pdf`])));
    await deleteAccount(EMAIL);
    mocks.createClient.mockResolvedValue(sessionClient({ id: USER, email: EMAIL }));
    await deleteAccount("feil@example.no");
    expect(logs.length).toBeGreaterThan(2);
    for (const line of logs) {
      expect(line.toLowerCase()).not.toContain("example.no");
    }
  });
});

describe("removeUserObjects / listObjectPaths", () => {
  it("reads every page and removes in batches", async () => {
    const many = Array.from({ length: LIST_PAGE_SIZE + 30 }, (_, i) => `${USER}/doc/${String(i).padStart(4, "0")}.pdf`);
    const storage = fakeStorage(many);
    expect(await listObjectPaths(storage.client as never, USER)).toHaveLength(many.length);
    const result = await removeUserObjects(storage.client as never, USER);
    expect(result).toEqual({ ok: true, removed: many.length });
    expect(storage.removed.map((batch) => batch.length)).toEqual([REMOVE_BATCH_SIZE, many.length - REMOVE_BATCH_SIZE]);
    expect(storage.objects.size).toBe(0);
  });

  it(`folders nested deeper than MAX_DEPTH (${MAX_DEPTH}): list fails, nothing removed`, async () => {
    const folders = Array.from({ length: MAX_DEPTH + 1 }, (_, i) => `f${i}`).join("/");
    const storage = fakeStorage([`${USER}/${folders}/x.pdf`]);
    expect(await removeUserObjects(storage.client as never, USER)).toEqual({ ok: false, step: "list" });
    expect(storage.removed).toEqual([]);
    // One level less is fine.
    const ok = fakeStorage([`${USER}/${folders.split("/").slice(0, MAX_DEPTH).join("/")}/x.pdf`]);
    expect(await removeUserObjects(ok.client as never, USER)).toEqual({ ok: true, removed: 1 });
  });

  it(`a folder that fills all MAX_LIST_PAGES (${MAX_LIST_PAGES}) pages: list fails; one entry fewer is fine`, async () => {
    const limit = LIST_PAGE_SIZE * MAX_LIST_PAGES;
    const names = (n: number) => Array.from({ length: n }, (_, i) => `${USER}/doc/${String(i).padStart(5, "0")}.pdf`);
    expect(await listObjectPaths(fakeStorage(names(limit)).client as never, USER)).toBeNull();
    expect(await listObjectPaths(fakeStorage(names(limit - 1)).client as never, USER)).toHaveLength(limit - 1);
  });

  it("an empty prefix is ok with nothing removed", async () => {
    expect(await removeUserObjects(fakeStorage([]).client as never, USER)).toEqual({ ok: true, removed: 0 });
  });
});
