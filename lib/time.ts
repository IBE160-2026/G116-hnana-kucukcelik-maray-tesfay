// Europe/Oslo calendar-day logic shared by the daily caps (AD-7): the
// generation cap (features/generation/cap.ts, 20 jobs) and the feedback cap
// (features/quiz/cap.ts, 200 short-answer evaluations), and the Oslo date
// of the quiz history (Story 5.3, features/quiz/history-format.ts). Pure.

const TIME_ZONE = "Europe/Oslo";

const osloParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function wallClock(instant: number) {
  const parts = Object.fromEntries(
    osloParts.formatToParts(new Date(instant)).map((p) => [p.type, p.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

/** Oslo's UTC offset in ms at the given instant (+1 h or +2 h). */
function osloOffsetMs(instant: number): number {
  const w = wallClock(instant);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/**
 * The start (midnight) of the Europe/Oslo day that contains `now`. Oslo's
 * clock changes happen at 01:00 UTC, never at midnight, so the offset at UTC
 * midnight of the same date is the offset at Oslo midnight.
 */
export function osloDayStart(now: Date): Date {
  const w = wallClock(now.getTime());
  const utcMidnight = Date.UTC(w.year, w.month - 1, w.day);
  return new Date(utcMidnight - osloOffsetMs(utcMidnight));
}

/**
 * The Europe/Oslo calendar date (year, month 1–12, day) of `instant`
 * (Story 5.3, spec decision 17): the quiz history's dates are UTC
 * timestamps shown as Oslo dates, also on a server that runs in UTC.
 */
export function osloCalendarDate(instant: Date): { year: number; month: number; day: number } {
  const w = wallClock(instant.getTime());
  return { year: w.year, month: w.month, day: w.day };
}
