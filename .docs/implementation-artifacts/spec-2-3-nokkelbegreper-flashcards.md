---
title: 'Story 2.3: Nøkkelbegreper og flashcards'
type: 'feature'
created: '2026-11-14'
status: 'done'
route: 'dispatch'
review_loop_iteration: 0
baseline_commit: 'df58143e3acecd8bda9fb8bd13b7f98a74bcfedd'
context:
  - '{project-root}/.docs/implementation-artifacts/epic-1-context.md'
  - '{project-root}/.docs/implementation-artifacts/spec-2-1-sammendrag.md'
  - '{project-root}/.docs/implementation-artifacts/spec-2-2-fremdrift-retry.md'
  - '{project-root}/.docs/planning-artifacts/architecture/architecture-ai-study-buddy-2026-10-19/ARCHITECTURE-SPINE.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** A job produces only summaries. Students have no Key Concepts or Flashcards to study terms with, and the Document page shows summaries inline with no "Åpne" link per material kind (FR12, FR13, FR17, UX-DR11).

**Approach:** Add the `key_concepts` and `flashcards` steps after `summaries`, each one Claude call through `lib/ai` from the Document's page text, validated and written through `replace_material` into new AD-8 tables. Freeze each job's planned steps on the job row, so the runner and the step list follow what that job was created to do. Give every material kind its own route, opened from the step's "Åpne" link. A time-budget stop no longer uses up one of the 3 retries.

## Decisions (2026-11-14, human)

1. **One route per material kind.** "Åpne" opens `/documents/[id]/sammendrag`, `/documents/[id]/nokkelbegreper` or `/documents/[id]/flashcards`. Story 2.1's summaries move off the Document page to `/sammendrag`. *Why:* the progress list links every finished step the same way (UX-DR11), the Document page stays short as Stories 2.4–2.5 add the quiz and grounding, and each list gets its own URL.
2. **Planned steps frozen on the job row.** New column `generation_jobs.planned_steps text[]`, set when the job is created to `GENERATION_STEPS` as it is at that moment. In this story the constant is `summaries, key_concepts, flashcards`, so new jobs get those three; jobs created after Stories 2.4–2.5 extend the constant get all five. The migration sets every existing job to `{summaries}`, the only step that existed when it was created. The runner and the step list read `planned_steps`, never the global constant. *Why:* an old completed job must not suddenly show "venter" for steps it was never meant to run, and the job row stays the single source of progress (AD-6, UX "Shows the steps listed on the job row").
3. **A time-budget stop does not use up a retry.** Only real failures (Claude errors, invalid output, save errors, stale jobs) count against Story 2.2's limit of 3. A new column `generation_jobs.failure_code` records why a job failed (`time_budget`, `stale`, `error`), and `retry_generation_job` does not increment `retry_count` when it is `time_budget`. *Why:* a multi-step job on a large Document can legitimately need more than one 300 s function run; each run makes progress, so these stops must not block a job from finishing. *Why a column instead of comparing `failure_reason`:* since Story 2.2 decision 3, `REASON_STALE` and `REASON_TIME_BUDGET` are the same text ("tidsgrense – prøv igjen"), so the text cannot tell a time-budget stop (does not count) from a stale job (counts).
4. **No "continue a completed job".** A Document that got its summaries before this story gets Key Concepts and Flashcards only through a new job ("Lag studiemateriell", counted against the 20-per-day cap). A completed job stays refused by `retry_generation_job` (AS102). *Why:* a deliberate limit; real regeneration of single kinds is Story 5.1 (Tier 2).

**Defaults chosen with the human:**
- **Source text:** `key_concepts` and `flashcards` read the Document's `document_pages` text directly, like `summaries`, not the generated summaries. *Why:* the extracted page text is the app's single text source (AD-5), and page references stay checkable against it.
- **Card count:** scales with the page count `p`: at least `low = clamp(round(p × 15/30), 5, 55)` and at most `high = clamp(max(round(p × 40/30), low + 5), 5, 60)` cards (30 pages → 15–40; 3 pages → 5–10; 150 pages → 55–60), checked after parsing like Story 2.1's point counts. *Why:* FR13 gives 15–40 for 30 pages; a proportional range with hard floors and ceilings keeps small and large Documents sensible and bounds the output size.
- **Detail Level** affects only summaries, not Key Concepts or Flashcards. *Why:* FR10 defines it for summaries; one knob with one meaning.
- **Duplicate terms** are detected after lower-casing, trimming and collapsing inner whitespace; no inflection analysis. *Why:* simple, deterministic and testable.
- **"At most two sentences"** is checked in code after parsing. *Why:* a schema cannot express it; same approach as Story 2.1's length and page checks.

## Boundaries & Constraints

**Always:**
- Schema via one new migration, dev first after the human's yes, then `supabase gen types`; prod at rollout.
- `generation_jobs.planned_steps text[] not null`, non-empty, every entry one of the five step names. Existing rows: `{summaries}`. Students may insert it (the column grant is extended); `startGeneration` sends `GENERATION_STEPS`. `retry_generation_job` never changes it.
- `generation_jobs.failure_code text null` with check `in ('time_budget', 'stale', 'error')`, set together with `failure_reason`: `time_budget` for both runner time-budget stops (before a step and before a call), `stale` when `startGeneration` marks a stale job failed, `error` for every other failure. Students may update it only alongside the existing `status`/`failure_reason`/`finished_at` grant (stale marking). `retry_generation_job`: increments `retry_count` unless the job is `failed` with `failure_code = 'time_budget'`; a stale `queued`/`running` job always counts; it clears `failure_code`; the limit check stays (AS103 at 3).
- New tables `key_concepts` (`position`, `term`, `definition`) and `flashcards` (`position`, `front`, `back`), both with `user_id`, `document_id`, `generation_job_id` and the AD-8 columns (`source_pages int[]` non-empty and ≥ 1, `verification_status` default `pending`, `unverified_reason`, `edited_by_user` default false), composite owner FKs with cascade, `unique (document_id, position)`, RLS with one owner policy, select-only for `authenticated`, all for `service_role`.
- `replace_material(job_id, kind, rows)` accepts `summaries`, `key_concepts`, `flashcards`; refuses a kind not in the job's `planned_steps`; keeps every Story 2.1/2.2 rule (job must be `running`, rows stamped from the job, one transaction, pages within `page_count`, step appended to `steps_done` once).
- Runner: steps = the job's `planned_steps` in the canonical AD-6 order, minus `steps_done`; Story 2.2's per-step checks (job gone, heartbeat, 90 s) and the per-call guard stay; `finish("failed", …)` also writes `failure_code`. The job is `completed` when every planned step is done.
- `lib/ai`: `generateKeyConcepts` and `generateFlashcards`, same gateway rules as summaries (structured output with zod from `schemas.ts`, delimited `<document>` block, explicit `effort: "medium"`, per-request timeout from the budget, one `ai_calls` row per attempt, refusal/max_tokens/invalid-output mapping). Output Language from the job.
- Validation after parsing (any violation fails the call; nothing is saved), except where a rule below repairs:
  - every item: `source_pages` non-empty, within `1..page_count`;
  - Key Concepts: 1–60 items; definition non-empty and at most two sentences, counted by splitting on `.`, `!` or `?` followed by whitespace or end, not counting the abbreviations `f.eks.`, `bl.a.`, `dvs.`, `osv.`, `ca.`, `e.g.`, `i.e.`; duplicates after normalisation → later ones dropped (first kept); then ordered by their lowest source page (stable), so the list follows first appearance;
  - Flashcards: count within `low..high` above; front and back non-empty.
- Step list and announcements use `planned_steps`; "Åpne" link for each finished step, to that kind's route. Labels unchanged (Sammendrag, Nøkkelbegreper, Flashcards).
- Material routes: same header, back link to the Document, `getDocument` → `notFound()` for unknown/foreign/malformed ids; each item shows its pages ("s. 12" / "s. 12, 14"); content `lang` from the job that wrote it; empty state "Ingen nøkkelbegreper ennå." / "Ingen flashcards ennå." / "Ingen sammendrag ennå.".
- Norwegian UI text; logs ids only.

**Never:** No quiz or grounding (Stories 2.4–2.5). No flashcard review or marks (Epic 3). No "continue a completed job", no single-kind regeneration (Story 5.1). No change to the 20-per-day cap, the 3-retry limit itself or Realtime. No admin client outside the runner. No prod migration in implementation.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| New job OK | 30-page `ready` Document | `planned_steps = {summaries, key_concepts, flashcards}`; three steps → `completed`; Key Concepts and 15–40 Flashcards stored | N/A |
| Old completed job | job from Story 2.1, `steps_done = {summaries}` | `planned_steps = {summaries}`; shows only "Sammendrag — ferdig" + "Åpne"; nothing "venter" | N/A |
| Åpne | a finished step | link to that kind's route; list shows items with pages | N/A |
| Duplicate terms | "Normalisering" and " normalisering " | later one dropped; first kept | N/A |
| Order | concepts returned out of page order | stored ordered by lowest source page | N/A |
| Long definition | three sentences | call fails, nothing saved, job `failed` (`error`) | "Vi fikk et ugyldig svar fra KI-tjenesten. Prøv igjen." |
| Abbreviation | "Brukes f.eks. i SQL. Gir unike rader." | two sentences → valid | N/A |
| Too few / many cards | 3 cards for 30 pages, or 70 | call fails | invalid-output text |
| Small Document | 3 pages | 5–10 cards accepted | N/A |
| Page out of range | source page 31 on 30 pages | call fails (and `replace_material` refuses) | invalid-output text |
| Time budget mid-job | summaries done, < 90 s left before `key_concepts` | job `failed`, `failure_code = time_budget`; "Prøv igjen" resumes at `key_concepts`; `retry_count` unchanged | "tidsgrense – prøv igjen" |
| Real failure | `key_concepts` call errors | `failed`, `failure_code = error`; summaries kept; retry counts | reason from Story 2.1 |
| Stale job | heartbeat 7 min old, retried | counts against the limit | N/A |
| Old Document | summaries from Story 2.1, wants concepts | only via "Lag studiemateriell" (new job, counted); a completed job's retry is refused | "Denne genereringen kan ikke prøves på nytt." |
| Foreign route | B opens `/documents/<A's id>/flashcards` | 404 ("Fant ikke siden") | `notFound()` |
| Cross-user data | B reads A's key concepts / flashcards | 0 rows | N/A |
| Kind not planned | runner/`replace_material` for a kind not in `planned_steps` | refused, nothing written | DB error → `error` |

</frozen-after-approval>

## Code Map

- `features/generation/steps.ts` -- `GENERATION_STEPS` (today `["summaries"]`), `STEP_LABELS`, `stepStates(job, now)` (iterates the constant), `parseJobPayload`, `canRetry`; switch to `job.planned_steps`.
- `features/generation/runner.ts` -- loop over `GENERATION_STEPS` (line 225), time-budget stops (lines 96, 259) with `REASON_TIME_BUDGET`; `finish(...)`; add the two steps and `failure_code`.
- `features/generation/start.ts` -- job insert (line 156: four columns), stale marking with `REASON_STALE` (line 114).
- `features/generation/messages.ts` -- `REASON_TIME_BUDGET` (line 29) and `REASON_STALE = REASON_TIME_BUDGET` (line 39): same text, hence `failure_code`.
- `features/generation/queries.ts`, `components/job-progress.tsx`, `components/summary-list.tsx`, `app/documents/[documentId]/page.tsx` -- job select (add `planned_steps`, `failure_code`), live list, current inline summaries (move to `/sammendrag`).
- `lib/ai/summaries.ts`, `schemas.ts`, `client.ts`, `prices.ts`, `errors.ts` -- gateway pattern to copy for the two new calls.
- `supabase/migrations/20261112120000_generation.sql`, `20261112130000_generation_hardening.sql`, `20261113130000_generation_retry_limit.sql` -- `summary_points` shape, column grants, `replace_material`, `retry_generation_job`.
- Tests to extend: `tests/unit/{ai-gateway,generation-runner,generation-steps,retry-generation,start-generation}.test.ts`, `tests/isolation/generation.test.ts`, `tests/helpers/fake-generation-client.ts`.

## Tasks & Acceptance

**Execution:**
- [x] `supabase/migrations/<ts>_key_concepts_flashcards.sql` -- `planned_steps` (+ backfill `{summaries}`), `failure_code`, grants; `key_concepts`, `flashcards`; `replace_material` for three kinds; `retry_generation_job` with the `time_budget` rule -- AD-2, AD-6, AD-8
- [x] `lib/supabase/database.types.ts` -- regenerate
- [x] `lib/ai/schemas.ts`, `lib/ai/key-concepts.ts`, `lib/ai/flashcards.ts`, `lib/ai/index.ts` -- the two calls + validation helpers (`countSentences`, `normaliseTerm`, `flashcardRange`) -- FR12, FR13
- [x] `features/generation/steps.ts` -- `GENERATION_STEPS = ["summaries", "key_concepts", "flashcards"]`; `stepStates` from `planned_steps`
- [x] `features/generation/runner.ts`, `start.ts`, `messages.ts`, `queries.ts` -- planned steps, `failure_code`, the two steps
- [x] `features/generation/components/*`, `app/documents/[documentId]/page.tsx`, `app/documents/[documentId]/{sammendrag,nokkelbegreper,flashcards}/page.tsx` -- routes, lists, "Åpne" links -- FR17, UX-DR11
- [x] `tests/unit/key-concepts.test.ts`, `flashcards.test.ts` -- validation: sentences (incl. abbreviations), dedupe, order, card range (3 / 30 / 150 pages), page range, failure mapping
- [x] `tests/unit/generation-steps.test.ts`, `generation-runner.test.ts`, `retry-generation.test.ts`, `start-generation.test.ts` -- planned steps, old job shows no "venter", `failure_code` per stop, time-budget retry does not count
- [x] `tests/isolation/generation.test.ts` -- new job → three steps and rows; old-job backfill; B cannot read A's concepts/cards; `replace_material` refuses an unplanned kind; time-budget retry leaves `retry_count`, a real failure increments it
- [x] `.docs/ai-use-log.md` -- entry

**Acceptance Criteria:**
- Given `npm run dev` and a 30-page Document, when the student starts generation, then three steps finish and each "Åpne" opens a list where every item shows its pages.
- Given a Story 2.1 job, when its Document page opens, then only "Sammendrag — ferdig" is listed.
- Given a job stopped by the time budget, when the student clicks "Prøv igjen", then it resumes at the first unfinished step and `retry_count` does not change.

## Implementation Notes

- Planning note (orchestrator): the dev agent writes the migration and may run `npx supabase db push --dry-run` against dev only; the orchestrator applies it after the human's explicit yes. No real Claude calls in tests (mocked at `lib/ai`). Run Vitest from PowerShell. Type errors caused only by the missing columns before the push are expected; report them (no hand-edited types, no casts).
- Orchestrator (2026-11-14): `20261114120000_key_concepts_flashcards.sql` is written and, after the human's yes, applied to dev (14 of 14); `database.types.ts` is regenerated. Do not edit or re-create the migration. Beyond the Boundaries it has: `planned_steps` default `{summaries}` (so inserts from older code during rollout stay correct; `startGeneration` must still send `GENERATION_STEPS`); check `failure_code is null or status = 'failed'`; trigger `generation_jobs_student_failure_code` that lets the `authenticated` role set `failure_code` only to `stale` (stale marking in `startGeneration` must send `failure_code: 'stale'`; the runner, as `service_role`, writes `time_budget`/`error`). `replace_material` takes rows `{position, term, definition, source_pages}` for `key_concepts` and `{position, front, back, source_pages}` for `flashcards`. Documentation beyond `.docs/ai-use-log.md` (architecture spine, epics) is done by the orchestrator after code and tests.
- Orchestrator (2026-11-14, after code and tests): the dev agent found that `retry_generation_job` in `20261114120000` skipped the AS103 check when `failure_code` is null (`failure_code = 'time_budget'` is NULL, so `not v_time_budget_stop` was NULL); the limit still held through the `retry_count` check, but the student saw the generic message. Fixed by `20261114130000_retry_time_budget_null_fix.sql` (`is not distinct from`), applied to dev after the human's yes (15 of 15). `tsc`, `npm run lint`, `npm run build`, `npx vitest run` from PowerShell (28 files, 503 tests; generation isolation 43/43) pass. Docs: `ARCHITECTURE-SPINE.md` AD-6 (planned steps, retry rules incl. `failure_code`, per-kind routes) and code layout; `epics.md` Story 2.3 decision note. Browser checks still pending.
- Review patch (2026-11-14): `canRetry` allows a `time_budget` stop at any `retry_count` (`failure_code` in the row type, payload and catch-up select); a timeout shortened by the budget is coded `time_budget`; `countSentences` ignores a full stop after digits, allows closing quotes/brackets and knows `etc.`, `jf.`, `mv.`, `o.l.`, `nr.` (side effect: a sentence ending in a number, e.g. "figur 2.", is not counted as ended); Document page lists "Åpne" links for every kind with rows (`listMaterialKinds`); prompts state the schema limits and card range; `job_step_unsupported` log; Realtime test checks `planned_steps`; isolation test for `lang: "en"`. No migrations. `tsc`, `npm run lint`, `npm run build`, `npx vitest run` from PowerShell (28 files, 520 tests) pass.

## Spec Change Log

## Review Triage Log

Pass 1 (2026-11-14). B = blind hunter, E = edge-case hunter, V = verification gap.

| # | Finding | Verdict | Evidence | Route |
|---|---------|---------|----------|-------|
| B1/E1/E-claim | "Prøv igjen" hidden for a time-budget stop at `retry_count` 3, although the RPC allows it | medium | `canRetry` checks only `retry_count`; `failure_code` is not in the row type, payload or catch-up select; contradicts decision 3 | patch |
| E2 | A call timing out because its timeout was shortened to the remaining budget is coded `error` and uses up a retry | medium | `callLimits` cuts the timeout to the budget; the runner maps every timeout to `error`; that stop is caused by the budget (decision 3) | patch |
| B3/E3 | `countSentences` counts "1. normalform" / "17. mai" as sentence ends and misses `."` / `.)`; few abbreviations | medium | Ordinals are common in course text; a valid definition fails the whole call and uses up a retry | patch |
| B2/E5 | Existing material becomes unreachable while a newer job is queued, running or failed before a step | medium | Links come only from the newest job's finished steps; before this story summaries were always shown | patch |
| V1 | Realtime contract test never checks `planned_steps` | medium | Pre-verified; `parseJobPayload` drops payloads without it | patch |
| V2 | `lang` asserted only for `nb`; the `?? "nb"` fallback hides a broken lookup | medium | Pre-verified; no `en` job in the suite | patch |
| B4 | Prompts do not state the limits that fail the call | low | Paid replies are thrown away on a broken limit; stating limits in the prompt is direct | patch |
| B9/E4 | A planned step the runner cannot run fails silently, every retry | low | No log names the step; direct: ids-only log. A DB check limiting student `planned_steps` is rejected (self-harm only) | patch (log only) |
| B6 | AI-use log says 502/503 and "follow-up migration" pending | low | Stale lines | patch (done by orchestrator) |
| E6 | Student can relabel a time-budget stop as `stale` (makes the next retry count) | low | Only harms the student's own retries | reject |
| B5 | Flashcards not deduplicated or ordered | low | Not in the frozen intent; adds rules | reject |
| B7 | Document sent three times per job without prompt caching | low | Haiku 5.5 input is $0.10 / 1M tokens (≈ $0.001 extra per 30-page job); one call per kind, no reused prefix within a call | reject |
| B8 | Sprint status / Spec Change Log / Code Map helper name inconsistent | false | Sprint syncs at presentation; Change Log is for bad_spec loopbacks; extras are in Implementation Notes | reject |
| B10 | Redundant backfill `update` rewrites the table | low | Already applied on dev; harmless on prod's small table; editing an applied migration is worse | reject |
| B11/V3 | No component/route tests for "Åpne", empty states, `notFound()` | low | No DOM harness (deferred, Story 1.3) | reject (covered by the deferred harness item) |
| B12 | Material pages have no `<title>` | low | Cosmetic | reject |

## Verification

**Commands:**
- `npm run build` -- expected: succeeds, no type errors
- `npm run lint` -- expected: no errors
- `npx vitest run` -- expected: all tests pass, incl. the new validation and isolation cases

**Manual checks (if no CLI):**
- Browser: new job on a 30-page Document → three steps, each "Åpne" works, items show pages; an old Document shows only Sammendrag; a forced time-budget stop retries without using up a retry.
