"use client";

import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { CheckCircle2, Circle, Clock, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { retryGeneration } from "../actions";
import { ConfirmEditsDialog } from "./confirm-edits-dialog";
import {
  MESSAGE_GENERIC,
  MESSAGE_REALTIME_DOWN,
  MESSAGE_STARTED,
} from "../messages";
import {
  STEP_STATE_TEXT,
  announcementFor,
  canRetry,
  completionFollowUp,
  completionText,
  effectiveNow,
  parseJobPayload,
  pickNewerRow,
  refreshAfter,
  retryLimitText,
  statusLineText,
  stepHref,
  stepStates,
  type GroundingSummary,
  type JobRowForSteps,
  type MaterialCounts,
  type StepState,
} from "../steps";

// The job's steps on the Document page (FR-15, UX-DR11, UX-DR12). The page
// renders it with the job row from the server; this component then follows
// the row live through Supabase Realtime (AD-13: postgres_changes UPDATE on
// generation_jobs, filtered by id; RLS limits the events to the caller's own
// rows). No polling: if the subscription fails, a line asks for a reload.
// It lists the job's planned_steps (Story 2.3); each finished step gets an
// "Åpne" link to its material page. On completed/failed it refreshes the
// page so the server-rendered state is current. A completed job that
// planned quiz shows "Ferdig! Du har N kort og M spørsmål klare." with the
// counts the server read after completion (Story 2.4); until they arrive
// (the refresh), the generic text is shown and announced, and the counts are
// announced once they come. Story 2.5: the page is also refreshed once when
// steps_done gains grounding (refreshAfter), and the completion sentence
// gains "N ikke verifisert." once the server has read the job's unverified
// count: still one combined sentence. One
// polite live region, rendered while empty, announces finished steps and the
// end of the job; there is no other live region for job state. Story 5.1:
// "Prøv igjen" after an edit conflict gets ConfirmationNeeded from the
// server (N edited items in the remaining kinds) and opens the confirmation
// dialog; "Fortsett" retries with the confirmation flag. After 5 confirmed
// conflict retries (conflict_retry_count, review H1) "Prøv igjen" is
// replaced by MESSAGE_CONFLICT_RETRY_LIMIT (retryLimitText).

/** A queued/running job is checked for staleness on the local clock. */
const CLOCK_TICK_MS = 30_000;

function StepIcon({ state }: { state: StepState }) {
  const className = "h-4 w-4 shrink-0";
  switch (state) {
    case "done":
      return <CheckCircle2 aria-hidden="true" className={className} />;
    case "active":
      return <Loader2 aria-hidden="true" className={`${className} motion-safe:animate-spin`} />;
    case "queued":
      return <Clock aria-hidden="true" className={className} />;
    default:
      return <Circle aria-hidden="true" className={className} />;
  }
}

type JobRow = JobRowForSteps & { id: string };

/** Clear the region, then set the text, so a repeated text is announced again. */
const ANNOUNCE_DELAY_MS = 100;

export function JobProgress({
  job,
  documentId,
  serverNow,
  counts = null,
  grounding = null,
  completionShownAbove = false,
}: {
  job: JobRow;
  documentId: string;
  serverNow: number;
  /** Flashcard and question counts, read by the server for a completed job. */
  counts?: MaterialCounts | null;
  /** The job's unverified count, read by the server once grounding is done. */
  grounding?: GroundingSummary | null;
  /**
   * Minimal+ (2026-12-11): the Document page shows the completion text at
   * the top for a completed job, so the status line here is left out while
   * the job is completed (it comes back if a new run starts before the
   * refresh). The live region still announces as before.
   */
  completionShownAbove?: boolean;
}) {
  const router = useRouter();
  const headingId = useId();
  const errorId = useId();
  const [row, setRow] = useState<JobRow>(job);
  const [propJob, setPropJob] = useState<JobRow>(job);
  // The offset between the server's and the browser's clock, measured once
  // at mount and used for every tick and event.
  const [clockBase] = useState(() => ({ serverNow, mountedAt: Date.now() }));
  const [now, setNow] = useState(serverNow);
  const [realtimeDown, setRealtimeDown] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [retryError, setRetryError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  // Story 5.1: the N of the confirmation dialog (open when set).
  const [confirmCount, setConfirmCount] = useState<number | null>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  const pending = useRef<{ timer?: ReturnType<typeof setTimeout> }>({});

  // A newer row from the server (router.refresh) wins over the live copy.
  if (job !== propJob) {
    setPropJob(job);
    setRow(pickNewerRow(job, row));
  }

  const view = stepStates(row, new Date(now));
  const previous = useRef(view);
  const completion = completionText(row.planned_steps, counts, grounding);
  // The completion text announced when the job completed while this page
  // was open (null otherwise), so the counts can follow the refresh.
  const announcedCompletion = useRef<string | null>(null);
  const active = view.status === "queued" || view.status === "running";

  // Live updates of this job row.
  const jobId = job.id;
  useEffect(() => {
    const tick = () =>
      setNow(effectiveNow(clockBase.serverNow, clockBase.mountedAt, Date.now()));
    const merge = (candidate: JobRowForSteps) => {
      setRow((current) => pickNewerRow({ ...candidate, id: jobId }, current));
      tick();
    };
    let closing = false;
    const supabase = createClient();
    const channel = supabase
      .channel(`generation-job-${jobId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "generation_jobs",
          filter: `id=eq.${jobId}`,
        },
        (payload) => {
          const next = parseJobPayload(payload.new);
          if (next) merge(next);
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setRealtimeDown(false);
          // Changes between the server render and now were not delivered;
          // read the row once and keep it if it is newer.
          supabase
            .from("generation_jobs")
            .select(
              "status, steps_done, planned_steps, failure_reason, failure_code, heartbeat_at, retry_count, conflict_retry_count",
            )
            .eq("id", jobId)
            .maybeSingle()
            .then(
              ({ data }) => {
                const next = closing ? null : parseJobPayload(data);
                if (next) merge(next);
              },
              () => {},
            );
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          (status === "CLOSED" && !closing)
        ) {
          setRealtimeDown(true);
        }
      });
    return () => {
      closing = true;
      void supabase.removeChannel(channel);
    };
  }, [jobId, clockBase]);

  // The local clock, so a job that stops without an update shows as stale.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(
      () => setNow(effectiveNow(clockBase.serverNow, clockBase.mountedAt, Date.now())),
      CLOCK_TICK_MS,
    );
    return () => clearInterval(timer);
  }, [active, clockBase]);

  // No announcement after unmount.
  useEffect(() => {
    const state = pending.current;
    return () => clearTimeout(state.timer);
  }, []);

  const announce = useCallback((text: string) => {
    clearTimeout(pending.current.timer);
    setAnnouncement("");
    pending.current.timer = setTimeout(() => setAnnouncement(text), ANNOUNCE_DELAY_MS);
  }, []);

  // Announce changes once; refresh the page when the job ends.
  useEffect(() => {
    const before = previous.current;
    previous.current = view;
    const text = announcementFor(before, view, completion);
    if (text) announce(text);
    if (before.status !== "completed" && view.status === "completed") {
      announcedCompletion.current = completion;
    }
    if (refreshAfter(before, view)) router.refresh();
  }, [view, router, completion, announce]);

  // The counts arrive with the refresh after the job completed: announce
  // them once, if the generic text was announced before (completionFollowUp).
  const plannedSteps = row.planned_steps;
  useEffect(() => {
    const text = completionFollowUp(
      announcedCompletion.current,
      view.status,
      plannedSteps,
      counts,
      grounding,
    );
    if (text) {
      announcedCompletion.current = text;
      announce(text);
    }
  }, [plannedSteps, counts, grounding, view.status, announce]);

  const retry = async () => {
    if (busy.current) return;
    busy.current = true;
    setRetryError(null);
    setRetrying(true);
    try {
      const result = await retryGeneration(job.id);
      if (result.ok) {
        toast(MESSAGE_STARTED);
        router.refresh();
      } else if ("needsConfirmation" in result) {
        // Story 5.1: an edit conflict; ask before the edits are replaced.
        setConfirmCount(result.editedCount);
      } else {
        setRetryError(result.error);
      }
    } catch {
      setRetryError(MESSAGE_GENERIC);
    } finally {
      busy.current = false;
      setRetrying(false);
    }
  };

  // "Fortsett" in the confirmation dialog: the same retry, confirmed.
  const retryConfirmed = async (): Promise<string | null> => {
    const result = await retryGeneration(job.id, true);
    if (result.ok) {
      toast(MESSAGE_STARTED);
      router.refresh();
      return null;
    }
    return "error" in result ? result.error : MESSAGE_GENERIC;
  };

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2 text-sm">
      <h2 id={headingId} className="text-base font-medium">
        Fremdrift
      </h2>
      {!(completionShownAbove && view.status === "completed") && (
        <p className="font-medium">
          {statusLineText(view.status, row.planned_steps, counts, grounding)}
        </p>
      )}
      <ul className="flex flex-col gap-1">
        {view.steps.map((step) => {
          const href = step.state === "done" ? stepHref(documentId, step.step) : null;
          return (
            <li key={step.step} className="flex items-center gap-2">
              <StepIcon state={step.state} />
              <span>
                {step.label} — {STEP_STATE_TEXT[step.state]}
              </span>
              {href && (
                <Link href={href} className="underline underline-offset-4">
                  Åpne<span className="sr-only"> {step.label}</span>
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      {view.status === "failed" && (
        <div className="flex flex-col items-start gap-2">
          {view.failureReason && <p>{view.failureReason}</p>}
          {canRetry(row) ? (
            <Button
              ref={retryButton}
              type="button"
              variant="outline"
              onClick={retry}
              aria-disabled={retrying}
              aria-describedby={retryError ? errorId : undefined}
            >
              {retrying ? "Starter …" : "Prøv igjen"}
            </Button>
          ) : (
            <p>{retryLimitText(row)}</p>
          )}
          {retryError && (
            <p id={errorId} role="alert" className="text-destructive-text">
              {retryError}
            </p>
          )}
        </div>
      )}
      {active && realtimeDown && (
        <p className="text-muted-foreground">{MESSAGE_REALTIME_DOWN}</p>
      )}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <ConfirmEditsDialog
        editedCount={confirmCount}
        onConfirm={retryConfirmed}
        onClose={() => setConfirmCount(null)}
        returnFocusTo={retryButton}
      />
    </section>
  );
}
