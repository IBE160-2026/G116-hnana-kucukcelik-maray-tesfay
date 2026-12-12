import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import {
  removeDocumentObjects,
  runDocumentCleanup,
  storagePathsForCourse,
} from "@/features/documents";
import {
  MESSAGE_GENERIC,
  MESSAGE_NOT_FOUND,
  MESSAGE_SESSION_GONE,
  isCourseId,
  parseCourseName,
  type ActionResult,
  type Course,
} from "./course-input";
import type { CoursesClient } from "./queries";

// The logic behind the Server Actions in actions.ts. It takes a Supabase
// client so tests can run it with real user clients (Server Actions need
// request cookies, which Vitest does not have). Every function validates
// first, then checks the user, never throws and returns safe Norwegian text.

const COURSE_COLUMNS = "id, name, created_at";

type UserCheck = { ok: true; userId: string } | { ok: false; error: string };

async function requireUser(client: CoursesClient): Promise<UserCheck> {
  const { data, error } = await client.auth.getUser();
  if (error && isAuthRetryableFetchError(error)) {
    return { ok: false, error: MESSAGE_GENERIC };
  }
  if (error || !data.user) return { ok: false, error: MESSAGE_SESSION_GONE };
  return { ok: true, userId: data.user.id };
}

export async function createCourseWith(
  client: CoursesClient,
  input: { name: unknown },
): Promise<ActionResult<Course>> {
  try {
    const name = parseCourseName(input.name);
    if (!name.ok) return name;

    const user = await requireUser(client);
    if (!user.ok) return user;

    const { data, error } = await client
      .from("courses")
      .insert({ user_id: user.userId, name: name.data })
      .select(COURSE_COLUMNS)
      .single();
    if (error || !data) return { ok: false, error: MESSAGE_GENERIC };
    return { ok: true, data };
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}

export async function renameCourseWith(
  client: CoursesClient,
  input: { id: unknown; name: unknown },
): Promise<ActionResult<Course>> {
  try {
    const name = parseCourseName(input.name);
    if (!name.ok) return name;
    if (!isCourseId(input.id)) return { ok: false, error: MESSAGE_NOT_FOUND };

    const user = await requireUser(client);
    if (!user.ok) return user;

    // RLS hides other users' rows, so a foreign id updates 0 rows.
    const { data, error } = await client
      .from("courses")
      .update({ name: name.data })
      .eq("id", input.id)
      .select(COURSE_COLUMNS);
    if (error) return { ok: false, error: MESSAGE_GENERIC };
    if (!data || data.length === 0) {
      return { ok: false, error: MESSAGE_NOT_FOUND };
    }
    return { ok: true, data: data[0] };
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}

/**
 * Deletes one of the caller's Courses with its Documents, pages (cascade)
 * and the Documents' Storage objects (FR5): the Storage keys are read first,
 * then the Course row is deleted, then the objects are removed and the
 * Document cleanup runs. A failed object removal or cleanup does not fail
 * the delete; the orphan cleanup removes such objects later.
 */
export async function deleteCourseWith(
  client: CoursesClient,
  input: { id: unknown },
  now: Date = new Date(),
): Promise<ActionResult<{ id: string }>> {
  try {
    if (!isCourseId(input.id)) return { ok: false, error: MESSAGE_NOT_FOUND };

    const user = await requireUser(client);
    if (!user.ok) return user;

    // Before the delete: the cascade removes the documents rows.
    const paths = await storagePathsForCourse(client, input.id);
    if (paths === null) return { ok: false, error: MESSAGE_GENERIC };

    const { data, error } = await client
      .from("courses")
      .delete()
      .eq("id", input.id)
      .select("id");
    if (error) return { ok: false, error: MESSAGE_GENERIC };
    if (!data || data.length === 0) {
      return { ok: false, error: MESSAGE_NOT_FOUND };
    }

    await removeDocumentObjects(client, user.userId, paths);
    await runDocumentCleanup(client, now, user.userId);
    return { ok: true, data: { id: data[0].id } };
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}
