// Reading every row of a PostgREST select, page by page, so a result
// larger than PostgREST's max_rows (1000) is never cut silently. Moved
// unchanged from features/quiz/queries.ts (Story 5.2, review E2/V8) to a
// shared module in Story 5.4 (spec decision 17): the Course review's card
// read (features/generation) uses it too. No Supabase client of its own:
// the caller passes the ranged read, with its own (user-session) client.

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
