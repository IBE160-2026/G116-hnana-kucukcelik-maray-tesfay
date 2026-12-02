import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

// Removes every object under a user's prefix in the `documents` bucket
// (Story 7.1, spec 7.1 5.1 step 4, AD-10). Takes the client as a parameter
// (the caller passes the admin client), so the admin client is imported only
// by delete-account-action.ts (Decision 4). Safe to run again: a new listing
// finds only what is left (Decision 3). Never throws: a failure is returned.

export const ACCOUNT_BUCKET = "documents";
/** Storage list() returns at most this many entries per call. */
export const LIST_PAGE_SIZE = 100;
/** Keys per remove() call. */
export const REMOVE_BATCH_SIZE = 100;
/** More pages than this in one folder counts as a failure (nothing is deleted). */
export const MAX_LIST_PAGES = 50;
/** Folders deeper than this count as a failure ({userId}/{documentId}/file is depth 2). */
export const MAX_DEPTH = 5;

type StorageClient = Pick<SupabaseClient<Database>, "storage">;

export type StorageRemoval = { ok: true; removed: number } | { ok: false; step: "list" | "remove" | "verify" };

/** Every object path under `prefix`, folders followed; null on any error. */
export async function listObjectPaths(client: StorageClient, prefix: string, depth = 0): Promise<string[] | null> {
  if (depth > MAX_DEPTH) return null;
  const paths: string[] = [];
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const { data, error } = await client.storage
      .from(ACCOUNT_BUCKET)
      .list(prefix, { limit: LIST_PAGE_SIZE, offset: page * LIST_PAGE_SIZE });
    if (error || !data) return null;
    for (const entry of data) {
      const path = `${prefix}/${entry.name}`;
      // A folder has no id.
      if (entry.id === null) {
        const inner = await listObjectPaths(client, path, depth + 1);
        if (inner === null) return null;
        paths.push(...inner);
      } else {
        paths.push(path);
      }
    }
    if (data.length < LIST_PAGE_SIZE) return paths;
  }
  return null;
}

/**
 * Removes all objects under `{userId}/` and checks that none is left. The
 * prefix is built only from `userId` (from the session, never the client).
 */
export async function removeUserObjects(client: StorageClient, userId: string): Promise<StorageRemoval> {
  const paths = await listObjectPaths(client, userId);
  if (paths === null) return { ok: false, step: "list" };
  for (let start = 0; start < paths.length; start += REMOVE_BATCH_SIZE) {
    const { error } = await client.storage.from(ACCOUNT_BUCKET).remove(paths.slice(start, start + REMOVE_BATCH_SIZE));
    if (error) return { ok: false, step: "remove" };
  }
  const left = await listObjectPaths(client, userId);
  if (left === null || left.length > 0) return { ok: false, step: "verify" };
  return { ok: true, removed: paths.length };
}
