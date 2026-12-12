---
title: 'Story 1.6: Slette dokumenter'
type: 'feature'
created: '2026-11-11'
status: 'done'
route: 'dispatch'
review_loop_iteration: 0
baseline_commit: '52b9999c5ffe03b2120edce05dcfb274ae3222ff'
context:
  - '{project-root}/.docs/implementation-artifacts/epic-1-context.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** A student cannot delete a Document, deleting a Course leaves its files in Storage, a Document whose extraction was cut off stays "Leser filen …" forever, and files that never got a `documents` row stay in Storage unseen (FR5, FR9; Story 1.4 deferred items).

**Approach:** Add `deleteDocument` in `features/documents` (row + its Storage object; pages cascade) behind a "Slett" button with confirmation on every Document card, make `deleteCourse` remove its Documents' Storage objects in the same action, treat a Document stuck in `extracting` past a time limit as failed so it can be deleted, and remove the student's own Storage objects that have no `documents` row.

## Boundaries & Constraints

**Always:** All code uses the user-session client (RLS and the Storage policies limit it to the caller's own rows and prefix); no admin client. `deleteDocument` lives in `features/documents` and follows the action shape (zod → `getUser()` → safe Norwegian result, never throws, revalidate on success). Order for both deletes: read the Storage paths, delete the row(s) (cascade does the rest), then remove the objects; a failed object removal does not fail the action (the orphan cleanup catches it). `deleteCourse` gets the paths through `features/documents/index.ts` (courses → documents, no cycle). Orphan cleanup only touches objects under the caller's own prefix whose `<document_id>` folder has no `documents` row and whose newest object is older than 1 hour (an upload waiting for `registerDocument` is never removed). Confirmation uses `AlertDialog` like Course delete ("Slette dokumentet «{navn}»?", "Slett dokument" / "Avbryt"), errors inline. "Slett" is an `outline` button on every card: the only action for "Kan ikke leses", next to "Last opp på nytt" for "Noe gikk galt". Upload route sets an explicit `maxDuration` of 60 seconds. Same test style as Stories 1.4/1.5.

**Never:** No schema changes unless a migration is unavoidable. No account deletion or cleanup of deleted users' objects (no FR in Epic 1; stays deferred). No admin/service-role sweep across users. No change to extraction itself. No prod migration in implementation.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Delete Document | "Slett" → confirm | row, pages and Storage object gone; card disappears | N/A |
| Cancel | "Slett" → "Avbryt" | nothing changes | N/A |
| Delete any status | `ready`, `unsupported_scanned`, `extraction_failed`, stale `extracting` | deletable | N/A |
| Cross-user | B deletes A's Document id | nothing removed | "Fant ikke dokumentet." |
| Object removal fails | row deleted, Storage error | action ok; object left for the cleanup | N/A |
| Delete Course | Course with 3 Documents | Course, Documents, pages and all 3 objects gone | N/A |
| Stale extracting | `extracting` older than the limit | shown and deletable as failed | N/A |
| Fresh extracting | `extracting`, 30 s old | still "Leser filen …", no actions | N/A |
| Orphan | object with no row, 2 h old | removed | N/A |
| In-flight upload | object with no row, 2 min old | kept | N/A |
| No session | delete without a user | nothing removed | "Du må logge inn på nytt." |
| Stale write | `extracting` older than 10 min when a cleanup trigger runs | row set to `extraction_failed`; card "Noe gikk galt" with "Slett" + "Last opp på nytt" | N/A |

**Decisions (2026-11-11, human):**
- Spec kept whole (~1700 tokens accepted).
- Stuck `extracting` is written, not only displayed: a Document `extracting` for more than 10 minutes is set to `extraction_failed` in the database by `features/documents`. No migration: `extraction_failed` is already allowed by the status check, and `detected_language` is null for such rows. Any migration that turns out to be needed is shown to the human before it runs on dev or prod.
- Orphan Storage cleanup runs in both places: best effort when the student opens the upload page, and at the end of `deleteDocument` and `deleteCourse`.
- The stale-status write runs with every cleanup trigger and also, so the card itself heals, when the Course page lists Documents (confirmed by the human, 2026-11-11) (one `update … where status = 'extracting' and created_at < now() - 10 min` on the caller's own rows; the heavier Storage sweep stays limited to the two triggers above).

</frozen-after-approval>

## Code Map

- `features/courses/mutations.ts` -- `deleteCourseWith` (has the "Story 1.6" placeholder comment); `features/courses/actions.ts` -- `run()` revalidates `/courses` layout; `features/courses/components/delete-course-dialog.tsx` -- the `AlertDialog` pattern to copy.
- `features/documents/register.ts` -- `BUCKET`, `removeObject`, `requireUser`, `logEvent`; `queries.ts` -- `listDocuments` (`DOCUMENT_COLUMNS`, `toStatus`); `document-input.ts` -- `ActionResult`, messages, `DocumentStatus`; `actions.ts` -- `registerDocument` wrapper pattern; `index.ts` -- public surface.
- `features/documents/components/document-list.tsx` -- `STATUS_BADGE`, the "Story 1.6 adds Slett" note, "Last opp på nytt" link.
- `app/courses/[courseId]/page.tsx`, `app/courses/[courseId]/upload/page.tsx` -- where the list and the upload route live (`maxDuration`).
- Storage: objects are `<user_id>/<document_id>/<file>`; select/delete policies already allow the caller's own prefix; `storage.from(BUCKET).list(prefix)` lists one folder level.
- Tests: `tests/isolation/documents.test.ts`, `tests/isolation/courses.test.ts` (real users on dev, test admin client only for assertions/cleanup), `tests/unit/register-document.test.ts` (fake client recording `eq`), `tests/unit/course-*.test.ts`.

## Tasks & Acceptance

**Execution:**
- [x] `features/documents/delete.ts` -- `deleteDocumentWith(client, { id })`, `storagePathsForCourse(client, courseId)`, `removeObjects(client, paths)` -- FR9, AD-10
- [x] `features/documents/cleanup.ts` -- `failStaleExtracting(client, now)` (caller's rows `extracting` older than 10 minutes → `extraction_failed`, logged) and `removeOrphanObjects(client, now)` (caller's prefix, folders with no row and newest object older than 1 hour); both best effort, never throw; clock injectable for tests -- deferred items
- [x] `features/documents/actions.ts`, `index.ts` -- `"use server"` `deleteDocument(id)`; exports for courses
- [x] `features/courses/mutations.ts` -- `deleteCourseWith` removes the Course's objects (paths read before the delete) -- FR5
- [x] `features/documents/components/*` -- "Slett" + `AlertDialog` on every card ("Kan ikke leses": only action; "Noe gikk galt": next to "Last opp på nytt") -- UX-DR10
- [x] `app/courses/[courseId]/upload/page.tsx` -- `export const maxDuration = 60`; runs `failStaleExtracting` + `removeOrphanObjects` (best effort, never blocks the page)
- [x] `app/courses/[courseId]/page.tsx` (or `listDocuments`' caller) -- runs `failStaleExtracting` before listing
- [x] `features/documents/delete.ts`, `features/courses/mutations.ts` -- both deletes end with the cleanup (best effort; a cleanup failure never fails the delete)
- [x] `tests/unit/delete-document.test.ts`, `tests/unit/cleanup.test.ts` -- matrix rows with a fake client (ordering, object-removal failure, stale/fresh limits, orphan age)
- [x] `tests/isolation/documents.test.ts`, `courses.test.ts` -- A deletes a Document (row, pages, object gone); B cannot delete A's; deleting a Course with Documents leaves no rows or objects; orphan older than 1 h removed, fresh one kept (age via an object uploaded in the test and a clock injected into the cleanup) -- FR3
- [x] `.docs/ai-use-log.md`, `.docs/implementation-artifacts/deferred-work.md` -- entry; mark the two Story 1.4 items resolved except deleted users' objects

**Acceptance Criteria:**
- Given `npm run dev`, when a student deletes a Document and then a Course with Documents, then the cards and the Course disappear and the Storage bucket holds no objects for them.

## Implementation Notes

- Planning note (orchestrator): if a migration turns out to be unavoidable, the dev agent writes it and may run `npx supabase db push --dry-run` against dev only; the orchestrator applies it after the human's explicit yes.
- Orchestrator (2026-11-11): no migration was needed or written. `tsc`, `npm run lint`, `npm run build` (functions config shows `maxDuration: 60` for the upload route) and `npx vitest run` (19 files, 249 tests, incl. documents and courses isolation on dev) pass. Matrix audit: every row has a passing unit or isolation test except "Cancel" (Radix `AlertDialogCancel`) and the card rendering, which need a manual browser check. Beyond the task list: `listDocuments` also maps a stale `extracting` row to `extraction_failed` if the write failed; the upload page awaits the cleanup in parallel with `getNoticeAck`; `deleteCourse` deletes nothing if the paths cannot be read.
- Review patch (2026-11-11): a fresh `extracting` Document is refused on the server ("Dokumentet leses fortsatt inn. Prøv igjen om litt."); the cleanup caps list paging at 20 pages and orphan folders at 25 per run; failed object removals log `document_object_remove_failed` (ids only); tests cover the `courses` delete error branch and pin `maxDuration = 60` against the 10-minute stale limit. The patch made `removeDocumentObjects` able to throw after the row was deleted (caught by `tests/unit/course-actions.test.ts`); the orchestrator wrapped it so it never throws. No migrations. `tsc`, `npm run lint`, `npm run build`, `npx vitest run` (19 files, 257 tests) pass.

## Spec Change Log

## Review Triage Log

Pass 1 (2026-11-11). B = blind hunter, E = edge-case hunter, V = verification gap.

| # | Finding | Verdict | Evidence | Route |
|---|---------|---------|----------|-------|
| B1/E4 | Server deletes a fresh `extracting` Document | medium | Matrix "Fresh extracting: no actions" is enforced only in the UI; a direct call removes the row and object while `registerDocument` runs; direct guard with `isStaleExtracting` | patch |
| B2/B3/E2/E-claim | Pages and deletes await the whole Storage sweep | low | Awaited, so latency grows with the user's folder count; no failure path. Cap the work per run (bounded list pages and folders) instead of moving it after the response (cookie client inside `after()` unverified) | patch |
| E3 | `listAll` never ends if Storage keeps returning full pages | low | No page cap; same fix as above | patch |
| B5 | Failed object removal leaves no log trace | low | `removeObjects` result ignored; ids-only event is a direct addition | patch |
| B4 | Read + delete could be one round trip | low | Refactor; the gap is harmless (RLS, own row) | reject |
| B6 | Course delete does not log per Document | low | Audit nicety | reject |
| B7 | `features/documents/index.ts` exports low-level deletes | low | Storage policies limit them to the caller's prefix | reject |
| B8/V2 | No component test for card buttons and dialog | medium | Pre-verified (V); needs the DOM harness | reject (covered by the Story 1.3 deferred harness item) |
| B9 | Focus lost after a successful delete | low | Same as Course delete in Story 1.2; adds focus management | reject |
| B10 | Spec `in-review` vs sprint `in-progress` | false | Synced at presentation | reject |
| B11 | Decision sentence garbled | low | Introduced by the orchestrator's insertion of "(confirmed by the human…)"; wording restored, meaning unchanged | patch (done by orchestrator) |
| B12 | `maxDuration` 60 s unmeasured but deferred item marked resolved; stale limit not tied to it | low | Deferred item set to "partly resolved, timing open"; a test pins the stale limit well above the route's `maxDuration` | patch |
| E1 | Not-found in the dialog leaves a stale card | low | Only after a delete in another tab; adds a branch (Story 1.2 B12/E4 rejected the same) | reject |
| E5 | Dialog stays busy if the action never settles | low | Network stall; same pattern as every dialog | reject |
| E6 | App clock vs database clock for the cutoffs | low | 10 min / 1 h margins dwarf NTP skew | reject |
| V1 | `courses` delete error branch no longer reached by tests | medium | Pre-verified: paths read fails first in the old tests; removing the branch keeps tests green | patch |
| V3 | Page wiring (cleanup calls, `maxDuration`) untested | medium | Pre-verified; no page-level tests | reject (covered by the deferred harness item; `maxDuration` pinned via B12's test) |

## Verification

**Commands:**
- `npm run build` -- expected: succeeds, no type errors
- `npm run lint` -- expected: no errors
- `npx vitest run` -- expected: all tests pass, including the new isolation cases

**Manual checks (if no CLI):**
- Browser: delete a "Klar", a "Kan ikke leses" and a "Noe gikk galt" Document (cancel once); delete a Course with Documents; check Storage in the dev dashboard.
