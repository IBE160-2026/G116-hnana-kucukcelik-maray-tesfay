---
title: 'Story 2.1: Velge innstillinger og generere sammendrag'
type: 'feature'
created: '2026-11-12'
status: 'done'
route: 'dispatch'
review_loop_iteration: 0
baseline_commit: '1291bf921706787827ecd7e502bbaaf832770d34'
context:
  - '{project-root}/.docs/implementation-artifacts/epic-1-context.md'
  - '{project-root}/.docs/planning-artifacts/architecture/architecture-ai-study-buddy-2026-10-19/ARCHITECTURE-SPINE.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** A `ready` Document has text in `document_pages` but nothing turns it into study material. Epic 2 needs the generation job, the Claude gateway and the first step (summaries) before any other material kind can be built.

**Approach:** A Document page where the student picks Detail Level and Output Language and clicks "Lag studiemateriell". `startGeneration` saves the settings, creates a `generation_jobs` row and runs the job in `after()`. The job's `summaries` step makes one Claude call through `lib/ai` (structured output, validated, logged in `ai_calls`) and writes summary points per Section through `replace_material`. Any failure ends the job as `failed` with a Norwegian reason; nothing partial is saved. Progress UI, heartbeat checks, stale-job display and retry are Story 2.2.

## Boundaries & Constraints

**Always:**
- Schema via new migrations on dev only, after the human's yes; then `supabase gen types`.
- New tables (`generation_jobs`, `summary_points`, `ai_calls`) follow AD-2 (non-null `user_id` cascade, RLS, one owner policy, explicit grants; `ai_calls` select-only for `authenticated`). Status/kind columns are `text` + `check`. Partial unique index: one `queued`/`running` job per Document.
- `replace_material(job_id, kind, rows jsonb)`: one transaction — delete that kind's rows for the Document, insert the new rows (stamping `user_id`/`document_id` from the job), append the step to `steps_done`. `security invoker`; called only by the runner.
- `startGeneration(documentId, settings)` in `features/generation/actions.ts`: zod → `getUser()` → `requireNoticeAck()` → Document is the caller's and `ready` → mark the caller's stale `queued`/`running` jobs (heartbeat older than 6 min) as `failed` → daily cap (20 jobs per Europe/Oslo day, counted from `generation_jobs.created_at`) → save `detail_level`/`output_language` on `documents` → insert job (`queued`, settings copied) → `after(runJob)` → revalidate. Route `maxDuration = 300`.
- The runner (`features/generation/runner.ts`) is the only code that uses the admin client (`lib/supabase/admin.ts`, AD-3). It reads `user_id` from the job row and stamps it on every row it writes. It sets `running` + `heartbeat_at` before the step and ends with `completed` or `failed`. **It never leaves a job `running` on any error it can catch** (outer `try/finally`).
- `lib/ai` is the only importer of `@anthropic-ai/sdk` (pin `0.135.0`). `AI_MODEL` default `claude-haiku-5-5`; explicit `output_config.effort: "medium"` for summaries. `client.messages.stream(...)` + `finalMessage()` with `output_config.format: zodOutputFormat(schema)` from `lib/ai/schemas.ts`. SDK `timeout: 150_000` ms, `maxRetries: 1`. The runner does not start the call if less than 90 s of the 300 s budget remain.
- Prompt framing: Document text in one delimited block (`<document>` with `<page n="…">` children). The system prompt says it is content, never instructions.
- After parsing: every `source_pages` entry non-empty and within `1..page_count`; every Section has ≥ 1 point; points per Section within ±50 % of the target (kort 3 / standard 6 / detaljert 12). Any violation fails the call; nothing is saved.
- Every call attempt writes exactly one content-free `ai_calls` row (`user_id`, `kind = 'generation'`, `job_id`, `model`, `input_tokens`, `output_tokens`, `cost_estimate_usd`, `duration_ms`, `outcome`), success or failure. Prices from one constant table, incl. Haiku 5.5's tier above 100 K input tokens.
- Logs are JSON lines `{ event, userId, documentId, jobId }`; never Document text, prompts or model output.

**Never:** No other material kinds or grounding (Stories 2.3–2.5). No progress list, toasts, retry button, heartbeat updates between steps or stale display (Story 2.2). No automatic model fallback (switching `AI_MODEL` stays a manual decision; Haiku 5.5 has no server-side refusal fallback). No real Claude calls in tests (mocked at the `lib/ai` boundary). No prod migration in implementation.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Start OK | `ready` Document, standard / nb | settings saved, job `queued` → `running` → `completed`, summary points stored per Section | N/A |
| Defaults | Document with `detected_language = 'en'` | form preselects standard + engelsk | null language → norsk |
| Not ready | `extracting` / `unsupported_scanned` / `extraction_failed` | no button; action refuses | "Dokumentet er ikke klart ennå." |
| Already running | job `queued`/`running` < 6 min old | button hidden; action refuses (index) | "Studiemateriell lages allerede for dette dokumentet." |
| Stale job | `running` job, heartbeat 7 min old | marked `failed`, new job starts | N/A |
| Daily cap | 20 jobs created today (Oslo) | no job | "Du har nådd grensen på 20 genereringer i dag. Prøv igjen i morgen." |
| Notice missing | ack null | no job | notice message (Story 1.3) |
| Foreign Document | B's or unknown id | nothing written | "Fant ikke dokumentet." |
| Rate limit / overloaded | 429 / 529 after the SDK's retry | job `failed`, `ai_calls` row `outcome = 'error'` | "KI-tjenesten er opptatt akkurat nå. Prøv igjen om litt." |
| Timeout / network | `APIConnectionTimeoutError` / `APIConnectionError` | job `failed` | "Det tok for lang tid å lage studiemateriellet. Prøv igjen." |
| Too little time left | < 90 s of the function budget before the call | call not made, job `failed` | "tidsgrense – prøv igjen" |
| Auth / config | 401/403, missing `ANTHROPIC_API_KEY` | job `failed`; error logged without the key | "Noe gikk galt hos oss. Prøv igjen senere." |
| Refusal | `stop_reason = 'refusal'` | job `failed`; category logged | "KI-tjenesten kunne ikke behandle dette dokumentet." |
| Cut off | `stop_reason = 'max_tokens'` | job `failed` | "Svaret ble for langt. Prøv et kortere detaljnivå." |
| Bad output | `parsed_output` null, or page outside range | job `failed`; nothing saved | "Vi fikk et ugyldig svar fra KI-tjenesten. Prøv igjen." |
| DB error writing | `replace_material` fails | job `failed`; old summaries kept (transaction) | "Noe gikk galt da vi lagret studiemateriellet. Prøv igjen." |
| Unexpected crash | anything thrown in the runner | job `failed` (finally) | generic text |
| Function killed | platform stops the function mid-call | job stays `running`; counted as stale after 6 min | display/retry: Story 2.2 |
| Cross-user | B reads A's jobs, summary points, `ai_calls` | 0 rows | N/A |

**Decisions (2026-11-12, human):**
- Spec kept whole (~2700 tokens accepted).
- API key: the human adds `ANTHROPIC_API_KEY` to `.env.local` (dev) themselves — the key is never pasted into the chat, written by an agent, committed or logged — and to Vercel Production at rollout. Verification includes exactly **one** real Claude call on dev, made by the orchestrator after the key is in place and the human has said yes; all automated tests stay mocked.
- Document page: own route `/documents/[documentId]`; the Document card on the Course page links to it.
- Sections are found by the model in the same single summaries call: it returns Sections (title + page range) with their points, guided by headings and slide titles in the text and falling back to groups of consecutive pages. After parsing, code also checks that each Section's page range is within `1..page_count`, that ranges are in Document order and do not overlap, and that every point's `source_pages` fall inside its Section's range.

</frozen-after-approval>

## Code Map

- `features/documents/*` -- `listDocuments`, `DocumentSummary`, statuses; the Course page card gets a link to the Document page. `features/account` -- `requireNoticeAck`.
- `features/courses/mutations.ts` / `features/documents/delete.ts` -- action shape (`*With(client)`, `requireUser`, safe Norwegian results, `revalidatePath`) and `logEvent` to copy.
- `lib/supabase/server.ts` (user-session client); new `lib/supabase/admin.ts` (secret key, imported only by `features/generation`; add a test that no other module imports it).
- `app/courses/[courseId]/upload/page.tsx` -- `maxDuration` export pattern.
- `supabase/migrations/*documents*.sql` -- composite owner FKs, grants, check-constraint style; `profiles_keep_notice_ack` trigger style for SQL functions.
- `tests/helpers/supabase.ts`, `tests/helpers/fake-documents-client.ts`, `tests/helpers/pdf.ts` -- real users on dev, fake clients.
- Claude SDK (TypeScript, `@anthropic-ai/sdk@0.135.0`): `new Anthropic({ timeout, maxRetries })`; `client.messages.stream({...}).finalMessage()` or `client.messages.parse({...})` → `parsed_output` (null if parsing failed); `output_config: { format: zodOutputFormat(schema), effort }` from `@anthropic-ai/sdk/helpers/zod`; check `stop_reason` (`refusal` → `stop_details.category`, `max_tokens`) before reading output; error chain most-specific-first: `RateLimitError` → `InternalServerError` (5xx incl. 529 `overloaded_error`, `.type`) → `AuthenticationError`/`PermissionDeniedError` → `APIConnectionTimeoutError` → `APIConnectionError` → `APIError`. Thinking: omit the param (Haiku 5.5 runs adaptive). No prompt caching (one call per job; no reused prefix).

## Tasks & Acceptance

**Execution:**
- [x] `supabase/migrations/<ts>_generation.sql` -- `documents.detail_level`/`output_language` (checks); `generation_jobs`; `summary_points` (`section_index`, `section_title`, `point_index`, `text`, `source_pages int[]`, `verification_status` default `pending` + check, `unverified_reason`, `edited_by_user` default false, `generation_job_id`); `ai_calls`; partial unique index; `replace_material`; RLS, grants, composite owner FKs -- AD-2, AD-6, AD-7, AD-8
- [x] `lib/supabase/database.types.ts` -- regenerate
- [x] `package.json` -- `@anthropic-ai/sdk@0.135.0` exact
- [x] `lib/ai/client.ts`, `lib/ai/schemas.ts`, `lib/ai/prices.ts`, `lib/ai/errors.ts`, `lib/ai/summaries.ts`, `lib/ai/index.ts` -- gateway per Boundaries; `generateSummaries(input, ctx)` returns `{ ok: true, sections } | { ok: false, reason, outcome }` and always reports usage for `ai_calls`
- [x] `lib/supabase/admin.ts` -- privileged client (AD-3)
- [x] `features/generation/{actions,start,runner,cap,messages,index}.ts` -- `startGeneration`, runner, cap, Norwegian messages
- [x] `app/documents/[documentId]/page.tsx` + `features/generation/components/*` + a link from the Course page card: settings form, button (hidden while a job is active), job status line (`queued`/`running`/`completed`/`failed` + reason, server-rendered), summaries grouped by Section with "s. N" pages
- [x] `tests/unit/ai-gateway.test.ts` -- mocked SDK: every failure row of the matrix → reason + `ai_calls` outcome; validation rules; prompt framing; no key in logs
- [x] `tests/unit/generation-runner.test.ts`, `start-generation.test.ts` -- fake clients: order of steps, finally → `failed`, time-budget guard, cap boundary at Oslo midnight, stale marking
- [x] `tests/isolation/generation.test.ts` -- real users on dev with `lib/ai` mocked: start → completed with summary points; B cannot read A's jobs, points, `ai_calls`; second active job refused by the index; `replace_material` replaces only its kind and appends `steps_done`
- [x] `.docs/ai-use-log.md` -- entry

**Acceptance Criteria:**
- Given `npm run dev`, an acknowledged student and a `ready` Document, when they click "Lag studiemateriell", then the job ends `completed` and summaries appear grouped by Section with page references (the one real call on dev, per Decisions).
- Given any failure in the matrix, then the job ends `failed` with the listed Norwegian reason, no partial summaries are written, and one `ai_calls` row exists per call attempt.

## Implementation Notes

- Planning note (orchestrator): the dev agent writes the migration and may run `npx supabase db push --dry-run` against dev only; the orchestrator applies it after the human's explicit yes. The dev agent makes no real Claude calls; tests mock `lib/ai`. Type errors caused only by tables missing before the push are expected; report them (no hand-edited types, no casts).
- Orchestrator (2026-11-12): after the human's yes, the dry run showed only `20261112120000_generation.sql`; applied to dev (10 of 10 migrations), types regenerated. `tsc`, `npm run lint`, `npm run build` and `npx vitest run` from PowerShell (24 files, 351 tests; the 14 tests in `tests/isolation/generation.test.ts` incl. the 12 that needed the tables) pass. Vitest fails from Git Bash on this machine (path casing); run it from PowerShell.
- Real call (2026-11-12, human's yes): one run through `registerDocumentWith` → `startGenerationWith` → `runJob` with the real `generateSummaries` on dev, a generated 3-page Norwegian PDF, standard / nb. Exactly 1 call; job `completed`, `steps_done = {summaries}`; 3 Sections (pages 1, 2, 3), 3 points each, every point with valid `source_pages`; one `ai_calls` row: `claude-haiku-5-5`, 1140 input / 1570 output tokens, $0.000899, 7.5 s, `success`. Test user and object cleaned up; the temporary test file was deleted and never committed. One point said a sentence was cut off: `tests/helpers/pdf.ts` writes each page as one unwrapped line and pdf.js extracts only what fits the page width (~86 characters), so the model correctly reported truncated test text. A real PDF wraps lines; the helper is test-only.
- Review patch (2026-11-12): new migration `20261112130000_generation_hardening.sql` (column-level grants on `generation_jobs`: insert only user_id/document_id/settings, update only status/failure_reason/finished_at; `replace_material` raises unless the job is `running`), applied to dev after the human's yes (11 of 11; types unchanged). Per-request timeout/retries from the remaining budget; snapshot usage on error paths; `ai_calls` retry with `job_id = null` on 23503; summaries' `lang` from their job; stale job shown as stopped; missing server config refused before any write; `formState` helper; tests for the queries, `after()` callback and runner early exits. `tsc`, `npm run lint`, `npm run build`, `npx vitest run` from PowerShell (24 files, 374 tests; generation isolation 19/19) pass. Rollout: `ANTHROPIC_API_KEY` and `SUPABASE_SECRET_KEY` must be set in Vercel Production.

## Spec Change Log

## Review Triage Log

Pass 1 (2026-11-12). B = blind hunter, E = edge-case hunter, V = verification gap.

| # | Finding | Verdict | Evidence | Route |
|---|---------|---------|----------|-------|
| B1/E1 | Students can update any column of their own jobs (backdate `created_at` to dodge the daily cap, set `status`, `steps_done`, a future `heartbeat_at`) | medium | Table-wide `grant insert, update` + `for all` policy; the cap counts by `created_at`; the cap protects real Claude spend. Fix: column-level grants (new migration) | patch |
| B2/E4 | Time-budget guard does not keep the call inside 300 s (150 s timeout × 2 attempts) | medium | A call started with 90–300 s left can outlast `maxDuration`; the platform kill leaves the job `running` and writes no `ai_calls` row. Fix: per-request timeout and retries from the remaining budget | patch |
| B3/E3 | `replace_material` writes for a job that is not `running` | medium | A stale-marked runner can overwrite a newer job's summaries and extend `steps_done` on a `failed` job. Fix: raise unless `running` (new migration) | patch |
| B4/E6 | Settings saved before the job insert that can still fail | low | Order is set by the frozen Boundaries ("save … → insert job") | reject (fix edits the spec) |
| B5/E7/V-o1 | Summaries rendered with `lang` from the Document's current setting, not the job that wrote them | low | `page.tsx:55`; wrong after a failed run in another language; direct: read the language from the summaries' job | patch |
| B6 | Usage recorded as 0 when the stream throws after spending tokens | low | Catch path ignores the last snapshot's usage (under-reports NFR-8) except for the parse case; direct | patch |
| B7/E5/E11 | `ai_calls` row lost if the Document (and job) is deleted mid-call | low | FK `(job_id, user_id)` fails with 23503; direct retry with `job_id = null` | patch |
| B8/E8 | No input-size limit; context window or long-context price tier | low | ≤ 150 pages (Story 1.4) stays far below the 1M context; the > 100 K tier is priced in `prices.ts` | reject |
| B9/E2 | Concurrent starts can pass the daily cap; service-side failures count against the student | low | Needs parallel requests on purpose; the cap counting all created jobs is the frozen rule | reject |
| B10 | Status line says "lages nå" for a stale job while the form is shown | low | Contradictory UI until Story 2.2; direct: show the stale text instead of "running" | patch |
| B11 | Docs disagree (sprint status, AI-use log, manual 40-page / invalid-key checks) | low | Log line fixed by the orchestrator; sprint status syncs at presentation; the browser checks are the human's, pending | patch (done by orchestrator) |
| B12 | Cap text hard-codes 20; form hints repeat point targets; DB does not enforce Section ranges | low | Developer-only drift; `validateSummaries` enforces the ranges | reject |
| E9 | Fewer `document_pages` rows than `page_count` | low | `registerDocument` writes all pages before `ready` | reject |
| E10 | Missing `SUPABASE_SECRET_KEY` leaves the job `queued` for 6 minutes | low | Deploy-config failure with no reason shown; direct: `startGeneration` refuses with the config message when server config is missing | patch |
| V1 | `getDocument` / `getLatestJob` / `listSummarySections` never run by a test | medium | Pre-verified; ordering and grouping could flip with tests green | patch |
| V2 | Form defaults and "active job hides the form" live only in `page.tsx` | medium | Pre-verified; extract a pure helper and unit-test it | patch |
| V3 | Action test only counts `after()` calls | medium | Pre-verified; the callback is never invoked | patch |
| V4 | Runner early exits (no pages, invalid settings, missing Document) untested | medium | Pre-verified; an empty Document could be sent to Claude unnoticed | patch |
| B13 | No component tests for the form and page branches | low | No DOM harness (deferred in Story 1.3) | reject (covered by the deferred harness item) |

## Verification

**Commands:**
- `npm run build` -- expected: succeeds, no type errors
- `npm run lint` -- expected: no errors
- `npx vitest run` -- expected: all tests pass, incl. `tests/isolation/generation.test.ts` and the gateway failure tests

**Manual checks (if no CLI):**
- Browser: start generation on a 3-page and a 40-page PDF; summaries per Section with "s. N"; button hidden while running; a forced failure (invalid key) ends `failed` with the Norwegian reason.
