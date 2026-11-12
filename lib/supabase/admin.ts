import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

// The privileged Supabase client (AD-3). It bypasses RLS, so only
// features/generation imports it (for job work after the request has
// ended); tests/security/admin-imports.test.ts enforces that. Every row it
// writes is stamped with the user_id read from the generation_jobs row.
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
