"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { MESSAGE_GENERIC } from "./messages";
import { retryGenerationWith } from "./retry";
import { runJob } from "./runner";
import {
  regenerateMaterialWith,
  startGenerationWith,
  type GenerationSettings,
  type StartResult,
} from "./start";
import type { MaterialKind } from "./steps";

// The Server Actions that start generation jobs. Jobs are created only by
// the start_generation_job RPC (Story 5.1), which also saves the Document's
// settings on a full generation. Runs with the caller's user-session
// client; validation, the checks and the cap live in start.ts and retry.ts.
// The job continues in after() within this route's maxDuration (300 s, set
// on /documents/[documentId]). A ConfirmationNeeded answer (edited items
// would be replaced, AD-11) starts nothing; the UI asks and calls again
// with `confirmed`. Never throws to the client.

type DetailLevel = GenerationSettings["detailLevel"];

/** Runs the start, schedules the job in after() and revalidates the page. */
async function startWith(
  documentId: string,
  start: (
    client: Awaited<ReturnType<typeof createClient>>,
    deps: { now: Date; schedule: (jobId: string) => void },
  ) => Promise<StartResult>,
): Promise<StartResult> {
  const startedAt = Date.now();
  try {
    const result = await start(await createClient(), {
      now: new Date(startedAt),
      schedule: (jobId) => {
        after(() => runJob(jobId, { startedAt }));
      },
    });
    if (result.ok) {
      revalidatePath(`/documents/${documentId}`);
    }
    return result;
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}

/** "Lag studiemateriell" / "Lag på nytt" with "Alt": all four kinds. */
export async function startGeneration(
  documentId: string,
  settings: GenerationSettings,
  confirmed = false,
): Promise<StartResult> {
  return startWith(documentId, (client, deps) =>
    startGenerationWith(client, { documentId, settings, confirm: confirmed }, deps),
  );
}

/**
 * "Lag på nytt" with one kind (Story 5.1, FR16): the Document's stored
 * Output Language; `detailLevel` only for summaries (decision 17).
 */
export async function regenerateMaterial(
  documentId: string,
  kind: MaterialKind,
  detailLevel: DetailLevel,
  confirmed = false,
): Promise<StartResult> {
  return startWith(documentId, (client, deps) =>
    regenerateMaterialWith(
      client,
      { documentId, kind, detailLevel, confirm: confirmed },
      deps,
    ),
  );
}

// "Prøv igjen" (FR-15): resumes the same job row at its first unfinished
// step. The reset and its checks live in retry.ts and the
// retry_generation_job RPC; the job continues in after() like a new one.
// Story 5.1: after an edit conflict, the first call answers
// ConfirmationNeeded; the UI asks and calls again with `confirmed`.
export async function retryGeneration(
  jobId: string,
  confirmed = false,
): Promise<StartResult> {
  const startedAt = Date.now();
  try {
    const result = await retryGenerationWith(
      await createClient(),
      { jobId, confirm: confirmed },
      {
        schedule: (id) => {
          after(() => runJob(id, { startedAt }));
        },
      },
    );
    if (!result.ok) return result;
    // The job is already queued; a failed revalidation must not hide that.
    if (result.data.documentId) {
      try {
        revalidatePath(`/documents/${result.data.documentId}`);
      } catch {
        console.info(
          JSON.stringify({ event: "job_retry_revalidate_failed", jobId: result.data.jobId }),
        );
      }
    }
    return { ok: true, data: { jobId: result.data.jobId } };
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}
