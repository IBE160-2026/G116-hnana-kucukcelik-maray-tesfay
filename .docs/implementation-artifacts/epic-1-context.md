# Epic 1 Context: Konto, kurs og trygg opplasting

<!-- Compiled from planning artifacts. Edit freely. Regenerate with compile-epic-context if planning docs change. -->

## Goal

Lay the foundation of AI Study Buddy: a project created from the official Next.js + Supabase starter, deployed to dev/prod environments in Stockholm, where a student can register, log in and see only their own data. The student can create and manage Courses, acknowledge a Processing Notice before anything is uploaded, and upload PDF/.txt/.md files that are limit-checked and extracted page by page into a single text source (`document_pages`). Scanned PDFs are explained instead of processed, and Documents and Courses can be deleted without leaving orphans. Every later epic (generation, quiz, Q&A) builds on these tables, the RLS pattern and the conventions set here.

## Stories

- Story 1.1: Registrering og innlogging på et oppsatt prosjekt
- Story 1.2: Opprette og administrere kurs
- Story 1.3: Varsel om databehandling før første opplasting
- Story 1.4: Laste opp PDF-er og få teksten hentet ut side for side
- Story 1.5: Tekstfiler, skannede PDF-er og språkgjenkjenning
- Story 1.6: Slette dokumenter

## Requirements & Constraints

- Register with email + password: password min 8 chars, duplicate email gives a clear Norwegian message, passwords never stored/logged in plain text, no email confirmation in v1. Login errors are generic (do not reveal whether the email exists). After logout, protected pages redirect to login.
- A user can only access their own Courses/Documents/pages/files; another user's resource by ID returns "not found"/"forbidden". Automated isolation tests cover every table, view and Storage.
- Courses: create, rename, delete (with confirmation), list. Names non-empty; duplicates allowed. Deleting a Course removes all its Documents and files.
- Upload: one or more PDF/.txt/.md files. Limits 20 MB and 150 pages, rejected with a message naming the limit; unsupported types rejected before upload. Limits live in one shared constant.
- Extraction keeps page mapping (text for page N). If most PDF pages have no text, the Document is "scanned / not supported" and nothing goes to the AI. Tables become text; images ignored.
- Processing Notice must be acknowledged before the first upload; no content reaches the AI provider before that. It names Anthropic, says processing happens outside the EU, warns against uploading others' personal data. Final wording stays `[PENDING]` until the provider's retention/no-training terms are checked.
- Secrets exist only server-side, never in browser code, responses or the repo. HTTPS everywhere. Every data access authorized against the owning user on the server.
- Upload flow must be keyboard-operable and meet basic WCAG 2.1 AA contrast and labelling.
- Course evidence: keep a PD-1 AI-use log in `.docs/` from Story 1.1 onwards.

## Technical Decisions

**Pinned stack** (starter's `package.json` wins for anything it pins): Node.js 24.x; next 16.4.2; @supabase/supabase-js 2.118.0; @supabase/ssr 0.12.7; supabase CLI 2.121.0; @anthropic-ai/sdk 0.135.0; Claude model claude-haiku-5-5 (fallback claude-sonnet-5-5); unpdf 1.9.1; react-pdf 11.0.0 (source view only, bundles pdfjs-dist 6.3.289); zod 4.6.7; tailwindcss ^3.4.1 (do not upgrade to v4); typescript ^5; vitest 5.0.5; @playwright/test 1.64.1.

**Starter and auth:** `npx create-next-app --example with-supabase` (Next.js, Supabase Auth via `@supabase/ssr` cookie sessions, shadcn/ui, Tailwind 3). Protected routes use the starter's `proxy.ts`. Auth settings (min password 8, email confirmation off) in `supabase/config.toml` per environment. No other DB, auth or file store.

**Environments:** two Supabase projects, `dev` and `prod`, both `eu-north-1`; Vercel Functions pinned to `arn1`. Vercel Production → prod; Preview and local `next dev` → dev. Secrets only in `.env.local` (git-ignored) and Vercel env vars. Env vars: `AI_MODEL`, `ANTHROPIC_API_KEY`, `SUPABASE_SECRET_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — only the last two may be `NEXT_PUBLIC_`.

**Schema discipline:** schema changes only via `supabase/migrations/*.sql`, applied with the CLI to dev first, then prod; never via the dashboard. Regenerate `lib/supabase/database.types.ts` with `supabase gen types` after every migration; never hand-write row types. PKs `uuid` (`gen_random_uuid()`), timestamps `timestamptz` UTC (shown in `nb-NO`), status columns are `text` + `check` constraint. Tables/columns `snake_case`, tables plural.

**RLS / isolation:** every user-data table (including children like `document_pages`) has non-null `user_id uuid references auth.users on delete cascade`, RLS on, single policy `user_id = auth.uid()` for select/insert/update/delete. Views use `with (security_invoker = true)`. Storage: private bucket, path `<user_id>/<document_id>/<filename>`, policy on first path segment. A migration missing these is incomplete. `profiles` row auto-created per new user; holds `processing_notice_ack_at`.

**Privileged client:** only `lib/supabase/admin.ts` (`SUPABASE_SECRET_KEY`, `sb_secret_…`, not legacy `service_role`); importable only by `features/generation` and `features/account`. Everything else uses the user-session client.

**Server Actions:** every mutation is a Server Action in `features/<name>/actions.ts` that validates with zod, calls `supabase.auth.getUser()` first, never throws to the client, and returns `{ ok: true, data } | { ok: false, error: string }` with Norwegian, safe-to-show errors. Exceptions: the starter's client sign-in/sign-up forms and browser→Storage file bytes. No route handlers in v1. Action names are verbs.

**Upload and extraction:** browser uploads straight to Storage, then calls `registerDocument(courseId, storagePath)`, which checks type/20 MB/150 pages (deleting the object on failure), extracts with `unpdf`, writes one `document_pages` row per page (`page_number` from 1), sets `detected_language` (Norwegian/English) and `documents.status` (`extracting|ready|unsupported_scanned|extraction_failed`). `.txt`/`.md` split into fixed-size segments, one row each. Later steps read text only from `document_pages`. Upload never starts generation. A shared server check (e.g. `requireNoticeAck()` in `features/account`) refuses notice-gated actions.

**Deletion:** every ownership FK is `on delete cascade` (user → profile/course; course → document; document → pages). `deleteDocument` / `deleteCourse` delete only the top row plus its Storage objects in the same action.

**Code layout:** `app/` routes; feature folders `account`, `courses`, `documents`, `generation`, `material`, `review`, `quiz`, `qa`; `lib/supabase/{server,client,admin,database.types}.ts`; `supabase/{config.toml,migrations/}`; `tests/`. Dependencies point downward; cross-feature imports only via `index.ts`, no cycles. Single writer per table: `courses` by `features/courses`; `documents`/`document_pages` by `features/documents`; notice ack by `features/account`. Files `kebab-case.ts(x)`, code uses English glossary terms (`Course`, `Document`, `Page`).

**Logging:** JSON lines `{ event, userId, documentId? }`; never document text, passwords or keys.

**Tests:** Vitest isolation test per table/view/Storage (User B fails to read/write User A's data via the user-session client); a test that no server-only env var name appears in the client bundle; Playwright E2E against dev.

## UX & Interaction Patterns

- `<html lang="nb">` (replace starter's `en`); all UI in Norwegian Bokmål, informal "du", strings directly in components (no i18n framework). Source text gets `lang` from `detected_language`.
- Theme: keep stock shadcn neutral palette, starter font, radii, light/dark mode — no restyling or brand colors. Add 10 verification tokens as CSS variables + Tailwind colors: light `status-verified #047857`, `status-verified-bg #ECFDF5`, `status-unverified #78350F`, `status-unverified-bg #FEF3C7`, `status-unverified-border #B45309`; dark `status-verified-dark #34D399`, `status-verified-bg-dark #022C22`, `status-unverified-dark #FDE68A`, `status-unverified-bg-dark #451A03`, `status-unverified-border-dark #B45309`. Green only for "Verifisert"; amber (never destructive red) only for "Ikke verifisert".
- Processing Notice: `Dialog` "Om databehandling" with "Jeg forstår". Until acknowledged, the dropzone is disabled (50% opacity) with "Du må lese om databehandling før du kan laste opp." Afterwards an "Om databehandling" link stays on the upload screen.
- Dropzone: dashed `Card`, labelled `<input type="file" multiple>` opened by "Velg filer", drag-and-drop as extra (`muted` bg on drag-over). One `Progress` per file; per-file failure "Opplastingen feilet." + "Prøv igjen" while others continue. Inline per-file errors name file and limit, linked via `aria-describedby`.
- Document card: file name, page count, status `Badge` — "Leser filen …" (`secondary`), "Klar" (`outline`), "Kan ikke leses" (`destructive`, only action "Slett", text "Denne PDF-en er skannet, så vi kan ikke lese teksten. Prøv en PDF med tekst."), "Noe gikk galt" (`destructive`, "Slett" + "Last opp på nytt"). "Slett" is an `outline` button.
- Course delete uses `AlertDialog` confirmation. Errors shown inline, never toast-only. Prefer `aria-disabled`/`aria-busy`/`readOnly` over `disabled` on focused controls; real buttons/links only; dialogs at most one level deep; mobile-first layouts.

## Cross-Story Dependencies

- 1.1 creates the project, environments, `profiles` table, theme tokens and test harness that all others use.
- 1.2 (`courses`) precedes 1.4 (Documents belong to a Course).
- 1.3 (notice ack + `requireNoticeAck()`) gates 1.4 upload; Epic 2 generation, Epic 3 short-answer evaluation and Epic 6 Q&A reuse the same check.
- 1.5 extends 1.4's `registerDocument`; 1.6 extends 1.2's `deleteCourse` to remove Storage objects.
- `document_pages` and `detected_language` are the sole text source and Output Language default for Epic 2 generation, the source view and Q&A. Isolation tests are extended in every later epic.
