// The limits of a short answer (Story 3.3). Pure: no Supabase, Next.js or
// AI imports, so the client components can use them too.

/**
 * Short-answer evaluations per student per Europe/Oslo day (AD-7, FR24),
 * counted from ai_calls rows with kind 'feedback' before each Claude call;
 * every Claude attempt counts, successful or not (Decision 3).
 */
export const DAILY_FEEDBACK_CAP = 200;

/** The longest short answer (characters), as the question_answers check. */
export const ANSWER_MAX_LENGTH = 4000;

/**
 * True when a reserved feedback call whose rank among today's feedback rows
 * (ordered by created_at, id; the reservation itself included) is `rank`
 * may run: rank 1..200 (review E1/B2).
 */
export function admittedAtRank(rank: number): boolean {
  return rank >= 1 && rank <= DAILY_FEEDBACK_CAP;
}

/** True when `used` feedback calls today leave none for a new one. */
export function feedbackCapReached(used: number): boolean {
  return used >= DAILY_FEEDBACK_CAP;
}
