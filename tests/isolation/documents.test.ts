import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { acknowledgeNoticeWith } from "@/features/account/notice";
import { createCourseWith, deleteCourseWith } from "@/features/courses/mutations";
import type { Course } from "@/features/courses/course-input";
import {
  failStaleExtracting,
  removeOrphanObjects,
} from "@/features/documents/cleanup";
import { deleteDocumentWith } from "@/features/documents/delete";
import {
  BUCKET,
  MESSAGE_DOCUMENT_NOT_FOUND,
  MESSAGE_GENERIC,
  MESSAGE_NOT_FOUND,
  MESSAGE_SESSION_GONE,
  buildStoragePath,
} from "@/features/documents/document-input";
import {
  contentTypeFor,
  messageTooManyPages,
} from "@/features/documents/limits";
import { listDocuments } from "@/features/documents/queries";
import { registerDocumentWith } from "@/features/documents/register";
import { createSourceSignedUrlWith } from "@/features/documents/source-url";
import {
  makeNumberedPdf,
  makeScannedPdf,
  numberedPageText,
} from "../helpers/pdf";
import {
  deleteTestUsers,
  signUpRandomUser,
  testAdminClient,
  userClient,
  type TestUser,
} from "../helpers/supabase";

// Isolation test for public.documents, public.document_pages and the
// "documents" Storage bucket (FR3, FR6, FR7, FR8, AD-15), with real users on
// dev: A uploads and registers a PDF, a .txt, a .md and a scanned PDF; B
// cannot read or write A's Documents, pages or Storage objects; anon gets
// nothing; an unacknowledged user cannot upload; deleting the Course removes
// its rows and objects. Story 1.6: A deletes a Document (row, pages, object
// gone), B cannot delete A's, and the stale-extracting write and the orphan
// cleanup touch only the caller's own data and respect their time limits.

const created: string[] = [];
const uploadedPaths: string[] = [];
let userA: TestUser;
let userB: TestUser;
let courseA: Course;
let documentIdA: string;
let secondDocumentIdA: string;
// Documents in course A once the positive-control tests have run.
const COURSE_A_DOCUMENTS = 5;
let pathA: string;
let textPathA: string;
let textDocumentIdA: string;

const PAGES = 4;

async function upload(user: TestUser, bytes: Uint8Array, name = "uke5.pdf") {
  const documentId = randomUUID();
  const path = buildStoragePath(user.id, documentId, name);
  const { error } = await user.client.storage
    .from(BUCKET)
    .upload(path, bytes, {
      contentType: contentTypeFor(name) ?? "application/octet-stream",
      upsert: false,
    });
  if (!error) uploadedPaths.push(path);
  return { documentId, path, error };
}

beforeAll(async () => {
  userA = await signUpRandomUser("documents");
  created.push(userA.id);
  userB = await signUpRandomUser("documents");
  created.push(userB.id);
  for (const user of [userA, userB]) {
    const ack = await acknowledgeNoticeWith(user.client);
    if (!ack.ok) throw new Error(`acknowledge failed: ${ack.error}`);
  }

  const course = await createCourseWith(userA.client, { name: "IBE160" });
  if (!course.ok) throw new Error(`createCourse failed: ${course.error}`);
  courseA = course.data;

  const uploaded = await upload(userA, makeNumberedPdf(PAGES));
  if (uploaded.error) throw new Error(`upload failed: ${uploaded.error.message}`);
  documentIdA = uploaded.documentId;
  pathA = uploaded.path;
});

afterAll(async () => {
  // Storage objects are not removed by deleting the user (deleted users'
  // objects stay deferred); remove the test's own objects with the test admin.
  if (uploadedPaths.length > 0) {
    await testAdminClient().storage.from(BUCKET).remove(uploadedPaths);
  }
  await deleteTestUsers(created);
});

describe("documents: owner (positive control)", () => {
  it("A registers the upload: ready, with pages 1..N", async () => {
    const result = await registerDocumentWith(userA.client, {
      courseId: courseA.id,
      storagePath: pathA,
      fileName: "Uke 5 – økonomi.pdf",
    });
    expect(result).toEqual({
      ok: true,
      data: {
        id: documentIdA,
        fileName: "Uke 5 – økonomi.pdf",
        status: "ready",
        pageCount: PAGES,
      },
    });

    const { data: pages, error } = await userA.client
      .from("document_pages")
      .select("page_number, text, user_id")
      .eq("document_id", documentIdA)
      .order("page_number");
    expect(error).toBeNull();
    expect(pages?.map((p) => p.page_number)).toEqual([1, 2, 3, 4]);
    expect(pages?.map((p) => p.text)).toEqual(
      [1, 2, 3, 4].map(numberedPageText),
    );
    expect(pages?.every((p) => p.user_id === userA.id)).toBe(true);
  });

  it("A sees the Course's Documents, newest first", async () => {
    // A second Document, registered after the first.
    const second = await upload(userA, makeNumberedPdf(1), "uke6.pdf");
    expect(second.error).toBeNull();
    const registered = await registerDocumentWith(userA.client, {
      courseId: courseA.id,
      storagePath: second.path,
      fileName: "uke6.pdf",
    });
    expect(registered.ok).toBe(true);
    secondDocumentIdA = second.documentId;

    const list = await listDocuments(userA.client, courseA.id);
    expect(list.map((d) => d.id)).toEqual([secondDocumentIdA, documentIdA]);
    expect(list[1]).toMatchObject({
      id: documentIdA,
      course_id: courseA.id,
      file_name: "Uke 5 – økonomi.pdf",
      page_count: PAGES,
      status: "ready",
    });
  });

  it("registering the same path again is refused", async () => {
    expect(
      await registerDocumentWith(userA.client, {
        courseId: courseA.id,
        storagePath: pathA,
        fileName: "igjen.pdf",
      }),
    ).toEqual({ ok: false, error: MESSAGE_GENERIC });
    // The object is still there.
    const { error } = await userA.client.storage.from(BUCKET).download(pathA);
    expect(error).toBeNull();
  });

  it("a PDF over 150 pages is refused, its object deleted and no row kept", async () => {
    const uploaded = await upload(userA, makeNumberedPdf(151), "lang.pdf");
    expect(uploaded.error).toBeNull();
    expect(
      await registerDocumentWith(userA.client, {
        courseId: courseA.id,
        storagePath: uploaded.path,
        fileName: "lang.pdf",
      }),
    ).toEqual({ ok: false, error: messageTooManyPages(151) });
    const { data } = await userA.client.storage
      .from(BUCKET)
      .list(`${userA.id}/${uploaded.documentId}`);
    expect(data ?? []).toEqual([]);
    const rows = await userA.client
      .from("documents")
      .select("id")
      .eq("id", uploaded.documentId);
    expect(rows.data).toEqual([]);
  });

  it("the database rejects an unknown status", async () => {
    const { error } = await userA.client
      .from("documents")
      .update({ status: "done" })
      .eq("id", documentIdA);
    expect(error?.code).toBe("23514");
  });

  it("A registers a .txt: ready, segmented pages, nb", async () => {
    // About 5200 characters: two segments.
    const text =
      "Dette er notatene mine om datamodellering, og det er mye å lære. ".repeat(
        80,
      );
    const uploaded = await upload(
      userA,
      new TextEncoder().encode(text),
      "notater.txt",
    );
    expect(uploaded.error).toBeNull();
    textPathA = uploaded.path;
    textDocumentIdA = uploaded.documentId;
    const result = await registerDocumentWith(userA.client, {
      courseId: courseA.id,
      storagePath: uploaded.path,
      fileName: "Notater.txt",
    });
    expect(result.ok && result.data).toMatchObject({
      status: "ready",
      pageCount: 2,
    });

    const { data: pages } = await userA.client
      .from("document_pages")
      .select("page_number, text")
      .eq("document_id", uploaded.documentId)
      .order("page_number");
    expect(pages?.map((p) => p.page_number)).toEqual([1, 2]);
    expect(pages?.map((p) => p.text).join("")).toBe(text);
    const { data: doc } = await userA.client
      .from("documents")
      .select("status, page_count, detected_language")
      .eq("id", uploaded.documentId)
      .single();
    expect(doc).toEqual({
      status: "ready",
      page_count: 2,
      detected_language: "nb",
    });
  });

  it("A registers a .md: ready, stored as written, en", async () => {
    const text =
      "# Week 5\n\nAn entity is something that we want to store information about.\n";
    const uploaded = await upload(
      userA,
      new TextEncoder().encode(text),
      "uke5.md",
    );
    expect(uploaded.error).toBeNull();
    const result = await registerDocumentWith(userA.client, {
      courseId: courseA.id,
      storagePath: uploaded.path,
      fileName: "Uke 5.md",
    });
    expect(result.ok && result.data).toMatchObject({
      status: "ready",
      pageCount: 1,
    });
    const { data: pages } = await userA.client
      .from("document_pages")
      .select("page_number, text")
      .eq("document_id", uploaded.documentId);
    expect(pages).toEqual([{ page_number: 1, text }]);
    const { data: doc } = await userA.client
      .from("documents")
      .select("detected_language")
      .eq("id", uploaded.documentId)
      .single();
    expect(doc?.detected_language).toBe("en");
  });

  it("A registers a scanned PDF: unsupported_scanned, no pages, no language", async () => {
    const uploaded = await upload(userA, makeScannedPdf(10, 8), "skannet.pdf");
    expect(uploaded.error).toBeNull();
    const result = await registerDocumentWith(userA.client, {
      courseId: courseA.id,
      storagePath: uploaded.path,
      fileName: "skannet.pdf",
    });
    expect(result.ok && result.data).toMatchObject({
      status: "unsupported_scanned",
      pageCount: 10,
    });
    const { data: pages } = await userA.client
      .from("document_pages")
      .select("id")
      .eq("document_id", uploaded.documentId);
    expect(pages).toEqual([]);
    const { data: doc } = await userA.client
      .from("documents")
      .select("status, detected_language")
      .eq("id", uploaded.documentId)
      .single();
    expect(doc).toEqual({
      status: "unsupported_scanned",
      detected_language: null,
    });
  });

  it("the database rejects an unknown language and a language before ready", async () => {
    const unknown = await userA.client
      .from("documents")
      .update({ detected_language: "de" })
      .eq("id", documentIdA);
    expect(unknown.error?.code).toBe("23514");
    const notReady = await userA.client
      .from("documents")
      .update({ status: "extracting" })
      .eq("id", documentIdA);
    expect(notReady.error?.code).toBe("23514");
    expect(notReady.error?.message).toContain(
      "documents_detected_language_ready",
    );
  });
});

describe("documents: user B against user A's data", () => {
  it("B cannot list or select A's Documents", async () => {
    expect(await listDocuments(userB.client, courseA.id)).toEqual([]);
    const { data, error } = await userB.client
      .from("documents")
      .select("id")
      .eq("id", documentIdA);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("B cannot select A's pages", async () => {
    const { data, error } = await userB.client
      .from("document_pages")
      .select("id")
      .eq("document_id", documentIdA);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("B cannot read or list A's Storage object", async () => {
    const download = await userB.client.storage.from(BUCKET).download(pathA);
    expect(download.data).toBeNull();
    expect(download.error).not.toBeNull();
    const list = await userB.client.storage
      .from(BUCKET)
      .list(`${userA.id}/${documentIdA}`);
    expect(list.data ?? []).toEqual([]);
  });

  it("B cannot read A's text-file object or its pages", async () => {
    const download = await userB.client.storage.from(BUCKET).download(textPathA);
    expect(download.data).toBeNull();
    expect(download.error).not.toBeNull();
    const { data, error } = await userB.client
      .from("document_pages")
      .select("id")
      .eq("document_id", textDocumentIdA);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("B cannot upload under A's prefix", async () => {
    const path = buildStoragePath(userA.id, randomUUID(), "falsk.pdf");
    const { error } = await userB.client.storage
      .from(BUCKET)
      .upload(path, makeNumberedPdf(1), { contentType: "application/pdf" });
    expect(error).not.toBeNull();
    if (!error) uploadedPaths.push(path);
  });

  it("B cannot delete A's Storage object", async () => {
    await userB.client.storage.from(BUCKET).remove([pathA]);
    const { error } = await userA.client.storage.from(BUCKET).download(pathA);
    expect(error).toBeNull();
  });

  it("B cannot register A's path, and nothing is written", async () => {
    expect(
      await registerDocumentWith(userB.client, {
        courseId: courseA.id,
        storagePath: pathA,
        fileName: "stjålet.pdf",
      }),
    ).toEqual({ ok: false, error: MESSAGE_GENERIC });
    const { error } = await userA.client.storage.from(BUCKET).download(pathA);
    expect(error).toBeNull();
  });

  it("B cannot register a file into A's Course", async () => {
    const uploaded = await upload(userB, makeNumberedPdf(1));
    expect(uploaded.error).toBeNull();
    expect(
      await registerDocumentWith(userB.client, {
        courseId: courseA.id,
        storagePath: uploaded.path,
        fileName: "inn.pdf",
      }),
    ).toEqual({ ok: false, error: MESSAGE_NOT_FOUND });
    expect(await listDocuments(userA.client, courseA.id)).toHaveLength(
      COURSE_A_DOCUMENTS,
    );
  });

  it("B cannot insert a Document row into A's Course or as A", async () => {
    const id = randomUUID();
    for (const row of [
      { user_id: userB.id, path: `${userB.id}/${id}/x.pdf` },
      { user_id: userA.id, path: `${userA.id}/${id}/x.pdf` },
    ]) {
      const { error } = await userB.client.from("documents").insert({
        id,
        user_id: row.user_id,
        course_id: courseA.id,
        file_name: "x.pdf",
        storage_path: row.path,
        size_bytes: 10,
      });
      expect(error).not.toBeNull();
    }
    expect(await listDocuments(userA.client, courseA.id)).toHaveLength(
      COURSE_A_DOCUMENTS,
    );
  });

  it("B cannot add pages to or change A's Document", async () => {
    const insert = await userB.client.from("document_pages").insert({
      user_id: userB.id,
      document_id: documentIdA,
      page_number: 99,
      text: "falsk",
    });
    expect(insert.error).not.toBeNull();

    const update = await userB.client
      .from("documents")
      .update({ status: "extraction_failed" })
      .eq("id", documentIdA)
      .select();
    expect(update.error).toBeNull();
    expect(update.data).toEqual([]);

    const remove = await userB.client
      .from("document_pages")
      .delete()
      .eq("document_id", documentIdA)
      .select();
    expect(remove.error).toBeNull();
    expect(remove.data).toEqual([]);

    const list = await listDocuments(userA.client, courseA.id);
    expect(list.find((d) => d.id === documentIdA)?.status).toBe("ready");
  });
});

describe("documents: source view signed URL (Story 2.6)", () => {
  // The source view's createSourceSignedUrl logic with real sessions: the
  // existing documents_owner_select policy lets A sign A's own PDF and
  // refuses B and anon (Decision 3, no new policy).
  it("A's own session gets a working signed URL for A's PDF", async () => {
    const result = await createSourceSignedUrlWith(userA.client, documentIdA);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const response = await fetch(result.data.url);
    expect(response.status).toBe(200);
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
  });

  it("B's session cannot create a signed URL for A's Document", async () => {
    expect(await createSourceSignedUrlWith(userB.client, documentIdA)).toEqual({
      ok: false,
      error: MESSAGE_DOCUMENT_NOT_FOUND,
    });
    // Straight against Storage too: the policy refuses to sign A's object.
    const direct = await userB.client.storage.from(BUCKET).createSignedUrl(pathA, 60);
    expect(direct.data).toBeNull();
    expect(direct.error).not.toBeNull();
  });

  it("without a session there is no signed URL", async () => {
    expect(await createSourceSignedUrlWith(userClient(), documentIdA)).toEqual({
      ok: false,
      error: MESSAGE_SESSION_GONE,
    });
    const direct = await userClient().storage.from(BUCKET).createSignedUrl(pathA, 60);
    expect(direct.data).toBeNull();
    expect(direct.error).not.toBeNull();
  });
});

describe("documents without a session (anon)", () => {
  it("anon cannot read Documents or pages", async () => {
    const anon = userClient();
    for (const table of ["documents", "document_pages"] as const) {
      const { data, error } = await anon.from(table).select("id");
      expect(error?.code).toBe("42501");
      expect(data).toBeNull();
    }
  });

  it("anon cannot read or upload Storage objects", async () => {
    const anon = userClient();
    const download = await anon.storage.from(BUCKET).download(pathA);
    expect(download.data).toBeNull();
    const path = buildStoragePath(userA.id, randomUUID(), "anon.pdf");
    const { error } = await anon.storage
      .from(BUCKET)
      .upload(path, makeNumberedPdf(1), { contentType: "application/pdf" });
    expect(error).not.toBeNull();
    if (!error) uploadedPaths.push(path);
  });
});

describe("documents: Processing Notice gate in Storage", () => {
  it("an unacknowledged user cannot upload, even under their own prefix", async () => {
    const userC = await signUpRandomUser("documents");
    created.push(userC.id);
    const uploaded = await upload(userC, makeNumberedPdf(1));
    expect(uploaded.error).not.toBeNull();
  });
});

/** True when the object at `path` exists (checked as the test admin). */
async function objectExists(path: string): Promise<boolean> {
  const folder = path.split("/").slice(0, 2).join("/");
  const { data, error } = await testAdminClient()
    .storage.from(BUCKET)
    .list(folder);
  expect(error).toBeNull();
  return (data ?? []).some((o) => `${folder}/${o.name}` === path);
}

/** Uploads and registers a PDF for `user` in `courseId`. */
async function registerPdf(user: TestUser, courseId: string, pages = 2) {
  const uploaded = await upload(user, makeNumberedPdf(pages));
  expect(uploaded.error).toBeNull();
  const registered = await registerDocumentWith(user.client, {
    courseId,
    storagePath: uploaded.path,
    fileName: "slettes.pdf",
  });
  expect(registered.ok).toBe(true);
  return uploaded;
}

describe("documents cascade", () => {
  it("deleting the Course removes its Documents, pages and objects", async () => {
    const course = await createCourseWith(userA.client, { name: "Slettes" });
    if (!course.ok) throw new Error(course.error);
    const uploaded = await registerPdf(userA, course.data.id);
    expect(await objectExists(uploaded.path)).toBe(true);

    expect(await deleteCourseWith(userA.client, { id: course.data.id })).toEqual(
      { ok: true, data: { id: course.data.id } },
    );

    const admin = testAdminClient();
    const docs = await admin
      .from("documents")
      .select("id")
      .eq("id", uploaded.documentId);
    expect(docs.error).toBeNull();
    expect(docs.data).toEqual([]);
    const pages = await admin
      .from("document_pages")
      .select("id")
      .eq("document_id", uploaded.documentId);
    expect(pages.error).toBeNull();
    expect(pages.data).toEqual([]);
    expect(await objectExists(uploaded.path)).toBe(false);
  });
});

describe("documents: delete and cleanup (Story 1.6)", () => {
  let course: Course;
  const inMinutes = (m: number) => new Date(Date.now() + m * 60 * 1000);

  beforeAll(async () => {
    const result = await createCourseWith(userA.client, { name: "Sletting" });
    if (!result.ok) throw new Error(result.error);
    course = result.data;
  });

  it("B cannot delete A's Document: not found, nothing removed", async () => {
    const uploaded = await registerPdf(userA, course.id);
    expect(
      await deleteDocumentWith(userB.client, { id: uploaded.documentId }),
    ).toEqual({ ok: false, error: MESSAGE_DOCUMENT_NOT_FOUND });
    expect(
      await deleteDocumentWith(userClient(), { id: uploaded.documentId }),
    ).toEqual({ ok: false, error: MESSAGE_SESSION_GONE });
    const { data } = await testAdminClient()
      .from("documents")
      .select("id")
      .eq("id", uploaded.documentId);
    expect(data).toHaveLength(1);
    expect(await objectExists(uploaded.path)).toBe(true);
  });

  it("A deletes a Document: row, pages and object gone", async () => {
    const uploaded = await registerPdf(userA, course.id, 3);
    expect(
      await deleteDocumentWith(userA.client, { id: uploaded.documentId }),
    ).toEqual({ ok: true, data: { id: uploaded.documentId } });
    const admin = testAdminClient();
    const docs = await admin
      .from("documents")
      .select("id")
      .eq("id", uploaded.documentId);
    expect(docs.error).toBeNull();
    expect(docs.data).toEqual([]);
    const pages = await admin
      .from("document_pages")
      .select("id")
      .eq("document_id", uploaded.documentId);
    expect(pages.error).toBeNull();
    expect(pages.data).toEqual([]);
    expect(await objectExists(uploaded.path)).toBe(false);
    const list = await listDocuments(userA.client, course.id);
    expect(list.map((d) => d.id)).not.toContain(uploaded.documentId);
  });

  it("a stale extracting Document is written as failed, a fresh one is not", async () => {
    const id = randomUUID();
    const inserted = await userA.client.from("documents").insert({
      id,
      user_id: userA.id,
      course_id: course.id,
      file_name: "avbrutt.pdf",
      storage_path: `${userA.id}/${id}/avbrutt.pdf`,
      size_bytes: 10,
      status: "extracting",
    });
    expect(inserted.error).toBeNull();
    const status = async () =>
      (
        await testAdminClient()
          .from("documents")
          .select("status")
          .eq("id", id)
          .single()
      ).data?.status;

    // Just created: still being read.
    expect(await failStaleExtracting(userA.client, new Date())).toEqual([]);
    expect(await status()).toBe("extracting");
    // B's cleanup never touches A's rows.
    expect(await failStaleExtracting(userB.client, inMinutes(20))).toEqual([]);
    expect(await status()).toBe("extracting");
    // Past the 10-minute limit: failed, and A can delete it.
    expect(await failStaleExtracting(userA.client, inMinutes(20))).toEqual([id]);
    expect(await status()).toBe("extraction_failed");
    expect(await deleteDocumentWith(userA.client, { id })).toEqual({
      ok: true,
      data: { id },
    });
  });

  it("the orphan cleanup keeps a fresh upload, removes an old one, own prefix only", async () => {
    const orphan = await upload(userA, makeNumberedPdf(1), "foreldrelos.pdf");
    expect(orphan.error).toBeNull();
    const kept = await registerPdf(userA, course.id);

    // 2 minutes old: an upload that may still be registered.
    expect(await removeOrphanObjects(userA.client, inMinutes(2))).toEqual([]);
    expect(await objectExists(orphan.path)).toBe(true);
    // B's cleanup cannot see or remove A's objects.
    expect(
      await removeOrphanObjects(userB.client, inMinutes(120)),
    ).not.toContain(orphan.path);
    expect(await objectExists(orphan.path)).toBe(true);
    // 2 hours old: removed; a registered Document's object stays.
    expect(await removeOrphanObjects(userA.client, inMinutes(120))).toContain(
      orphan.path,
    );
    expect(await objectExists(orphan.path)).toBe(false);
    expect(await objectExists(kept.path)).toBe(true);
  });
});
