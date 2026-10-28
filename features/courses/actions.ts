"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import {
  MESSAGE_GENERIC,
  type ActionResult,
  type Course,
} from "./course-input";
import {
  createCourseWith,
  deleteCourseWith,
  renameCourseWith,
} from "./mutations";

// The only writers of public.courses. Each runs with the caller's
// user-session client; validation, the user check and error mapping live in
// mutations.ts. None of these throw to the client.

async function run<T>(
  operation: (
    client: Awaited<ReturnType<typeof createClient>>,
  ) => Promise<ActionResult<T>>,
): Promise<ActionResult<T>> {
  try {
    const result = await operation(await createClient());
    if (result.ok) revalidatePath("/courses", "layout");
    return result;
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}

export async function createCourse(name: string): Promise<ActionResult<Course>> {
  return run((client) => createCourseWith(client, { name }));
}

export async function renameCourse(
  id: string,
  name: string,
): Promise<ActionResult<Course>> {
  return run((client) => renameCourseWith(client, { id, name }));
}

export async function deleteCourse(
  id: string,
): Promise<ActionResult<{ id: string }>> {
  return run((client) => deleteCourseWith(client, { id }));
}
