"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { MESSAGE_GENERIC } from "./messages";
import { runJob } from "./runner";
import {
  startGenerationWith,
  type ActionResult,
  type GenerationSettings,
} from "./start";

// The writer of generation_jobs rows created by a student, and of the
// Document settings (detail_level, output_language). Runs with the caller's
// user-session client; validation, the checks and the cap live in start.ts.
// The job continues in after() within this route's maxDuration (300 s, set
// on /documents/[documentId]). Never throws to the client.

export async function startGeneration(
  documentId: string,
  settings: GenerationSettings,
): Promise<ActionResult<{ jobId: string }>> {
  const startedAt = Date.now();
  try {
    const result = await startGenerationWith(
      await createClient(),
      { documentId, settings },
      {
        now: new Date(startedAt),
        schedule: (jobId) => {
          after(() => runJob(jobId, { startedAt }));
        },
      },
    );
    if (result.ok) {
      revalidatePath(`/documents/${documentId}`);
    }
    return result;
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}
