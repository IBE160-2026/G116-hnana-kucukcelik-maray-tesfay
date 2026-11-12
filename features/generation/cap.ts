// The daily generation cap (AD-7): 20 jobs per Europe/Oslo calendar day,
// counted from generation_jobs.created_at. Pure date logic here; the count
// itself runs in start.ts with the caller's user-session client.

export const DAILY_JOB_CAP = 20;

/** A queued/running job whose heartbeat is older than this counts as failed. */
export const STALE_JOB_MS = 6 * 60 * 1000;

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

/** The heartbeat time before which a queued/running job is stale. */
export function staleBefore(now: Date): Date {
  return new Date(now.getTime() - STALE_JOB_MS);
}

/** True for a queued/running job whose heartbeat is older than 6 minutes. */
export function isStaleJob(
  job: { status: string; heartbeat_at: string },
  now: Date,
): boolean {
  if (job.status !== "queued" && job.status !== "running") return false;
  const heartbeat = Date.parse(job.heartbeat_at);
  return Number.isFinite(heartbeat) && now.getTime() - heartbeat > STALE_JOB_MS;
}
