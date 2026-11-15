# AI-use log (PD-1)

How AI tools were used to build AI Study Buddy. One entry per story or notable
session. Kept for the IBE160 portfolio (NFR12).

---

## 2026-10-27 — Story 1.1: Registrering og innlogging på et oppsatt prosjekt

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → review).

**What the AI did**
- Scaffolded the project from the official `with-supabase` Next.js starter and pinned the stack versions (next 16.4.2, supabase-js 2.118.0, @supabase/ssr 0.12.7, zod, vitest, Supabase CLI).
- Removed starter features we do not need (password reset, email confirm, tutorial pages).
- Wrote the `profiles` migration (RLS policy `user_id = auth.uid()`, auto-create trigger) and a follow-up migration granting table privileges to `authenticated`, applied both to the dev project with the Supabase CLI, and generated `database.types.ts`.
- Pushed the auth config (minimum password 8, email confirmation off) to dev after reviewing the diff.
- Translated the register / log in / log out UI to Norwegian Bokmål and mapped Supabase error codes to safe Norwegian messages (no raw error text shown).
- Added the 10 verification colour tokens, `lang="nb"`, the Vitest harness, an RLS isolation test and a client-bundle secret test.

**What I (the student) did**
- Created the Supabase dev project (Stockholm) and filled in `.env.local` with the keys.
- Reviewed the spec and decided to do the full story now (incl. prod and Vercel).

**Problems the AI hit and how they were solved**
- The new Supabase project did not grant table privileges to the `authenticated` role, so even the owner could not read their own profile. Fixed with a separate grants migration; RLS still limits access to the caller's own row.
- The bundle test flagged `sb_secret_` inside supabase-js itself (a prefix check, not a key). The test now looks for the prefix followed by actual key characters.
- Next.js 16 Cache Components refused to prerender `/courses` because it reads cookies; the auth check now sits inside `<Suspense>` like the starter's protected page.

**Verification**
- `npm run build`, `npm run lint` and `npx vitest run` all pass: 50 tests in 5 files (28 unit tests for the auth messages, validation and submit logic, 4 auth tests against dev, 8 proxy tests incl. one with a real session, 8 RLS isolation tests incl. anon, 2 client-bundle tests that also scan prerendered pages).
- Every row of the spec's I/O & Edge-Case Matrix is covered by an automated test (added after the orchestrator's matrix test audit). The form error mapping and validation now live in `components/auth-messages.ts`, and the submit buttons use `aria-disabled` with a double-submit guard instead of `disabled` (UX-DR19).
- Supabase error codes checked against dev: short password → `weak_password`, duplicate email → `user_already_exists`, wrong password and unknown email both → `invalid_credentials`.

- After code review: a third migration removes insert/delete on `profiles` from `authenticated` (rows come from the trigger and the cascade) and grants `service_role` full access; logout now shows an error instead of navigating when sign-out fails.

**Still open in this story:** prod Supabase project, GitHub repo and Vercel deploy (done together with the orchestrator after review).

---

## 2026-10-28 — Story 1.2: Opprette og administrere kurs

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → review).

**What the AI did**
- Wrote the `courses` migration (AD-2: `user_id` → `auth.users` on delete cascade, RLS with one `courses_owner_all` policy, explicit grants: `authenticated` select/insert/update/delete, `service_role` all, `anon` nothing) and checked it against dev with `supabase db push --dry-run`.
- Built `features/courses`: zod name validation (trimmed, 1–100 chars, duplicates allowed) and Norwegian messages in `course-input.ts`, reads in `queries.ts`, the action logic in `mutations.ts` (takes a Supabase client so it can be tested with real users), thin Server Actions in `actions.ts` (`createCourse`, `renameCourse`, `deleteCourse`).
- Turned `/courses` into the Course list (create form, rename `Dialog`, delete `AlertDialog`) and added the Course page `/courses/[courseId]` (404 for unknown, foreign or malformed ids).
- Fixed `components.json` (`tailwind.config`) and added the stock shadcn `alert-dialog` and `dialog` components; pinned the new Radix packages exactly.
- Wrote unit tests for name validation and Norwegian sort order (æ, ø, å after z) and an isolation test for `courses` (User B cannot read, rename, delete or insert as User A; anon gets nothing; deleting a user removes their Courses).

**What I (the student) did**
- Reviewed the spec and decided on the Course page, where rename/delete live, and the sort order.

**Problems the AI hit and how they were solved**
- Server Actions need request cookies, so they cannot run under Vitest. The logic was moved into functions that take a Supabase client; the actions only create the session client and revalidate.
- `PostgREST` cannot sort with a Norwegian collation, so the list is sorted in code with `Intl.Collator("nb")`.
- The shadcn CLI asks interactive questions on React 19; an `npm install --legacy-peer-deps` afterwards dropped `vite` (a peer of vitest) from the lockfile, fixed with a plain `npm install`.

**Verification**
- See the story spec's Verification section and the review. Applying the migration to dev and regenerating `database.types.ts` needed the student's approval in this session.

---

## 2026-11-05 — Story 1.3: Varsel om databehandling før første opplasting

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → review).

**What the AI did**
- Wrote a migration that adds the nullable `profiles.processing_notice_ack_at timestamptz` (existing RLS and grants already cover it).
- Built `features/account`: the decided notice text and Norwegian messages, `acknowledgeNoticeWith` (sets the time once, server time; acknowledging again keeps the first time), `getNoticeAck`, and the shared gate `requireNoticeAck()` that later upload, generation and Q&A actions call. The thin Server Action `acknowledgeProcessingNotice` revalidates on success and never throws.
- Added the upload page `/courses/[courseId]/upload` (reached from a new "Last opp" button on the Course page; 404 for unknown or foreign Courses) with a dropzone shell: disabled at 50% opacity with "Du må lese om databehandling før du kan laste opp." until the notice is acknowledged, then "Velg filer" with "Opplasting kommer snart.". The "Om databehandling" `Dialog` opens by itself on the first visit and can be reopened from a link.
- Wrote an isolation test (null on a new user, gate refuses/allows, first time kept, User B can neither read nor set User A's acknowledgement, no session → log in again) and unit tests for the action's failure paths.

**What I (the student) did**
- Decided the final notice text after checking Anthropic's terms (no training on API data, 30-day retention), the separate upload route and that the dropzone is only a shell until Story 1.4.

**Verification**
- See the story spec's Verification section and the review. Applying the migration to dev and regenerating `database.types.ts` needs the student's approval.

---

## 2026-11-05 — Story 1.4: Laste opp PDF-er og få teksten hentet ut side for side

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → review).

**What the AI did**
- Wrote two migrations: `documents` and `document_pages` (AD-2: `user_id` cascade, RLS with one owner policy each, explicit grants, `status` as `text` + `check`; Course → Documents → pages cascade through composite foreign keys, so a Document can only belong to a Course of the same user), and the private Storage bucket `documents` (20 MB, `application/pdf`) with owner policies on the first path segment; uploading also requires the Processing Notice acknowledgement. Checked them against dev with `supabase db push --dry-run`.
- Built `features/documents`: the shared limits (20 MB, 150 pages, PDF only) and Norwegian messages in `limits.ts`, `registerDocumentWith` (path/Course/notice checks, PDF signature, size and page checks that delete the object, text extraction page by page with `unpdf`, status `ready` / `extraction_failed`), the thin Server Action `registerDocument`, `listDocuments`, a browser upload with one `Progress` bar per file (XMLHttpRequest to the Storage REST endpoint, because supabase-js has no upload progress), and the Document cards on the Course page.
- Moved the gated upload area from `features/account` to `features/documents` (it composes the notice dialog), so the dependency only points from documents to account.
- Added the stock shadcn `progress` component and pinned `unpdf@1.9.1` and `@radix-ui/react-progress` exactly.
- Wrote unit tests for the limits and for `registerDocumentWith` with a fake client, and an isolation test against dev; test PDFs are generated in code.

**What I (the student) did**
- Reviewed and approved the spec, decided that "Last opp på nytt" is only a link to the upload page and that failed cards stay until Story 1.6's "Slett".

**Problems the AI hit and how they were solved**
- Storage keys reject æ, ø, å and spaces, so the key uses an ASCII version of the name and the original name is stored in `documents.file_name` (passed to `registerDocument` as a third argument).
- The shadcn CLI asked an interactive React 19 question; the Radix package was installed first with an exact version, then `shadcn add progress` ran without prompting.

**Verification**
- See the story spec's Verification section and the review. The student approved applying both migrations to dev; types were regenerated and build, lint and all tests pass.

---

## 2026-11-11 — Story 1.5: Tekstfiler, skannede PDF-er og språkgjenkjenning

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → review).

**What the AI did**
- Wrote a migration that adds `documents.detected_language` (`text`, `check in ('nb','en')`, and a check that it stays null until the Document is `ready`) and lets the `documents` bucket take `text/plain` and `text/markdown` besides `application/pdf`. Checked it against dev with `supabase db push --dry-run`.
- Generalized the shared limits in `features/documents/limits.ts` to `.pdf`, `.txt` and `.md` (by extension and, when the browser knows it, MIME type), with the new message "Bare PDF-, .txt- og .md-filer støttes."; Storage keys now keep their extension and the browser upload sends the Content-Type for it.
- Added `splitIntoSegments` (segments of at most 3000 characters, breaking at a paragraph, then a line, then whitespace) and `detectLanguage` (a stopword count without a new dependency; Bokmål and Nynorsk are `nb`, unclear text falls back to `nb`).
- Extended `registerDocumentWith`: the type is decided from the key's extension plus the content (PDF signature for `.pdf`, none for `.txt`/`.md`); text files are decoded as UTF-8 and stored as segments (more than 150 is refused like a long PDF; invalid UTF-8 or only whitespace ends as `extraction_failed`); a PDF where more than half the pages have fewer than 20 non-whitespace characters ends as `unsupported_scanned` with no pages; a `ready` Document gets `detected_language`.
- The upload rows now show the scanned-PDF text too; the card text lives in one constant.
- Extended the unit tests (segments, language, limits, register with text files, scanned and mostly-text PDFs) and the isolation test (A registers a `.txt`, a `.md` and a scanned PDF; B cannot read A's text file or its pages). Test PDF pages got longer text so they count as pages with text.

**What I (the student) did**
- Reviewed and approved the spec (segment size, the scanned rule and the language fallback). Approved applying the dev migration.

**Problems the AI hit and how they were solved**
- The Story 1.4 test PDFs had pages like "Side 1", which the new 20-character rule would call scanned; the helper now writes longer page text.

**Verification**
- Unit tests and lint pass. The student approved applying the migration to dev; types were regenerated and `tsc`, lint, build and all tests (incl. the documents isolation test) pass.

---

## 2026-11-11 — Story 1.6: Slette dokumenter

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → review).

**What the AI did**
- Added `deleteDocument` in `features/documents` (zod → `getUser()` → read the Storage key, delete the row so the pages cascade, then remove the object; a failed object removal does not fail the delete). All with the student's own user-session client, so RLS and the Storage policies limit it to their own data; another user's Document is "Fant ikke dokumentet.".
- Made `deleteCourse` read its Documents' Storage keys (through `features/documents/index.ts`) before deleting the Course, and remove the objects afterwards.
- Added a best-effort cleanup in `features/documents/cleanup.ts`: Documents still `extracting` after 10 minutes are written as `extraction_failed` (on the Course page, the upload page and after each delete), and the student's own Storage folders with no `documents` row whose newest object is older than 1 hour are removed (on the upload page and after each delete). No migration was needed.
- Added "Slett" with an `AlertDialog` confirmation ("Slette dokumentet «…»?", "Slett dokument" / "Avbryt") on every Document card except one still being read; "Noe gikk galt" cards also keep "Last opp på nytt". The upload page now sets `maxDuration = 60` for its Server Actions.
- Wrote unit tests with a fake client (order of the steps, failed object removal, not found, no session, stale/fresh and orphan age limits) and extended the isolation tests against dev (A deletes a Document; B cannot; deleting a Course with three Documents leaves no rows or objects; stale write and orphan cleanup with an injected clock).

**What I (the student) did**
- Reviewed and approved the spec, and decided that a Document stuck in `extracting` is written as failed (not only shown as failed), that the orphan cleanup runs both when the upload page opens and after each delete, and that the stale write also runs when the Course page lists Documents.

**Problems the AI hit and how they were solved**
- An upload waiting for `registerDocument` has no row yet either, so the orphan cleanup only removes folders whose newest object is older than 1 hour, and removes nothing if the row lookup fails.

**Verification**
- `tsc`, lint, build and all tests (incl. the new unit tests and the documents/courses isolation tests on dev) pass. The build output lists `maxDuration: 60` for `/courses/[courseId]/upload`.

---

## 2026-11-12 — Story 2.1: Velge innstillinger og generere sammendrag

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → review).

**What the AI did**
- Wrote one migration: `documents.detail_level` / `output_language`, `generation_jobs` (status `queued|running|completed|failed`, `steps_done`, `heartbeat_at`, `failure_reason` required exactly when failed, a partial unique index for one active job per Document), `summary_points` (Section title and page range, point, `source_pages`, `verification_status` default `pending`, `edited_by_user`, `generation_job_id`), `ai_calls` (content-free call log, select-only for students, kept with `job_id` cleared when a Document is deleted) and `replace_material(job_id, kind, rows)` (one transaction: delete the Document's summaries, insert the new rows stamped from the job, check pages against the Document, append the step; only `service_role` may call it). AD-2 RLS, grants and composite owner foreign keys throughout. Checked with `supabase db push --dry-run` against dev.
- Added `lib/ai` as the only Claude gateway (`@anthropic-ai/sdk@0.135.0` pinned): the client (`AI_MODEL`, default `claude-haiku-5-5`, 150 s timeout, one SDK retry), the zod output schema, one price table (incl. Haiku 5.5's higher price above 100 K input tokens), error mapping, and `generateSummaries`: one streamed structured-output call with effort `medium`, the Document in a `<document>`/`<page n>` block the system prompt calls content, never instructions; checks of page ranges, Section order and points per Section (target ±50 %); one `ai_calls` row per attempt; ids-only logs.
- Added `lib/supabase/admin.ts` and `features/generation`: `startGeneration` (zod → user → notice → ready Document → stale jobs failed → 20 jobs per Oslo day → settings saved → job queued → runner in `after()`), the runner (the only user of the admin client; running → summaries → `replace_material` → completed, with a `finally` that never leaves a job running and a 90 s time-budget guard), Norwegian failure texts, and the Document page `/documents/[documentId]` (`maxDuration = 300`) with the settings form, job status line and summaries grouped by Section with "s. N". Document cards on the Course page link to it.
- Wrote unit tests with a mocked SDK client and fake Supabase clients (every failure row of the matrix, validation rules, prompt framing, no key or Document text in logs, prices, the order of the steps, `finally`, the time budget, stale marking, the cap boundary at Oslo midnight incl. clock-change days), a test that only `features/generation` imports the admin client and only `lib/ai` imports the SDK, and an isolation test on dev with Claude mocked.

**What I (the student) did**
- Reviewed and approved the spec; decided to keep it whole, to add `ANTHROPIC_API_KEY` to `.env.local` myself, to give the Document its own page, and that the model finds Sections in the same call.

**Problems the AI hit and how they were solved**
- The SDK parses structured output when the stream ends and throws if the reply is not valid JSON, which hides `stop_reason` for refused or cut-off replies. The gateway keeps the last stream snapshot, so a refusal or `max_tokens` is still reported as such.
- Vitest fails with "failed to find the runner" when started from Git Bash (`C:` vs `c:` in the path on Windows); the tests run from PowerShell.

**Verification**
- Before the migration was applied, type checking and the build were run against a temporary, locally simulated types file (restored afterwards). The student then approved applying the migration to dev; types were regenerated from `supabase gen types`, and `tsc`, lint, build and all 351 tests (incl. the 14 generation isolation tests) pass. With the student's approval, one real Claude call ran on dev (3-page test PDF, job completed, one `ai_calls` row, about $0.0009).
- Review fixes: a second migration gives students column-level grants on `generation_jobs` (insert only the four settings/owner columns, update only status/reason/finish time) and lets `replace_material` write only for a `running` job; the SDK timeout and retries now follow the remaining function budget; failed calls log the tokens already spent; the cost row survives a Document deleted mid-call; a missing server key refuses the start; summaries take their `lang` from the job that wrote them; a stale job shows as interrupted; the page's form logic moved to a tested helper.

---

## 2026-11-13 — Story 2.2: Følge fremdriften, og prøve igjen når noe feiler

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → review).

**What the AI did**
- Added `GENERATION_STEPS` (today only `summaries`; labels for all five steps) and a pure `stepStates(job, now)` in `features/generation/steps.ts`, used by both the runner and the Document page: "ferdig", "pågår", "I kø" or "venter" per step, and a stale job (heartbeat older than 6 minutes) shown as failed with "tidsgrense – prøv igjen" (`REASON_STALE` now uses the same words as the runner's time limit).
- Turned the runner into a loop over the steps. Before each step it re-reads the job row (gone → logs `job_cancelled` and stops without writing), updates `heartbeat_at`, and fails the job with "tidsgrense – prøv igjen" if less than 90 s of the 300 s budget remain. Steps already in `steps_done` are skipped, so a retried job resumes where it stopped. Story 2.1's per-call guard stays.
- Added `retryGeneration(jobId)` (zod → user → notice → server config → the `retry_generation_job` RPC → runner in `after()`), with a Norwegian message for each refusal. The retry reuses the job row, so it never counts against the 20-per-day cap.
- Replaced the static status line with `JobProgress`, a client component that follows the job row through Supabase Realtime (no polling), refreshes the page when the job ends so the summaries appear, shows "Prøv igjen" on a failed or stale job, and announces finished steps once through a single polite `aria-live` region. Added the stock shadcn `sonner` toast (`sonner` pinned at 2.0.8) with "Du kan gå videre, vi jobber i bakgrunnen." after a start or retry.
- Wrote unit tests (step states and announcements, the per-step checks in the runner, the retry action's order of checks and messages) and extended the isolation test on dev (retry of failed and stale jobs on the same row with the job count unchanged; completed, fresh, older, not-ready and other users' jobs refused; Realtime delivers A's job update to A and nothing to B).

**What I (the student) did**
- Reviewed and approved the spec; chose Realtime over polling, 90 s instead of 60 s before a step, and one text ("tidsgrense – prøv igjen") for a stale job; approved applying the migration to dev.

**Problems the AI hit and how they were solved**
- `npx shadcn add sonner` stopped at an interactive React 19 peer-dependency prompt. `sonner` was installed with an exact version, and the stock `sonner.tsx` was taken unchanged from the shadcn registry (new-york style).
- An isolation test that set a Document back to `extracting` failed on the check constraint that allows `detected_language` only on ready Documents; the test now clears and restores it.

**Verification**
- `tsc`, `npm run lint`, `npm run build` and `npx vitest run` from PowerShell (26 files, 417 tests, incl. the retry and Realtime isolation tests on dev) pass. The browser checks (live steps, toast, leaving and coming back, "Prøv igjen", screen reader) are the student's.

---

## 2026-11-14 — Story 2.3: Nøkkelbegreper og flashcards

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → review).

**What the AI did**
- Moved the shared gateway logic (framing, effort `medium`, time-budget limits, failure mapping, one `ai_calls` row per attempt) from `lib/ai/summaries.ts` into `lib/ai/call.ts`, and added two calls on top of it: `generateKeyConcepts` (1–60 terms, each definition at most two sentences, counted without the abbreviations f.eks., bl.a., dvs., osv., ca., e.g., i.e.; duplicate terms dropped after normalising, the list ordered by lowest source page) and `generateFlashcards` (card count scaled by page count: 30 pages → 15–40, 3 pages → 5–10, 150 pages → 55–60). Both read the Document's page text, not the summaries, and fail the call on any rule broken, so nothing partial is saved.
- `GENERATION_STEPS` is now `summaries, key_concepts, flashcards`; `startGeneration` freezes it on the job as `planned_steps`, and the runner and the step list read `planned_steps` (canonical order), so an old job still shows only "Sammendrag". The runner writes `failure_code` with every failure (`time_budget` for both time-budget stops, `error` otherwise); stale marking writes `stale`.
- Gave each material kind its own page (`/sammendrag`, `/nokkelbegreper`, `/flashcards`) with a back link, page references on every item and `lang` from the job that wrote it; each finished step in the progress list has an "Åpne" link. Summaries left the Document page.
- Wrote unit tests (sentence counting, duplicates, order, card ranges, page ranges, failure mapping, the three-step runner, `failure_code` per stop, planned steps in the step list) and extended the isolation test on dev (three steps and rows for a new job, old-style job gets `{summaries}`, B cannot read A's concepts or cards, an unplanned kind is refused, a time-budget stop resumes without using a retry, a real failure counts). Every `runJob` in the isolation tests goes through a helper that mocks all three calls.

**What I (the student) did**
- Reviewed and approved the spec; decided one route per material kind, planned steps frozen on the job row, that a time-budget stop does not use up a retry, and no "continue a completed job"; approved applying the migration to dev.

**Problems the AI hit and how they were solved**
- The isolation test for the 3-retry limit found a NULL-logic gap in the new `retry_generation_job`: for a failed job with `failure_code` null (rows from before this story) at `retry_count = 3`, `not (… and failure_code = 'time_budget')` is NULL, so the AS103 check was skipped and the update hit the `retry_count` check constraint (23514), shown as the generic error instead of the limit text. Fixed by the follow-up migration `20261114130000_retry_time_budget_null_fix.sql` (`is not distinct from`), applied to dev after the student's approval.

**Verification**
- `tsc`, `npm run lint` and `npm run build` pass; after the fix migration `npx vitest run` from PowerShell passes all 503 tests (28 files). No real Claude calls. The browser checks are the student's.

---

## 2026-11-15 — Story 2.4: Generere quiz

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → review).

**What the AI did**
- Wrote the migration `20261115133737_quiz.sql` (new `questions` table with multiple-choice and short-answer items, a check that ties each type to its columns, `replace_material` extended with `quiz`) and the side fix `20261115134339_material_grants_hardening.sql` (the student role keeps only `select` on `summary_points`, `key_concepts`, `flashcards` and `ai_calls`).
- Added `generateQuiz` in `lib/ai/quiz.ts` on the shared gateway in `lib/ai/call.ts`, with the schema as a zod discriminated union in `lib/ai/schemas.ts`. After parsing, the call fails (nothing saved) unless the question count is within the page-count range (30 pages → 10–20, 3 pages → 5–10, 150 pages → 50–60), 55–85 % are multiple choice, every multiple-choice question has 4 non-empty, distinct options, `correct_option` 0–3 and an explanation, every short-answer question has a model answer, no two questions have the same text (case and whitespace ignored) and every page is within the Document. The rows sent to `replace_material` carry all eight keys, the other type's fields as `null`.
- `GENERATION_STEPS` is now `summaries, key_concepts, flashcards, quiz`; the runner runs `quiz` after `flashcards` the same way as the other steps. Quiz has no "Åpne" page yet.
- The Document page reads the flashcard and question counts (head counts; for `questions` only the `id` column) once a job that planned quiz has completed, and shows and announces "Ferdig! Du har N kort og M spørsmål klare."; while the counts are not known yet, and for older jobs, it keeps "Studiemateriellet er klart.".
- Wrote unit tests (`tests/unit/quiz.test.ts`: ranges, multiple-choice share, options, duplicates, pages, rows, prompt, failure mapping; quiz in the runner and in the step list) and extended the isolation test on dev (four steps and ten questions for a new job; `correct_option`, `explanation`, `model_answer` and `select *` refused to the student even on own rows; B cannot read A's questions; `replace_material` refuses quiz on a job that did not plan it and rows of the wrong shape; students cannot insert, update or delete on any material table or `ai_calls`). Every `runJob` in the isolation tests mocks all four calls.

**What I (the student) did**
- Reviewed and approved the spec; decided that the answer columns are closed to students now rather than in Story 3.2, and that quiz gets no viewing page in this story; approved applying both migrations to dev.

**Problems the AI hit and how they were solved**
- The Anthropic SDK turns the zod schema into a strict JSON schema in which `const`/`enum` only appear in a description, so the `type` value is not enforced by the API. The two shapes still differ by their required keys, and the SDK's zod parse rejects a wrong `type`, which the gateway maps to an invalid-output failure; the validation after parsing covers the rest.
- Two existing runner tests used `quiz` as the example of a step the code cannot run; they now use `grounding`.

**Verification**
- `tsc`, `npm run lint` and `npm run build` pass; `npx vitest run` from PowerShell passes all 563 tests (29 files) on dev. No real Claude calls. The browser checks and the five timed runs for NFR1/NFR10 are still to do.

---

## 2026-11-15 — Story 2.5: Kvalitetssjekk og verifiseringsmerker

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → review).

**What the AI did**
- Calibrated the grounding rule before the spec was frozen: ran the word-overlap check locally (read-only SELECTs, no Claude call) on the 108 items already on dev and reported the verified/unverified split at 0.5/0.6/0.7, with and without prefix stemming; question words were added to the stopword lists after four correct quiz questions were flagged only because of "hva".
- Added `groundItems` in `lib/ai/grounding.ts`: a pure, synchronous word-overlap comparison (no database, no network, no Claude call) with normalisation, nb/en stopword lists, prefix stemming, the 0.5 rule and the reason text in the Output Language (only page numbers). Also the language gate (`canGround`: a null or Norwegian `detected_language` counts as `nb`).
- `GENERATION_STEPS` now ends with `grounding`. The runner's new grounding step reads each kind's still-pending, unedited rows of the job (for questions only `id, question, source_pages`), writes the verdicts in batched updates that only match rows that are still pending and unedited, appends `grounding` to `steps_done` itself while the job is running, logs `grounding_flagged_share` (ids and counts only) and uses its own 5 s time guard instead of the 90 s one. A job whose Output Language differs from the Document's language skips grounding; its items stay pending.
- New module `features/material`: the badge-state rule (decision 6: "Ikke sjekket" shows "Redigert før sjekken ble ferdig." only for an edited item), `VerificationBadge` and `UnverifiedReason` with the DESIGN.md tokens, used by the summary, key-concept and flashcard lists (summary points and key concepts got a bordered card per item). The Document page reads the job's unverified count and shows/announces one combined sentence, e.g. "Ferdig! Du har 30 kort og 12 spørsmål klare. 3 ikke verifisert.", and refreshes when `grounding` enters `steps_done`.
- Wrote unit tests (`grounding.test.ts`, `badge-state.test.ts`, grounding in the runner and the step list) and extended the isolation test on dev (all four kinds grounded for a same-language job; a language-mismatched job's items stay pending; an edited row is never overwritten after a time-budget stop and "Prøv igjen"; B cannot read A's verification fields). No migration.

**What I (the student) did**
- Decided the six design decisions in the spec (grounding is not a Claude call, quiz grounding uses only the question text, live badge refresh only on the Document page, the language gate, prefix stemming, the "Ikke sjekket" rule) and approved the calibrated 0.5 threshold.

**Problems the AI hit and how they were solved**
- `tailwind.config.ts` did not scan `features/**`, so classes used only in feature components (such as the new badge colours and the amber left border) would not be generated; `features/**` was added to `content`.
- Refreshing the Document page only once (at `grounding`) would have kept the settings form hidden after the job completed, because only the end refresh renders the ended job; the page therefore refreshes once at `grounding` and once at the job's end (one refresh when both arrive together).

**Verification**
- `tsc`, `npm run lint` and `npm run build` pass; `npx vitest run` from PowerShell passes all 620 tests (31 files) on dev. No real Claude calls. The browser checks are the student's.
