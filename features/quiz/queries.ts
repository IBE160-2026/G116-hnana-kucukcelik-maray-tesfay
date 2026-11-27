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

// Story 5.2 (FR27, spec decisions 6, 8, 10): the reads of the weak-points
// quiz (/courses/[courseId]/quiz/[attemptId]). Same rules as above: the
// caller's user-session client, RLS limits every read to the caller's own
// rows, throws on a database error. The membership, the answers and the
// skips are read in pages of PAGE_SIZE rows in a stable order, so a set
// larger than PostgREST's max_rows (1000) is never cut silently.

/** Rows asked for per request (PostgREST's max_rows today). */
export const PAGE_SIZE = 1000;

/**
 * Every row of a ranged read, page by page, until a page comes back EMPTY
 * (review E2/V8). The next page starts after the rows actually returned,
 * so a server max_rows below PAGE_SIZE (a short but not final page) never
 * skips or cuts rows; it only costs one more request at the end.
 */
export async function readAllPages<T>(
  what: string,
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; ) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`${what} failed: ${error.code}`);
    const batch = data ?? [];
    if (batch.length === 0) return rows;
    rows.push(...batch);
    from += batch.length;
  }
}

/**
 * The caller's weak-points attempt `attemptId` in this Course (document_id
 * null), or null when it does not exist, is another student's (RLS),
 * belongs to another Course or is a Document's attempt. `attemptId` must
 * already be a valid UUID.
 */
export async function getCourseQuizAttempt(
  client: QuizClient,
  courseId: string,
  attemptId: string,
): Promise<QuizAttempt | null> {
  const { data, error } = await client
    .from("quiz_attempts")
    .select("id, finished_at, score, total, weak_point_count_after")
    .eq("id", attemptId)
    .eq("course_id", courseId)
    .is("document_id", null)
    .maybeSingle();
  if (error) throw new Error(`getCourseQuizAttempt failed: ${error.code}`);
  if (!data) return null;
  return {
    id: data.id,
    finishedAt: data.finished_at,
    score: data.score,
    total: data.total,
    weakPointCountAfter: data.weak_point_count_after,
  };
}

/**
 * The Question ids of a weak-points attempt's snapshot, in its stored
 * `position` order (spec decision 8): quiz_attempt_questions, which only
 * start_weak_points_quiz writes.
 */
export async function listAttemptQuestionIds(
  client: QuizClient,
  attemptId: string,
): Promise<string[]> {
  const rows = await readAllPages("listAttemptQuestionIds", (from, to) =>
    client
      .from("quiz_attempt_questions")
      .select("question_id, position")
      .eq("attempt_id", attemptId)
      .order("position")
      .range(from, to),
  );
  return rows.map((row) => row.question_id);
}

/** listAnsweredQuestionIds, read in pages (a weak-points attempt has no upper bound). */
export async function listAllAnsweredQuestionIds(
  client: QuizClient,
  attemptId: string,
): Promise<string[]> {
  const rows = await readAllPages("listAllAnsweredQuestionIds", (from, to) =>
    client
      .from("question_answers")
      .select("question_id")
      .eq("attempt_id", attemptId)
      .order("question_id")
      .range(from, to),
  );
  return rows.map((row) => row.question_id);
}

/** listSkippedQuestionIds, read in pages. */
export async function listAllSkippedQuestionIds(
  client: QuizClient,
  attemptId: string,
): Promise<string[]> {
  const rows = await readAllPages("listAllSkippedQuestionIds", (from, to) =>
    client
      .from("question_skips")
      .select("question_id")
      .eq("attempt_id", attemptId)
      .order("question_id")
      .range(from, to),
  );
  return rows.map((row) => row.question_id);
}
