import { formatScore } from "./format-score";
import { formatQuizDate } from "./history-format";
import { QUIZ_TEXT, QUIZ_TITLE, WEAK_POINTS_QUIZ_TITLE } from "./messages";
import type { QuizHistoryEntry } from "./queries";
import { WeakPointTrend } from "./weak-point-trend";

// "Tidligere quizer" on the Course page (Story 5.3, FR25, spec decisions
// 1, 4, 6–9, 18): between the Weak Point section and the Document list,
// inside the page's HideWhileSourceView. `entries` is
// listCourseQuizHistory's result: at most 20 finished attempts of both
// types, newest first. The section shows the h2, the Course trend
// "Svake punkter: X → Y" (X = row 2, Y = row 1, the stored counts; only
// with two or more rows, decision 8) and one line per attempt: the Oslo
// date of finished_at, the type (the Document's name, or "Øv på svake
// punkter" for a weak-points attempt) and the score ("3 av 5", also
// "0 av 0"). No section at all without a finished attempt. No hooks: it
// renders in the Course page's Server Component.

/** The heading's id (the Course page has one such section). */
const HEADING_ID = "quiz-history-heading";

/** One row's text: "27.11.2026 · algebra.pdf · 3 av 5" (spec section 5). */
export function quizHistoryRowText(entry: QuizHistoryEntry): string {
  const type =
    entry.documentId === null ? WEAK_POINTS_QUIZ_TITLE : (entry.documentName ?? QUIZ_TITLE);
  return [formatQuizDate(entry.finishedAt), type, formatScore(entry.score, entry.total)].join(
    " · ",
  );
}

export function QuizHistory({ entries }: { entries: QuizHistoryEntry[] }) {
  if (entries.length === 0) return null;
  const [latest, previous] = entries;
  const trend =
    previous !== undefined &&
    previous.weakPointCountAfter !== null &&
    latest.weakPointCountAfter !== null ? (
      <WeakPointTrend previous={previous.weakPointCountAfter} current={latest.weakPointCountAfter} />
    ) : null;
  return (
    <section aria-labelledby={HEADING_ID} className="flex flex-col gap-3" data-quiz-history="">
      <h2 id={HEADING_ID} className="text-xl font-semibold">
        {QUIZ_TEXT.historyHeading}
      </h2>
      {trend}
      <ol className="flex flex-col gap-1.5">
        {entries.map((entry) => (
          <li key={entry.id} className="break-words text-sm">
            {quizHistoryRowText(entry)}
          </li>
        ))}
      </ol>
    </section>
  );
}
