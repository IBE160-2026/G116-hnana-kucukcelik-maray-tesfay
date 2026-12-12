import {
  isAuthRetryableFetchError,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { extractText, getDocumentProxy } from "unpdf";
import { requireNoticeAck } from "@/features/account";
import type { Database } from "@/lib/supabase/database.types";
import {
  BUCKET,
  MESSAGE_GENERIC,
  MESSAGE_NOT_FOUND,
  MESSAGE_SESSION_GONE,
  fileNameSchema,
  parseStoragePath,
  uuidSchema,
  type ActionResult,
  type DocumentStatus,
} from "./document-input";
import { detectLanguage } from "./language";
import {
  MESSAGE_EMPTY_FILE,
  MESSAGE_UNSUPPORTED_TYPE,
  UPLOAD_LIMITS,
  fileKind,
  hasPdfSignature,
  messageTooBig,
  messageTooManyPages,
} from "./limits";
import { splitIntoSegments } from "./segments";

// The logic behind the registerDocument Server Action (FR6, FR7). The browser
// has already put the file in Storage at <user_id>/<document_id>/<file>; this
// checks the caller, the path, the Course, the type and the limits, then
// stores the text in document_pages (one row per PDF page or per .txt/.md
// segment), sets documents.status and, for a ready Document, its
// detected_language. A PDF where most pages have no text ends as
// unsupported_scanned with no pages. It takes the caller's user-session
// client (never an admin client), so RLS and the Storage policies limit it to
// the caller's own data, and tests can run it with real users. It never
// throws and returns safe Norwegian text.

export type DocumentsClient = SupabaseClient<Database>;

export type RegisteredDocument = {
  id: string;
  fileName: string;
  status: DocumentStatus;
  pageCount: number | null;
};

type PdfDocument = Awaited<ReturnType<typeof getDocumentProxy>>;

// Pages are inserted in batches to keep each request small.
const PAGE_BATCH_SIZE = 50;

export type UserCheck = { ok: true; userId: string } | { ok: false; error: string };

export async function requireUser(client: DocumentsClient): Promise<UserCheck> {
  const { data, error } = await client.auth.getUser();
  if (error && isAuthRetryableFetchError(error)) {
    return { ok: false, error: MESSAGE_GENERIC };
  }
  if (error || !data.user) return { ok: false, error: MESSAGE_SESSION_GONE };
  return { ok: true, userId: data.user.id };
}

/** One JSON line per event; never file names, text or keys. */
export function logEvent(event: string, userId: string, documentId: string): void {
  console.info(JSON.stringify({ event, userId, documentId }));
}

/** Best effort: the object is the caller's own, under their prefix. */
async function removeObject(client: DocumentsClient, path: string) {
  try {
    await client.storage.from(BUCKET).remove([path]);
  } catch {
    // Nothing more to do; the caller still gets the limit message.
  }
}

async function openPdf(bytes: Uint8Array): Promise<PdfDocument | null> {
  try {
    // pdf.js may take over the buffer, so give it a copy.
    return await getDocumentProxy(bytes.slice());
  } catch {
    return null;
  }
}

/**
 * Lone UTF-16 surrogates cannot be sent as JSON text, and Postgres text
 * cannot hold NUL characters.
 */
export function cleanText(text: string): string {
  return text.toWellFormed().replace(/\u0000/g, "");
}

/** The bytes as UTF-8 text (a leading BOM dropped), or null if invalid. */
export function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

// A PDF page "has text" with at least this many non-whitespace characters.
const MIN_PAGE_TEXT_CHARS = 20;

// The threshold deliberately rejects some genuine but thin slide decks (e.g.
// slides with only a title). A lower threshold would let through scanned
// documents whose only text is an overlaid page number ("Side 3"), and their
// pages would then be stored and later sent to the AI as if they had text.
/** True when more than half of the PDF's pages have no text. */
export function isScanned(pageTexts: readonly string[]): boolean {
  const withoutText = pageTexts.filter(
    (text) => text.replace(/\s/g, "").length < MIN_PAGE_TEXT_CHARS,
  ).length;
  return withoutText > pageTexts.length / 2;
}

export async function registerDocumentWith(
  client: DocumentsClient,
  input: { courseId: unknown; storagePath: unknown; fileName: unknown },
): Promise<ActionResult<RegisteredDocument>> {
  let pdf: PdfDocument | null = null;
  try {
    // 1. Input.
    const courseId = uuidSchema.safeParse(input.courseId);
    if (!courseId.success) return { ok: false, error: MESSAGE_NOT_FOUND };
    const fileName = fileNameSchema.safeParse(input.fileName);
    const path = parseStoragePath(input.storagePath);
    if (!fileName.success || !path) {
      return { ok: false, error: MESSAGE_GENERIC };
    }

    // 2. Caller and the Processing Notice gate.
    const user = await requireUser(client);
    if (!user.ok) return user;
    const notice = await requireNoticeAck(client);
    if (!notice.ok) return notice;

    // 3. The path must be under the caller's own prefix. Nothing is written
    // or deleted for a foreign path.
    if (path.userId !== user.userId) {
      return { ok: false, error: MESSAGE_GENERIC };
    }
    const documentId = path.documentId;

    // A path that is already registered must not be touched again. The
    // documents_storage_path_owner check ties every storage_path to its row
    // id, so looking up the id covers the path too.
    const existing = await client
      .from("documents")
      .select("id")
      .eq("id", documentId);
    if (existing.error) return { ok: false, error: MESSAGE_GENERIC };
    if ((existing.data ?? []).length > 0) {
      return { ok: false, error: MESSAGE_GENERIC };
    }

    // 4. The Course must be the caller's (RLS hides other users' Courses).
    const course = await client
      .from("courses")
      .select("id")
      .eq("id", courseId.data)
      .maybeSingle();
    if (course.error) {
      await removeObject(client, path.path);
      return { ok: false, error: MESSAGE_GENERIC };
    }
    if (!course.data) {
      await removeObject(client, path.path);
      return { ok: false, error: MESSAGE_NOT_FOUND };
    }

    // 5. The uploaded file and the limits. A failed check deletes the object
    // and keeps no documents row. The type comes from the key's extension
    // plus the content: a PDF signature for .pdf, none for .txt/.md.
    const download = await client.storage.from(BUCKET).download(path.path);
    if (download.error || !download.data) {
      await removeObject(client, path.path);
      return { ok: false, error: MESSAGE_GENERIC };
    }
    const bytes = new Uint8Array(await download.data.arrayBuffer());
    const reject = async (error: string): Promise<ActionResult<never>> => {
      await removeObject(client, path.path);
      logEvent("document_rejected", user.userId, documentId);
      return { ok: false, error };
    };
    if (bytes.byteLength > UPLOAD_LIMITS.maxBytes) {
      return await reject(messageTooBig(bytes.byteLength));
    }
    const kind = fileKind(path.fileName);
    if (kind && bytes.byteLength === 0) return await reject(MESSAGE_EMPTY_FILE);
    const isPdf = hasPdfSignature(bytes);
    if (!kind || isPdf !== (kind === "pdf")) {
      return await reject(MESSAGE_UNSUPPORTED_TYPE);
    }

    // Text files: decoded and split now, so the segment limit can be
    // checked before any row exists. null: not valid UTF-8.
    let segments: string[] | null = null;
    if (kind === "text") {
      const text = decodeUtf8(bytes);
      segments = text === null ? null : splitIntoSegments(cleanText(text));
      if (segments && segments.length > UPLOAD_LIMITS.maxPages) {
        return await reject(messageTooManyPages(segments.length));
      }
    } else {
      // A PDF that pdf.js cannot open is kept as extraction_failed below.
      pdf = await openPdf(bytes);
      if (pdf && pdf.numPages > UPLOAD_LIMITS.maxPages) {
        return await reject(messageTooManyPages(pdf.numPages));
      }
    }
    const pageCount = pdf
      ? pdf.numPages
      : segments && segments.length > 0
        ? segments.length
        : null;

    // 6. The Document row, while its text is read.
    const inserted = await client
      .from("documents")
      .insert({
        id: documentId,
        user_id: user.userId,
        course_id: courseId.data,
        file_name: fileName.data,
        storage_path: path.path,
        size_bytes: bytes.byteLength,
        page_count: pageCount,
        status: "extracting",
      })
      .select("id")
      .single();
    if (inserted.error || !inserted.data) {
      // 23505: a concurrent register of the same path won, so the object
      // now belongs to that Document and must stay.
      if (inserted.error?.code !== "23505") {
        await removeObject(client, path.path);
      }
      return { ok: false, error: MESSAGE_GENERIC };
    }
    logEvent("document_registered", user.userId, documentId);

    const result = (
      status: DocumentStatus,
      pages: number | null,
    ): ActionResult<RegisteredDocument> => ({
      ok: true,
      data: { id: documentId, fileName: fileName.data, status, pageCount: pages },
    });

    const markFailed = async (): Promise<ActionResult<RegisteredDocument>> => {
      logEvent("document_extraction_failed", user.userId, documentId);
      const { error } = await client
        .from("documents")
        .update({ status: "extraction_failed" })
        .eq("id", documentId);
      if (error) return { ok: false, error: MESSAGE_GENERIC };
      return result("extraction_failed", pageCount);
    };

    // 7. Extraction: one document_pages row per PDF page or text segment,
    // page_number from 1.
    let texts: string[];
    if (kind === "text") {
      // Invalid UTF-8 or whitespace only: nothing to read.
      if (!segments || segments.length === 0) return await markFailed();
      texts = segments;
    } else {
      // A PDF with no pages has nothing to read.
      if (!pdf || pdf.numPages === 0) return await markFailed();
      try {
        ({ text: texts } = await extractText(pdf, { mergePages: false }));
        if (texts.length !== pdf.numPages) throw new Error("page count mismatch");
      } catch {
        return await markFailed();
      }
      texts = texts.map(cleanText);

      // A scanned PDF keeps no text, so nothing of it reaches the AI.
      if (isScanned(texts)) {
        const { error } = await client
          .from("documents")
          .update({ status: "unsupported_scanned" })
          .eq("id", documentId);
        if (error) return { ok: false, error: MESSAGE_GENERIC };
        logEvent("document_unsupported_scanned", user.userId, documentId);
        return result("unsupported_scanned", pageCount);
      }
    }

    const rows = texts.map((text, i) => ({
      user_id: user.userId,
      document_id: documentId,
      page_number: i + 1,
      text,
    }));
    for (let start = 0; start < rows.length; start += PAGE_BATCH_SIZE) {
      const { error } = await client
        .from("document_pages")
        .insert(rows.slice(start, start + PAGE_BATCH_SIZE));
      if (error) {
        // Leave no partial text behind; the Document shows as failed.
        await client.from("document_pages").delete().eq("document_id", documentId);
        return await markFailed();
      }
    }

    const ready = await client
      .from("documents")
      .update({
        status: "ready",
        page_count: rows.length,
        detected_language: detectLanguage(texts),
      })
      .eq("id", documentId)
      .select("id")
      .single();
    if (ready.error || !ready.data) return { ok: false, error: MESSAGE_GENERIC };
    logEvent("document_ready", user.userId, documentId);
    return result("ready", rows.length);
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  } finally {
    if (pdf) {
      try {
        await pdf.loadingTask.destroy();
      } catch {
        // Ignore: the result is already decided.
      }
    }
  }
}
