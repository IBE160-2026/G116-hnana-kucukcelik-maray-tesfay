"use server";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { itemPlace, refreshItemPages, type MaterialTable } from "./item-paths";
import { MESSAGE_SAVE_FAILED } from "./messages";

// "Slett" on a material item (Story 4.2, FR29, spec-4 decision 4): a plain
// delete with the caller's user-session client (never the service role).
// The table grant lets authenticated delete; the <table>_owner_all RLS
// policy limits it to the caller's own rows, and the foreign keys cascade
// (AD-10) to the answers, skips and review marks of the item. The delete
// names .select("id") so PostgREST reports the deleted rows: 0 rows
// (unknown, another student's, or already gone) gives the same text as the
// edit RPCs' P0002, and still refreshes the pages (review E2: the item
// may be gone in another tab). The item's place is read before the delete (the row is
// gone after it) to refresh its pages. Never throws to the client. Logs
// ids and codes only.

const idSchema = z.guid();

export type DeleteResult = { ok: true } | { ok: false; error: string };

function log(event: string, ids: { userId?: string; itemId: string; code?: string }): void {
  console.info(JSON.stringify({ event, ...ids }));
}

async function deleteItem(table: MaterialTable, id: string): Promise<DeleteResult> {
  if (!idSchema.safeParse(id).success) return { ok: false, error: MESSAGE_SAVE_FAILED };
  try {
    const client = await createClient();
    const { data, error } = await client.auth.getUser();
    if (error && isAuthRetryableFetchError(error)) return { ok: false, error: MESSAGE_SAVE_FAILED };
    if (error || !data.user) return { ok: false, error: MESSAGE_SAVE_FAILED };
    const userId = data.user.id;

    const place = await itemPlace(client, table, id);
    if (!place) {
      log("material_delete_not_found", { userId, itemId: id });
      // E2: already gone (another tab) or not the caller's: refresh every
      // Document page (names no id), so a stale card disappears.
      refreshItemPages(table, null);
      return { ok: false, error: MESSAGE_SAVE_FAILED };
    }
    const deleted = await client.from(table).delete().eq("id", id).select("id");
    if (deleted.error) {
      log("material_delete_failed", { userId, itemId: id, code: deleted.error.code ?? undefined });
      return { ok: false, error: MESSAGE_SAVE_FAILED };
    }
    if ((deleted.data ?? []).length === 0) {
      // E2: removed between the read and the delete: refresh its pages.
      log("material_delete_not_found", { userId, itemId: id });
      refreshItemPages(table, place);
      return { ok: false, error: MESSAGE_SAVE_FAILED };
    }
    refreshItemPages(table, place);
    return { ok: true };
  } catch {
    log("material_delete_failed", { itemId: id });
    return { ok: false, error: MESSAGE_SAVE_FAILED };
  }
}

export async function deleteSummaryPoint(id: string): Promise<DeleteResult> {
  return deleteItem("summary_points", id);
}

export async function deleteKeyConcept(id: string): Promise<DeleteResult> {
  return deleteItem("key_concepts", id);
}

export async function deleteFlashcard(id: string): Promise<DeleteResult> {
  return deleteItem("flashcards", id);
}

export async function deleteQuestion(id: string): Promise<DeleteResult> {
  return deleteItem("questions", id);
}
