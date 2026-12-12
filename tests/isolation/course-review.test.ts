import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { acknowledgeNoticeWith } from "@/features/account/notice";
import { createCourseWith } from "@/features/courses/mutations";
import { listDocuments } from "@/features/documents/queries";
import { countCourseFlashcardsOrZero, listCourseFlashcards } from "@/features/generation/queries";
import { loadCourseReview } from "@/features/review/load-course-review";
import { loadReview } from "@/features/review/load-review";
import { markFlashcard } from "@/features/review/mark-actions";
import { listFlashcardMarks } from "@/features/review/queries";
import { initialQueue } from "@/features/review/queue";
import {
  deleteTestUsers,
  randomEmail,
  randomPassword,
  testAdminClient,
  userClient,
  type TestUser,
} from "../helpers/supabase";

// Isolation test for Story 5.4 (FR20, FR21, AD-3, AD-11, spec decisions 2,
// 5, 8, 12, 17–19, 21; scenario matrix rows 1, 2, 4, 9, 12, 14, 16) with
// two real users on dev — the permanent form of the pre-implementation
// check. Every read runs exactly as the app runs it, with the student's
// own session (RLS), never the admin client; marks are written by the
// real markFlashcard action (or, for the chunk test, by the same upsert
// with the student's session). The queue is the real initialQueue.
// Student A: a Course with four Documents (created_at d1 oldest … d4
// newest; 40, 0, 45 and 35 cards, written by replace_material), another
// Course with 5 cards and an empty Course. Student B: an own Course with 7
// cards. Then:
// - the Course read: 120 cards grouped d4 → d3 → d1 in position order, d2
//   (0 cards) skipped silently, verification and language from the job;
// - the count: 120 / 5 / 0 for A's Courses; under RLS 0 for B on A's
//   Course and 7 for B's own;
// - the marks in chunks: 120 card ids and 105 marks → every mark back;
// - shared marks (decision 5): a miss from the Document review leads the
//   Course queue; marks from the Course review lead the Document queues;
// - B sees nothing of A's (notFound(), 0 cards, 0 marks); an unknown or
//   malformed id is notFound(), no session is /auth/login.
// Students cannot delete flashcard_marks (only markFlashcard writes, AD-11),
// so the marks are cleared between steps with the test-only admin client.
// Users are created with the admin API (no sign-up mail) and deleted at
// the end (cascading every row); afterAll checks that nothing is left.

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const created: string[] = [];
let userA: TestUser;
let userB: TestUser;
let courseA: string;
let courseOther: string;
let courseEmpty: string;
let courseB: string;
/** A's Documents d1 (oldest) … d4 (newest) and their card ids in position order. */
const docs: Record<"d1" | "d2" | "d3" | "d4", string> = { d1: "", d2: "", d3: "", d4: "" };
const cardsOf: Record<"d1" | "d2" | "d3" | "d4", string[]> = { d1: [], d2: [], d3: [], d4: [] };
let cardsB: string[] = [];

async function adminUser(prefix: string): Promise<TestUser> {
  const email = randomEmail(prefix);
  const password = randomPassword();
  const { data, error } = await testAdminClient().auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`createUser failed: ${error?.code ?? "no user"}`);
  created.push(data.user.id);
  const client = userClient();
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error || !signIn.data.session) throw new Error(`sign-in failed: ${signIn.error?.code ?? "no session"}`);
  return { client, id: data.user.id, email, password };
}

async function makeCourse(user: TestUser, name: string): Promise<string> {
  const result = await createCourseWith(user.client, { name });
  if (!result.ok) throw new Error(result.error);
  return result.data.id;
}

async function makeDocument(user: TestUser, courseId: string, fileName: string, createdAt: string): Promise<string> {
  const id = randomUUID();
  const { error } = await testAdminClient().from("documents").insert({
    id,
    user_id: user.id,
    course_id: courseId,
    file_name: fileName,
    storage_path: `${user.id}/${id}/doc.pdf`,
    size_bytes: 1000,
    page_count: 3,
    status: "ready",
    created_at: createdAt,
  });
  if (error) throw new Error(`document insert failed: ${error.code}`);
  return id;
}

/**
 * Writes `count` flashcards for the Document as a job would
 * (replace_material, rows given in REVERSE position order); returns their
 * ids in position order.
 */
async function writeCards(user: TestUser, documentId: string, count: number, lang = "nb"): Promise<string[]> {
  if (count === 0) return [];
  const admin = testAdminClient();
  const job = await admin
    .from("generation_jobs")
    .insert({
      user_id: user.id,
      document_id: documentId,
      status: "running",
      detail_level: "standard",
      output_language: lang,
      planned_steps: ["flashcards"],
    })
    .select("id")
    .single();
  if (job.error || !job.data) throw new Error(`job insert failed: ${job.error?.code}`);
  const rows = Array.from({ length: count }, (_, i) => ({
    position: count - 1 - i,
    front: `Spørsmål ${count - i}?`,
    back: `Svar ${count - i}.`,
    source_pages: [((count - 1 - i) % 3) + 1],
  }));
  const written = await admin.rpc("replace_material", { job_id: job.data.id, kind: "flashcards", rows });
  if (written.error) throw new Error(`replace_material failed: ${written.error.code}`);
  const done = await admin.from("generation_jobs").update({ status: "completed" }).eq("id", job.data.id);
  if (done.error) throw new Error(`job update failed: ${done.error.code}`);
  const cards = await admin.from("flashcards").select("id").eq("document_id", documentId).order("position");
  if (cards.error) throw new Error(`cards read failed: ${cards.error.code}`);
  return (cards.data ?? []).map((card) => card.id);
}

/** Students cannot delete marks (AD-11): the test-only admin client clears them. */
async function clearMarks(user: TestUser) {
  const { error } = await testAdminClient().from("flashcard_marks").delete().eq("user_id", user.id);
  expect(error).toBeNull();
}

/** The Course's queue as a new session would start it. */
async function courseQueue(user: TestUser, courseId: string): Promise<string[]> {
  const { cards, marks } = await loadCourseReview(user.client, courseId);
  return initialQueue(
    cards.map((card) => card.id),
    marks,
  );
}

async function documentQueue(user: TestUser, documentId: string): Promise<string[]> {
  const { cards, marks } = await loadReview(user.client, documentId);
  return initialQueue(
    cards.map((card) => card.id),
    marks,
  );
}

/** The Course's order with no marks: d4, d3, d1 in position order (d2 has none). */
const courseOrder = () => [...cardsOf.d4, ...cardsOf.d3, ...cardsOf.d1];

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  userA = await adminUser("course-review");
  userB = await adminUser("course-review");
  for (const user of [userA, userB]) {
    const ack = await acknowledgeNoticeWith(user.client);
    if (!ack.ok) throw new Error(`acknowledge failed: ${ack.error}`);
  }
  courseA = await makeCourse(userA, "IBE160 kursrepetisjon");
  courseOther = await makeCourse(userA, "IBE160 et annet kurs");
  courseEmpty = await makeCourse(userA, "IBE160 tomt kurs");
  courseB = await makeCourse(userB, "IBE160 B sitt kurs");
  docs.d1 = await makeDocument(userA, courseA, "d1.pdf", "2026-11-01T10:00:00Z");
  docs.d2 = await makeDocument(userA, courseA, "d2.pdf", "2026-11-02T10:00:00Z");
  docs.d3 = await makeDocument(userA, courseA, "d3.pdf", "2026-11-03T10:00:00Z");
  docs.d4 = await makeDocument(userA, courseA, "d4.pdf", "2026-11-04T10:00:00Z");
  cardsOf.d1 = await writeCards(userA, docs.d1, 40);
  cardsOf.d3 = await writeCards(userA, docs.d3, 45, "en");
  cardsOf.d4 = await writeCards(userA, docs.d4, 35);
  const other = await makeDocument(userA, courseOther, "o.pdf", "2026-11-05T10:00:00Z");
  await writeCards(userA, other, 5);
  const documentB = await makeDocument(userB, courseB, "b.pdf", "2026-11-05T10:00:00Z");
  cardsB = await writeCards(userB, documentB, 7);
}, 120_000);

afterAll(async () => {
  vi.restoreAllMocks();
  await deleteTestUsers(created);
  const admin = testAdminClient();
  for (const table of ["courses", "documents", "flashcards", "flashcard_marks"] as const) {
    const { data } = await admin.from(table).select("user_id").in("user_id", created);
    expect(data ?? [], table).toEqual([]);
  }
});

describe("the Course read as the student (decisions 2, 8, 17; matrix rows 1, 9, 14)", () => {
  it("120 cards grouped d4 → d3 → d1 in position order; d2 (0 cards) skipped silently", async () => {
    const documents = await listDocuments(userA.client, courseA);
    expect(documents.map((document) => document.id)).toEqual([docs.d4, docs.d3, docs.d2, docs.d1]);
    const cards = await listCourseFlashcards(userA.client, documents);
    expect(cards).toHaveLength(120);
    expect(cards.map((card) => card.id)).toEqual(courseOrder());
    expect(cards.some((card) => card.documentId === docs.d2)).toBe(false);
    expect(cards[0]).toMatchObject({ documentId: docs.d4, front: "Spørsmål 1?", lang: "nb", jobEnded: true });
    const firstOfD3 = cards[cardsOf.d4.length];
    expect(firstOfD3).toMatchObject({ documentId: docs.d3, front: "Spørsmål 1?", lang: "en" });
    expect(new Set(cards.map((card) => card.id)).size).toBe(120);
  });

  it("review F1: the cursor form of listCourseFlashcards, with small pages on dev, reads every card once in the same order", async () => {
    // The same query listCourseFlashcards sends (keyset after the last row
    // read, order document_id, position, id), with a limit of 7 so the
    // three Documents take 18 pages; uuid order is Postgres's on both sides.
    const ids = [docs.d4, docs.d3, docs.d2, docs.d1];
    const rows: { id: string; document_id: string; position: number }[] = [];
    let last: { document_id: string; position: number } | undefined;
    let pages = 0;
    for (;;) {
      let query = userA.client.from("flashcards").select("id, document_id, position").in("document_id", ids);
      if (last) {
        query = query.or(
          `document_id.gt.${last.document_id},and(document_id.eq.${last.document_id},position.gt.${last.position})`,
        );
      }
      const { data, error } = await query.order("document_id").order("position").order("id").limit(7);
      expect(error).toBeNull();
      pages += 1;
      if (!data || data.length === 0) break;
      rows.push(...data);
      last = data[data.length - 1];
    }
    expect(pages).toBe(Math.ceil(120 / 7) + 1);
    expect(rows).toHaveLength(120);
    expect(new Set(rows.map((row) => row.id)).size).toBe(120);
    const documents = await listDocuments(userA.client, courseA);
    const cards = await listCourseFlashcards(userA.client, documents);
    expect(new Set(cards.map((card) => card.id))).toEqual(new Set(rows.map((row) => row.id)));
  });

  it("loadCourseReview: the Course, its four Documents, the cards in the Course's order and no marks yet", async () => {
    const data = await loadCourseReview(userA.client, courseA);
    expect(data.course.id).toBe(courseA);
    expect(data.documents.map((document) => document.file_name)).toEqual(["d4.pdf", "d3.pdf", "d2.pdf", "d1.pdf"]);
    expect(data.cards.map((card) => card.id)).toEqual(courseOrder());
    expect(data.marks).toEqual([]);
    expect(initialQueue(data.cards.map((card) => card.id), data.marks)).toEqual(courseOrder());
  });

  it("a Course without cards: the loader gives no cards (the route's empty state)", async () => {
    const data = await loadCourseReview(userA.client, courseEmpty);
    expect(data.cards).toEqual([]);
    expect(data.marks).toEqual([]);
  });
});

describe("the count for the Course page (decisions 4, 19)", () => {
  it("A: 120 for the Course, 5 for the other, 0 for the empty one", async () => {
    expect(await countCourseFlashcardsOrZero(userA.client, courseA)).toBe(120);
    expect(await countCourseFlashcardsOrZero(userA.client, courseOther)).toBe(5);
    expect(await countCourseFlashcardsOrZero(userA.client, courseEmpty)).toBe(0);
  });

  it("RLS: B counts 0 for A's Course and 7 for B's own", async () => {
    expect(await countCourseFlashcardsOrZero(userB.client, courseA)).toBe(0);
    expect(await countCourseFlashcardsOrZero(userB.client, courseB)).toBe(7);
  });
});

describe("the marks in chunks (decision 18; matrix row 14)", () => {
  it("120 card ids and 105 marks: every mark comes back", async () => {
    const ids = courseOrder();
    const rows = ids.slice(0, 105).map((id, i) => ({
      flashcard_id: id,
      user_id: userA.id,
      mark: i % 2 === 0 ? "knew" : "did_not_know",
    }));
    // The same upsert as markFlashcard, with A's own session, in one request.
    const written = await userA.client.from("flashcard_marks").upsert(rows, { onConflict: "flashcard_id" });
    expect(written.error).toBeNull();
    const marks = await listFlashcardMarks(userA.client, ids);
    expect(marks).toHaveLength(105);
    expect(new Set(marks.map((mark) => mark.flashcardId))).toEqual(new Set(ids.slice(0, 105)));
    await clearMarks(userA);
    expect(await listFlashcardMarks(userA.client, ids)).toEqual([]);
  });
});

describe("the marks are shared by the Document and the Course review (decision 5; matrix rows 2, 4)", () => {
  it("a miss from the Document review leads the Course queue; marks from the Course review lead the Document queues", async () => {
    createClientMock.mockResolvedValue(userA.client);
    const d1Card = cardsOf.d1[10];
    const d3Card = cardsOf.d3[20];
    // As in the Document review of d1.
    expect((await markFlashcard(d1Card, "did_not_know")).ok).toBe(true);
    expect((await documentQueue(userA, docs.d1))[0]).toBe(d1Card);
    const course = await courseQueue(userA, courseA);
    expect(course[0]).toBe(d1Card);
    expect(course.slice(1)).toEqual(courseOrder().filter((id) => id !== d1Card));

    // As in the Course review: d3's card missed, then d1's card known.
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect((await markFlashcard(d3Card, "did_not_know")).ok).toBe(true);
    expect((await markFlashcard(d1Card, "knew")).ok).toBe(true);
    expect(await documentQueue(userA, docs.d1)).toEqual(cardsOf.d1);
    const d3 = await documentQueue(userA, docs.d3);
    expect(d3[0]).toBe(d3Card);
    expect(d3.slice(1)).toEqual(cardsOf.d3.filter((id) => id !== d3Card));
    const after = await courseQueue(userA, courseA);
    expect(after[0]).toBe(d3Card);
    expect(after.slice(1)).toEqual(courseOrder().filter((id) => id !== d3Card));
    await clearMarks(userA);
  });

  it("misses in several Documents: newest marked_at first across the Documents, the rest in the Course's order", async () => {
    createClientMock.mockResolvedValue(userA.client);
    const order = [cardsOf.d1[0], cardsOf.d4[5], cardsOf.d3[2]];
    for (const [i, id] of order.entries()) {
      if (i > 0) await new Promise((resolve) => setTimeout(resolve, 1_100));
      expect((await markFlashcard(id, "did_not_know")).ok).toBe(true);
    }
    const queue = await courseQueue(userA, courseA);
    expect(queue.slice(0, 3)).toEqual([...order].reverse());
    expect(queue.slice(3)).toEqual(courseOrder().filter((id) => !order.includes(id)));
    await clearMarks(userA);
  });
});

describe("another student sees nothing (decision 21; matrix rows 12, 16)", () => {
  it("B: A's Course is notFound(); A's cards, marks and count are invisible", async () => {
    createClientMock.mockResolvedValue(userA.client);
    expect((await markFlashcard(cardsOf.d4[0], "did_not_know")).ok).toBe(true);
    await expect(loadCourseReview(userB.client, courseA)).rejects.toThrow("NOT_FOUND");
    expect(await listDocuments(userB.client, courseA)).toEqual([]);
    const ids = Object.values(docs).map((id) => ({ id }));
    expect(await listCourseFlashcards(userB.client, ids)).toEqual([]);
    expect(await listFlashcardMarks(userB.client, courseOrder())).toEqual([]);
    expect(await countCourseFlashcardsOrZero(userB.client, courseA)).toBe(0);
    // B's own Course still works.
    const own = await loadCourseReview(userB.client, courseB);
    expect(own.cards.map((card) => card.id)).toEqual(cardsB);
    await clearMarks(userA);
  });

  it("an unknown or malformed Course id is notFound(); no session is /auth/login", async () => {
    await expect(loadCourseReview(userA.client, randomUUID())).rejects.toThrow("NOT_FOUND");
    await expect(loadCourseReview(userA.client, "not-a-uuid")).rejects.toThrow("NOT_FOUND");
    await expect(loadCourseReview(userClient(), courseA)).rejects.toThrow("REDIRECT /auth/login");
  });
});
