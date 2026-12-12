"use server";

import { createClient } from "@/lib/supabase/server";
import { MESSAGE_GENERIC, type ActionResult } from "./document-input";
import { createSourceSignedUrlWith } from "./source-url";

// The source view's Server Action (Story 2.6): a fresh signed URL for the
// caller's own Document, created with the user-session client (AD-5). The
// logic lives in source-url.ts. Never throws to the client.

export async function createSourceSignedUrl(
  documentId: string,
): Promise<ActionResult<{ url: string }>> {
  try {
    return await createSourceSignedUrlWith(await createClient(), documentId);
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}
