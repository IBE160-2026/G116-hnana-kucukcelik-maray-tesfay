"use server";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import {
  MESSAGE_CARD_NOT_FOUND,
  MESSAGE_GENERIC,
  MESSAGE_SESSION_GONE,
} from "./messages";
import { isMark, type Mark } from "./queue";

// The only writer of flashcard_marks (Story 3.1, AD-11, FR21): one upsert
// per click on "Kunne den" / "Kunne den ikke", with the caller's
// user-session client (never the service role). RLS and the composite FK
// (flashcard_id, user_id) → flashcards refuse a card that is not the
// caller's; marked_at is set by the database trigger and never sent (the
// column is not writable by the authenticated role). Never throws to the
// client; logs ids only.

export type MarkResult =
  | { ok: true; data: { flashcardId: string; mark: Mark } }
  | { ok: false; error: string };

const flashcardIdSchema = z.guid();

// 23503: the card no longer exists (replaced by a new job mid-session) or
// is another student's; 42501: RLS refused the row (another student's card
// that already has a mark). Both mean "this card is not yours (any more)".
const CARD_GONE_CODES = new Set(["23503", "42501"]);

function log(event: string, ids: { userId?: string; flashcardId?: string }): void {
  console.info(JSON.stringify({ event, ...ids }));
}

export async function markFlashcard(
  flashcardId: string,
  mark: Mark,
): Promise<MarkResult> {
  if (!flashcardIdSchema.safeParse(flashcardId).success || !isMark(mark)) {
    return { ok: false, error: MESSAGE_GENERIC };
  }
  try {
    const client = await createClient();
    const { data, error } = await client.auth.getUser();
    if (error && isAuthRetryableFetchError(error)) {
      return { ok: false, error: MESSAGE_GENERIC };
    }
    if (error || !data.user) return { ok: false, error: MESSAGE_SESSION_GONE };
    const userId = data.user.id;

    const result = await client
      .from("flashcard_marks")
      .upsert({ flashcard_id: flashcardId, user_id: userId, mark }, { onConflict: "flashcard_id" });
    if (result.error) {
      const gone = CARD_GONE_CODES.has(result.error.code ?? "");
      log(gone ? "flashcard_mark_card_gone" : "flashcard_mark_failed", {
        userId,
        flashcardId,
      });
      return { ok: false, error: gone ? MESSAGE_CARD_NOT_FOUND : MESSAGE_GENERIC };
    }
    return { ok: true, data: { flashcardId, mark } };
  } catch {
    log("flashcard_mark_failed", { flashcardId });
    return { ok: false, error: MESSAGE_GENERIC };
  }
}
