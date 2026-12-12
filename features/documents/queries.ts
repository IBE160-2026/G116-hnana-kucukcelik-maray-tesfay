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

// detected_language (Story 3.4 review patch B4): the Course page passes it to the
// Weak Point groups' source views, so the source text carries its own lang.
const DOCUMENT_COLUMNS = "id, course_id, file_name, page_count, status, created_at, detected_language";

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

export type DocumentDetails = DocumentSummary & {
  detected_language: string | null;
  detail_level: string | null;
  output_language: string | null;
};

/**
 * One of the caller's Documents with its settings, or null for an unknown,
 * foreign or malformed id. A stale `extracting` Document is shown as
 * `extraction_failed`, as in listDocuments. Throws on a database error.
 */
export async function getDocument(
  client: DocumentsClient,
  documentId: string,
  now: Date = new Date(),
): Promise<DocumentDetails | null> {
  if (!uuidSchema.safeParse(documentId).success) return null;
  const { data, error } = await client
    .from("documents")
    .select(
      "id, course_id, file_name, page_count, status, created_at, detected_language, detail_level, output_language",
    )
    .eq("id", documentId)
    .maybeSingle();
  if (error) throw new Error(`getDocument failed: ${error.code}`);
  if (!data) return null;
  return {
    ...data,
    status: isStaleExtracting(data, now)
      ? "extraction_failed"
      : toStatus(data.status),
  };
}

/**
 * The stored text of one page (PDF page or .txt/.md segment) of a Document,
 * for the source view (Story 2.6, AD-5: any text shown comes from
 * `document_pages`, never from the file). "" for a page with no text; null
 * for an unknown, foreign (RLS) or malformed id or a page that does not
 * exist. Throws on a database error. Used from the browser with the
 * browser's user-session client.
 */
export async function getDocumentPageText(
  client: DocumentsClient,
  documentId: string,
  pageNumber: number,
): Promise<string | null> {
  if (!uuidSchema.safeParse(documentId).success) return null;
  if (!Number.isInteger(pageNumber) || pageNumber < 1) return null;
  const { data, error } = await client
    .from("document_pages")
    .select("text")
    .eq("document_id", documentId)
    .eq("page_number", pageNumber)
    .maybeSingle();
  if (error) throw new Error(`getDocumentPageText failed: ${error.code}`);
  return data ? data.text : null;
}
