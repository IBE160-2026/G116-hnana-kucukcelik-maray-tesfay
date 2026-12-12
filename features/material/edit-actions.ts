"use server";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";
import { itemPlace, refreshItemPages, type MaterialClient, type MaterialTable } from "./item-paths";
import { MESSAGE_LOAD_FAILED, MESSAGE_SAVE_FAILED, editErrorMessage } from "./messages";

// "Rediger" on a material item (Story 4.1, FR28, spec-4 sections 2–3): the
// only callers of the five edit RPCs, always with the caller's
// user-session client (never the service role). The RPCs check the
// session (28000), ownership (P0002, one message for unknown and foreign),
// trim and validate (22023), refuse a duplicate term or Question text
// (23505) and an answered Question (55000); they set edited_by_user and
// never touch type, source_pages or the verification fields. Each RPC's
// jsonb is validated with zod (unknown keys are stripped). Only 23505 and
// 55000 get their own text; everything else is "Kunne ikke lagre. Prøv
// igjen." After a save the item's pages are refreshed (item-paths.ts), and
// also after P0002 (the item is gone, review E2), 55000 (review E3) and a
// result that fails zod after the committed write (review E9).
// getQuestionEditDetail is the read of the edit dialog: question_edit_detail
// (the one AD-9 exception, the answer key for the student's own edit) plus
// the Question's source pages and unverified reason from a plain select
// (both are column-granted; decision 9 shows them in the dialog only).
// Never throws to the client. Logs ids and the SQLSTATE only, never any
// content.

const idSchema = z.guid();
/** A loose bound on the payload; the RPCs enforce the exact lengths. */
const textSchema = z.string().max(10_000);

/**
 * A failed edit carries the safe text and, for the two errors the dialog
 * treats specially, a code: "duplicate" (23505: aria-invalid on the term or
 * Question text field) and "answered" (55000: the Question dialog locks).
 */
export type EditFailureCode = "duplicate" | "answered";

export type EditFailure = { ok: false; error: string; code?: EditFailureCode };

export type EditResult<T> = { ok: true; data: T } | EditFailure;

/** The failure for an RPC error code (spec-4 section 5). */
function failure(code: string | undefined): EditFailure {
  const error = editErrorMessage(code);
  if (code === "23505") return { ok: false, error, code: "duplicate" };
  if (code === "55000") return { ok: false, error, code: "answered" };
  return { ok: false, error };
}

const summaryPointSchema = z.object({
  id: z.string(),
  text: z.string(),
  editedByUser: z.boolean(),
});
export type EditedSummaryPoint = z.infer<typeof summaryPointSchema>;

const keyConceptSchema = z.object({
  id: z.string(),
  term: z.string(),
  definition: z.string(),
  editedByUser: z.boolean(),
});
export type EditedKeyConcept = z.infer<typeof keyConceptSchema>;

const flashcardSchema = z.object({
  id: z.string(),
  front: z.string(),
  back: z.string(),
  editedByUser: z.boolean(),
});
export type EditedFlashcard = z.infer<typeof flashcardSchema>;

const questionSchema = z.object({
  id: z.string(),
  type: z.enum(["multiple_choice", "short_answer"]),
  question: z.string(),
  options: z.array(z.string()).nullable(),
  correctOption: z.number().int().nullable(),
  explanation: z.string().nullable(),
  modelAnswer: z.string().nullable(),
  editedByUser: z.boolean(),
});
export type EditedQuestion = z.infer<typeof questionSchema>;

const questionDetailSchema = questionSchema.extend({ hasAnswers: z.boolean() });

/** What the Question dialog shows: the RPC's values plus source and reason. */
export type QuestionEditDetail = z.infer<typeof questionDetailSchema> & {
  sourcePages: number[];
  /** Only while the Question is unverified, else null. */
  unverifiedReason: string | null;
};

/** The edited fields of a Question; `type` picks the branch, the RPC checks it. */
export type QuestionEditInput =
  | {
      type: "multiple_choice";
      question: string;
      options: string[];
      correctOption: number;
      explanation: string;
    }
  | { type: "short_answer"; question: string; modelAnswer: string };

const questionInputSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("multiple_choice"),
    question: textSchema,
    options: z.array(textSchema).length(4),
    correctOption: z.number().int().min(0).max(3),
    explanation: textSchema,
  }),
  z.object({
    type: z.literal("short_answer"),
    question: textSchema,
    modelAnswer: textSchema,
  }),
]);

function log(event: string, ids: { userId?: string; itemId: string; code?: string }): void {
  console.info(JSON.stringify({ event, ...ids }));
}

type Session = { client: MaterialClient; userId: string } | { client: null; userId: null };

/** The caller's client and user id, or nulls when there is no session. */
async function session(): Promise<Session> {
  const client = await createClient();
  const { data, error } = await client.auth.getUser();
  if (error && isAuthRetryableFetchError(error)) return { client: null, userId: null };
  if (error || !data.user) return { client: null, userId: null };
  return { client, userId: data.user.id };
}

/** Refreshes the item's pages; every Document page when its place cannot be read. */
async function refreshPlace(
  client: MaterialClient,
  table: MaterialTable,
  id: string,
  userId: string,
): Promise<void> {
  let place = null;
  try {
    place = await itemPlace(client, table, id);
  } catch {
    log("material_edit_place_failed", { userId, itemId: id });
  }
  refreshItemPages(table, place);
}

type Functions = Database["public"]["Functions"];
type EditRpc = "edit_summary_point" | "edit_key_concept" | "edit_flashcard" | "edit_question";

/**
 * Calls one edit RPC with the caller's session, validates its jsonb and
 * refreshes the item's pages. Every failure is one safe message.
 */
async function runEdit<T>(
  rpc: EditRpc,
  table: MaterialTable,
  id: string,
  args: Functions[EditRpc]["Args"],
  schema: z.ZodType<T>,
): Promise<EditResult<T>> {
  try {
    const { client, userId } = await session();
    if (!client) return { ok: false, error: MESSAGE_SAVE_FAILED };
    const result = await client.rpc(rpc, args as never);
    if (result.error) {
      const code = result.error.code ?? undefined;
      log("material_edit_failed", { userId, itemId: id, code });
      // E2: the item is gone (deleted in another tab) or not the caller's:
      // refresh every Document page (names no id), so a stale card goes.
      if (code === "P0002") refreshItemPages(table, null);
      // E3: the Question got an answer meanwhile: refresh its pages, so
      // the list shows "Besvart — kan ikke redigeres".
      if (code === "55000") await refreshPlace(client, table, id, userId);
      return failure(code);
    }
    const parsed = schema.safeParse(result.data);
    if (!parsed.success) {
      // E9: the write is committed, only its answer is unreadable.
      log("material_edit_invalid_result", { userId, itemId: id });
      refreshItemPages(table, null);
      return { ok: false, error: MESSAGE_SAVE_FAILED };
    }
    await refreshPlace(client, table, id, userId);
    return { ok: true, data: parsed.data };
  } catch {
    log("material_edit_failed", { itemId: id });
    return { ok: false, error: MESSAGE_SAVE_FAILED };
  }
}

export async function editSummaryPoint(
  id: string,
  text: string,
): Promise<EditResult<EditedSummaryPoint>> {
  if (!idSchema.safeParse(id).success || !textSchema.safeParse(text).success) {
    return { ok: false, error: MESSAGE_SAVE_FAILED };
  }
  return runEdit("edit_summary_point", "summary_points", id, { p_id: id, p_text: text }, summaryPointSchema);
}

export async function editKeyConcept(
  id: string,
  term: string,
  definition: string,
): Promise<EditResult<EditedKeyConcept>> {
  if (
    !idSchema.safeParse(id).success ||
    !textSchema.safeParse(term).success ||
    !textSchema.safeParse(definition).success
  ) {
    return { ok: false, error: MESSAGE_SAVE_FAILED };
  }
  return runEdit(
    "edit_key_concept",
    "key_concepts",
    id,
    { p_id: id, p_term: term, p_definition: definition },
    keyConceptSchema,
  );
}

export async function editFlashcard(
  id: string,
  front: string,
  back: string,
): Promise<EditResult<EditedFlashcard>> {
  if (
    !idSchema.safeParse(id).success ||
    !textSchema.safeParse(front).success ||
    !textSchema.safeParse(back).success
  ) {
    return { ok: false, error: MESSAGE_SAVE_FAILED };
  }
  return runEdit("edit_flashcard", "flashcards", id, { p_id: id, p_front: front, p_back: back }, flashcardSchema);
}

/**
 * Saves a Question. The fields of the other type are sent as null (the RPC
 * refuses anything else with 22023); the RPC reads the stored type itself,
 * so a wrong `type` here can only fail, never change the Question's type.
 */
export async function editQuestion(
  id: string,
  input: QuestionEditInput,
): Promise<EditResult<EditedQuestion>> {
  const parsed = questionInputSchema.safeParse(input);
  if (!idSchema.safeParse(id).success || !parsed.success) {
    return { ok: false, error: MESSAGE_SAVE_FAILED };
  }
  const value = parsed.data;
  // The generated Args type has no nulls; the RPC takes null for the other
  // type's fields (spec-4 section 2).
  const args = {
    p_id: id,
    p_question: value.question,
    p_options: value.type === "multiple_choice" ? value.options : null,
    p_correct_option: value.type === "multiple_choice" ? value.correctOption : null,
    p_explanation: value.type === "multiple_choice" ? value.explanation : null,
    p_model_answer: value.type === "short_answer" ? value.modelAnswer : null,
  } as unknown as Functions["edit_question"]["Args"];
  return runEdit("edit_question", "questions", id, args, questionSchema);
}

/**
 * The edit dialog's values of one of the caller's Questions, loaded only
 * when the dialog opens (never prefetched). Works whatever the answer
 * status; `hasAnswers` lets the dialog show the locked state.
 */
export async function getQuestionEditDetail(id: string): Promise<EditResult<QuestionEditDetail>> {
  if (!idSchema.safeParse(id).success) return { ok: false, error: MESSAGE_LOAD_FAILED };
  try {
    const { client, userId } = await session();
    if (!client) return { ok: false, error: MESSAGE_LOAD_FAILED };
    const [detail, extra] = await Promise.all([
      client.rpc("question_edit_detail", { p_id: id }),
      client
        .from("questions")
        .select("source_pages, verification_status, unverified_reason")
        .eq("id", id)
        .maybeSingle(),
    ]);
    if (detail.error) {
      log("question_edit_detail_failed", { userId, itemId: id, code: detail.error.code ?? undefined });
      return { ok: false, error: MESSAGE_LOAD_FAILED };
    }
    if (extra.error || !extra.data) {
      log("question_edit_detail_failed", { userId, itemId: id, code: extra.error?.code ?? undefined });
      return { ok: false, error: MESSAGE_LOAD_FAILED };
    }
    const parsed = questionDetailSchema.safeParse(detail.data);
    if (!parsed.success) {
      log("question_edit_detail_invalid_result", { userId, itemId: id });
      return { ok: false, error: MESSAGE_LOAD_FAILED };
    }
    return {
      ok: true,
      data: {
        ...parsed.data,
        sourcePages: extra.data.source_pages,
        unverifiedReason:
          extra.data.verification_status === "unverified" ? extra.data.unverified_reason : null,
      },
    };
  } catch {
    log("question_edit_detail_failed", { itemId: id });
    return { ok: false, error: MESSAGE_LOAD_FAILED };
  }
}
