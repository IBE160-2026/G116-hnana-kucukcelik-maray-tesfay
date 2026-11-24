"use server";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { MESSAGE_GENERIC, MESSAGE_SESSION_GONE, detailErrorMessage } from "./messages";

// The Weak Point panel's read (Story 3.4, Decision 2): the only caller of
// the weak_point_detail RPC, with the caller's user-session client (never
// the service role). The RPC returns the caller's latest answer to one of
// their Questions with the answer key already shown after that answer; its
// jsonb is validated with zod, and only the keys named here pass (zod
// strips the rest), so a model answer could never reach the client.
// 28000 → log in again; P0002 (unknown, foreign or unanswered, one text) →
// a simple error. Never throws to the client. Logs ids and the SQLSTATE
// only, never any Question or answer content.

const idSchema = z.guid();
const verdictSchema = z.enum(["correct", "partly_correct", "incorrect"]);

const multipleChoiceSchema = z.object({
  type: z.literal("multiple_choice"),
  question: z.string(),
  options: z.array(z.string()),
  correctOption: z.number().int().nullable(),
  explanation: z.string().nullable(),
  chosenOption: z.number().int().nullable(),
  verdict: verdictSchema,
  answeredAt: z.string(),
});

const shortAnswerSchema = z.object({
  type: z.literal("short_answer"),
  question: z.string(),
  answerText: z.string().nullable(),
  feedback: z.string().nullable(),
  verdict: verdictSchema,
  answeredAt: z.string(),
});

const detailSchema = z.discriminatedUnion("type", [multipleChoiceSchema, shortAnswerSchema]);

export type WeakPointDetail = z.infer<typeof detailSchema>;

export type WeakPointDetailResult =
  | { ok: true; data: WeakPointDetail }
  | { ok: false; error: string };

function log(event: string, ids: { userId?: string; questionId: string; code?: string }): void {
  console.info(JSON.stringify({ event, ...ids }));
}

export async function getWeakPointDetail(questionId: string): Promise<WeakPointDetailResult> {
  if (!idSchema.safeParse(questionId).success) return { ok: false, error: MESSAGE_GENERIC };
  try {
    const client = await createClient();
    const { data, error } = await client.auth.getUser();
    if (error && isAuthRetryableFetchError(error)) return { ok: false, error: MESSAGE_GENERIC };
    if (error || !data.user) return { ok: false, error: MESSAGE_SESSION_GONE };
    const userId = data.user.id;

    const result = await client.rpc("weak_point_detail", { p_question_id: questionId });
    if (result.error) {
      const code = result.error.code ?? undefined;
      log("weak_point_detail_failed", { userId, questionId, code });
      return { ok: false, error: detailErrorMessage(code) };
    }
    const parsed = detailSchema.safeParse(result.data);
    if (!parsed.success) {
      log("weak_point_detail_invalid_result", { userId, questionId });
      return { ok: false, error: MESSAGE_GENERIC };
    }
    return { ok: true, data: parsed.data };
  } catch {
    log("weak_point_detail_failed", { questionId });
    return { ok: false, error: MESSAGE_GENERIC };
  }
}
