import { describe, expect, it } from "vitest";
import {
  MISS_GAP,
  afterKnew,
  afterMark,
  afterMissed,
  initialQueue,
  isMark,
  type StoredMark,
} from "@/features/review/queue";

// The review queue (features/review/queue.ts, Story 3.1, Decision 2,
// Standardvalg): the start order, "Kunne den" removal and "Kunne den ikke"
// re-insertion at min(5, remaining length) after removing the head first.

const ids = (n: number) => Array.from({ length: n }, (_, i) => `c${i + 1}`);

const missed = (flashcardId: string, markedAt: string): StoredMark => ({
  flashcardId,
  mark: "did_not_know",
  markedAt,
});
const knew = (flashcardId: string, markedAt: string): StoredMark => ({
  flashcardId,
  mark: "knew",
  markedAt,
});

describe("initialQueue", () => {
  it("no marks: position order", () => {
    expect(initialQueue(ids(4), [])).toEqual(["c1", "c2", "c3", "c4"]);
  });

  it("did_not_know first, newest marked_at first; then the rest (unmarked and knew) in position order", () => {
    const marks = [
      missed("c2", "2026-11-16T10:00:00Z"),
      knew("c1", "2026-11-16T12:00:00Z"),
      missed("c5", "2026-11-16T11:00:00Z"),
      knew("c4", "2026-11-16T09:00:00Z"),
    ];
    expect(initialQueue(ids(6), marks)).toEqual(["c5", "c2", "c1", "c3", "c4", "c6"]);
  });

  it("equal marked_at keeps position order; marks of unknown cards are ignored", () => {
    const marks = [
      missed("c3", "2026-11-16T10:00:00Z"),
      missed("c2", "2026-11-16T10:00:00Z"),
      missed("gone", "2026-11-16T13:00:00Z"),
    ];
    expect(initialQueue(ids(3), marks)).toEqual(["c2", "c3", "c1"]);
  });

  it("an empty Document gives an empty queue", () => {
    expect(initialQueue([], [missed("c1", "2026-11-16T10:00:00Z")])).toEqual([]);
  });
});

describe("afterKnew", () => {
  it("removes the head for the rest of the session", () => {
    expect(afterKnew(["c1", "c2", "c3"])).toEqual(["c2", "c3"]);
    expect(afterKnew(["c1"])).toEqual([]);
    expect(afterKnew([])).toEqual([]);
  });

  it("also removes a card that was missed earlier", () => {
    let queue = afterMissed(["c1", "c2"]);
    expect(queue).toEqual(["c2", "c1"]);
    queue = afterKnew(queue); // c2 knew
    queue = afterKnew(queue); // c1 knew
    expect(queue).toEqual([]);
  });
});

describe("afterMissed", () => {
  it("the gap is 5", () => {
    expect(MISS_GAP).toBe(5);
  });

  it("with many cards left: the head goes to index 5 of the remaining list (5 others before it)", () => {
    expect(afterMissed(ids(10))).toEqual(["c2", "c3", "c4", "c5", "c6", "c1", "c7", "c8", "c9", "c10"]);
  });

  it("with fewer than 5 others left: to the end (index = remaining length)", () => {
    expect(afterMissed(ids(4))).toEqual(["c2", "c3", "c4", "c1"]);
    expect(afterMissed(ids(6))).toEqual(["c2", "c3", "c4", "c5", "c6", "c1"]);
  });

  it("the only card left comes back at once", () => {
    expect(afterMissed(["c1"])).toEqual(["c1"]);
    expect(afterMissed([])).toEqual([]);
  });

  it("repeated misses: no card ever waits for more than 5 others, and every miss returns", () => {
    // Miss every card every time for many rounds; track the gap between
    // two showings of the same card.
    let queue = ids(9);
    const lastSeen = new Map<string, number>();
    for (let step = 0; step < 200; step++) {
      const head = queue[0];
      const previous = lastSeen.get(head);
      if (previous !== undefined) expect(step - previous - 1).toBeLessThanOrEqual(MISS_GAP);
      lastSeen.set(head, step);
      queue = afterMissed(queue);
      expect([...queue].sort()).toEqual([...ids(9)].sort());
    }
  });

  it("the same card missed again right after it came back is again behind at most 5 others", () => {
    let queue = ids(8);
    queue = afterMissed(queue); // c1 → index 5
    for (let i = 0; i < 5; i++) queue = afterKnew(queue); // c2..c6 knew
    expect(queue[0]).toBe("c1");
    queue = afterMissed(queue); // c1 again, 2 others left
    expect(queue).toEqual(["c7", "c8", "c1"]);
  });

  it("a mix of misses never puts a missed card more than 5 others back", () => {
    let queue = ids(12);
    const pattern = ["did_not_know", "knew", "did_not_know", "did_not_know", "knew"] as const;
    const lastMissedAt = new Map<string, number>();
    for (let step = 0; queue.length > 0 && step < 300; step++) {
      const head = queue[0];
      const missedAt = lastMissedAt.get(head);
      if (missedAt !== undefined) expect(step - missedAt - 1).toBeLessThanOrEqual(MISS_GAP);
      const mark = pattern[step % pattern.length];
      if (mark === "did_not_know") lastMissedAt.set(head, step);
      else lastMissedAt.delete(head);
      queue = afterMark(queue, mark);
    }
    expect(queue).toEqual([]);
  });
});

describe("isMark", () => {
  it("accepts only knew and did_not_know", () => {
    expect(isMark("knew")).toBe(true);
    expect(isMark("did_not_know")).toBe(true);
    expect(isMark("unknown")).toBe(false);
    expect(isMark(undefined)).toBe(false);
  });
});
