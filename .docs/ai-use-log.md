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

---

## Note on the entries below

The entries from Story 2.6 onwards were not written as the work happened, unlike the ones above. They were reconstructed on 2026-12-07 from the existing spec documentation for each delivery (triage logs, implementation notes, verification sections), not written from memory. This gap in the logging routine itself is discussed in the reflection report.

Sources per entry: the spec file in `.docs/implementation-artifacts/` named at the top of each entry; for deliveries without a spec, the commit message and `deferred-work.md`. Where a source does not state something, the entry says so instead of filling it in.

---

## 2026-11-16 — Story 2.6: Åpne kildesiden

*Source: `spec-2-6-apne-kildesiden.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → review).

**What the AI did**
- Before the spec was frozen, ran an empirical spike in headless Edge to prove that react-pdf works with Turbopack. Based on the spike, pinned `react-resizable-panels` 2.1.9 and `@radix-ui/react-dialog` 1.3.1 to exact versions.
- The dev agent built the source view: `features/documents/source-url.ts` (signed Storage URL), `source-view-actions.ts` and the view itself. On desktop it is a split view; on mobile it is a Sheet. It also has "Vis som tekst" and "Åpne i ny fane". Text documents are always shown from `document_pages`. In this story, the source view is only on the three material list pages; quiz comes later.
- No migration, no new Storage policy and no Claude calls.

**What I (the student) did**
- Decided that "Vis som tekst" resets for each page.
- Decided that the desktop split view shows only the clicked item.
- Decided to add jsdom and Testing Library to the test setup.
- In review, set the TTL of the signed URL to 300 s.
- Accepted that the full PDF is downloaded every time; see Problems.

**Problems the AI hit and how they were solved**
- Range requests could not be used: Supabase Storage does not expose `Accept-Ranges`, so the whole PDF is downloaded each time. Logged in `deferred-work.md`.
- Review patch E4 set `PDF_OPTIONS = { disableAutoFetch: true, disableStream: true }`. Finding B2 was rejected.
- The view later failed on an Android phone. That was fixed on 2026-12-01 (separate entry below).

**Verification**
- The spec's Verification section is an unticked manual checklist. Test counts and the prod check for this delivery are **not recorded in the spec** (uncertain).
- The Review Triage Log has about 30 rows (not counted exactly).

---

## 2026-11-16 — Story 3.1: Repetere flashcards

*Source: `spec-3-1-repetere-flashcards.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → review).

**What the AI did**
- The orchestrator wrote the migration `20261116194236_flashcard_marks.sql`. Students may only insert the columns `(flashcard_id, user_id, mark)`. Verified on dev with temporary test students.
- The dev agent built `features/review/`:
  - `queue.ts`: a missed card comes back after `MISS_GAP = 5` cards;
  - `mark-actions.ts`: `markFlashcard`, an upsert;
  - `queries.ts`, `load-review.ts`, `messages.ts` and `review-session.tsx`;
  - the route `app/documents/[documentId]/repetisjon/page.tsx`.

**What I (the student) did**
- Made the product decisions in the spec. Five are marked as the student's; this entry does not list them one by one.

**Problems the AI hit and how they were solved**
- When the session had expired, the proxy answered with a 307 redirect, and the Server Action broke. The review patch added `failureKindOf`:
  - "Last siden på nytt" leads to a full reload;
  - "Logg inn på nytt" is shown when the session has expired.
- A later bug in this review screen (an old, finished session shown again) was found during Story 5.4 and fixed on 2026-11-30 (separate entry below).

**Verification**
- Review Triage Log: 23 rows. 14 patched, 1 deferred, 5 rejected. Pass 1 (2026-11-16) had no high-severity findings.
- The spec's Verification section only holds the placeholder "manuell sjekkliste skrives etter implementasjon". Test counts and the prod check are **not recorded in the spec** (uncertain).

---

## 2026-11-19 — Story 3.2: Ta quiz med flervalgsspørsmål

*Source: `spec-3-2-ta-quiz-med-flervalgssporsmal.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → three-reviewer review → patch).

**What the AI did**
- Before implementation (2026-11-18), applied the migration `20261118171725_quiz_attempts.sql` to dev and regenerated the types.
- Proved the migration with a temporary test file and two real test users: 23/23 green. The file covered:
  - verdict and answer key (the key is only in the RPC reply);
  - finishing an attempt;
  - error codes and idempotency;
  - a lock race;
  - `weak_points`;
  - cross-user and anon access;
  - cascades.
- The dev agent built tasks 2–12. It added `components/ui/radio-group.tsx` via `shadcn@2.10.0`, with `@radix-ui/react-radio-group` pinned to 1.5.1. Keys 1–4 choose an option.
- After review, the AI ran the patch round (2026-11-19).

**What I (the student) did**
- Reversed one of the dev agent's interpretations. "Neste" now sits at the bottom of the feedback, after the source chip, in UX-DR14's order.
- Accepted one known deviation and deferred it as low-priority polish:
  - When the student clicks "Svar" again while a timed-out call is still hanging, the screen can show "Noe gikk galt" even though the answer is then saved.
  - It never loses or duplicates data.
- Verified live in prod.

**Problems the AI hit and how they were solved**
- V1 (test gap, not a bug): there was no test of user B calling the RPC with A's attempt on an already-answered question. Added an isolation test: `P0002`, no answer key leaked.
- B2/V2: concurrent answers with *different* options were not tested. Added 10 rounds of `Promise.all`: exactly one row is saved.
- V3: the race test did not prove the transactions overlapped. Strengthened.
- No access-control defect was found.

**Verification**
- Automated: 54 files / 1000 tests green; `tsc` 0, lint 0, `npm run build` green.
- Browser smoke test (headless Edge, prod build against dev): 52/52, plus a targeted check after the patch round.
- Triage: 17 rows. 14 patched, 3 decided by the student.
- Prod: migration pushed after a dry-run (19/19); merge `fa5c8de` deployed. The student verified it live in prod.

---

## 2026-11-20 — Story 3.3: Kortsvar med tilbakemelding fra AI

*Source: `spec-3-3-kortsvar-med-tilbakemelding-fra-ai.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → three-reviewer review → patch).

**What the AI did**
- Migration `20261119162954_short_answer_feedback.sql` with two internal helpers, `quiz_attempt_finish` and `short_answer_result`. Proved on dev with two temporary users: 14/14 groups.
- Built the short-answer feedback:
  - `lib/ai/feedback.ts`: `evaluateShortAnswer`, with `effort: "low"`, a 15 s timeout and no retry;
  - `features/quiz/cap.ts`: `DAILY_FEEDBACK_CAP = 200`, `ANSWER_MAX_LENGTH = 4000`;
  - the short-answer and skip actions;
  - `lib/time.ts`;
  - a shadcn `textarea`.

**What I (the student) did**
- Made the product decisions in the spec. Four are marked as the student's.
- Verified the delivery live in prod, including all three verdicts.
- Confirmed that a refresh after the last answer correctly shows the attempt as finished (I/O 23), not a bug.

**Problems the AI hit and how they were solved**
- E1/B2: the cap of 200 could be exceeded by parallel calls, because the count was taken before the call and the row was written after Claude answered.
  - Fix: the `ai_calls` row is now reserved *before* the call.
  - If the reservation goes over the cap, the row is deleted and no Claude call is made.
- B1: the cost per feedback could be inflated, because the whole source text was sent. The source text is now truncated.
- B3/E3/V6: variants of the closing tag got through the escaping. The escaping was extended.
- V5: "no instruction in the answer is followed" had never been tried against a real model. The AI ran 3 real Claude calls with injection text; all three were graded `incorrect` and no instruction was followed.

**Verification**
- Automated: 59 files / 1179 tests green; `tsc` 0, lint 0, build green.
- Browser smoke test with real Claude: 35/35. After the patch round, a targeted check: 14/14. It covered calls 199 and 200 graded normally and call 201 refused without a Claude call.
- Triage: 14 rows in Pass 1, all fixed or verified in Pass 2. No access-control defect.
- Prod: migration after a dry-run (20/20); merge `f71387a` deployed. The student verified it live.

---

## 2026-11-24 — Story 3.4: Se svake punkter i kurset

*Source: `spec-3-4-se-svake-punkter-i-kurset.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → three-reviewer review → patch).

**What the AI did**
- Migration `20261123162137_weak_point_detail.sql`. Proved on dev with two temporary users: 9/9. The checks covered:
  - two documents with the same `file_name` are kept apart;
  - user B sees nothing;
  - nested answer-key columns give `42501`.
- Built `features/weak-points`: the select string as the constant `WEAK_POINTS_SELECT`, the grouping and sorting functions, the detail action, the list and the detail Sheet.
- `SourceViewControls` got `close()`, so that the list can close a group's source view.
- Added the Playwright end-to-end test of the core loop (PD-2 / NFR12) with a fake Anthropic server.

**What I (the student) did**
- Verified live in prod. The number of weak points in one course fell correctly from 10 to 7 after three right answers.
- Finding E6 was accepted as a known limitation, like 3.2's E1/V5. The spec does not say explicitly who accepted it (assumed: the student).

**Problems the AI hit and how they were solved**
- B1 = E1 = V3: the end-to-end test had no guard against prod. Pointed at prod, it would have created users and rows there. A guard was added in the patch round.
- B2 = E2: two groups' source views could be open at the same time. Opening one now closes the others.
- B3: the desktop source view did not use the full width. The page now hides the rest of the content.
- B4: the source text got `lang=""`, and the student's answer had no `lang`. Both were fixed.
- The smoke test came out 16/17. The one failure was the smoke script's own regex, not the app.

**Verification**
- Automated: 67 files / 1286 tests green; `tsc` 0, lint 0. E2E 1/1 against dev.
- Review: 22 findings, all fixed except E6 (accepted) and V1 (covered by the Verification section).
- Prod: migration after a dry-run (21/21); merge `97bd2e8` deployed. The student verified it live.

---

## 2026-11-25 — Story 4.1 + 4.2: Redigere og slette studiemateriell

*Source: `spec-4-redigere-og-slette-studiemateriell.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → three-reviewer review → patch).

**What the AI did**
- Added an exception line to AD-9 in `ARCHITECTURE-SPINE.md`: `question_edit_detail` is the only place the answer key is read before an answer, and only for unanswered questions.
- Migration `20261125115808_material_edit.sql`:
  - each edit RPC locks its row before validating;
  - an advisory lock per document prevents duplicate texts.
  - Proved on dev: 13/13.
- Built `features/material/edit-actions.ts` and `delete-actions.ts` (user session only, zod on input and output), the messages and the edit dialog.

**What I (the student) did**
- Made the decisions before v1. Three are marked as the student's.
- After implementation, decided two things:
  - "Redigert av deg" is hidden when the badge already says "Redigert før sjekken ble ferdig.";
  - the pinned copy in the source view gets no edit or delete buttons.
- Verified in a real browser against prod with a real document (summary, key concept, flashcard, question, and deleting an answered question).

**Problems the AI hit and how they were solved**
- B2/E5/V2/V8: the whitespace normalisation in the SQL helpers differed from JavaScript's `\s`.
  - The helpers were rewritten with the explicit JS class.
  - The migration was re-applied on dev with `migration repair`.
  - A differential test proved them identical: 35/35.
- E3: the locked state after `55000` worked in jsdom but not in the browser. `EditDialog` got a `locked` state.
- The first full `npm test` after the patch round had 3 red tests. The cause was Supabase's sign-up rate limit, not the code; a re-run was green.

**Verification**
- Automated: 73 files / 1462 tests green; `tsc` 0, lint 0, e2e 1/1.
- Browser against dev: smoke test 26/26, plus a targeted check after the patch round.
- Review: 27 findings, none in access control.
- Prod: migration (22/22); merge `3506d99` deployed; the student verified it.

---

## 2026-11-26 — Story 5.1: Regenerere ett materiell

*Source: `spec-5-1-regenerere-ett-materiell.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → three-reviewer review → patch).

**What the AI did**
- Migration `20261125182351_regenerate_material.sql`.
  - The existing RPC bodies were copied by a script. The script only inserts `edited_at` and the `AS104` guards, and it stops if a pattern does not occur exactly as many times as expected.
  - Proved on dev: 10/10, including race proofs.
- Refactored `start.ts` so that a full generation and the new `regenerateMaterialWith` share one core.
- Patch round:
  - a retry limit of 5 for edit conflicts (`AS106`);
  - permanent race tests.

**What I (the student) did**
- Made the decisions before v1 and decisions S1–S5 after v1.
- Before the commit, approved two corrections:
  - a wrong comment in the migration;
  - the "1 element / N elementer" pluralisation.
- Verified in prod. This included the type picker, regeneration without a dialog and the edit-conflict dialog.

**Problems the AI hit and how they were solved**
- V1: the race guarantees were only proven in a deleted one-off test. Permanent isolation tests were added (8 `Promise.all` rounds each).
- A migration comment wrongly said there was no select grant. Only the comment was changed.
- Back-to-back runs hit Supabase's sign-up rate limit. This was logged in `deferred-work.md` as test infrastructure; a run after an 8-minute pause was green.

**Verification**
- Automated: 78 files / 1617 tests green; `tsc` 0, lint 0, e2e 1/1.
- Browser against dev, with a fake Anthropic server (no real Claude): 11/11, then 6/6 after the patch round.
- Review: 20 findings, none high.
- Prod: migration (23/23); a read check afterwards; merge `d2e7c2c` deployed; the student verified it.

---

## 2026-11-27 — Story 5.2: Quiz med bare svake punkter

*Source: `spec-5-2-quiz-med-bare-svake-punkter.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → three-reviewer review → patch).

**What the AI did**
- Clarified AD-9: `quiz_attempt_questions` stores a snapshot of which questions an attempt started with, not the weak points themselves.
- Migration `20261126163643_weak_points_quiz.sql`, applied to dev only. The answer RPCs were copied by a script that only changes the document filter.
- Built `startWeakPointsQuiz(courseId)` (user session only) and its error messages, for example `AS201` → "Du har ingen svake punkter i dette kurset akkurat nå."

**What I (the student) did**
- Made the decisions before v1 and P1 after v1.
- Made decisions H1–H5 in the patch round.
- Verified in prod and documented it with their own screenshots.

**Problems the AI hit and how they were solved**
- H1 (B2 = E1 = V3): `start_weak_points_quiz` could create an attempt with 0 questions. It now raises `AS201` when the insert added no rows, so the whole call rolls back.
- B4: the migration header claimed the bodies were "copied verbatim". It now lists exactly what was changed.

**Verification**
- Automated: 84 files / 1721 tests green; `tsc` 0, lint 0, e2e 1/1.
- Browser against dev: 11/11.
- Review: 24 findings, none high.
- Prod: migration (24/24). Read-only checks showed all seven functions identical to the file and the expected grants. Merge `182fd06` deployed; the student verified it.

---

## 2026-11-27 — Story 5.3: Quizhistorikk

*Source: `spec-5-3-quizhistorikk.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → three-reviewer review → patch).

**What the AI did**
- Before implementation, ran the two planned queries against dev as a student (RLS): 12/12. The checks covered:
  - the list, newest first;
  - the "previous attempt" filter, including two attempts with exactly the same `finished_at`;
  - another student seeing nothing.
- Built "Tidligere quizer" on the course page, and the trend "Svake punkter: X → Y" on the course page and on the score screen. No migration.

**What I (the student) did**
- Made the decisions before v1. Two are marked as the student's.
- Verified in prod: course pages in several states, the order on the score screen, a new start with a new attempt id, and that the history updates.

**Problems the AI hit and how they were solved**
- The spec asked for the pre-check in transactions that are rolled back. Each PostgREST call is its own transaction, so the AI used two temporary users from the admin API instead and deleted them afterwards: 0 left.
- The Review Triage Log has 18 rows in Pass 1. They are not summarised one by one here; see the spec.

**Verification**
- Automated: 88 files / 1822 tests green; `tsc` 0, lint 0, e2e 1/1.
- Browser against dev after the patch round: 14/14.
- Prod: merge `7cf6743` deployed, no migration; the student verified it.

---

## 2026-11-30 — Story 5.4: Repetisjon for et helt kurs

*Source: `spec-5-4-repetisjon-for-et-helt-kurs.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → three-reviewer review → patch).

**What the AI did**
- Wrote v1 of the spec from FR-20/FR-21, Story 3.1's `features/review`, `flashcard_marks` and the course routes from 5.2. Then did its own correctness pass (v2).
- Ran a pre-check against dev: 12/12.
- Built the course review `/courses/[courseId]/repetisjon`:
  - cards grouped per document;
  - one counter over the whole course;
  - marks shared with the document review;
  - a source chip that follows each card's document.
- No migration.

**What I (the student) did**
- Made decisions 1–15 and approved and froze v2.
- Ran the 9-point manual checklist in prod. The first test of shared marks was read wrongly. The student re-ran it with the right method (mark wrong, exit at once, check the other view), and the prod timestamps confirmed what had happened.

**Problems the AI hit and how they were solved**
- During the prod check, a bug was found that also affected Story 3.1's review: after a finished round, a new review showed the old empty session. It was fixed the same day (separate entry below).

**Verification**
- Automated: the notes record 76 files / 1533, later 1544, tests green. The final count after the patch round is **not extracted here** (uncertain).
- Review: 14 rows in the Review Triage Log.
- Prod: merge `9ea6bfe` and fix `b8aaa72`; all 9 checklist points confirmed by the student.

---

## 2026-11-30 — Fix: fresh review session after a finished round (cacheComponents)

*Source: commit `9655de9` (merge `b8aaa72`) and the implementation notes in specs 3.1 and 5.4. No spec of its own.*

**Tool:** Claude Code (Claude Opus 5.5). Bugfix outside the story workflow.

**What the AI did**
- Found the root cause. With `cacheComponents`, Next.js keeps up to 3 visited routes hidden in React `<Activity>` with their client state. After a finished round:
  - "Start repetisjon" (a push to the same URL) showed the old empty queue;
  - "Avslutt repetisjon" did nothing.
- The fix in `features/review/review-session.tsx`:
  - `ReviewSession` is keyed on `useRouter().bfcacheId`, so a fresh navigation builds a fresh queue while back/forward keeps the session;
  - the exit guard is reset when the page is hidden.
- New test `tests/unit/review-session-fresh.test.tsx`. 4 of 7 cases fail without the fix.

**What I (the student) did**
- Found the symptom during the Story 5.4 prod check. Verified the fix in prod as part of 5.4's checklist.

**Problems the AI hit and how they were solved**
- The bug had been in the document review since 2026-11-16 (Story 3.1), so it was not a regression from 5.4. Both specs got a note; their frozen sections were left unchanged.

**Verification**
- The unit test above. The full-suite result for this commit is **not recorded in the commit message** (uncertain).
- Prod: covered by the 5.4 checklist.

---

## 2026-12-01 — Story 5.5: Fungerer på mobilbredde

*Source: `spec-5-5-fungerer-pa-mobilbredde.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → three-reviewer review → patch).

**What the AI did**
- Wrote the spec (v1 → v2). The rest of the app follows Tailwind's mobile-first breakpoints, with a 360 px baseline.
- Added `tests/e2e/mobile-layout.spec.ts`, and Firefox and WebKit as their own Playwright projects next to Chromium (Edge).
- H1: the login and sign-up forms are now uncontrolled and read their values with `FormData`. This handles values that are filled in before hydration, such as AutoFill.

**What I (the student) did**
- Chose a separate Playwright mobile test (decision 4) and Firefox + WebKit (decision 7, option A).
- Decided H3 (option a).
- Verified on a real iPhone (Safari) and a real Android phone (Samsung Galaxy A20e, Chrome 138). The checks covered:
  - login with AutoFill, sign-up, new course;
  - upload, generation, quiz and review;
  - pinch-to-zoom and long names;
  - the PDF source view.

**Problems the AI hit and how they were solved**
- WebKit in Playwright is not Safari, so a green WebKit run does not replace a check in real Safari. The spec states this as a limit.
- One full test run had 12 files with timeouts against dev. They were transient; a re-run after a pause was green.
- The source view failed on the Android phone. That was not a regression from 5.5 and was fixed separately (next entry).

**Verification**
- Automated: `tsc` 0, lint 0; `npm test` 99 files / 1921 tests green.
- E2E in chromium, firefox and webkit: 10 green, 2 skipped on purpose.
- The frozen block's checksum was unchanged. The secrets scan found only two fake test passwords.
- Prod: merge `2c886df`, no migration. Prod `/auth/login` returned 200 with the expected viewport meta.

---

## 2026-12-01 — Fix: source view works in Chrome 138 (pdf.js polyfills)

*Source: commit `85bc280` (merge `e5f8c5b`) and the addendum to Decision 2 in spec 2.6's implementation notes. No spec of its own.*

**Tool:** Claude Code (Claude Opus 5.5). Bugfix outside the story workflow.

**What the AI did**
- Diagnosed the failure: `pdfjs-dist` 6.3.289 calls recent JavaScript APIs without checking that they exist (`Uint8Array.prototype.toHex`, `Map.prototype.getOrInsertComputed`). On Chrome 138 they are missing, and the course page's error boundary replaced the whole page.
- Added guarded polyfills in `features/material/pdfjs-polyfills.ts`. They are installed only when the API is missing.
- Added our own worker entry, `features/material/pdf-worker.ts`, which loads the polyfills first.
- Added a `PdfErrorBoundary`, so that any PDF error becomes the source view's own error state ("Vi fikk ikke vist siden." with "Prøv igjen" and "Vis som tekst").

**What I (the student) did**
- Found the failure on their Samsung Galaxy A20e during the Story 5.5 prod check, and reported it.

**Problems the AI hit and how they were solved**
- The worker has its own scope, so polyfills in the page do not reach it. That is why the worker needs its own entry point.

**Verification**
- Tests:
  - polyfill behaviour;
  - pdf.js in Node *without* the APIs (fails like the phone) and *with* them (loads);
  - the error-boundary tests;
  - the mobile-layout e2e test also checks the text layer and that there are no page errors.
- The final prod check on the phone is listed in spec 5.5 as fixed. A separate note of a re-test on the phone was **not found** (uncertain).

---

## 2026-12-02 — Story 6.1 + 6.2: Spør dokumentet

*Source: `spec-6-spor-dokumentet.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → three-reviewer review → patch).

**What the AI did**
- The orchestrator wrote v1 after collecting the facts and settling architecture decisions 1–13. Among them:
  - the history is sent with every call from 6.1;
  - the answer is always in the document's detected language;
  - no admin client in `features/qa`; `ai_calls` is written through two `security definer` functions bound to `auth.uid()`;
  - a separate route `/documents/[documentId]/spor-dokumentet`.
- Built the Q&A. The call uses `QA_TIMEOUT_MS = 30_000`, no retry and `effort: "low"`, with prompt caching of the document.
- Measured 4 real Claude calls on dev (`claude-haiku-5-5`) on 30- and 150-page synthetic documents.
  - All four calls took 1.7–2.0 s and found the source page.
  - The cache was written by the first question and read by the follow-up.

**What I (the student) did**
- Approved and froze v2.
- Verified in prod with screenshots: an answer with source and the "Verifisert" badge, follow-up questions, and the answer language.
- Accepted one observation as a minor quality weakness: the meta-question "er dette dokumentet på norsk" got an answer that began with a wrong "Yes".

**Problems the AI hit and how they were solved**
- The Review Triage Log has 28 rows. They are not summarised one by one here; see the spec.

**Verification**
- Automated: `tsc` and lint clean; `npm test` 107 files / 2032 tests green.
- E2E in three engines: 11 green, 2 skipped on purpose.
- The frozen block's checksum was unchanged, and 0 test users were left on dev.
- The secrets scan before commit `3131c59` was clean.

---

## 2026-12-02 — Story 7.1: Slette kontoen min

*Source: `spec-7-1-slette-kontoen-min.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → three-reviewer review → patch).

**What the AI did**
- Built account deletion: "Slett kontoen" in `components/app-header.tsx` opens an `AlertDialog`. The student must type their e-mail address to confirm.
- Afterwards, the rows (by cascade) and the Storage prefix are deleted, a toast is shown, and the user is sent to `/auth/login`.
- No migration: the cascade and the Storage policies already existed.
- Wrote an e2e test of the flow and an isolation test. The isolation test checks:
  - all 15 tables and Storage are empty for user A;
  - user B cannot delete A's account;
  - `getUserById` returns 404 and login is refused.

**What I (the student) did**
- Decided where the button goes (1), what happens after deletion (2), how a partial failure is handled (3), and that the e-mail address is shown in the dialog (7).
- Verified in prod with a separate test account.

**Problems the AI hit and how they were solved**
- The known, accepted limits are in `deferred-work.md`: partial failure, other devices staying signed in until `jwt_expiry`, an upload during the deletion, and the Storage limits.
- The confirm button is deliberately not greyed out, only `aria-disabled` (U4, H4).

**Verification**
- Automated: `tsc` and lint clean; `npm test` 110 files / 2081 tests green.
- E2E: 14 green, 2 skipped on purpose; the dialog was measured at 360 px.
- 8 rows in the Review Triage Log.
- The secrets scan before commit `3b9a583` was clean.
- No deviations were seen in prod.

---

## 2026-12-02 — Story 7.2: Bedre tilgjengelighet

*Source: `spec-7-2-bedre-tilgjengelighet.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → three-reviewer review → patch).

**What the AI did**
- Fixed contrast where `bg-muted` is the background for muted text (the Q&A bubble and the quiz feedback) and on the toast's cancel button.
- Gave links the same 1 px focus ring as buttons.
- Added a permanent axe test in Chromium.

**What I (the student) did**
- Made decisions 1–6:
  - contrast is fixed locally only;
  - no skip link (landmarks and headings cover WCAG 2.4.1);
  - the student runs the screen-reader checklist themselves;
  - axe runs in Chromium only;
  - what the axe test fails on;
  - links get the focus ring.
- Checked prod visually on 2026-12-03.
- Ran the screen-reader checklist with NVDA on Windows and VoiceOver on iPhone. All recorded points were OK; for example, NVDA reads "Riktig"/"Feil" when the answer arrives.

**Problems the AI hit and how they were solved**
- The Review Triage Log has 25 rows over three passes. They are not summarised one by one here; see the spec.

**Verification**
- `tsc` and lint clean.
- `npm test`: 2098 of 2099 passed in the combined run. The one failure was a timeout flake, and that file is green on its own.
- E2E: 25 green, 2 skipped on purpose. axe: 11/11 in Chromium. 0 test users left on dev.

---

## 2026-12-03 — Story 7.3: Kostnads- og kvalitetsoversikt per generering

*Source: `spec-7-3-kostnads-og-kvalitetsoversikt-per-generering.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → three-reviewer review → patch).

**What the AI did**
- Migration `20261203120000_generation_job_quality.sql`: two nullable quality columns on the job row and a view with `security_invoker=true`.
- A small change in the runner, so that it stores the quality numbers.
- A standalone Node script, `scripts/generation-job-report.mjs`. The developer runs it from the terminal; it is always `read_only: true` and takes an explicit project argument.

**What I (the student) did**
- Decision 1: store the share of unverified items on the job row. This came after the AI found a mismatch between the architecture and the code.
- Decisions 2–4: a view plus a script; per Generation Job only; the script can be pointed at dev or prod.
- Gave an explicit yes to running the report read-only against prod. Judged the story verified in prod.

**Problems the AI hit and how they were solved**
- The first combined test run hit Supabase's sign-up rate limit. 6 test users were deleted from dev, and a re-run 25 minutes later was fully green.

**Verification**
- `tsc` and lint clean; `npm test` (with build) 2139 of 2139 green.
- Review: 23 rows in the Review Triage Log.
- The secrets scan before commit `2464bd3` had 0 hits on real values.
- Prod:
  - migration after a dry-run; read-only catalogue check: `anon` and `authenticated` have no access;
  - merge `6cfcc32`;
  - the report against prod showed 18 jobs, 0.071977 USD in total. All jobs predate the migration and correctly show "–".

---

## 2026-12-03 — Klargjøring for innlevering

*Source: commits `b5b763d` and `b477f90`. No spec.*

**Tool:** Claude Code (Claude Opus 5.5).

**What the AI did**
- `b5b763d`:
  - a README with setup and run instructions;
  - a template for environment variables in `.env.example`;
  - the epic status corrected in sprint-status;
  - known issues cleaned up in `deferred-work.md` (#15 replaced, #19 resolved by Story 3.2);
  - the re-measurement of NFR1/NFR10 documented in spec 2.4.
- `b477f90`: recorded two accepted limits in `deferred-work.md`:
  - key concepts fail with `invalid_output` on 150-page documents (not diagnosed);
  - large documents break NFR1/NFR10 because of Haiku's long-context price over 100k tokens.

**What I (the student) did**
- Not recorded in the commit messages (uncertain). Assumed: reviewed and approved the documentation before the commits.

**Problems the AI hit and how they were solved**
- Not recorded.

**Verification**
- Documentation only; no code changed. The commits do not record a test run.

---

## 2026-12-04 — Fix 2.1: reparer sammendrag i stedet for å forkaste (#16, #49)

*Source: `spec-fix-2-1-reparer-sammendrag.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → three-reviewer review → patch → acceptance test).

**What the AI did**
- Diagnosed why `validateSummaries` rejected the whole output when any single rule was broken:
  - #16: a short section had 2 points, below the minimum of 3;
  - #49: several headings on one page became overlapping sections.
- On the text-rich 30-page document, 4 of 5 runs failed (re-measurement 2026-12-03).
- The dev agent implemented "repair instead of reject" (repair rules 1–9). Each repair is logged as a content-free reason code (`summaries_repaired`). The output is rejected only when no section survives.
- The orchestrator ran the acceptance test: 5 real generations on dev.

**What I (the student, as product owner) did**
- Chose approach (c), repair, over prompt-only (a) and merging sections (b).
- Lowered the points floor to 1.
- Accepted that this changes Story 2.1's rule and AD-8 for summaries only.
- Approved the 5 real runs in the assignment.
- Verified in prod on 2026-12-06 with a real course PDF.

**Problems the AI hit and how they were solved**
- VG1: the e2e fixture guard no longer caught drift, because a broken fixture would now be repaired silently. Patched.
- BH1: `deferred-work.md` said "fixed" before the acceptance run. Patched.
- The full suite had flakes against the dev database (statement timeouts, the sign-up rate limit). A re-run of the 4 affected files passed 95/95, and 2 leftover test users were deleted.
- Observation, not a failure: the jobs had 28–30 summary points, against 63 in the one successful run before the fix. The cause is unclear.

**Verification**
- `tsc` 0, lint 0; e2e 25 green, 2 skipped.
- Acceptance: **5 of 5** runs had no `invalid_output`, against 1 of 5 before the fix.
  - Median 67.5 s.
  - About 0.02 USD per document.
  - One run needed repairs and would have failed under the old rules.
- Triage: 27 rows, by my count 10 patch and 17 reject (counted from the Route column, so uncertain).
- Prod: merge `56bf857` deployed, no migration.

---

## 2026-12-06 — Fix 2.4: bland svaralternativene

*Source: `spec-fix-2-4-blande-svaralternativer.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → three-reviewer review → patch → acceptance test).

**What the AI did**
- Found that the code never changed the order of the options, so Claude alone decided where the right answer went.
  - On dev (read-only), the correct option was at positions 0/1/2/3 = 6/5/0/1 out of 12.
  - The student had seen the same pattern in prod.
- The fix:
  - after `validateQuiz`, each multiple-choice question's options are shuffled (Fisher–Yates) and `correct_option` follows the right text;
  - two prompt rules stop option text from depending on its position.
- Only new generations are affected.
- Ran the acceptance runs on dev. After the merge, also ran a read-only bias check in prod.

**What I (the student, as product owner) did**
- Decided to fix it now as a small bugfix story.
- Approved the real runs, the commit and the push.

**Problems the AI hit and how they were solved**
- Review: 29 findings over 2 passes (see the spec's triage log).
- One acceptance run left a job stuck in "running" with its events muted. A replacement run with event logging was done, and the case is logged in `deferred-work.md` as low priority.

**Verification**
- Acceptance on dev:
  - Claude's raw positions were 12/12/12/1, χ² 9.81;
  - the stored positions after shuffling were 11/11/9/6, χ² 1.81.
- Prod, read-only:
  - before the fix: 49/19/10/2, χ² 63.3 (n = 80);
  - after the fix: 3/2/3/8, χ² 5.50 (n = 16, a small sample);
  - no code defect found.
- Commits: feature `aa048b6`, merge `2081c97`, closure `03fb398`.

---

## 2026-12-06 — Polering, runde 1: fire små rettelser fra deferred-work

*Source: commit `2d3d56c` (merge `3665253`) and `deferred-work.md`. No spec.*

**Tool:** Claude Code (Claude Opus 5.5).

**What the AI did**
- Listed cheap polish candidates from `deferred-work.md`.
- Implemented candidates 1–4:
  - a fixed prod URL in `metadataBase` (`VERCEL_PROJECT_PRODUCTION_URL` in prod, `VERCEL_URL` as fallback);
  - the anon read test for profiles now requires `42501` and no longer accepts an empty result;
  - the hover style on the red status badge was removed (it gave 4.00:1 contrast on hover), with a test pinning it;
  - the contrast guard now also stops `text-destructive-text` on `bg-muted`.
- Marked the four entries as resolved in `deferred-work.md`.

**What I (the student) did**
- Set the selection criteria: cosmetic or isolated, under 1 h, not deliberately kept, and no product decision.
- Chose candidates 1–4.
- Gave the explicit "ja" before the commit and push.

**Problems the AI hit and how they were solved**
- None recorded beyond the known test flakes.

**Verification**
- Full verification (`tsc`, lint, `npm test`, e2e) before the commit.
- The secrets scan was run as its own step. The exact test counts are **not recorded in the commit message** (uncertain).

---

## 2026-12-06 — Polering, runde 2: vurderingsord i tilbakemeldingen og mobilfokus

*Source: commit `fa642d6` (merge `5f438cf`) and `deferred-work.md`. No spec.*

**Tool:** Claude Code (Claude Opus 5.5).

**What the AI did**
- `lib/ai/feedback.ts`: the prompt now forbids the feedback from opening with a verdict word in any language, with examples.
- Added `isSourceViewOpen()` in `features/material/source-view-context.ts`. `features/qa/components/qa-session.tsx` uses it to skip moving focus while the mobile source panel (Sheet) is open.
- Tests:
  - a prompt assertion in `tests/unit/ai-feedback.test.ts`;
  - a mobile focus test in `tests/e2e/qa.spec.ts`. It is red on the old code and green now in Edge, Firefox and WebKit.

**What I (the student) did**
- Approved 2–3 real Claude calls (about NOK 0.1) as a check run.
- Gave the explicit "ja" and the commit message.

**Problems the AI hit and how they were solved**
- Playwright role queries do not work behind the modal Sheet, because the page behind it is `aria-hidden`. The test uses the CSS locator `main:visible [data-qa-answer]`.
- The new mobile test had a hydration race in WebKit. The test now waits for `networkidle` after opening the Q&A.
- The existing WebKit Q&A test failed once as a flake. It passed 3/3 both with and without the change.

**Verification**
- Check run: 3 real feedback calls; none opened with a verdict word.
- Full verification and the secrets scan (as its own step) before the commit.
- Both entries in `deferred-work.md` are marked resolved on 2026-12-06.

---

## 2026-12-07 — SM-2/SM-3: manuell kvalitetsvurdering av AI-generert materiell

*Source: this session's work record. No spec and no commit. The working files `sm2-sm3-review.csv` and `.docx` hold real document content, so they are local only and excluded in `.git/info/exclude` (NFR8).*

**Tool:** Claude Code (Claude Opus 5.5).

**What the AI did**
- First checked dev. It had too little real generated material to assess, and the AI reported this rather than proceeding.
- After the student's explicit yes to option A, extracted 50 questions from **prod**, read-only, to a local CSV. The material came from 4 documents:
  - "ibe 505 exam.pdf" (English, 13 pages);
  - `lecture-notes-english.md`;
  - `notater-norsk.txt`;
  - `notater-windows-crlf.txt`.
- Converted the CSV to a Word document for the student to fill in.
- Tallied the student's answers without adding its own judgement, and tallied again after the student's corrections.

**What I (the student) did**
- Approved the prod read-only extraction.
- Assessed each of the 50 questions myself in the Word document, then corrected some answers.

**Problems the AI hit and how they were solved**
- Prod contained a Folkeregister PDF with personal data. The AI excluded it and flagged it to the student.
- Stub documents ("ok-xx") were also excluded.
- Document content was never pasted into the chat.

**Verification**
- Final tally from the student's assessments:
  - correct: 50/50;
  - source reference correct: 49 yes, 1 no (Q39, `notater-windows-crlf.txt`).
- One note, on Q37 (`notater-norsk.txt`): the question asks for concrete examples, but the thin source has none.

---

*From 2026-12-09 on, the log is again written as the work happens. The entries below are not reconstructed.*

---

## 2026-12-09 — Readiness-sjekken kjørt i etterkant

*Source: commit `aa9bcdf` and `.docs/implementation-artifacts/readiness-check-retroactive.md`.*

**Tool:** Claude Code (Claude Opus 5.5), BMad readiness gate (`.claude/skills/bmad-sprint-planning/references/readiness-gate.md`).

**What the AI did**
- First mapped the BMad artifacts against the four phases. This step was read-only, and nothing was changed.
- Reported what was missing:
  - no `project-context.md`;
  - no recorded readiness verdict;
  - stories exist as `spec-*.md` files.
- Ran the readiness gate retroactively against the PRD, architecture, UX design and epics, with commit `02330be` as the baseline.
- Wrote `readiness-check-retroactive.md` with a note that the check was run after the fact.
- Verdict **CONCERNS**:
  - two contradictions: K1 (FR-28 vs AD-9) and K2 (the FR-30 language);
  - four architecture gaps: A1–A4;
  - three UX/NFR points: U1–U3.

**What I (the student) did**
- Asked for the mapping first, then for the retroactive check.
- Read the report before the commit and gave the commit message.
- Gave the explicit go-ahead for the commit and the push.

**Problems the AI hit and how they were solved**
- A content search for "readiness" also matched the local SM-2/SM-3 working file, and one line fragment from it appeared in the tool output.
- The AI disclosed this.
- That file is now kept out of content searches. It is still local only and excluded from git (NFR8).

**Verification**
- Docs only, so no test run.
- The secrets scan was run as its own step before the commit, with 0 hits.

---

## 2026-12-10 — FR-verifisering mot PRD, med prod-sjekk

*Source: commit `06fa86c` and `.docs/implementation-artifacts/fr-verification.md`.*

**Tool:** Claude Code (Claude Opus 5.5).

**What the AI did**
- Checked FR-1 to FR-32 against the PRD, using code, tests and earlier verification. It changed no code.
- Proposed a manual prod check for the four FRs that tests alone could not settle: FR-2, FR-7, FR-8 and FR-15.
- After the student's explicit, one-off approval to write to prod, **ran an automated prod check itself** (Playwright against https://aistudybuddy-plum.vercel.app):
  - with a new test account;
  - with a synthetic 3-page PDF (text, table and image) and no real documents.
- Deleted the test account afterwards and verified read-only that prod had 0 test users, courses, documents and storage objects left.
- Final result: **29 achieved, 3 partly achieved (FR-1, FR-11, FR-28), 0 not confirmed**, and nothing that has to be fixed before the deadline.

**What I (the student) did**
- Chose a new test account made by Claude over my own account, and approved the prod write for this one check.
- **Confirmed FR-15 myself in an ordinary browser** (Chrome, my own account, 2026-12-10):
  - the progress list updated by itself;
  - it ended with «Ferdig! Du har 10 kort og 10 spørsmål klare.».
- Also pointed to the same confirmation from Story 2.2 (13–14 Nov).
- Approved the report before the commit and the push.

**Problems the AI hit and how they were solved**
- Two selector errors in the prod script:
  - The page has two `main` elements (because of cacheComponents), which the fix changed to `main:visible`.
  - The progress section matched two elements, which the fix changed to the region named «Fremdrift».
  - Before the second fix, run 2 had already started **one generation more than the one approved**. The AI disclosed this in the report and to the student.
- In headless Edge, the progress list did not update live, although the job completed.
  - My manual check in Chrome showed live updates, so this is treated as an artifact of the test environment, with low priority.
  - The cause has not been investigated.
  - The report also notes that the e2e test's fallback (reloading the page) would not catch a real fault here.

**Verification**
- Docs only, so no new test run. The last full run was 2026-12-09: `npm test` 2173/2173, and the e2e run on 2026-12-07 had 28 passed and 2 skipped.
- The secrets scan was run as its own step before the commit, with 0 hits.

---

## 2026-12-10 — Designvurdering med Impeccable og poleringsrunde 3

*Source: `.docs/implementation-artifacts/design-audit-impeccable.md` (sections 1–8) and the branch `polering-impeccable-a`. No spec.*

**Tool:** Claude Code (Claude Opus 5.5) with the design skill Impeccable 4.13.7 (`critique` and `audit`), recommended by the lecturer.

**What the AI did**
- Found the official install method (GitHub `pbakaus/impeccable`, and the npm package from the same maintainer) and showed the command and the files it adds before installing.
- Installed for this project only:
  - Claude Code only;
  - without the design hook;
  - with telemetry turned off.
- Did not run `/impeccable document`, and wrote no PRODUCT.md or DESIGN.md to the repo.
  - A PRODUCT.md built from the BMad PRD, DESIGN.md and EXPERIENCE.md was placed in a scratch folder outside the repo.
  - That way the app was measured against the design we had planned, including its deliberate choice of stock shadcn.
- Captured 88 screenshots (22 screens, light and dark, at 1280 and 360 px) from a local build against the **dev** database:
  - with the e2e tests' fake Anthropic server, so no real Claude calls;
  - with the e2e seed user, deleted afterwards and verified gone.
- Ran Impeccable's detector on 66 page states and on 169 source files.
- Had the design review (Impeccable's Assessment A) done by an isolated sub-agent that never saw the detector output, then checked its findings against the code.
- Wrote the report: critique **26/40**, audit **15/20**, 31 findings, with no P0.
  - Each finding is marked A (small and safe) or B (wait until after the deadline).
  - For each A finding, the report gives the files and the effect on existing tests.
- Then fixed exactly the nine findings in the safe A package that I chose: D1, D2, D3 (A part), D6, D13, D16, D21, D24 and D29.
- Added the follow-up section to the report, and one entry in `deferred-work.md` for the remaining B findings.

**What I (the student) did**
- Asked for the install method before installing, and approved it.
- Set the terms:
  - no `document` and no new DESIGN.md;
  - use the BMad design documents as context;
  - telemetry off;
  - dev only, no prod.
- Read the whole report and chose which A findings to fix. The B findings are left until after the deadline, with D12 and D3's B part as the most important ones.

**Problems the AI hit and how they were solved**
- **D24:** A left chevron did not fit «Om databehandling», which opens a dialog rather than going back. The AI used the report's alternative, an always-visible underline, and said so.
- **D21:** The quiz's icon map could not be imported across features without breaking the boundary in `features/quiz/index.ts`. The same lucide icons were mapped again in `weak-point-detail-sheet.tsx`.
- **Screenshots:** The graded short-answer feedback did not appear with the fake server within 60 s, so no screenshot was taken of it.
- **What the screenshots could not show:** The seed data has only «Ikke sjekket» items, so the green and amber verification badges were checked in code only.

**Verification**
- Full verification on `polering-impeccable-a` before the commit, with all checks green on the first run:
  - `npx tsc --noEmit` and `npm run lint`, both clean;
  - `npm test`: 2173/2173 (115 files);
  - `npm run test:e2e` in Edge, Firefox and WebKit: 28 passed, 2 skipped.
- The 2 skips are the desktop check that by design runs in Chromium only. This was the same as before, and no flaky test appeared.
- Among the passing tests are the axe scan (`a11y.spec.ts`: all screens and states, light and dark at 1280 px and light at 360 px) and `mobile-layout.spec.ts` in all three engines.
- The secrets scan was run as its own step before each commit.

---

## 2026-12-11 — SM-5: brukertest med fem medstudenter

*Source: `.docs/implementation-artifacts/sm5-user-test.md`.*

**Tool:**
- Claude (Cowork) helped write the test message and sort the answers.
- Claude Code wrote the file from the text the student approved.

**What the AI did**
- Helped write the test message on 2026-12-07.
- Counted the answers, sorted them into themes and wrote an anonymised summary.
- Wrote none of the answers.

**What I (the student) did**
- Recruited the five testers, sent them the link and collected their answers.
- Chose to report the result as "4/5, goal met, with reservations".
- Approved the anonymised text.

**Problems the AI hit and how they were solved**
The file states three weaknesses openly:
- one tester is outside the target group;
- one yes depends on the price;
- one answer probably has a typo ("Alt virket feil").

**Verification**
- Docs only, so no test run.
- The secrets scan was run as its own step before the commit.

---

## 2026-12-11 — Designretninger og Minimal+

*Source: `.docs/planning-artifacts/ux-designs/design-directions-2026-12-11/` (README with the «Valg» section), the change logs in DESIGN.md and EXPERIENCE.md, and the branch `design-minimal-pluss`. No spec.*

**Tool:** Claude Code (Claude Opus 5.5).

**What the AI did**
- Sketched five design directions as static pages with screenshots: Minimal+, Kildefokus, Lesesal, Kveldsøkt and Plakat.
  - Each one has a landing page and a Document page.
  - The README has contrast tables and detector results.
  - The AI recommended Kildefokus.
- Built Minimal+ in the app:
  - **Blue primary colour.** #1D4ED8 with white text in light mode (6.70:1), and a lighter blue with near-black text in dark mode (9.60:1). The focus ring and the native radio buttons follow it. The muted text, destructive and status colours are unchanged.
  - **New landing page.** h1, lead and trust text, the two real verification badges as an example, «Logg inn» / «Registrer deg» unchanged, three numbered steps and a note on data processing.
  - **Document page after a completed job.** The completion text and a large «Ta quiz» come first. Then the studiemateriell list and two example points «Fra sammendraget» (one unverified, one verified). Fremdrift and «Lag på nytt» are at the bottom. Running and failed jobs look as before.
- Added one test file, `tests/unit/minimal-plus.test.tsx` (9 tests). No existing test was changed.
- Took screenshots of the real app from a local build against **dev**, with the e2e fake Anthropic server. The seed user was deleted afterwards and verified gone.
- Updated DESIGN.md and EXPERIENCE.md with dated change-log entries.

**What I (the student) did**
- Chose Minimal+ over the AI's recommendation. It is closest to today's app, keeps the studiemateriell list, and is the lowest risk before the deadline.
- Set a stop rule: keep the old design if it was not done and green in all tests by 2026-12-12 at 20:00.
- Looked at the screenshots and approved them before any commit.
- After review, asked for two corrections:
  - the line above the landing page steps was 16 px wider than the text on each side;
  - the date had been written as 2026-12-12 and was changed to 2026-12-11, the day the work was done.
- After the merge, shortened the landing page's trust text: removed «, med en grunn», and made the same change in EXPERIENCE.md (commit «fix: kortere tillitstekst på landingssiden»).

**Problems the AI hit and how they were solved**
- **DEV sign-up limit:** A second full Vitest run in the same hour hit dev's sign-up limit, and 16 files failed. That run left 11 test users on dev. The AI deleted all 11 and checked that dev had no test users left.
- **Third full run:** 113/116 files passed. The 3 failures came from dev, not the code: the sign-up limit, a network error with no code, and a 30 s timeout. Run again on their own, the 3 files passed (43/43 tests).
- **Side effect of the blue colour:** Parts that already used `primary` also turned blue, such as the source chips, «Neste» and the radio rings. This is noted, not hidden.

**Verification**
- `npx tsc --noEmit` and `npm run lint`: clean.
- `npm test`: 2173/2173 on the first run, before the new test file was added. Full runs after that are described above.
- `npm run test:e2e` in Edge, Firefox and WebKit: 28 passed, 2 skipped. The 2 skips are the same Chromium-only checks as before.
- After the two corrections:
  - tsc and lint clean;
  - `tests/unit/minimal-plus.test.tsx` 9/9 (the full suite was not run again, because of the dev limit);
  - the landing page re-shot at 1280 light.
- The secrets scan was run as its own step before each commit.

---

## 2026-12-12 — Appen flyttet inn i gruppe-repoet

*Source: the branch `flytt-aistudybuddy` in the group repo `IBE160-2026/G116-hnana-kucukcelik-maray-tesfay`, and the session log in `.logs/yonatan/`. No spec.*

**Tool:** Claude Code (Claude Opus 5.5).

**What the AI did**
- Checked the group repo, which is the one tagged at submission on 2026-12-15.
  - It held only 7 early commits: the first product brief, the lecturer's feedback, the session-log skill and two files the lecturer added.
  - The app and its 123 commits were only in the private repo `yonatan988/aistudybuddy`.
- Read the group repo's `CLAUDE.md`, session-log skill, README, `technology.md` and the product-brief feedback. Compared their logging rules with what this repo already has.
- Ran a trial merge in a separate clone (`--allow-unrelated-histories --no-ff --no-commit`), then aborted it.
  - 804 files came in without conflict.
  - Two files conflicted: `README.md` and `.gitignore`.
  - None of the group repo's files were changed or removed.
- Scanned what would be pushed, and the whole history of both repos, for keys, tokens, passwords and `.env` files. Only names, paths and commits were printed, never values.
- Did the merge on the branch `flytt-aistudybuddy` and resolved the conflicts:
  - `README.md`: this repo's README first, then the group's original README word for word under «## Om gruppen (opprinnelig README)»;
  - `.gitignore`: this repo's file first, then the group's word for word under a comment line.

**What I (the student) did**
- Asked the AI to compare the group repo with this repo, and read the finding that the app was missing from the group repo.
- Asked for a read-only trial first. Then approved the plan and the way the two conflicts were resolved.
- Decided that the Supabase prod project ref can stay in the repo, for the same reason as in Story 7.3: it is part of the public URL.
- Decided that no `.logs` files are written after the fact for earlier work. The session log is used from this session on.
- The push to the group repo waits until I have seen the result.

**Problems the AI hit and how they were solved**
- The trial merge stopped because the new clone had no git identity. The AI set name and email in that clone only, with the same values as this repo.
- Git Bash turned `origin/main:.gitignore` into a Windows path. This was solved with `MSYS_NO_PATHCONV=1`.
- The group repo expects session logs in `.logs/<user>/`, while this repo has logged AI use in `.docs/ai-use-log.md`. Earlier work stays in the AI use log, and the session log starts with this session.

**Verification**
- After the merge:
  - 811 tracked files and 131 commits (7 + 123 + the merge);
  - the five other group files are unchanged;
  - compared with aistudybuddy `main` (`e8d4fd7`), there are only additions: 7 files, 693 lines;
  - the merge commit's first parent is the group repo's `main`, so the push needs no force.
- The secrets scan was run as its own step after the merge and again at the end.
  - No real key, no token and no `.env` file in the files or the history (only `.env.example`).
  - The hits were test values in `tests/` and the Supabase prod project ref.
- The code is byte for byte the code in aistudybuddy `e8d4fd7`, which was verified on 2026-12-11 (see the Minimal+ entry), so the tests were not run again.

## 2026-12-13 — Lokal kjøring uten våre nøkler, testet og dokumentert i README

*Source: the session log in `.logs/yonatan/`. No spec. Only `README.md` changed; no app code.*

**Tool:** Claude Code (Claude Opus 5.5).

**What the AI did**
- Tested once, on my machine only, whether the app runs without our cloud accounts:
  - Supabase in Docker (`npx supabase start`); all 26 migrations ran, and the missing `seed.sql` gave only a message, not an error;
  - the fake Claude server from the E2E tests and `npm run dev`;
  - a temporary, git-ignored `.env.development.local` with the local values, so `.env.local` was not changed.
- Ran a headless Playwright check against localhost with a 3-page PDF: sign-up, the data-processing notice, course, upload, study material («Ferdig»), one quiz answer and one question in «Spør dokumentet». It took three screenshots.
- Checked which tests run without accounts, in a copy of the repo with no `.env` files:
  - `tests/unit` and `tests/security` pass, except `client-bundle`, which needs a build first;
  - `tests/auth`, `tests/proxy` and `tests/isolation` need the Supabase URL and keys;
  - `tsc` and lint pass.
- Updated the README:
  - two ways to run under «Krav»;
  - the table «Programmer du trenger»;
  - the section «Kjøre lokalt uten våre nøkler»;
  - a paragraph under «Tester» on which tests need accounts.

**What I (the student) did**
- Asked for the test and set the limits:
  - my machine only; neither DEV nor prod is touched;
  - no `seed.sql` without asking;
  - no commit before I had seen the diff.
- Read the diff and asked for four changes:
  - two ways to run under «Krav»;
  - a paragraph on real AI, marked as not tried;
  - a note that the PDF should have 3–10 pages;
  - a note that short-answer feedback is not supported by the fake server.

**Problems the AI hit and how they were solved**
- Docker Desktop was not running at first. The AI stopped and asked me to start it.
- The first Playwright run failed. The fault was in the AI's test script, not in the app: it chose the file before the notice dialog had closed, while the upload field was still disabled. The project's own E2E test already waits for this. With the same wait added, the second run passed.
- After the dev server was stopped, a Next.js child process still held port 3000. The AI checked that it was the process it had started, and stopped only that one.
- The plan assumed that the isolation tests have a guard that requires a dev project. Reading the code showed they only need the three Supabase variables; only E2E checks for the dev URL. The README says only what was checked.

**Verification**
- Everything ran locally. The fake server took 5 calls and rejected no keys. The test users were in the local database, which was deleted with `npx supabase stop --no-backup`.
- After the cleanup:
  - `.env.development.local` and the test PDF are deleted;
  - `git status` was clean;
  - the Supabase CLI is still linked to DEV, not prod.
- Not tested, and said so in the README:
  - local Supabase with a real Anthropic key;
  - documents over 10 pages (the limit is read from the code).

## 2026-12-13 — Promptene hentet ut, og README utvidet med prosess og historikk

*Source: `.docs/prompts/` and `README.md`, and the session log in `.logs/yonatan/`. No spec. No app code changed.*

**Tool:** Claude Code (Claude Opus 5.5).

**What the AI did**
- Found the local Claude Code session files for the project. There is one session (`41119e42`, 28.10–13.12) plus 123 subagent files, which were left out because the main agent wrote those prompts.
- Wrote a script that extracts only messages I wrote or pasted (433), with time and branch. It leaves out:
  - the agent's answers, tool results, automatic attachments (`<system-reminder>`, `<ide_selection>`, `<ide_opened_file>`) and expanded skill text;
  - notifications from background tasks and context summaries.
- Cleaned the prompts in the same script, because the repo is public:
  - keys, passwords and `.env` values, including the Supabase project refs;
  - email addresses;
  - local paths that contain my username.

  It printed only counts, never values.
- Replaced the reflection-report text in the report prompts with one line, in the script and not by hand. The report is delivered separately in WISEflow. The instructions to the agent are kept; 23 blocks were replaced.
- Listed what I had to check myself: names, long pasted blocks, and prompts that could look private.
- Extended the README with:
  - a screenshot of the document page;
  - an overview of the folder structure;
  - the section «Prosess og dokumentasjon», with links to planning, specs, verification, the AI use log, the prompts and the session logs;
  - the section «Historikk» about the move into the group repo.

**What I (the student) did**
- Asked for the prompts to be stored, because the grading guide (criterion 1) asks for saved prompts and AI sessions.
- Set the cleaning rules, and reviewed the list of things to check. Decided that the names, the security incident, the SM-5 prompt and my own `postgres://` example text (with ellipses instead of values) can stay.
- Decided that the reflection-report text is left out until the report has been delivered.
- Asked for the README sections because the grading guide (criterion 6) asks for them.

**Problems the AI hit and how they were solved**
- The first version of the cleaning replaced too much. The `-p "$SUPABASE_DB_PASSWORD"` commands and my own `postgres://` example were treated as secrets, so the rules were adjusted to skip variable references and placeholders. The cleaning still errs on the safe side; the README for the prompts says so.
- The line numbers in the first list of things to check were wrong, because a prompt with several lines was counted as one line. The counter was fixed, and every reference was checked against the files.
- The branch field is `HEAD` for every prompt, because the session was started in the folder above the repo. This is explained in the README for the prompts instead of being guessed.
- The new task message itself contained the check words, so the extraction stops at the task that asked for it (13.12 kl. 14:21).

**Verification**
- The secrets scan was run as its own step. Its only hit in `.docs/prompts/` is my own `postgres://` example text with ellipses, which was approved.
- No hits in `.docs/prompts/` for the username, the email addresses in the `.env` files, `sk-ant-`, `sb_`, `eyJ`, or personal words from the report.
- Every link in the README and in `.docs/prompts/README.md` points to a file that exists. I checked the screenshot for email addresses and other personal data.

## 2026-12-13 — README rettet etter Mohammeds test av lokal kjøring

*Source: `.logs/mohammed/001-2026-12-13-test-av-readme.md` (PR #1, merged as `0a2c8f8`) and `README.md`. No spec. No app code changed.*

**Tool:** Claude Code (Claude Opus 5.5).

**What happened**
- Mohammed followed the README section «Kjøre lokalt uten våre nøkler» on his own Windows machine and logged the result in PR #1, which was merged as `0a2c8f8`.
- The AI reviewed his log, ran `npm audit` and traced the English «Ikke verifisert» reasons to `lib/ai/grounding.ts`, read-only.

**What the AI changed**
- Fixed four unclear points from his log in the README:
  - the value names that `npx supabase start` shows («Project URL», «Publishable», «Secret»);
  - the `npm audit` message: the vulnerabilities are in dev dependencies only (ESLint). `npm audit fix` was deliberately not run before the deadline;
  - the `MODULE_TYPELESS_PACKAGE_JSON` warning from the fake server;
  - language choice and the page limit with the fake server.
- Rephrased two check notes, in this log and in session log 997, so they no longer show words from the report.

**What I (the student) did**
- Decided which points to fix. The wording was drafted with Claude in Cowork and approved by me.
- Approved the merge of PR #1, the commit and the push.

## 2026-12-14 — README rettet etter Bedirhans og Karims test

*Source: `.logs/bedirhan/001-2026-12-13-test-av-readme.md` (PR #2), `.logs/karim/001-2026-12-14-test-av-readme.md` (PR #3) and `README.md`. No spec. No app code changed.*

**Tool:** Claude Code (Claude Opus 5.5).

**What happened**
- Bedirhan (PR #2) and Karim (PR #3) tested the README section «Kjøre lokalt uten våre nøkler» on Windows with PowerShell.
- Bedirhan tested on Mohammed's PC, in a separate folder and with his own Git name.
- Karim's branch was based on `c2cc459`, so he tested the README from before the fixes in `65bf844`.
- The AI reviewed both PRs (secrets scan, one log file each), and both were merged.

**What the AI changed**
- Fixed in the README:
  - PowerShell blocking `npm` (use `npm.cmd`/`npx.cmd`);
  - changes to `package-lock.json` are not to be committed;
  - both terminals must run at the same time;
  - a health check for the fake server;
  - restarting the app after a change to `.env.development.local`;
  - the colon in step 2.
- `npm ci` was considered but not introduced before the deadline.

**What I (the student) did**
- Chose which points to fix. The wording was drafted with Claude in Cowork and approved by me.
- Approved the merge of PR #2 and PR #3, the commit and the push.

## 2026-12-14 — Siste uttrekk av prompter før innlevering

*Source: `.docs/prompts/` and the local Claude Code session file (`41119e42`). No spec. No app code changed.*

**Tool:** Claude Code (Claude Opus 5.5).

**What happened**
- Last extraction of my prompts before the deadline, with the same script and cleaning as on 13.12.
- Period: 13.12.2026 kl. 14:33 (the first prompt after the extraction on 13.12) to 14.12.2026 kl. 17:30.
- 27 new prompts: 18 added to `2026-12-07-41119e42.md` and 9 in the new file `2026-12-14-41119e42.md`. The total is now 460.

**What the AI changed**
- Cleaning, as before: 32 paths and 4 other occurrences of the username replaced. No secrets, project refs or email addresses were found in the new prompts. All email addresses are now removed, including test addresses.
- Report text: most of these prompts were about the reflection report, and the text was pasted in several ways. The script now also compares with every version of the report. Whole paragraphs, sentences in «…» and single words from the report were replaced with «[Rapporttekst utelatt – refleksjonsrapporten leveres separat i WISEflow]» (47 places and 18 single words). Text that is already in the repo, such as section names in the README, was kept.
- Updated the counts and the period in `.docs/prompts/README.md`.

**What I (the student) did**
- Approved the extraction, the commit and the push.
