import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

// The privileged Supabase client (AD-3). It bypasses RLS, so only
// features/generation imports it (for job work after the request has
// ended; every row it writes is stamped with the user_id read from the
// generation_jobs row) and, since Story 3.3, exactly two features/quiz
// Server Actions: short-answer-action.ts and skip-action.ts, only for the
// short_answer_context, submit_short_answer and skip_question RPCs (service
// role only, p_user_id from supabase.auth.getUser()) and as ctx.db for the
// ai_calls row lib/ai writes (kind 'feedback').
// tests/security/admin-imports.test.ts and quiz-structure.test.ts enforce
// that.
// Server-only: SUPABASE_SECRET_KEY (sb_secret_…) never reaches the browser.

export type AdminClient = SupabaseClient<Database>;

export function createAdminClient(): AdminClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secretKey) {
    throw new Error("createAdminClient: missing Supabase configuration");
  }
  return createClient<Database>(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** True when the admin client can be created (values never returned). */
export function isAdminConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      process.env.SUPABASE_SECRET_KEY?.trim(),
  );
}
