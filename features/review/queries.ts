import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isMark, type StoredMark } from "./queue";

// Reads for the review page (Story 3.1). Only flashcard_marks is read here;
// the cards themselves come from listFlashcards (features/generation). Takes
// the caller's user-session client, so RLS limits it to the caller's own
// marks. Never pass the admin client here. Throws on a database error (the
// page's error boundary handles it), like the other material reads.

export type ReviewClient = SupabaseClient<Database>;

/** The stored marks of the given cards (one per card at most). */
export async function listFlashcardMarks(
  client: ReviewClient,
  flashcardIds: readonly string[],
): Promise<StoredMark[]> {
  if (flashcardIds.length === 0) return [];
  const { data, error } = await client
    .from("flashcard_marks")
    .select("flashcard_id, mark, marked_at")
    .in("flashcard_id", [...flashcardIds]);
  if (error) throw new Error(`listFlashcardMarks failed: ${error.code}`);
  const marks: StoredMark[] = [];
  for (const row of data ?? []) {
    // An unknown value cannot happen (check constraint); it is skipped.
    if (!isMark(row.mark)) continue;
    marks.push({ flashcardId: row.flashcard_id, mark: row.mark, markedAt: row.marked_at });
  }
  return marks;
}
