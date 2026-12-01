import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { makeTextPdf } from "../helpers/pdf";
import { assertDevSupabase } from "./guards";

// The seeded user and content of tests/e2e/mobile-layout.spec.ts (Story 5.5,
// decision 4). Not a spec file (Playwright only runs *.spec.ts). Dev only:
// every client is built after assertDevSupabase. No sign-up through the UI
// (the user is created with auth.admin.createUser, email confirmed) and no
// Claude call: the material is written with replace_material on a job the
// test owns, the short answers are stored with submit_short_answer (as the
// Server Action does after its Claude call), and the weak-points attempt is
// started with start_weak_points_quiz on the user's session.
//
// Content: one Course with
// - document A (a long, unbroken file name; a real 3-page PDF in Storage so
//   the source view can render it) and document B, both `ready` with a
//   completed job: summary points, key concepts, flashcards and Questions
//   (multiple choice and short answer);
// - document C, `ready`, with a job that is `running` (two steps in
//   steps_done, a fresh heartbeat), so the Document page shows the progress
//   view. The page only follows the row (Realtime and one read); the runner
//   is started only by startGeneration / retryGeneration, and «Prøv igjen»
//   only appears for a failed (or stale, heartbeat > 6 min) job, so nothing
//   drives this job and no model call is made;
// - a finished Document quiz on A (two multiple choice wrong) and one on B
//   (one wrong): three multiple-choice Weak Points under a long and a short
//   name, the score screen and «Tidligere quizer»; an unfinished Document
//   quiz on A (question view) and a weak-points attempt (3 Questions).
// afterAll removes the Storage objects, then the user (the cascade removes
// every row). The sweep only removes leftover users older than 30 minutes,
// so a parallel run's live user is never touched (review B6 = E5).

export const MOBILE_EMAIL_PREFIX = "e2e-mobile-";
export const MOBILE_EMAIL_DOMAIN = "@aistudybuddy-test.dev";
export const BUCKET = "documents";
/** A leftover user is swept only when older than this (review B6 = E5). */
const SWEEP_AGE_MS = 30 * 60 * 1000;
const PAGES = 3;

/** Long and unbroken as well: headings, the Course list and the dialogs must wrap it. */
export const COURSE_NAME = "IBE160_Databaser_og_datamodellering_med_normalisering_og_SQL_host_2026";
/** Long and unbroken on purpose: the overflow case of the source chip (decision 2). */
export const LONG_FILE_NAME =
  "Forelesning_uke_5_datamodellering_normalisering_relasjonsalgebra_og_SQL_eksempler_final_versjon_2.pdf";
export const SHORT_FILE_NAME = "uke6-indekser.pdf";
export const RUNNING_FILE_NAME = "uke7-transaksjoner.pdf";

const PAGE_TEXTS = [
  "En primaernokkel identifiserer hver rad i en tabell entydig og kan aldri vaere tom.",
  "En fremmednokkel peker til primaernokkelen i en annen tabell og sikrer referanseintegritet.",
  "Normalisering reduserer redundans, og en indeks gjor oppslag raskere i databasen.",
];

type Db = SupabaseClient;

export type MobileSeed = {
  email: string;
  password: string;
  userId: string;
  courseId: string;
  docA: string;
  docB: string;
  docRunning: string;
  finishedAttempt: string;
  openAttempt: string;
  weakPointsAttempt: string;
};

const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Mangler ${name} i .env.local`);
  return value;
}

/** The test-only admin client (dev only, checked first). */
export function mobileAdminClient(): Db {
  assertDevSupabase(process.env);
  return createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), noSession);
}

function check(what: string, error: { code?: string; name?: string } | null): void {
  if (error) throw new Error(`${what} failed: ${error.code ?? error.name ?? "error"}`);
}

/** A user-session client signed in as the seeded user. */
async function signIn(email: string, password: string): Promise<Db> {
  assertDevSupabase(process.env);
  const client = createClient(
    env("NEXT_PUBLIC_SUPABASE_URL"),
    env("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
    noSession,
  );
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`sign-in failed: ${error?.code ?? "no session"}`);
  return client;
}

async function insertDocument(admin: Db, userId: string, courseId: string, fileName: string, pdf: boolean) {
  const id = randomUUID();
  const storagePath = `${userId}/${id}/doc.pdf`;
  const bytes = makeTextPdf(PAGE_TEXTS);
  if (pdf) {
    const upload = await admin.storage
      .from(BUCKET)
      .upload(storagePath, bytes, { contentType: "application/pdf" });
    check("storage upload", upload.error);
  }
  const doc = await admin.from("documents").insert({
    id,
    user_id: userId,
    course_id: courseId,
    file_name: fileName,
    storage_path: storagePath,
    size_bytes: bytes.length,
    page_count: PAGES,
    status: "ready",
    detail_level: "standard",
    output_language: "nb",
  });
  check("document insert", doc.error);
  const pages = await admin.from("document_pages").insert(
    PAGE_TEXTS.map((text, i) => ({ user_id: userId, document_id: id, page_number: i + 1, text })),
  );
  check("pages insert", pages.error);
  return id;
}

const ALL_STEPS = ["summaries", "key_concepts", "flashcards", "quiz"];

/** A completed job that wrote every kind of material through replace_material. */
async function writeMaterial(admin: Db, userId: string, documentId: string, label: string) {
  const job = await admin
    .from("generation_jobs")
    .insert({
      user_id: userId,
      document_id: documentId,
      status: "running",
      detail_level: "standard",
      output_language: "nb",
      planned_steps: ALL_STEPS,
    })
    .select("id")
    .single();
  check("job insert", job.error);
  const jobId = job.data!.id as string;
  const write = async (kind: string, rows: unknown[]) =>
    check(`replace_material ${kind}`, (await admin.rpc("replace_material", { job_id: jobId, kind, rows })).error);

  await write(
    "summaries",
    [0, 1].flatMap((section) =>
      [0, 1, 2].map((point) => ({
        section_index: section,
        section_title: section === 0 ? `Nøkler og referanser (${label})` : `Normalisering og indekser (${label})`,
        section_first_page: section + 1,
        section_last_page: section + 2,
        point_index: point,
        text: `${PAGE_TEXTS[(section + point) % PAGES]} Punkt ${point + 1} i ${label}.`,
        source_pages: [section + 1, section + 2],
      })),
    ),
  );
  await write(
    "key_concepts",
    ["Primærnøkkel", "Fremmednøkkel", "Normalisering", "Referanseintegritet"].map((term, position) => ({
      position,
      term,
      definition: `${PAGE_TEXTS[position % PAGES]} (${label})`,
      source_pages: [(position % PAGES) + 1],
    })),
  );
  await write(
    "flashcards",
    Array.from({ length: 5 }, (_, position) => ({
      position,
      front: `Hva sier side ${(position % PAGES) + 1} om nøkler og normalisering i ${label}?`,
      back: PAGE_TEXTS[position % PAGES],
      source_pages: [(position % PAGES) + 1],
    })),
  );
  await write("quiz", [
    ...[0, 1, 2].map((i) => ({
      position: i,
      type: "multiple_choice",
      question: `Flervalg ${i + 1} i ${label}: hva identifiserer en primærnøkkel i en relasjonsdatabase?`,
      options: [
        "Hver rad i en tabell, entydig og aldri tom",
        "En rad i en annen tabell via en fremmednøkkel",
        "Rekkefølgen på radene i tabellen",
        "Antall kolonner i tabellen",
      ],
      correct_option: 0,
      explanation: PAGE_TEXTS[i % PAGES],
      model_answer: null,
      source_pages: [(i % PAGES) + 1],
    })),
    ...[3, 4].map((i) => ({
      position: i,
      type: "short_answer",
      question: `Kortsvar ${i - 2} i ${label}: forklar hva normalisering er og hvorfor det brukes.`,
      options: null,
      correct_option: null,
      explanation: null,
      model_answer: "Normalisering reduserer redundans i databasen.",
      source_pages: [3],
    })),
  ]);
  const done = await admin
    .from("generation_jobs")
    .update({ status: "completed", steps_done: ALL_STEPS, finished_at: new Date().toISOString() })
    .eq("id", jobId);
  check("job update", done.error);
}

async function questionsOf(admin: Db, documentId: string) {
  const { data, error } = await admin
    .from("questions")
    .select("id, type, correct_option")
    .eq("document_id", documentId)
    .order("position");
  check("questions read", error);
  return (data ?? []) as { id: string; type: string; correct_option: number | null }[];
}

async function documentAttempt(user: Db, userId: string, courseId: string, documentId: string) {
  const { data, error } = await user
    .from("quiz_attempts")
    .insert({ user_id: userId, course_id: courseId, document_id: documentId })
    .select("id")
    .single();
  check("attempt insert", error);
  return data!.id as string;
}

/**
 * Creates the user and every row of the scenario; returns the ids. A failure
 * halfway removes the user (and whatever was written) before it rethrows.
 */
export async function seedMobileUser(): Promise<MobileSeed> {
  const admin = mobileAdminClient();
  const email = `${MOBILE_EMAIL_PREFIX}${Date.now()}-${randomUUID().slice(0, 8)}${MOBILE_EMAIL_DOMAIN}`;
  const password = `E2e-${randomUUID()}`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(`createUser failed: ${created.error?.code ?? "no user"}`);
  const userId = created.data.user.id;
  try {
    return await seedContent(admin, email, password, userId);
  } catch (error) {
    // Review E6: the ORIGINAL error is rethrown even if the cleanup fails (a
    // user left behind is swept by a later run once it is old enough).
    try {
      await deleteMobileUser(userId);
    } catch {
      // the seeding error below is the one that matters
    }
    throw error;
  }
}

async function seedContent(admin: Db, email: string, password: string, userId: string): Promise<MobileSeed> {
  const user = await signIn(email, password);

  // The Processing Notice is acknowledged, so the upload page shows its form.
  check(
    "notice ack",
    (await user.from("profiles").update({ processing_notice_ack_at: new Date().toISOString() }).eq("user_id", userId))
      .error,
  );
  const course = await user.from("courses").insert({ user_id: userId, name: COURSE_NAME }).select("id").single();
  check("course insert", course.error);
  const courseId = course.data!.id as string;

  const docA = await insertDocument(admin, userId, courseId, LONG_FILE_NAME, true);
  const docB = await insertDocument(admin, userId, courseId, SHORT_FILE_NAME, false);
  const docRunning = await insertDocument(admin, userId, courseId, RUNNING_FILE_NAME, false);
  await writeMaterial(admin, userId, docA, "uke 5");
  await writeMaterial(admin, userId, docB, "uke 6");

  // The progress view: a running job, two steps done, heartbeat now.
  const running = await admin.from("generation_jobs").insert({
    user_id: userId,
    document_id: docRunning,
    status: "running",
    detail_level: "standard",
    output_language: "nb",
    planned_steps: ALL_STEPS,
    steps_done: ["summaries", "key_concepts"],
    heartbeat_at: new Date().toISOString(),
  });
  check("running job insert", running.error);

  // Finished Document quizzes: the first `wrong` multiple-choice Questions
  // wrong (the Weak Points), the rest and both short answers right. Only
  // multiple-choice Weak Points, so the weak-points attempt can be answered
  // in a browser without a feedback (model) call.
  const finishedQuiz = async (documentId: string, wrong: number) => {
    const questions = await questionsOf(admin, documentId);
    const attemptId = await documentAttempt(user, userId, courseId, documentId);
    for (const [i, q] of questions.entries()) {
      if (q.type === "multiple_choice") {
        const answer = await user.rpc("answer_question", {
          p_attempt_id: attemptId,
          p_question_id: q.id,
          p_chosen_option: i < wrong ? (q.correct_option! + 1) % 4 : q.correct_option!,
        });
        check("answer_question", answer.error);
      } else {
        const stored = await admin.rpc("submit_short_answer", {
          p_user_id: userId,
          p_attempt_id: attemptId,
          p_question_id: q.id,
          p_answer_text: "Normalisering fjerner duplikater i tabellene.",
          p_verdict: "correct",
          p_feedback: "Tilbakemelding lagt inn av testen, ikke av en modell.",
        });
        check("submit_short_answer", stored.error);
      }
    }
    const finished = await admin.from("quiz_attempts").select("finished_at").eq("id", attemptId).single();
    check("attempt read", finished.error);
    if (!finished.data?.finished_at) throw new Error("the seeded attempt did not finish");
    return attemptId;
  };
  // A: two Weak Points under the long name. B: one under the short name
  // (the desktop check of the chip's label and page button on one line).
  const finishedAttempt = await finishedQuiz(docA, 2);
  await finishedQuiz(docB, 1);

  const openAttempt = await documentAttempt(user, userId, courseId, docA);
  const weak = await user.rpc("start_weak_points_quiz", { p_course_id: courseId });
  check("start_weak_points_quiz", weak.error);
  const weakPointsAttempt = (weak.data as { attemptId: string }).attemptId;
  await user.auth.signOut();

  return {
    email,
    password,
    userId,
    courseId,
    docA,
    docB,
    docRunning,
    finishedAttempt,
    openAttempt,
    weakPointsAttempt,
  };
}

/** Every object path under `prefix` (folders listed recursively). */
async function storagePaths(admin: Db, prefix: string): Promise<string[]> {
  const { data, error } = await admin.storage.from(BUCKET).list(prefix, { limit: 1000 });
  check("storage list", error);
  const paths: string[] = [];
  for (const entry of data ?? []) {
    const path = `${prefix}/${entry.name}`;
    if (entry.id === null) paths.push(...(await storagePaths(admin, path)));
    else paths.push(path);
  }
  return paths;
}

/** Removes the user's Storage objects, then the user (the cascade removes the rows). */
export async function deleteMobileUser(userId: string): Promise<void> {
  const admin = mobileAdminClient();
  const paths = await storagePaths(admin, userId);
  if (paths.length > 0) check("storage remove", (await admin.storage.from(BUCKET).remove(paths)).error);
  const deleted = await admin.auth.admin.deleteUser(userId);
  check("deleteUser", deleted.error);
}

/** Users left by an interrupted earlier run (this prefix and domain only). */
export async function sweepMobileUsers(): Promise<void> {
  const admin = mobileAdminClient();
  const ids: string[] = [];
  // Review B6 = E5: only users older than SWEEP_AGE_MS, so the live user of
  // another run against the same dev project (or another worker) is left alone.
  const cutoff = Date.now() - SWEEP_AGE_MS;
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    check("listUsers", error);
    ids.push(
      ...data.users
        .filter((u) => (u.email ?? "").startsWith(MOBILE_EMAIL_PREFIX) && (u.email ?? "").endsWith(MOBILE_EMAIL_DOMAIN))
        .filter((u) => Date.parse(u.created_at) < cutoff)
        .map((u) => u.id),
    );
    if (data.users.length < 200) break;
  }
  for (const id of ids) await deleteMobileUser(id);
}
