---
title: 'Rubric review: Architecture Spine, AI Study Buddy'
reviews: '../ARCHITECTURE-SPINE.md'
against: '.docs/planning-artifacts/prds/prd-ai-study-buddy-2026-10-16/prd.md'
date: '2026-10-19'
lens: good-spine checklist (divergence coverage, enforceable rules, safe deferrals, current tech, PRD coverage, operational envelope)
---

# Rubric review: Architecture Spine, AI Study Buddy

## Verdict

**Strong spine that needs a few fixes before it is used.** The paradigm, the RLS shape, the single AI gateway, `document_pages` as the one text source, the staged job, derived Weak Points and the cascade rules are the right divergence points for a solo developer working with AI agents, and most of the Rules can be checked in review. Five gaps would let units diverge or would break the build on real infrastructure:

1. The upload path cannot work on Vercel as written.
2. The Q&A cap contradicts "no Q&A tables".
3. The `weak_points` view can bypass RLS.
4. The grounding mechanism is unowned.
5. Stuck jobs have no recovery.

Several smaller PRD requirements were dropped quietly.

## Checklist results

| Check | Result | Notes |
| --- | --- | --- |
| Fixes the real divergence points | Mostly | Missing: upload transport, grounding implementation owner, Processing Notice gate, review-mark storage, quiz-attempt scope (document vs weak-points quiz), how `pending` items display. |
| Every AD Rule is enforceable and prevents its divergence | Mostly | AD-7 cap counting cannot be enforced for Q&A (no rows). AD-9's view is unsafe unless it is `security_invoker`. AD-6 has no rule for a job killed mid-step. |
| Nothing deferred could cause divergence | Mostly | "Realtime or polling" is safe (single reader of the job row) but contradicts AD-1's "status pushes go through Realtime". Provider retention wording is safe. |
| Named tech plausibly current | Yes | npm versions match the registry today (next 16.4.2, supabase-js 2.118.0, ssr 0.12.7, CLI 2.121.0, sdk 0.135.0, unpdf 1.9.1, zod 4.6.7, tailwind 4.3.3, vitest 5.0.5, playwright 1.64.1). `claude-haiku-5-5` / `claude-sonnet-5-5` are current model IDs. `output_config.format` is the current structured-output parameter. |
| Covers FR-1..FR-32, NFR-1..NFR-8, §6, PD-1..PD-3 | Partial | See the coverage table. Gaps: FR-8 enforcement, FR-10 language detection, FR-21 mark storage, FR-25 trend, NFR-5/NFR-6, PD-1/PD-3, §6.1 personal-data warning, the §6.2 per-document cost target, and the FR-19 flagged-share log. |
| Every dimension decided / deferred / open | Partial | The operational envelope is missing: Vercel function region, preview-deployment environment, Auth configuration per environment (email confirmation / SMTP, minimum password length, redirect URLs), function duration/plan, cap reset timezone. |

## Findings

### F1 (critical): Uploads of up to 20 MB cannot go through a Server Action on Vercel

AD-4 sends every mutation through Server Actions, and AD-5 says "on upload, the server extracts". Server Actions have a default body limit of 1 MB (`serverActions.bodySizeLimit`), and Vercel Functions cap the request body at 4.5 MB. FR-6 allows files of up to 20 MB, so an agent building `features/documents` will either hit the limit or invent its own path, such as a route handler, chunking or a client upload. Different agents would pick different paths.

**Fix:** Add a rule to AD-4/AD-5. The browser uploads the file directly to Supabase Storage with the user-session client, under the AD-2 path and storage policy (or a signed upload URL created by a Server Action). Before the upload, the client checks type and size, as FR-6 requires. After the upload, a `registerDocument` Server Action downloads the object on the server, enforces the 20 MB limit and the 150-page limit after extraction, runs `unpdf` and writes `document_pages`. If the file fails a limit, the action deletes the object.

### F2 (high): The AD-7 Q&A cap counts "from database rows", but AD-12 says there are no Q&A tables

The 50-questions-per-day cap (§6.2) has nothing to count. The usage log is `console` only, so it is not queryable either. Short-answer feedback (FR-24) calls the AI and has no cap at all, so it is a cost loophole. The §6.2 target of under about NOK 2 per 30 pages is not recorded as a check anywhere.

**Fix:** Add one `ai_calls` table (`user_id`, `kind`: `generation_step` | `qa` | `short_answer_feedback` | `grounding`, `job_id?`, `document_id?`, model, input/output tokens, estimated cost, duration, `created_at`). It holds no content and has an AD-2 RLS policy for select only. `lib/ai` writes to it through the admin client or a security-definer function. Caps then count from `ai_calls` (Q&A) and `generation_jobs` (jobs), over a stated day window (for example `Europe/Oslo` midnight). Also decide whether retries and regenerations count toward the 20 jobs, and add a cap or rate limit for short-answer feedback. This table also covers NFR-8 and gives PD-2/§6.2 a measurable cost per Document. Keep the console line as well if you want it.

### F3 (high): The `weak_points` view can bypass RLS

AD-9 makes a Postgres view the only way to read Weak Points. By default, a Postgres view runs with its owner's privileges, so a plain `create view` in a Supabase migration ignores the RLS policies on `question_answers` for API callers. That would break FR-3/SM-4 at the one read path the spine requires.

**Fix:** Change the AD-9 Rule to "`create view weak_points with (security_invoker = true)`, and it filters on `user_id`". Add `weak_points` to the AD-14 isolation test list explicitly. The test list currently covers "every user-data table", and a view is not a table.

### F4 (high): The grounding mechanism has no owner, so generation and Q&A can implement it differently

AD-8 says what grounding compares against, but not how: an LLM judge call, string or overlap matching, or both. The generation step lives in `features/generation`, while Q&A grounding lives in `features/qa`. Two agents will write two checks, and the verdicts and reason texts will disagree. That undercuts SM-2/SM-3/SM-C2. It is also unclear whether the "Sources and grounding" map entry points at `features/generation` for Q&A.

**Fix:** Add a sentence to AD-8. Grounding is one function, `lib/ai/grounding.ts` `groundItems(items, pagesText, outputLanguage) → {verification_status, unverified_reason}[]`. It is an LLM judge call with a zod schema, plus a cheap pre-check that `source_pages` exist. Both the generation `grounding` step and Q&A call it, and nothing else decides `verification_status`. Also log the flagged share per job, which FR-19 requires and AD-7's log line currently omits. Also decide what users see for `pending` items while a job runs (FR-15 says users can use parts as they finish, but grounding runs last). For example: "pending items are shown with a 'being checked' marker, never as verified".

### F5 (high): A job killed mid-step stays `running` forever and blocks the Document

AD-6 runs every step inside one `after()` invocation. If Vercel kills the function (duration limit, deploy, crash), no code sets `failed`. The partial unique index then blocks retry and regeneration permanently. A 150-page Document running five sequential steps plus grounding is the realistic trigger. The Deferred section only covers the case where "the 300-second limit fails after a step retry" and does not cover detecting that failure.

**Fix:** Add `heartbeat_at` (or `step_started_at`) to `generation_jobs`. Treat a `running` job whose heartbeat is older than N minutes (greater than `maxDuration`) as `failed` with the reason "Jobben ble avbrutt", both on read and before inserting a new job. Better still, run each step in its own `after()` or self-invocation so that each step gets a fresh duration budget. Also pin `export const maxDuration` and state the Vercel plan's limit in AD-13.

### F6 (medium): The operational envelope has holes

- **Function region:** Vercel functions default to a US region. Supabase is in the EU, and each Server Action makes several database round trips, so the US default adds latency to NFR-1 and FR-24's 10 s target and moves personal data through the US. Fix: pin the Vercel function region to one next to the Supabase region (for example `fra1` with `eu-central-1`) in AD-13.
- **Preview deployments:** The spine does not say which Supabase project Vercel Preview uses. If environment variables are set for "all environments", previews hit prod. Fix: previews use dev, or disable previews.
- **Auth configuration:** AD-13 forbids the dashboard for schema changes but says nothing about Auth settings. FR-1 needs a minimum password length of 8, and the Supabase default is 6. The built-in Supabase email sender is heavily rate-limited and only sends to team members' addresses, so email confirmation would break the n=5 user test (SM-5). Site URL and redirect URLs must be set per environment. Fix: put Auth settings in `supabase/config.toml` and per-environment notes, and decide "email confirmation off in v1" or "custom SMTP (provider X)".
- **Anthropic data location:** The spine keeps data in the EU, but AI calls are processed by Anthropic outside the EU. The Processing Notice must say so (§6.1). Add this to the Deferred retention item.

### F7 (medium): Account deletion leaves the user's files in Storage

AD-10 says "the database cascade does the rest", but Storage objects are not rows in the ownership cascade. FR-4 ("none of their data is retrievable", "permanently removes") would leave orphaned PDFs.

**Fix:** The account deletion action lists and removes the `<user_id>/` prefix in Storage through the admin client, then deletes the auth user. Use the same pattern as `deleteCourse`.

### F8 (medium): Quiz data model gaps that agents will each fill differently

- `quiz_attempts` has no stated parent. The ER diagram links it only to USER. A weak-points quiz (FR-27) spans several Documents, so it cannot cascade from one Document. FR-9 says attempts tied to a deleted Document's questions disappear from the overview, while FR-16 says regeneration keeps attempt scores. Fix: `quiz_attempts(course_id, document_id null, kind: document | weak_points)`, cascading from course and from document when it is set. State what happens to a weak-points attempt when one of its Documents is deleted (for example, it is kept and its score is frozen).
- FR-25 needs "how the current Weak Point count changed since the previous attempt". A derived-only view cannot give a past count. Fix: allow a snapshot column `weak_point_count_after int` on `quiz_attempts` and say in AD-9 that this is a historical snapshot, not a Weak Point store.
- FR-21 says "only the last mark per card is stored" (Deferred), but not where. Fix: `flashcards.last_mark` + `last_marked_at`, or a `flashcard_marks` table, named in the spine so `review` and `material` agree.

### F9 (medium): The Processing Notice gate (FR-8) is not enforced anywhere

"No Document content is sent to the AI provider before acknowledgement" is a server rule that crosses `documents` and `generation`, but the spine has no storage for the acknowledgement and no check for it. The §6.1 warning about third-party personal data and the requirement to name the provider are also missing.

**Fix:** Add a `profiles` table (`user_id`, `processing_notice_acknowledged_at`). `startGeneration` and the Q&A action refuse (in `lib/ai` or in the action) when it is null. The notice copy names Anthropic, says that processing happens outside the EU, and includes the personal-data warning.

### F10 (low): Smaller items

- AD-1 says "status pushes go through Supabase Realtime", while Deferred says "Realtime or polling: decide later". Make the two agree. If Realtime is chosen, `generation_jobs` must be added to the `supabase_realtime` publication.
- FR-10's default Output Language is "the language detected in the Document". Name the owner: a heuristic at extraction time stored on `documents.detected_language`.
- FR-11 Section detection, which the summaries step needs, is not named. It belongs in `features/generation`. Add it to the "owned by code" deferral.
- FR-18 PDF page rendering (pdf.js / react-pdf, plus a signed Storage URL) is not named. This is low risk because only `material` uses it.
- NFR-5/NFR-6 are not mentioned. Map them explicitly to `bmad-ux`.
- PD-1/PD-3 are in `binds` but nowhere in the map. Add a row: "AI-use log and reflection notes: `.memlog.md` / `.docs/`, not code".
- Edits (AD-11): say whether editing an `unverified` item keeps its marker. It should, with "edited by you" shown alongside.
- Haiku 5.5 note: thinking is on by default with `medium` effort, and refusals on Haiku have no server-side fallback. `lib/ai` should set `effort` explicitly (low for grounding and feedback) and treat `stop_reason: "refusal"` as a step failure.
- Tone/UI voice (PRD open question 3) is handed to `bmad-ux`. That handoff is acceptable. The Norwegian `failure_reason` and `unverified_reason` texts are covered.

## PRD coverage table

| Requirement | Status | Where / gap |
| --- | --- | --- |
| FR-1, FR-2 | Covered | AD-1, starter. Gap: min length 8 and email confirmation setting (F6) |
| FR-3, NFR-3 | Covered | AD-2, AD-3, AD-14. Gap: view RLS (F3) |
| FR-4 | Partial | AD-3/AD-10. Gap: Storage cleanup (F7) |
| FR-5 | Covered | AD-10 |
| FR-6 | Gap | Upload transport (F1) |
| FR-7 | Covered | AD-5 |
| FR-8 | Gap | Gate and storage not defined (F9) |
| FR-9 | Covered | AD-10. Attempt scope unclear (F8) |
| FR-10 | Partial | Language detection owner (F10) |
| FR-11–FR-14 | Covered | AD-6, AD-7 (section detection unnamed) |
| FR-15 | Partial | AD-6. Stuck jobs (F5), Realtime/polling inconsistency |
| FR-16 | Covered | AD-6, AD-11 |
| FR-17, FR-19 | Partial | AD-8. Grounding owner and flagged-share log (F4) |
| FR-18 | Covered (light) | `features/material`; renderer unnamed |
| FR-20, FR-21 | Partial | Mark storage (F8) |
| FR-22–FR-24 | Covered | AD-9, AD-7. Feedback cost cap missing (F2) |
| FR-25 | Partial | Trend snapshot (F8) |
| FR-26, FR-27 | Covered | AD-9. Weak-points attempt scope (F8) |
| FR-28, FR-29 | Covered | AD-11, AD-10 |
| FR-30–FR-32 | Covered | AD-12, AD-8. Cap contradiction (F2) |
| NFR-1 | Partial | AD-6. Region and duration (F5, F6) |
| NFR-2 | Covered | AD-3, AD-13, AD-14 |
| NFR-4 | Covered | Supabase/Vercel defaults |
| NFR-5, NFR-6 | Unmapped | Hand to `bmad-ux` explicitly |
| NFR-7 | Covered | Deferred model choice |
| NFR-8 | Partial | AD-7 console log. Not queryable (F2) |
| §6.1 privacy | Partial | EU region yes. Notice, personal-data warning, non-EU processing (F6, F9) |
| §6.2 cost | Partial | Caps yes. Per-Document target and feedback cap (F2) |
| §6.3 safety / prompt injection | Covered | AD-7 delimiting, AD-12 |
| PD-1, PD-3 | Unmapped | F10 |
| PD-2 | Covered | AD-14 |

## What is good and should stay

- One AI gateway with model selection by environment variable, caps before the call, schema-checked structured output and content-free logging.
- The uniform `user_id = auth.uid()` RLS shape on every table, including child tables. It is simple, testable and easy for an agent to apply.
- `document_pages` as the single page-numbered text source, with scanned-document rejection before any AI cost.
- Steps persisted with resumable retry and a single active job per Document enforced by an index.
- Derived Weak Points and deletion by cascade. Both remove a whole class of drift bugs.
- A scope sized realistically for one developer: no queue service, no vector store, no i18n framework.
