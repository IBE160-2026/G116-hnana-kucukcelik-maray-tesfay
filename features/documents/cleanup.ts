import {
  BUCKET,
  ORPHAN_MIN_AGE_MS,
  STALE_EXTRACTING_MS,
  uuidSchema,
} from "./document-input";
import { logEvent, requireUser, type DocumentsClient } from "./register";

// Best-effort housekeeping for the caller's own Documents (Story 1.4 deferred
// items). Both functions take the caller's user-session client (never an
// admin client), so RLS and the Storage policies limit them to the caller's
// own rows and prefix. They never throw, and `now` is injectable for tests.

// Storage list() returns at most this many entries per call.
const LIST_PAGE_SIZE = 100;
// At most this many list() pages per prefix; more counts as a failure, which
// keeps everything.
export const MAX_LIST_PAGES = 20;
// At most this many row-less folders are examined (listed, maybe removed)
// per run, so a page or delete never waits on a long sweep; the rest wait
// for the next run.
export const MAX_ORPHAN_FOLDERS_PER_RUN = 25;
// Ids per `in (…)` lookup, to keep the request URL short.
const LOOKUP_BATCH_SIZE = 50;
// Keys per Storage remove() call.
const REMOVE_BATCH_SIZE = 100;

/**
 * Sets the caller's Documents that are still `extracting` more than
 * STALE_EXTRACTING_MS after they were created to `extraction_failed`, so
 * their cards show "Noe gikk galt" and can be deleted. Returns the ids that
 * were changed ([] on any error).
 */
export async function failStaleExtracting(
  client: DocumentsClient,
  now: Date = new Date(),
): Promise<string[]> {
  try {
    const cutoff = new Date(now.getTime() - STALE_EXTRACTING_MS).toISOString();
    const { data, error } = await client
      .from("documents")
      .update({ status: "extraction_failed" })
      .eq("status", "extracting")
      .lt("created_at", cutoff)
      .select("id, user_id");
    if (error || !data) return [];
    for (const row of data) {
      logEvent("document_extraction_stale", row.user_id, row.id);
    }
    return data.map((row) => row.id);
  } catch {
    return [];
  }
}

type ListedObject = {
  name: string;
  id: string | null;
  created_at: string | null;
  updated_at: string | null;
};

/**
 * Every entry directly under `prefix`, or null on any error or when there
 * are more than MAX_LIST_PAGES pages.
 */
async function listAll(
  client: DocumentsClient,
  prefix: string,
): Promise<ListedObject[] | null> {
  const all: ListedObject[] = [];
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const offset = page * LIST_PAGE_SIZE;
    const { data, error } = await client.storage
      .from(BUCKET)
      .list(prefix, {
        limit: LIST_PAGE_SIZE,
        offset,
        sortBy: { column: "name", order: "asc" },
      });
    if (error || !data) return null;
    all.push(...data);
    if (data.length < LIST_PAGE_SIZE) return all;
  }
  return null;
}

/** The ids among `ids` that have a documents row the caller can see. */
async function existingDocumentIds(
  client: DocumentsClient,
  ids: string[],
): Promise<Set<string> | null> {
  const found = new Set<string>();
  for (let start = 0; start < ids.length; start += LOOKUP_BATCH_SIZE) {
    const { data, error } = await client
      .from("documents")
      .select("id")
      .in("id", ids.slice(start, start + LOOKUP_BATCH_SIZE));
    if (error || !data) return null;
    for (const row of data) found.add(row.id);
  }
  return found;
}

/** The newest created/updated time of the folder's objects, or null. */
function newestTime(objects: ListedObject[]): number | null {
  let newest: number | null = null;
  for (const object of objects) {
    for (const value of [object.created_at, object.updated_at]) {
      const time = value ? Date.parse(value) : NaN;
      if (!Number.isFinite(time)) return null;
      newest = newest === null ? time : Math.max(newest, time);
    }
  }
  return newest;
}

/**
 * Removes the given Storage keys (the caller's own; the Storage policies
 * refuse anything else). True when every batch succeeded. Never throws.
 */
export async function removeObjects(
  client: DocumentsClient,
  paths: readonly string[],
): Promise<boolean> {
  let ok = true;
  for (let start = 0; start < paths.length; start += REMOVE_BATCH_SIZE) {
    try {
      const { error } = await client.storage
        .from(BUCKET)
        .remove(paths.slice(start, start + REMOVE_BATCH_SIZE));
      if (error) ok = false;
    } catch {
      ok = false;
    }
  }
  return ok;
}

/**
 * Removes the caller's Storage objects that have no documents row: every
 * <user_id>/<document_id>/ folder whose <document_id> has no row and whose
 * newest object is older than ORPHAN_MIN_AGE_MS (an upload waiting for
 * registerDocument is never touched). Any doubt (a failed lookup, an odd
 * folder, a missing timestamp) keeps the objects. Returns the removed keys
 * ([] on any error). `userId` skips the user lookup when the caller has it.
 */
export async function removeOrphanObjects(
  client: DocumentsClient,
  now: Date = new Date(),
  userId?: string,
): Promise<string[]> {
  try {
    let owner = userId;
    if (!owner) {
      const user = await requireUser(client);
      if (!user.ok) return [];
      owner = user.userId;
    }

    const top = await listAll(client, owner);
    if (!top) return [];
    // Folders have no id; only uuid-named ones are Document folders.
    const folders = top
      .filter((entry) => entry.id === null)
      .map((entry) => entry.name)
      .filter((name) => uuidSchema.safeParse(name).success);
    if (folders.length === 0) return [];

    const existing = await existingDocumentIds(client, folders);
    if (!existing) return [];

    const removed: string[] = [];
    const rowless = folders
      .filter((folder) => !existing.has(folder))
      .slice(0, MAX_ORPHAN_FOLDERS_PER_RUN);
    for (const folder of rowless) {
      const objects = await listAll(client, `${owner}/${folder}`);
      if (!objects || objects.length === 0) continue;
      // A nested folder is not something the app writes; leave it alone.
      if (objects.some((object) => object.id === null)) continue;
      const newest = newestTime(objects);
      if (newest === null || now.getTime() - newest <= ORPHAN_MIN_AGE_MS) {
        continue;
      }
      const paths = objects.map((object) => `${owner}/${folder}/${object.name}`);
      if (await removeObjects(client, paths)) {
        removed.push(...paths);
        logEvent("document_orphan_removed", owner, folder);
      } else {
        logEvent("document_object_remove_failed", owner, folder);
      }
    }
    return removed;
  } catch {
    return [];
  }
}

/**
 * Both cleanups, as run at the end of deleteDocument and deleteCourse and
 * when the upload page opens. Never throws.
 */
export async function runDocumentCleanup(
  client: DocumentsClient,
  now: Date = new Date(),
  userId?: string,
): Promise<void> {
  await failStaleExtracting(client, now);
  await removeOrphanObjects(client, now, userId);
}
