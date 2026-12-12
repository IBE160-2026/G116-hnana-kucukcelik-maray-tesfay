"use server";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { MESSAGE_EMAIL_MISMATCH, MESSAGE_GENERIC, MESSAGE_SESSION_GONE, normaliseEmail } from "./delete-messages";
import { removeUserObjects } from "./delete-storage";

// "Slett kontoen" (Story 7.1, FR4, AD-3, AD-10; spec 7.1 5.1). In this order:
// 1. the input (a string of 1..320 characters after trim, no U+0000);
// 2. the user from the session: no user, AuthSessionMissingError or
//    401/403/404 → "Du må logge inn på nytt." and the session cookie is
//    cleared (signOut, scope local); any other error (429, 400, network)
//    → generic, and the student can try again (review T2/H1);
// 3. the typed email against the session user's email, trimmed, NFC and
//    case-insensitive (Decision 5, review T6/H3) — a mismatch deletes nothing;
// 4. every Storage object under {userId}/ with the admin client, checked
//    empty afterwards (a failure stops before step 5);
// 5. the auth user with the admin client (a hard delete); the database
//    cascade removes every row (all 15 tables reference auth.users with on
//    delete cascade); a 404 means an earlier call (another tab, a lost
//    response) already deleted it, and counts as done (review T3/H2);
// 6. the session cookie (signOut, scope local); a failure here is logged
//    and still returns ok, since the account is gone.
// userId always comes from the session. This is the only features/account
// file that imports the admin client (Decision 4). Steps 4 and 5 are safe
// to run again (Decision 3). Logs carry the user id, the step and error
// codes only, never the email.

const inputSchema = z
  .string()
  .trim()
  .min(1)
  .max(320)
  .refine((value) => !value.includes("\u0000"), "invalid characters");

export type DeleteAccountResult = { ok: true } | { ok: false; error: string; sessionGone?: true };

/** The session is gone (not a transient failure): the user must log in again. */
function isSessionGone(error: { name?: string; status?: number } | null): boolean {
  if (!error) return true;
  if (error.name === "AuthSessionMissingError") return true;
  return error.status === 401 || error.status === 403 || error.status === 404;
}

function logAccount(event: string, fields: Record<string, unknown> = {}) {
  console.info(JSON.stringify({ event, ...fields }));
}

/** Clears the session cookie; a failure is logged only (the caller's answer stands). */
async function signOutLocal(client: Awaited<ReturnType<typeof createClient>>, userId: string | null) {
  try {
    const { error } = await client.auth.signOut({ scope: "local" });
    if (error) logAccount("account_sign_out_failed", { userId, code: error.code ?? error.status });
  } catch {
    logAccount("account_sign_out_failed", { userId });
  }
}

export async function deleteAccount(email: string): Promise<DeleteAccountResult> {
  const input = inputSchema.safeParse(email);
  if (!input.success) return { ok: false, error: MESSAGE_GENERIC };
  try {
    const client = await createClient();
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) {
      if (!isSessionGone(error)) {
        logAccount("account_delete_failed", { step: "get_user", code: error?.code ?? error?.status });
        return { ok: false, error: MESSAGE_GENERIC };
      }
      await signOutLocal(client, null);
      return { ok: false, error: MESSAGE_SESSION_GONE, sessionGone: true };
    }
    const userId = data.user.id;
    const sessionEmail = data.user.email ?? "";
    if (sessionEmail.length === 0 || normaliseEmail(input.data) !== normaliseEmail(sessionEmail)) {
      logAccount("account_delete_email_mismatch", { userId });
      return { ok: false, error: MESSAGE_EMAIL_MISMATCH };
    }
    logAccount("account_delete_started", { userId });

    const admin = createAdminClient();
    const storage = await removeUserObjects(admin, userId);
    if (!storage.ok) {
      logAccount("account_delete_failed", { userId, step: `storage_${storage.step}` });
      return { ok: false, error: MESSAGE_GENERIC };
    }
    logAccount("account_storage_removed", { userId, count: storage.removed });

    const deleted = await admin.auth.admin.deleteUser(userId);
    if (deleted.error?.status === 404) {
      logAccount("account_already_deleted", { userId });
    } else if (deleted.error) {
      logAccount("account_delete_failed", { userId, step: "delete_user", code: deleted.error.code ?? deleted.error.status });
      return { ok: false, error: MESSAGE_GENERIC };
    } else {
      logAccount("account_deleted", { userId });
    }

    await signOutLocal(client, userId);
    return { ok: true };
  } catch {
    logAccount("account_delete_failed", { step: "unexpected" });
    return { ok: false, error: MESSAGE_GENERIC };
  }
}
