import { osloCalendarDate } from "@/lib/time";

// The quiz history's text (Story 5.3, FR25, spec decisions 5–8, 17 and
// section 5). Pure: no Supabase or Next.js imports, so the score screen
// (a client component), the Course page section and the tests can all use
// it. Written by hand, not toLocale…, so the output does not depend on the
// runtime's locale data (the same reason as formatScore).

const pad2 = (value: number) => String(value).padStart(2, "0");

/**
 * The `nb-NO` short date of a finished attempt, "27.11.2026", as the
 * Europe/Oslo calendar date of `finishedAt` (an ISO timestamp, UTC from
 * the database): an attempt finished at 00:30 Oslo time gets that day's
 * date, not the day before (decision 17). An unparsable input gives ""
 * instead of a RangeError that would take the Course page down (review E5;
 * unreachable, finished_at is always set by the database).
 */
export function formatQuizDate(finishedAt: string | Date): string {
  const instant = typeof finishedAt === "string" ? new Date(finishedAt) : finishedAt;
  if (Number.isNaN(instant.getTime())) return "";
  const { year, month, day } = osloCalendarDate(instant);
  return `${pad2(day)}.${pad2(month)}.${year}`;
}

/** The trend line, shown and as read by a screen reader (section 5). */
export type WeakPointTrendText = {
  /** "Svake punkter: 7 → 3" (the format from epics.md), also when it rises or stays. */
  visible: string;
  /** "Svake punkter: fra 7 til 3": the arrow itself is aria-hidden. */
  spoken: string;
};

/**
 * "Svake punkter: X → Y": X is the previous finished attempt's
 * weak_point_count_after, Y this one's (decisions 5, 6). The arrow is
 * aria-hidden where it is drawn (WeakPointTrend); a screen reader gets
 * `spoken` instead.
 */
export function formatWeakPointTrend(previous: number, current: number): WeakPointTrendText {
  return {
    visible: `Svake punkter: ${previous} → ${current}`,
    spoken: `Svake punkter: fra ${previous} til ${current}`,
  };
}
