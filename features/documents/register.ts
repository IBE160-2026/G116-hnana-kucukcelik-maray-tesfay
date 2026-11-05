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
import {
  MESSAGE_ONLY_PDF,
  UPLOAD_LIMITS,
  hasPdfSignature,
  messageTooBig,
  messageTooManyPages,
} from "./limits";

// The logic behind the registerDocument Server Action (FR6, FR7). The browser
// has already put the file in Storage at <user_id>/<document_id>/<file>; this
// checks the caller, the path, the Course and the limits, then extracts the
// text page by page into document_pages and sets documents.status. It takes
// the caller's user-session client (never an admin client), so RLS and the
// Storage policies limit it to the caller's own data, and tests can run it
// with real users. It never throws and returns safe Norwegian text.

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

type UserCheck = { ok: true; userId: string } | { ok: false; error: string };

async function requireUser(client: DocumentsClient): Promise<UserCheck> {
  const { data, error } = await client.auth.getUser();
  if (error && isAuthRetryableFetchError(error)) {
    return { ok: false, error: MESSAGE_GENERIC };
  }
  if (error || !data.user) return { ok: false, error: MESSAGE_SESSION_GONE };
  return { ok: true, userId: data.user.id };
}

/** One JSON line per event; never file names, text or keys. */
function logEvent(event: string, userId: string, documentId: string): void {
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
    // and keeps no documents row.
    const download = await client.storage.from(BUCKET).download(path.path);
    if (download.error || !download.data) {
      await removeObject(client, path.path);
      return { ok: false, error: MESSAGE_GENERIC };
    }
    const bytes = new Uint8Array(await download.data.arrayBuffer());
    if (bytes.byteLength > UPLOAD_LIMITS.maxBytes) {
      await removeObject(client, path.path);
      logEvent("document_rejected", user.userId, documentId);
      return { ok: false, error: messageTooBig(bytes.byteLength) };
    }
    if (bytes.byteLength === 0 || !hasPdfSignature(bytes)) {
      await removeObject(client, path.path);
      logEvent("document_rejected", user.userId, documentId);
      return { ok: false, error: MESSAGE_ONLY_PDF };
    }
    // A PDF that pdf.js cannot open is kept as extraction_failed below.
    pdf = await openPdf(bytes);
    if (pdf && pdf.numPages > UPLOAD_LIMITS.maxPages) {
      const pages = pdf.numPages;
      await removeObject(client, path.path);
      logEvent("document_rejected", user.userId, documentId);
      return { ok: false, error: messageTooManyPages(pages) };
    }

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
        page_count: pdf?.numPages ?? null,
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
      pageCount: number | null,
    ): ActionResult<RegisteredDocument> => ({
      ok: true,
      data: { id: documentId, fileName: fileName.data, status, pageCount },
    });

    const markFailed = async (): Promise<ActionResult<RegisteredDocument>> => {
      logEvent("document_extraction_failed", user.userId, documentId);
      const { error } = await client
        .from("documents")
        .update({ status: "extraction_failed" })
        .eq("id", documentId);
      if (error) return { ok: false, error: MESSAGE_GENERIC };
      return result("extraction_failed", pdf?.numPages ?? null);
    };

    // 7. Extraction: one document_pages row per page, page_number from 1.
    if (!pdf) return await markFailed();
    let texts: string[];
    try {
      ({ text: texts } = await extractText(pdf, { mergePages: false }));
      if (texts.length !== pdf.numPages) throw new Error("page count mismatch");
    } catch {
      return await markFailed();
    }

    const rows = texts.map((text, i) => ({
      user_id: user.userId,
      document_id: documentId,
      page_number: i + 1,
      text: cleanText(text),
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
      .update({ status: "ready", page_count: rows.length })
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
