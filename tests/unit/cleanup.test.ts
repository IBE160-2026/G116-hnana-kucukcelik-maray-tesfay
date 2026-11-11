import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_LIST_PAGES,
  MAX_ORPHAN_FOLDERS_PER_RUN,
  failStaleExtracting,
  removeOrphanObjects,
  runDocumentCleanup,
} from "@/features/documents/cleanup";
import {
  STALE_EXTRACTING_MS,
  isStaleExtracting,
} from "@/features/documents/document-input";
import { listDocuments } from "@/features/documents/queries";
import {
  fakeDocumentsClient,
  file,
  folder,
  steps,
  type DbCall,
} from "../helpers/fake-documents-client";

// The Document cleanup (features/documents/cleanup.ts) with a fake client:
// stale/fresh `extracting` limits and the orphan age rule (matrix rows
// "Stale extracting", "Fresh extracting", "Orphan", "In-flight upload",
// "Stale write"). The real database and Storage are covered by
// tests/isolation/documents.test.ts.

const USER = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const REGISTERED = "0b5f8a8e-3c1d-4e2f-9a6b-7c8d9e0f1a2b";
const ORPHAN = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const IN_FLIGHT = "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b";
const COURSE = "2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f";

const NOW = new Date("2026-11-11T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const MIN = 60 * 1000;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("isStaleExtracting", () => {
  it("is true only for extracting older than 10 minutes", () => {
    const at = (status: string, created_at: string) =>
      isStaleExtracting({ status, created_at }, NOW);
    expect(at("extracting", ago(30 * 1000))).toBe(false);
    expect(at("extracting", ago(STALE_EXTRACTING_MS))).toBe(false);
    expect(at("extracting", ago(11 * MIN))).toBe(true);
    expect(at("ready", ago(60 * MIN))).toBe(false);
    expect(at("extracting", "not a date")).toBe(false);
  });
});

describe("failStaleExtracting", () => {
  it("updates only the caller's extracting rows older than 10 minutes", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const { client, log } = fakeDocumentsClient({
      respond: () => ({
        data: [{ id: REGISTERED, user_id: USER }],
        error: null,
      }),
    });
    expect(await failStaleExtracting(client, NOW)).toEqual([REGISTERED]);
    expect(log).toHaveLength(1);
    const call = (log[0] as { call: DbCall }).call;
    expect(call).toMatchObject({
      table: "documents",
      op: "update",
      values: { status: "extraction_failed" },
    });
    expect(call.filters).toEqual([
      ["eq", "status", "extracting"],
      ["lt", "created_at", ago(10 * MIN)],
    ]);
    expect(console.info).toHaveBeenCalledWith(
      JSON.stringify({
        event: "document_extraction_stale",
        userId: USER,
        documentId: REGISTERED,
      }),
    );
  });

  it("returns [] on a database error or a thrown error", async () => {
    const failing = fakeDocumentsClient({
      respond: () => ({ data: null, error: { code: "XX000" } }),
    });
    expect(await failStaleExtracting(failing.client, NOW)).toEqual([]);
    const throwing = fakeDocumentsClient({
      respond: () => {
        throw new TypeError("fetch failed");
      },
    });
    expect(await failStaleExtracting(throwing.client, NOW)).toEqual([]);
  });
});

describe("listDocuments shows a stale extracting Document as failed", () => {
  it("fresh stays extracting, stale shows extraction_failed", async () => {
    const row = (id: string, created_at: string) => ({
      id,
      course_id: COURSE,
      file_name: "x.pdf",
      page_count: 1,
      status: "extracting",
      created_at,
    });
    const { client } = fakeDocumentsClient({
      respond: () => ({
        data: [row(IN_FLIGHT, ago(30 * 1000)), row(ORPHAN, ago(11 * MIN))],
        error: null,
      }),
    });
    const list = await listDocuments(client, COURSE, NOW);
    expect(list.map((d) => d.status)).toEqual([
      "extracting",
      "extraction_failed",
    ]);
  });
});

describe("removeOrphanObjects", () => {
  const folders = {
    [USER]: [
      folder(REGISTERED),
      folder(ORPHAN),
      folder(IN_FLIGHT),
      folder("not-a-uuid"),
      file("loose.pdf", ago(5 * 60 * MIN)),
    ],
    [`${USER}/${REGISTERED}`]: [file("uke5.pdf", ago(5 * 60 * MIN))],
    [`${USER}/${ORPHAN}`]: [file("gammel.pdf", ago(2 * 60 * MIN))],
    [`${USER}/${IN_FLIGHT}`]: [file("ny.pdf", ago(2 * MIN))],
  };
  // Only REGISTERED has a documents row.
  const respond = (call: DbCall) => {
    const ids = (call.filters.find((f) => f[0] === "in")?.[2] ?? []) as string[];
    return {
      data: ids.filter((id) => id === REGISTERED).map((id) => ({ id })),
      error: null,
    };
  };

  it("removes a 2 h old folder with no row and keeps a 2 min old one", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const { client, log } = fakeDocumentsClient({ user: USER, folders, respond });
    expect(await removeOrphanObjects(client, NOW)).toEqual([
      `${USER}/${ORPHAN}/gammel.pdf`,
    ]);
    const removes = log.filter((e) => e.kind === "remove");
    expect(removes).toEqual([
      { kind: "remove", paths: [`${USER}/${ORPHAN}/gammel.pdf`] },
    ]);
    // The lookup only asks about uuid-named folders.
    const lookup = log.find((e) => e.kind === "db");
    expect(lookup?.kind === "db" && lookup.call.filters).toEqual([
      ["in", "id", [REGISTERED, ORPHAN, IN_FLIGHT]],
    ]);
    // A folder with a row is never listed or touched.
    expect(steps(log)).not.toContain(`list ${USER}/${REGISTERED}`);
  });

  it("keeps an orphan exactly at the 1 h limit", async () => {
    const { client } = fakeDocumentsClient({
      user: USER,
      folders: {
        [USER]: [folder(ORPHAN)],
        [`${USER}/${ORPHAN}`]: [file("a.pdf", ago(60 * MIN))],
      },
      respond: () => ({ data: [], error: null }),
    });
    expect(await removeOrphanObjects(client, NOW)).toEqual([]);
  });

  it("keeps a folder whose newest object is fresh, even if another is old", async () => {
    const { client } = fakeDocumentsClient({
      user: USER,
      folders: {
        [USER]: [folder(ORPHAN)],
        [`${USER}/${ORPHAN}`]: [
          file("a.pdf", ago(5 * 60 * MIN)),
          file("b.pdf", ago(MIN)),
        ],
      },
      respond: () => ({ data: [], error: null }),
    });
    expect(await removeOrphanObjects(client, NOW)).toEqual([]);
  });

  it("removes nothing when the row lookup fails", async () => {
    const { client, log } = fakeDocumentsClient({
      user: USER,
      folders,
      respond: () => ({ data: null, error: { code: "XX000" } }),
    });
    expect(await removeOrphanObjects(client, NOW)).toEqual([]);
    expect(log.some((e) => e.kind === "remove")).toBe(false);
  });

  it("removes nothing when listing fails or there is no session", async () => {
    const listing = fakeDocumentsClient({
      user: USER,
      folders,
      respond,
      listError: true,
    });
    expect(await removeOrphanObjects(listing.client, NOW)).toEqual([]);
    expect(listing.log.some((e) => e.kind === "remove")).toBe(false);

    const anon = fakeDocumentsClient({ user: null, folders, respond });
    expect(await removeOrphanObjects(anon.client, NOW)).toEqual([]);
    expect(anon.log).toEqual([]);
  });

  it("never throws when Storage throws", async () => {
    const { client } = fakeDocumentsClient({
      user: USER,
      folders,
      respond,
      removeThrows: true,
    });
    expect(await removeOrphanObjects(client, NOW)).toEqual([]);
  });

  it("lists every page of a large prefix", async () => {
    const many = Array.from({ length: 150 }, (_, i) =>
      folder(`00000000-0000-4000-8000-${String(i).padStart(12, "0")}`),
    );
    const { client, log } = fakeDocumentsClient({
      user: USER,
      folders: { [USER]: many },
      // Every folder has a row: nothing to remove.
      respond: (call) => ({
        data: ((call.filters[0]?.[2] ?? []) as string[]).map((id) => ({ id })),
        error: null,
      }),
    });
    expect(await removeOrphanObjects(client, NOW)).toEqual([]);
    expect(steps(log).filter((s) => s === `list ${USER}`)).toHaveLength(2);
    expect(log.filter((e) => e.kind === "db")).toHaveLength(3);
  });
});

describe("removeOrphanObjects caps", () => {
  const uuid = (i: number) =>
    `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;

  it("gives up (keeps everything) past MAX_LIST_PAGES full pages", async () => {
    const many = Array.from(
      { length: MAX_LIST_PAGES * 100 },
      (_, i) => folder(uuid(i)),
    );
    const { client, log } = fakeDocumentsClient({
      user: USER,
      folders: { [USER]: many },
      respond: () => ({ data: [], error: null }),
    });
    expect(await removeOrphanObjects(client, NOW)).toEqual([]);
    expect(steps(log).filter((s) => s === `list ${USER}`)).toHaveLength(
      MAX_LIST_PAGES,
    );
    expect(log.some((e) => e.kind === "db" || e.kind === "remove")).toBe(false);
  });

  it("handles at most MAX_ORPHAN_FOLDERS_PER_RUN row-less folders per run", async () => {
    const count = MAX_ORPHAN_FOLDERS_PER_RUN + 5;
    const ids = Array.from({ length: count }, (_, i) => uuid(i));
    const folders: Record<string, ReturnType<typeof file>[]> = {
      [USER]: ids.map(folder),
    };
    for (const id of ids) {
      folders[`${USER}/${id}`] = [file("x.pdf", ago(2 * 60 * MIN))];
    }
    const { client, log } = fakeDocumentsClient({
      user: USER,
      folders,
      respond: () => ({ data: [], error: null }),
    });
    const removed = await removeOrphanObjects(client, NOW);
    expect(removed).toHaveLength(MAX_ORPHAN_FOLDERS_PER_RUN);
    expect(log.filter((e) => e.kind === "remove")).toHaveLength(
      MAX_ORPHAN_FOLDERS_PER_RUN,
    );
  });

  it("logs an ids-only event when an orphan removal fails", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const { client } = fakeDocumentsClient({
      user: USER,
      folders: {
        [USER]: [folder(ORPHAN)],
        [`${USER}/${ORPHAN}`]: [file("gammel.pdf", ago(2 * 60 * MIN))],
      },
      respond: () => ({ data: [], error: null }),
      removeError: true,
    });
    expect(await removeOrphanObjects(client, NOW)).toEqual([]);
    expect(console.info).toHaveBeenCalledWith(
      JSON.stringify({
        event: "document_object_remove_failed",
        userId: USER,
        documentId: ORPHAN,
      }),
    );
  });
});

describe("the stale limit and the upload route's maxDuration", () => {
  it("STALE_EXTRACTING_MS is at least 5x the upload page's maxDuration (60 s)", () => {
    const source = readFileSync(
      fileURLToPath(
        new URL("../../app/courses/[courseId]/upload/page.tsx", import.meta.url),
      ),
      "utf8",
    );
    const match = source.match(/export const maxDuration = (\d+);/);
    expect(match?.[1]).toBe("60");
    expect(STALE_EXTRACTING_MS).toBeGreaterThanOrEqual(
      5 * Number(match?.[1]) * 1000,
    );
  });
});

describe("runDocumentCleanup", () => {
  it("writes stale rows, then sweeps Storage, without the user lookup when given", async () => {
    const getUser = vi.fn();
    const { client, log } = fakeDocumentsClient({
      user: USER,
      folders: { [USER]: [] },
    });
    client.auth.getUser = getUser;
    await runDocumentCleanup(client, NOW, USER);
    expect(steps(log)).toEqual(["update documents", `list ${USER}`]);
    expect(getUser).not.toHaveBeenCalled();
  });
});
