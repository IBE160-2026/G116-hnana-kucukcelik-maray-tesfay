---
title: 'Story 1.4: Laste opp PDF-er og få teksten hentet ut side for side'
type: 'feature'
created: '2026-11-05'
status: 'done'
route: 'dispatch'
review_loop_iteration: 0
baseline_commit: '5b062e4afd1c6a2f0db14ceca85e76360f07ada8'
context:
  - '{project-root}/.docs/implementation-artifacts/epic-1-context.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The upload page is an inert shell: a student cannot get a PDF into a Course, and later stories have no text to work from (FR6, FR7).

**Approach:** Upload each picked or dropped PDF straight from the browser to a private Storage bucket at `<user_id>/<document_id>/<file>` with a progress bar per file, then call `registerDocument(courseId, storagePath)`, which checks limits, extracts text page by page with `unpdf` into `document_pages`, and sets `documents.status`. The Course page lists Documents as cards with status badges.

## Boundaries & Constraints

**Always:** Schema and Storage (bucket + policies) only via new migrations on dev, then `supabase gen types`. `documents` and `document_pages` follow AD-2 (non-null `user_id` cascade, RLS, single owner policy, explicit grants as in Stories 1.2/1.3) and are written only by `features/documents`; `documents.course_id` and `document_pages.document_id` cascade. `documents.status` is `text` + `check` with exactly `extracting|ready|unsupported_scanned|extraction_failed`. Private bucket; object policies match the first path segment to `auth.uid()`, and insert additionally requires the caller's notice ack (no content stored before FR8). `registerDocument` follows the action shape (zod → `getUser()` → `requireNoticeAck()` → user-session client → safe Norwegian result, never throws), validates that the path is `<caller id>/<uuid>/<file>` and the Course is the caller's. Limits (20 MB, 150 pages, PDF only) live in one shared constant used by browser and server. On a failed check the action deletes the object and returns an error naming the limit; no `documents` row is kept. Extraction writes one row per page, `page_number` from 1; any extraction error → `extraction_failed`. Pin `unpdf@1.9.1`. UI strings per EXPERIENCE.md/DESIGN.md; errors inline, linked with `aria-describedby`; logging only `{ event, userId, documentId }`.

**Never:** No `.txt`/`.md`, scanned-PDF detection or `detected_language` (Story 1.5). No delete action or Storage cleanup on Course delete (Story 1.6). No AI calls. No route handlers. No admin client. No prod migration in implementation.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Upload OK | acknowledged, 40-page text PDF | progress bar fills; Document `ready` with 40 `document_pages` rows (1–40); card "Klar" | N/A |
| Several files | 3 PDFs at once | each has its own progress and result | N/A |
| Wrong type | `notes.docx` picked | not uploaded | inline: names the file, "Bare PDF-filer støttes." |
| Too big | 24 MB PDF | not uploaded | inline: "Filen er for stor (24 MB). Grensen er 20 MB." |
| Too many pages | 180-page PDF | object deleted, no Document | server text naming 150 pages, shown for that file |
| Disguised type | `.pdf` that is not a PDF | object deleted, no Document | server text "Bare PDF-filer støttes." |
| Upload fails | network error on one file | "Opplastingen feilet." + "Prøv igjen" on that file; others continue | retry uploads that file again |
| Extraction fails | corrupt PDF | Document `extraction_failed`; card "Noe gikk galt" + "Last opp på nytt" | N/A |
| Not acknowledged | ack null | dropzone stays disabled (Story 1.3); Storage insert and `registerDocument` refused | "Du må lese om databehandling før du kan laste opp." |
| Foreign path / Course | path under B's id, or B's Course id | nothing written | "Fant ikke kurset." / safe generic text |
| Cross-user | B reads A's documents, pages or Storage object | 0 rows / no object | N/A |

**Decisions (2026-11-05, human):**
- Spec kept whole (~2100 tokens accepted).
- "Last opp på nytt" on a failed Document is only a link to the upload page; the failed card stays until it is deleted with Story 1.6's "Slett". No delete code in this story.
- Approved for implementation in the same session.
- `registerDocument` takes a third argument: `registerDocument(courseId, storagePath, fileName)`. The storage key is a sanitized ASCII name, so the original name (with æ, ø, å) cannot be read from the path; the action stores `fileName` in `documents.file_name`. Accepted instead of Storage object metadata (2026-11-05).

</frozen-after-approval>

## Code Map

- `features/account/index.ts` -- `requireNoticeAck(client)`; `features/account/components/upload-area.tsx` + `notice-dialog.tsx` -- the gated dropzone shell; replace the inert "Velg filer" with the real input/drag-drop and per-file list, keep the notice flow and the disabled state unchanged. Moving the upload part into `features/documents` (with `UploadArea` composing it) is fine.
- `app/courses/[courseId]/upload/page.tsx` -- server reads ack and Course; passes `courseId` and the user id the browser needs for the path.
- `app/courses/[courseId]/page.tsx` -- replace "Ingen dokumenter ennå." with the Document list (empty state keeps that text).
- `features/courses/*` -- pattern to copy (`*With(client)` logic, thin `"use server"` wrappers, `requireUser`, `revalidatePath("/courses", "layout")`, `ActionResult`).
- `supabase/migrations/*courses*.sql`, `*notice_ack*.sql` -- policy + grants shape; `profiles_keep_notice_ack` trigger exists.
- `components/ui/badge.tsx`, `card.tsx` exist; add stock `progress` via `npx shadcn@2.3.0 add progress` and pin `@radix-ui/react-progress` exactly.
- supabase-js `storage.upload` has no progress events: upload with `XMLHttpRequest` to `POST {SUPABASE_URL}/storage/v1/object/<bucket>/<path>` with the session's access token and the publishable key, using `xhr.upload.onprogress`.
- Storage keys reject many characters (e.g. æ, ø, å, spaces): store the original name in `documents.file_name`; build the key from a sanitized ASCII name.
- `supabase/config.toml` `[storage] file_size_limit = "50MiB"` is global; set the 20 MB limit and `application/pdf` on the bucket in the migration.
- Tests: `tests/isolation/courses.test.ts`, `notice.test.ts` (real users on dev), `tests/unit/*-actions.test.ts` (mocked `next/cache` and server client). Test PDFs are generated in the test (e.g. a minimal hand-written PDF string), not committed binaries.

## Tasks & Acceptance

**Execution:**
- [x] `supabase/migrations/<ts>_documents.sql` -- `documents(id uuid pk, user_id, course_id → courses cascade, file_name, storage_path unique, size_bytes, page_count null, status check, created_at)` and `document_pages(id, user_id, document_id → documents cascade, page_number ≥ 1, text, unique(document_id, page_number))`; indexes; RLS + owner policies; grants -- AD-2, AD-5
- [x] `supabase/migrations/<ts>_documents_storage.sql` -- private bucket `documents` (20 MB, `application/pdf`); policies on `storage.objects` for select/insert/delete: bucket matches and `(storage.foldername(name))[1] = auth.uid()::text`; insert also requires the caller's `processing_notice_ack_at` is not null -- AD-2, FR8
- [x] `lib/supabase/database.types.ts` -- regenerate -- AD-14
- [x] `package.json` -- add `unpdf@1.9.1`, `@radix-ui/react-progress` (exact); `components/ui/progress.tsx` stock
- [x] `features/documents/limits.ts` -- shared constants + browser-side `checkFile(file)` with the Norwegian messages -- FR6
- [x] `features/documents/register.ts` -- `registerDocumentWith(client, input)`: path/Course/ownership checks, download, PDF signature + size + page checks (delete object on failure), insert `extracting`, extract with `unpdf`, insert pages, set `ready` / `extraction_failed`, log events -- FR6, FR7
- [x] `features/documents/queries.ts` -- `listDocuments(client, courseId)` (newest first) -- FR7
- [x] `features/documents/actions.ts`, `index.ts` -- `"use server"` `registerDocument(courseId, storagePath, fileName)` (see Decisions); revalidate on success -- AD-4
- [x] `features/documents/components/*` -- file input ("Velg filer", labelled, `multiple`, `accept`), drag-and-drop (`muted` on drag-over), per-file row (name, `Progress`, then status or inline error, "Prøv igjen"), Document card (name, page count, badge `secondary` / `outline` / `destructive`, "Last opp på nytt" as a link to the upload page) -- UX-DR8, UX-DR10
- [x] `app/courses/[courseId]/upload/page.tsx`, `app/courses/[courseId]/page.tsx` -- wire the uploader and the Document list
- [x] `tests/unit/document-limits.test.ts` -- type/size checks and messages
- [x] `tests/unit/register-document.test.ts` -- with a fake client: path/Course rejection, not-acknowledged, page-limit and signature failures delete the object and return the limit text, extraction error → `extraction_failed`, DB errors → generic; action revalidates only on ok
- [x] `tests/isolation/documents.test.ts` -- real users on dev: A uploads a generated PDF to Storage and registers it → `ready`, pages 1..N; B cannot list/read A's documents, pages or Storage object, nor upload under A's prefix; anon nothing; unacknowledged user's Storage insert refused; deleting the Course cascades rows -- FR3
- [x] `.docs/ai-use-log.md` -- entry -- NFR12

**Acceptance Criteria:**
- Given `npm run dev`, an acknowledged student and a text PDF, when they upload it, then they see progress, then "Klar" with the right page count on the Course page.
- Given keyboard only, when the student opens "Velg filer", then the native file dialog opens and errors are announced via the linked description.

## Implementation Notes

- Planning note (orchestrator): the dev agent writes the migrations and may run `npx supabase db push --dry-run` against dev, but must not run the real `db push` or `supabase gen types`. The orchestrator applies them after the human's explicit yes. Until then, type errors caused only by the missing tables are expected; report them (no hand-edited types, no casts). Tests that need the tables may fail until then.
- Dev agent (2026-11-05): beyond the task list, the documents migration adds `unique (id, user_id)` to `courses` and uses composite foreign keys `(course_id, user_id)` / `(document_id, user_id)`, so a raw API call cannot attach a row to another user's Course or Document (plain FK checks ignore RLS), plus a `storage_path` shape check. `UploadArea` moved from `features/account` to `features/documents` (documents depends on account, not the reverse). Upload uses XHR to the Storage REST endpoint for progress; 413/415/403 are mapped to the size, PDF-only and notice messages. A Document can stay `extracting` if the server stops mid-extraction (no recovery in this story). Test PDFs are generated in `tests/helpers/pdf.ts`.
- Orchestrator (2026-11-05): after the human's yes, the dry run showed only `20261105140000_documents.sql` and `20261105141000_documents_storage.sql`; both applied to dev, types regenerated. `npm run lint`, `npm run build`, `npx vitest run` (14 files, 156 tests, incl. Storage isolation on dev) pass. Matrix audit: server/data/limit rows are covered by `tests/isolation/documents.test.ts`, `tests/unit/register-document.test.ts`, `tests/unit/document-limits.test.ts`. Browser-only rows (per-file progress, several files, "Prøv igjen" after a failed upload, cards "Klar"/"Noe gikk galt" on the Course page) have no automated test (no DOM harness, deferred in Story 1.3) and need a manual browser check.
- Review patch (2026-11-05): register keeps the object on a `23505` insert, ends a pages-insert failure as `extraction_failed`, removes the object on Course-lookup and download errors, and makes text well-formed; the uploader passes `aria-valuenow`, keeps the live region rendered, maps 403 to a retryable upload failure, always cancels drag events on the card and ignores a retry while a row is busy; Storage status parsing and error mapping are pure helpers with unit tests; isolation test checks newest-first with two Documents; unit fake records `eq` filters. No new migrations. `tsc`, `npm run lint`, `npm run build`, `npx vitest run` (14 files, 167 tests) pass.

## Spec Change Log

## Review Triage Log

Pass 1 (2026-11-05). B = blind hunter, E = edge-case hunter, V = verification gap.

| # | Finding | Verdict | Evidence | Route |
|---|---------|---------|----------|-------|
| B1/E1 | Concurrent duplicate register: the losing insert deletes the winner's object | low | Read-then-insert race; only reachable with two calls for one path (the UI makes one per upload); fix is one condition on `23505` | patch |
| B2/E2/E-claim | Pages-insert failure marks `extraction_failed` but returns generic, retryable error | medium | Spec: any extraction error → `extraction_failed`; retry creates a second Document while the failed one stays; no revalidate | patch |
| B3/B9 | Document stuck in `extracting` if the final update fails or the function stops/times out; no `maxDuration` | medium (unverified for timeouts) | No recovery or sweep; card shows "Leser filen …" forever and cannot be deleted before 1.6 | defer |
| B4/E3/E9/E-claim | Object orphaned when register fails on a Course or download error | low | Those generic paths return before `removeObject`; the object is the caller's and unregistered; direct addition | patch |
| B4/E3/E4 | Object orphaned when "Prøv igjen" re-uploads under a new path after a failed register, or the page unmounts between upload and register; Storage outlives user deletion | low | Client-side state and account deletion; belongs with Story 1.6's Storage cleanup | defer |
| B5 | Storage insert policy has no quota or path-shape check | low | Only abusable by a deliberate, acknowledged user under their own prefix; fix adds policy complexity | reject |
| B6 | Progress bar has no `aria-valuenow` | medium | Stock `progress.tsx` does not pass `value` to Radix Root; per-file progress is an AC; Radix lets the caller pass aria props | patch |
| B7 | Error live region is `display:none` while empty | low | `empty:hidden` on the `aria-live` list; announcement of later errors unreliable; direct class change | patch |
| B8/E6 | Every Storage 403 shown as the notice message, not retryable | medium | Upload is only possible in an acknowledged UI, so a 403 is an auth/RLS failure; student is told to read the notice | patch |
| B10 | Unit fake ignores `eq` filters | low | An update without `.eq("id", …)` would pass; direct test assertions | patch |
| B11/V2 | Upload status parsing and `uploadErrorFor`/retry mapping untested | medium | Pre-verified (V): no test imports them; swapping cases keeps all tests green; node-testable as pure helpers | patch |
| V1 | `listDocuments` order never observed | medium | Pre-verified (V): every list has ≤ 1 row; flipping the order keeps tests green | patch |
| B12 | Empty `.pdf` gets "Bare PDF-filer støttes." | low | Unlikely; needs a new message | reject |
| B13/E5 | Dropping a file on the disabled dropzone opens the PDF and leaves the page | low | `onDragOver`/`onDrop` skip `preventDefault` when not acknowledged; direct fix on the card (whole-page drop guard rejected: adds window handlers) | patch |
| B14 | Docs contradict: task line says two arguments; AI-use log says approval pending; statuses; empty logs | low | Task line and log fixed by the orchestrator; sprint status is synced at presentation; triage log filled here | patch (done by orchestrator) |
| B15 | `fileName` barely validated | low | Display-only, React escapes it, caller's own row | reject |
| B16 | Rejection logging uneven | low | Negligible | reject |
| E7 | Double "Prøv igjen" starts two uploads for one row | low | No phase guard on retry; direct guard | patch |
| E8 | `markFailed` matching 0 rows returns ok | low | Needs a concurrent delete (none exists before 1.6) | reject |
| E10 | Lone UTF-16 surrogates in extracted text fail the pages insert | low | Odd PDFs can produce them; `toWellFormed()` is a direct correction | patch |
| E11 | Missing `NEXT_PUBLIC_SUPABASE_URL` in the browser | false | Required by every Supabase client in the app; the app does not start without it | reject |

## Verification

**Commands:**
- `npm run build` -- expected: succeeds, no type errors
- `npm run lint` -- expected: no errors
- `npx vitest run` -- expected: all tests pass, including `tests/isolation/documents.test.ts`

**Manual checks (if no CLI):**
- Browser: upload 2 PDFs at once (progress each), a 24 MB file and a `.docx` (inline errors), a corrupt PDF ("Noe gikk galt"); Course page shows the cards.
