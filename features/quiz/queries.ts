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


// Story 5.3 (FR25, spec decisions 1, 4, 11–13): the quiz history of a
// Course and the trend of its Weak Points. Same rules as above: the
// caller's user-session client (RLS: quiz_attempts_owner_all limits every
// read to the caller's own attempts), never the admin client; throws on a
// database error. No RPC and no new column: every number is the stored
// weak_point_count_after of a finished attempt.

/** The most attempts the Course page lists (decision 4: no "vis flere"). */
export const QUIZ_HISTORY_LIMIT = 20;

/**
 * How long each of getPreviousWeakPointCount's two reads may take (review
 * B3 = E1): it runs after the answer is stored, so a hanging connection
 * must not push the action past the client's ANSWER_TIMEOUT_MS. An abort
 * comes back from postgrest-js as `{ error }`, so it ends as null.
 */
export const PREVIOUS_COUNT_TIMEOUT_MS = 3000;

/**
 * A failed Story 5.3 read, with the PostgREST SQLSTATE as a field (review
 * B5); `code` is undefined when there is none (a network error or an
 * abort comes back with an empty code).
 */
export class QuizReadError extends Error {
  readonly code: string | undefined;
  constructor(what: string, code: string | undefined) {
    super(`${what} failed: ${code || "no code"}`);
    this.name = "QuizReadError";
    this.code = code || undefined;
  }
}

/** The code of a QuizReadError, or undefined for any other error (review B5). */
export function quizReadErrorCode(error: unknown): string | undefined {
  return error instanceof QuizReadError ? error.code : undefined;
}

/**
 * A JSON log line with ids and an optional code; a missing code is left
 * out, never written as "undefined" (review B5).
 */
export function logQuizRead(
  event: string,
  ids: { userId?: string; attemptId?: string; questionId?: string; courseId?: string },
  code?: string,
): void {
  console.info(JSON.stringify({ event, ...ids, ...(code ? { code } : {}) }));
}

/** One finished attempt in the Course page's history. */
export type QuizHistoryEntry = {
  id: string;
  /** The Document of a Document quiz; null for a weak-points quiz. */
  documentId: string | null;
  /** The Document's file name; null for a weak-points quiz. */
  documentName: string | null;
  finishedAt: string;
  score: number;
  total: number;
  weakPointCountAfter: number | null;
};

/**
 * The caller's finished attempts of both types in this Course, newest
 * first (finished_at desc, id desc, so equal timestamps have one order),
 * at most QUIZ_HISTORY_LIMIT (decision 12). Unfinished attempts are left
 * out. The Document's name is embedded through quiz_attempts_document_fkey
 * (null for a weak-points attempt). Rows 1 and 2 are also the Course
 * trend (Y and X, decision 6). Throws a QuizReadError on a database error.
 */
export async function listCourseQuizHistory(
  client: QuizClient,
  courseId: string,
): Promise<QuizHistoryEntry[]> {
  const { data, error } = await client
    .from("quiz_attempts")
    .select("id, document_id, finished_at, score, total, weak_point_count_after, documents(file_name)")
    .eq("course_id", courseId)
    .not("finished_at", "is", null)
    .order("finished_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(QUIZ_HISTORY_LIMIT);
  if (error) throw new QuizReadError("listCourseQuizHistory", error.code);
  return (data ?? []).flatMap((row) =>
    row.finished_at === null
      ? []
      : [
          {
            id: row.id,
            documentId: row.document_id,
            documentName: row.documents?.file_name ?? null,
            finishedAt: row.finished_at,
            score: row.score ?? 0,
            total: row.total ?? 0,
            weakPointCountAfter: row.weak_point_count_after,
          },
        ],
  );
}

/**
 * The Course page's history, never breaking the page (review B4 = E3,
 * the principle of decision 14): a failed read (an error result or a
 * throw) is logged as quiz_history_failed and gives an empty list, so the
 * page is shown without "Tidligere quizer".
 */
export async function listCourseQuizHistoryOrEmpty(
  client: QuizClient,
  courseId: string,
): Promise<QuizHistoryEntry[]> {
  try {
    return await listCourseQuizHistory(client, courseId);
  } catch (error) {
    logQuizRead("quiz_history_failed", { courseId }, quizReadErrorCode(error));
    return [];
  }
}

/**
 * X of the score screen's trend (decision 13): the weak_point_count_after
 * of the finished attempt in the same Course right before `attemptId` by
 * (finished_at, id), of either type (decision 2). Relative to the attempt
 * shown, not to the newest, so reloading an older attempt shows its own
 * trend. Null when the attempt does not exist, is another student's
 * (RLS), is unfinished, or is the first finished one in its Course. Each
 * read is aborted after PREVIOUS_COUNT_TIMEOUT_MS. `attemptId` must
 * already be a valid UUID. Throws a QuizReadError on a database error.
 */
export async function getPreviousWeakPointCount(
  client: QuizClient,
  attemptId: string,
): Promise<number | null> {
  const own = await client
    .from("quiz_attempts")
    .select("id, course_id, finished_at")
    .eq("id", attemptId)
    .abortSignal(AbortSignal.timeout(PREVIOUS_COUNT_TIMEOUT_MS))
    .maybeSingle();
  if (own.error) throw new QuizReadError("getPreviousWeakPointCount", own.error.code);
  if (!own.data || own.data.finished_at === null) return null;
  // Quoted, as `admit` in short-answer-action.ts does: the timestamp's
  // "+00:00" and its colons must not break the or() filter.
  const at = JSON.stringify(own.data.finished_at);
  const previous = await client
    .from("quiz_attempts")
    .select("id, weak_point_count_after")
    .eq("course_id", own.data.course_id)
    .not("finished_at", "is", null)
    .or(`finished_at.lt.${at},and(finished_at.eq.${at},id.lt.${own.data.id})`)
    .order("finished_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .abortSignal(AbortSignal.timeout(PREVIOUS_COUNT_TIMEOUT_MS));
  if (previous.error) throw new QuizReadError("getPreviousWeakPointCount", previous.error.code);
  return previous.data?.[0]?.weak_point_count_after ?? null;
}

/**
 * getPreviousWeakPointCount for the score screen, which must never break
 * on it (decision 14): a failed, aborted or throwing read gives null (no
 * trend; the score is what matters and it is already stored) and is
 * logged with ids and the SQLSTATE only (none when there is no code).
 */
export async function previousWeakPointCountOrNull(
  client: QuizClient,
  attemptId: string,
  ids: { userId?: string; questionId?: string } = {},
): Promise<number | null> {
  try {
    return await getPreviousWeakPointCount(client, attemptId);
  } catch (error) {
    logQuizRead("quiz_previous_count_failed", { ...ids, attemptId }, quizReadErrorCode(error));
    return null;
  }
}

/**
 * Review B6 = E4 = V3: a finished attempt without weak_point_count_after
 * (unreachable: the finishing UPDATE always sets it) is logged as
 * quiz_weak_point_count_missing. The UI is unchanged: no trend, and the
 * button is unavailable.
 */
export function warnIfWeakPointCountMissing(
  finished: boolean,
  weakPointCountAfter: number | null,
  ids: { userId?: string; attemptId: string; questionId?: string },
): void {
  if (finished && weakPointCountAfter === null) {
    logQuizRead("quiz_weak_point_count_missing", ids);
  }
}
