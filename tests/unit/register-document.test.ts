import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeCorruptPdf,
  makeNumberedPdf,
  makeScannedPdf,
  makeTextPdf,
  numberedPageText,
} from "../helpers/pdf";

// registerDocumentWith (features/documents/register.ts) with a fake Supabase
// client, and the registerDocument Server Action wrapper: path/Course
// checks, the notice gate, the type and limits (which delete the object),
// PDF and .txt/.md extraction, the scanned rule, the language and error
// mapping. The real database is covered by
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
const {
  MESSAGE_EMPTY_FILE,
  MESSAGE_UNSUPPORTED_TYPE,
  UPLOAD_LIMITS,
  messageTooBig,
  messageTooManyPages,
} = await import("@/features/documents/limits");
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
    expect(pages.map((p) => p.text)).toEqual([1, 2, 3].map(numberedPageText));
    expect(pages.every((p) => p.user_id === USER_ID)).toBe(true);
    expect(fake.writes.at(-1)).toEqual({
      table: "documents",
      op: "update",
      values: { status: "ready", page_count: 3, detected_language: "nb" },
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

  it("a .pdf that is not a PDF is refused with the type message", async () => {
    const fake = fakeClient({
      file: new TextEncoder().encode("PK\u0003\u0004 not a pdf"),
    });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: false,
      error: MESSAGE_UNSUPPORTED_TYPE,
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

describe("registerDocumentWith: .txt and .md files", () => {
  const TXT_PATH = `${USER_ID}/${DOCUMENT_ID}/notater.txt`;
  const MD_PATH = `${USER_ID}/${DOCUMENT_ID}/uke5.md`;
  const encode = (text: string) => new TextEncoder().encode(text);
  const textInput = (path = TXT_PATH, fileName = "Notater.txt") =>
    input({ storagePath: path, fileName });
  const pageRows = (writes: Write[]) =>
    inserts(writes, "document_pages").flatMap(
      (w) => w.values as { page_number: number; text: string; user_id: string }[],
    );
  /** Norwegian prose: 10 characters per word group. */
  const norwegian = (chars: number) => "det er og ".repeat(chars / 10);

  it("a 7000-character .txt is ready with 3 pages, nothing lost", async () => {
    const text = norwegian(7000);
    const fake = fakeClient({ file: encode(text) });
    const result = await registerDocumentWith(fake.client, textInput());
    expect(result).toEqual({
      ok: true,
      data: {
        id: DOCUMENT_ID,
        fileName: "Notater.txt",
        status: "ready",
        pageCount: 3,
      },
    });
    const [doc] = inserts(fake.writes, "documents");
    expect(doc.values).toMatchObject({
      storage_path: TXT_PATH,
      page_count: 3,
      status: "extracting",
    });
    const pages = pageRows(fake.writes);
    expect(pages.map((p) => p.page_number)).toEqual([1, 2, 3]);
    expect(pages.every((p) => p.text.length <= 3000)).toBe(true);
    expect(pages.every((p) => p.user_id === USER_ID)).toBe(true);
    expect(pages.map((p) => p.text).join("")).toBe(text);
    expect(fake.writes.at(-1)).toEqual({
      table: "documents",
      op: "update",
      values: { status: "ready", page_count: 3, detected_language: "nb" },
      filters: [["id", DOCUMENT_ID]],
    });
    expect(fake.removed).toEqual([]);
  });

  it("a .md is stored as written and its English language recorded", async () => {
    const text =
      "# Week 5\n\n## Data modelling\n\nAn entity is something that we want to store information about, and it has attributes.\n";
    const fake = fakeClient({ file: encode(text) });
    const result = await registerDocumentWith(
      fake.client,
      textInput(MD_PATH, "Uke 5.md"),
    );
    expect(result.ok && result.data).toMatchObject({
      status: "ready",
      pageCount: 1,
    });
    expect(pageRows(fake.writes)).toEqual([
      { user_id: USER_ID, document_id: DOCUMENT_ID, page_number: 1, text },
    ]);
    expect(fake.writes.at(-1)?.values).toEqual({
      status: "ready",
      page_count: 1,
      detected_language: "en",
    });
  });

  it("a UTF-8 BOM is dropped and æøå kept", async () => {
    const fake = fakeClient({
      file: encode("\uFEFFÆrlig talt: økonomi og årsregnskap er gøy."),
    });
    await registerDocumentWith(fake.client, textInput());
    expect(pageRows(fake.writes).map((p) => p.text)).toEqual([
      "Ærlig talt: økonomi og årsregnskap er gøy.",
    ]);
  });

  it("whitespace only ends as extraction_failed with no pages", async () => {
    const fake = fakeClient({ file: encode("  \n\n\t  \n") });
    expect(await registerDocumentWith(fake.client, textInput())).toEqual({
      ok: true,
      data: {
        id: DOCUMENT_ID,
        fileName: "Notater.txt",
        status: "extraction_failed",
        pageCount: null,
      },
    });
    expect(inserts(fake.writes, "documents")[0].values).toMatchObject({
      page_count: null,
    });
    expect(inserts(fake.writes, "document_pages")).toEqual([]);
    expect(fake.writes.at(-1)?.values).toEqual({ status: "extraction_failed" });
    expect(fake.removed).toEqual([]);
  });

  it("invalid UTF-8 ends as extraction_failed with no pages", async () => {
    const bytes = new Uint8Array([0x48, 0x65, 0x69, 0xc3, 0x28, 0xff, 0xfe]);
    const fake = fakeClient({ file: bytes });
    const result = await registerDocumentWith(fake.client, textInput());
    expect(result.ok && result.data.status).toBe("extraction_failed");
    expect(inserts(fake.writes, "document_pages")).toEqual([]);
    expect(fake.removed).toEqual([]);
  });

  it("a text needing more than 150 segments is refused and its object deleted", async () => {
    const fake = fakeClient({ file: encode(norwegian(180 * 3000)) });
    expect(await registerDocumentWith(fake.client, textInput())).toEqual({
      ok: false,
      error: messageTooManyPages(180),
    });
    expect(messageTooManyPages(180)).toContain("150 sider");
    expect(fake.removed).toEqual([[TXT_PATH]]);
    expect(fake.writes).toEqual([]);
  });

  it("a .txt with a PDF inside is refused with the type message", async () => {
    const fake = fakeClient({ file: makeNumberedPdf(1) });
    expect(await registerDocumentWith(fake.client, textInput())).toEqual({
      ok: false,
      error: MESSAGE_UNSUPPORTED_TYPE,
    });
    expect(fake.removed).toEqual([[TXT_PATH]]);
    expect(fake.writes).toEqual([]);
  });

  it("an empty text file is refused as empty", async () => {
    const fake = fakeClient({ file: new Uint8Array() });
    expect(await registerDocumentWith(fake.client, textInput())).toEqual({
      ok: false,
      error: MESSAGE_EMPTY_FILE,
    });
    expect(fake.removed).toEqual([[TXT_PATH]]);
    expect(fake.writes).toEqual([]);
  });

  it("a .md over 20 MB names the size limit", async () => {
    const big = new Uint8Array(UPLOAD_LIMITS.maxBytes + 1).fill(0x61);
    const fake = fakeClient({ file: big });
    expect(
      await registerDocumentWith(fake.client, textInput(MD_PATH, "stor.md")),
    ).toEqual({ ok: false, error: messageTooBig(big.byteLength) });
    expect(fake.removed).toEqual([[MD_PATH]]);
  });
});

describe("registerDocumentWith: scanned PDFs and language", () => {
  it("10 pages with 8 without text end as unsupported_scanned, no pages", async () => {
    const fake = fakeClient({ file: makeScannedPdf(10, 8) });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: true,
      data: {
        id: DOCUMENT_ID,
        fileName: "Uke 5 – økonomi.pdf",
        status: "unsupported_scanned",
        pageCount: 10,
      },
    });
    expect(inserts(fake.writes, "document_pages")).toEqual([]);
    expect(fake.writes.at(-1)).toEqual({
      table: "documents",
      op: "update",
      values: { status: "unsupported_scanned" },
      filters: [["id", DOCUMENT_ID]],
    });
    expect(fake.removed).toEqual([]);
  });

  it("pages with fewer than 20 non-whitespace characters count as without text", async () => {
    const fake = fakeClient({
      file: makeTextPdf(["Side 1", "Side 2", numberedPageText(3)]),
    });
    const result = await registerDocumentWith(fake.client, input());
    expect(result.ok && result.data.status).toBe("unsupported_scanned");
  });

  it("10 pages with 3 without text are ready with 10 pages", async () => {
    const fake = fakeClient({ file: makeScannedPdf(10, 3) });
    const result = await registerDocumentWith(fake.client, input());
    expect(result.ok && result.data).toMatchObject({
      status: "ready",
      pageCount: 10,
    });
    expect(
      inserts(fake.writes, "document_pages").flatMap((w) => w.values as unknown[]),
    ).toHaveLength(10);
  });

  it("exactly half the pages without text is still ready", async () => {
    const fake = fakeClient({ file: makeScannedPdf(4, 2) });
    const result = await registerDocumentWith(fake.client, input());
    expect(result.ok && result.data.status).toBe("ready");
  });

  it("a failed scanned status update is generic", async () => {
    const fake = fakeClient({ file: makeScannedPdf(10, 8), failUpdate: true });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
  });

  it("a PDF with no pages ends as extraction_failed, no pages", async () => {
    const fake = fakeClient({ file: makeTextPdf([]) });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: true,
      data: {
        id: DOCUMENT_ID,
        fileName: "Uke 5 – økonomi.pdf",
        status: "extraction_failed",
        pageCount: 0,
      },
    });
    expect(inserts(fake.writes, "document_pages")).toEqual([]);
    expect(fake.writes.at(-1)?.values).toEqual({ status: "extraction_failed" });
    expect(fake.removed).toEqual([]);
  });

  it("an empty .pdf is refused as empty and its object deleted", async () => {
    const fake = fakeClient({ file: new Uint8Array() });
    expect(await registerDocumentWith(fake.client, input())).toEqual({
      ok: false,
      error: MESSAGE_EMPTY_FILE,
    });
    expect(fake.removed).toEqual([[PATH]]);
    expect(fake.writes).toEqual([]);
  });

  it("an English PDF is stored as en", async () => {
    const page =
      "This is the summary of the lecture, and it is about how we model data.";
    const fake = fakeClient({ file: makeTextPdf([page, page]) });
    await registerDocumentWith(fake.client, input());
    expect(fake.writes.at(-1)?.values).toEqual({
      status: "ready",
      page_count: 2,
      detected_language: "en",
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
