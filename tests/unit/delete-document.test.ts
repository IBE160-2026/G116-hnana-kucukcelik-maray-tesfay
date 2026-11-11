import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakeDocumentsClient,
  steps,
  type DbCall,
} from "../helpers/fake-documents-client";

// deleteDocumentWith and storagePathsForCourse
// (features/documents/delete.ts), the deleteDocument Server Action wrapper
// and the Storage part of deleteCourseWith, with a fake client: the order
// (read paths → delete row → remove objects → cleanup), a failed object
// removal, not found, no session and error mapping. The real database and
// Storage are covered by tests/isolation/documents.test.ts.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const { revalidatePath } = await import("next/cache");
const { createClient } = await import("@/lib/supabase/server");
const { deleteDocumentWith, storagePathsForCourse } = await import(
  "@/features/documents/delete"
);
const { deleteDocument } = await import("@/features/documents/actions");
const { deleteCourseWith } = await import("@/features/courses/mutations");
const {
  MESSAGE_DOCUMENT_NOT_FOUND,
  MESSAGE_GENERIC,
  MESSAGE_SESSION_GONE,
  MESSAGE_STILL_EXTRACTING,
} = await import("@/features/documents/document-input");
const courseInput = await import("@/features/courses/course-input");

const USER = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const DOCUMENT = "0b5f8a8e-3c1d-4e2f-9a6b-7c8d9e0f1a2b";
const COURSE = "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b";
const PATH = `${USER}/${DOCUMENT}/uke5.pdf`;
const NOW = new Date("2026-11-11T12:00:00.000Z");

type Found = { storage_path: string; status: string; created_at: string };

type Answers = {
  found?: Found | null;
  deleted?: { id: string }[];
  failRead?: boolean;
  failDelete?: boolean;
};

const READY: Found = {
  storage_path: PATH,
  status: "ready",
  created_at: "2026-11-11T11:00:00.000Z",
};

/** Answers for the documents read/delete; the cleanup sees no rows. */
function documentsRespond(answers: Answers = {}) {
  const a = {
    found: READY,
    deleted: [{ id: DOCUMENT }],
    ...answers,
  };
  const dbError = { data: null, error: { code: "XX000" } };
  return (call: DbCall) => {
    if (call.table !== "documents") return { data: null, error: null };
    if (call.op === "select" && call.filters[0]?.[0] === "eq") {
      return a.failRead ? dbError : { data: a.found, error: null };
    }
    if (call.op === "delete") {
      return a.failDelete ? dbError : { data: a.deleted, error: null };
    }
    return { data: [], error: null };
  };
}

beforeEach(() => {
  vi.mocked(revalidatePath).mockClear();
  vi.spyOn(console, "info").mockImplementation(() => {});
});

describe("deleteDocumentWith", () => {
  it("reads the path, deletes the row, removes the object, then cleans up", async () => {
    const { client, log } = fakeDocumentsClient({
      user: USER,
      respond: documentsRespond(),
      folders: { [USER]: [] },
    });
    expect(await deleteDocumentWith(client, { id: DOCUMENT }, NOW)).toEqual({
      ok: true,
      data: { id: DOCUMENT },
    });
    expect(steps(log)).toEqual([
      "select documents",
      "delete documents",
      `remove ${PATH}`,
      "update documents",
      `list ${USER}`,
    ]);
    // Both the read and the delete are by the Document id (RLS: own rows).
    const db = log.flatMap((e) => (e.kind === "db" ? [e.call] : []));
    expect(db[0].filters).toEqual([["eq", "id", DOCUMENT]]);
    expect(db[1].filters).toEqual([["eq", "id", DOCUMENT]]);
  });

  it("is ok when the object removal fails (left for the cleanup)", async () => {
    for (const failure of [{ removeError: true }, { removeThrows: true }]) {
      const { client, log } = fakeDocumentsClient({
        user: USER,
        respond: documentsRespond(),
        ...failure,
      });
      expect(await deleteDocumentWith(client, { id: DOCUMENT }, NOW)).toEqual({
        ok: true,
        data: { id: DOCUMENT },
      });
      expect(steps(log)).toContain(`remove ${PATH}`);
    }
  });

  it("logs an ids-only event when the object removal fails", async () => {
    const { client } = fakeDocumentsClient({
      user: USER,
      respond: documentsRespond(),
      removeError: true,
    });
    await deleteDocumentWith(client, { id: DOCUMENT }, NOW);
    expect(console.info).toHaveBeenCalledWith(
      JSON.stringify({
        event: "document_object_remove_failed",
        userId: USER,
        documentId: DOCUMENT,
      }),
    );
    const lines = vi.mocked(console.info).mock.calls.map((c) => String(c[0]));
    expect(lines.some((line) => line.includes("uke5.pdf"))).toBe(false);
  });

  it("refuses a fresh extracting Document: nothing deleted", async () => {
    const { client, log } = fakeDocumentsClient({
      user: USER,
      respond: documentsRespond({
        found: { ...READY, status: "extracting", created_at: "2026-11-11T11:59:30.000Z" },
      }),
    });
    expect(await deleteDocumentWith(client, { id: DOCUMENT }, NOW)).toEqual({
      ok: false,
      error: MESSAGE_STILL_EXTRACTING,
    });
    expect(steps(log)).toEqual(["select documents"]);
  });

  it("deletes a stale extracting Document", async () => {
    const { client, log } = fakeDocumentsClient({
      user: USER,
      respond: documentsRespond({
        found: { ...READY, status: "extracting", created_at: "2026-11-11T11:49:00.000Z" },
      }),
    });
    expect(await deleteDocumentWith(client, { id: DOCUMENT }, NOW)).toEqual({
      ok: true,
      data: { id: DOCUMENT },
    });
    expect(steps(log)).toContain(`remove ${PATH}`);
  });

  it("is ok when the cleanup fails", async () => {
    const { client } = fakeDocumentsClient({
      user: USER,
      respond: documentsRespond(),
      listError: true,
    });
    expect((await deleteDocumentWith(client, { id: DOCUMENT }, NOW)).ok).toBe(
      true,
    );
  });

  it("a foreign or unknown id is not found and nothing is removed", async () => {
    for (const answers of [{ found: null }, { deleted: [] }]) {
      const { client, log } = fakeDocumentsClient({
        user: USER,
        respond: documentsRespond(answers),
      });
      expect(await deleteDocumentWith(client, { id: DOCUMENT }, NOW)).toEqual({
        ok: false,
        error: MESSAGE_DOCUMENT_NOT_FOUND,
      });
      expect(log.some((e) => e.kind === "remove")).toBe(false);
    }
  });

  it("a malformed id is not found without any call", async () => {
    const { client, log } = fakeDocumentsClient({ user: USER });
    expect(await deleteDocumentWith(client, { id: "x" }, NOW)).toEqual({
      ok: false,
      error: MESSAGE_DOCUMENT_NOT_FOUND,
    });
    expect(log).toEqual([]);
  });

  it("without a session nothing is read or removed", async () => {
    const { client, log } = fakeDocumentsClient({
      user: null,
      respond: documentsRespond(),
    });
    expect(await deleteDocumentWith(client, { id: DOCUMENT }, NOW)).toEqual({
      ok: false,
      error: MESSAGE_SESSION_GONE,
    });
    expect(log).toEqual([]);
  });

  it("a database error is the generic message and removes nothing", async () => {
    for (const answers of [{ failRead: true }, { failDelete: true }]) {
      const { client, log } = fakeDocumentsClient({
        user: USER,
        respond: documentsRespond(answers),
      });
      expect(await deleteDocumentWith(client, { id: DOCUMENT }, NOW)).toEqual({
        ok: false,
        error: MESSAGE_GENERIC,
      });
      expect(log.some((e) => e.kind === "remove")).toBe(false);
    }
  });
});

describe("deleteDocument (Server Action)", () => {
  it("revalidates on success only and never throws", async () => {
    const ok = fakeDocumentsClient({ user: USER, respond: documentsRespond() });
    vi.mocked(createClient).mockResolvedValueOnce(ok.client as never);
    expect(await deleteDocument(DOCUMENT)).toEqual({
      ok: true,
      data: { id: DOCUMENT },
    });
    expect(revalidatePath).toHaveBeenCalledWith("/courses", "layout");

    vi.mocked(revalidatePath).mockClear();
    const missing = fakeDocumentsClient({
      user: USER,
      respond: documentsRespond({ found: null }),
    });
    vi.mocked(createClient).mockResolvedValueOnce(missing.client as never);
    expect(await deleteDocument(DOCUMENT)).toEqual({
      ok: false,
      error: MESSAGE_DOCUMENT_NOT_FOUND,
    });
    expect(revalidatePath).not.toHaveBeenCalled();

    vi.mocked(createClient).mockRejectedValueOnce(new Error("cookies"));
    expect(await deleteDocument(DOCUMENT)).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
  });
});

describe("storagePathsForCourse", () => {
  it("returns the Course's paths, [] for a malformed id, null on error", async () => {
    const ok = fakeDocumentsClient({
      respond: () => ({
        data: [{ storage_path: PATH }, { storage_path: `${USER}/b/c.md` }],
        error: null,
      }),
    });
    expect(await storagePathsForCourse(ok.client, COURSE)).toEqual([
      PATH,
      `${USER}/b/c.md`,
    ]);
    const db = ok.log.flatMap((e) => (e.kind === "db" ? [e.call] : []));
    expect(db[0].filters).toEqual([["eq", "course_id", COURSE]]);

    expect(await storagePathsForCourse(ok.client, "x")).toEqual([]);

    const failing = fakeDocumentsClient({
      respond: () => ({ data: null, error: { code: "XX000" } }),
    });
    expect(await storagePathsForCourse(failing.client, COURSE)).toBeNull();
  });
});

describe("deleteCourseWith removes the Course's objects", () => {
  const paths = [1, 2, 3].map((i) => `${USER}/doc-${i}/f${i}.pdf`);
  const respond = (
    options: {
      failRead?: boolean;
      deleted?: unknown[];
      failDelete?: boolean;
      throwDelete?: boolean;
    } = {},
  ) =>
    (call: DbCall) => {
      if (call.table === "documents" && call.op === "select") {
        return options.failRead
          ? { data: null, error: { code: "XX000" } }
          : { data: paths.map((storage_path) => ({ storage_path })), error: null };
      }
      if (call.table === "courses" && call.op === "delete") {
        if (options.throwDelete) throw new TypeError("fetch failed");
        if (options.failDelete) return { data: null, error: { code: "XX000" } };
        return { data: options.deleted ?? [{ id: COURSE }], error: null };
      }
      return { data: [], error: null };
    };

  it("reads the paths, deletes the Course, removes all objects, cleans up", async () => {
    const { client, log } = fakeDocumentsClient({
      user: USER,
      respond: respond(),
      folders: { [USER]: [] },
    });
    expect(await deleteCourseWith(client, { id: COURSE }, NOW)).toEqual({
      ok: true,
      data: { id: COURSE },
    });
    expect(steps(log)).toEqual([
      "select documents",
      "delete courses",
      `remove ${paths.join(",")}`,
      "update documents",
      `list ${USER}`,
    ]);
  });

  it("is ok when the object removal fails", async () => {
    const { client } = fakeDocumentsClient({
      user: USER,
      respond: respond(),
      removeError: true,
    });
    expect((await deleteCourseWith(client, { id: COURSE }, NOW)).ok).toBe(true);
    expect(console.info).toHaveBeenCalledWith(
      JSON.stringify({
        event: "document_object_remove_failed",
        userId: USER,
        documentId: "doc-1",
      }),
    );
  });

  it("a failed or thrown Course delete is generic and removes nothing", async () => {
    for (const options of [{ failDelete: true }, { throwDelete: true }]) {
      const { client, log } = fakeDocumentsClient({
        user: USER,
        respond: respond(options),
      });
      expect(await deleteCourseWith(client, { id: COURSE }, NOW)).toEqual({
        ok: false,
        error: courseInput.MESSAGE_GENERIC,
      });
      expect(steps(log)).toEqual(["select documents", "delete courses"]);
      expect(log.some((e) => e.kind === "remove")).toBe(false);
    }
  });

  it("deletes nothing when the paths cannot be read", async () => {
    const { client, log } = fakeDocumentsClient({
      user: USER,
      respond: respond({ failRead: true }),
    });
    expect(await deleteCourseWith(client, { id: COURSE }, NOW)).toEqual({
      ok: false,
      error: courseInput.MESSAGE_GENERIC,
    });
    expect(steps(log)).toEqual(["select documents"]);
  });

  it("a foreign Course is not found and nothing is removed", async () => {
    const { client, log } = fakeDocumentsClient({
      user: USER,
      respond: respond({ deleted: [] }),
    });
    expect(await deleteCourseWith(client, { id: COURSE }, NOW)).toEqual({
      ok: false,
      error: courseInput.MESSAGE_NOT_FOUND,
    });
    expect(log.some((e) => e.kind === "remove")).toBe(false);
  });
});
