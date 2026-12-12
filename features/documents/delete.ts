import { removeObjects, runDocumentCleanup } from "./cleanup";
import {
  MESSAGE_DOCUMENT_NOT_FOUND,
  MESSAGE_GENERIC,
  MESSAGE_STILL_EXTRACTING,
  isStaleExtracting,
  uuidSchema,
  type ActionResult,
} from "./document-input";
import { logEvent, requireUser, type DocumentsClient } from "./register";

// The logic behind the deleteDocument Server Action (FR9) and the Storage
// part of deleteCourse (FR5). It takes the caller's user-session client
// (never an admin client), so RLS and the Storage policies limit it to the
// caller's own rows and prefix. The order is always: read the Storage paths,
// delete the row(s) (the cascade removes the pages), then remove the
// objects. A failed object removal does not fail the delete; the orphan
// cleanup removes the object later.

export { removeObjects };

/**
 * Removes the Documents' objects (keys <user_id>/<document_id>/<file>). When
 * the removal fails, logs one ids-only event per Document (never the keys);
 * the orphan cleanup removes the objects later. Never throws.
 */
export async function removeDocumentObjects(
  client: DocumentsClient,
  userId: string,
  paths: readonly string[],
): Promise<boolean> {
  if (paths.length === 0) return true;
  try {
    const ok = await removeObjects(client, paths);
    if (!ok) {
      for (const path of paths) {
        logEvent("document_object_remove_failed", userId, String(path).split("/")[1] ?? "");
      }
    }
    return ok;
  } catch {
    // Runs after the row is already deleted, so it must never throw.
    return false;
  }
}

/**
 * Deletes one of the caller's Documents: its row, its pages (cascade) and its
 * Storage object, then runs the cleanup. Any status can be deleted except a
 * fresh `extracting` one (still being read). Never throws and returns safe
 * Norwegian text.
 */
export async function deleteDocumentWith(
  client: DocumentsClient,
  input: { id: unknown },
  now: Date = new Date(),
): Promise<ActionResult<{ id: string }>> {
  try {
    const id = uuidSchema.safeParse(input.id);
    if (!id.success) return { ok: false, error: MESSAGE_DOCUMENT_NOT_FOUND };

    const user = await requireUser(client);
    if (!user.ok) return user;

    // RLS hides other users' rows, so a foreign id is "not found".
    const found = await client
      .from("documents")
      .select("storage_path, status, created_at")
      .eq("id", id.data)
      .maybeSingle();
    if (found.error) return { ok: false, error: MESSAGE_GENERIC };
    if (!found.data) return { ok: false, error: MESSAGE_DOCUMENT_NOT_FOUND };
    // A Document registerDocument may still be reading is left alone; a
    // stale one counts as failed and can be deleted.
    if (
      found.data.status === "extracting" &&
      !isStaleExtracting(found.data, now)
    ) {
      return { ok: false, error: MESSAGE_STILL_EXTRACTING };
    }

    const deleted = await client
      .from("documents")
      .delete()
      .eq("id", id.data)
      .select("id");
    if (deleted.error) return { ok: false, error: MESSAGE_GENERIC };
    if (!deleted.data || deleted.data.length === 0) {
      return { ok: false, error: MESSAGE_DOCUMENT_NOT_FOUND };
    }
    logEvent("document_deleted", user.userId, id.data);

    await removeDocumentObjects(client, user.userId, [found.data.storage_path]);
    await runDocumentCleanup(client, now, user.userId);
    return { ok: true, data: { id: id.data } };
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}

/**
 * The Storage keys of the Course's Documents (the caller's own; [] for an
 * unknown or foreign Course), or null on a database error. Read before the
 * Course is deleted, since the cascade removes the rows.
 */
export async function storagePathsForCourse(
  client: DocumentsClient,
  courseId: string,
): Promise<string[] | null> {
  try {
    if (!uuidSchema.safeParse(courseId).success) return [];
    const { data, error } = await client
      .from("documents")
      .select("storage_path")
      .eq("course_id", courseId);
    if (error || !data) return null;
    return data.map((row) => row.storage_path);
  } catch {
    return null;
  }
}
