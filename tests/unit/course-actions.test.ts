import { beforeEach, describe, expect, it, vi } from "vitest";
import { MESSAGE_GENERIC } from "@/features/courses/course-input";

// The Server Action wrappers in features/courses/actions.ts: they revalidate
// only on success and never throw, even when the client cannot be created.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const { revalidatePath } = await import("next/cache");
const { createClient } = await import("@/lib/supabase/server");
const { createCourse, deleteCourse, renameCourse } = await import(
  "@/features/courses/actions"
);

const COURSE_ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const course = { id: COURSE_ID, name: "IBE160", created_at: "2026-10-28T00:00:00Z" };
const loggedIn = { data: { user: { id: "user-1" } }, error: null };

/** A query chain that resolves to `result` at any terminal call. */
function chain(result: unknown) {
  const builder: Record<string, unknown> = {};
  for (const method of ["insert", "update", "delete", "select", "eq"]) {
    builder[method] = () => builder;
  }
  builder.single = async () => result;
  builder.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return builder;
}

function fakeClient(query: { single: unknown; list: unknown }) {
  return {
    auth: { getUser: async () => loggedIn },
    from: () => {
      const listChain = chain(query.list);
      listChain.single = async () => query.single;
      return listChain;
    },
  };
}

const createClientMock = vi.mocked(createClient);
const revalidateMock = vi.mocked(revalidatePath);

beforeEach(() => {
  createClientMock.mockReset();
  revalidateMock.mockReset();
});

describe("course Server Actions", () => {
  it("revalidate /courses (layout) after a successful action", async () => {
    createClientMock.mockResolvedValue(
      fakeClient({
        single: { data: course, error: null },
        list: { data: [course], error: null },
      }) as never,
    );

    expect(await createCourse("IBE160")).toEqual({ ok: true, data: course });
    expect(await renameCourse(COURSE_ID, "IBE160")).toEqual({
      ok: true,
      data: course,
    });
    expect(await deleteCourse(COURSE_ID)).toEqual({
      ok: true,
      data: { id: COURSE_ID },
    });
    expect(revalidateMock).toHaveBeenCalledTimes(3);
    for (const call of revalidateMock.mock.calls) {
      expect(call).toEqual(["/courses", "layout"]);
    }
  });

  it("do not revalidate when the action fails", async () => {
    createClientMock.mockResolvedValue(
      fakeClient({
        single: { data: null, error: { code: "XX000" } },
        list: { data: [], error: null },
      }) as never,
    );

    expect((await createCourse("IBE160")).ok).toBe(false);
    expect((await createCourse("")).ok).toBe(false);
    expect((await renameCourse(COURSE_ID, "IBE160")).ok).toBe(false);
    expect((await deleteCourse(COURSE_ID)).ok).toBe(false);
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("return the generic message when createClient rejects", async () => {
    createClientMock.mockRejectedValue(new Error("no cookies"));

    expect(await createCourse("IBE160")).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
    expect(await renameCourse(COURSE_ID, "IBE160")).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
    expect(await deleteCourse(COURSE_ID)).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
    expect(revalidateMock).not.toHaveBeenCalled();
  });
});
