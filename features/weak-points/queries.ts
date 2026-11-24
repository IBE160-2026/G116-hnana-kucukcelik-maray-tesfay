import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  jobInfos,
  verificationOf,
  type ContentLanguage,
  type JobInfo,
  type VerificationView,
} from "@/features/generation";
import type { Database } from "@/lib/supabase/database.types";

// The Course's Weak Points (Story 3.4, FR26, AD-9): read from the
// weak_points view (security_invoker, so RLS limits it to the caller's own
// rows) with the caller's user-session client — never the admin client.
// The view has no relation to documents of its own, so the Question's
// fields and the Document's file name are nested through questions
// (Decision 3). Never an answer-key column: nesting correct_option,
// explanation or model_answer with the user session is refused (42501).
// Grouped by the view's own document_id (two files can share a name);
// groups sorted with Intl.Collator("nb") on file_name, then document_id
// (Decision 4); points newest answered_at first. Throws on a database error
// like the other page reads (the error boundary handles it).

export type WeakPointsClient = SupabaseClient<Database>;

/** The select string of Decision 3, exactly. */
export const WEAK_POINTS_SELECT =
  "question_id, document_id, answered_at, verdict, questions(question, source_pages, verification_status, unverified_reason, edited_by_user, generation_job_id, documents(file_name))";

/** One Weak Point as the list shows it. */
export type WeakPointView = VerificationView & {
  questionId: string;
  question: string;
  sourcePages: number[];
  answeredAt: string;
  verdict: string;
  /** The Output Language of the job that wrote the Question. */
  lang: ContentLanguage;
};

/** The Weak Points of one Document. */
export type WeakPointGroup = {
  documentId: string;
  fileName: string;
  points: WeakPointView[];
};

export type WeakPointsData = {
  /** All Weak Points of the Course (the heading's N). */
  total: number;
  groups: WeakPointGroup[];
};

/** A row as the nested select returns it (the view's columns are nullable). */
export type WeakPointRow = {
  question_id: string | null;
  document_id: string | null;
  answered_at: string | null;
  verdict: string | null;
  questions: {
    question: string;
    source_pages: number[];
    verification_status: string;
    unverified_reason: string | null;
    edited_by_user: boolean;
    generation_job_id: string;
    documents: { file_name: string } | null;
  } | null;
};

const courseIdSchema = z.guid();

/** Norwegian order (… Z, Æ, Ø, Å), case-insensitive (Decision 4). */
const collator = new Intl.Collator("nb", { sensitivity: "base" });

/** The group order of Decision 4: file_name with the collator, then document_id. */
export function compareGroups(
  a: Pick<WeakPointGroup, "fileName" | "documentId">,
  b: Pick<WeakPointGroup, "fileName" | "documentId">,
): number {
  return collator.compare(a.fileName, b.fileName) || a.documentId.localeCompare(b.documentId);
}

function time(value: string): number {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Groups the rows by document_id, newest answer first inside each group,
 * groups in Decision 4's order. A row without its ids, its answer time or
 * its Question (cannot happen: same owner, RLS) is left out.
 */
export function groupWeakPoints(
  rows: readonly WeakPointRow[],
  jobs: Map<string, JobInfo>,
): WeakPointsData {
  const groups = new Map<string, WeakPointGroup>();
  for (const row of rows) {
    const question = row.questions;
    if (!row.question_id || !row.document_id || !row.answered_at || !question) continue;
    let group = groups.get(row.document_id);
    if (!group) {
      group = {
        documentId: row.document_id,
        fileName: question.documents?.file_name ?? "",
        points: [],
      };
      groups.set(row.document_id, group);
    }
    group.points.push({
      questionId: row.question_id,
      question: question.question,
      sourcePages: question.source_pages ?? [],
      answeredAt: row.answered_at,
      verdict: row.verdict ?? "incorrect",
      lang: jobs.get(question.generation_job_id)?.lang ?? "nb",
      ...verificationOf(question, jobs),
    });
  }
  const sorted = [...groups.values()].sort(compareGroups);
  for (const group of sorted) {
    group.points.sort((a, b) => time(b.answeredAt) - time(a.answeredAt));
  }
  return {
    total: sorted.reduce((sum, group) => sum + group.points.length, 0),
    groups: sorted,
  };
}

/** The Course's Weak Points, grouped by Document, with the total count. */
export async function listWeakPoints(
  client: WeakPointsClient,
  courseId: string,
): Promise<WeakPointsData> {
  if (!courseIdSchema.safeParse(courseId).success) return { total: 0, groups: [] };
  const { data, error } = await client
    .from("weak_points")
    .select(WEAK_POINTS_SELECT)
    .eq("course_id", courseId)
    .order("answered_at", { ascending: false });
  if (error) throw new Error(`listWeakPoints failed: ${error.code}`);
  const rows: WeakPointRow[] = data ?? [];
  const jobs = await jobInfos(
    client,
    rows.flatMap((row) => (row.questions ? [row.questions.generation_job_id] : [])),
    "listWeakPoints",
  );
  return groupWeakPoints(rows, jobs);
}
