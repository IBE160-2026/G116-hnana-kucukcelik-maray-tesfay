// Pure helpers for Courses: name/id validation, safe Norwegian messages and
// list ordering. No Supabase or Next.js imports, so it can be unit-tested.

import { z } from "zod";

export const MAX_COURSE_NAME_LENGTH = 100;

export const MESSAGE_NAME_EMPTY = "Kursnavnet kan ikke være tomt.";
export const MESSAGE_NAME_TOO_LONG = "Kursnavnet kan ha maks 100 tegn.";
export const MESSAGE_NOT_FOUND = "Fant ikke kurset.";
export const MESSAGE_SESSION_GONE = "Du må logge inn på nytt.";
export const MESSAGE_GENERIC = "Noe gikk galt. Prøv igjen.";

export type Course = {
  id: string;
  name: string;
  created_at: string;
};

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

// Duplicates are allowed: there is no uniqueness check anywhere.
export const courseNameSchema = z
  .string({ error: MESSAGE_NAME_EMPTY })
  .trim()
  .min(1, { error: MESSAGE_NAME_EMPTY })
  .max(MAX_COURSE_NAME_LENGTH, { error: MESSAGE_NAME_TOO_LONG });

// Any 8-4-4-4-12 hex id. Anything else can never match a Course.
export const courseIdSchema = z.guid();

/** Trimmed name, or the Norwegian message to show. */
export function parseCourseName(input: unknown): ActionResult<string> {
  const result = courseNameSchema.safeParse(input);
  if (result.success) return { ok: true, data: result.data };
  return { ok: false, error: result.error.issues[0]?.message ?? MESSAGE_GENERIC };
}

/** True when the value is shaped like a Course id. */
export function isCourseId(input: unknown): input is string {
  return courseIdSchema.safeParse(input).success;
}

// Norwegian collation: æ, ø, å after z; case-insensitive.
const collator = new Intl.Collator("nb", { sensitivity: "base" });

export function compareCourses(a: Course, b: Course): number {
  return (
    collator.compare(a.name, b.name) ||
    Date.parse(a.created_at) - Date.parse(b.created_at)
  );
}

/** A sorted copy: name (Norwegian order), then oldest first. */
export function sortCourses<T extends Course>(courses: readonly T[]): T[] {
  return [...courses].sort(compareCourses);
}
