import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { MESSAGE_GENERIC } from "@/features/courses/course-input";
import {
  createCourseWith,
  deleteCourseWith,
  renameCourseWith,
} from "@/features/courses/mutations";
import type { CoursesClient } from "@/features/courses/queries";

// Matrix row "Other failure": a database or network error never reaches the
// user raw; every action answers with the generic Norwegian message.

const COURSE_ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const loggedIn = { data: { user: { id: "user-1" } }, error: null };

/** A query chain that resolves to `result` (or rejects) at any terminal call. */
function chain(result: () => Promise<unknown>) {
  const builder: Record<string, unknown> = {};
  for (const method of ["insert", "update", "delete", "select", "eq"]) {
    builder[method] = () => builder;
  }
  builder.single = result;
  builder.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
    result().then(resolve, reject);
  return builder;
}

function fakeClient(options: {
  getUser?: () => Promise<unknown>;
  query?: () => Promise<unknown>;
}): CoursesClient {
  return {
    auth: { getUser: options.getUser ?? (async () => loggedIn) },
    from: () => chain(options.query ?? (async () => ({ data: [], error: null }))),
  } as unknown as CoursesClient;
}

const allActions = (client: CoursesClient) => [
  createCourseWith(client, { name: "IBE160" }),
  renameCourseWith(client, { id: COURSE_ID, name: "IBE160" }),
  deleteCourseWith(client, { id: COURSE_ID }),
];

describe("course actions on failure", () => {
  it("map a database error to the generic message", async () => {
    const client = fakeClient({
      query: async () => ({ data: null, error: { code: "XX000", message: "raw" } }),
    });
    for (const result of await Promise.all(allActions(client))) {
      expect(result).toEqual({ ok: false, error: MESSAGE_GENERIC });
    }
  });

  it("map a thrown network error to the generic message", async () => {
    const client = fakeClient({
      query: async () => {
        throw new TypeError("fetch failed");
      },
    });
    for (const result of await Promise.all(allActions(client))) {
      expect(result).toEqual({ ok: false, error: MESSAGE_GENERIC });
    }
  });

  it("treat a network error in the user check as generic, not as logged out", async () => {
    const client = fakeClient({
      getUser: async () => ({
        data: { user: null },
        error: new AuthRetryableFetchError("fetch failed", 0),
      }),
    });
    for (const result of await Promise.all(allActions(client))) {
      expect(result).toEqual({ ok: false, error: MESSAGE_GENERIC });
    }
  });
});
