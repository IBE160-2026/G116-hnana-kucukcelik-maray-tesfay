// Which Question the quiz shows (Story 3.2, Decisions 9 and 12). Pure: no
// Supabase, Next.js or React imports. `questionIds` are the Document's
// multiple-choice Questions in position order (listQuizQuestions);
// `answered` are the Questions this attempt already has an answer for (from
// the database on load, plus the ones answered since).

/** The first Question without an answer in this attempt, or null. */
export function firstUnanswered(
  questionIds: readonly string[],
  answered: ReadonlySet<string>,
): string | null {
  return questionIds.find((id) => !answered.has(id)) ?? null;
}

/** "N" of "Spørsmål N av M": the Question's place in the list (1-based), or 0. */
export function questionNumber(questionIds: readonly string[], id: string): number {
  return questionIds.indexOf(id) + 1;
}
