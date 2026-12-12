"use server";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import {
  MESSAGE_GENERIC,
  MESSAGE_START_COURSE_NOT_FOUND,
  MESSAGE_START_SESSION_GONE,
  startWeakPointsErrorMessage,
} from "./messages";

// "Øv på svake punkter" (Story 5.2, FR27, spec decisions 1, 4, 6): calls the
// start_weak_points_quiz RPC with the caller's user-session client (never
// the service role). The RPC is bound to auth.uid(): it checks the Course
// (P0002 for an unknown or another user's Course, one message), reads the
// caller's current Weak Points in it (AS201 when there are none: nothing is
// created) and creates the attempt (document_id null) with its snapshot of
// Questions in a random order, in one transaction. Then navigates to
// /courses/[courseId]/quiz/[attemptId] (the course route checks the attempt
// against the Course again). Every click creates a new attempt and a new
// snapshot (spec section 6: no resume). Only the Course id is sent. Never
// throws to the client except redirect(), which is called outside the try
// block. Logs ids and the SQLSTATE only.

export type StartWeakPointsQuizResult = { ok: false; error: string };

const idSchema = z.guid();

const resultSchema = z.object({
  attemptId: z.guid(),
  total: z.number().int().min(1),
});

function log(event: string, ids: { userId?: string; courseId: string; code?: string }): void {
  console.info(JSON.stringify({ event, ...ids }));
}

export async function startWeakPointsQuiz(courseId: string): Promise<StartWeakPointsQuizResult> {
  // A malformed id is answered like an unknown Course, without a call.
  if (!idSchema.safeParse(courseId).success) {
    return { ok: false, error: MESSAGE_START_COURSE_NOT_FOUND };
  }
  let attemptId: string;
  try {
    const client = await createClient();
    const { data, error } = await client.auth.getUser();
    if (error && isAuthRetryableFetchError(error)) {
      return { ok: false, error: MESSAGE_GENERIC };
    }
    if (error || !data.user) return { ok: false, error: MESSAGE_START_SESSION_GONE };
    const userId = data.user.id;

    const started = await client.rpc("start_weak_points_quiz", { p_course_id: courseId });
    if (started.error) {
      const code = started.error.code ?? undefined;
      log("weak_points_quiz_start_failed", { userId, courseId, code });
      return { ok: false, error: startWeakPointsErrorMessage(code) };
    }
    const parsed = resultSchema.safeParse(started.data);
    if (!parsed.success) {
      log("weak_points_quiz_start_invalid_result", { userId, courseId });
      return { ok: false, error: MESSAGE_GENERIC };
    }
    attemptId = parsed.data.attemptId;
  } catch {
    log("weak_points_quiz_start_failed", { courseId });
    return { ok: false, error: MESSAGE_GENERIC };
  }
  redirect(`/courses/${courseId}/quiz/${attemptId}`);
}
