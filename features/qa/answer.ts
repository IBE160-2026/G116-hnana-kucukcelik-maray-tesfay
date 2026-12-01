// The shapes shared by the Q&A Server Action and the client (Story 6.1 +
// 6.2, spec 6). Pure: no Supabase, Next.js or AI imports.

/** One earlier question and Answer the client sends with a new question. */
export type QaHistoryTurn = { question: string; answer: string };

/**
 * One Answer as shown (spec 6, Decision 7: in memory only, never stored).
 * found false: the Document does not contain the answer, so there are no
 * pages, no verdict and no reason (Decision 6).
 */
export type QaShownAnswer =
  | { found: true; text: string; sourcePages: number[]; status: "verified" | "unverified"; reason: string | null }
  | { found: false; text: string; sourcePages: []; status: null; reason: null };

export type AskResult =
  | { ok: true; answer: QaShownAnswer }
  | { ok: false; error: string; capped?: true };
