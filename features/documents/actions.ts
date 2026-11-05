"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { MESSAGE_GENERIC, type ActionResult } from "./document-input";
import { registerDocumentWith, type RegisteredDocument } from "./register";

// The only writers of public.documents and public.document_pages. Runs with
// the caller's user-session client; validation, the user and notice checks,
// the limits and extraction live in register.ts. Never throws to the client.

/**
 * Registers a file the browser has uploaded to Storage at
 * <user_id>/<document_id>/<file>. `fileName` is the original name shown to
 * the student (the Storage key holds an ASCII-only version of it).
 */
export async function registerDocument(
  courseId: string,
  storagePath: string,
  fileName: string,
): Promise<ActionResult<RegisteredDocument>> {
  try {
    const result = await registerDocumentWith(await createClient(), {
      courseId,
      storagePath,
      fileName,
    });
    if (result.ok) revalidatePath("/courses", "layout");
    return result;
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}
