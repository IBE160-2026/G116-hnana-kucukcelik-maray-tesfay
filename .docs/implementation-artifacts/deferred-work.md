# Deferred Work

- source_spec: `.docs/implementation-artifacts/spec-1-1-registrering-og-innlogging-pa-et-oppsatt-prosjekt.md`
  summary: Confirm that prod has email confirmation off, so prod sign-up returns a session instead of showing "Noe gikk galt".
  evidence: maybe-false (medium if true). The base `[auth.email] enable_confirmations = false` should carry over to `[remotes.prod]`. Settled by checking the prod `config push` diff during the prod rollout.
  status: resolved 2026-10-28 (B1/E5). It was true: prod had `enable_confirmations = true`. The prod `config push` diff showed it inheriting `false` from the base config, the push set it, and a re-check reported prod Auth up to date. Sign-up and login were verified manually on https://aistudybuddy-plum.vercel.app.
- source_spec: `.docs/implementation-artifacts/spec-1-1-registrering-og-innlogging-pa-et-oppsatt-prosjekt.md`
  summary: Align `eslint-config-next` (starter pin 15.3.1) with next 16.4.2 and its flat config.
  evidence: maybe-false. Starter pin, pre-existing. Lint passes, but the rules may lag the framework. Settled by upgrading in a branch and comparing lint output.
- source_spec: `.docs/implementation-artifacts/spec-1-1-registrering-og-innlogging-pa-et-oppsatt-prosjekt.md`
  summary: Point `components.json`'s empty `tailwind.config` path at `tailwind.config.ts` before the first `shadcn add`.
  evidence: maybe-false. Starter file, pre-existing. Settled by running `npx shadcn add alert-dialog` (needed in Story 1.2) and checking that it resolves the config.
  status: resolved 2026-10-28 (Story 1.2). `tailwind.config` now points at `tailwind.config.ts`; `npx shadcn@2.3.0 add alert-dialog dialog` resolved the config and wrote both stock components.
- source_spec: `.docs/implementation-artifacts/spec-1-1-registrering-og-innlogging-pa-et-oppsatt-prosjekt.md`
  summary: Use `VERCEL_PROJECT_PRODUCTION_URL` instead of `VERCEL_URL` for `metadataBase` in `app/layout.tsx`.
  evidence: low, pre-existing starter code. Production pages advertise per-deploy hostnames in their metadata.
- source_spec: `.docs/implementation-artifacts/spec-1-1-registrering-og-innlogging-pa-et-oppsatt-prosjekt.md`
  summary: Copy refreshed or cleared auth cookies from `supabaseResponse` onto the redirect in `lib/supabase/proxy.ts`.
  evidence: low, pre-existing starter pattern. A failed token refresh followed by a redirect keeps stale cookies, so the refresh is retried on every request.
- source_spec: `.docs/implementation-artifacts/spec-1-1-registrering-og-innlogging-pa-et-oppsatt-prosjekt.md`
  summary: Add an automated test that logout ends the session (and a follow-up `/courses` request is redirected).
  evidence: Verification gap. No test references `LogoutButton` or `signOut`, so only the manual browser check covers it.
- source_spec: `.docs/implementation-artifacts/spec-1-1-registrering-og-innlogging-pa-et-oppsatt-prosjekt.md`
  summary: Test the server-side session check in `app/courses/page.tsx` once a Server Component render setup exists.
  evidence: Verification gap. The page's own redirect is a second line of defence behind the proxy and is not exercised by any test.
- source_spec: `.docs/implementation-artifacts/spec-1-2-opprette-og-administrere-kurs.md`
  summary: Make the anon read test in `tests/isolation/profiles.test.ts` assert `42501` unconditionally, as `courses.test.ts` now does.
  evidence: Pre-existing (Story 1.1). Its `if (error) … else expect(data).toEqual([])` branch also accepts an RLS-only empty result, so a dropped `revoke all … from anon` would ship undetected (found by the Story 1.2 verification-gap review, V3).
- source_spec: `.docs/implementation-artifacts/spec-1-3-varsel-om-databehandling.md`
  summary: Add a component/page test harness (e.g. React Testing Library + jsdom) and render tests for `UploadArea` / `NoticeDialog` (acknowledged true/false, auto-open, "Lukk") and the Course pages' `notFound()`.
  evidence: medium. The UI side of FR8 can regress without a failing test (flipping `acknowledged` keeps all tests green, V1 in the Story 1.3 review); tests run under node with no DOM library. Same gap as Story 1.2's B14.
- source_spec: `.docs/implementation-artifacts/spec-1-4-laste-opp-pdf.md`
  summary: Recover Documents stuck in `extracting` (failed final update, function stop or timeout) and set an explicit `maxDuration` for the upload route's Server Action.
  evidence: medium (timeout part unverified). Nothing resets the status, so the card shows "Leser filen …" forever and cannot be deleted before Story 1.6. Settle the timeout part by registering a 150-page PDF on Vercel and timing `registerDocument`.
  status: partly resolved 2026-11-11 (Story 1.6); the timing check stays open. `failStaleExtracting` writes Documents still `extracting` after 10 minutes as `extraction_failed` (Course page, upload page, after each delete), so the card shows "Noe gikk galt" with "Slett"; the upload page sets `maxDuration = 60`. Timing a 150-page PDF on Vercel against the 60 s limit is still unmeasured.
- source_spec: `.docs/implementation-artifacts/spec-1-4-laste-opp-pdf.md`
  summary: Remove Storage objects that never got a `documents` row (retry after a failed register uploads under a new path; leaving the page between upload and register) and objects of deleted users.
  evidence: low. Invisible to the student but leaks Storage under their prefix; fits Story 1.6's Storage cleanup (e.g. a sweep of unregistered objects older than a day).
  status: partly resolved 2026-11-11 (Story 1.6). `removeOrphanObjects` removes the student's own folders with no `documents` row whose newest object is older than 1 hour (upload page, after each delete), with the user-session client. Still open: objects of deleted users (no FR in Epic 1; needs an admin sweep or an account-deletion flow, e.g. `features/account`).
- source_spec: `.docs/implementation-artifacts/spec-1-5-tekstfiler-skannede-pdf-sprak.md`
  summary: Documents registered before Story 1.5 have no `detected_language`, and old scanned PDFs stay `ready` with empty pages; Epic 2 must treat a null language on a `ready` Document as `nb` (or a one-off backfill re-runs detection).
  evidence: low. Only Documents uploaded between the Story 1.4 and 1.5 deploys; settle with `select count(*) from documents where status = 'ready' and detected_language is null` on prod.
- source_spec: `.docs/implementation-artifacts/spec-2-4-generere-quiz.md`
  summary: Quiz is the fourth Claude call inside one 300 s function run; on large or slow Documents the job may stop with `failure_code = time_budget` before quiz and need a manual "Prøv igjen" (which resumes at quiz without using a retry).
  evidence: medium (unmeasured). 90 s guard before each step, up to 150 s per call. Measure in the five NFR1 timing runs; if it shows up, add an automatic continuation after a time-budget stop or run the independent steps in parallel (found by the Story 2.4 review, B1/E1).
- source_spec: `.docs/implementation-artifacts/spec-2-4-generere-quiz.md`
  summary: `questions.unverified_reason` is readable by students (column grant); Story 2.5's grounding must never write answer text into it, or the column must leave the grant.
  evidence: low, forward risk only; the column is null today (Story 2.4 review, B5).
- source_spec: `.docs/implementation-artifacts/spec-2-4-generere-quiz.md`
  summary: NFR1/NFR10 measurement for Story 2.4: five real generations of a 30-page text PDF on dev, median upload-complete → quiz-ready under 2 minutes and `ai_calls` cost per Document against the about-NOK-2 budget, recorded for the PD-2 QA evidence.
  evidence: acceptance criterion 3 of Story 2.4; manual, needs real Claude calls (Story 2.4 review, V9).
- source_spec: `.docs/implementation-artifacts/spec-2-1-sammendrag.md`
  summary: The summaries step fails with `invalid_output` on thin Documents because a short Section gets fewer points than `pointsRange` allows. Diagnosed 2026-11-15 on `ok-30-sider-datamodellering.pdf` (30 pages, 10 KB, standard Detail Level): Claude returned 8 Sections with point counts [2, 3, 5, 4, 4, 5, 3, 4]; Section 0 (pages 1–2) had 2 points against the minimum 3 (target 6, accepted 3–9), so `validateSummaries` rejected the whole output (rule: points per Section). The model aims well below the target on little text, and one short Section is enough to fail the call.
  evidence: medium. Rate on this Document: 2 of 5 runs in the Story 2.4 NFR1 measurement, plus the diagnosis run (1 of 1), plus the case seen during Story 2.3 testing. Each failure fails the job before key concepts, flashcards and quiz, and uses one of the 3 retries. Options: scale the per-Section range with the Section's page count or text length (e.g. min 1–2 for a 1–2 page Section), repair by accepting short Sections down to 1 point, or retry the call once on this specific rule. Needs a human decision (changes Story 2.1's rule).
- source_spec: `.docs/implementation-artifacts/spec-2-4-generere-quiz.md`
  summary: NFR1/NFR10 for Story 2.4 measured and passed on dev (2026-11-15): median upload-complete → quiz-ready 39.5 s over the three successful runs (36.3–41.5 s), about NOK 0.06 per Document (USD 0.0053–0.0059 at an assumed 11 NOK/USD), both well inside the limits (2 minutes, about NOK 2). But the test Document is thin (`ok-30-sider-datamodellering.pdf`, 10 KB, about 2,200 input tokens per call), so time and cost are lower than a real course text would give. Repeat the measurement on a text-rich, realistic 30-page Document before the PD-2 report is finished.
  evidence: the three-run median and costs are recorded in the Story 2.4 spec's Implementation Notes; 2 of the 5 runs failed in the summaries step (see the Story 2.1 item above), not in quiz.
- source_spec: `.docs/implementation-artifacts/spec-2-5-kvalitetssjekk-og-verifiseringsmerker.md`
  summary: The three material list pages (`/sammendrag`, `/nokkelbegreper`, `/flashcards`) do not update their verification badges live. They are server-rendered with no Realtime subscription, so a student sitting on one of them while grounding finishes keeps seeing "Sjekkes" until they navigate or reload; only the Document page (`job-progress.tsx`) watches the job row and refetches when `grounding` enters `steps_done` or the job ends (decision 3).
  evidence: known, accepted gap (human decision 3, 2026-11-15). Narrow window: the student must be on that exact page while grounding (well under a second, last step) finishes. Fix later by reusing the Document page's job-row Realtime watch on the material pages (refresh once on `grounding` / job end).
- source_spec: `.docs/implementation-artifacts/spec-2-6-apne-kildesiden.md`
  summary: Quiz questions get no SourceChip yet: there is no quiz-viewing page (Story 2.4, decision 2). Wire SourceChip/SourceView into the quiz feedback when the quiz-taking page is built (Epic 3, Story 3.2), as EXPERIENCE.md specifies for quiz feedback.
  evidence: accepted scope limit (Story 2.6, decision 4); `questions` already carries `source_pages`.
- source_spec: `.docs/implementation-artifacts/spec-2-6-apne-kildesiden.md`
  summary: The source view downloads the whole PDF on every open and every page change. Supabase Storage never sends `Access-Control-Expose-Headers` for `Accept-Ranges` on signed URLs, so pdf.js (via react-pdf) cannot detect that range requests are supported and fetches the full file, even with `disableAutoFetch`/`disableStream` set (the E4 fix from the Story 2.6 review patch).
  evidence: low (performance only; not a correctness, security or accessibility defect). Confirmed 2026-11-16: in headless Edge a generated 6.04 MB, 30-page PDF was transferred in full (one 200 GET, no `Range` header) on open, on "Neste side" and on rapid page changes. Probing a signed URL directly showed Storage answers `Range: bytes=0-1023` correctly with 206 and `Content-Range`, and its CORS preflight allows the `range` request header, but `Accept-Ranges` is never exposed to cross-origin JavaScript. Cost is bounded by the bucket's existing 20 MB file limit. Possible future fix (not built): a custom `PDFDataRangeTransport` (react-pdf/pdf.js accept `file={{ range }}`) that fetches byte ranges with an explicit `Range` header against the signed URL, using `documents.size_bytes` as the total length; it would keep every frozen rule (fresh URL per page, user-session client, Server Action). Decision (human, 2026-11-16): accept the full download for now and do not build the range transport in this round.
