// The review queue (Story 3.1, FR21, AD-11): the order of the cards in one
// review session, kept entirely on the client. Pure: no Supabase, Next.js
// or React imports, so the session component and the unit tests share it.
// The queue is a list of flashcard ids whose head is the current card.
// No dates, ease factors or scheduling (out of scope in the PRD).

/** flashcard_marks.mark. */
export const MARKS = ["knew", "did_not_know"] as const;

export type Mark = (typeof MARKS)[number];

export function isMark(value: unknown): value is Mark {
  return MARKS.some((mark) => mark === value);
}

/** A stored mark of one card (the latest only; one row per card). */
export type StoredMark = {
  flashcardId: string;
  mark: Mark;
  /** Set by the database (trigger), never by the client. */
  markedAt: string;
};

/** A missed card comes back after at most this many other cards (Decision 2). */
export const MISS_GAP = 5;

/**
 * The queue at session start (Standardvalg): first the cards whose stored
 * mark is did_not_know, newest marked_at first; then every other card
 * (unmarked or knew) in the Document's position order. `cardIds` is in
 * position order (listFlashcards). Marks of cards not in `cardIds` are
 * ignored. Ties on marked_at keep position order.
 */
export function initialQueue(
  cardIds: readonly string[],
  marks: readonly StoredMark[],
): string[] {
  const missedAt = new Map<string, number>();
  for (const mark of marks) {
    if (mark.mark !== "did_not_know") continue;
    const time = Date.parse(mark.markedAt);
    missedAt.set(mark.flashcardId, Number.isFinite(time) ? time : 0);
  }
  const position = new Map(cardIds.map((id, index) => [id, index]));
  const missed = cardIds
    .filter((id) => missedAt.has(id))
    .sort(
      (a, b) =>
        missedAt.get(b)! - missedAt.get(a)! || position.get(a)! - position.get(b)!,
    );
  const rest = cardIds.filter((id) => !missedAt.has(id));
  return [...missed, ...rest];
}

/** "Kunne den": the head leaves the queue for the rest of the session. */
export function afterKnew(queue: readonly string[]): string[] {
  return queue.slice(1);
}

/**
 * "Kunne den ikke" (Decision 2): the head is removed first, then inserted
 * at index min(MISS_GAP, remaining length) of the remaining list, so at
 * most MISS_GAP other cards come before it again, however often it is
 * missed in a row. The only card left comes back at once.
 */
export function afterMissed(queue: readonly string[]): string[] {
  if (queue.length === 0) return [];
  const [head, ...rest] = queue;
  const index = Math.min(MISS_GAP, rest.length);
  return [...rest.slice(0, index), head, ...rest.slice(index)];
}

/** The queue after one saved mark of its head. */
export function afterMark(queue: readonly string[], mark: Mark): string[] {
  return mark === "knew" ? afterKnew(queue) : afterMissed(queue);
}
