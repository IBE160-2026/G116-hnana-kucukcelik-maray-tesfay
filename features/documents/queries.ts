import {
  DOCUMENT_STATUSES,
  isStaleExtracting,
  uuidSchema,
  type DocumentStatus,
  type DocumentSummary,
} from "./document-input";
import type { DocumentsClient } from "./register";

// Reads take the caller's user-session client, so RLS limits them to the
// caller's own Documents. Never pass an admin client here.

const DOCUMENT_COLUMNS = "id, course_id, file_name, page_count, status, created_at";

/**
 * The Course's Documents, newest first. Empty for an unknown or foreign
 * Course. A Document still `extracting` past STALE_EXTRACTING_MS is shown as
 * `extraction_failed` (failStaleExtracting writes the same in the database).
 * Throws on a database error; pages let the error boundary handle it.
 */
export async function listDocuments(
  client: DocumentsClient,
  courseId: string,
  now: Date = new Date(),
): Promise<DocumentSummary[]> {
  if (!uuidSchema.safeParse(courseId).success) return [];
  const { data, error } = await client
    .from("documents")
    .select(DOCUMENT_COLUMNS)
    .eq("course_id", courseId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`listDocuments failed: ${error.code}`);
  // status is text + check in the database, so the generated type is string.
  return (data ?? []).map((row) => ({
    ...row,
    status: isStaleExtracting(row, now)
      ? "extraction_failed"
      : toStatus(row.status),
  }));
}

function isStatus(value: string): value is DocumentStatus {
  return DOCUMENT_STATUSES.some((status) => status === value);
}

// An unknown value cannot happen (check constraint); show it as failed.
function toStatus(value: string): DocumentStatus {
  return isStatus(value) ? value : "extraction_failed";
}
