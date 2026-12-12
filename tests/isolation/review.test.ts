import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { acknowledgeNoticeWith } from "@/features/account/notice";
import { createCourseWith } from "@/features/courses/mutations";
import { markFlashcard } from "@/features/review/mark-actions";
import { MESSAGE_CARD_NOT_FOUND } from "@/features/review/messages";
import { listFlashcardMarks } from "@/features/review/queries";
import {
  deleteTestUsers,
  signUpRandomUser,
  testAdminClient,
  userClient,
  type TestUser,
} from "../helpers/supabase";

// Isolation test for public.flashcard_marks (Story 3.1, AD-2, AD-11,
// FR21), with two real users on dev. The real markFlashcard Server Action
// runs with each user's own user-session client (createClient is mocked to
// return it, since there are no request cookies here): A marks A's cards
// (insert, then update on the same row; marked_at from the database); A
// reads only A's marks; B can neither read nor write A's marks, through the
// action or raw table access (RLS, composite FK, column grants); no one can
// delete a mark or send/update marked_at or id; anon can neither read nor
// insert. marked_at moves forward on update (database trigger). The marks cascade
// when replace_material replaces the flashcards and when the Document is
// deleted. Documents, jobs and flashcards are set up with the test-only
// admin client (no Storage object, no Claude call); only two users are
// created (dev rate-limits sign-ups).

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));

const PAGES = 3;
const created: string[] = [];
let userA: TestUser;
let userB: TestUser;
let documentA: string;
let documentB: string;
let cardsA: string[] = [];
let cardsB: string[] = [];

/** Acts as `user` in the Server Action (its own user-session client). */
function as(user: TestUser) {
  createClientMock.mockResolvedValue(user.client);
}

async function makeDocument(user: TestUser): Promise<string> {
  const course = await createCourseWith(user.client, { name: "IBE160 repetisjon" });
  if (!course.ok) throw new Error(course.error);
  const id = randomUUID();
  const { error } = await testAdminClient()
    .from("documents")
    .insert({
      id,
      user_id: user.id,
      course_id: course.data.id,
      file_name: "uke9.pdf",
      storage_path: `${user.id}/${id}/uke9.pdf`,
      size_bytes: 1000,
      page_count: PAGES,
      status: "ready",
    });
  if (error) throw new Error(`document insert failed: ${error.code}`);
  return id;
}

/** Writes `count` flashcards for the Document as a job would (replace_material). */
async function writeCards(user: TestUser, documentId: string, count: number): Promise<string[]> {
  const admin = testAdminClient();
  const job = await admin
    .from("generation_jobs")
    .insert({
      user_id: user.id,
      document_id: documentId,
      status: "running",
      detail_level: "standard",
      output_language: "nb",
      planned_steps: ["flashcards"],
    })
    .select("id")
    .single();
  if (job.error || !job.data) throw new Error(`job insert failed: ${job.error?.code}`);
  const rows = Array.from({ length: count }, (_, i) => ({
    position: i,
    front: `Spørsmål ${i + 1}?`,
    back: `Svar ${i + 1}.`,
    source_pages: [(i % PAGES) + 1],
  }));
  const written = await admin.rpc("replace_material", {
    job_id: job.data.id,
    kind: "flashcards",
    rows,
  });
  if (written.error) throw new Error(`replace_material failed: ${written.error.code}`);
  const done = await admin.from("generation_jobs").update({ status: "completed" }).eq("id", job.data.id);
  if (done.error) throw new Error(`job update failed: ${done.error.code}`);
  const cards = await admin
    .from("flashcards")
    .select("id")
    .eq("document_id", documentId)
    .order("position");
  if (cards.error) throw new Error(`cards read failed: ${cards.error.code}`);
  return (cards.data ?? []).map((card) => card.id);
}

async function markRow(flashcardId: string) {
  const { data, error } = await testAdminClient()
    .from("flashcard_marks")
    .select("id, user_id, mark, marked_at")
    .eq("flashcard_id", flashcardId)
    .maybeSingle();
  expect(error).toBeNull();
  return data;
}

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  userA = await signUpRandomUser("review");
  created.push(userA.id);
  userB = await signUpRandomUser("review");
  created.push(userB.id);
  for (const user of [userA, userB]) {
    const ack = await acknowledgeNoticeWith(user.client);
    if (!ack.ok) throw new Error(`acknowledge failed: ${ack.error}`);
  }
  documentA = await makeDocument(userA);
  documentB = await makeDocument(userB);
  cardsA = await writeCards(userA, documentA, 3);
  cardsB = await writeCards(userB, documentB, 2);
});

afterAll(async () => {
  vi.restoreAllMocks();
  await deleteTestUsers(created);
});

describe("flashcard_marks: owner (positive control)", () => {
  it("markFlashcard inserts, then updates the same row; marked_at comes from the database", async () => {
    as(userA);
    const before = Date.now();
    expect(await markFlashcard(cardsA[0], "did_not_know")).toEqual({
      ok: true,
      data: { flashcardId: cardsA[0], mark: "did_not_know" },
    });
    const first = await markRow(cardsA[0]);
    expect(first).toMatchObject({ user_id: userA.id, mark: "did_not_know" });
    // The database clock, within a generous window of the test's clock.
    expect(Math.abs(Date.parse(first!.marked_at) - before)).toBeLessThan(5 * 60_000);

    // Wait so the update trigger's now() is clearly later: strictly greater
    // fails if the update trigger were missing ("last missed first" relies
    // on it).
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect((await markFlashcard(cardsA[0], "knew")).ok).toBe(true);
    const second = await markRow(cardsA[0]);
    expect(second).toMatchObject({ id: first!.id, user_id: userA.id, mark: "knew" });
    expect(Date.parse(second!.marked_at)).toBeGreaterThan(Date.parse(first!.marked_at));
    const all = await testAdminClient()
      .from("flashcard_marks")
      .select("id")
      .eq("flashcard_id", cardsA[0]);
    expect(all.data).toHaveLength(1);

    expect((await markFlashcard(cardsA[1], "did_not_know")).ok).toBe(true);
  });

  it("A reads A's marks (listFlashcardMarks and raw select)", async () => {
    const marks = await listFlashcardMarks(userA.client, cardsA);
    expect(marks.map((m) => [m.flashcardId, m.mark]).sort()).toEqual(
      [
        [cardsA[0], "knew"],
        [cardsA[1], "did_not_know"],
      ].sort(),
    );
    const raw = await userA.client.from("flashcard_marks").select("flashcard_id, user_id");
    expect(raw.error).toBeNull();
    expect((raw.data ?? []).every((row) => row.user_id === userA.id)).toBe(true);
    expect(raw.data).toHaveLength(2);
  });

  it("the client cannot send marked_at or id (column grants), nor delete its own mark", async () => {
    const withTime = await userA.client.from("flashcard_marks").upsert(
      {
        flashcard_id: cardsA[2],
        user_id: userA.id,
        mark: "knew",
        marked_at: "2000-01-01T00:00:00Z",
      },
      { onConflict: "flashcard_id" },
    );
    expect(withTime.error?.code).toBe("42501");
    const withId = await userA.client
      .from("flashcard_marks")
      .insert({ id: randomUUID(), flashcard_id: cardsA[2], user_id: userA.id, mark: "knew" });
    expect(withId.error?.code).toBe("42501");
    expect(await markRow(cardsA[2])).toBeNull();

    const removed = await userA.client.from("flashcard_marks").delete().eq("flashcard_id", cardsA[0]);
    expect(removed.error?.code).toBe("42501");
    expect(await markRow(cardsA[0])).not.toBeNull();
  });

  it("the owner cannot update marked_at or id of an existing mark (update grant is column-limited)", async () => {
    const before = await markRow(cardsA[0]);
    expect(before).not.toBeNull();
    const withTime = await userA.client
      .from("flashcard_marks")
      .update({ marked_at: "2000-01-01T00:00:00Z" })
      .eq("flashcard_id", cardsA[0]);
    expect(withTime.error?.code).toBe("42501");
    const withId = await userA.client
      .from("flashcard_marks")
      .update({ id: randomUUID() })
      .eq("flashcard_id", cardsA[0]);
    expect(withId.error?.code).toBe("42501");
    expect(await markRow(cardsA[0])).toEqual(before);
  });

  it("a mark value outside knew / did_not_know is refused by the database", async () => {
    const { error } = await userA.client
      .from("flashcard_marks")
      .upsert({ flashcard_id: cardsA[2], user_id: userA.id, mark: "maybe" }, { onConflict: "flashcard_id" });
    expect(error?.code).toBe("23514");
  });
});

describe("flashcard_marks: user B against user A's marks", () => {
  it("B cannot read A's marks", async () => {
    expect(await listFlashcardMarks(userB.client, cardsA)).toEqual([]);
    const raw = await userB.client.from("flashcard_marks").select("id").in("flashcard_id", cardsA);
    expect(raw.error).toBeNull();
    expect(raw.data).toEqual([]);
  });

  it("markFlashcard as B on A's card: refused with the card-not-found message, A's marks unchanged", async () => {
    as(userB);
    // A's card with a mark (unique conflict → RLS) and without one (FK).
    for (const card of [cardsA[0], cardsA[2]]) {
      expect(await markFlashcard(card, "did_not_know")).toEqual({
        ok: false,
        error: MESSAGE_CARD_NOT_FOUND,
      });
    }
    expect(await markRow(cardsA[0])).toMatchObject({ user_id: userA.id, mark: "knew" });
    expect(await markRow(cardsA[2])).toBeNull();
  });

  it("raw writes as B: own user_id on A's card, A's user_id, update and delete of A's mark all fail", async () => {
    const ownId = await userB.client
      .from("flashcard_marks")
      .insert({ flashcard_id: cardsA[2], user_id: userB.id, mark: "knew" });
    expect(ownId.error?.code).toBe("23503");
    const asA = await userB.client
      .from("flashcard_marks")
      .insert({ flashcard_id: cardsA[2], user_id: userA.id, mark: "knew" });
    expect(asA.error?.code).toBe("42501");
    const update = await userB.client
      .from("flashcard_marks")
      .update({ mark: "did_not_know" })
      .eq("flashcard_id", cardsA[0])
      .select("id");
    expect(update.error).toBeNull();
    expect(update.data).toEqual([]);
    const removed = await userB.client.from("flashcard_marks").delete().eq("flashcard_id", cardsA[0]);
    expect(removed.error?.code).toBe("42501");
    expect(await markRow(cardsA[0])).toMatchObject({ user_id: userA.id, mark: "knew" });
    expect(await markRow(cardsA[2])).toBeNull();
  });

  it("B can mark B's own cards (positive control for B) and A still sees only A's", async () => {
    as(userB);
    expect((await markFlashcard(cardsB[0], "did_not_know")).ok).toBe(true);
    expect(await markRow(cardsB[0])).toMatchObject({ user_id: userB.id });
    expect(await listFlashcardMarks(userA.client, cardsB)).toEqual([]);
  });

  it("anon has no access", async () => {
    const anon = userClient();
    const { data, error } = await anon.from("flashcard_marks").select("id");
    expect(error?.code).toBe("42501");
    expect(data).toBeNull();
  });

  it("anon cannot insert a mark", async () => {
    const anon = userClient();
    const { error } = await anon
      .from("flashcard_marks")
      .insert({ flashcard_id: cardsA[2], user_id: userA.id, mark: "knew" });
    expect(error?.code).toBe("42501");
    expect(await markRow(cardsA[2])).toBeNull();
  });
});

describe("flashcard_marks cascade", () => {
  it("replace_material replacing the flashcards removes their marks; other Documents' marks stay", async () => {
    expect(await markRow(cardsA[0])).not.toBeNull();
    const oldCards = cardsA;
    cardsA = await writeCards(userA, documentA, 2);
    for (const card of oldCards) expect(await markRow(card)).toBeNull();
    expect(await markRow(cardsB[0])).not.toBeNull();

    // A marks a new card for the Document-delete cascade below.
    as(userA);
    expect((await markFlashcard(cardsA[0], "did_not_know")).ok).toBe(true);
  });

  it("deleting the Document removes its flashcards and their marks", async () => {
    expect(await markRow(cardsA[0])).not.toBeNull();
    const { error } = await userA.client.from("documents").delete().eq("id", documentA);
    expect(error).toBeNull();
    const cards = await testAdminClient().from("flashcards").select("id").eq("document_id", documentA);
    expect(cards.data).toEqual([]);
    const marks = await testAdminClient()
      .from("flashcard_marks")
      .select("id")
      .in("flashcard_id", cardsA);
    expect(marks.data).toEqual([]);
    expect(await markRow(cardsB[0])).not.toBeNull();
  });
});
