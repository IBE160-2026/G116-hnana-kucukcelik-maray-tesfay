import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import type { Database } from "@/lib/supabase/database.types";

// Shared helpers for tests that talk to the Supabase dev project.
// The dev project allows ~30 sign-ups/sign-ins per 5 minutes per IP, so keep
// the number of created users small and always clean up with deleteTestUsers.

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const secretKey = process.env.SUPABASE_SECRET_KEY;

if (!url || !publishableKey || !secretKey) {
  throw new Error(
    "Mangler NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY eller SUPABASE_SECRET_KEY i .env.local",
  );
}

const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

/** A fresh user-session client (publishable key), like the browser uses. */
export function userClient(): SupabaseClient<Database> {
  return createClient<Database>(url!, publishableKey!, noSession);
}

// Test-only admin client, used for cleanup. App code must never do this.
const admin = createClient<Database>(url, secretKey, noSession);

/** The test-only admin client (bypasses RLS), for checking cleanup. */
export function testAdminClient(): SupabaseClient<Database> {
  return admin;
}

/** A random address on a domain Supabase's email validator accepts. */
export function randomEmail(prefix: string): string {
  return `${prefix}-${randomUUID()}@aistudybuddy-test.dev`;
}

export function randomPassword(): string {
  return `Test-${randomUUID()}`;
}

export type TestUser = {
  client: SupabaseClient<Database>;
  id: string;
  email: string;
  password: string;
};

/** Signs up a new user; the returned client holds that user's session. */
export async function signUpRandomUser(prefix: string): Promise<TestUser> {
  const client = userClient();
  const email = randomEmail(prefix);
  const password = randomPassword();
  const { data, error } = await client.auth.signUp({ email, password });
  if (error || !data.user || !data.session) {
    throw new Error(`Sign-up failed: ${error?.code ?? "no session"}`);
  }
  return { client, id: data.user.id, email, password };
}

/** Deletes every given user; throws once at the end if any deletion failed. */
export async function deleteTestUsers(ids: string[]): Promise<void> {
  const failures: string[] = [];
  for (const id of ids) {
    try {
      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) failures.push(`${id}: ${error.code ?? error.status}`);
    } catch (e) {
      failures.push(`${id}: ${e instanceof Error ? e.name : "unknown error"}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `Failed to delete ${failures.length} of ${ids.length} test users: ${failures.join(", ")}`,
    );
  }
}
