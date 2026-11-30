import type { SupabaseClient } from "@supabase/supabase-js";
import { IDS_PER_REQUEST } from "@/features/generation";
import type { Database } from "@/lib/supabase/database.types";
import { isMark, type StoredMark } from "./queue";

// Reads for the review page (Story 3.1). Only flashcard_marks is read here;
// the cards themselves come from listFlashcards (features/generation). Takes
// the caller's user-session client, so RLS limits it to the caller's own
// marks. Never pass the admin client here. Throws on a database error (the
// page's error boundary handles it), like the other material reads.

export type ReviewClient = SupabaseClient<Database>;

/**
 * The stored marks of the given cards (one per card at most). Story 5.4
 * (spec decision 18): read in chunks of IDS_PER_REQUEST card ids, one `in`
 * filter per chunk, so a Course review's many cards never build an
 * over-long URL. A chunk gives at most IDS_PER_REQUEST rows (one mark per
 * card, flashcard_id is unique), far below max_rows, so no paging. A
 * Document review (at most 60 cards) is still one request.
 */
export async function listFlashcardMarks(
  client: ReviewClient,
  flashcardIds: readonly string[],
): Promise<StoredMark[]> {
  if (flashcardIds.length === 0) return [];
  const ids = [...flashcardIds];
  const rows = [];
  for (let start = 0; start < ids.length; start += IDS_PER_REQUEST) {
    const { data, error } = await client
      .from("flashcard_marks")
      .select("flashcard_id, mark, marked_at")
      .in("flashcard_id", ids.slice(start, start + IDS_PER_REQUEST));
    if (error) throw new Error(`listFlashcardMarks failed: ${error.code}`);
    rows.push(...(data ?? []));
  }
  const marks: StoredMark[] = [];
  for (const row of rows) {
    // An unknown value cannot happen (check constraint); it is skipped.
    if (!isMark(row.mark)) continue;
    marks.push({ flashcardId: row.flashcard_id, mark: row.mark, markedAt: row.marked_at });
  }
  return marks;
}
