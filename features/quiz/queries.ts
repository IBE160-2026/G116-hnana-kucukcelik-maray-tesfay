import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

// Reads for the quiz page (Story 3.2): the attempt and which Questions it
// already has an answer for, or (Story 3.3) has skipped (to rebuild the
// attempt on a reload, Decision 9). They take the caller's user-session client, so RLS limits them to
// the caller's own rows. Never pass the admin client here. They throw on a
// database error (the page's error boundary handles it), like the other
// material reads. Only features/quiz reads quiz_attempts,
// question_answers and question_skips.

export type QuizClient = SupabaseClient<Database>;

export type QuizAttempt = {
  id: string;
  finishedAt: string | null;
  score: number | null;
  total: number | null;
  weakPointCountAfter: number | null;
};

/**
 * The caller's attempt `attemptId` of this Document, or null when it does
 * not exist, is another student's (RLS) or belongs to another Document.
 * `attemptId` must already be a valid UUID (loadQuiz checks it), or
 * PostgREST answers 22P02 and this throws.
 */
export async function getQuizAttempt(
  client: QuizClient,
  documentId: string,
  attemptId: string,
): Promise<QuizAttempt | null> {
  const { data, error } = await client
    .from("quiz_attempts")
    .select("id, finished_at, score, total, weak_point_count_after")
    .eq("id", attemptId)
    .eq("document_id", documentId)
    .maybeSingle();
  if (error) throw new Error(`getQuizAttempt failed: ${error.code}`);
  if (!data) return null;
  return {
    id: data.id,
    finishedAt: data.finished_at,
    score: data.score,
    total: data.total,
    weakPointCountAfter: data.weak_point_count_after,
  };
}

/** The ids of the Questions this attempt already has an answer for. */
export async function listAnsweredQuestionIds(
  client: QuizClient,
  attemptId: string,
): Promise<string[]> {
  const { data, error } = await client
    .from("question_answers")
    .select("question_id")
    .eq("attempt_id", attemptId);
  if (error) throw new Error(`listAnsweredQuestionIds failed: ${error.code}`);
  return (data ?? []).map((row) => row.question_id);
}

/**
 * The ids of the short-answer Questions this attempt has skipped ("Hopp
 * over", Story 3.3): a reload counts them as handled, like answered ones.
 */
export async function listSkippedQuestionIds(
  client: QuizClient,
  attemptId: string,
): Promise<string[]> {
  const { data, error } = await client
    .from("question_skips")
    .select("question_id")
    .eq("attempt_id", attemptId);
  if (error) throw new Error(`listSkippedQuestionIds failed: ${error.code}`);
  return (data ?? []).map((row) => row.question_id);
}
