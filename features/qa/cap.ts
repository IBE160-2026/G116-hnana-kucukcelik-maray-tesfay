// The Document Q&A daily cap (Story 6.1, NFR10, AD-7; spec 6 Decision 9).
// Pure: no Supabase, Next.js or AI imports, so client components can use it.
//
// This constant is NOT where the cap is enforced: reserve_qa_call
// (supabase/migrations/20261201170000_qa_calls.sql) counts the caller's
// 'qa' rows since Europe/Oslo midnight under a per-user lock and refuses the
// 51st without writing a row. There is no application-side admit/rank check
// for Q&A (unlike short-answer feedback, features/quiz/cap.ts). The number
// is kept here for the UI text and the tests, which check that it matches
// the migration.

/** Q&A attempts per student per Europe/Oslo day; every attempt counts. */
export const DAILY_QA_CAP = 50;
