---
title: 'Story 2.4: Generere quiz'
type: 'feature'
created: '2026-11-15'
status: 'done'
route: 'dispatch'
review_loop_iteration: 0
baseline_commit: '8d7da48fcb8ddd6cee13051600f5e069f2e2e75d'
context:
  - '{project-root}/.docs/implementation-artifacts/epic-1-context.md'
  - '{project-root}/.docs/implementation-artifacts/spec-2-1-sammendrag.md'
  - '{project-root}/.docs/implementation-artifacts/spec-2-2-fremdrift-retry.md'
  - '{project-root}/.docs/implementation-artifacts/spec-2-3-nokkelbegreper-flashcards.md'
  - '{project-root}/.docs/planning-artifacts/architecture/architecture-ai-study-buddy-2026-10-19/ARCHITECTURE-SPINE.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** A job produces summaries, key concepts and flashcards, but students have nothing to test themselves with (FR14). There is also no material shape yet where a correct answer must stay hidden from the student until they act (AD-9).

**Approach:** Add the `quiz` step after `flashcards`, one Claude call through `lib/ai` from the Document's page text, validated and written through `replace_material` into a new AD-8/AD-14 `questions` table holding both multiple-choice and short-answer items. `GENERATION_STEPS` extends to `[summaries, key_concepts, flashcards, quiz]`; `generation_jobs.planned_steps` already allows `quiz` (Story 2.3's check constraint). Unlike the other three kinds, the columns that would let a student answer without thinking (`correct_option`, `explanation`, `model_answer`) are closed to the `authenticated` role from this story onward, not opened later in Story 3.2. The Document page shows only a count; quiz has no "Åpne" page yet.

## Decisions (2026-11-15, human)

1. **Correct-answer columns locked down now, not in Story 3.2.** `questions.correct_option`, `.explanation` and `.model_answer` are left out of the column-level `select` grant given to `authenticated`; only `service_role` can read them (the runner, and later a security-definer reveal function in Story 3.2). *Why:* AD-9 requires that a correct option or model answer is sent to the client only after an answer is submitted. Granting plain `select` on the whole table now, the way the other three material tables do, would mean any authenticated user could read every answer straight through the Supabase client the moment this story reaches prod — a real gap sitting open until Story 3.2 ships, not a theoretical one.
2. **No quiz-viewing route in this story.** `STEP_ROUTES` gets no `quiz` entry, so `stepHref` returns `null` for the quiz step — the same behavior the code already has for any step without its own page. The Document page shows "Ferdig! Du har N kort og M spørsmål klare." once a job with `quiz` planned completes, nothing more. *Why:* the acceptance criteria ask only for a count. A page today could show question text and options but never the answer, which is an odd, half-finished thing to ship and likely gets replaced wholesale once Story 3.2 builds the real quiz-taking flow.

**Defaults chosen with the human:**
- **Source text:** `quiz` reads the Document's `document_pages` text directly, like the other three steps. *Why:* AD-5's single text source; page references stay checkable against it.
- **Question count:** scales with the page count `p`, the same shape as Story 2.3's `flashcardRange`: `low = clamp(round(p × 10/30), 5, 50)`, `high = clamp(max(round(p × 20/30), low + 5), 5, 60)` (30 pages → 10–20; 3 pages → 5–10; 150 pages → 50–60). *Why:* the AC's "at least 10 Questions ... for a 30-page Document" is the floor at `p = 30`; a proportional range with floors and ceilings keeps small and large Documents sensible, matching the precedent already set for Flashcards.
- **Multiple-choice share:** target 70%, accepted band 55%–85% of the question count, checked after parsing. *Why:* the AC says "about 70%"; a model cannot reliably hit an exact percentage, and a band wide enough to be reasonable but narrow enough to reject a quiz that ignores the instruction (e.g. all short-answer) is more honest than silently coercing counts after the fact.
- **Distractor and question distinctness:** a multiple-choice question's 4 options must be pairwise distinct after trimming; no two questions in the same quiz may share the same `question` text after trim and lower-casing. *Why:* AD-7's "invalid output fails the step" rule, applied the same way Story 2.3 rejects a broken definition — better to fail and retry than save a quiz with an unusable question.
- **Detail Level** does not affect the quiz, matching Story 2.3's Key Concepts/Flashcards. *Why:* FR10 scopes Detail Level to summaries.
- **Grounding columns exist, grounding itself does not run yet.** `questions` gets the full AD-8 shape (`source_pages`, `verification_status`, `unverified_reason`, `edited_by_user`) so Story 2.5's grounding step can process it exactly like the other three kinds when it ships; until then quiz rows stay `pending`, the same state summaries/key_concepts/flashcards are already in today.

## Boundaries & Constraints

**Always:**
- Schema via one new migration, dev first after the human's yes, then `supabase gen types`; prod at rollout.
- `GENERATION_STEPS` becomes `["summaries", "key_concepts", "flashcards", "quiz"]`. No change needed to `generation_jobs.planned_steps`'s check constraint — Story 2.3's migration already allows `'quiz'` in the array.
- New table `questions`: `position`, `type` (`multiple_choice` | `short_answer`), `question` (the prompt text), `options` (text[], length 4, multiple-choice only), `correct_option` (int 0–3, multiple-choice only), `explanation` (multiple-choice only), `model_answer` (short-answer only) — plus `user_id`, `document_id`, `generation_job_id` and the AD-8 columns (`source_pages int[]` non-empty and ≥ 1, `verification_status` default `pending`, `unverified_reason`, `edited_by_user` default false). Composite owner FKs with cascade to `documents` and `generation_jobs`, `unique (document_id, position)`, RLS with one owner policy (`for all`, `using`/`with check` on `user_id`).
- A check constraint ties `type` to its columns: `multiple_choice` requires `options`/`correct_option`/`explanation` all non-null (and `model_answer` null); `short_answer` requires `model_answer` non-null (and `options`/`correct_option`/`explanation` null).
- Grants (decision 1): `revoke all on table public.questions from anon, authenticated;` then `grant select (id, user_id, document_id, generation_job_id, position, type, question, options, source_pages, verification_status, unverified_reason, edited_by_user, created_at) on table public.questions to authenticated;` — `correct_option`, `explanation`, `model_answer` are not in that list. `grant all on table public.questions to service_role;`. Any future client code for this table must select an explicit safe column list, never `select('*')`, or the query is refused outright.
- `replace_material(job_id, kind, rows)` accepts `quiz` as a fourth kind (whitelist extended), with the same rules as the other three: job must be `running`, rows stamped from the job (never from the input), one transaction, every `source_pages` entry within the Document's `page_count`, `quiz` must be in the job's `planned_steps`, step appended to `steps_done` once.
- Runner: no structural change — it already iterates the job's `planned_steps` minus `steps_done` in the canonical AD-6 order, so `quiz` simply becomes the step the loop reaches after `flashcards`.
- `lib/ai`: `generateQuiz`, following the same gateway rules as `generateFlashcards`/`generateKeyConcepts` (structured output with a zod discriminated-union schema in `schemas.ts`, delimited `<document>` block, explicit `effort`, one `ai_calls` row per attempt, refusal/max_tokens/invalid-output mapping). Output Language from the job.
- Validation after parsing (any violation fails the call; nothing is saved):
  - item count within `questionRange(pageCount)` (Defaults above);
  - the multiple-choice share within the accepted band (Defaults above);
  - every item: `question` non-empty, `source_pages` non-empty and within `1..page_count`;
  - multiple-choice: exactly 4 options, each non-empty, pairwise distinct after trim; `correct_option` between 0 and 3; `explanation` non-empty;
  - short-answer: `model_answer` non-empty;
  - no two questions share the same `question` text after trim and lower-casing.
- Document page: once a job whose `planned_steps` includes `quiz` reaches `completed`, show "Ferdig! Du har N kort og M spørsmål klare." (N = the Document's flashcard count, M = its question count) in place of the current generic "Studiemateriellet er klart."; a job without `quiz` planned (every job before this story) keeps the existing generic text unchanged.
- Norwegian UI text; logs ids only.

**Never:** No quiz-taking, scoring, attempts or Weak Points (Epic 3, AD-9) — this story only generates and stores Questions. No quiz-viewing route (decision 2). No grounding of quiz rows (Story 2.5); they stay `pending`. No change to the 20-per-day cap, the 3-retry limit, Realtime, or any existing behavior of the summaries/key_concepts/flashcards steps. No admin client outside the runner. No prod migration in implementation.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| New job OK | 30-page `ready` Document | `planned_steps` includes `quiz`; four steps → `completed`; 10–20 Questions stored, multiple-choice share 55–85 % | N/A |
| Old job (pre-2.4) | job with `planned_steps = {summaries, key_concepts, flashcards}` | unaffected; no quiz step shown, nothing "venter" for quiz | N/A |
| Completion count, quiz planned | job with `quiz` planned completes | "Ferdig! Du har N kort og M spørsmål klare." shown | N/A |
| Completion count, quiz not planned | pre-2.4 job completes | existing generic "Studiemateriellet er klart." unchanged | N/A |
| Direct read of answers | `authenticated` selects `correct_option`/`explanation`/`model_answer`, even on own rows | query refused | permission error (column grant) |
| Too few / many questions | 3 questions for 30 pages, or 70 | call fails, nothing saved | invalid-output text |
| MC share off | 20 % multiple choice for 30 pages | call fails | invalid-output text |
| Duplicate options | a multiple-choice question with two identical options | call fails | invalid-output text |
| Duplicate questions | two questions with the same text (any case/whitespace) | call fails | invalid-output text |
| Page out of range | source page 31 on a 30-page Document | call fails (and `replace_material` refuses) | invalid-output text |
| Small Document | 3 pages | 5–10 questions accepted | N/A |
| Kind not planned | runner/`replace_material` asked to write `quiz` for a job that did not plan it | refused, nothing written | DB error → `error` |
| Cross-user data | B reads A's questions | 0 rows (and only the safe columns, even for A) | N/A |

</frozen-after-approval>

## Code Map

- `features/generation/steps.ts` -- `GENERATION_STEPS` (today `["summaries", "key_concepts", "flashcards"]`) gains `"quiz"`; `STEP_ROUTES` stays untouched (decision 2, no `quiz` entry).
- `features/generation/runner.ts` -- no structural change expected; verify the step-dispatch reaches a `quiz` case the same way it reaches `flashcards`.
- `features/generation/queries.ts`, `messages.ts`, `app/documents/[documentId]/page.tsx` -- flashcard + question counts for the Document, new completion-message text, gated on `quiz` being in `planned_steps`.
- `lib/ai/flashcards.ts`, `key-concepts.ts` -- gateway and validation pattern to copy for `lib/ai/quiz.ts` (new file: `questionRange`, MC-share check, option/question dedup, `validateQuiz`, `buildQuizPrompt`, `generateQuiz`).
- `lib/ai/schemas.ts` -- add the discriminated-union `questionSchema` (`multiple_choice` | `short_answer`) and `quizOutputSchema`, plus length constants (`QUESTION_MAX`, `OPTION_MAX`, `EXPLANATION_MAX`, `MODEL_ANSWER_MAX`).
- `supabase/migrations/20261114120000_key_concepts_flashcards.sql` -- `replace_material`'s kind whitelist (`kind not in (...)`) and its `if/elsif` insert pattern, to extend with a `quiz` branch in the new migration's `create or replace function`.
- Tests to extend/add: `tests/unit/quiz.test.ts` (new), `tests/unit/{generation-runner,generation-steps}.test.ts`, `tests/isolation/generation.test.ts`.

## Tasks & Acceptance

**Execution:**
- [x] `supabase/migrations/<ts>_quiz.sql` -- `questions` table, type-consistency check, column-level `select` grant excluding the answer columns, `replace_material` extended for `quiz` -- AD-2, AD-6, AD-8, AD-9, AD-14
- [x] `lib/supabase/database.types.ts` -- regenerate
- [x] `lib/ai/schemas.ts`, `lib/ai/quiz.ts`, `lib/ai/index.ts` -- the quiz call + validation helpers (`questionRange`, MC-share check, option/question dedup) -- FR14
- [x] `features/generation/steps.ts` -- `GENERATION_STEPS = ["summaries", "key_concepts", "flashcards", "quiz"]`
- [x] `features/generation/runner.ts` -- confirm/wire the `quiz` step into the existing loop
- [x] `features/generation/messages.ts`, `queries.ts`, `app/documents/[documentId]/page.tsx` -- flashcard + question counts, new completion message gated on `quiz` planned
- [x] `tests/unit/quiz.test.ts` -- validation: counts (3 / 30 / 150 pages), MC-share band, option distinctness, question dedup, page range, failure mapping
- [x] `tests/unit/generation-runner.test.ts`, `generation-steps.test.ts` -- `quiz` wired into the step loop; pre-2.4 jobs unaffected
- [x] `tests/isolation/generation.test.ts` -- new job → four steps and rows; B cannot read A's questions; `authenticated` cannot select `correct_option`/`explanation`/`model_answer` even for its own rows; `replace_material` refuses `quiz` on a job that did not plan it
- [x] `.docs/ai-use-log.md` -- entry

**Acceptance Criteria:**
- Given a 30-page `ready` Document, when the student starts generation, then the `quiz` step writes at least 10 Questions (about 70 % multiple choice) through `replace_material`, each with a validated option count and `source_pages`; invalid output fails the step instead of being saved.
- Given a completed job with `quiz` planned, when the student views the Document, then they see "Ferdig! Du har N kort og M spørsmål klare.", and `correct_option`/`explanation`/`model_answer` are never selectable by the `authenticated` role, even on the student's own rows.
- Given a 30-page text-based PDF generated five times, when the five runs are measured, then the median time from upload-complete to quiz-ready is under 2 minutes (NFR1), and the `ai_calls` cost per Document is recorded against the about-NOK-2 budget (NFR10) for the PD-2 QA evidence.

## Implementation Notes

- Planning note (orchestrator): the dev agent writes the migration and may run `npx supabase db push --dry-run` against dev only; the orchestrator applies it after the human's explicit yes. No real Claude calls in unit/isolation tests (mocked at `lib/ai`); the NFR1/NFR10 timing and cost measurement is a separate manual task against dev with real calls, run after the automated suite is green. Run Vitest from PowerShell. Type errors caused only by the missing `questions` table/columns before the push are expected; report them (no hand-edited types, no casts).
- Orchestrator (2026-11-15): `20261115133737_quiz.sql` and `20261115134339_material_grants_hardening.sql` are written and, after the human's yes, applied to dev (17 of 17); `lib/supabase/database.types.ts` is regenerated. Do not edit or re-create either migration. Facts the code must follow:
  - `questions` columns: `position`, `type`, `question` (1–1000 chars), `options text[]`, `correct_option int`, `explanation` (1–2000), `model_answer` (1–2000), plus the AD-8 columns. Check `questions_type_shape` enforces the per-type columns, exactly 4 non-null, non-empty options and `correct_option` 0–3. Option length and distinctness are not checked in the database; `lib/ai/quiz.ts` must enforce them (define `OPTION_MAX` in `schemas.ts`, e.g. 500).
  - `replace_material(job_id, 'quiz', rows)` takes rows `{position, type, question, options, correct_option, explanation, model_answer, source_pages}`; the other type's fields must be `null` (send them explicitly as `null`).
  - Grants: `authenticated` has no table-level privilege on `questions`, only column `select` on `id, user_id, document_id, generation_job_id, position, type, question, options, source_pages, verification_status, unverified_reason, edited_by_user, created_at`. Any user-session query on `questions` must list columns from that set; `select('*')` and any answer column are refused. Counting: `select('id', { count: 'exact', head: true })`. The generated `Row` type still lists the answer columns; that does not make them readable.
  - The hardening migration leaves `authenticated` with `select` only on `summary_points`, `key_concepts`, `flashcards`, `ai_calls` (it removed TRUNCATE, REFERENCES, TRIGGER, MAINTAIN). No code change follows from it; add an isolation assertion that `authenticated` cannot insert/update/delete on these four and on `questions`.
  - Completion message: `JobProgress` is a client component that only has the job row; the counts must come from the server (the page already calls `router.refresh()` when a job ends). Both the visible status line (`STATUS_TEXT.completed`) and the live-region announcement (`announcementFor`) must use "Ferdig! Du har N kort og M spørsmål klare." when the job planned `quiz`, and keep "Studiemateriellet er klart." otherwise. Never announce wrong or stale counts; if counts are not yet known on the client when the status flips, announce the generic text rather than guessed numbers, or follow the refresh.
- Dev agent (2026-11-15): Implemented tasks 3–10 (migration and types left as the orchestrator applied/generated them, untouched; their checkboxes left for the orchestrator). `lib/ai/schemas.ts`: `QUESTION_MAX` 1000, `OPTION_MAX` 500, `EXPLANATION_MAX`/`MODEL_ANSWER_MAX` 2000, `OPTION_COUNT` 4, `questionSchema` as a zod discriminated union and `quizOutputSchema`; checked that the SDK's `zodOutputFormat` turns it into `anyOf` of two strict objects (supported) with the `type` literal moved into a description, so the API does not enforce `type` but the SDK's zod parse does (a mismatch → `invalid_output`). `lib/ai/quiz.ts`: `questionRange`, `mcShareWithin` (integer 55–85 % inclusive), `optionsDistinct` (after trim), `validateQuiz` (all spec rules; question dedup via `normaliseTerm`, i.e. trim + collapsed whitespace + lower case; rows in model order with all 8 keys, the other type's fields `null`), `buildQuizPrompt`, `generateQuiz` (32k max tokens, same gateway). Runner: `generateQuiz` option and a `quiz` entry in `STEP_CALLS`, no structural change. Completion message: `completionText(planned_steps, counts)` in `steps.ts`, `MESSAGE_COMPLETED`/`messageCompletedWithCounts` in `messages.ts`, `getMaterialCounts` (head counts, `select('id')` on both tables) in `queries.ts`; the page reads counts only when the latest job is `completed` and planned `quiz`, and passes them to `JobProgress`, which shows them in the status line and passes the text to `announcementFor` (new optional `completion` argument, default the generic text). When the job flips to completed on the client the counts are not known yet, so the generic text is announced; after `router.refresh()` brings the counts, the count sentence is announced once. `listMaterialKinds` unchanged (no quiz link). Deviation: two existing runner tests used `quiz` as the example of an unsupported planned step; they now use `grounding`. `tests/unit/start-generation.test.ts` updated for the four planned steps. Isolation additions: four steps/10 questions/4 `ai_calls` for a new job; head counts; `replace_material` refuses `quiz` unplanned, wrong shapes and out-of-range pages, and writes stamped rows when planned; answer columns, `*` and a filter on `correct_option` refused (42501) for A on own rows and for B; B reads 0 questions; students cannot insert/update/delete on `summary_points`, `key_concepts`, `flashcards`, `questions`, `ai_calls` (42501, counts unchanged); anon refused on `questions`; cascade removes questions. Verification: `npx tsc --noEmit` exit 0; `npm run lint` exit 0; `npm run build` exit 0; `npx vitest run` from PowerShell: 29 files, 563 tests passed (unit only: 20 files, 429 tests). Manual browser checks and the NFR1/NFR10 timed runs not done.
- Review patch (2026-11-15): Applied the ten `patch` rows of the triage log; defer/reject rows untouched, no migration or types change. B4/E2 + E3: `getMaterialCounts(client, { documentId, jobId, userId? })` filters both head counts on `generation_job_id` (and `document_id`) and returns `null` on any error after logging `{"event":"material_counts_failed",userId,documentId,jobId}`; the Document page chains it after `getLatestJob` in parallel with `listMaterialKinds` and passes the completed job's id, so a failed read shows the generic text instead of breaking the page. V1: `STATUS_TEXT` moved to `steps.ts`; new pure `statusLineText(status, plannedSteps, counts)` (the visible line, `completionText` once completed) and `completionFollowUp(announced, status, plannedSteps, counts)` (the count sentence to announce after the refresh, or null: only if the job completed on this page, is still completed, planned quiz, counts known, not already announced); `JobProgress` uses both. Unit tests: status line from `completionText`; follow-up announced once when counts arrive after the flip, nothing on a page loaded completed, with null counts, without quiz planned, on repeated renders, or when not completed. V3: `questionRange(20)` → 7–13, `questionRange(200).low` → 50. V4: unplanned quiz → 22023 + "kind not planned"; both shape violations → 23514 + "questions_type_shape" (the code the dev DB returned when run); out-of-range page → 22023 + "page outside the document". V5: a second successful quiz write on the same running job leaves exactly one `quiz` in `steps_done`. V6: a quiz row carrying B's `user_id`, `otherDocumentA` and `jobA` is stored with the running job's `user_id`/`document_id`/`generation_job_id`. Isolation for counts: the writing job → 6/10, the Document's newest (empty) job → 0/0, B → 0/0; a malformed job id → `null` plus exactly one ids-only log line. V7: `lib/ai/call.ts` already maps it — the SDK's `zodOutputFormat(...).parse` throws a plain `AnthropicError` (not `APIError`), and `streamCall` turns a non-API `AnthropicError` after a stream snapshot into `parsed: null` → `invalid_output` with one `ai_calls` row (no gateway change). New quiz test builds the real error with `zodOutputFormat(quizOutputSchema).parse` on a multiple-choice item carrying `model_answer`, rejects `finalMessage` with it, and asserts `invalid_output` and one `ai_calls` row. Caveat: if the SDK rejected before any stream event (no snapshot) the gateway would map it to `unknown`/`error`; in SDK 0.135.0's `MessageStream` the `streamEvent` for `message_stop` is emitted before `maybeParseMessage` runs, so a snapshot always exists when the parse fails. B-t1: the `max_tokens` case asserts one `ai_calls` row (`outcome: max_tokens`). B-t2: the schema test comment now says only that zod accepts the item and strips the extra key. Verification: `npx tsc --noEmit` exit 0; `npm run lint` exit 0; `npm run build` exit 0; `npx vitest run` from PowerShell: 29 files, 573 tests passed (generation isolation file alone: 51 passed).
- NFR1/NFR10 measurement (orchestrator, 2026-11-15): five real generations on dev of `ok-30-sider-datamodellering.pdf` (30 pages, 10 KB), each a fresh upload + `registerDocumentWith` + `startGenerationWith` + the real `runJob` (Detail Level `standard`, `nb`), timed from upload complete to job end. 3 of 5 completed: 41.5 / 36.3 / 39.5 s, **median 39.5 s** (register about 1 s; the four calls about 10 / 8 / 6.5 / 9–12 s, quiz the slowest); cost USD 0.00564 / 0.00532 / 0.00586, about **NOK 0.06 per Document** at an assumed 11 NOK/USD (about 9,000 input and 9,500 output tokens per job); 10 / 11 / 14 questions with 70 / 73 / 71 % multiple choice, 30 flashcards each. Both limits (2 minutes, about NOK 2) are met with a wide margin. 2 of 5 runs failed with `invalid_output` in the **summaries** step (11–13 s, one call each, nothing saved), not in quiz; a diagnosis run found the cause (a 2-page Section got 2 points, below the standard minimum of 3; Story 2.1 rule), recorded in `deferred-work.md`. The Document is thin (about 2,200 input tokens per call), so a re-measurement on a text-rich 30-page Document is needed before the PD-2 report. Total spend of the measurement and diagnosis: about USD 0.021. The one-off script and the temporary diagnostic logging were deleted and are not committed.
- NFR1/NFR10 re-measurement (final check, 2026-12-03): same method (five runs per Document, each a fresh upload + `registerDocumentWith` + `startGenerationWith` + the real `runJob`, Detail Level `standard`, `nb`, `claude-haiku-5-5`, timed from upload complete to job end, cost from `ai_calls` at an assumed 11 NOK/USD) on two synthetic but realistic Norwegian lecture-note PDFs: written by Claude Haiku 5.5 for the measurement and kept only in a scratch folder.
  - **(b) Text-rich 30 pages** (about 68,000 characters, about 2,300 per page, about 31,400 input tokens per call). **1 of 5 runs completed**: 88.7 s, USD 0.0223 (about **NOK 0.25**). That run made 63 summary points, 29 key concepts, 36 flashcards and 15 questions, and its calls took summaries 31.8 s, key concepts 12.6 s, flashcards 14.4 s and quiz 22.5 s. The other **4 of 5 failed with `invalid_output` in the summaries step** (18–49 s, USD 0.005–0.009 each, nothing saved). With a single completed run there is no real median. The one data point (88.7 s, about NOK 0.25) is inside both limits (2 minutes, about NOK 2), but the margin to 2 minutes is about 30 s, not the 80 s of the thin Document.
  - **(a) 150 pages, the upload limit** (about 280,000 characters, about 1,900 per page, **about 125,700 input tokens per call**). **0 of 5 runs completed.** 2 runs failed with `invalid_output` in summaries (108.3 s and 116.8 s); 3 runs passed summaries (34.8 / 38.2 / 51.7 s, 73 points) and then failed with `invalid_output` in **key concepts** (25.6–28.4 s). This is a new failure mode; the thin and the 30-page runs never failed there. Cost per run was USD 0.13–0.18. The prompt is above Haiku 5.5's 100,000-token long-context threshold, so every call is billed at the long-context price (USD 0.50 / 2.50 per million tokens, 5× the normal price): about USD 0.08–0.10 per call.
  - **Time and budget limits (a).** Register (download, text extraction, page rows) took 1.6–2.6 s on both Documents, far inside the upload route's 60 s `maxDuration`. The longest single call was 116.8 s (a failed summaries call), 33 s below the 150 s per-call limit (`AI_TIMEOUT_MS`). The time-budget guards (90 s left before each step and each call, 300 s function budget) never stopped a run. No full job finished, so the following is an **estimate, not a measurement**: summaries about 35–52 s (up to about 117 s when it fails), plus three more calls of roughly 25–50 s each, gives a full 150-page job of about 2.5–4 minutes and about USD 0.33–0.37 (about **NOK 3.6–4.1**). That is above both NFR1 (2 minutes) and NFR10 (about NOK 2). If summaries is slow, quiz starts near the 210 s point where the 90 s guard would stop it with `time_budget`.
  - **Verdict.** NFR1/NFR10 are met only on thin to medium Documents. The large Document breaks both (estimated). The reliability of the summaries step (and on large Documents the key-concepts step) is the larger problem: 4 of 5 and 5 of 5 failed. Total spend: about USD 0.83 for the measurement and USD 0.09 for writing the two Documents. The one-off test file was deleted and is not committed; test users and files were cleaned up (0 test users left).

## Spec Change Log

## Review Triage Log

Pass 1 (2026-11-15). B = blind hunter, E = edge-case hunter, V = verification gap. No high findings; all three confirmed the answer columns are unreachable for students (column grants, no Realtime/view/RPC path, ids-only logs).

| # | Finding | Verdict | Evidence | Route |
|---|---------|---------|----------|-------|
| B4/E2 | A failed count query breaks the whole Document page | medium | `getMaterialCounts` throws and the page awaits it unguarded; `completionText` already falls back to the generic text when counts are null | patch (catch → null, logged ids only) |
| E3 | Counts cover the whole Document, not the completed job | low | A newer job can replace flashcards between the job read and the count; spec: "never announce wrong or stale counts" | patch (filter both counts on `generation_job_id`) |
| V1 | The completion text in `JobProgress` (visible line + follow-up announcement after refresh) has no test | medium | Only the pure helpers are tested; no DOM harness exists (deferred since Story 1.3) | patch (move the follow-up decision into a pure function in `steps.ts`, unit-test it) |
| V3 | `questionRange` rounding and the low ceiling of 50 are not pinned | low | 3/30/150 divide exactly; `floor`/`ceil` or a ceiling of 55 would still pass | patch (20 pages → 7–13; 200 pages → low 50) |
| V4 | Unplanned-quiz / bad-shape / bad-page refusals assert only `error != null` | low | Any other refusal reason would pass | patch (assert code 22023 and message) |
| V5 | "Step appended to steps_done once" not checked for quiz | low | `toContain` only | patch (second write → no duplicate) |
| V6 | "Rows stamped from the job, never from the input" not exercised for quiz | low | Test rows carry no foreign ids | patch (row with foreign ids → stored with the job's) |
| V7 | "Wrong `type` → invalid_output" rests on the SDK parse; the fake client skips it | low | `fakeAiClient` returns `parsed_output` directly | patch (gateway test with a parse failure, if the gateway already maps it; report otherwise) |
| B-t1 | `max_tokens` case in `quiz.test.ts` never checks the `ai_calls` row | low | Claimed "one row per attempt" | patch |
| B-t2 | Schema test comment claims the API forbids extra keys, untested | low | Comment overstates | patch (reword comment) |
| B1/E1 | Quiz is the fourth call in one 300 s budget; large Documents may stop at `time_budget` before quiz | medium | 90 s guard, 150 s per call; retry resumes at quiz without using a retry (Story 2.3 decision 3) | defer (measure in the NFR1 runs; continuation/parallel steps if it shows up) |
| B5 | `unverified_reason` is granted to students; grounding (Story 2.5) could leak an answer through it | low | Forward risk only; column is null today | defer (Story 2.5 must keep answer text out of it or revoke the column) |
| B2 | One duplicate question fails the whole call instead of dropping it | low | Frozen I/O matrix: "Duplicate questions → call fails" | reject (frozen intent) |
| B3/E5 | Option distinctness is case-sensitive; no NFC / zero-width handling | low | Frozen rule: "pairwise distinct after trim"; tightening changes human-owned intent | patch (human decision 2026-11-15: options compared with `normaliseTerm`; NFC / zero-width handling still not done) |
| E4 | Completion announced twice (generic, then counts after refresh) | low | Spec explicitly allows "or follow the refresh" | reject |
| E6 | Code deployed before the prod migration fails at quiz | low | The rollout pattern pushes prod migrations before merging to main | reject (process covers it) |
| V2 | Page gating of `getMaterialCounts` untested | low | `completionText` gates again on `planned_steps` and is tested | reject |
| V8 | Hardening migration's revocations not observable through tests | low | Not reachable via PostgREST; verified directly on dev via `relacl` after the push | reject |
| V9 | NFR1/NFR10 timing and cost AC open | info | Manual task with real Claude calls, by design | defer (human-run measurement) |

## Verification

**Commands:**
- `npm run build` -- expected: succeeds, no type errors
- `npm run lint` -- expected: no errors
- `npx vitest run` -- expected: all tests pass, incl. the new quiz validation and isolation cases

**Manual checks (if no CLI):**
- Browser: new job on a 30-page Document → quiz step finishes alongside the other three, Document page shows "Ferdig! Du har N kort og M spørsmål klare."; a pre-2.4 job's Document page is unchanged.
- Database: as the student's own user, attempt `select correct_option from questions limit 1` (e.g. via the Supabase client or SQL editor using the anon/authenticated role) and confirm it is refused.
- Five real generations of the same 30-page Document in dev: record upload-complete-to-quiz-ready time and the `ai_calls` cost per run for the PD-2 evidence.
