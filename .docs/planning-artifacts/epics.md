---
status: final
stepsCompleted: [1, 2, 3, 4]
inputDocuments:
  - .docs/planning-artifacts/prds/prd-ai-study-buddy-2026-10-16/prd.md
  - .docs/planning-artifacts/architecture/architecture-ai-study-buddy-2026-10-19/ARCHITECTURE-SPINE.md
  - .docs/planning-artifacts/ux-designs/ux-ai-study-buddy-2026-10-19/DESIGN.md
  - .docs/planning-artifacts/ux-designs/ux-ai-study-buddy-2026-10-19/EXPERIENCE.md
---

# AI Study Buddy - Epic Breakdown

## Overview

This document provides the complete epic and story breakdown for AI Study Buddy, decomposing the requirements from the PRD, UX Design if it exists, and Architecture requirements into implementable stories.

## Requirements Inventory

### Functional Requirements

The delivery tier from PRD §9.3 is shown in brackets: [T1] = must ship, [T2] = if time allows, [T3] = polish, cut first.

FR1 [T1]: A visitor can register with email and password. An email already in use is rejected with a clear message, passwords shorter than 8 characters are rejected, and passwords are never stored or logged in plain text.
FR2 [T1]: A User can log in and log out from any page. Invalid credentials give a generic error, and after logout protected pages redirect to login.
FR3 [T1]: A User can access only their own Courses, Documents, Study Material and Quiz Attempts. Another User's resource requested by ID returns "not found" or "forbidden", and automated tests cover every resource type.
FR4 [T3]: A User can delete their account, which permanently removes all their data. Afterwards the email cannot log in and no data is retrievable. Until this ships, deletion is done manually on request.
FR5 [T1]: A User can create, rename and delete Courses and see a list of them. Deleting asks for confirmation and removes all Documents and Study Material. Names must be non-empty, and duplicates are allowed.
FR6 [T1]: A User can upload one or more PDF, .txt or .md files to a Course. Files over 20 MB or 150 pages are rejected with a message that states the limit, and unsupported types are rejected before the upload completes.
FR7 [T1]: The system extracts text with page mapping, so the text for page N can be shown alongside page N. A PDF with no extractable text on most pages is flagged "scanned / not supported" and no job starts. Tables become text, and images are ignored.
FR8 [T1]: The Processing Notice is shown before the first upload and must be acknowledged. No content goes to the AI provider before that, and the notice stays reachable from the upload screen.
FR9 [T1]: A User can delete a Document. This removes the file, its text and all derived Study Material, plus the related Weak Points and Quiz Attempts from the course overview.
FR10 [T1]: A User can choose Detail Level (brief / standard / detailed) and Output Language (Norwegian / English) before generation. The defaults are standard and the detected language, and the Output Language applies to all Study Material.
FR11 [T1]: The system generates one Summary per Section at the chosen Detail Level (about 3 / 6 / 12 points), shown grouped by Section in Document order. Sections come from headings, falling back to groups of pages.
FR12 [T1]: The system generates Key Concepts, each with a definition of at most two sentences, with no duplicate terms, in first-appearance order.
FR13 [T1]: The system generates a Flashcard deck: 15–40 cards for a 30-page Document.
FR14 [T1]: The system generates a Quiz. Multiple-choice Questions have exactly one correct option, 3 distractors and an explanation. Short-answer Questions have a model answer. A 30-page Document gives at least 10 Questions, about 70 % multiple choice.
FR15 [T1]: Job status (queued / running / completed / failed) is visible on the Document and updates without a reload. A failed job shows a human-readable reason and a retry, partial results are kept, and the job continues if the User leaves.
FR16 [T2]: A User can regenerate one kind of Study Material, optionally with new settings. This asks for confirmation, replaces only that kind, warns before overwriting edited items, removes the replaced Questions' Weak Points and keeps past attempt scores.
FR17 [T1]: Every Study Material item carries at least one Source Reference (Document + Page) that points to an existing Page. No item is shown without one.
FR18 [T1]: A User can open the referenced Page from any item. The right page opens for both PDFs and text Documents. Text highlighting is not required in v1 (Tier 3).
FR19 [T1]: The grounding check compares each item with its referenced Page(s). Unsupported items are kept and shown with a visible "unverified" marker and a short human-readable reason. The flagged share per job is logged.
FR20 [T1 per Document / T2 per Course]: A User can start a Review Session for a Document (T1) or a whole Course (T2). It shows one card at a time, front first, with the back revealed on request. The User can end it at any time, and marks made so far are saved.
FR21 [T1]: A User marks each card "knew it" / "didn't know it". A missed card comes back within at most 5 cards until it is known, and the cards missed most recently come first in a new session.
FR22 [T1]: A User can take a Quiz start to finish and see a score. Partly correct counts as half, and each answer is saved as it is given.
FR23 [T1]: Multiple-choice answers are scored immediately, showing the correct option, the explanation and the Source Reference before the next Question. A wrong answer creates a Weak Point immediately.
FR24 [T1]: Short answers are evaluated by AI against the model answer and the source text. The verdict is correct / partly correct / incorrect, with feedback in the Output Language and the Source Reference, within 10 s. Partly correct and incorrect both create a Weak Point.
FR25 [T2]: Quiz Attempts are stored with score and per-Question results. The course overview lists them newest first and shows the Weak Point trend since the previous attempt.
FR26 [T1]: A User can see the current Weak Points per Course, grouped by Document, with a count on the course overview. Each Weak Point links to its Question and Source Reference, and a later correct answer removes it.
FR27 [T2]: A User can start a weak-points Quiz with every current Weak Point in the Course, in random order. It is unavailable when there are none.
FR28 [T1]: A User can edit any Summary point, Key Concept, Flashcard or Question (including options, correct answer and explanation). Edited items are marked "edited by you" and keep their Source Reference.
FR29 [T1]: A User can delete any single item after confirmation. A deleted Question no longer appears in Quizzes or as a Weak Point.
FR30 [T2, last]: A User can ask free-form questions about one extracted Document and get Answers in the Output Language, using only the Document's text. If the answer is not there, the system says so. Answers come within 15 s.
FR31 [T2, last]: Every Answer has at least one Source Reference that can be opened, and passes the grounding check. Unsupported Answers show the "unverified" marker and a reason.
FR32 [T2, last]: Follow-up questions build on earlier ones in the same Q&A Session. The session is not saved: leaving the Document or reloading starts a new, empty one.

### NonFunctional Requirements

NFR1 [T1]: Generation speed. For a 30-page text PDF, the first Quiz is ready within 2 minutes of upload completing (median of 5 runs) (SM-1).
NFR2 [T1]: Secret handling. API keys and other secrets exist only server-side. They never appear in browser code, network responses or the repository.
NFR3 [T1]: Authorization. Every data access is authorized against the owning User on the server.
NFR4 [T1]: Transport and storage. HTTPS everywhere, and passwords are stored with a modern salted hash.
NFR5 [T2]: Browser support. Current Chrome, Edge, Firefox and Safari on desktop, and usable at phone width (responsive web).
NFR6 [T1 basic / T3 beyond]: Accessibility. Upload, review and quiz are keyboard-operable and meet basic WCAG 2.1 AA contrast and labelling.
NFR7 [T1]: Norwegian quality. Norwegian output is natural Bokmål, checked in the SM-2 manual review.
NFR8 [T1 simple / T3 beyond]: Observability. Generation Jobs log duration, token usage, cost estimate and failure reason, never Document content.
NFR9: Privacy (§6.1). The Processing Notice names the cloud AI provider and says processing happens outside the EU, Users are warned against uploading third-party personal data, the provider does not train on API data, and data is minimised.
NFR10: Cost (§6.2). Generation costs under about NOK 2 per 30-page Document. Daily caps per User: 20 Generation Jobs, 50 Q&A questions (and 200 feedback calls, from AD-7).
NFR11: Safety (§6.3). Material comes only from the uploaded Document, and Document text is always treated as content, never as instructions (prompt-injection resistance).
NFR12: Course delivery (§6.4). PD-1 is an AI-use log kept during the work. PD-2 is QA evidence: automated tests covering at least FR-3, NFR-2 and the core generation and quiz flows, the SM-2/SM-3 manual review, and a record of code review. PD-3 is reflection-report material noted as it comes up.

### Additional Requirements

From the architecture spine (AD-1 to AD-15, conventions, seed):

- **Starter template (Epic 1, Story 1):** Start from `npx create-next-app --example with-supabase` (Next.js 16, Supabase Auth through `@supabase/ssr`, shadcn/ui, Tailwind ^3.4.1, TypeScript ^5). Protected routes use the starter's `proxy.ts`. Pin the Stack versions; the starter's `package.json` wins for anything it pins.
- **Environments (AD-13):** Two Supabase projects, `dev` and `prod`, both in Stockholm (`eu-north-1`), with Vercel Functions pinned to `arn1`.
  - Vercel Production uses prod; Preview and local `next dev` use dev.
  - Secrets live only in `.env.local` (git-ignored) and Vercel env vars.
  - Env vars: `AI_MODEL`, `ANTHROPIC_API_KEY`, `SUPABASE_SECRET_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
- **Auth config (AD-1):** Set in `supabase/config.toml` per environment: minimum password length 8, email confirmation off in v1.
- **Schema discipline (AD-13, AD-14):**
  - The schema changes only through `supabase/migrations/*.sql`, applied with the CLI to dev first and then prod. The dashboard is never used for schema edits.
  - Run `supabase gen types` to regenerate `lib/supabase/database.types.ts` after every migration.
  - AI output shapes come only from `lib/ai/schemas.ts`.
- **Isolation (AD-2):** Every user-data table has a non-null `user_id` (on delete cascade) and RLS on, with the single policy `user_id = auth.uid()` for all operations. Every view uses `security_invoker = true`. Storage uses a private bucket with the path `<user_id>/<document_id>/<filename>` and a first-segment policy.
- **Privileged access (AD-3):** `lib/supabase/admin.ts` uses `SUPABASE_SECRET_KEY` (`sb_secret_…`). Only `features/generation` and `features/account` import it.
- **Mutations (AD-4):** Mutations go through Server Actions in `features/<name>/actions.ts`, which validate with zod, call `getUser()` first, and return `{ ok, data } | { ok: false, error }` with Norwegian, safe-to-show errors. There are no route handlers in v1.
- **Code layout:**
  - Feature folders: `account`, `courses`, `documents`, `generation`, `material`, `review`, `quiz`, `qa`.
  - Dependencies point downwards only. A feature imports another feature only through its `index.ts`, and imports never form a cycle.
  - Each table has a single writer, as set in the architecture spine's Consistency Conventions.
- **Upload and extraction (AD-5):**
  - The browser uploads straight to Storage, then calls `registerDocument(courseId, storagePath)`. That action checks the limits (deleting the object on failure), extracts text with `unpdf` into `document_pages`, sets `detected_language`, and sets `documents.status` (`extracting|ready|unsupported_scanned|extraction_failed`).
  - `.txt`/`.md` files are split into fixed-size segments.
  - `profiles.processing_notice_ack_at` gates upload, generation, short-answer evaluation and Q&A.
- **Generation job (AD-6):**
  - Only `startGeneration` starts a job; upload never does. The job runs in `after()` with `maxDuration = 300`.
  - The job row has `status`, `steps_done`, `heartbeat_at` and `failure_reason`. A partial unique index allows one active job per Document.
  - Steps run in a fixed order: summaries → key_concepts → flashcards → quiz → grounding.
  - Before each step the runner checks for cancellation, writes a heartbeat, and enforces a 60-second time guard.
  - Each step writes through the Postgres function `replace_material(job_id, kind, rows jsonb)`, so it is idempotent.
  - A job whose heartbeat is more than 6 minutes old counts as failed. Retry resumes at the first step not done.
  - A regeneration job has the steps `[kind, grounding]`.
- **AI gateway (AD-7):**
  - Only `lib/ai` imports `@anthropic-ai/sdk`. `AI_MODEL` defaults to `claude-haiku-5-5`, with `effort` set per call, and a refusal counts as a failure.
  - Document text goes in a delimited block that the system prompt declares to be content.
  - Outputs use structured output plus post-validation, and are never saved partially.
  - `groundItems()` in `lib/ai/grounding.ts` is pure.
  - `ai_calls` is a content-free log that drives the caps (Europe/Oslo day) and NFR-8.
- **Grounding fields (AD-8):** Every material row has `source_pages int[]`, `verification_status pending|verified|unverified`, `unverified_reason`, `edited_by_user` and `generation_job_id`. Grounding writes only to rows that are pending and unedited.
- **Quiz (AD-9):**
  - Verdicts are computed on the server, and correct answers are sent to the client only after submission.
  - A `question_answers` row is written only once a verdict exists.
  - The `weak_points` view is the only source of Weak Points.
  - `quiz_attempts` has `course_id`, a nullable `document_id`, `score numeric(5,1)`, `total` (skipped questions excluded) and `weak_point_count_after`.
- **Deletion (AD-10):** Every FK in the ownership chain uses on delete cascade. Delete actions remove only the top row plus its Storage objects. A running job whose row is gone stops silently.
- **Edits (AD-11):** Only the material edit actions set `edited_by_user`. `flashcard_marks` (unique per card) is written only by `features/review`. Regenerating over edited items needs a confirmation flag. Regenerating flashcards resets marks; regenerating the quiz keeps attempts.
- **Q&A (AD-12):** One `ready` Document per session. The history lives only in client state. The full page-tagged text is sent with prompt caching. There is no vector store or retrieval layer, and nothing is stored except `ai_calls` rows.
- **Source view display (AD-5, amended):** The PDF page is rendered in the browser with `react-pdf` 11.0.0 from a signed URL created with the user-session client. Any text shown comes from `document_pages`.
- **Tests (AD-15):**
  - Vitest isolation tests: for every table and view, User B tries to read and write User A's data and fails.
  - A test confirms that no server-only env var name appears in the client bundle.
  - Claude is mocked at the `lib/ai` boundary.
  - Playwright runs the Tier 1 end-to-end flow (register → upload → generate → quiz) against dev, plus Q&A once it ships. Real Claude calls run only when deliberately started.
- **Logging:** JSON lines `{event, userId, documentId?, jobId?}`, never with content.
- **Deferred items that touch stories:**
  - Choose Realtime or polling when FR-15 is built.
  - Write the Processing Notice text only after checking Anthropic's retention and no-training terms.
  - Measure real `ai_calls` cost on the first 30-page Document; switch to Sonnet 5.5 if SM-2 or NFR-7 fails.
  - Wake the Supabase free-plan prod project before user tests and the demo.

### UX Design Requirements

UX-DR1: Set up the theme. Keep the stock shadcn/ui neutral palette and do not restyle it. Add the 10 verification color tokens from DESIGN.md (light and dark) as CSS variables and Tailwind colors. Use the amber-700 left border, which has a contrast of 5.02:1.
UX-DR2: Set the language markup. Use `<html lang="nb">` (replacing the starter's `lang="en"`). Set `lang` from the Output Language on generated items and Answers, and from `documents.detected_language` on source text.
UX-DR3: Build the VerificationBadge component with four variants: Sjekkes (secondary, Clock), Ikke sjekket (outline, CircleDashed, with the muted line "Redigert før sjekken ble ferdig."), Verifisert (green, CheckCircle2) and Ikke verifisert (amber, AlertTriangle).
  - Map `verification_status` plus job state to a variant using the Badge state mapping table in EXPERIENCE.md.
  - The badge shows an icon and text, never blocks anything, and has no tooltip and no `aria-label`.
UX-DR4: Build the UnverifiedReason line. It sits under the content in `text-sm`, amber, with an AlertTriangle icon, and gives the card a 4px amber left border. It is always visible, except on quiz questions, where it shows only in the feedback.
UX-DR5: Build the SourceChip component. Render one button per page ("Kilde: s. 12"), and put the Document name first in lists that mix Documents. Each button's accessible name starts with its visible text, and a click opens the source view at that page.
UX-DR6: Build the SourceView component.
  - Layout: on `≥ lg` it is a ResizablePanelGroup split view, 50/50 with a 30% minimum per side. On `< lg` it is a full-screen Sheet, with the item pinned at the top, at most 30% high and collapsible.
  - PDF pages are rendered with react-pdf, with a text layer.
  - The "Vis som tekst" toggle shows the `document_pages` text for the page.
  - Header: "Side N av M", previous and next page buttons, "Åpne i ny fane" (PDF only), and a "Lukk" button that is always visible.
  - Fetch a fresh signed URL on open, on every page change and on retry. There is no highlighting.
  - Include the loading Skeleton and the failed-load state ("Vi fikk ikke vist siden." with "Prøv igjen" and "Vis som tekst").
UX-DR7: Source view keyboard and focus. `Esc` closes the view, and `←`/`→` change pages only while focus is in the header. On open, focus moves to the heading; on close, it returns to the chip. The resize handle is labelled "Endre bredde på kildevisningen". The canvas is `aria-hidden`, and zoom is never disabled.
UX-DR8: Build the upload dropzone. It is a dashed Card with a labelled `<input type="file" multiple>` opened by "Velg filer", with drag-and-drop as an extra.
  - Show one Progress bar per file, with an "Upload failed" state and a per-file retry.
  - Inline per-file errors name the file and the limit, and are linked to the input through `aria-describedby`.
  - Keep the 20 MB / 150-page limits in one shared constant.
UX-DR9: Processing Notice gate. A Dialog titled "Om databehandling" with "Jeg forstår". The dropzone stays disabled, with an explanation line, until the User acknowledges. After that, an "Om databehandling" link stays on the upload screen. The notice text is a placeholder until the deferred item is resolved.
UX-DR10: Document card status labels. Leser filen … / Klar / Kan ikke leses (with "Slett" as the only action) / Noe gikk galt (with "Slett" and "Last opp på nytt"). Badge variants: secondary, outline, destructive. "Slett" is an outline button.
UX-DR11: Generation progress UI.
  - Steps come from the job row: five for a new job, `[kind, kvalitetssjekk]` for a regeneration. Each shows venter/pågår/ferdig with Circle, Loader2 or Check plus text, and a finished step gets an "Åpne" link.
  - States: "I kø", stale (heartbeat older than 6 minutes, shown as failed with "Prøv igjen"), failed (`failure_reason` with "Prøv igjen"), and completed ("Ferdig! Du har N kort og M spørsmål klare.").
  - "Lag studiemateriell" is hidden while a job is active, and a toast confirms the User can leave the page.
UX-DR12: Badge refresh. Watch the job row, and refetch the Document's material once when `grounding` enters `steps_done` or the job ends. Announce one polite batch message ("Kvalitetssjekk ferdig: N ikke verifisert") through a single live region in the Document page layout that is mounted while still empty.
UX-DR13: QuizQuestion component.
  - Heading "Spørsmål N av M".
  - Multiple choice: a RadioGroup labelled by the question text. Short answer: a labelled Textarea.
  - An unverified question shows its badge before the answer, and its reason only after.
  - Keys `1`–`4` work only while focus is inside the RadioGroup and no modifier key is held. `Ctrl+Enter` submits a short answer. There is no global Enter handler.
UX-DR14: AnswerFeedback component. It appears on a muted block and replaces the RadioGroup. From top to bottom it shows:
  - the verdict as icon + text (Check "Riktig", CircleMinus "Delvis riktig", X "Feil"), with no green or red;
  - the options marked "✓ Riktig svar" and "Ditt svar";
  - the explanation or feedback, the unverified reason, and the SourceChip.

  Focus moves to the verdict heading, and the feedback has no live region.
UX-DR15: Quiz states.
  - Loading: a Skeleton.
  - Submitting: `aria-disabled` and `readOnly` with "Sjekker …" / "Vurderer svaret ditt …", plus a slow-state line after 10 s.
  - Submit failed: an inline `role="alert"` message, with the answer kept.
  - Short answers get "Hopp over" when evaluation fails or the feedback cap is reached. A skipped question is not stored, not counted in the total and never becomes a Weak Point.
  - Leaving mid-quiz: no resume. Score screen: "8,5 av 12" with "Tilbake til kurset", and in Tier 2 the Weak Point change plus "Øv på svake punkter" (disabled with a message when the count is 0).
UX-DR16: Item edit and edited marker. "Rediger" opens a Dialog form with "Lagre" and "Avbryt", and a failed save keeps the text and shows the error inline. Saved items show "Redigert av deg" in `text-xs`, muted. The badge and sources do not change.
UX-DR17: Daily cap and error display. Show the server's refusal message inline next to the action, then keep the action `aria-disabled` for the rest of the session. Only short-answer "Svar" is capped in the quiz. Network errors are shown inline, and nothing relies on a toast alone.
UX-DR18: UI voice and term map. Use informal "du" and the Do/Don't microcopy rules. Use the term map labels (studiemateriell, sammendrag, nøkkelbegrep, kort, repetisjon, svakt punkt, kilde, kvalitetssjekk, spør dokumentet). Server Actions own the Norwegian error text.
UX-DR19: General accessibility floor. Use `aria-disabled`, `aria-busy` and `readOnly` instead of `disabled` on focused controls. Use real buttons and links only. Dialogs go at most one level deep. Upload, quiz and source view must be fully operable by keyboard.
UX-DR20: Q&A states (Tier 2). A loading state ("Leter i dokumentet …"). Answers show only Verifisert or Ikke verifisert. A not-found Answer has no badge and no chip (open: the FR-31 wording).

### FR Coverage Map

FR1: Epic 1 - Register
FR2: Epic 1 - Log in / log out
FR3: Epic 1 - Data isolation (tests extended in every epic)
FR4: Epic 7 - Delete account (Tier 3)
FR5: Epic 1 - Manage courses
FR6: Epic 1 - Upload documents
FR7: Epic 1 - Extract text with page mapping, scanned-PDF detection
FR8: Epic 1 - Processing Notice gate
FR9: Epic 1 - Delete documents
FR10: Epic 2 - Generation Settings
FR11: Epic 2 - Summaries per Section
FR12: Epic 2 - Key Concepts
FR13: Epic 2 - Flashcards
FR14: Epic 2 - Quiz generation
FR15: Epic 2 - Job progress, failure, retry
FR16: Epic 5 - Regenerate (Tier 2)
FR17: Epic 2 - Source Reference on every item
FR18: Epic 2 - Open the source page
FR19: Epic 2 - Grounding check and verification badges
FR20: Epic 3 (per Document) / Epic 5 (per Course, Tier 2) - Review Session
FR21: Epic 3 - Mark and repeat
FR22: Epic 3 - Take a Quiz
FR23: Epic 3 - Score multiple choice
FR24: Epic 3 - AI feedback on short answers
FR25: Epic 5 - Quiz Attempt history and Weak Point trend (Tier 2)
FR26: Epic 3 - Weak Points list
FR27: Epic 5 - Weak-points Quiz (Tier 2)
FR28: Epic 4 - Edit items
FR29: Epic 4 - Delete items
FR30: Epic 6 - Ask a question about a Document (Tier 2, last)
FR31: Epic 6 - Sources and grounding for Answers
FR32: Epic 6 - Follow-up questions in an unsaved session

## Epic List

Epics 1–4 together make up Tier 1 (the whole core loop). Epics 5 and 6 are Tier 2, in PRD order. Epic 7 is Tier 3 and is cut first. The PD-1/PD-2 evidence (NFR12) is attached to stories as acceptance criteria, not run as a separate epic.

### Epic 1: Konto, kurs og trygg opplasting
A student can register and log in, and sees only their own data. They can create, rename and delete Courses, acknowledge the Processing Notice, and upload PDF and text files. Each file is checked against the limits, its text is extracted page by page, and its status is visible. Scanned PDFs are explained instead of processed, and Documents can be deleted.
**FRs covered:** FR1, FR2, FR3, FR5, FR6, FR7, FR8, FR9
**Also:** starter and environments (AD-1, AD-13), RLS pattern and isolation tests (AD-2, AD-15), UX-DR1, UX-DR2, UX-DR8, UX-DR9, UX-DR10, NFR2–NFR4, NFR9.

### Epic 2: Studiemateriell med kilder og kvalitetssjekk
A student can pick a Detail Level and an Output Language, start generation and follow its progress. They get Summaries, Key Concepts, Flashcards and a Quiz. Every item shows its source pages and a verification badge, and the actual PDF page can be opened next to it.
**FRs covered:** FR10, FR11, FR12, FR13, FR14, FR15, FR17, FR18, FR19
**Also:** AI gateway, caps and `ai_calls` (AD-7), job runner (AD-6), grounding (AD-8), source view (AD-5), UX-DR3–UX-DR7, UX-DR11, UX-DR12, NFR1, NFR7, NFR8 (simple), NFR10, NFR11.

### Epic 3: Øving med flashcards og quiz
A student can run a Review Session for a Document and mark each card, and missed cards come back. They can take a Quiz with instant multiple-choice scoring and AI feedback on short answers, see the score, and see their Weak Points.
**FRs covered:** FR20 (per Document), FR21, FR22, FR23, FR24, FR26
**Also:** AD-9, AD-11 (flashcard_marks), UX-DR13, UX-DR14, UX-DR15, UX-DR17, and the Tier 1 Playwright end-to-end flow.

### Epic 4: Rett og rydd i materiellet
A student can edit or delete any single item. Edited items are marked and keep their sources, and deleted Questions disappear from Quizzes and from Weak Points. With this epic, Tier 1 is complete.
**FRs covered:** FR28, FR29
**Also:** AD-10, AD-11, UX-DR16, and the "Ikke sjekket" badge variant.

### Epic 5: Fremgang over tid og regenerering
A student can regenerate one kind of material (with a warning before edits are overwritten). They can take a quiz built only from their Weak Points, see attempt history and the Weak Point trend, and review a whole Course's flashcards. The app works at phone width.
**FRs covered:** FR16, FR27, FR25, FR20 (per Course), NFR5
**Also:** regeneration edit-conflict dialog, Tier 2 score screen.

### Epic 6: Spør dokumentet
A student can ask free-form questions about one Document, including follow-ups. Answers come only from that Document, with sources and a grounding check, and the session is not saved.
**FRs covered:** FR30, FR31, FR32
**Also:** AD-12, UX-DR20, and resolving the FR-31 wording for a "not found" Answer.

### Epic 7: Polering
A student can delete their own account in the UI. Accessibility goes beyond the basic floor, and cost telemetry becomes more detailed.
**FRs covered:** FR4
**Also:** NFR6 beyond basic keyboard use, NFR8 beyond simple logging.

## Epic 1: Konto, kurs og trygg opplasting

A student can register and log in, and sees only their own data. They can create and manage Courses, acknowledge the Processing Notice, and upload PDF and text files that are checked and extracted page by page. Scanned PDFs are explained instead of processed, and Documents can be deleted.

### Story 1.1: Registrering og innlogging på et oppsatt prosjekt

As a student,
I want to register with email and password and log in and out,
So that I have my own private account in AI Study Buddy.

**Acceptance Criteria:**

**Given** a new repository
**When** the project is created with `npx create-next-app --example with-supabase` and the Stack versions from the architecture spine are pinned
**Then** the app runs locally against the Supabase `dev` project (Stockholm, `eu-north-1`), and deploys from Vercel Production to the `prod` project with Functions pinned to `arn1`
**And** secrets live only in `.env.local` (git-ignored) and Vercel env vars, and only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` carry the `NEXT_PUBLIC_` prefix

**Given** the first migration in `supabase/migrations/`
**When** it is applied to dev and then prod with the Supabase CLI
**Then** a `profiles` table exists with `user_id` (non-null, references `auth.users` on delete cascade), RLS on, and the single policy `user_id = auth.uid()` for all operations, and a profile row is created for each new user
**And** `lib/supabase/database.types.ts` is generated with `supabase gen types`

**Given** `supabase/config.toml`
**When** a visitor registers
**Then** passwords shorter than 8 characters are rejected, an email already in use gives a clear Norwegian message, and no email confirmation is required (FR1)

**Given** a registered user
**When** they log in with wrong credentials
**Then** they see a generic error that does not reveal whether the email exists (FR2)
**And** after logout, protected routes redirect to login through the starter's `proxy.ts`

**Given** the app shell
**When** any page renders
**Then** `<html lang="nb">` is set and all UI strings are Norwegian Bokmål in "du" form (UX-DR2, UX-DR18)
**And** the stock shadcn neutral theme is unchanged, and the 10 verification color tokens from DESIGN.md exist as CSS variables and Tailwind colors for light and dark (UX-DR1)

**Given** the test setup
**When** `vitest` runs
**Then** an isolation test shows that User B cannot read or write User A's `profiles` row through the user-session client (FR3, AD-15)
**And** a test confirms that no server-only env var name appears in the client bundle (NFR2)
**And** a PD-1 AI-use log file exists in `.docs/` and records how this story was built (NFR12)

### Story 1.2: Opprette og administrere kurs

As a student,
I want to create, rename and delete Courses and see my list of Courses,
So that my material is organized per subject.

**Acceptance Criteria:**

**Given** a logged-in student
**When** they create a Course with a non-empty name
**Then** it appears in their Course list; empty names are rejected, and duplicate names are allowed (FR5)
**And** the `courses` table follows AD-2 (`user_id`, RLS, single policy) and is written only by `features/courses` Server Actions that validate with zod, call `getUser()` first and return `{ ok, data } | { ok: false, error }`

**Given** an existing Course
**When** the student renames it
**Then** the new name is saved and shown

**Given** an existing Course
**When** the student chooses delete
**Then** an `AlertDialog` asks for confirmation, and only after confirmation is the Course deleted (FR5)

**Given** two users
**When** the isolation tests run
**Then** User B cannot read, rename or delete User A's Courses, and requesting one by ID returns "not found" (FR3)

### Story 1.3: Varsel om databehandling før første opplasting

As a student,
I want to be told clearly that my material is sent to an external AI provider before I upload anything,
So that I can decide whether to use the app with my material.

**Acceptance Criteria:**

**Given** a student who has not acknowledged the notice (`profiles.processing_notice_ack_at` is null)
**When** they open the upload area of a Course
**Then** a `Dialog` titled "Om databehandling" with a "Jeg forstår" button is shown, and the dropzone is disabled with the visible line "Du må lese om databehandling før du kan laste opp." (FR8, UX-DR9)
**And** the notice names Anthropic, says that AI processing happens outside the EU, and warns against uploading other people's personal data. The final wording stays marked `[PENDING]` until the architecture spine's deferred check of the provider's terms is done (NFR9)

**Given** the dialog
**When** the student clicks "Jeg forstår"
**Then** `processing_notice_ack_at` is set through a `features/account` Server Action, the dropzone is enabled, and an "Om databehandling" link stays on the upload screen

**Given** a student without an acknowledgement
**When** a server action that needs the acknowledgement is called directly
**Then** a shared server-side check (for example `requireNoticeAck()` in `features/account`) refuses it with a Norwegian error. Later stories call this check from upload, generation, short-answer evaluation and Q&A (AD-5)

### Story 1.4: Laste opp PDF-er og få teksten hentet ut side for side

As a student,
I want to upload one or more PDF files to a Course and see each file's status,
So that the app can read my curriculum page by page.

**Acceptance Criteria:**

**Given** an acknowledged student on a Course page
**When** they pick files with "Velg filer" (a labelled `<input type="file" multiple>`) or drop them on the dropzone
**Then** each file uploads directly from the browser to the private Storage bucket at `<user_id>/<document_id>/<filename>`, with one `Progress` bar per file (AD-5, UX-DR8)
**And** the storage policy matches on the first path segment, so no user can read another user's files (AD-2)

**Given** a file of the wrong type or over 20 MB
**When** it is selected
**Then** it is rejected in the browser before upload, with an inline error that names the file and the limit, linked to the input through `aria-describedby`; the limits come from one shared constant (FR6)

**Given** an upload that fails
**When** the error occurs
**Then** "Opplastingen feilet." with "Prøv igjen" is shown for that file, and the other files keep uploading

**Given** a completed upload
**When** the browser calls `registerDocument(courseId, storagePath)`
**Then** the action checks type, size and the 150-page limit, and deletes the Storage object with a server error that names the limit if a check fails (FR6)
**And** it extracts text with `unpdf`, writes one `document_pages` row per page (`page_number` from 1), and sets `documents.status` to `ready`, or `extraction_failed` on error (FR7)
**And** `documents` and `document_pages` follow AD-2 and are written only by `features/documents`

**Given** the Course page
**When** Documents are listed
**Then** each Document card shows "Leser filen …", "Klar" or "Noe gikk galt" (the last with "Last opp på nytt"), using the badge variants from DESIGN.md (UX-DR10)
**And** the isolation tests cover `documents`, `document_pages` and Storage objects (FR3)

### Story 1.5: Tekstfiler, skannede PDF-er og språkgjenkjenning

As a student,
I want text files to work too, and scanned PDFs to be explained instead of producing junk,
So that I can trust what the app does with each file.

**Acceptance Criteria:**

**Given** a `.txt` or `.md` file
**When** it is registered
**Then** its text is split into fixed-size segments and each segment is stored as one `document_pages` row, so Source References stay meaningful (AD-5)

**Given** a PDF where most pages have no extractable text
**When** it is registered
**Then** `documents.status` becomes `unsupported_scanned`, nothing is sent to the AI, and the card shows "Kan ikke leses" with "Denne PDF-en er skannet, så vi kan ikke lese teksten. Prøv en PDF med tekst." and no generation action (FR7, UX-DR10)

**Given** a successfully extracted Document
**When** extraction finishes
**Then** `documents.detected_language` is stored as Norwegian or English, for later use as the Output Language default and for `lang` on source text

### Story 1.6: Slette dokumenter

As a student,
I want to delete a Document,
So that files I no longer need, and everything made from them, are removed.

**Acceptance Criteria:**

**Given** a Document
**When** the student deletes it and confirms
**Then** `deleteDocument` deletes only the `documents` row plus its Storage object, and its pages are removed by `on delete cascade` (FR9, AD-10)
**And** every Document card gets a "Slett" button (`outline`); for "Kan ikke leses" it is the only action, and for "Noe gikk galt" it sits next to "Last opp på nytt" (UX-DR10)

**Given** a Course with Documents
**When** the student deletes the Course
**Then** `deleteCourse` also removes all Storage objects of its Documents in the same action, and the database cascade removes the rest (FR5, AD-10)

**Given** the cascade rules
**When** a test deletes a Course
**Then** no orphaned `documents`, `document_pages` or Storage objects remain

## Epic 2: Studiemateriell med kilder og kvalitetssjekk

A student can pick a Detail Level and an Output Language, start generation and follow its progress. They get Summaries, Key Concepts, Flashcards and a Quiz. Every item shows its source pages and a verification badge, and the actual PDF page can be opened next to it.

### Story 2.1: Velge innstillinger og generere sammendrag

As a student,
I want to choose detail level and language for a Document and start generation,
So that I get a summary of each section of my curriculum.

**Acceptance Criteria:**

**Given** a Document with status `ready`
**When** the student opens it
**Then** they can choose a Detail Level (kort / standard / detaljert) and an Output Language (norsk / engelsk), defaulting to standard and the Document's `detected_language`, and click "Lag studiemateriell" (FR10)

**Given** the student clicks "Lag studiemateriell"
**When** `startGeneration(documentId, settings)` runs
**Then** it saves `detail_level` and `output_language` on `documents`, creates a `generation_jobs` row (status, `steps_done text[]`, `heartbeat_at`, `failure_reason`) with the settings copied onto it, and continues the work in `after()` with `maxDuration = 300` (AD-6)
**And** a partial unique index allows only one `queued` or `running` job per Document, and "Lag studiemateriell" is hidden while one is active
**And** the action refuses the job when the user already has 20 jobs this Europe/Oslo day (AD-7, NFR10)

**Given** the AI gateway in `lib/ai`
**When** any call is made
**Then** only `lib/ai` imports `@anthropic-ai/sdk`. The model comes from `AI_MODEL` (default `claude-haiku-5-5`), the Document text is wrapped in a delimited block that the system prompt declares to be content and never instructions, the output uses structured output with zod schemas from `lib/ai/schemas.ts`, a `refusal` stop reason fails the call, and output that fails validation is never saved (AD-7, NFR11)
**And** every call writes one content-free `ai_calls` row (`user_id`, `kind`, `job_id`, `model`, tokens, estimated cost, duration) (NFR8)

**Given** the `summaries` step
**When** it runs
**Then** it finds Sections from headings and slide titles in `document_pages`, falling back to groups of consecutive pages, and writes about 3 / 6 / 12 summary points per Section for kort / standard / detaljert, in the Output Language (FR11, NFR7)
**And** each summary point row has `source_pages int[]` (non-empty and within the page range, checked after parsing), `verification_status = 'pending'`, `unverified_reason`, `edited_by_user` and `generation_job_id` (AD-8, FR17)
**And** the rows are written through the Postgres function `replace_material(job_id, kind, rows jsonb)`, which deletes that kind's rows for the Document, inserts the new rows and appends the step to `steps_done` in one transaction (AD-6)

**Given** a completed summaries step
**When** the student views the Document
**Then** summaries are grouped by Section in Document order, and each point shows its pages (for example "s. 12") (FR11, FR17)
**And** the isolation tests cover `generation_jobs`, the summary table and `ai_calls`; Claude is mocked at the `lib/ai` boundary in tests (AD-15)

### Story 2.2: Følge fremdriften, og prøve igjen når noe feiler

As a student,
I want to see how far generation has come and retry if it fails,
So that I'm never left wondering whether something is happening.

**Acceptance Criteria:**

**Given** a job that is running
**When** the student is on the Document page
**Then** they see the job's steps, read from the job row, each with "venter", "pågår" or "ferdig" shown as icon plus text, and "I kø" for a queued job. The list updates without a page reload (FR15, UX-DR11)
**And** the choice between Realtime and polling is made and recorded in the architecture spine's Deferred section; with Realtime, `generation_jobs` is added to the `supabase_realtime` publication by migration (AD-13)
**And** a toast says "Du kan gå videre, vi jobber i bakgrunnen.", and the job continues if the student leaves

**Given** the job runner
**When** it is about to start a step
**Then** it stops silently with a `job_cancelled` log if the job row is gone, updates `heartbeat_at`, and fails the job with "tidsgrense – prøv igjen" if less than 90 s of function time remains (AD-6; 90 s decided 2026-11-13, see spec-2-2-fremdrift-retry.md)

**Given** a step that errors
**When** the job fails
**Then** `failure_reason` is a human-readable Norwegian text shown with "Prøv igjen", and the output of finished steps is kept and usable (FR15)

**Given** a `running` job whose `heartbeat_at` is more than 6 minutes old
**When** the Document page reads it
**Then** it is shown as failed with "tidsgrense – prøv igjen" and "Prøv igjen" (AD-6, UX-DR11)

**Given** a failed or stale job
**When** the student clicks "Prøv igjen"
**Then** `retryGeneration` marks a stale job as failed, reuses the same job row, resumes at the first step not in `steps_done`, and does not count against the daily cap (AD-6, AD-7)

**Given** the Document page layout
**When** steps finish
**Then** a single polite `aria-live` region (mounted while still empty) announces each step as it completes, and the final message (UX-DR12)

### Story 2.3: Nøkkelbegreper og flashcards

As a student,
I want key concepts and flashcards made from my Document,
So that I have material to study the most important terms with.

**Acceptance Criteria:**

**Given** a job that has completed `summaries`
**When** the `key_concepts` step runs
**Then** it writes Key Concepts with definitions of at most two sentences, no duplicate terms, in the order they first appear, through `replace_material` (FR12)

**Given** the `flashcards` step
**When** it runs
**Then** it writes a Flashcard deck with front and back, about 15–40 cards for a 30-page Document, through `replace_material` (FR13)
**And** both tables carry the shared AD-8 columns, follow AD-2, and are covered by the isolation tests

**Given** a finished step
**When** the student is on the Document page
**Then** the step's "Åpne" link opens that list, and every item shows its pages (FR17, UX-DR11)

*Decided in implementation (2026-11-14, see `spec-2-3-nokkelbegreper-flashcards.md`):* each material kind has its own route (`/documents/[id]/sammendrag`, `/nokkelbegreper`, `/flashcards`); a job's steps are frozen in `generation_jobs.planned_steps`; a time-budget stop does not count against the 3-retry limit; Key Concepts and Flashcards are made from the page text; the card count scales with the page count (30 pages → 15–40, never fewer than 5 or more than 60); Detail Level affects only summaries; documents that got summaries earlier need a new job for the new kinds.

### Story 2.4: Generere quiz

As a student,
I want a quiz made from my Document,
So that I can test myself on it.

**Acceptance Criteria:**

**Given** the `quiz` step
**When** it runs
**Then** it writes Questions shaped as AD-14 describes:
- multiple choice: `options text[]` of length 4 (one correct option and 3 distractors), `correct_option` and `explanation`;
- short answer: `model_answer`.

At least 10 Questions are written for a 30-page Document, about 70 % multiple choice, through `replace_material` (FR14)
**And** the option count and `source_pages` are validated after parsing, and an invalid output fails the step instead of being saved (AD-7)

**Given** a completed quiz step
**When** the student views the Document
**Then** they can see how many Questions are ready ("Ferdig! Du har N kort og M spørsmål klare." once the job completes); correct answers are never sent to the client outside a submitted answer (AD-9)

**Given** a 30-page text-based PDF
**When** it is uploaded and generated five times
**Then** the median time from upload complete to quiz ready is under 2 minutes (NFR1, SM-1), and the measured `ai_calls` cost per Document is recorded against the about-NOK-2 budget (NFR10). The results go in the PD-2 QA evidence (NFR12)

### Story 2.5: Kvalitetssjekk og verifiseringsmerker

As a student,
I want every item checked against its source page and clearly marked,
So that I know what I can trust and what I should check myself.

**Acceptance Criteria:**

**Given** the pure function `groundItems(items, pages) → {status, reason}[]` in `lib/ai/grounding.ts`
**When** the `grounding` step runs as the last step
**Then** it processes only `pending` rows of its job, compares each one only with the `document_pages` text of its `source_pages`, and writes `verified` or `unverified` with a short human-readable reason in the Output Language, only if the row has not been edited since it was read (FR19, AD-8)
**And** the share of flagged items per job is logged (FR19, SM-C3)

**Given** any item
**When** it is shown
**Then** a VerificationBadge shows "Sjekkes", "Verifisert" or "Ikke verifisert" as icon and text, using the DESIGN.md tokens, and never blocks reading or practicing (UX-DR3)
**And** an unverified item always shows its reason under the content, with the amber left border (UX-DR4)

**Given** a job whose `steps_done` gains `grounding`, or that reaches `completed` or `failed`
**When** the Document page sees the change
**Then** it refetches that Document's material once, the badges update without a reload, and one polite message announces the batch result, for example "Kvalitetssjekk ferdig: 3 ikke verifisert" (UX-DR12)

**Given** unit tests
**When** `groundItems` is tested with supported and unsupported items
**Then** it returns the right verdicts with no database access (AD-15)

### Story 2.6: Åpne kildesiden

As a student,
I want to open the page an item came from, right next to the item,
So that I can check it against my curriculum myself.

**Acceptance Criteria:**

**Given** any item
**When** it is shown
**Then** it has a SourceChip with one button per page ("Kilde: s. 12"), and each button's accessible name starts with its visible text (FR18, UX-DR5)

**Given** a PDF Document
**When** the student clicks a page in the chip
**Then** the page is rendered with `react-pdf` 11.0.0, with its text layer, from a signed URL created with the user-session client. A fresh URL is fetched on open, on every page change and on retry (AD-5, UX-DR6)
**And** on `≥ lg` it opens as a split view next to the item (50/50, at least 30% per side, labelled resize handle); on `< lg` it opens as a full-screen `Sheet` with the item pinned at the top, at most 30% high and collapsible

**Given** a text Document
**When** a page is opened
**Then** the segment text from `document_pages` is shown in a `ScrollArea`, with `lang` from `detected_language`

**Given** the source view
**When** it is open
**Then** the header shows "Side N av M", "Forrige side" / "Neste side", "Vis som tekst" (shows the `document_pages` text, FR7), "Åpne i ny fane" (PDF only) and "Lukk"; there is no text highlighting (FR18)
**And** `Esc` closes the view, `←`/`→` work only while focus is in the header, focus moves to the heading on open and back to the chip on close, the canvas is `aria-hidden`, and zoom is never disabled (UX-DR7)
**And** while the page loads, a `Skeleton` is shown. If it fails to load, the view shows "Vi fikk ikke vist siden." with "Prøv igjen" and "Vis som tekst"

## Epic 3: Øving med flashcards og quiz

A student can run a Review Session for a Document, mark each card, and have missed cards come back. They can take a Quiz with instant multiple-choice scoring and AI feedback on short answers, see their score, and see their Weak Points.

### Story 3.1: Repetere flashcards for et dokument

As a student,
I want to go through a Document's flashcards and mark whether I knew each one,
So that I practice the cards I don't know yet more often.

**Acceptance Criteria:**

**Given** a Document with Flashcards
**When** the student starts a repetisjon
**Then** one card is shown at a time, front first, with the back revealed on request, and each side shows its verification badge (FR20, UX-DR3)

**Given** a revealed card
**When** the student marks it "Kunne den" or "Kunne den ikke"
**Then** the mark is saved in `flashcard_marks` (`flashcard_id` unique, `user_id`, `mark` `knew` | `did_not_know`, `marked_at`), written only by `features/review` (AD-11, FR21)
**And** a card marked "Kunne den ikke" comes back after no more than 5 other cards, until it is marked "Kunne den"; this ordering is client-side (FR21)

**Given** a new repetisjon
**When** it starts
**Then** the cards most recently marked "Kunne den ikke" come first (FR21)

**Given** a repetisjon in progress
**When** the student ends it
**Then** the marks made so far are saved (FR20)
**And** `flashcard_marks` follows AD-2, cascades from its flashcard, and is covered by the isolation tests

### Story 3.2: Ta quiz med flervalgsspørsmål

As a student,
I want to take a Document's quiz and get immediate feedback on each answer,
So that I find out what I know and learn from what I got wrong.

**Acceptance Criteria:**

**Given** a Document with Questions
**When** the student clicks "Ta quiz"
**Then** a `quiz_attempts` row is created (`course_id`, `document_id`, cascades per AD-9). The first question is shown under "Spørsmål N av M", with a `Skeleton` while it loads (FR22, UX-DR15)
**And** a multiple-choice question is a `RadioGroup` labelled by the question text. Keys `1`–`4` select an option only while focus is inside the group and no modifier key is held, and there is no global Enter handler (UX-DR13)
**And** an unverified question shows its "Ikke verifisert" badge before it is answered, while its reason is shown only in the feedback (UX-DR13)

**Given** a selected option
**When** the student clicks "Svar"
**Then** the server computes the verdict and inserts a `question_answers` row (`attempt_id`, `question_id`, `user_id`, `verdict`, `answered_at`). Only then are the correct option, the explanation and the source sent to the client (FR23, AD-9)
**And** while waiting, "Svar" is `aria-disabled` with "Sjekker …"; a failed submit shows the server message inline (`role="alert"`) and stores nothing (UX-DR15)

**Given** a verdict
**When** the feedback appears
**Then** AnswerFeedback replaces the RadioGroup and shows, in order: "Riktig" or "Feil" as an icon with text (no green or red), the options marked "✓ Riktig svar" and "Ditt svar", the explanation, the unverified reason if there is one, and a SourceChip. Focus moves to the verdict heading, and "Neste" follows in the tab order (FR23, UX-DR14)
**And** a wrong answer is a Weak Point immediately. This story creates the `weak_points` view (`security_invoker = true`): a Weak Point is a question whose latest answer is not `correct`, and the view is the only source of Weak Points, with no stored list (FR23, AD-9)

**Given** the last question
**When** it is answered
**Then** the attempt stores `score` (`numeric(5,1)`), `total` and `weak_point_count_after`, and the score screen shows, for example, "8,5 av 12" with "Tilbake til kurset" (FR22, AD-9)

**Given** a student who leaves mid-quiz
**When** they come back
**Then** the answers already given are saved and count toward Weak Points, and "Ta quiz" starts a new attempt (FR22)
**And** the isolation tests cover `quiz_attempts` and `question_answers`

### Story 3.3: Kortsvar med tilbakemelding fra AI

As a student,
I want to write short answers and get feedback on what I missed,
So that I can practice explaining concepts in my own words.

**Acceptance Criteria:**

**Given** a short-answer question
**When** it is shown
**Then** it has a `Textarea` with a `Label`, and `Ctrl+Enter` submits it (UX-DR13)

**Given** a submitted short answer
**When** `lib/ai` evaluates it against the model answer and the source text
**Then** the verdict is `correct`, `partly_correct` or `incorrect`, with short feedback in the Document's Output Language and the Source Reference, returned within 10 s (FR24)
**And** "Delvis riktig" counts as half a point, and both `partly_correct` and `incorrect` make the question a Weak Point (FR22, FR24)
**And** while waiting, "Svar" shows "Vurderer svaret ditt …" and the `Textarea` is `readOnly`; after 10 s the line "Dette tar litt lenger tid enn vanlig." appears (UX-DR15)

**Given** an evaluation that fails
**When** the error returns
**Then** nothing is stored (AD-9). The server message is shown inline, the answer is kept, and both "Svar" (to retry) and "Hopp over" are offered (UX-DR15)

**Given** a student who has used 200 feedback calls this Europe/Oslo day
**When** they submit a short answer
**Then** the server refuses with a Norwegian message that names the limit. Short-answer "Svar" stays `aria-disabled` for the session, and "Hopp over" is offered; multiple choice is not affected (AD-7, UX-DR17)

**Given** "Hopp over"
**When** the student uses it
**Then** no `question_answers` row is written, the question is left out of `total`, and it does not become a Weak Point (AD-9)

### Story 3.4: Se svake punkter i kurset

As a student,
I want to see which questions I currently get wrong, per Course,
So that I know what to spend my study time on.

**Acceptance Criteria:**

**Given** the Course page
**When** the student opens it
**Then** it shows the current Weak Point count, and the list grouped by Document; each Weak Point links to its Question and its SourceChip shows the Document name before the page (FR26, UX-DR5)

**Given** a Weak Point question
**When** it is later answered correctly
**Then** it disappears from the list and the count drops (FR26)

**Given** the Tier 1 core loop
**When** the Playwright end-to-end test runs against dev, with Claude mocked
**Then** register → upload → generate → quiz → Weak Points passes, and the result is recorded as PD-2 QA evidence (AD-15, NFR12)
**And** the isolation tests cover the `weak_points` view

## Epic 4: Rett og rydd i materiellet

A student can edit or delete any single item. Edited items are marked and keep their sources, and deleted Questions disappear from Quizzes and from Weak Points. This epic completes Tier 1.

### Story 4.1: Redigere studiemateriell

As a student,
I want to correct any summary point, key concept, flashcard or question,
So that my material is right even when the AI got something wrong.

**Acceptance Criteria:**

**Given** any item (Summary point, Key Concept, Flashcard or Question)
**When** the student clicks "Rediger"
**Then** a `Dialog` opens with the item's text fields, plus "Lagre" and "Avbryt". For a Question, the fields include the question text, the options, the correct option and the explanation, or the model answer (FR28, UX-DR16)

**Given** an edited item
**When** "Lagre" succeeds
**Then** a `features/material` Server Action sets `edited_by_user = true` without changing `source_pages` or `verification_status` (AD-11), and the card shows "Redigert av deg" in `text-xs` muted next to the badge (FR28)
**And** if saving fails, the server message is shown inline in the dialog and the text is kept

**Given** an item edited while it was still `pending`
**When** its job has ended without grounding it
**Then** the badge shows "Ikke sjekket", with the muted line "Redigert før sjekken ble ferdig." (UX-DR3)
**And** a test confirms that the grounding step does not overwrite an item edited after it was read (AD-8)

### Story 4.2: Slette enkeltelementer

As a student,
I want to delete single items I don't want,
So that my material contains only what is useful to me.

**Acceptance Criteria:**

**Given** any item
**When** the student chooses "Slett" and confirms in an `AlertDialog`
**Then** only that row is deleted, by a `features/material` Server Action (FR29)

**Given** a deleted Question
**When** the student later takes a quiz or opens the Weak Points list
**Then** the question does not appear in either, because its answers are removed by `on delete cascade` and the `weak_points` view no longer returns it (FR29, AD-10)

**Given** a deleted Flashcard
**When** a repetisjon starts
**Then** the card is not included, and its `flashcard_marks` row is gone (AD-10)

## Epic 5: Fremgang over tid og regenerering

A student can regenerate one kind of material, with a warning before their edits are overwritten. They can take a quiz built only from their Weak Points, see attempt history and the Weak Point trend, and review a whole Course's flashcards. The app works at phone width. This epic is Tier 2, built in PRD order.

### Story 5.1: Regenerere én type materiell

As a student,
I want to regenerate the summaries, key concepts, flashcards or quiz for a Document,
So that I can get a better version or a different detail level without uploading again.

**Acceptance Criteria:**

**Given** a Document with Study Material
**When** the student chooses to regenerate one kind and confirms
**Then** `startGeneration` creates a regeneration job with the steps `[kind, grounding]`, and the progress list shows only those two steps (FR16, AD-6, UX-DR11)
**And** the student may change the Detail Level. The Output Language can be changed only by regenerating all four kinds (AD-6)

**Given** the chosen kind has items with `edited_by_user = true`
**When** the student starts the regeneration
**Then** an `AlertDialog` says "Du har redigert N elementer som blir erstattet. Fortsette?", and the job starts only with the confirmation flag (FR16, AD-11)
**And** if an item is edited after the job was created, the step fails and asks the student to confirm again, and "Prøv igjen" retries with the confirmation flag

**Given** a completed regeneration
**When** the student views the Document
**Then** only the chosen kind has been replaced, through `replace_material` (FR16)
**And** regenerating Flashcards resets their marks. Regenerating the Quiz removes the replaced Questions' Weak Points (through cascade and the view) and keeps past `quiz_attempts` scores (FR16, AD-9, AD-11)

### Story 5.2: Quiz med bare svake punkter

As a student,
I want a quiz with only the questions I currently get wrong in a Course,
So that I practice exactly where I'm weak.

**Acceptance Criteria:**

**Given** a Course with Weak Points
**When** the student clicks "Øv på svake punkter"
**Then** a quiz starts with every current Weak Point in the Course in random order, and a `quiz_attempts` row with `document_id` null (FR27, AD-9)
**And** each SourceChip shows the Document name before the page, because the questions come from several Documents (UX-DR5)

**Given** a Course with no Weak Points
**When** the Course page is shown
**Then** "Øv på svake punkter" is `aria-disabled`, with "Ingen svake punkter akkurat nå. Bra jobba!" next to it (FR27, UX-DR15)

### Story 5.3: Quizhistorikk og utvikling i svake punkter

As a student,
I want to see my past quiz attempts and how my Weak Points change,
So that I can see that I'm making progress.

**Acceptance Criteria:**

**Given** a Course with Quiz Attempts
**When** the student opens the Course page
**Then** past attempts are listed newest first with date (`nb-NO`) and score (FR25)

**Given** a finished attempt
**When** the score screen is shown
**Then** it shows the Weak Point change since the previous attempt, computed from the previous attempt's `weak_point_count_after` for the Course (for example "Svake punkter: 7 → 3"), together with "Øv på svake punkter" (FR25, UX-DR15)
**And** the Course page shows the same trend

### Story 5.4: Repetisjon for et helt kurs

As a student,
I want to review all flashcards in a Course in one session,
So that I can study across all my Documents before the exam.

**Acceptance Criteria:**

**Given** a Course with Flashcards in several Documents
**When** the student starts a course-wide repetisjon
**Then** it works like the per-Document session (Story 3.1), with the same marking and repeat rules, across all the Course's cards (FR20, FR21)
**And** each card's SourceChip shows the Document name before the page (UX-DR5)

### Story 5.5: Fungerer på mobilbredde

As a student,
I want the whole app to work on my phone,
So that I can study wherever I am.

**Acceptance Criteria:**

**Given** a phone-width screen (360 px)
**When** the student uses courses, upload, generation progress, material lists, repetisjon, quiz and Weak Points
**Then** every screen is usable, with no horizontal scrolling and zoom never disabled (NFR5)
**And** the source view opens as a full-screen `Sheet` with the pinned item, as Story 2.6 specified (UX-DR6)

**Given** current Chrome, Edge, Firefox and Safari on desktop, and Safari on iOS and Chrome on Android
**When** the Tier 1 flow and the source view are tried
**Then** they work, including react-pdf page rendering on iOS Safari and Android Chrome, which the UX spec marks as an assumption to verify (NFR5)
**And** the Playwright suite also runs the core flow in a mobile viewport

## Epic 6: Spør dokumentet

A student can ask free-form questions about one Document, including follow-ups. Answers come only from that Document, with sources and a grounding check, and the session is not saved. Tier 2, built last.

### Story 6.1: Stille spørsmål om et dokument

As a student,
I want to ask my own questions about a Document and get answers with sources,
So that I can understand the material without guessing what the AI made up.

**Acceptance Criteria:**

**Given** this story starts
**When** the open item from the UX spec is resolved
**Then** the PRD's FR-31 wording is updated with the product owner, so that an Answer saying the information is not in the Document may have no Source Reference (UX-DR20)

**Given** a Document with status `ready` and an acknowledged Processing Notice
**When** the student opens "Spør dokumentet" and asks a question
**Then** `lib/ai` sends the full page-tagged text from `document_pages` (marked for prompt caching) plus the question, and the Answer comes in the Document's Output Language within 15 s. While waiting, the screen shows "Leter i dokumentet …" (FR30, AD-12, UX-DR20)
**And** there is no vector store, embedding or retrieval layer, and no Q&A table. Only an `ai_calls` row with `kind = 'qa'` is written (AD-12)

**Given** an Answer
**When** it is shown
**Then** it has passed `groundItems()` and shows only "Verifisert" or "Ikke verifisert" (never "Sjekkes"), with a SourceChip whose pages open the source view (FR31, UX-DR3, UX-DR5)
**And** an unverified Answer shows its reason (FR31, UX-DR4)

**Given** a question whose answer is not in the Document
**When** the model answers
**Then** it says so plainly in the Output Language and does not guess, and that Answer has no badge and no SourceChip (FR30, UX-DR20)

**Given** a student who has asked 50 questions this Europe/Oslo day
**When** they ask another
**Then** the server refuses with a Norwegian message that names the limit, and the input stays `aria-disabled` for the session (NFR10, UX-DR17)

### Story 6.2: Oppfølgingsspørsmål i samme økt

As a student,
I want to ask follow-up questions like "forklar det enklere",
So that I can dig deeper without starting over.

**Acceptance Criteria:**

**Given** a Q&A Session with earlier questions and Answers
**When** the student asks a follow-up
**Then** the session history held in client state is sent with the question, and the Answer builds on the previous one (FR32, AD-12)

**Given** a Q&A Session
**When** the student leaves the Document or reloads the page
**Then** a new, empty session starts, and nothing from the earlier session is stored (FR32)

**Given** the Playwright suite
**When** the Q&A flow runs with Claude mocked
**Then** asking a question, opening a source and asking a follow-up passes, and the result is added to the PD-2 evidence (AD-15, NFR12)

## Epic 7: Polering

A student can delete their own account in the UI. Accessibility goes beyond the basic floor, and cost telemetry becomes more detailed. This epic is Tier 3 and is cut first.

### Story 7.1: Slette kontoen min

As a student,
I want to delete my account and everything in it myself,
So that I'm in control of my data.

**Acceptance Criteria:**

**Given** a logged-in student
**When** they choose "Slett kontoen" and confirm in an `AlertDialog` by typing their email
**Then** `deleteAccount` in `features/account` first deletes all their Storage objects, then deletes the auth user with the admin client (`lib/supabase/admin.ts`), and the database cascade removes every row (FR4, AD-3, AD-10)

**Given** a deleted account
**When** someone tries to log in with that email
**Then** login fails, and none of the user's data can be retrieved (FR4)
**And** a test confirms that no rows or Storage objects remain for the deleted `user_id`

### Story 7.2: Bedre tilgjengelighet

As a student who uses a keyboard or a screen reader,
I want every screen to work well for me,
So that I can study on equal terms.

**Acceptance Criteria:**

**Given** every screen in the app
**When** an automated accessibility check (axe in Playwright) runs
**Then** there are no WCAG 2.1 AA violations (NFR6)

**Given** the core flows (upload, repetisjon, quiz, source view)
**When** they are tested by hand with a screen reader (NVDA or VoiceOver) and with keyboard only
**Then** the focus order, the announcements (one live region, quiz feedback via focus) and the labels work as the Accessibility Floor in EXPERIENCE.md describes, and any findings are fixed or recorded (UX-DR19)

### Story 7.3: Kostnads- og kvalitetsoversikt per generering

As the project owner,
I want a per-job overview of time, tokens, cost and flagged share,
So that I can document cost and quality in the portfolio and choose the right model.

**Acceptance Criteria:**

**Given** `ai_calls` and the job rows
**When** the overview is opened (a database view or a script; no content is logged)
**Then** each Generation Job shows its duration, token usage, estimated cost, failure reason if any, and share of unverified items (NFR8, FR19)

**Given** the overview
**When** the SM-2 manual review and the model choice in the architecture spine's Deferred section are done
**Then** the figures support the decision to keep Haiku 5.5 or switch to Sonnet 5.5, and they are recorded as PD-2 and PD-3 material (NFR12)
