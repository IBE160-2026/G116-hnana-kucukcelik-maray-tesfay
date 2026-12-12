import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isCourseId, sortCourses, type Course } from "./course-input";

// Reads take the caller's user-session client, so RLS limits them to the
// caller's own Courses. Never pass an admin client here.

export type CoursesClient = SupabaseClient<Database>;

const COURSE_COLUMNS = "id, name, created_at";

/**
 * The caller's Courses in Norwegian alphabetical order (ties: oldest first).
 * Sorted here because PostgREST `order` cannot set a collation.
 * Throws on a database error; pages let the error boundary handle it.
 */
export async function listCourses(client: CoursesClient): Promise<Course[]> {
  const { data, error } = await client.from("courses").select(COURSE_COLUMNS);
  if (error) throw new Error(`listCourses failed: ${error.code}`);
  return sortCourses(data ?? []);
}

/**
 * The Course with this id, or null when it does not exist, belongs to
 * someone else, or the id is not a uuid.
 */
export async function getCourse(
  client: CoursesClient,
  id: string,
): Promise<Course | null> {
  if (!isCourseId(id)) return null;
  const { data, error } = await client
    .from("courses")
    .select(COURSE_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`getCourse failed: ${error.code}`);
  return data;
}
