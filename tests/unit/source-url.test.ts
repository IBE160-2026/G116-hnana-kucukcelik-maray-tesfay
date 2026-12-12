import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  BUCKET,
  MESSAGE_DOCUMENT_NOT_FOUND,
  MESSAGE_GENERIC,
  MESSAGE_SESSION_GONE,
} from "@/features/documents/document-input";
import { getDocumentPageText } from "@/features/documents/queries";
import type { DocumentsClient } from "@/features/documents/register";
import {
  SOURCE_URL_TTL_SECONDS,
  createSourceSignedUrlWith,
} from "@/features/documents/source-url";
import { createSourceSignedUrl as createSourceSignedUrlAction } from "@/features/documents/source-view-actions";
import {
  chipPages,
  newTabUrl,
  pageHeading,
  sourceChipText,
  sourceDocumentOf,
  sourceKindOf,
  totalPagesOf,
} from "@/features/material/source-document";

// Story 2.6: the signed URL for the source view (mocked Supabase client, no
// page parameter), its Server Action wrapper, the page-text query and the
// pure source-view helpers. The isolation test against dev is in
// tests/isolation/documents.test.ts.

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));

const DOC = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const USER = "0b8e6c1a-2f5d-4a8e-9c3b-1d2e3f4a5b6c";
const PATH = `${USER}/${DOC}/uke5.pdf`;

type FakeOptions = {
  user?: string | null;
  row?: { storage_path: string } | null;
  selectError?: { code: string } | null;
  signError?: boolean;
};

function fakeClient(options: FakeOptions = {}) {
  const user = options.user === undefined ? USER : options.user;
  const calls = {
    tables: [] as string[],
    selects: [] as string[],
    filters: [] as [string, unknown][],
    signs: [] as { bucket: string; path: string; ttl: number }[],
  };
  const builder = {
    select(columns: string) {
      calls.selects.push(columns);
      return builder;
    },
    eq(column: string, value: unknown) {
      calls.filters.push([column, value]);
      return builder;
    },
    async maybeSingle() {
      return {
        data: options.row === undefined ? { storage_path: PATH } : options.row,
        error: options.selectError ?? null,
      };
    },
  };
  const client = {
    auth: {
      async getUser() {
        return user
          ? { data: { user: { id: user } }, error: null }
          : { data: { user: null }, error: { name: "AuthSessionMissingError", status: 400 } };
      },
    },
    from(table: string) {
      calls.tables.push(table);
      return builder;
    },
    storage: {
      from(bucket: string) {
        return {
          async createSignedUrl(path: string, ttl: number) {
            calls.signs.push({ bucket, path, ttl });
            return options.signError
              ? { data: null, error: { message: "Object not found" } }
              : { data: { signedUrl: `https://dev.example/sign/${path}?token=t` }, error: null };
          },
        };
      },
    },
  };
  return { client: client as unknown as DocumentsClient, calls };
}

let info: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  info = vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  info.mockRestore();
  createClientMock.mockReset();
});

describe("SOURCE_URL_TTL_SECONDS", () => {
  it("is 300 s (human decision, review 2026-11-16): loosening it must be deliberate", () => {
    expect(SOURCE_URL_TTL_SECONDS).toBe(300);
  });
});

describe("createSourceSignedUrlWith", () => {
  it("looks up storage_path by id with the given client and signs it in the documents bucket", async () => {
    const { client, calls } = fakeClient();
    const result = await createSourceSignedUrlWith(client, DOC);
    expect(result).toEqual({
      ok: true,
      data: { url: `https://dev.example/sign/${PATH}?token=t` },
    });
    expect(calls.tables).toEqual(["documents"]);
    expect(calls.selects).toEqual(["storage_path"]);
    // RLS decides access: only the id filter, no user filter of its own.
    expect(calls.filters).toEqual([["id", DOC]]);
    expect(calls.signs).toEqual([{ bucket: BUCKET, path: PATH, ttl: 300 }]);
  });

  it("no caching: every call signs again (the view asks on every open, page change and retry)", async () => {
    const { client, calls } = fakeClient();
    await createSourceSignedUrlWith(client, DOC);
    await createSourceSignedUrlWith(client, DOC);
    expect(calls.tables).toEqual(["documents", "documents"]);
    expect(calls.signs).toHaveLength(2);
  });

  it("a malformed id is not found, with no database or Storage call", async () => {
    const { client, calls } = fakeClient();
    for (const id of ["nope", "", null, 42, `${DOC}/../x`]) {
      expect(await createSourceSignedUrlWith(client, id)).toEqual({
        ok: false,
        error: MESSAGE_DOCUMENT_NOT_FOUND,
      });
    }
    expect(calls.tables).toEqual([]);
    expect(calls.signs).toEqual([]);
  });

  it("without a session: session gone, nothing signed", async () => {
    const { client, calls } = fakeClient({ user: null });
    expect(await createSourceSignedUrlWith(client, DOC)).toEqual({
      ok: false,
      error: MESSAGE_SESSION_GONE,
    });
    expect(calls.signs).toEqual([]);
  });

  it("a row RLS hides (foreign or deleted): not found, nothing signed", async () => {
    const { client, calls } = fakeClient({ row: null });
    expect(await createSourceSignedUrlWith(client, DOC)).toEqual({
      ok: false,
      error: MESSAGE_DOCUMENT_NOT_FOUND,
    });
    expect(calls.signs).toEqual([]);
  });

  it("a read error: generic message and an ids-only log line", async () => {
    const { client } = fakeClient({ selectError: { code: "57014" } });
    expect(await createSourceSignedUrlWith(client, DOC)).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
    expect(info).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(info.mock.calls[0][0]));
    expect(line).toEqual({ event: "source_url_lookup_failed", userId: USER, documentId: DOC });
  });

  it("a refused signing (Storage policy): generic message, the path never logged", async () => {
    const { client } = fakeClient({ signError: true });
    expect(await createSourceSignedUrlWith(client, DOC)).toEqual({
      ok: false,
      error: MESSAGE_GENERIC,
    });
    const line = String(info.mock.calls[0][0]);
    expect(JSON.parse(line)).toEqual({ event: "source_url_sign_failed", userId: USER, documentId: DOC });
    expect(line).not.toContain("uke5.pdf");
  });
});

describe("createSourceSignedUrl (Server Action)", () => {
  it("takes only the Document id (no page parameter, not even an optional one)", () => {
    expectTypeOf(createSourceSignedUrlAction).parameters.toEqualTypeOf<[documentId: string]>();
    expect(createSourceSignedUrlAction.length).toBe(1);
  });

  it("uses the user-session server client", async () => {
    const { client, calls } = fakeClient();
    createClientMock.mockResolvedValue(client);
    const { createSourceSignedUrl } = await import("@/features/documents/source-view-actions");
    const result = await createSourceSignedUrl(DOC);
    expect(result.ok).toBe(true);
    expect(createClientMock).toHaveBeenCalledTimes(1);
    expect(calls.signs).toHaveLength(1);
  });

  it("never throws to the client", async () => {
    createClientMock.mockRejectedValue(new Error("cookies"));
    const { createSourceSignedUrl } = await import("@/features/documents/source-view-actions");
    expect(await createSourceSignedUrl(DOC)).toEqual({ ok: false, error: MESSAGE_GENERIC });
  });
});

describe("getDocumentPageText", () => {
  function pagesClient(answer: { data: unknown; error: unknown }) {
    const filters: [string, unknown][] = [];
    const tables: string[] = [];
    const builder = {
      select: () => builder,
      eq(column: string, value: unknown) {
        filters.push([column, value]);
        return builder;
      },
      maybeSingle: async () => answer,
    };
    const client = {
      from(table: string) {
        tables.push(table);
        return builder;
      },
    } as unknown as DocumentsClient;
    return { client, filters, tables };
  }

  it("the page's text from document_pages, by document and page number", async () => {
    const { client, filters, tables } = pagesClient({ data: { text: "Fremmednøkler" }, error: null });
    expect(await getDocumentPageText(client, DOC, 3)).toBe("Fremmednøkler");
    expect(tables).toEqual(["document_pages"]);
    expect(filters).toEqual([
      ["document_id", DOC],
      ["page_number", 3],
    ]);
  });

  it('an empty page is "" (shown as "Denne siden har ingen tekst."), a missing one null', async () => {
    expect(await getDocumentPageText(pagesClient({ data: { text: "" }, error: null }).client, DOC, 1)).toBe("");
    expect(await getDocumentPageText(pagesClient({ data: null, error: null }).client, DOC, 1)).toBeNull();
  });

  it("malformed input is null without a query; a database error throws", async () => {
    const { client, tables } = pagesClient({ data: null, error: null });
    expect(await getDocumentPageText(client, "nope", 1)).toBeNull();
    expect(await getDocumentPageText(client, DOC, 0)).toBeNull();
    expect(await getDocumentPageText(client, DOC, 1.5)).toBeNull();
    expect(tables).toEqual([]);
    await expect(
      getDocumentPageText(pagesClient({ data: null, error: { code: "500" } }).client, DOC, 1),
    ).rejects.toThrow("getDocumentPageText failed: 500");
  });
});

describe("source-view helpers", () => {
  it("chip pages: each once, ascending", () => {
    expect(chipPages([3, 1, 3, 2])).toEqual([1, 2, 3]);
    expect(chipPages([12, 9, 100])).toEqual([9, 12, 100]);
    expect(chipPages([])).toEqual([]);
  });

  it("PDF or text by file name (fileKind)", () => {
    expect(sourceKindOf({ fileName: "Uke 5.PDF" })).toBe("pdf");
    expect(sourceKindOf({ fileName: "notater.txt" })).toBe("text");
    expect(sourceKindOf({ fileName: "notater.md" })).toBe("text");
  });

  it("the chip's visible text and accessible name (name starts with the visible text)", () => {
    const { visible, label } = sourceChipText(12);
    expect(visible).toBe("s. 12");
    expect(label).toBe("s. 12, åpne side 12");
    expect(label.startsWith(visible)).toBe(true);
  });

  it('"Side N av M" over the whole Document, and the new-tab address', () => {
    expect(pageHeading(12, 40)).toBe("Side 12 av 40");
    expect(totalPagesOf({ pageCount: 40 }, 12)).toBe(40);
    expect(totalPagesOf({ pageCount: null }, 3)).toBe(3);
    expect(newTabUrl("https://x/sign?token=t", 7)).toBe("https://x/sign?token=t#page=7");
  });

  it("sourceDocumentOf maps the Document row", () => {
    expect(
      sourceDocumentOf({ id: DOC, file_name: "a.pdf", page_count: 4, detected_language: "en" }),
    ).toEqual({ id: DOC, fileName: "a.pdf", pageCount: 4, detectedLanguage: "en" });
  });
});
