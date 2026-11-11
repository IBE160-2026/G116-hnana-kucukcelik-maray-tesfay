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
