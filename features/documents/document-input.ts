// Pure helpers for Documents: types, safe Norwegian messages, input and
// Storage path validation. No Supabase or Next.js imports, so the browser,
// the server and the tests can all use it.

import { z } from "zod";
import { STORAGE_FILE_NAME_PATTERN } from "./limits";

export const BUCKET = "documents";

export const MESSAGE_NOT_FOUND = "Fant ikke kurset.";
export const MESSAGE_DOCUMENT_NOT_FOUND = "Fant ikke dokumentet.";
export const MESSAGE_STILL_EXTRACTING =
  "Dokumentet leses fortsatt inn. Prøv igjen om litt.";
export const MESSAGE_SESSION_GONE = "Du må logge inn på nytt.";
export const MESSAGE_GENERIC = "Noe gikk galt. Prøv igjen.";
/** The card text for an unsupported_scanned Document (UX-DR10). */
export const MESSAGE_SCANNED =
  "Denne PDF-en er skannet, så vi kan ikke lese teksten. Prøv en PDF med tekst.";

export const DOCUMENT_STATUSES = [
  "extracting",
  "ready",
  "unsupported_scanned",
  "extraction_failed",
] as const;

export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/**
 * A Document still `extracting` this long after it was created has been cut
 * off (failed final update, function stop or timeout); it is treated, and
 * written, as `extraction_failed`. Well above the upload route's maxDuration.
 */
export const STALE_EXTRACTING_MS = 10 * 60 * 1000;

/**
 * A Storage folder with no documents row is removed only when its newest
 * object is older than this, so an upload waiting for registerDocument is
 * never touched.
 */
export const ORPHAN_MIN_AGE_MS = 60 * 60 * 1000;

/** True for an `extracting` Document older than STALE_EXTRACTING_MS. */
export function isStaleExtracting(
  document: { status: string; created_at: string },
  now: Date,
): boolean {
  if (document.status !== "extracting") return false;
  const created = Date.parse(document.created_at);
  return (
    Number.isFinite(created) && now.getTime() - created > STALE_EXTRACTING_MS
  );
}

/** documents.detected_language, set when a Document becomes ready. */
export type DocumentLanguage = "nb" | "en";

export type DocumentSummary = {
  id: string;
  course_id: string;
  file_name: string;
  page_count: number | null;
  /** The language detected from the text when it became ready; null when unknown. */
  detected_language: string | null;
  status: DocumentStatus;
  created_at: string;
};

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export const uuidSchema = z.guid();

/** The original file name as stored in documents.file_name. */
export const fileNameSchema = z.string().trim().min(1).max(255);

export type StoragePath = {
  userId: string;
  documentId: string;
  fileName: string;
  path: string;
};

/**
 * Splits a Storage key of the form <user_id>/<document_id>/<file>, where both
 * ids are uuids and <file> is a name from storageFileName ending in .pdf,
 * .txt or .md. Anything else is null.
 */
export function parseStoragePath(input: unknown): StoragePath | null {
  if (typeof input !== "string" || input.length > 200) return null;
  const parts = input.split("/");
  if (parts.length !== 3) return null;
  const [userId, documentId, fileName] = parts;
  if (!uuidSchema.safeParse(userId).success) return null;
  if (!uuidSchema.safeParse(documentId).success) return null;
  if (!STORAGE_FILE_NAME_PATTERN.test(fileName)) return null;
  return { userId, documentId, fileName, path: input };
}

/** The Storage key for a new upload. */
export function buildStoragePath(
  userId: string,
  documentId: string,
  storageName: string,
): string {
  return `${userId}/${documentId}/${storageName}`;
}

/** "1 side", "40 sider". */
export function formatPageCount(count: number): string {
  return count === 1 ? "1 side" : `${count} sider`;
}
