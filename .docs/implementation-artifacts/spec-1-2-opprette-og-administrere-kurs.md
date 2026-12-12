---
title: 'Story 1.2: Opprette og administrere kurs'
type: 'feature'
created: '2026-10-28'
status: 'done'
route: 'dispatch'
review_loop_iteration: 0
baseline_commit: '91f8475d8e4f783b125b2c0236146117e5eba3ed'
context:
  - '{project-root}/.docs/implementation-artifacts/epic-1-context.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** A logged-in student lands on an empty `/courses` placeholder and has nowhere to organize material; Story 1.4 (upload) needs a Course to put Documents in.

**Approach:** Add a `courses` table under the AD-2 RLS pattern, written only by zod-validated Server Actions in `features/courses` (`createCourse`, `renameCourse`, `deleteCourse`), and turn `/courses` into the student's Course list with create, rename (`Dialog`) and delete (`AlertDialog` confirmation). Isolation tests prove User B cannot read, rename or delete User A's Courses, and that A's Course by ID is "not found" for B.

## Boundaries & Constraints

**Always:** Schema only via a new `supabase/migrations/*.sql` applied to dev with the CLI, then `supabase gen types`. `courses` follows AD-2 exactly (non-null `user_id` → `auth.users` on delete cascade, RLS on, one policy `user_id = (select auth.uid())` using + with check) plus explicit grants (project does not auto-grant): `authenticated` select/insert/update/delete, `service_role` all, `anon` nothing. Every action: zod parse → `supabase.auth.getUser()` first → user-session client → returns `{ ok: true, data } | { ok: false, error }` with Norwegian safe text, never throws. Names trimmed, 1–100 chars, duplicates allowed. Norwegian "du" copy directly in components; stock shadcn components unchanged (add `alert-dialog`, `dialog` via `shadcn add`).

**Never:** No route handlers. No admin/secret-key client in `features/courses`. No Documents, uploads or Storage (Stories 1.4–1.6; `deleteCourse` gets Storage cleanup in 1.6). No toast-only errors. No prod migration in this story's implementation (applied to prod with the user at rollout).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Create OK | name "IBE160" | Course appears in the list | N/A |
| Empty name | "" or only spaces | nothing saved | "Kursnavnet kan ikke være tomt." |
| Too long | > 100 chars after trim | nothing saved | "Kursnavnet kan ha maks 100 tegn." |
| Duplicate | name equal to an existing Course | second Course created | N/A |
| Rename OK | existing Course, new valid name | new name saved and shown | same name errors as create |
| Delete | "Slett" → `AlertDialog` → "Slett kurs" | Course removed; "Avbryt" changes nothing | N/A |
| Cross-user | B renames/deletes/requests A's Course id | 0 rows affected / not found; A's Course unchanged | action returns "Fant ikke kurset." |
| Session gone | action called without a valid user | nothing changed | "Du må logge inn på nytt." |
| Other failure | DB/network error | nothing shown raw | "Noe gikk galt. Prøv igjen." |
| Foreign/unknown page | `/courses/<A's id>` as B, or a non-uuid id | 404 page, nothing of A's shown | `notFound()` |

**Decisions (2026-10-28, human):**
- Spec kept whole (~1700 tokens accepted).
- Course page `/courses/[courseId]` is built now: Course name as heading, "Ingen dokumenter ennå." placeholder, link back to `/courses`; unknown, foreign or malformed ids → `notFound()`. List items link to it. Story 1.4 adds upload there.
- Rename ("Endre navn") and delete ("Slett") are on each list item, not on the Course page.
- List order is alphabetical with Norwegian collation (æ, ø, å after z; case-insensitive), ties by `created_at`.

</frozen-after-approval>

## Code Map

- `app/courses/page.tsx` -- current placeholder; keep header (`ThemeSwitcher`, `LogoutButton`), the `Suspense` wrapper and the server `getClaims()` redirect; replace the placeholder text with the list. `next.config.ts` has `cacheComponents: true`, so request-time data must stay inside `Suspense`.
- `lib/supabase/server.ts` -- user-session server client (`createClient`, typed `Database`); the only client actions/queries use.
- `lib/supabase/database.types.ts` -- regenerate after the migration (Git Bash redirect, UTF-8); never hand-edit.
- `supabase/migrations/20261027180000_profiles.sql`, `…181000_profiles_grants.sql`, `…190000_profiles_privileges.sql` -- the policy + grants pattern to copy (`(select auth.uid())`, explicit grants, `service_role` all).
- `components/auth-messages.ts` -- precedent: pure, testable logic + message constants outside components; follow it for course validation/messages.
- `components/logout-button.tsx` -- precedent for busy guard (`useRef`), `aria-disabled`/`aria-busy`, inline `role="alert"` errors.
- `components.json` -- `tailwind.config` is `""` (deferred item); set to `tailwind.config.ts` before `npx shadcn add alert-dialog dialog`, then pin the added `@radix-ui/*` deps exactly.
- `tests/helpers/supabase.ts` -- `signUpRandomUser`, `deleteTestUsers` (cascade removes Courses); keep user count low (dev rate limit ~30/5 min).
- `tests/isolation/profiles.test.ts` -- structure to mirror (positive control, B select/update/insert/delete, anon).
- Server Actions can't run under Vitest (no request cookies): keep the DB logic in functions that take a Supabase client, and test those with real user clients.

## Tasks & Acceptance

**Execution:**
- [x] `supabase/migrations/<ts>_courses.sql` -- `public.courses(id uuid pk default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade, name text not null check (char_length(btrim(name)) between 1 and 100), created_at timestamptz not null default now())`; index on `user_id`; RLS + `courses_owner_all` policy; grants as in Boundaries; `npx supabase db push` to dev -- AD-2
- [x] `lib/supabase/database.types.ts` -- regenerate -- AD-14
- [x] `features/courses/course-input.ts` -- zod schema (trim, 1–100), Norwegian message constants, error mapping -- FR5
- [x] `features/courses/queries.ts` -- `listCourses(client)` sorted with `Intl.Collator("nb", { sensitivity: "base" })` then `created_at` (PostgREST `order` cannot set a collation); `getCourse(client, id)` (null when not found/foreign, invalid uuid included) -- FR3, FR5
- [x] `features/courses/actions.ts` -- `"use server"`; `createCourse`, `renameCourse`, `deleteCourse` per Boundaries; rename/delete with 0 affected rows → "Fant ikke kurset."; `revalidatePath("/courses")` on success -- AD-4
- [x] `features/courses/index.ts` -- public exports only
- [x] `components.json`, `components/ui/{alert-dialog,dialog}.tsx`, `package.json` -- fix path, add shadcn components, pin deps
- [x] `features/courses/components/*` -- create form, list, rename `Dialog` ("Endre navn" → "Lagre"/"Avbryt"), delete `AlertDialog` ("Slette kurset «{navn}»?", "Slett kurs"/"Avbryt"); empty state "Du har ingen kurs ennå."; inline errors; keyboard-operable, labelled -- FR5, UX
- [x] `app/courses/page.tsx` -- render list + create form inside `Suspense`; each item links to its Course page -- FR5
- [x] `app/courses/[courseId]/page.tsx` -- same header; inside `Suspense`: session check, `getCourse` → `notFound()` when null; heading = name, "Ingen dokumenter ennå.", "Tilbake til kursene" link -- FR3, FR5
- [x] `tests/unit/course-input.test.ts` -- matrix name cases (empty, spaces, 100/101 chars, trim, duplicate allowed); collator order ("Økonomi" after "Zoologi", "algebra" next to "Algebra")
- [x] `tests/isolation/courses.test.ts` -- positive control (A creates, lists, gets by id); B: list excludes A's, `getCourse` → null, update/delete affect 0 rows and A's row unchanged, insert with A's `user_id` → RLS error; anon gets nothing; user delete cascades Courses -- FR3, AD-15
- [x] `.docs/ai-use-log.md` -- entry for this story -- NFR12
- [x] `.docs/implementation-artifacts/deferred-work.md` -- mark the `components.json` entry resolved

**Acceptance Criteria:**
- Given `npx supabase db push`, when it applies to dev, then `courses` exists with RLS on, the single policy, and the grants above.
- Given `npm run dev`, when a student creates, renames and deletes Courses, then the list reflects each change without a manual reload, in Norwegian.
- Given the client bundle test, when it runs after `npm run build`, then it still passes.

## Implementation Notes

- Dev agent (2026-10-28): code, tests and docs are written. `supabase/migrations/20261028120000_courses.sql` passed `npx supabase db push --dry-run` against the linked dev project (it was the only pending migration), but the session's permission classifier blocked the real `db push`. So `database.types.ts` is not regenerated yet, `npm run build`/`tsc` fail only on the missing `courses` types, and `tests/isolation/courses.test.ts` (written, not yet run) cannot pass. Next: `npx supabase db push` (dev), then `npx supabase gen types typescript --linked --schema public > lib/supabase/database.types.ts` (Git Bash), then the Verification commands.
- The action logic lives in `features/courses/mutations.ts` (`createCourseWith`/`renameCourseWith`/`deleteCourseWith`, taking a client), so the isolation test runs it as real users. `actions.ts` only creates the session client and revalidates with `revalidatePath("/courses", "layout")`, so the Course page also refreshes after a rename.
- The shared header moved to `components/app-header.tsx` (used by both Course pages). `tests/helpers/supabase.ts` gained `testAdminClient()` for the cascade check.
- Orchestrator (2026-10-28): with the user's approval, `db push` applied `20261028120000_courses.sql` to dev (dry run first: only that migration) and `database.types.ts` was regenerated. `npm run build`, `npm run lint` and `npx vitest run` (7 files, 82 tests) pass.
- Matrix audit: every row has a passing test except two UI-only parts: "Avbryt changes nothing" (Radix `AlertDialogCancel`; manual check) and the page-level 404 (checked against `next start` with real dev sessions, below). Added `tests/unit/course-mutations.test.ts` for "Other failure" (DB error, thrown fetch error, retryable auth error → generic message).
- Page check: B on A's Course URL, an unknown uuid and a malformed id all render the not-found boundary (404 digest + `noindex`; A's name never in the response). The HTTP status is 200 because `notFound()` runs inside `Suspense` after the shell has streamed (`cacheComponents`). Next's default 404 text was English, so `app/not-found.tsx` now shows "Fant ikke siden" without saying whether the page exists.

## Spec Change Log

## Review Triage Log

Pass 1 (2026-10-28). B = blind hunter, E = edge-case hunter, V = verification gap.

| # | Finding | Verdict | Evidence | Route |
|---|---------|---------|----------|-------|
| B1/E9/V-o1 | Implementation Notes duplicated and garbled, stray Vitest banner with local path | low | Three broken copies appended by a mis-quoted orchestrator shell command; originals intact; direct deletion | patch (done by orchestrator) |
| B2 | First dev-agent note still says build fails | low | Notes are append-only; the next orchestrator note records the push and green checks | reject |
| B3 | `database.types.ts` and `package-lock.json` missing from diff | false | Both are modified in the working tree; deliberately left out of the review diff as generated files | reject |
| B4 | Spec Change Log empty despite deviations | false | The Change Log is for bad_spec loopbacks only; deviations are in Implementation Notes | reject |
| B5 | Not-found Course pages return HTTP 200 | low | Verified with `next start`: 404 boundary, `noindex`, nothing of A's shown; status only visible to crawlers/tools; fix means restructuring around `cacheComponents` streaming | reject |
| B6/E2 | No error boundary: read failures show Next's English error page | medium | `listCourses`/`getCourse` throw; no `error.tsx` under `app/`; breaks the Norwegian-UI rule on DB/network failure | patch |
| B7 | Rename dialog's stock close button says "Close" to screen readers | low | Stock `DialogContent` renders an sr-only "Close"; every screen-reader user hits it; fixable from the caller without editing the stock file | patch |
| B8 | sprint-status still `in-progress` while spec is `in-review` | false | Sprint status is synced to `review` at the presentation step | reject |
| B9/E11 | rename/delete check the id after `getUser()` | low | Boundaries say parse first; malformed id without a session gets SESSION_GONE; direct reorder | patch |
| B10 | "duplicates allowed" unit test proves nothing | low | `parseCourseName` is pure; duplicates are covered by the isolation test; direct deletion | patch |
| B11/E10 | zod counts UTF-16 units, Postgres counts code points | low | App is only stricter (50+ emoji names rejected early); no invalid data can be stored; fix adds a refine | reject |
| B12/E4 | List stays stale after "Fant ikke kurset." | low | Only when the Course was changed in another tab; adds a branch | reject |
| B13 | Create input lacks `maxLength`/`required`, error stays while typing | low | Validation and message already work on submit; UX nicety | reject |
| B14 | No automated UI tests for dialogs | low | No component-test harness; would add one; manual checks stay in Verification | reject |
| B15 | Course page has no specific `<title>` | low | Not in intent; needs `generateMetadata` with a second fetch | reject |
| E1 | > 1000 Courses truncated by `max_rows` | low | Not reachable in normal use; adds paging | reject |
| E3 | Auth 5xx (non-retryable) reported as "Du må logge inn på nytt." | low | Auth outage only; adds a branch | reject |
| E5 | `revalidatePath` throwing after a successful write | false | `revalidatePath` does not throw inside a Server Action for a static path | reject |
| E6 | Name of only zero-width characters is saved | low | Deliberate input only; adds a refine | reject |
| E7 | Comparator unstable on equal name + same millisecond, or NaN | low | `created_at` is always a valid DB timestamp; a swap of two identical names is invisible | reject |
| E8 | SESSION_GONE inside a dialog gives no way to log in | low | Needs a revoked refresh token; next navigation redirects via the proxy; adds a branch | reject |
| V1 | `run()` in `actions.ts` (revalidate on ok, generic on throw) never tested | medium | Pre-verified: nothing imports `actions.ts`; flipping line 27 keeps all tests green; AC 2 depends on it | patch |
| V2 | DB name `check` constraint untested | medium | Pre-verified: no raw insert/update with an invalid name; removing the check keeps tests green | patch |
| V3 | anon read test passes even if `anon` gets a grant | medium | Pre-verified: the else branch accepts `[]`; RLS alone yields `42501` on insert | patch (courses); defer (same pattern in pre-existing `profiles.test.ts`) |
| V-o2 | "trimmed name" test creates an already-trimmed name | low | `beforeAll` uses `"IBE160"`; direct title fix | patch |

## Verification

**Commands:**
- `npm run build` -- expected: succeeds, no type errors
- `npm run lint` -- expected: no errors
- `npx vitest run` -- expected: all tests pass, including `tests/isolation/courses.test.ts`

**Manual checks (if no CLI):**
- Browser: create (incl. empty name), rename, delete with cancel and confirm; keyboard only through the dialogs; open a Course page, then the same URL as another user → 404.
