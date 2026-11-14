---
title: 'Story 2.2: Følge fremdriften, og prøve igjen når noe feiler'
type: 'feature'
created: '2026-11-13'
status: 'done'
route: 'dispatch'
review_loop_iteration: 0
baseline_commit: 'be98fdbcb7f940ad787fad5f347d8a645bda372c'
context:
  - '{project-root}/.docs/implementation-artifacts/epic-1-context.md'
  - '{project-root}/.docs/implementation-artifacts/spec-2-1-sammendrag.md'
  - '{project-root}/.docs/planning-artifacts/architecture/architecture-ai-study-buddy-2026-10-19/ARCHITECTURE-SPINE.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** After "Lag studiemateriell" the Document page shows a static status line, so the student has to reload to learn whether anything happens. A job stuck after a function kill only frees itself after 6 minutes, and a failed job can only be restarted as a new job that counts against the daily cap (FR15).

**Approach:** Show the job's steps live on the Document page through a Supabase Realtime subscription on the job row, with a toast when generation starts and one polite `aria-live` region for completed steps. Give the runner per-step checks (job gone → stop, heartbeat, time left). Show stale jobs as failed with "tidsgrense – prøv igjen" and add "Prøv igjen", which resumes the same job row at the first unfinished step without counting against the cap.

## Decisions (2026-11-13, human)

1. **Realtime, not polling.** Live progress uses Supabase Realtime: a new migration adds `generation_jobs` to the `supabase_realtime` publication, and the page subscribes to the job row. *Why:* updates arrive at once with no request loop, and RLS already limits every subscriber to their own rows, so no extra endpoint or interval is needed. This is the final AD-13 decision and is recorded in the architecture spine's Deferred section.
2. **90 s, not 60 s, before a step starts.** The runner fails the job with "tidsgrense – prøv igjen" if less than **90 s** of function time remain before a step. The acceptance criterion's "60 s" is changed to 90 s (here, in `epics.md` and in AD-6). *Why:* 90 s is the value already verified safe in Story 2.1, and it leaves more margin before the platform can kill the function in the middle of a Claude call.
3. **One text for a stale job.** A stale (or stale-marked) job shows "tidsgrense – prøv igjen", replacing Story 2.1's "Genereringen ble avbrutt. Prøv igjen."; `REASON_STALE` in the code is updated to match. *Why:* the student sees the same words for the same cause (the job ran out of time) whether the runner or the page detected it, as the Story 2.2 specification states.
4. **At most 3 retries per job** (decided after review, 2026-11-13). A new migration adds `generation_jobs.retry_count` (0–3, default 0, written only by `retry_generation_job`; students get no insert or update grant on it). The RPC refuses with error code `AS103` once the job has been retried 3 times and increments the counter on every successful retry. The student then sees "Du har prøvd denne genereringen 3 ganger. Start en ny med «Lag studiemateriell»." and must start a new job, which counts against the 20-per-day cap. *Why:* a retry reuses the row and never counts against the cap (AD-7), so without a limit "Prøv igjen" could make unlimited paid Claude calls on the operator's key. A per-job limit keeps the rule that a retry is free while closing that hole.

## Boundaries & Constraints

**Always:**
- Schema via one new migration, dev first after the human's yes, then `supabase gen types`; prod at rollout.
- Steps come from one constant (`GENERATION_STEPS` in `features/generation`), used by the runner and the UI. Today it holds only `summaries`; Stories 2.3–2.5 append to it. Labels: Sammendrag, Nøkkelbegreper, Flashcards, Quiz, Kvalitetssjekk.
- Step display: "ferdig" if in `steps_done`; "pågår" for the first step not done while the job is `running`; "venter" otherwise; a `queued` job shows "I kø". Each state is icon + text (never colour alone).
- The page renders the job row from the server, then a client component subscribes (browser client, session token) to `postgres_changes` UPDATE on `generation_jobs` filtered by `id=eq.<jobId>`, and unsubscribes on unmount. On `completed` or `failed` it calls `router.refresh()` so the summaries re-render. On `CHANNEL_ERROR`/`TIMED_OUT` it shows "Vi får ikke oppdatert fremdriften automatisk. Last siden på nytt." — no polling fallback.
- Runner, before **each** step: re-read the job row; if it is gone → log `job_cancelled` and stop without writing; update `heartbeat_at = now()`; if less than 90 s (`MIN_TIME_FOR_STEP_MS`) of the 300 s budget remain → `failed` with "tidsgrense – prøv igjen". Steps already in `steps_done` are skipped. Story 2.1's per-call guard and per-request timeout stay.
- Stale = `queued`/`running` with `heartbeat_at` older than 6 minutes (Story 2.1's `isStaleJob`). The page shows it as failed with `REASON_STALE` and "Prøv igjen"; it does not write.
- `retryGeneration(jobId)` in `features/generation/actions.ts`: zod → `getUser()` → `requireNoticeAck()` → server config check → RPC `retry_generation_job(job_id)` → `after(runJob)` → revalidate. The RPC (`security definer`, `search_path ''`, execute only for `authenticated`) does in one transaction: lock the caller's own job (`user_id = auth.uid()`); refuse unless it is `failed` or stale; if stale, it is treated as `failed`; refuse if the Document is no longer `ready`; set `status = 'queued'`, `failure_reason = null`, `finished_at = null`, `heartbeat_at = now()`; the partial unique index still guards one active job per Document. *Why an RPC:* Story 2.1's column grants deliberately keep `heartbeat_at` out of student reach; the RPC resets it only under these checks.
- A retry reuses the row, so it adds no `generation_jobs` row and never counts against the 20-per-day cap. It keeps the job's own `detail_level`/`output_language`.
- Finished steps' output is kept: `replace_material` is per kind and transactional, so a later failure never removes it.
- Toast (stock shadcn `sonner`, pinned exactly): "Du kan gå videre, vi jobber i bakgrunnen." after a successful start and after a successful retry. The job keeps running if the student leaves.
- One polite `aria-live` region, rendered while empty, announces "<Steg> er ferdig." for each newly finished step and a final "Studiemateriellet er klart." or "Genereringen feilet: <reason>". No other live region for job state.
- Norwegian text only; logs are ids only.

**Never:** No new material kinds (Stories 2.3–2.5). No polling. No student write grant on `heartbeat_at` or `steps_done`. No admin client outside the runner. No change to the daily-cap rule. No prod migration in implementation.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Live progress | job `queued` → `running` → `completed` | "I kø", then "Sammendrag — pågår", then "ferdig"; summaries appear without reload | N/A |
| Toast | successful start or retry | "Du kan gå videre, vi jobber i bakgrunnen." | N/A |
| Leave page | student navigates away mid-job | job continues; back on the page it shows the current state | N/A |
| Announcements | each step finishes; job ends | "Sammendrag er ferdig."; "Studiemateriellet er klart." | failed: "Genereringen feilet: <reason>" |
| Realtime down | subscription errors or times out | static state stays | "Vi får ikke oppdatert fremdriften automatisk. Last siden på nytt." |
| Job deleted mid-run | Document deleted while running | runner stops before the next step, logs `job_cancelled`, writes nothing | N/A |
| Little time left | < 90 s of budget before a step | job `failed` | "tidsgrense – prøv igjen" |
| Step fails | any Story 2.1 failure | `failed` + reason + "Prøv igjen"; earlier steps' output kept | reason from Story 2.1 |
| Stale job | `running`, heartbeat 7 min old | shown failed + "Prøv igjen" | "tidsgrense – prøv igjen" |
| Retry failed | "Prøv igjen" on a `failed` job | same row → `queued`, resumes at the first step not in `steps_done`; no new row; cap unchanged | N/A |
| Retry stale | "Prøv igjen" on a stale job | treated as failed, then as above | N/A |
| Retry not allowed | job `completed`, or `running` and fresh | nothing changes | "Denne genereringen kan ikke prøves på nytt." |
| Retry, Document gone or not ready | Document deleted / not `ready` | nothing changes | "Dokumentet er ikke klart ennå." / "Fant ikke dokumentet." |
| Cross-user | B retries or subscribes to A's job | refused / no events | "Fant ikke genereringen." |
| No session | retry without a user | nothing changes | "Du må logge inn på nytt." |
| Retry limit | "Prøv igjen" on a job already retried 3 times | nothing changes; "Prøv igjen" hidden, "Lag studiemateriell" shown | "Du har prøvd denne genereringen 3 ganger. Start en ny med «Lag studiemateriell»." |

</frozen-after-approval>

## Code Map

- `features/generation/runner.ts` -- `runJob(jobId, { startedAt, db, generate, now })`, `FUNCTION_BUDGET_MS`, `MIN_TIME_FOR_CALL_MS` (90 s, line 28), the summaries step (lines 132–181), `finish(...)`; turn into a loop over `GENERATION_STEPS` minus `steps_done` with the per-step checks.
- `features/generation/messages.ts` -- `REASON_TIME_BUDGET` = "tidsgrense – prøv igjen" (line 19); `REASON_STALE` (line 27) → same text.
- `features/generation/start.ts` -- stale marking uses `REASON_STALE` (line 114); `startGenerationWith` pattern for `retryGenerationWith`; `logEvent`.
- `features/generation/actions.ts` -- `startGeneration` + `after(() => runJob(jobId, { startedAt }))`.
- `features/generation/components/job-status.tsx` -- current static line (`stale` prop); replace with the live step list. `form-state.ts` (`formState`), `queries.ts` (`getLatestJob`, `listSummarySections`), `cap.ts` (`isStaleJob`, `STALE_JOB_MS`).
- `app/documents/[documentId]/page.tsx` -- `maxDuration = 300`; server-renders job + summaries.
- `lib/supabase/client.ts` -- browser client for the subscription.
- `supabase/migrations/20261112130000_generation_hardening.sql` -- column grants (insert 4 columns; update `status`, `failure_reason`, `finished_at`); `replace_material` only for `running` jobs.
- `tests/isolation/generation.test.ts`, `tests/unit/generation-runner.test.ts`, `tests/unit/start-generation.test.ts`, `tests/helpers/fake-generation-client.ts` -- patterns to extend.

## Tasks & Acceptance

**Execution:**
- [x] `supabase/migrations/<ts>_generation_progress.sql` -- `alter publication supabase_realtime add table public.generation_jobs`; `retry_generation_job(job_id uuid)` per Boundaries -- AD-6, AD-13
- [x] `lib/supabase/database.types.ts` -- regenerate
- [x] `features/generation/steps.ts` -- `GENERATION_STEPS`, labels, `stepStates(job, now)` (pure) -- FR15, UX-DR11
- [x] `features/generation/runner.ts` -- loop over steps not done; per-step checks; `MIN_TIME_FOR_STEP_MS = 90_000` -- AD-6
- [x] `features/generation/messages.ts` -- `REASON_STALE` = "tidsgrense – prøv igjen"; new retry messages
- [x] `features/generation/retry.ts`, `actions.ts`, `index.ts` -- `retryGenerationWith` + `retryGeneration` -- AD-6, AD-7
- [x] `components/ui/sonner.tsx` (stock, `npx shadcn@2.3.0 add sonner`), `app/layout.tsx` -- `<Toaster />`; pin `sonner` exactly
- [x] `features/generation/components/job-progress.tsx` (client) -- step list, Realtime subscription, refresh on end, error line, "Prøv igjen", `aria-live` region; the form's success path shows the toast -- FR15, UX-DR11, UX-DR12
- [x] `app/documents/[documentId]/page.tsx` -- use `JobProgress`
- [x] `.docs/planning-artifacts/architecture/.../ARCHITECTURE-SPINE.md` -- Deferred: record Realtime as the final AD-13 decision; AD-6: 60 s → 90 s
- [x] `.docs/planning-artifacts/epics.md` -- Story 2.2 criterion: 60 s → 90 s
- [x] `tests/unit/generation-steps.test.ts` -- `stepStates` for queued / running / completed / failed / stale
- [x] `tests/unit/generation-runner.test.ts` -- job gone → `job_cancelled`, no writes; heartbeat before each step; < 90 s → time-limit reason; resume skips done steps
- [x] `tests/unit/start-generation.test.ts` (or `retry-generation.test.ts`) -- `retryGeneration` order of checks, messages, `after` callback, no key in logs
- [x] `tests/isolation/generation.test.ts` -- retry: failed → queued same row, stale → queued, completed/fresh refused, B refused, no new row and cap count unchanged; Realtime: A receives its job's UPDATE, B receives nothing for A's job
- [x] `.docs/ai-use-log.md` -- entry

**Acceptance Criteria:**
- Given `npm run dev` and a running job, when the student stays on the Document page, then the step list moves from "I kø" to "ferdig" and the summaries appear without a reload.
- Given a failed or stale job, when the student clicks "Prøv igjen", then the same job row runs again from the first unfinished step and the day's job count does not change.
- Given a screen reader, when a step finishes, then it is announced once through the single polite live region.

## Implementation Notes

- Planning note (orchestrator): the dev agent writes the migration and may run `npx supabase db push --dry-run` against dev only; the orchestrator applies it after the human's explicit yes. No real Claude calls in tests (mocked at `lib/ai`). Run Vitest from PowerShell. Type errors caused only by the missing RPC before the push are expected; report them (no hand-edited types, no casts).
- Orchestrator (2026-11-13): `20261113120000_generation_progress.sql` is written and, after the human's yes, applied to dev (12 of 12); `database.types.ts` is regenerated (`retry_generation_job` present). Do not edit or re-create the migration. Beyond the spec, the RPC also refuses a job that is not the Document's newest (error AS102), so an old job can never overwrite newer material. The two documentation tasks (`epics.md`, `ARCHITECTURE-SPINE.md`) are done by the orchestrator after code and tests; leave them unticked.
- Orchestrator (2026-11-13, after code and tests): `tsc`, `npm run lint`, `npm run build` and `npx vitest run` from PowerShell (26 files, 417 tests, incl. retry and Realtime isolation on dev) pass. Docs updated: `epics.md` Story 2.2 criterion 60 s → 90 s; `ARCHITECTURE-SPINE.md` AD-6 60 s → 90 s with the reason, AD-13 and Deferred record Realtime as the final decision. Browser checks still pending.
- Note (2026-11-13): `npx shadcn@2.3.0 add sonner` stopped at an interactive React 19 peer-dependency prompt; the dev agent installed `sonner@2.0.8` and copied the stock new-york `sonner.tsx` unchanged from the shadcn registry.
- Retry limit (2026-11-13, decision 4): migration `20261113130000_generation_retry_limit.sql` (`retry_count` 0–3; `retry_generation_job` refuses with AS103 at 3 and increments on success) applied to dev after the human's yes (13 of 13); types regenerated. Code: `RETRY_LIMIT`/`MESSAGE_RETRY_LIMIT`, AS103 mapped in `retry.ts`, `retry_count` read by `getLatestJob`, the Realtime payload parser and the re-read on `SUBSCRIBED`; `canRetry` hides "Prøv igjen" and shows the limit text. Tests: `canRetry` and payload parsing, AS103 mapping, isolation (3 retries pass, the 4th is refused with no new row; students cannot write `retry_count`). `tsc`, `npm run lint`, `npm run build`, `npx vitest run` from PowerShell (26 files, 435 tests; generation isolation 30/30) pass.

## Spec Change Log

## Review Triage Log

Pass 1 (2026-11-13). B = blind hunter, E = edge-case hunter, V = verification gap.

| # | Finding | Verdict | Evidence | Route |
|---|---------|---------|----------|-------|
| B2 | "Prøv igjen" has no limit, so repeated retries make unlimited paid Claude calls outside the 20-per-day cap | medium | The frozen intent says a retry never counts against the cap (AD-7); it says nothing about a retry limit. Only the human can decide | intent_gap → resolved by the human: Decision 4 (max 3 retries per job, migration `20261113130000_generation_retry_limit.sql`) |
| B1/E1/E-claim | Changes between server render and `SUBSCRIBED` are never fetched; a fast job stays "pågår" and later shows a false stale failure | medium | `job-progress.tsx` subscribes after hydration and never re-reads; the isolation test notes the same race. Direct: re-read the row on `SUBSCRIBED` | patch |
| V1/E5 | Refresh-on-end, row merge and payload guard are untested inline component logic; `isNewer` returns false on unparseable timestamps | medium | Pre-verified (V); flipping `>=` or dropping `router.refresh()` keeps tests green. Extract pure helpers and test them | patch |
| V2 | Realtime isolation test checks only `id` in the payload | medium | Pre-verified; the component drops events without `status`/`steps_done`/`heartbeat_at` | patch |
| B3/E3/E-claim | A repeated identical announcement is not re-announced | low | Same text leaves the live region unchanged after a retry fails again; direct (clear, then set) | patch |
| B5/E2 | Staleness mixes server and browser clocks | low | First check uses `serverNow`, then `Date.now()`; a fast browser clock shows a false "tidsgrense" and retry gets AS102; direct: keep the mount-time offset | patch |
| B12/E4 | `CLOSED` channel state ignored | low | Only `CHANNEL_ERROR`/`TIMED_OUT` set the reload hint; direct (ignore during unmount) | patch |
| E6 | `revalidatePath` throwing after the RPC shows an error although the job is queued | low | Direct: isolate it in its own try/catch | patch |
| E7 | Failed post-RPC Document lookup is swallowed without a log | low | Direct: ids-only log | patch |
| B8/E8 | Retry isolation tests share one row and depend on order; an unordered `.limit(1)` can pick the newest job; stale `queued` untested | medium | Running one test alone breaks it; flaky by construction | patch |
| B11 | `job_step_done` logged with raw `console.info` instead of `logEvent` | low | Direct correction | patch |
| B4 | Equal `heartbeat_at` lets an older server row replace the live final row | false | `finish()` writes `heartbeat_at = now()` (runner.ts ~152), so the final row is strictly newer | reject |
| B6 | Matrix says "Fant ikke dokumentet." for a deleted Document; 23505 looks unreachable | false | Deleting a Document cascades to its job, so P0002 ("Fant ikke genereringen.") is the reachable outcome; the matrix row cannot occur. 23505 stays as a guard. Fix would edit the frozen matrix | reject |
| B7 | No component tests for `JobProgress` | low | No DOM harness (deferred, Story 1.3); its logic moves into tested helpers (V1) | reject |
| B9 | Status records and the sonner note disagree | low | Sprint status syncs at presentation; doc tasks were ticked after the orchestrator did them; the sonner install note is added to Implementation Notes | patch (done by orchestrator) |
| B10 | Sonner's `<Toaster />` is a second live region | low | The toast is required by the frozen intent; the "one region" rule is kept for job state | reject (fix edits the spec) |
| B13 | Failed job shows both "Lag studiemateriell" and "Prøv igjen"; `formState().staleJob` unused | low | Both are valid choices (new job vs retry); dead field is cosmetic | reject |
| B14 | No resubscribe after Realtime fails; hint only while active | low | The reload hint covers it; adds reconnect logic | reject |

## Verification

**Commands:**
- `npm run build` -- expected: succeeds, no type errors
- `npm run lint` -- expected: no errors
- `npx vitest run` -- expected: all tests pass, incl. the retry and Realtime isolation cases

**Manual checks (if no CLI):**
- Browser: start a job and watch the steps update without reload; toast shown; leave and come back; force a failure and use "Prøv igjen"; screen reader announces steps once.
