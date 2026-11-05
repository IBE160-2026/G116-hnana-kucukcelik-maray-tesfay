---
title: 'Story 1.3: Varsel om databehandling før første opplasting'
type: 'feature'
created: '2026-11-05'
status: 'done'
route: 'dispatch'
review_loop_iteration: 0
baseline_commit: '268cc51e38903477a6b8747ce2e6f6a186bdd3d6'
context:
  - '{project-root}/.docs/implementation-artifacts/epic-1-context.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Nothing tells a student that uploaded material goes to an external AI provider (Anthropic, outside the EU), and nothing stops content from reaching it before they have been told (FR8, NFR9). Story 1.4's upload needs that gate in place first.

**Approach:** Add `profiles.processing_notice_ack_at`, a `features/account` Server Action `acknowledgeProcessingNotice` that sets it, and a shared server check `requireNoticeAck()` that later notice-gated actions call. Add an upload page `/courses/[courseId]/upload`, reached from a "Last opp" button on the Course page: a disabled dropzone with the explanation line and an "Om databehandling" `Dialog` with "Jeg forstår" until the student has acknowledged, then an enabled dropzone shell and a persistent "Om databehandling" link.

## Boundaries & Constraints

**Always:** Schema only via a new migration on dev, then `supabase gen types`. The ack column is written only by `features/account` (action sets it once, server time, never cleared; acknowledging twice keeps the first time). Action shape as in Story 1.2: zod (where there is input) → `getUser()` first → user-session client → `{ ok, data } | { ok: false, error }` with safe Norwegian text, never throws. `requireNoticeAck(client)` returns `{ ok: true } | { ok: false, error: "Du må lese om databehandling før du kan laste opp." }` and is exported from `features/account/index.ts`. Notice text is exactly the decided text below, with no `[PENDING]` marker. UX-DR9 strings exactly: "Om databehandling", "Jeg forstår", "Du må lese om databehandling før du kan laste opp." Dropzone per DESIGN.md (dashed `Card`, "Velg filer", 50% opacity + line when disabled), `aria-disabled` not `disabled`. Stock shadcn files unchanged; hide the stock English close button from the caller as in Story 1.2.

**Never:** No file selection, Storage or `documents` work (Story 1.4). No AI calls. No change to `features/courses` behaviour beyond adding the "Last opp" button to the Course page. No prod migration in implementation.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| First visit | ack null, opens `/courses/<id>/upload` | dialog opens on arrival; dropzone disabled with the line | N/A |
| Foreign/unknown Course | upload route for B's or an unknown/malformed id | 404 ("Fant ikke siden"), no notice shown | `notFound()` |
| Enabled shell | ack set | "Velg filer" shown with "Opplasting kommer snart."; nothing is uploaded | N/A |
| Acknowledge | clicks "Jeg forstår" | ack set; dialog closes; dropzone enabled; link shown | action error shown inline in the dialog, stays disabled |
| Dismiss | closes dialog without acknowledging (Esc / outside) | ack stays null; dropzone disabled; "Om databehandling" reopens it | N/A |
| Already acknowledged | ack set, opens upload page | no automatic dialog; link reopens notice with "Lukk" | N/A |
| Acknowledge twice | ack set, action called again | `ok`, first timestamp kept | N/A |
| Gate refuses | `requireNoticeAck` with ack null | `ok: false` | "Du må lese om databehandling før du kan laste opp." |
| Gate allows | ack set | `ok: true` | N/A |
| No session | action / gate without a user | nothing written | "Du må logge inn på nytt." |
| Cross-user | B tries to set or read A's ack | 0 rows; A unchanged | N/A |

**Decisions (2026-11-05, human):**
- Spec kept whole (~1700 tokens accepted).
- Dropzone = shell: once acknowledged, "Velg filer" is shown with the line "Opplasting kommer snart." and does nothing until Story 1.4.
- Upload area = own route `/courses/[courseId]/upload`, reached from a "Last opp" button on the Course page; the notice dialog opens on arrival while ack is null.
- Notice text is final now (no `[PENDING]`), exactly:

  «Når du laster opp pensum her, sendes innholdet til Anthropic, selskapet bak KI-modellen som lager studiemateriellet. Behandlingen skjer utenfor EU/EØS. Anthropic bruker ikke dataene dine til å trene opp modellene sine, og vi sender bare det som trengs for å lage sammendrag, flashcards og quiz. Ikke last opp dokumenter med andre personers personopplysninger — bare ditt eget pensum og dine egne notater.»

  Checked 2026-11-05 against Anthropic's primary sources: under the Commercial Terms, API inputs/outputs are not used for training by default; standard API retention is 30 days (privacy.claude.com, docs.anthropic.com). This resolves the spine's Deferred "Processing Notice text" item.

</frozen-after-approval>

## Code Map

- `supabase/migrations/20261027180000_profiles.sql`, `…190000_profiles_privileges.sql` -- `profiles` has `user_id`, `created_at`; RLS `profiles_owner_all`; `authenticated` has select/update, no insert/delete. New migration only adds the nullable `timestamptz` column.
- `features/courses/mutations.ts`, `actions.ts` -- pattern to copy: logic in `*With(client)` functions (testable with real users), thin `"use server"` wrappers, `requireUser` (retryable fetch error → generic, else session gone), `revalidatePath(..., "layout")` on success.
- `features/courses/course-input.ts` -- message constants and `ActionResult<T>`; account keeps its own messages (no cross-feature internals).
- `features/courses/components/rename-course-dialog.tsx` -- Dialog usage incl. `className="[&>button:last-child]:hidden"` for the English close label.
- `app/courses/[courseId]/page.tsx` -- `CourseContent` inside `Suspense` (`cacheComponents`), session check, `getCourse` → `notFound()`; add only the "Last opp" button. The new upload route copies this structure (`AppHeader`, back link, `Suspense`) and imports `getCourse` from `@/features/courses`.
- `app/not-found.tsx`, `app/courses/error.tsx` -- Norwegian 404 / error boundary already cover the new route.
- `tests/isolation/profiles.test.ts`, `tests/isolation/courses.test.ts`, `tests/unit/course-mutations.test.ts`, `tests/unit/course-actions.test.ts` -- structures to mirror (real users on dev, fake client for failure paths, mocked `next/cache` / server client).

## Tasks & Acceptance

**Execution:**
- [x] `supabase/migrations/<ts>_profiles_notice_ack.sql` -- add `processing_notice_ack_at timestamptz` (nullable, no default); check with `npx supabase db push --dry-run` only (see Implementation Notes) -- FR8
- [x] `lib/supabase/database.types.ts` -- regenerate -- AD-14
- [x] `features/account/notice.ts` -- messages, `getNoticeAck(client)`, `acknowledgeNoticeWith(client)` (update own row where ack is null; already set → ok with stored value), `requireNoticeAck(client)` -- FR8, AD-5
- [x] `features/account/actions.ts` -- `"use server"` `acknowledgeProcessingNotice()`; revalidate on success -- AD-4
- [x] `features/account/index.ts` -- public exports (`requireNoticeAck`, action, upload-area component)
- [x] `features/account/components/*` -- notice dialog (decided text verbatim, "Jeg forstår" while unacknowledged / "Lukk" after, inline error, busy guard, opens on arrival when ack is null) and upload area (dropzone shell: disabled + line until ack; then "Velg filer" + "Opplasting kommer snart.", inert; "Om databehandling" link) -- FR8, UX-DR9
- [x] `app/courses/[courseId]/upload/page.tsx` -- new route: same structure as the Course page, `getCourse` → `notFound()`, heading "Last opp pensum for kurset" + Course name, back link to the Course, renders the upload area with the ack read on the server -- FR8
- [x] `app/courses/[courseId]/page.tsx` -- add a "Last opp" button linking to the upload route -- FR8
- [x] `tests/isolation/notice.test.ts` -- new user has null ack; gate refuses; acknowledge sets it; second call keeps first time; gate allows; B cannot read or set A's ack; no session → session-gone -- FR3, FR8
- [x] `tests/unit/notice-actions.test.ts` -- action revalidates only on ok; DB/network failure → generic message
- [x] `.docs/ai-use-log.md` -- entry for this story -- NFR12

**Acceptance Criteria:**
- Given `npm run dev` and a new account, when the student clicks "Last opp" on a Course, then the upload page shows the dialog and disabled dropzone; after "Jeg forstår" and a reload, the dialog no longer opens by itself.
- Given keyboard only, when the dialog opens, then focus is inside it, "Jeg forstår" is reachable, and focus returns to the trigger on close.

## Implementation Notes

- Planning note (orchestrator): the dev agent writes the migration and may run `npx supabase db push --dry-run` against the linked dev project, but must not run the real `db push` or `supabase gen types`. The orchestrator applies the migration to dev after the human's explicit yes, then regenerates types and runs Verification. Until then, type errors caused only by the missing column are expected; report them instead of working around them (no hand-edited types, no casts).
- Dev agent (2026-11-05): logic in `features/account/notice.ts` (`getNoticeAck`, `acknowledgeNoticeWith`, `requireNoticeAck`), thin action in `actions.ts`, `NoticeDialog` + `UploadArea` components, new upload route, "Last opp" button on the Course page. The ack time comes from the Next.js server clock (PostgREST cannot set `now()` on a no-default column). "Set once / never cleared" is enforced in app code only: `authenticated` has update on `profiles`, so a direct API call could change the caller's own ack. The explanation line sits under the dimmed Card so it keeps full contrast. Its `db push --dry-run` could not connect: both Supabase projects were paused (INACTIVE).
- Orchestrator (2026-11-05): after the human restored dev and said yes, the dry run showed only `20261105120000_profiles_notice_ack.sql`; it was applied to dev and types regenerated. `npm run lint`, `npm run build` and `npx vitest run` (11 files, 104 tests) pass. Matrix audit: data-layer rows are covered by `tests/isolation/notice.test.ts` and `tests/unit/notice-actions.test.ts`; UI rows were checked against `next start` with real dev sessions (unacknowledged → gate line + "Velg filer" + link; acknowledged → "Opplasting kommer snart."; B / unknown / malformed id → not-found with `noindex`, Course name absent; no session → redirect to login). Dialog open-on-arrival, dismiss, "Lukk", keyboard focus and the 50% dimming need a browser check (the Dialog renders in a client portal).
- Review patch (2026-11-05): new migration `20261105130000_profiles_notice_ack_guard.sql` adds the `profiles_keep_notice_ack` `BEFORE UPDATE` trigger (keeps a set ack, stores `now()` on first ack), so set-once and database time hold even for direct API calls. Applied to dev after the human's yes (dry run: only that migration); types regenerated. New isolation tests (A cannot clear or back-date their own ack; a far-past client value is replaced by database time) and unit tests for the zero-row-update paths. `npm run lint`, `npm run build`, `npx vitest run` (11 files, 108 tests) pass.

## Spec Change Log

## Review Triage Log

Pass 1 (2026-11-05). B = blind hunter, E = edge-case hunter, V = verification gap.

| # | Finding | Verdict | Evidence | Route |
|---|---------|---------|----------|-------|
| B1/E1/E4/E5/V-o1/B2/B6 | "Set once / never cleared" and "server time" hold only in app code: a user can clear, back-date or reset their own ack with a direct PATCH; time comes from the app clock | medium | `authenticated` has update on `profiles` (Story 1.1 grants) and RLS allows the own row; the migration adds only the column. Later gates (1.4 upload, generation) trust the column as proof of disclosure. Smallest fix: a `BEFORE UPDATE` trigger (no new API surface) | patch |
| B3 | No notice version stored | low | Not in intent; would add a column and a check | reject |
| B4 | Notice text omits retention, USA, transfer basis, policy link | low | The text was decided verbatim by the human; changing it edits the frozen intent | reject |
| B5 | "30-day" retention may be outdated | maybe-false | Reviewer was unsure; checked 2026-11-05 against privacy.claude.com / docs.anthropic.com (30 days standard). The notice text does not state a retention period; it would only be `low` if wrong | reject |
| B7 | Unit test cannot reach the paths after a zero-row update | low | `fakeClient` answers every query alike; `stored.error` and "already stored" branches untested; direct test addition | patch |
| B8/V1 | UI gating (auto-open, dismiss, "Lukk", focus, dimming) has no automated test | medium | Pre-verified (V): flipping `acknowledged` or `useState(!acknowledged)` keeps all tests green; no component-test harness exists; server gate is tested | defer |
| B9 | sprint-status `in-progress` while spec `in-review` | false | Sprint status is synced to `review` at the presentation step | reject |
| B10 | `getNoticeAck` relies on RLS alone (no `user_id` filter) | low | Single-row policy guarantees one row today; fix adds a user lookup | reject |
| B11 | Enabled "Velg filer" does nothing; close-button selector depends on stock markup | low | Inert shell is the human's decision, with "Opplasting kommer snart." linked via `aria-describedby`; stock shadcn files are vendored and only change when re-added | reject |
| E2/E3 | Missing `profiles` row makes acknowledging fail forever | false | Story 1.1's `on_auth_user_created` trigger creates the row with the user; no users predate it (Story 1.1 B5) | reject |
| V-o2 | No-session test does not check that nothing was written | low | RLS blocks anon writes (`anon` has no grant); negligible | reject |

## Verification

**Commands:**
- `npm run build` -- expected: succeeds, no type errors
- `npm run lint` -- expected: no errors
- `npx vitest run` -- expected: all tests pass, including `tests/isolation/notice.test.ts`

**Manual checks (if no CLI):**
- Browser: first visit → dialog + disabled dropzone; dismiss → still disabled; "Jeg forstår" → enabled + link; link reopens with "Lukk".
