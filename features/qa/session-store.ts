import { QA_HISTORY_MAX_TURNS } from "@/lib/ai/schemas";
import type { QaHistoryTurn, QaShownAnswer } from "./answer";

// The Q&A Session in client memory (Story 6.1 + 6.2, FR32, AD-12; spec 6
// Decision 5). One module-level store holds the session of one Document;
// the Q&A page reads it with useSyncExternalStore, never local useState.
// It survives navigation between pages of the same Document and is emptied:
// - by QaSessionReset (root layout) when the path leaves /documents/{id};
// - by the Q&A page when it shows another Document;
// - by a reload (module state is gone).
// Route keying and cacheComponents/Activity alone keep a left Document's
// state (spec 6, F2), so this is the only place the session lives. Nothing
// is ever stored on the server.
// Review patch (2026-12-02, E1/B7, V8): the request in flight, the inline
// error and the live-region announcement live here too, so hiding and
// showing the page (Activity re-runs its effects) or remounting it never
// loses the busy state, and a reset clears all of it.

export type QaTurn = { id: number; question: string; answer: QaShownAnswer };

export type QaSessionState = {
  /** The Document this session belongs to (lower case); null when no session is open. */
  documentId: string | null;
  /** Bumped on every reset: an answer that comes back for an older one is dropped. */
  sessionId: number;
  turns: readonly QaTurn[];
  /** The daily cap was reached in this session (UX-DR17: the input stays aria-disabled). */
  capped: boolean;
  /** A question of this session is waiting for its Answer. */
  pending: boolean;
  /** The inline error under "Spør", or null. */
  error: string | null;
  /** The last Answer to announce once; a new id each time, so equal texts are announced again. */
  announcement: { id: number; text: string } | null;
};

const EMPTY: QaSessionState = {
  documentId: null,
  sessionId: 0,
  turns: [],
  capped: false,
  pending: false,
  error: null,
  announcement: null,
};

let state: QaSessionState = EMPTY;
let nextId = 1;
const listeners = new Set<() => void>();

function set(next: QaSessionState) {
  state = next;
  for (const listener of listeners) listener();
}

/** Document ids are UUIDs; a hand-typed URL may use upper case (review E5). */
function normalise(documentId: string): string {
  return documentId.toLowerCase();
}

export function subscribeQaSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getQaSession(): QaSessionState {
  return state;
}

/** The server render has no session. */
export function getServerQaSession(): QaSessionState {
  return EMPTY;
}

/** True when the store's session belongs to `documentId`. */
export function isQaSessionFor(session: QaSessionState, documentId: string): boolean {
  return session.documentId !== null && session.documentId === normalise(documentId);
}

/** Empties the session (a new sessionId, no Document). */
export function resetQaSession(): void {
  set({ ...EMPTY, sessionId: state.sessionId + 1 });
}

/** Opens the session for `documentId`; a session for another Document is emptied first. */
export function ensureQaSession(documentId: string): void {
  if (isQaSessionFor(state, documentId)) return;
  set({ ...EMPTY, documentId: normalise(documentId), sessionId: state.sessionId + 1 });
}

/** Starts a request in the current session; false when one is already running or the cap was reached. */
export function beginQaRequest(sessionId: number): boolean {
  if (state.sessionId !== sessionId || state.documentId === null || state.pending || state.capped) return false;
  set({ ...state, pending: true, error: null });
  return true;
}

/** Ends a request with its Answer, if the session it was asked in is still the current one. */
export function answerQaRequest(sessionId: number, question: string, answer: QaShownAnswer): boolean {
  if (state.sessionId !== sessionId || state.documentId === null) return false;
  const id = nextId++;
  set({
    ...state,
    pending: false,
    error: null,
    turns: [...state.turns, { id, question, answer }],
    announcement: { id, text: answer.text },
  });
  return true;
}

/** Ends a request with an error (and the cap), if the session is still the current one. */
export function failQaRequest(sessionId: number, error: string, capped = false): void {
  if (state.sessionId !== sessionId) return;
  set({ ...state, pending: false, error, capped: state.capped || capped });
}

/** Shows an error that needs no request (an empty question). */
export function setQaError(sessionId: number, error: string | null): void {
  if (state.sessionId !== sessionId) return;
  set({ ...state, error });
}

/** The last QA_HISTORY_MAX_TURNS pairs, oldest first, as sent with a question (Standardvalg 7.3). */
export function historyFor(turns: readonly QaTurn[]): QaHistoryTurn[] {
  return turns.slice(-QA_HISTORY_MAX_TURNS).map((turn) => ({ question: turn.question, answer: turn.answer.text }));
}

/** True when `pathname` is the Document's page or one of its subpages (case-insensitive id, review E5). */
export function isWithinDocument(pathname: string, documentId: string): boolean {
  const base = `/documents/${normalise(documentId)}`;
  const path = pathname.toLowerCase();
  return path === base || path.startsWith(`${base}/`);
}

/** Test-only: back to the initial state. */
export function resetQaSessionForTests(): void {
  state = EMPTY;
  nextId = 1;
  listeners.clear();
}
