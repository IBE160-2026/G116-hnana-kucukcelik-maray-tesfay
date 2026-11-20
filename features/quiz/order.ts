// Which Question the quiz shows (Story 3.2, Decisions 9 and 12; Story 3.3,
// Decision 10). Pure: no Supabase, Next.js or React imports. `questionIds`
// are the Document's quiz Questions of both types in position order
// (listQuizQuestions); `handled` are the Questions this attempt already has
// an answer for or has skipped (from the database on load, plus the ones
// handled since): a skipped Question counts as handled.

/** The first Question without an answer or a skip in this attempt, or null. */
export function firstUnanswered(
  questionIds: readonly string[],
  handled: ReadonlySet<string>,
): string | null {
  return questionIds.find((id) => !handled.has(id)) ?? null;
}

/** "N" of "Spørsmål N av M": the Question's place in the list (1-based), or 0. */
export function questionNumber(questionIds: readonly string[], id: string): number {
  return questionIds.indexOf(id) + 1;
}
