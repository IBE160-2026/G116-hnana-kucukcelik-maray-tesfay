import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeCorruptPdf,
  makeNumberedPdf,
} from "../helpers/pdf";

// registerDocumentWith (features/documents/register.ts) with a fake Supabase
// client, and the registerDocument Server Action wrapper: path/Course
// checks, the notice gate, the limits (which delete the object), extraction
// and error mapping. The real database is covered by
// tests/isolation/documents.test.ts.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const { revalidatePath } = await import("next/cache");
const { createClient } = await import("@/lib/supabase/server");
const { cleanText, registerDocumentWith } = await import(
  "@/features/documents/register"
);
const { registerDocument } = await import("@/features/documents/actions");
const { MESSAGE_GENERIC, MESSAGE_NOT_FOUND, MESSAGE_SESSION_GONE } =
  await import("@/features/documents/document-input");
const { MESSAGE_ONLY_PDF, UPLOAD_LIMITS, messageTooBig, messageTooManyPages } =
  await import("@/features/documents/limits");
const { MESSAGE_NOTICE_REQUIRED } = await import("@/features/account/notice");

const USER_ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const OTHER_USER_ID = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const COURSE_ID = "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b";
const DOCUMENT_ID = "0b5f8a8e-3c1d-4e2f-9a6b-7c8d9e0f1a2b";
const PATH = `${USER_ID}/${DOCUMENT_ID}/uke5.pdf`;

type Options = {
  user?: string | null;
  ack?: string | null;
  existing?: { id: string }[];
  course?: { id: string } | null;
  file?: Uint8Array | null;
  failDocumentInsert?: boolean;
  documentInsertCode?: string;
  failCourseLookup?: boolean;
  failPagesInsert?: boolean;
  failUpdate?: boolean;
};

// `filters` records the builder's .eq(column, value) calls.
type Write = {
  table: string;
  op: string;
  values?: unknown;
  filters: [string, unknown][];
};

function fakeClient(options: Options = {}) {
  const opts: Required<Options> = {
    user: USER_ID,
    ack: "2026-11-05T10:00:00Z",
    existing: [],
    course: { id: COURSE_ID },
    file: makeNumberedPdf(3),
    failDocumentInsert: false,
    documentInsertCode: "XX000",
    failCourseLookup: false,
    failPagesInsert: false,
    failUpdate: false,
    ...options,
  };
  const writes: Write[] = [];
  const removed: string[][] = [];
  const downloads: string[] = [];
  const dbError = { data: null, error: { code: "XX000" } };

  function builder(table: string) {
    let op = "select";
    const filters: [string, unknown][] = [];
    const b: Record<string, unknown> = {};
    for (const m of ["select", "order", "is"]) b[m] = () => b;
    b.eq = (column: string, value: unknown) => {
      filters.push([column, value]);
      return b;
    };
    b.insert = (values: unknown) => {
      op = "insert";
      writes.push({ table, op, values, filters });
      return b;
    };
    b.update = (values: unknown) => {
      op = "update";
      writes.push({ table, op, values, filters });
      return b;
    };
    b.delete = () => {
      op = "delete";
      writes.push({ table, op, filters });
      return b;
    };
    const resolve = () => {
      if (table === "profiles") {
        return { data: { processing_notice_ack_at: opts.ack }, error: null };
      }
      if (table === "courses") {
        return opts.failCourseLookup ? dbError : { data: opts.course, error: null };
      }
      if (table === "documents") {
        if (op === "select") return { data: opts.existing, error: null };
        if (op === "insert") {
          return opts.failDocumentInsert
            ? { data: null, error: { code: opts.documentInsertCode } }
            : { data: { id: DOCUMENT_ID }, error: null };
        }
        if (op === "update") {
          return opts.failUpdate ? dbError : { data: { id: DOCUMENT_ID }, error: null };
        }
      }
      if (table === "document_pages" && op === "insert") {
        return opts.failPagesInsert ? dbError : { data: null, error: null };
      }
      return { data: null, error: null };
    };
    b.single = async () => resolve();
    b.maybeSingle = async () => resolve();
    b.then = (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
      Promise.resolve(resolve()).then(ok, fail);
    return b;
  }

  const client = {
    auth: {
      getUser: async () =>
        opts.user
          ? { data: { user: { id: opts.user } }, error: null }
          : { data: { user: null }, error: { name: "AuthSessionMissingError" } },
    },
    from: builder,
    storage: {
      from: () => ({
        download: async (path: string) => {
          downloads.push(path);
          return opts.file
            ? { data: new Blob([opts.file.slice()]), error: null }
            : { data: null, error: { message: "Object not found" } };
        },
        remove: async (paths: string[]) => {
          removed.push(paths);
          return { data: [], error: null };
        },
      }),
    },
  };
  return { client: client as never, writes, removed, downloads };
}

const input = (overrides: Partial<Record<string, unknown>> = {}) => ({
  courseId: COURSE_ID,
  storagePath: PATH,
  fileName: "Uke 5 – økonomi.pdf",
  ...overrides,
});

const inserts = (writes: Write[], table: string) =>
  writes.filter((w) => w.table === table && w.op === "insert");

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
});

describe("registerDocumentWith: happy path", () => {
  it("extracts one row per page and sets ready", async () => {
    const fake = fakeClient();
    const result = await registerDocumentWith(fake.client, input());
    expect(result).toEqual({
      ok: true,
      data: {
        id: DOCUMENT_ID,
        fileName: "Uke 5 – økonomi.pdf",
        status: "ready",
        pageCount: 3,
      },
    });

    const [doc] = inserts(fake.writes, "documents");
    expect(doc.values).toMatchObject({
      id: DOCUMENT_ID,
      user_id: USER_ID,
      course_id: COURSE_ID,
      file_name: "Uke 5 – økonomi.pdf",
      storage_path: PATH,
      status: "extracting",
      page_count: 3,
    });
    const pages = inserts(fake.writes, "document_pages").flatMap(
      (w) => w.values as { page_number: number; text: string; user_id: string }[],
    );
    expect(pages.map((p) => p.page_number)).toEqual([1, 2, 3]);
    expect(pages.map((p) => p.text)).toEqual(["Side 1", "Side 2", "Side 3"]);
    expect(pages.every((p) => p.user_id === USER_ID)).toBe(true);
    expect(fake.writes.at(-1)).toEqual({
      table: "documents",
      op: "update",
      values: { status: "ready", page_count: 3 },
      filters: [["id", DOCUMENT_ID]],
    });
    expect(fake.removed).toEqual([]);
  });

  it("inserts pages of a long PDF in batches, numbered from 1", async () => {
    const fake = fakeClient({ file: makeNumberedPdf(120) });
    const result = await registerDocumentWith(fake.client, input());
    expect(result.ok && result.data.pageCount).toBe(120);
    const batches = inserts(fake.writes, "document_pages");
    expect(batches.length).toBeGreaterThan(1);
    const numbers = batches.flatMap((w) =>
      (w.values as { page_number: number }[]).map((p) => p.page_number),
    );
    expect(numbers).toEqual(Array.from({ length: 120 }, (_, i) => i + 1));
  });

  it("logs only event, userId and documentId", async () => {
    const log = vi.mocked(console.info);
    await registerDocumentWith(fakeClient().client, input());
    expect(log).toHaveBeenCalled();
    for (const [line] of log.mock.calls) {
      expect(Object.keys(JSON.parse(String(line))).sort()).toEqual([
        "documentId",
        "event",
        "userId",
      ]);
    }
  });
});

describe("registerDocumentWith: refusals that write nothing", () => {
  it("a malformed Course id is not found", async () => {
    const fake = fakeClient();
    expect(
      await registerDocumentWith(fake.client, input({ courseId: "nope" })),
    ).toEqual({ ok: false, error: MESSAGE_NOT_FOUND });
    expect(fake.writes).toEqual([]);
  });

  it("a malformed path or file name is refused", async () => {
    for (const bad of [
      { storagePath: `${USER_ID}/${DOCUMENT_ID}/../x.pdf` },
      { storagePath: `${USER_ID}/${DOCUMENT_ID}` },
      { storagePath: 42 },
      { fileName: "  " },
    ]) {
      const fake = fakeClient();
      expect(await registerDocumentWith(fake.client, input(bad))).toEqual({
        ok: false,
        error: MESSAGE_GENERIC,
      });
      expect(fake.writes).toEqual([]);
      expect(fake.removed).toEqual([]);
    }
  });

  it("no session asks to log in again", async () => {
    const fake = fakeClient({ user: null });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: false,
      error: MESSAGE_SESSION_GONE,
    });
    expect(fake.writes).toEqual([]);
  });

  it("an unacknowledged notice is refused before Storage is touched", async () => {
    const fake = fakeClient({ ack: null });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: false,
      error: MESSAGE_NOTICE_REQUIRED,
    });
    expect(fake.downloads).toEqual([]);
    expect(fake.writes).toEqual([]);
  });

  it("a path under another user's id is refused and not deleted", async () => {
    const fake = fakeClient();
    const foreign = `${OTHER_USER_ID}/${DOCUMENT_ID}/uke5.pdf`;
    expect(
      await registerDocumentWith(fake.client, input({ storagePath: foreign })),
    ).toEqual({ ok: false, error: MESSAGE_GENERIC });
    expect(fake.downloads).toEqual([]);
    expect(fake.removed).toEqual([]);
    expect(fake.writes).toEqual([]);
  });

  it("an already registered path is refused and not deleted", async () => {
    const fake = fakeClient({ existing: [{ id: DOCUMENT_ID }] });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
    expect(fake.removed).toEqual([]);
    expect(fake.writes).toEqual([]);
  });

  it("a foreign or unknown Course is not found; the caller's object is deleted", async () => {
    const fake = fakeClient({ course: null });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: false,
      error: MESSAGE_NOT_FOUND,
    });
    expect(fake.removed).toEqual([[PATH]]);
    expect(fake.writes).toEqual([]);
  });

  it("a failed download is generic and deletes the caller's object", async () => {
    const fake = fakeClient({ file: null });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
    expect(fake.removed).toEqual([[PATH]]);
    expect(fake.writes).toEqual([]);
  });

  it("a failed Course lookup is generic and deletes the caller's object", async () => {
    const fake = fakeClient({ failCourseLookup: true });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
    expect(fake.removed).toEqual([[PATH]]);
    expect(fake.downloads).toEqual([]);
    expect(fake.writes).toEqual([]);
  });
});

describe("registerDocumentWith: limits delete the object and keep no row", () => {
  it("too many pages names the 150-page limit", async () => {
    const fake = fakeClient({ file: makeNumberedPdf(151) });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: false,
      error: messageTooManyPages(151),
    });
    expect(messageTooManyPages(151)).toContain("150 sider");
    expect(fake.removed).toEqual([[PATH]]);
    expect(fake.writes).toEqual([]);
  });

  it("a file that is not a PDF is refused as PDF-only", async () => {
    const fake = fakeClient({
      file: new TextEncoder().encode("PK\u0003\u0004 not a pdf"),
    });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: false,
      error: MESSAGE_ONLY_PDF,
    });
    expect(fake.removed).toEqual([[PATH]]);
    expect(fake.writes).toEqual([]);
  });

  it("a file over 20 MB names the size limit", async () => {
    const big = new Uint8Array(UPLOAD_LIMITS.maxBytes + 1);
    big.set(new TextEncoder().encode("%PDF-1.4\n"));
    const fake = fakeClient({ file: big });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: false,
      error: messageTooBig(big.byteLength),
    });
    expect(fake.removed).toEqual([[PATH]]);
    expect(fake.writes).toEqual([]);
  });
});

describe("registerDocumentWith: extraction and database errors", () => {
  it("a PDF that cannot be read is kept as extraction_failed", async () => {
    const fake = fakeClient({ file: makeCorruptPdf() });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: true,
      data: {
        id: DOCUMENT_ID,
        fileName: "Uke 5 – økonomi.pdf",
        status: "extraction_failed",
        pageCount: null,
      },
    });
    expect(inserts(fake.writes, "documents")).toHaveLength(1);
    expect(inserts(fake.writes, "document_pages")).toEqual([]);
    expect(fake.writes.at(-1)).toEqual({
      table: "documents",
      op: "update",
      values: { status: "extraction_failed" },
      filters: [["id", DOCUMENT_ID]],
    });
    expect(fake.removed).toEqual([]);
  });

  it("a failed documents insert is generic and deletes the object", async () => {
    const fake = fakeClient({ failDocumentInsert: true });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
    expect(fake.removed).toEqual([[PATH]]);
    expect(inserts(fake.writes, "document_pages")).toEqual([]);
  });

  it("a unique violation (concurrent register) is generic and keeps the object", async () => {
    const fake = fakeClient({
      failDocumentInsert: true,
      documentInsertCode: "23505",
    });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
    expect(fake.removed).toEqual([]);
    expect(inserts(fake.writes, "document_pages")).toEqual([]);
  });

  it("a failed pages insert cleans up and ends as extraction_failed", async () => {
    const fake = fakeClient({ failPagesInsert: true });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: true,
      data: {
        id: DOCUMENT_ID,
        fileName: "Uke 5 – økonomi.pdf",
        status: "extraction_failed",
        pageCount: 3,
      },
    });
    expect(fake.writes).toContainEqual({
      table: "document_pages",
      op: "delete",
      filters: [["document_id", DOCUMENT_ID]],
    });
    expect(fake.writes.at(-1)).toEqual({
      table: "documents",
      op: "update",
      values: { status: "extraction_failed" },
      filters: [["id", DOCUMENT_ID]],
    });
  });

  it("a failed pages insert whose status update also fails is generic", async () => {
    const fake = fakeClient({ failPagesInsert: true, failUpdate: true });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
  });

  it("page text has lone surrogates and NUL characters removed", () => {
    expect(cleanText("a�b c�")).toBe("a�bc�");
    expect(cleanText("Side 1 – æøå")).toBe("Side 1 – æøå");
  });

  it("a failed status update is generic", async () => {
    const fake = fakeClient({ failUpdate: true });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
  });
});

describe("registerDocument Server Action", () => {
  const createClientMock = vi.mocked(createClient);
  const revalidateMock = vi.mocked(revalidatePath);

  beforeEach(() => {
    createClientMock.mockReset();
    revalidateMock.mockReset();
  });

  it("revalidates /courses (layout) only on success", async () => {
    createClientMock.mockResolvedValue(fakeClient().client);
    const ok = await registerDocument(COURSE_ID, PATH, "uke5.pdf");
    expect(ok.ok).toBe(true);
    expect(revalidateMock).toHaveBeenCalledTimes(1);
    expect(revalidateMock).toHaveBeenCalledWith("/courses", "layout");

    revalidateMock.mockReset();
    createClientMock.mockResolvedValue(fakeClient({ course: null }).client);
    expect(await registerDocument(COURSE_ID, PATH, "uke5.pdf")).toEqual({
      ok: false,
      error: MESSAGE_NOT_FOUND,
    });
    createClientMock.mockResolvedValue(fakeClient({ ack: null }).client);
    expect((await registerDocument(COURSE_ID, PATH, "uke5.pdf")).ok).toBe(false);
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("returns the generic message when createClient rejects", async () => {
    createClientMock.mockRejectedValue(new Error("no cookies"));
    expect(await registerDocument(COURSE_ID, PATH, "uke5.pdf")).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
    expect(revalidateMock).not.toHaveBeenCalled();
  });
});
