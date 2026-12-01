import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

// The Document's page text for Q&A (AD-5: document_pages is the only text
// source), read with the user's own session, so RLS decides access.

type QaClient = SupabaseClient<Database>;

export type QaPage = { page_number: number; text: string };

/** Every page of the Document, in page order. Throws on a read error. */
export async function listDocumentPages(client: QaClient, documentId: string): Promise<QaPage[]> {
  const { data, error } = await client
    .from("document_pages")
    .select("page_number, text")
    .eq("document_id", documentId)
    .order("page_number", { ascending: true });
  if (error) throw new Error(`listDocumentPages failed: ${error.code}`);
  return data ?? [];
}
