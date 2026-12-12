"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import {
  MESSAGE_GENERIC,
  acknowledgeNoticeWith,
  type ActionResult,
} from "./notice";

// The app's writer of profiles.processing_notice_ack_at. Set-once and the
// stored time (database now()) are enforced by the profiles_keep_notice_ack
// trigger, not here. Runs with the caller's user-session client; the user
// check and error mapping live in notice.ts. Never throws to the client.

export async function acknowledgeProcessingNotice(): Promise<
  ActionResult<{ acknowledgedAt: string }>
> {
  try {
    const result = await acknowledgeNoticeWith(await createClient());
    if (result.ok) revalidatePath("/courses", "layout");
    return result;
  } catch {
    return { ok: false, error: MESSAGE_GENERIC };
  }
}
