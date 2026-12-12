// The daily generation cap (AD-7): 20 jobs per Europe/Oslo calendar day,
// counted from generation_jobs.created_at. Pure date logic here; the count
// itself runs in start.ts with the caller's user-session client.

export const DAILY_JOB_CAP = 20;

/** A queued/running job whose heartbeat is older than this counts as failed. */
export const STALE_JOB_MS = 6 * 60 * 1000;

// osloDayStart moved to lib/time.ts (shared with the feedback cap, Story
// 3.3); re-exported here so start.ts and its tests are unchanged.
export { osloDayStart } from "@/lib/time";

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
