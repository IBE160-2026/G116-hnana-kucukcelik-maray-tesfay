import { REASON_STALE } from "../messages";
import type { GenerationJob } from "../queries";

// The job's status line, rendered on the server from the job row (AD-6).
// A queued/running job whose heartbeat is older than 6 minutes counts as
// failed (it is written as failed when the next job starts). The live
// progress list and retry are Story 2.2.

const STATUS_TEXT: Record<GenerationJob["status"], string> = {
  queued: "Studiemateriellet står i kø …",
  running: "Studiemateriellet lages nå …",
  completed: "Studiemateriellet er klart.",
  failed: "Det gikk ikke å lage studiemateriellet.",
};

export function JobStatusLine({
  job,
  stale = false,
}: {
  job: GenerationJob;
  stale?: boolean;
}) {
  const status = stale ? "failed" : job.status;
  const reason = stale ? REASON_STALE : job.failure_reason;
  return (
    <div role="status" className="flex flex-col gap-1 text-sm">
      <p className="font-medium">{STATUS_TEXT[status]}</p>
      {status === "failed" && reason && <p>{reason}</p>}
      {(status === "queued" || status === "running") && (
        <p className="text-muted-foreground">
          Last siden på nytt om litt for å se resultatet.
        </p>
      )}
    </div>
  );
}
