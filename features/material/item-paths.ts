import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

// Shared by edit-actions.ts and delete-actions.ts (Story 4.1 + 4.2): the
// four material tables, the route of each one's list, the read of an
// item's Document (and for a Question its Course), and the pages refreshed
// after a successful edit or delete (spec-4 section 3; also after the
// review E2/E3/E9 failures, see edit-actions.ts and delete-actions.ts): the item's material
// page, the Document page and, for a Question only, the Course page (Weak
// Points). Reads use the caller's user-session client, so RLS hides
// another student's rows. Not a Server Action module: nothing here is
// callable from the client.

export type MaterialClient = SupabaseClient<Database>;

export type MaterialTable = "summary_points" | "key_concepts" | "flashcards" | "questions";

/** The material route segment of each table's list. */
const ROUTE_OF: Record<MaterialTable, string> = {
  summary_points: "sammendrag",
  key_concepts: "nokkelbegreper",
  flashcards: "flashcards",
  questions: "sporsmal",
};

export type ItemPlace = { documentId: string; courseId: string | null };

/**
 * The Document (and for a Question its Course) of one of the caller's
 * items, or null when the row is unknown or not the caller's. Throws on a
 * database error.
 */
export async function itemPlace(
  client: MaterialClient,
  table: MaterialTable,
  id: string,
): Promise<ItemPlace | null> {
  const { data, error } = await client.from(table).select("document_id").eq("id", id).maybeSingle();
  if (error) throw new Error(`itemPlace failed: ${error.code}`);
  if (!data) return null;
  if (table !== "questions") return { documentId: data.document_id, courseId: null };
  const document = await client
    .from("documents")
    .select("course_id")
    .eq("id", data.document_id)
    .maybeSingle();
  if (document.error) throw new Error(`itemPlace failed: ${document.error.code}`);
  return { documentId: data.document_id, courseId: document.data?.course_id ?? null };
}

/** Refreshes the pages that show the item (spec-4 section 3). */
export function refreshItemPages(table: MaterialTable, place: ItemPlace | null): void {
  if (!place) {
    // The place is unknown (it could not be read after a write, the item is
    // gone or not the caller's, or the RPC's answer was unreadable):
    // refresh every Document page instead of leaving a stale list.
    revalidatePath("/documents/[documentId]", "layout");
    if (table === "questions") revalidatePath("/courses/[courseId]", "page");
    return;
  }
  revalidatePath(`/documents/${place.documentId}/${ROUTE_OF[table]}`);
  revalidatePath(`/documents/${place.documentId}`);
  if (table === "questions" && place.courseId) revalidatePath(`/courses/${place.courseId}`);
}
