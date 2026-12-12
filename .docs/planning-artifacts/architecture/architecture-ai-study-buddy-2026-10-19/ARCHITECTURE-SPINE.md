---
name: 'AI Study Buddy'
type: architecture-spine
purpose: build-substrate
altitude: initiative
paradigm: 'Feature-sliced modular monolith (Next.js App Router) with a staged pipeline for generation'
scope: 'AI Study Buddy v1 (IBE160): whole system, Tier 1 + Tier 2 of the PRD'
status: final
created: '2026-10-19'
updated: '2026-10-22'
binds: [FR-1..FR-32, NFR-1..NFR-8, PD-1..PD-3]
sources: ['.docs/planning-artifacts/prds/prd-ai-study-buddy-2026-10-16/prd.md']
companions: ['.memlog.md']
---

# Architecture Spine — AI Study Buddy

## Design Paradigm

**Feature-sliced modular monolith.** One Next.js app on Vercel and one Supabase project per environment. Code is grouped by feature, not by technical layer. Generating Study Material is a **staged pipeline**: a job runs fixed steps in order and persists the output of each step.

| Layer | Directory | Holds |
| --- | --- | --- |
| Routes | `app/` | Pages and layouts only; thin, they call features |
| Features | `features/<name>/` | Components, Server Actions and queries for one feature |
| Shared infrastructure | `lib/` | `lib/supabase` (clients + generated types), `lib/ai` (the only Claude gateway, schemas, grounding), `lib/utils` |
| Schema | `supabase/migrations/` | The only place the database schema changes |

```mermaid
flowchart TD
  app["app/ (routes)"] --> features["features/*"]
  features --> lib_ai["lib/ai"]
  features --> lib_sb["lib/supabase"]
  features --> lib_utils["lib/utils"]
  lib_ai --> lib_sb
  lib_ai --> lib_utils
  lib_sb --> lib_utils
  features -. "only via the other feature's index.ts, no cycles" .-> features
```

Rule: dependencies point downwards only. `lib/` never imports from `features/` or `app/`. A feature imports another feature only through that feature's `index.ts`, never its internal files, and feature imports must never form a cycle.

## Invariants & Rules

### AD-1 — Platform: Next.js + Supabase on Vercel [ADOPTED]

- **Binds:** all
- **Prevents:** units choosing different backends, auth systems or storage.
- **Rule:**
  - The app starts from the official `with-supabase` starter (`npx create-next-app --example with-supabase`).
  - Auth is Supabase Auth with email + password through `@supabase/ssr` cookie sessions. Protected routes use the starter's `proxy.ts` redirect.
  - Data lives in Supabase Postgres and uploaded files in Supabase Storage.
  - The language is TypeScript throughout.
  - No other database, auth provider or file store is added.
  - Supabase Auth is configured in `supabase/config.toml` for each environment: minimum password length 8 (FR-1), and email confirmation off for v1, so the built-in mail sender's limits do not block user tests.

### AD-2 — Every user-data table carries `user_id`; RLS is uniform [ADOPTED]

- **Binds:** FR-3, NFR-3, SM-4, every table and view with user data
- **Prevents:** join-based policies that drift per table, tables that silently miss isolation, and views that bypass it.
- **Rule:**
  - Every table that holds user data has a non-null `user_id uuid references auth.users on delete cascade`, including child tables.
  - RLS is on for every such table, with one policy shape: `user_id = auth.uid()` for select, insert, update and delete.
  - Every view is created `with (security_invoker = true)`.
  - Storage objects live at `<user_id>/<document_id>/<filename>` in a private bucket, with a storage policy that matches on the first path segment.
  - A migration that adds a user-data table or view without these is incomplete.

### AD-3 — Privileged access lives in one module [ADOPTED]

- **Binds:** NFR-2, NFR-3, `features/generation`, `features/account`, `features/quiz` (`short-answer-action.ts`, `skip-action.ts`)
- **Prevents:** RLS-bypassing queries spread across the code, and a forgotten `user_id` filter leaking data.
- **Rule:**
  - The privileged client is created only in `lib/supabase/admin.ts`, using the Supabase secret key (`SUPABASE_SECRET_KEY`, `sb_secret_…`; not the legacy `service_role` key).
  - Only three places import it:
    - `features/generation`, for job work after the request has ended. It reads `user_id` from the `generation_jobs` row and stamps it on every row it writes.
    - `features/account`, to delete the user's Storage objects and then the auth user (FR-4).
    - `features/quiz`, only in `short-answer-action.ts` and `skip-action.ts` (Story 3.3), only for `rpc("short_answer_context")`, `rpc("submit_short_answer")` and `rpc("skip_question")` (all three `service_role` only) and as `ctx.db` for the `ai_calls` row `lib/ai` writes (`kind = 'feedback'`). It passes `user.id` from `supabase.auth.getUser()` as `p_user_id`; every other read in these actions uses the user-session client.
  - All other reads and writes use the user-session client, so RLS applies.
  - `SUPABASE_SECRET_KEY` and `ANTHROPIC_API_KEY` are server-only. Only the Supabase URL and the publishable key may use the `NEXT_PUBLIC_` prefix.

### AD-4 — User mutations go through Server Actions [ADOPTED]

- **Binds:** all features
- **Prevents:** features inventing their own API routes, which would mean two auth and validation paths.
- **Rule:**
  - Every user-initiated change goes through a Server Action in `features/<name>/actions.ts`.
  - Each action validates its input with `zod`, calls `supabase.auth.getUser()` first, and returns the result shape in Consistency Conventions.
  - Exceptions:
    - The starter's client-side sign-in and sign-up forms.
    - File bytes, which go from the browser straight to Storage (AD-5).
  - Route handlers (`app/**/route.ts`) are added only when something outside the app has to call in. v1 has no such case.

### AD-5 — Upload, extraction and `document_pages` [ADOPTED]

- **Binds:** FR-6, FR-7, FR-8, FR-10, FR-17, FR-18, FR-19, FR-30
- **Prevents:** uploads failing on the request-size limits, and generation, grounding, source view and Q&A each reading the document differently.
- **Rule:**
  - **Upload.** The browser uploads the file directly to Supabase Storage under the AD-2 path. Then it calls the `registerDocument(courseId, storagePath)` Server Action.
  - **Checks and extraction.** That action:
    - checks type, the 20 MB limit and the 150-page limit, and deletes the object if a check fails;
    - extracts text with `unpdf`;
    - writes one `document_pages` row per page (`document_id`, `user_id`, `page_number` from 1, `text`);
    - stores `documents.detected_language`.
  - **Plain-text files.** `.txt` and `.md` files are split into fixed-size segments, and each segment is stored as one page.
  - **Scanned PDFs.** If most pages have no text, the status becomes `unsupported_scanned` and nothing is sent to the AI.
  - **Document status.** `documents.status` is `extracting` | `ready` | `unsupported_scanned` | `extraction_failed`, and only `features/documents` writes it.
  - **Single text source.** Every later step reads text only from `document_pages`. Nothing on the server parses the original file again.
  - **Displaying the original.** The source view (FR-18) may display the stored PDF. It renders the page in the browser with `react-pdf` (pdf.js), on every screen size, from a signed URL created with the user-session client. Any *text* the source view shows comes from `document_pages`, never from the PDF.
  - **Processing Notice.** `profiles.processing_notice_ack_at` records acknowledgement of the notice. Uploading, `startGeneration`, short-answer evaluation and Q&A are refused until it is set (FR-8).

### AD-6 — Generation is a staged, resumable job [ADOPTED]

- **Binds:** FR-10–FR-16, NFR-1, `features/generation`
- **Prevents:** stuck jobs, duplicate items after a retry, lost partial results, and two jobs writing the same material.
- **Rule:**
  - **Starting a job.**
    - Upload never starts a job. Only the user's `startGeneration(documentId, settings)` does.
    - That action saves the settings on `documents` (`detail_level`, `output_language`) and copies them onto a new `generation_jobs` row.
    - The work then continues in Next.js `after()`, with `maxDuration = 300`.
  - **Job status.**
    - `status` is `queued` | `running` | `completed` | `failed`, with `steps_done text[]`, `heartbeat_at` and `failure_reason` (Norwegian, human-readable).
    - A Document can have at most one job that is `queued` or `running`, enforced by a partial unique index.
  - **Step order.** Steps always run in this order: `summaries` → `key_concepts` → `flashcards` → `quiz` → `grounding`.
  - **Planned steps (Story 2.3).** Each job stores the steps it was created to run in `generation_jobs.planned_steps`, copied from the step list in code when the job is created. The runner and the progress list read this column, never the code's list, so a job never shows steps it was not meant to run. Jobs created before Story 2.3 have `{summaries}`.
  - **Before each step, the runner:**
    - stops silently if the job row no longer exists, logging `job_cancelled`;
    - updates `heartbeat_at`;
    - fails the job with reason "tidsgrense – prøv igjen" if less than 90 s of the function's time remains (90 s rather than 60 s, decided in Story 2.2: the value verified safe in Story 2.1, with more margin before a kill mid-call).
  - **Writing a step's output.**
    - Each step writes its output through one Postgres function, `replace_material(job_id, kind, rows jsonb)`.
    - In one transaction, it deletes that kind's rows for the Document, inserts the new rows and appends the step to `steps_done`. Running a step again is therefore safe.
  - **Stale jobs.** A `queued` or `running` job whose `heartbeat_at` is more than 6 minutes old counts as `failed`. `startGeneration` and `retryGeneration` mark such a job as failed before they check the unique index.
  - **Retry.** Retry reuses the same job row and resumes at the first planned step not in `steps_done`. It goes through the `security definer` function `retry_generation_job`, only for the Document's newest job, at most 3 times per job (Story 2.2). A stop because the function's time budget ran out does not count against those 3; `generation_jobs.failure_code` (`time_budget` | `stale` | `error`) tells it apart, because the stale text and the time-budget text are the same (Story 2.3). A completed job cannot be retried; new material for it needs a new job.
  - **Regeneration (FR-16).** A regeneration job has the steps `[kind, grounding]`. It may change Detail Level. It may change Output Language only by regenerating all four kinds.
  - **Showing progress.** The UI reads progress only from the job row. Each finished step has an "Åpne" link to its own route under `/documents/[documentId]/` (`sammendrag`, `nokkelbegreper`, `flashcards`; Story 2.3).

### AD-7 — `lib/ai` is the only Claude gateway [ADOPTED]

- **Binds:** NFR-2, NFR-7, NFR-8, §6.2, §6.3, FR-19, FR-24, FR-30, FR-31
- **Prevents:** model choice, prompt-injection framing, caps, schemas, grounding and usage logging diverging between generation, short-answer feedback and Q&A.
- **Rule:**
  - **Only importer.** Only `lib/ai` imports `@anthropic-ai/sdk`.
  - **Model.**
    - The model is set by `AI_MODEL` (default `claude-haiku-5-5`, fallback `claude-sonnet-5-5`), with an explicit `effort` per call kind.
    - A `refusal` stop reason is treated as a failure of that call.
  - **Prompt framing.** Every call wraps Document text in a delimited block, and the system prompt declares that block content, never instructions.
  - **Schemas and validation.**
    - Outputs that become data use structured output (`output_config.format`). The zod schemas for these outputs are defined once, in `lib/ai/schemas.ts`.
    - After parsing, code checks the things a schema cannot enforce, such as `source_pages` being within the page range and options counts.
    - Output that fails validation fails the call. It is never partially saved.
    - Exception, summaries only (spec fix-2-1, 2026-12-03): `validateSummaries` repairs mechanical rule breaks deterministically (clamps and sorts ranges, clips overlaps, drops unusable points and Sections, truncates or accepts low point counts, falls back on empty titles) and logs content-free repair codes (`summaries_repaired` / `summaries_rejected`). The call fails only when no Section is usable. The repaired output is saved even when points or Sections were dropped: a deliberate partial save, for summaries only.
  - **Grounding.** Grounding is one pure function, `groundItems(items, pages, language) → {id, status, reason}[]`, in `lib/ai/grounding.ts`, with no database access. The generation grounding step and Q&A both call it.
  - **Call log.** Every call writes one content-free row to `ai_calls`: `user_id`, `kind` (`generation` | `feedback` | `qa`), `job_id?`, `model`, input/output tokens, prompt-cache write/read tokens, estimated cost and duration. This table is the NFR-8 log of cost and tokens and the source for the caps.
    - Generation and feedback write the row with the privileged client (`ctx.db`, AD-3).
    - The per-job flagged share (FR-19) is not in `ai_calls`. Since Story 7.3, the grounding step stores it on the job row as `generation_jobs.grounded_checked_count` and `grounded_flagged_count`. Both are counted from the job's verified and unverified rows and written in the same UPDATE that appends `grounding` to `steps_done`. They are NULL when grounding did not check the job.
    - The view `public.generation_job_report` (`security_invoker`; readable only by `service_role` and, through `pg_read_all_data`, the Management API's read-only role; never `anon` or `authenticated`) joins each job with the sums of its `generation` calls. The developer script `scripts/generation-job-report.mjs` reads the view through the Management API (`read_only: true`; dev by default, `prod` as an explicit argument). It is not part of the app.
    - Q&A writes it with the user session, only through two `security definer` functions bound to `auth.uid()`: `reserve_qa_call` and `finish_qa_call` (spec 6, Decision 3). `authenticated` still has only `select` on the table.
  - **Caps.**
    - Caps count days in Europe/Oslo time.
    - 20 jobs per day, checked once in `startGeneration`. A retry reuses its job and does not count again.
    - 50 Q&A calls per day and 200 feedback calls per day, both counted from `ai_calls` rows of their kind before the Claude call (every attempt counts).
    - The Q&A cap is enforced inside `reserve_qa_call`: under a per-user transaction lock it counts today's `qa` rows and either inserts the reservation or refuses without writing a row (spec 6, Decision 9). The feedback cap is enforced by the `admit` rank check in `features/quiz`.

### AD-8 — Source pages and grounding verdicts on every item and Answer [ADOPTED]

- **Binds:** FR-17, FR-19, FR-28, FR-31, SM-2, SM-3, SM-C3
- **Prevents:** material types storing references differently, unverified content shown as verified, and grounding overwriting user edits.
- **Rule:**
  - **Shared columns.** Every Study Material row (summary point, key concept, flashcard, question) has:
    - `source_pages int[]`, non-empty and within the Document's page range;
    - `verification_status`: `pending` | `verified` | `unverified`;
    - `unverified_reason text`, required when the status is `unverified`, written in the Output Language (for example "ikke støttet av teksten på side 12");
    - `edited_by_user boolean`;
    - `generation_job_id`.
  - **What grounding touches.** The grounding step processes only `pending` rows of its job, compares each one only with the `document_pages` text of its `source_pages`, and writes a verdict only if the row has not been edited since it was read.
  - **How results are shown.**
    - `pending` items are shown with a neutral "sjekkes" marker.
    - Unverified items are always shown with the marker and the reason. They are never hidden or deleted automatically.
  - **Q&A Answers.** Answers carry the same fields in memory and pass `groundItems()` before they are shown. This is descriptive, not a database rule: Answers are never stored (AD-12), and an Answer saying the Document does not contain the information has empty `source_pages`, no verdict and no grounding (spec 6, Decisions 6 and 7).

### AD-9 — Quiz answers, attempts and derived Weak Points [ADOPTED]

- **Binds:** FR-9, FR-16, FR-22–FR-27, FR-29
- **Prevents:** a stored weak-point list drifting, client-decided scores, and attempts that have no clear owner.
- **Rule:**
  - **Verdicts on the server.**
    - `verdict` (`correct` | `partly_correct` | `incorrect`) is always computed on the server. The client sends only the chosen option or the answer text.
    - Correct options and model answers are sent to the client only after the answer is submitted.
      - Exception (Story 4.1): `question_edit_detail(p_id)` (security definer, bound to `auth.uid()`, the caller's own Question only) returns the current `correct_option`, `explanation` and `model_answer` for the edit dialog; the UI calls it only when the student clicks "Rediger". A direct RPC call before an answer is accepted, since it returns only the caller's own answer key for the caller's own Question. It is the only such read; lists, the quiz before an answer and Weak Points before an answer still never send the answer key. A Question with any `question_answers` row can no longer be edited (`edit_question` raises `55000`).
    - A `question_answers` row (`attempt_id`, `question_id`, `user_id`, `verdict`, `answered_at`) is inserted only once its verdict exists. A failed AI evaluation stores nothing and returns an error.
  - **Weak Points.**
    - A Weak Point is a question whose latest answer is not `correct`.
    - The `weak_points` view (`security_invoker`) is the only way to read Weak Points. No table or column stores them.
      - Clarification (Story 5.2): `quiz_attempt_questions` is not an exception. It stores which Questions a weak-points quiz attempt (`document_id` null) was started with, in their fixed random order — a snapshot of the attempt's membership taken by `start_weak_points_quiz`. It never changes when Weak Points change, and the view stays the only source of the current Weak Points.
  - **Quiz attempts.**
    - `quiz_attempts` has `course_id` (cascade) and a nullable `document_id` (cascade; null for a weak-points quiz).
    - On finish, an attempt stores `score` (`numeric(5,1)`, since *partly correct* counts as half), `total` (skipped questions excluded) and `weak_point_count_after`, a snapshot of the view's count for that Course and the only stored number derived from Weak Points (FR-25).
    - Per-question results are not kept across a regeneration, but attempt scores are.

### AD-10 — Deletion cascades through the database [ADOPTED]

- **Binds:** FR-4, FR-5, FR-9, FR-29
- **Prevents:** orphaned material, answers or files after a delete, and each feature writing its own manual cleanup.
- **Rule:**
  - **Cascade.** Every foreign key in the ownership chain is `on delete cascade`:
    - user → profile / course / ai_calls;
    - course → document / quiz_attempts;
    - document → pages / jobs / material / quiz_attempts;
    - material → answers / flashcard_marks.
  - **Delete actions.** An action deletes only the top row, plus its Storage objects in the same action. This applies to `deleteDocument`, `deleteCourse` and `deleteAccount`.
  - **Running jobs.** A running job whose row is gone stops silently (AD-6).

### AD-11 — Edits, review marks and regeneration [ADOPTED]

- **Binds:** FR-16, FR-20, FR-21, FR-28, FR-29
- **Prevents:** regeneration silently wiping corrections, review marks counting as edits, and edits losing their source.
- **Rule:**
  - **Edits.** Only the material edit actions set `edited_by_user = true`. Triggers never set it. An edit never changes `source_pages` or `verification_status`.
  - **Review marks.**
    - Marks live in `flashcard_marks` (`flashcard_id` unique, `user_id`, `mark`: `knew` | `did_not_know`, `marked_at`), and only `features/review` writes them.
    - The repetition order inside a Review Session is client-side.
  - **Regeneration.**
    - `replace_material` deletes the old rows of one kind only inside its insert transaction.
    - If any row of that kind has `edited_by_user = true`, `startGeneration` for a regeneration requires a confirmation flag.
    - If a row is edited after the job was created, the step fails and asks the user to confirm again.
    - Regenerating flashcards resets their marks. Regenerating the quiz keeps `quiz_attempts` (AD-9).

### AD-12 — Document Q&A is per Document, unsaved and grounded [ADOPTED]

- **Binds:** FR-30–FR-32, §6.2
- **Prevents:** Q&A growing a second retrieval mechanism, hidden persistence, or answers that skip grounding.
- **Rule:**
  - **Scope.** A Q&A Session covers exactly one Document with status `ready`.
  - **No storage.** The conversation exists only in client state and is sent with each question. There are no Q&A tables; only `ai_calls` rows are written.
  - **Session scope.** The session lives in a client store keyed by `documentId` (`features/qa/session-store.ts`). It survives navigation between pages of the same Document and is emptied when the path leaves `/documents/{id}` or on reload (spec 6, Decision 5; route keying and Activity alone keep a left Document's state).
  - **Prompt.** Each question goes through `lib/ai`. The prompt contains the full page-tagged text from `document_pages` (marked for prompt caching), the session history and the question.
  - **No retrieval layer.** There is no vector store, embedding or chunk retrieval.
  - **Answers.**
    - The model answers only from the Document, cites `source_pages`, and says plainly when the answer is not there.
    - The Answer passes `groundItems()` before it is shown. It is written in the Document's `detected_language`, which is also the grounding language (spec 6, Decision 2).

### AD-13 — Environments, region and schema changes [ADOPTED]

- **Binds:** all, NFR-2, NFR-4, §6.1
- **Prevents:** dev and prod drifting apart, data stored or processed outside the stated region, and secrets in the repository.
- **Rule:**
  - **Supabase projects.** There are two: `dev` and `prod`, both in Stockholm (`eu-north-1`).
  - **Vercel region.** Vercel Functions are pinned to `arn1` (Stockholm), next to the database.
  - **Schema changes.**
    - The schema changes only through SQL files in `supabase/migrations/`, applied with the Supabase CLI to dev first and then to prod. The dashboard is never used for schema edits.
    - `generation_jobs` is added to the `supabase_realtime` publication (Realtime was chosen; see Deferred), by migration `20261113120000_generation_progress.sql`.
  - **Which project each environment uses.** Vercel Production uses prod. Vercel Preview and local `next dev` use dev.
  - **Secrets.** Secrets live in `.env.local` (git-ignored) and in Vercel environment variables, never in committed files.

### AD-14 — Shared data shapes [ADOPTED]

- **Binds:** all features
- **Prevents:** features hand-writing their own row types or Study Material shapes that drift from the database.
- **Rule:**
  - Database row types come only from `supabase gen types` and are written to `lib/supabase/database.types.ts`, which is regenerated after every migration.
  - The AI output shapes come only from `lib/ai/schemas.ts`.
  - Question shape: `type` is `multiple_choice` | `short_answer`. Multiple-choice questions have `options text[]` (length 4), `correct_option int` and `explanation`. Short-answer questions have `model_answer`.

### AD-15 — Test layers [ADOPTED]

- **Binds:** PD-2, SM-4, FR-3, NFR-2
- **Prevents:** isolation and secret handling going untested, and each feature inventing its own tests.
- **Rule:**
  - **Vitest** covers logic and isolation:
    - For every user-data table and view, there is a test in which User B tries to read and write User A's rows through the user-session client and fails.
    - A test confirms that no server-only environment variable name appears in the client bundle.
  - **Mocking.** Claude is mocked at the `lib/ai` boundary.
  - **Playwright** runs end-to-end flows against dev:
    - Tier 1: register → upload → generate → quiz.
    - Q&A, once it ships.
    - Real Claude calls run only when deliberately started.

## Consistency Conventions

| Concern | Convention |
| --- | --- |
| Naming | Tables and columns `snake_case`, tables plural (`flashcards`). TypeScript `camelCase`. Types and components `PascalCase`. Files `kebab-case.ts(x)`. Server Actions are verbs (`registerDocument`, `startGeneration`). |
| Glossary | Code uses the PRD §3 terms in English (`Course`, `Document`, `Page`, `GenerationJob`, `WeakPoint`, `QaSession`), never synonyms. |
| IDs and time | Primary keys are `uuid` (`gen_random_uuid()`). Timestamps are `timestamptz` in UTC, displayed in `nb-NO`. "Per day" means a Europe/Oslo calendar day. |
| Action results | `{ ok: true, data } \| { ok: false, error: string }`. `error` is Norwegian text that is safe to show. Actions never throw to the client. |
| Status values | Postgres `text` with a `check` constraint, using exactly the values in AD-5, AD-6, AD-8, AD-9 and AD-11. |
| Ownership of writes | `documents.status` and the document settings are written by `features/documents` and `startGeneration`. Job rows and material produced by a job are written by `features/generation`. Material edits are written by `features/material`. `flashcard_marks` is written by `features/review`. Attempts and answers are written by `features/quiz`. `ai_calls` is written by `lib/ai`. |
| UI language | Norwegian (Bokmål) strings directly in components, with no i18n framework. Study Material and Answers use the Document's `output_language`. |
| Section detection | The `summaries` step finds Sections from headings and slide titles in `document_pages`, falling back to groups of consecutive pages. |
| Logging | `console` JSON lines `{ event, userId, documentId?, jobId? }`. Never Document text, user answers, Q&A content, passwords or keys. |
| Config | Environment variables only: `AI_MODEL`, `ANTHROPIC_API_KEY`, `SUPABASE_SECRET_KEY`, and the starter's `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. |
| Responsive and accessible UI | Tailwind + the starter's shadcn/ui components. Layouts are mobile-first (NFR-5). Interactive elements are native or shadcn controls, keyboard-operable and labelled (NFR-6). |

## Stack

Versions checked against the npm registry and the starter on 2026-10-19. Once the starter is generated, its `package.json` takes precedence for anything it pins.

| Name | Version |
| --- | --- |
| Node.js (local + Vercel runtime) | 24.x |
| next | 16.4.2 |
| @supabase/supabase-js | 2.118.0 |
| @supabase/ssr | 0.12.7 |
| supabase (CLI) | 2.121.0 |
| @anthropic-ai/sdk | 0.135.0 |
| Claude model (default / fallback) | claude-haiku-5-5 / claude-sonnet-5-5 |
| unpdf | 1.9.1 |
| react-pdf (source view only; bundles pdfjs-dist 6.3.289) | 11.0.0 |
| zod | 4.6.7 |
| tailwindcss | ^3.4.1 (starter pin; do not upgrade to v4 in v1) |
| typescript | ^5 (starter pin) |
| vitest | 5.0.5 |
| @playwright/test | 1.64.1 |

## Structural Seed

**Deployment and environments**

```mermaid
flowchart LR
  user["Browser (desktop / phone)"] -->|HTTPS| vercel["Vercel arn1: Next.js\n(Server Actions + after())"]
  user -->|direct file upload, RLS| storage[("Supabase Storage")]
  vercel -->|user session, RLS| sb[("Supabase eu-north-1\nPostgres · Auth · Storage")]
  vercel -->|secret key: generation + account only| sb
  vercel -->|HTTPS, server-only key| claude["Anthropic Claude API (outside EU)"]
  subgraph envs["Environments"]
    dev["next dev + Vercel Preview → Supabase dev"]
    prod["Vercel Production → Supabase prod"]
  end
```

**Generation pipeline (AD-5, AD-6)**

```mermaid
flowchart LR
  up["Browser → Storage"] --> reg["registerDocument: checks + extract to document_pages"]
  reg -->|scanned| rej["unsupported_scanned (stop)"]
  reg --> ready["documents: ready"]
  ready -->|user picks settings| start["startGeneration → job queued"]
  start --> s1["summaries"] --> s2["key_concepts"] --> s3["flashcards"] --> s4["quiz"] --> s5["grounding"] --> done["completed"]
  s1 & s2 & s3 & s4 & s5 -.->|error, timeout or stale heartbeat| failed["failed + reason; retry resumes at first step not done"]
```

**Core entities** (names and relationships only; migrations own the columns)

```mermaid
erDiagram
  USER ||--|| PROFILE : has
  USER ||--o{ COURSE : owns
  USER ||--o{ AI_CALL : logs
  COURSE ||--o{ DOCUMENT : contains
  DOCUMENT ||--o{ DOCUMENT_PAGE : has
  DOCUMENT ||--o{ GENERATION_JOB : runs
  DOCUMENT ||--o{ SUMMARY_POINT : yields
  DOCUMENT ||--o{ KEY_CONCEPT : yields
  DOCUMENT ||--o{ FLASHCARD : yields
  DOCUMENT ||--o{ QUESTION : yields
  FLASHCARD ||--o| FLASHCARD_MARK : marked
  COURSE ||--o{ QUIZ_ATTEMPT : has
  DOCUMENT |o--o{ QUIZ_ATTEMPT : scopes
  QUIZ_ATTEMPT ||--o{ QUESTION_ANSWER : records
  QUESTION ||--o{ QUESTION_ANSWER : answered_in
```

**Source tree**

```text
app/                    # routes: auth, courses/[courseId], documents/[documentId] (+ /sammendrag, /nokkelbegreper, /flashcards)
features/
  account/              # notice acknowledgement, delete account (FR-1,2,4,8)
  courses/              # FR-5
  documents/            # upload, registerDocument, extraction, delete (FR-6,7,9)
  generation/           # startGeneration, retry, job runner + steps (FR-10..16, FR-19)
  material/             # view/edit/delete items, source view (FR-17,18,28,29)
  review/               # Review Sessions, flashcard_marks (FR-20,21)
  quiz/                 # quiz, server scoring, attempts, weak points (FR-22..27)
  qa/                   # Document Q&A (FR-30..32)
lib/
  ai/                   # gateway, schemas.ts, grounding.ts, caps (AD-7)
  supabase/             # server.ts, client.ts (starter), admin.ts (AD-3), database.types.ts
supabase/
  config.toml           # auth settings per environment (AD-1)
  migrations/           # schema, RLS, weak_points view, replace_material()
tests/                  # vitest (unit, isolation) + e2e (playwright)
```

## Capability → Architecture Map

| Capability / Area | Lives in | Governed by |
| --- | --- | --- |
| Accounts, notice and isolation (FR-1–FR-4, FR-8) | `features/account`, starter auth | AD-1, AD-2, AD-3, AD-5, AD-10 |
| Courses and Documents (FR-5–FR-7, FR-9) | `features/courses`, `features/documents` | AD-2, AD-5, AD-10 |
| Generation (FR-10–FR-16) | `features/generation`, `lib/ai` | AD-6, AD-7, AD-11 |
| Sources and grounding (FR-17–FR-19) | `lib/ai/grounding.ts`, `features/generation`, `features/material` | AD-5, AD-7, AD-8 |
| Flashcard review (FR-20, FR-21) | `features/review` | AD-2, AD-11 |
| Quiz and Weak Points (FR-22–FR-27) | `features/quiz`, `lib/ai` (FR-24) | AD-7, AD-9 |
| Editing (FR-28, FR-29) | `features/material` | AD-8, AD-10, AD-11 |
| Document Q&A (FR-30–FR-32) | `features/qa`, `lib/ai` | AD-5, AD-7, AD-8, AD-12 |
| Security and secrets (NFR-2–NFR-4) | `lib/supabase`, environment config | AD-2, AD-3, AD-13, AD-15 |
| Responsive and accessible UI (NFR-5, NFR-6) | all feature components | Conventions (responsive and accessible UI) |
| Cost and telemetry (§6.2, NFR-8, FR-19 flagged share) | `lib/ai`, `ai_calls`, `generation_jobs` grounded counts, `generation_job_report`, `scripts/generation-job-report.mjs` | AD-7 |
| QA evidence (PD-2) | `tests/` | AD-15 |
| AI-use log and reflection material (PD-1, PD-3) | `.docs/` (process, not code) | Outside this spine |

## Deferred

- **Queue service (Inngest / Trigger.dev):** adopt only if real Documents keep failing on the 300-second Vercel limit after retries. The AD-6 job model stays the same either way.
- **Realtime or polling for job status:** decided 2026-11-13 (Story 2.2): **Realtime**. `generation_jobs` is in the `supabase_realtime` publication (migration `20261113120000_generation_progress.sql`), and the Document page subscribes to its job row; RLS limits every subscriber to their own rows. No polling; if the subscription fails, the page asks the student to reload. Either way, the client reads only the job row (AD-6).
- **Final model choice:** Haiku 5.5 is the default. Switch `AI_MODEL` to Sonnet 5.5 if the SM-2 review or the Norwegian quality check (NFR-7) fails, after re-checking the §6.2 cost cap. The estimate leaves out thinking tokens, Haiku costs 5x above 100K prompt tokens, and the five steps do not share one cache entry, so measure real `ai_calls` costs on the first 30-page Document.
- **Processing Notice text (FR-8):** before writing it, confirm Anthropic's current API retention period and no-training terms from primary sources. The notice must name the provider, say that AI processing happens outside the EU, and warn against uploading third-party personal data. This blocks the FR-8 text, not the build.
- **Column-level schema, prompt text, segment size for `.txt`/`.md`:** owned by the migrations and the code.
- **Visual design and UI voice:** `bmad-ux`.
- **Operations:**
  - The Supabase free plan pauses after 7 days idle, so wake prod before user tests and the demo.
  - Backups, monitoring beyond the Vercel and Supabase dashboards, and log retention are not needed for a course project. Revisit if real users arrive.
- **Out of v1 scope (PRD §9.2):** Q&A across a Course, saved Q&A history, spaced repetition and OCR.
