import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { acknowledgeNoticeWith } from "@/features/account/notice";
import {
  BUCKET,
  buildStoragePath,
} from "@/features/documents/document-input";
import { registerDocumentWith } from "@/features/documents/register";
import { makeNumberedPdf } from "../helpers/pdf";
import {
  MESSAGE_NOT_FOUND,
  MESSAGE_SESSION_GONE,
  type Course,
} from "@/features/courses/course-input";
import {
  createCourseWith,
  deleteCourseWith,
  renameCourseWith,
} from "@/features/courses/mutations";
import { getCourse, listCourses } from "@/features/courses/queries";
import {
  deleteTestUsers,
  signUpRandomUser,
  testAdminClient,
  userClient,
  type TestUser,
} from "../helpers/supabase";

// Isolation test for public.courses (FR3, AD-15): User B must not be able to
// read or write User A's Courses through the user-session client, neither
// through the feature's own functions nor through raw table access.

const created: string[] = [];
let userA: TestUser;
let userB: TestUser;
let courseA: Course;

async function readCourseA() {
  const { data, error } = await userA.client
    .from("courses")
    .select("id, user_id, name, created_at")
    .eq("id", courseA.id);
  expect(error).toBeNull();
  return data ?? [];
}
let rowA: Awaited<ReturnType<typeof readCourseA>>;

beforeAll(async () => {
  userA = await signUpRandomUser("courses");
  created.push(userA.id);
  userB = await signUpRandomUser("courses");
  created.push(userB.id);

  const result = await createCourseWith(userA.client, { name: "IBE160" });
  if (!result.ok) throw new Error(`createCourse failed: ${result.error}`);
  courseA = result.data;
  rowA = await readCourseA();
  expect(rowA).toHaveLength(1);
});

afterAll(async () => {
  await deleteTestUsers(created);
});

describe("courses: owner (positive control)", () => {
  it("A's new Course is stored with A's user_id and its name", () => {
    expect(rowA[0].user_id).toBe(userA.id);
    expect(rowA[0].name).toBe("IBE160");
  });

  it("the database check rejects a blank or too long name", async () => {
    const before = await listCourses(userA.client);
    for (const name of ["   ", "x".repeat(101)]) {
      const { error } = await userA.client
        .from("courses")
        .insert({ user_id: userA.id, name });
      expect(error?.code).toBe("23514");
    }
    expect(await listCourses(userA.client)).toEqual(before);
  });

  it("A sees the Course in the list and by id", async () => {
    const list = await listCourses(userA.client);
    expect(list.map((c) => c.id)).toContain(courseA.id);
    expect(await getCourse(userA.client, courseA.id)).toEqual(courseA);
  });

  it("A can create a duplicate name, rename and delete it", async () => {
    const dup = await createCourseWith(userA.client, { name: "  IBE160 " });
    expect(dup.ok).toBe(true);
    if (!dup.ok) return;
    expect(dup.data.name).toBe("IBE160");
    expect(dup.data.id).not.toBe(courseA.id);

    const renamed = await renameCourseWith(userA.client, {
      id: dup.data.id,
      name: "Økonomi",
    });
    expect(renamed).toEqual({ ok: true, data: { ...dup.data, name: "Økonomi" } });

    const list = await listCourses(userA.client);
    expect(list.map((c) => c.name)).toEqual(["IBE160", "Økonomi"]);

    const deleted = await deleteCourseWith(userA.client, { id: dup.data.id });
    expect(deleted).toEqual({ ok: true, data: { id: dup.data.id } });
    expect(await getCourse(userA.client, dup.data.id)).toBeNull();
  });

  it("an invalid name saves nothing", async () => {
    const before = await listCourses(userA.client);
    expect((await createCourseWith(userA.client, { name: "   " })).ok).toBe(false);
    expect(
      (await createCourseWith(userA.client, { name: "x".repeat(101) })).ok,
    ).toBe(false);
    expect(
      (await renameCourseWith(userA.client, { id: courseA.id, name: "" })).ok,
    ).toBe(false);
    expect(await listCourses(userA.client)).toEqual(before);
  });

  it("a malformed or unknown id is not found", async () => {
    expect(await getCourse(userA.client, "not-a-uuid")).toBeNull();
    expect(
      await getCourse(userA.client, "00000000-0000-4000-8000-000000000000"),
    ).toBeNull();
    expect(
      await renameCourseWith(userA.client, { id: "not-a-uuid", name: "X" }),
    ).toEqual({ ok: false, error: MESSAGE_NOT_FOUND });
    expect(await deleteCourseWith(userA.client, { id: "not-a-uuid" })).toEqual({
      ok: false,
      error: MESSAGE_NOT_FOUND,
    });
  });
});

describe("courses: user B against user A's Course", () => {
  it("B's list does not include A's Course", async () => {
    const list = await listCourses(userB.client);
    expect(list.map((c) => c.id)).not.toContain(courseA.id);
  });

  it("B cannot select A's Course directly", async () => {
    const { data, error } = await userB.client
      .from("courses")
      .select("id")
      .eq("id", courseA.id);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("getCourse returns null for B", async () => {
    expect(await getCourse(userB.client, courseA.id)).toBeNull();
  });

  it("renameCourse as B: not found, A's Course unchanged", async () => {
    expect(
      await renameCourseWith(userB.client, { id: courseA.id, name: "Hacket" }),
    ).toEqual({ ok: false, error: MESSAGE_NOT_FOUND });
    expect(await readCourseA()).toEqual(rowA);
  });

  it("raw update as B affects 0 rows", async () => {
    const { data, error } = await userB.client
      .from("courses")
      .update({ name: "Hacket" })
      .eq("id", courseA.id)
      .select();
    expect(error).toBeNull();
    expect(data).toEqual([]);
    expect(await readCourseA()).toEqual(rowA);
  });

  it("B cannot move their own Course to A", async () => {
    const own = await createCourseWith(userB.client, { name: "B sitt kurs" });
    expect(own.ok).toBe(true);
    if (!own.ok) return;
    const { error } = await userB.client
      .from("courses")
      .update({ user_id: userA.id })
      .eq("id", own.data.id);
    // with check (user_id = auth.uid()) rejects the new row.
    expect(error).not.toBeNull();
    expect(error?.code).toBe("42501");
    expect(await getCourse(userB.client, own.data.id)).not.toBeNull();
  });

  it("deleteCourse as B: not found, A's Course unchanged", async () => {
    expect(await deleteCourseWith(userB.client, { id: courseA.id })).toEqual({
      ok: false,
      error: MESSAGE_NOT_FOUND,
    });
    expect(await readCourseA()).toEqual(rowA);
  });

  it("raw delete as B affects 0 rows", async () => {
    const { data, error } = await userB.client
      .from("courses")
      .delete()
      .eq("id", courseA.id)
      .select();
    expect(error).toBeNull();
    expect(data).toEqual([]);
    expect(await readCourseA()).toEqual(rowA);
  });

  it("B cannot insert a Course with A's user_id", async () => {
    const { error } = await userB.client
      .from("courses")
      .insert({ user_id: userA.id, name: "Falsk" });
    expect(error).not.toBeNull();
    expect(error?.code).toBe("42501");
    const list = await listCourses(userA.client);
    expect(list.map((c) => c.name)).not.toContain("Falsk");
  });
});

describe("courses without a session (anon)", () => {
  it("an unauthenticated client cannot read any Course", async () => {
    const { data, error } = await userClient().from("courses").select("id");
    // anon has no grant on courses, so this must be a permission error.
    expect(error?.code).toBe("42501");
    expect(data).toBeNull();
  });

  it("an unauthenticated client cannot insert a Course", async () => {
    const { error } = await userClient()
      .from("courses")
      .insert({ user_id: userA.id, name: "Anon" });
    expect(error).not.toBeNull();
    expect(error?.code).toBe("42501");
  });

  it("the actions' logic refuses without a session", async () => {
    const anon = userClient();
    expect(await createCourseWith(anon, { name: "IBE160" })).toEqual({
      ok: false,
      error: MESSAGE_SESSION_GONE,
    });
    expect(
      await renameCourseWith(anon, { id: courseA.id, name: "Anon" }),
    ).toEqual({ ok: false, error: MESSAGE_SESSION_GONE });
    expect(await deleteCourseWith(anon, { id: courseA.id })).toEqual({
      ok: false,
      error: MESSAGE_SESSION_GONE,
    });
    expect(await readCourseA()).toEqual(rowA);
  });
});

describe("deleting a Course with Documents (FR5)", () => {
  it("leaves no Documents, pages or Storage objects", async () => {
    const ack = await acknowledgeNoticeWith(userA.client);
    expect(ack.ok).toBe(true);
    const course = await createCourseWith(userA.client, { name: "Med filer" });
    if (!course.ok) throw new Error(course.error);

    const paths: string[] = [];
    const ids: string[] = [];
    for (let i = 1; i <= 3; i++) {
      const id = randomUUID();
      const path = buildStoragePath(userA.id, id, `uke${i}.pdf`);
      const { error } = await userA.client.storage
        .from(BUCKET)
        .upload(path, makeNumberedPdf(i), { contentType: "application/pdf" });
      expect(error).toBeNull();
      const registered = await registerDocumentWith(userA.client, {
        courseId: course.data.id,
        storagePath: path,
        fileName: `uke${i}.pdf`,
      });
      expect(registered.ok).toBe(true);
      paths.push(path);
      ids.push(id);
    }

    // B cannot delete it, and nothing of A's is removed.
    expect(await deleteCourseWith(userB.client, { id: course.data.id })).toEqual(
      { ok: false, error: MESSAGE_NOT_FOUND },
    );
    const admin = testAdminClient();
    const listObjects = async () => {
      const { data, error } = await admin.storage
        .from(BUCKET)
        .list(userA.id, { limit: 1000 });
      expect(error).toBeNull();
      return (data ?? []).map((entry) => entry.name);
    };
    expect(await listObjects()).toEqual(expect.arrayContaining(ids));

    try {
      expect(
        await deleteCourseWith(userA.client, { id: course.data.id }),
      ).toEqual({ ok: true, data: { id: course.data.id } });

      const docs = await admin.from("documents").select("id").in("id", ids);
      expect(docs.error).toBeNull();
      expect(docs.data).toEqual([]);
      const pages = await admin
        .from("document_pages")
        .select("id")
        .in("document_id", ids);
      expect(pages.error).toBeNull();
      expect(pages.data).toEqual([]);
      const remaining = await listObjects();
      for (const id of ids) expect(remaining).not.toContain(id);
    } finally {
      // Deleting the user does not remove Storage objects.
      await admin.storage.from(BUCKET).remove(paths);
    }
  });
});

describe("courses cascade", () => {
  it("deleting a user removes their Courses", async () => {
    const userC = await signUpRandomUser("courses");
    created.push(userC.id);
    const result = await createCourseWith(userC.client, { name: "Slettes" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    await deleteTestUsers([userC.id]);
    created.splice(created.indexOf(userC.id), 1);

    const { data, error } = await testAdminClient()
      .from("courses")
      .select("id")
      .eq("id", result.data.id);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });
});
