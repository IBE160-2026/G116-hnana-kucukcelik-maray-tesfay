---
review: adversarial
target: ARCHITECTURE-SPINE.md (draft, 2026-10-19)
prd: prds/prd-ai-study-buddy-2026-10-16/prd.md
date: 2026-10-19
---

# Adversarial Review: AI Study Buddy Architecture Spine

## Verdict

The spine is solid on platform, isolation and the AI gateway. Its weak area is the **life cycle of mutable rows that more than one unit touches**: generation jobs, Study Material rows, and the counters the caps rely on. In each case below, two units can follow every AD exactly and still build things that do not fit together. Four holes are High severity. Each one either leaves a Document stuck for good, duplicates or wipes data without warning, or makes two ADs contradict each other. All four are likely to happen when a beginner works one story at a time with AI coding agents, because each agent reads the ADs literally and fills the gaps differently.

Method: for each pair of units one level down, I assume both obey every AD literally and look for a place where they still disagree. Each hole ends with a proposed rule of one or two sentences.

| # | Hole | Units in conflict | Severity |
| --- | --- | --- | --- |
| H1 | A timed-out job stays `running` forever, and the unique index blocks the Document for good | generation ↔ generation (UI/retry) ↔ documents | High |
| H2 | Retrying a step is not idempotent, so items are duplicated | generation (step) ↔ generation (retry) ↔ material | High |
| H3 | The caps are "counted from database rows", but Q&A has no rows, and "per call" does not match "per job" | lib/ai ↔ qa ↔ generation | High |
| H4 | Regeneration: it is unclear who deletes rows and when, and the edit confirmation can go stale | material ↔ generation | High |
| H5 | Grounding and user edits: stale verdicts, and the scope of re-grounding is undefined | generation (grounding) ↔ material | Medium-High |
| H6 | No shared home for Study Material shapes (question options, correct answer) | generation ↔ material ↔ quiz ↔ review | Medium-High |
| H7 | Two grounding implementations (Study Material and Q&A) | qa ↔ generation | Medium |
| H8 | Where review marks are stored, and whether marking counts as an "edit" | review ↔ material ↔ generation | Medium |
| H9 | The scope of `quiz_attempts` and the FR-25 trend cannot be derived | quiz ↔ documents/courses ↔ generation (regen) | Medium |
| H10 | Document status values and Generation Settings have no single owner | documents ↔ generation ↔ qa | Medium |
| H11 | Quiz verdicts may be computed by the client | quiz (UI) ↔ quiz (actions) ↔ weak_points view | Medium |
| H12 | Deleting a Document or account while its job is running | documents/account ↔ generation | Low-Medium |
| H13 | Starting the job automatically after upload conflicts with choosing settings first; the Processing Notice acknowledgement has no owner | documents ↔ generation ↔ account | Low-Medium |

---

## H1 — A stuck `running` job blocks the Document permanently (High)

**Pair:** `features/generation` (job runner in `after()`) ↔ `features/generation` retry action / `features/documents` status UI.

**How both obey the ADs and still break:** AD-6 says only one job per Document can be `queued` or `running` (partial unique index), and that retry applies to `failed` jobs. The runner sets `running` and works inside `after()`. A Vercel function can be killed by the 300-second limit (Deferred names this risk), a deploy, or an out-of-memory crash. When that happens, no code path writes `failed`. The row stays `running` forever:

- The UI follows AD-6 and reads only the job row, so it shows "running" forever.
- Retry follows AD-6 and is only for `failed` jobs, so it is not offered.
- A new `startGeneration` is rejected by the unique index.

The Document is stuck until someone edits the database by hand. With `next dev`, restarting the dev server mid-job does the same thing, and the builder will do that constantly.

**Proposed rule (extend AD-6):** The runner updates `generation_jobs.updated_at` at the start of every step. Any job that is `queued` or `running` and whose `updated_at` is older than 10 minutes counts as `failed` ("Jobben stoppet uventet"). `startGeneration` and `retryGeneration` mark it failed before they check the unique index, and the UI shows it as failed.

## H2 — Step retry is not idempotent, so items are duplicated (High)

**Pair:** a generation step (e.g. `summaries`, which makes one AI call per Section) ↔ the retry path ↔ `features/material` (the list views).

**How both obey the ADs and still break:** AD-6 says "each step commits its output and records itself as done before the next step starts" and "retry resumes at the first step that is not done". AD-7 says output that fails the schema is "never partially saved". That covers a single call, not a step. A summaries step over 12 Sections makes 12 calls. If the step inserts after each call and call 9 fails, eight Sections are committed, the step is not done, and retry runs it again from Section 1. The result is duplicate summary points. The same happens with flashcards and quiz when a builder splits a long Document into several calls to stay within output limits. It also happens when the function dies between "insert rows" and "mark step done". The material views then show duplicates, and the quiz contains the same question twice.

**Proposed rule (extend AD-6):** A step is idempotent. Before it inserts, it deletes the rows of its own kind for that Document that carry its `job_id` (every Study Material row stores `generation_job_id`). It writes its rows and the "step done" mark together, through one Postgres function (RPC) call that runs as a single transaction.

## H3 — The cap counters have no rows to count (High, the ADs contradict each other)

**Pair:** `lib/ai` (cap enforcement) ↔ `features/qa`, and `lib/ai` ↔ `features/generation`.

**How both obey the ADs and still break:**

- AD-7 says the 50 Q&A questions per day are "counted from database rows, not memory". AD-12 says "there are no Q&A tables", and the usage log is `console` lines (Conventions). Nothing is left to count. One agent adds a `qa_questions` table and breaks AD-12. Another counts in memory and breaks AD-7. A third counts log lines, which cannot be done on Vercel.
- AD-7 says caps are enforced "before the call", inside `lib/ai`. A job makes at least five calls, and often many more. If `lib/ai` counts `generation_jobs` before every call, job 20 passes its first call. Whether later calls fail depends on whether the count includes the running job. Either way the cap is per call, not per job. Separately, it is undefined whether a retry or a regeneration counts as a new job. That depends on whether retry reuses the row or inserts a new one, and AD-6 does not say.
- "Per day" has no timezone. UTC midnight is 01:00 or 02:00 in Norway.

**Proposed rule (replace the cap clause in AD-7, amend AD-12):** `lib/ai` writes one `ai_calls` row per call (`user_id`, `feature`, `job_id?`, `document_id`, model, tokens, estimated cost, `created_at`; no content). This row is the usage log, and the Q&A cap counts rows where `feature = 'qa'`. The job cap is checked once in `startGeneration` against `generation_jobs` created since 00:00 Europe/Oslo. A retry reuses the failed job row, so it is not a new job. A regeneration is a new job.

## H4 — Regeneration: who deletes, when, and a stale confirmation (High)

**Pair:** `features/material` (or wherever the "Regenerer" button's action lives) ↔ `features/generation` (the regeneration job).

**How both obey the ADs and still break:** AD-11 says "regenerating a kind deletes and replaces only that kind's rows", and the action requires a confirmation flag when an edited row would be replaced. AD-6 says regeneration is a job (`after()`). Two literal builds:

1. The action checks `edited_by_user`, deletes the quiz, and inserts the job. The job's quiz step then fails because of a schema failure, the daily cap, or a timeout. The user now has **no quiz** and has lost all Weak Points. AD-6's "keep finished output" does not help, because the deletion came before the job.
2. The action only checks and starts the job, and the step deletes later. Between the confirmation and the step, which can be up to a minute apart, the user edits a question. That edit is wiped with no warning, which breaks FR-16 ("overwritten only after an explicit warning").

Also, AD-3 lets only generation hold the service role. If the delete is in `material`, it runs through the user session. If it is in the step, it runs through the service role. Both work, so nothing forces the two agents to agree.

**Proposed rule (extend AD-11):** Regeneration deletes old rows only inside the job step, in the same transaction that inserts the new rows (see H2). So a failed regeneration leaves the old material in place. The step deletes only rows created at or before the job's `created_at`. If it finds any row with `edited_by_user = true` updated after the job was created, the step fails with a reason, and the user has to confirm again.

## H5 — Grounding versus user edits (Medium-High)

**Pair:** `features/generation` (grounding step, writes `verification_status`) ↔ `features/material` (edits text, sets `edited_by_user`).

**How both obey the ADs and still break:**

- FR-15 lets the user use the flashcards while the `quiz` and `grounding` steps still run. The user edits a card. The grounding step has already read the old text, and it then writes `verified` on top of the edited card. AD-8 does not say what edit does to `verification_status`. One agent leaves the status as it is, so an edited "verified" card stays verified, which overclaims. Another resets it to `pending`, and the card then shows "pending" forever, because nothing runs grounding again.
- AD-6 says a regeneration job is "one step plus `grounding`". It does not say which rows grounding processes. One agent grounds every row of the Document. That overwrites earlier verdicts, re-grounds edited items, and costs money on every regeneration. Another grounds only the regenerated kind.

**Proposed rule (extend AD-8):** The grounding step processes only rows with `verification_status = 'pending'` for its Document, and it writes a verdict only while the row is unchanged (`where updated_at = <value read>`). An edit leaves `verification_status` as it is, and the UI shows "Redigert av deg" instead of the verified marker for any row with `edited_by_user = true`.

## H6 — Study Material shapes have no single home (Medium-High)

**Pair:** `features/generation` (zod output schema in `lib/ai` → insert) ↔ `features/material` (edit forms and zod in the edit actions) ↔ `features/quiz` (scoring reads the correct option) ↔ `features/review`.

**How both obey the ADs and still break:** "Migrations own the columns" and "features import each other only via `index.ts`" do not define the shape of a multiple-choice question. Generation's agent stores `options jsonb` as `[{text, is_correct}]`. Material's agent edits `options text[]` plus `correct_index`. Quiz's agent reads `correct_option`. Each one matches its own reading of FR-14. The same risk applies to `type` values (`mcq`/`short` vs `multiple_choice`/`short_answer`), the order of Sections and items (FR-11, FR-12), and summary Section titles. The Conventions cover only the status enums.

**Proposed rule (new convention):** Database row types come only from `supabase gen types` output (`lib/supabase/database.types.ts`), regenerated after every migration. The zod schema for each Study Material kind, including the question `type` values and the shape of `options`, is defined once in `lib/ai/schemas.ts`. Generation output, material edit actions and quiz scoring all import it from there.

## H7 — Two grounding implementations (Medium)

**Pair:** `features/qa` ↔ `features/generation`.

**How both obey the ADs and still break:** AD-8 says Answers "pass the same grounding check", and the Capability Map puts grounding in `features/generation`. To use it, `qa` either imports generation's internals, which the paradigm forbids, or writes its own prompt and verdict logic. Different prompts give different strictness and a different `unverified_reason` style, so "the same check" does not hold. If generation's grounding is written around batches of database rows (it reads rows, updates `verification_status`), it cannot take an Answer that exists only in memory anyway.

**Proposed rule (amend AD-7 and AD-8):** Grounding is one pure function in `lib/ai` (`groundItems(items: {text, sourcePages}[], pages) → {status, reason}[]`), with no database access. The generation grounding step and `features/qa` both call it, and only the generation step persists the results.

## H8 — Where review marks live (Medium)

**Pair:** `features/review` ↔ `features/material` / `features/generation`.

**How both obey the ADs and still break:** Deferred says that "only the last mark per card is stored". It does not say where. If review's agent adds `flashcards.last_mark`, review is writing to a table that material owns. A beginner implementing AD-11 with an `on update` trigger that sets `edited_by_user = true` would then mark every reviewed card as "edited by you", and regeneration would demand a confirmation every time. A flashcard regeneration also silently resets every mark, and whether that is intended is undecided.

**Proposed rule (new):** Review marks live in their own `flashcard_marks` table (`flashcard_id` unique, `user_id`, `mark`: `knew` | `did_not_know`, `marked_at`), which cascades from `flashcards`, and only `features/review` writes it. `edited_by_user` is set only by the material edit actions, never by a trigger.

## H9 — The scope of `quiz_attempts` and the FR-25 trend (Medium)

**Pair:** `features/quiz` ↔ `features/courses` / `features/documents` (delete) ↔ generation (regeneration).

**How both obey the ADs and still break:**

- The ER diagram links `QUIZ_ATTEMPT` only to `USER`. A weak-points quiz (FR-27) spans several Documents. One agent adds `document_id` with cascade to `quiz_attempts`, and then a weak-points attempt has nowhere to point. Another adds `course_id`. In that case deleting a Document leaves the attempt, which conflicts with FR-9 ("Quiz Attempts tied to the deleted Document's Questions are removed"). The AD-10 cascade chain leaves out `quiz_attempts` entirely.
- FR-25 asks how the Weak Point count "has changed since the previous Quiz Attempt". The `weak_points` view (AD-9) shows only the current state. After a regeneration the old `question_answers` are deleted by cascade, so the earlier count cannot be computed again. FR-25's "per-Question results" do not survive a regeneration either, even though AD-11 says the attempts are kept.

**Proposed rule (extend AD-9):** `quiz_attempts` has a non-null `course_id` (cascade) and a nullable `document_id` (cascade; null for a weak-points quiz). On finish, it stores `score`, `total` and `weak_point_count_after`, a snapshot of the view's count for that Course. This snapshot is the only stored number derived from Weak Points. Per-Question results are not guaranteed to survive regeneration.

## H10 — Document status and Generation Settings have no owner (Medium)

**Pair:** `features/documents` ↔ `features/generation` ↔ `features/qa`.

**How both obey the ADs and still break:**

- The Conventions say status enums use "the exact values in AD-6 / AD-8 / AD-9". Document status is in none of them, except for a single value, `unsupported_scanned`. `documents` invents `uploaded | extracting | ready | unsupported_scanned`. `qa` checks for "text extracted" (FR-30) as `status = 'extracted'`. The generation UI derives "ready" from the job row instead.
- FR-10 and FR-16 settings, the Detail Level and Output Language, can be stored on `documents` or on `generation_jobs`. Short-answer feedback (FR-24), Q&A (FR-30) and `unverified_reason` (AD-8) all need "the Document's Output Language". If the settings live on the job, each feature picks "the latest job" by its own query. If a regeneration with a new language updates `documents`, the other kinds are left in the old language, which breaks FR-10 ("applies to all Study Material").

**Proposed rule (new):** `documents.status` is `extracting` | `ready` | `unsupported_scanned` | `extraction_failed`, and only `features/documents` writes it. `documents.detail_level` and `documents.output_language` are the single source for the settings, and each job copies them onto its own row when it starts. A regeneration may change Detail Level, but it may change Output Language only by regenerating all four kinds.

## H11 — Quiz verdicts may be computed by the client (Medium)

**Pair:** quiz UI component ↔ `features/quiz/actions.ts` ↔ the `weak_points` view.

**How both obey the ADs and still break:** AD-4 says the action validates input with zod. The UI agent has the question, including its correct option, in client state, so it computes `verdict` and calls `saveAnswer({questionId, attemptId, verdict})`. The input is valid under zod, and RLS lets the user write their own rows. Weak Points and scores are then whatever the client says. This is a self-harm risk more than a security risk, but it also means the correct option and model answer are sent to the browser before the user answers. There is a second problem with short answers: AD-9 says answers are inserted "as soon as given", but the verdict comes from an AI call that can fail. If the agent inserts the answer first with `verdict` null, that breaks the check constraint. If it inserts it with a placeholder value, the Weak Point is wrong.

**Proposed rule (extend AD-9):** `verdict` is always computed on the server. The client sends only the chosen option or the answer text, and the correct option and model answer are not sent to the client until the answer is submitted. A `question_answers` row is inserted only once its verdict exists, and a failed AI evaluation stores nothing and returns an error.

## H12 — Deleting a Document or account while its job runs (Low-Medium)

**Pair:** `features/documents` / `features/account` (cascade delete) ↔ the generation runner (service role, in `after()`).

**How both obey the ADs and still break:** AD-10 cascades away the job row and the pages. The runner keeps going: it calls Claude, which costs money, then gets a foreign-key error on insert. It then tries to write `failed` to a row that no longer exists, and the logs fill with errors that look like bugs. If the runner keeps the page text in memory and its inserts happen to find no foreign key, for example because a migration missed one, orphan rows are written with the service role, and RLS does not stop them.

**Proposed rule (extend AD-6):** Before each step and before each insert, the runner checks that its job row still exists. If it does not, the runner stops silently, writes nothing, and logs `job_cancelled`.

## H13 — Auto-starting the job versus choosing settings; the Processing Notice has no owner (Low-Medium)

**Pair:** `features/documents` (upload) ↔ `features/generation` (start) ↔ `features/account`.

**How both obey the ADs and still break:** The pipeline diagram draws `Extract → generation_jobs: queued` as an automatic step. FR-10 says the user picks settings *before* generation. So `documents` calls `startGeneration` from the upload action, while `generation` builds a settings form whose job gets rejected by the unique index. FR-8 ("acknowledge before first upload; no content to the AI before acknowledgement") has no storage location: it could be a cookie, `user_metadata`, or a `profiles` table, and the gate could be in the upload action or in `startGeneration`. This also creates a feature-import cycle (documents ↔ generation), and the rule "only via `index.ts`" does not forbid cycles.

**Proposed rule (new):** Upload ends at `documents.status = 'ready'`. Only the user's explicit `startGeneration(documentId, settings)` creates a job. `startGeneration` and the Q&A action refuse to run unless `profiles.processing_notice_ack_at` is set. Feature imports must not form cycles.

---

## Smaller notes (not pairs, but likely to bite)

- **Upload size and Server Actions:** Next.js limits a Server Action body to 1 MB by default, and FR-6 allows 20 MB. AD-4 pushes uploads through an action. Upload directly from the browser to Storage, under the AD-2 path, then call an action with the path. Do not raise `bodySizeLimit`.
- **Long text in Q&A:** AD-12 sends the full Document, up to 150 pages, plus the history with every question. Prompt caching helps, but check this against the §6.2 cost cap and against the model's context window.
- **Realtime and the service role:** job rows written with the service role reach the browser through Realtime only if `generation_jobs` is in the `supabase_realtime` publication and the RLS select policy allows it. Add this to the migration checklist when FR-15 is built.

## Proposed rules (copy list)

1. **AD-6 stale jobs:** The runner touches `updated_at` at each step. A `queued`/`running` job idle for more than 10 minutes counts as `failed`, and `startGeneration`/`retryGeneration` mark it failed before they check the unique index.
2. **AD-6 idempotent steps:** Each step deletes its own kind's rows for that Document and `job_id`, then inserts its rows and the step-done mark in one RPC transaction.
3. **AD-7/AD-12 caps:** `lib/ai` writes one content-free `ai_calls` row per call, and the Q&A cap counts those rows. The job cap is checked once in `startGeneration` (Europe/Oslo day). A retry reuses the job row.
4. **AD-11 regeneration:** Old rows are deleted only inside the step's insert transaction. Rows edited after the job was created make the step fail with a request to confirm again.
5. **AD-8 grounding scope:** Grounding processes only `pending` rows and writes a verdict only if the row is unchanged. An edit does not change `verification_status`, and the UI shows "Redigert av deg".
6. **Shared shapes:** Row types come only from `supabase gen types`. The Study Material zod schemas live once in `lib/ai/schemas.ts`.
7. **AD-8 grounding function:** A single pure `groundItems()` in `lib/ai`, used by both generation and Q&A.
8. **Review marks:** A `flashcard_marks` table that only review writes. `edited_by_user` is set only by the material edit actions.
9. **AD-9 attempts:** `quiz_attempts` has `course_id`, a nullable `document_id`, and a snapshot of `weak_point_count_after`.
10. **Document status and settings:** These live on `documents`, are written by `features/documents`, and are copied to the job when it starts.
11. **AD-9 verdicts:** Verdicts are computed only on the server, and an answer row is inserted only once its verdict exists.
12. **AD-6 cancellation:** The runner stops silently when its job row is gone.
13. **Start and notice:** No automatic start after upload. The acknowledgement is stored on `profiles` and checked before any AI call. Feature imports must not form cycles.
