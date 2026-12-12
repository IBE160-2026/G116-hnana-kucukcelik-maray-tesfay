import {
  isAuthRetryableFetchError,
  type SupabaseClient,
} from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

// The Processing Notice (FR8, AD-5): its text, the safe Norwegian messages and
// the logic behind acknowledging it. Functions take the caller's user-session
// client (never an admin client), so RLS limits them to the caller's own
// profile and tests can run them with real users. None of them throw, except
// getNoticeAck, which is a page read and lets the error boundary handle it.

export type AccountClient = SupabaseClient<Database>;

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export type NoticeCheck = { ok: true } | { ok: false; error: string };

export const MESSAGE_NOTICE_REQUIRED =
  "Du må lese om databehandling før du kan laste opp.";
export const MESSAGE_SESSION_GONE = "Du må logge inn på nytt.";
export const MESSAGE_GENERIC = "Noe gikk galt. Prøv igjen.";

export const NOTICE_TITLE = "Om databehandling";

// Decided text (2026-11-05), checked against Anthropic's Commercial Terms.
export const NOTICE_TEXT =
  "Når du laster opp pensum her, sendes innholdet til Anthropic, selskapet bak KI-modellen som lager studiemateriellet. Behandlingen skjer utenfor EU/EØS. Anthropic bruker ikke dataene dine til å trene opp modellene sine, og vi sender bare det som trengs for å lage sammendrag, flashcards og quiz. Ikke last opp dokumenter med andre personers personopplysninger — bare ditt eget pensum og dine egne notater.";

type UserCheck = { ok: true; userId: string } | { ok: false; error: string };

async function requireUser(client: AccountClient): Promise<UserCheck> {
  const { data, error } = await client.auth.getUser();
  if (error && isAuthRetryableFetchError(error)) {
    return { ok: false, error: MESSAGE_GENERIC };
  }
  if (error || !data.user) return { ok: false, error: MESSAGE_SESSION_GONE };
  return { ok: true, userId: data.user.id };
}

/**
 * When the caller acknowledged the notice, or null if they have not.
 * RLS returns only the caller's own profile row.
 * Throws on a database error; pages let the error boundary handle it.
 */
export async function getNoticeAck(
  client: AccountClient,
): Promise<string | null> {
  const { data, error } = await client
    .from("profiles")
    .select("processing_notice_ack_at")
    .maybeSingle();
  if (error) throw new Error(`getNoticeAck failed: ${error.code}`);
  return data?.processing_notice_ack_at ?? null;
}

/**
 * Sets the caller's acknowledgement once. Acknowledging again keeps the first
 * time and answers ok with the stored value. The database trigger
 * profiles_keep_notice_ack enforces set-once and replaces the value sent here
 * with its own now(), so the stored time is database time.
 */
export async function acknowledgeNoticeWith(
  client: AccountClient,
): Promise<ActionResult<{ acknowledgedAt: string }>> {
  try {
    const user = await requireUser(client);
    if (!user.ok) return user;

    // Only a row that is still null is written. The value sent is a
    // placeholder: the trigger stores now() and never overwrites a set time.
    const { data, error } = await client
      .from("profiles")
      .update({ processing_notice_ack_at: new Date().toISOString() })
      .eq("user_id", user.userId)
      .is("processing_notice_ack_at", null)
      .select("processing_notice_ack_at");
    if (error) return { ok: false, error: MESSAGE_GENERIC };
    const written = data?.[0]?.processing_notice_ack_at;
    if (written) return { ok: true, data: { acknowledgedAt: written } };

    // Nothing written: already acknowledged (or no profile row at all).
    const stored = await client
      .from("profiles")
      .select("processing_notice_ack_at")
      .eq("user_id", user.userId)
      .maybeSingle();
    if (stored.error) return { ok: false, error: MESSAGE_GENERIC };
    const acknowledgedAt = stored.data?.processing_notice_ack_at;
    if (!acknowledgedAt) return { ok: false, error: MESSAGE_GENERIC };
    return { ok: true, data: { acknowledgedAt } };
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}

/**
 * The shared server check for notice-gated actions (upload, generation,
 * short-answer evaluation, Q&A). Call it after validating input and before
 * any content can reach the AI provider.
 */
export async function requireNoticeAck(
  client: AccountClient,
): Promise<NoticeCheck> {
  try {
    const user = await requireUser(client);
    if (!user.ok) return user;

    const { data, error } = await client
      .from("profiles")
      .select("processing_notice_ack_at")
      .eq("user_id", user.userId)
      .maybeSingle();
    if (error) return { ok: false, error: MESSAGE_GENERIC };
    if (!data?.processing_notice_ack_at) {
      return { ok: false, error: MESSAGE_NOTICE_REQUIRED };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}
