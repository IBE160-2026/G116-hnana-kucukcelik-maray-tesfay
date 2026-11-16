import {
  BUCKET,
  MESSAGE_DOCUMENT_NOT_FOUND,
  MESSAGE_GENERIC,
  uuidSchema,
  type ActionResult,
} from "./document-input";
import { logEvent, requireUser, type DocumentsClient } from "./register";

// The logic behind the createSourceSignedUrl Server Action (Story 2.6, FR18,
// AD-5): a short-lived signed URL for one of the caller's stored Documents,
// so the source view can render the original PDF in the browser. It takes the
// caller's user-session client (never an admin client): RLS on `documents`
// hides a foreign row, and the Storage policy (documents_owner_select) refuses
// to sign a foreign object, so there is no ownership check of its own. No page
// parameter: a signed URL covers the whole file. The caller fetches a fresh
// URL on every open, page change and retry. Never throws; logs ids only.

/**
 * Lifetime of a signed URL. The source view asks for a new one on every
 * open, page change and retry, so this only has to outlive one page load
 * (pdf.js may make range requests while the page is open). 300 s by human
 * decision (review 2026-11-16); pinned by a unit test.
 */
export const SOURCE_URL_TTL_SECONDS = 300;

export async function createSourceSignedUrlWith(
  client: DocumentsClient,
  documentId: unknown,
): Promise<ActionResult<{ url: string }>> {
  const id = uuidSchema.safeParse(documentId);
  if (!id.success) return { ok: false, error: MESSAGE_DOCUMENT_NOT_FOUND };

  const user = await requireUser(client);
  if (!user.ok) return user;

  const { data, error } = await client
    .from("documents")
    .select("storage_path")
    .eq("id", id.data)
    .maybeSingle();
  if (error) {
    logEvent("source_url_lookup_failed", user.userId, id.data);
    return { ok: false, error: MESSAGE_GENERIC };
  }
  if (!data) return { ok: false, error: MESSAGE_DOCUMENT_NOT_FOUND };

  const signed = await client.storage
    .from(BUCKET)
    .createSignedUrl(data.storage_path, SOURCE_URL_TTL_SECONDS);
  if (signed.error || !signed.data?.signedUrl) {
    logEvent("source_url_sign_failed", user.userId, id.data);
    return { ok: false, error: MESSAGE_GENERIC };
  }
  return { ok: true, data: { url: signed.data.signedUrl } };
}
