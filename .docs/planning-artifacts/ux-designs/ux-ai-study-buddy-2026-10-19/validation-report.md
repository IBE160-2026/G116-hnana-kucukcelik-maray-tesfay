# Validation Report — AI Study Buddy

- **DESIGN.md:** .docs/planning-artifacts/ux-designs/ux-ai-study-buddy-2026-10-19/DESIGN.md
- **EXPERIENCE.md:** .docs/planning-artifacts/ux-designs/ux-ai-study-buddy-2026-10-19/EXPERIENCE.md
- **Run at:** 2026-10-22T12:00:00+02:00

## Overall verdict

Adequate. The verification layer is a clean, source-extractable contract. The three states map 1:1 to `verification_status`, every color token has a hex value and a dark pair, all text combinations pass AA, and the architecture references (AD-2/5/9/11, FR-8/18, NFR-5/6) resolve. The one gap a consumer will trip over is quiz answer feedback: the quiz is an in-scope screen, but it has no visual or behavioral spec for correct / partly correct / incorrect, and the "green only for Verifisert" rule rules out the obvious default. The other gaps are mid-sized: the Document card and the edit affordance are used but never specified, and the quiz and upload states are incomplete.

The two extra lenses shift the picture toward "needs fixes before build". The consistency lens against the PRD and architecture spine found 0 critical / 3 high / 9 medium / 9 low: the source-view decision contradicted AD-5, live badge updates hung on a deferred Realtime-or-polling choice, and an item edited while pending would show "Sjekkes" forever. The accessibility lens found 1 critical / 3 high / 9 medium / 10 low: badge text contrast passes AA in both modes, but the light-mode unverified border (#FCD34D on white, 1.44:1) fails the 3:1 non-text target, and the global 1–4 quiz shortcuts fail WCAG 2.1.4. Across all three lenses: 1 critical / 7 high / 26 medium / 34 low.

## Resolution status

**Resolution status (2026-10-22).** All findings below were triaged after the review. This report records the findings as raised; the status here reflects what has since been done.

User decisions:

- pdf.js (react-pdf 11.0.0) renders the source view on every breakpoint; AD-5 amended in the architecture spine.
- "Ikke sjekket" badge for items edited before grounding finished.
- "Hopp over" for short answers when evaluation fails or the daily cap is hit; skipped questions are excluded from the total.
- The unverified reason is shown only with quiz feedback, not before answering.
- "Vis som tekst" toggle in the source view (FR-7).
- AD-9 amended: `score numeric(5,1)`.

All other critical, high and medium findings, and most lows, were fixed directly in DESIGN.md and EXPERIENCE.md.

Still open:

- Q&A not-found Answer vs FR-31 wording — deferred until Q&A is built.
- Processing Notice text — pending the spine's Deferred item.
- Quiz resume — assumed not in v1.
- Mockups — not yet produced.

## Category verdicts

1. **Flow coverage** — adequate
2. **Token completeness** — adequate
3. **Component coverage** — thin
4. **State coverage** — adequate
5. **Visual reference coverage** — adequate
6. **Bloat & overspecification** — strong
7. **Inheritance discipline** — adequate
8. **Shape fit** — strong

Extra reviewers: **Consistency vs PRD + spine** — mostly consistent, fixes needed before build; **Accessibility** — pass with changes.

## Findings by severity

Totals: 1 critical / 7 high / 26 medium / 34 low (rubric 0 critical / 1 high / 8 medium / 15 low; consistency 0 critical / 3 high / 9 medium / 9 low; accessibility 1 critical / 3 high / 9 medium / 10 low).

### Critical (1)

- **[Accessibility]** — Global single-key quiz shortcuts 1–4 fail WCAG 2.1.4 (§ EXPERIENCE.md Interaction Primitives)
  Unmodified character-key shortcuts with no off switch and no focus scoping. They clash with speech input ("press 2") and screen readers in focus mode, and fire while typing digits into the short-answer `Textarea` unless guarded.
  Fix: Scope the handler to the quiz question region (`onKeyDown` on the `RadioGroup`/container, not `window`); ignore `input`, `textarea`, `[contenteditable]` targets and any `ctrlKey`/`metaKey`/`altKey` event. Write the scoping rule into the spec.

### High (7)

- **[Component coverage]** — Quiz answer feedback has no row in either spine (§ EXPERIENCE.md Component Patterns "Quiz question"; DESIGN.md Components)
  Verdict (correct / partly correct / incorrect), correct option, explanation and source chip sit on an in-scope screen, and DESIGN.md reserves green for "Verifisert" ("never used for buttons, success toasts or decoration"). A developer has no sanctioned way to style "Riktig" / "Feil" and will likely reach for green/red, breaking the reservation or blurring verdict with verification.
  Fix: Add an "Answer feedback" row to both files: verdict as icon + text (lucide Check / CircleDot / X + "Riktig" / "Delvis riktig" / "Feil") in `foreground` on `muted`, no emerald, `destructive` only if explicitly allowed. Layout order: verdict → correct option → explanation → source chip.

- **[Consistency]** — Rendering the original PDF page contradicts AD-5's single-text-source rule (§ EXPERIENCE Component Patterns "Source view", Responsive, Accessibility; Spine AD-5, Stack)
  AD-5's Prevents line names "source view … reading the document differently" and says "Nothing parses the original file again". pdf.js is also missing from the Stack table, and pdf.js on `< lg` plus the fallback on `≥ lg` make it a dependency on every breakpoint.
  Fix: (User decides.) Amend AD-5: the source view may display the stored PDF, while all text still comes from `document_pages`; add a pinned `pdfjs-dist` version to the Stack with a note on Next.js worker setup, matched to unpdf's bundled pdf.js so page numbering stays identical.

- **[Consistency]** — "Updates without reload" depends on a deferred Realtime-or-polling decision (§ EXPERIENCE State "Item checking", "Generation progress", aria-live; Spine AD-6, AD-13, Deferred)
  The badge change comes from the material rows' `verification_status`, but AD-6 says the UI reads progress only from the job row, and AD-13 adds only `generation_jobs` to the Realtime publication.
  Fix: Watch the job row (`steps_done`, `status`); when `grounding` appears in `steps_done` or status becomes `completed`, refetch that Document's material once (which also triggers the batch announcement). Record the Realtime-or-polling decision before FR-15 is built.

- **[Consistency]** — An item edited while still pending stays "Sjekkes" forever (§ EXPERIENCE Component "Verification badge", "Edited marker", Flow 1 step 5; Spine AD-8, AD-11)
  AD-8 grounding writes a verdict only if the row has not been edited since read, and AD-11 says an edit never changes `verification_status`. The permanent "Vi sjekker om dette står i kilden" tooltip breaks the Voice honesty rule.
  Fix: (User decides.) When `pending` and the job is `completed`/`failed`, show a neutral "Ikke sjekket" ("Redigert før sjekken ble ferdig"). Or block editing while pending (conflicts with "never blocks").

- **[Accessibility]** — `<html lang>` is not specified (§ EXPERIENCE.md Foundation)
  The `with-supabase` starter ships `<html lang="en">`, so the Norwegian UI is read with English pronunciation everywhere (WCAG 3.1.1).
  Fix: Add `<html lang="nb">` to Foundation (one-line change in `app/layout.tsx`).

- **[Accessibility]** — English Study Material has no language markup (§ EXPERIENCE.md Foundation; Source view)
  Summaries, flashcards, questions, `unverified_reason` and Answers can be English and would be read with Norwegian phonetics (WCAG 3.1.2). Source text is in the source language, which can differ from the Output Language.
  Fix: Put `lang={outputLanguage === 'en' ? 'en' : 'nb'}` on every generated item and Answer container; store/detect a `source_language` per Document for source text, or note it as a known gap. Fixed UI strings keep `nb`.

- **[Accessibility]** — `Enter` shortcut collides with native button activation and focus move (§ EXPERIENCE.md Interaction Primitives, Accessibility Floor)
  With focus on "Svar", one press triggers both the click and the global handler, which can submit and skip past feedback; a screen-reader user can be moved on before hearing feedback (WCAG 3.2.2 / 2.4.3).
  Fix: Drop the global `Enter` handler and rely on real buttons; focus the feedback heading, then Tab to "Neste". Keep `Ctrl+Enter` in the `Textarea`.

### Medium (26)

- **[Flow coverage]** — Flow 3 is tagged UJ-3 but does not act it out (§ EXPERIENCE.md Key Flows, Flow 3)
  UJ-3 is a weak-points quiz started from the course overview, and its payoff is the count dropping (7 → 3). Flow 3 is a document quiz whose climax shows the count rising ("Svake punkter: 0 → 4").
  Fix: Add a short Flow 4 (or a variant paragraph): Course page → "Øv på svake punkter" → weak-points quiz → "Svake punkter: 7 → 3". Or retag Flow 3 as UJ-1 only.

- **[Flow coverage]** — Flow 2's climax depends on an unspecified "Rediger" affordance (§ EXPERIENCE.md Flow 2 step 4; Component Patterns)
  Nothing says where the edit button sits, whether editing is inline or in a Dialog, how cancel works, or what a failed save looks like. Component Patterns has only "Edited marker".
  Fix: Add an "Item edit" row to Component Patterns (placement, inline vs Dialog, save/cancel, failure toast), or state that edit UI is out of scope and uses a plain shadcn Dialog form.

- **[Token completeness]** — Component tokens bind only the light tokens (§ DESIGN.md frontmatter components.badge-verified, badge-unverified; Colors)
  Dark-mode binding depends on one prose sentence ("Dark mode uses the `-dark` variants"). A consumer generating CSS variables from frontmatter alone would ship light-only badges.
  Fix: Add explicit dark bindings per component (e.g. `foreground-dark: '{colors.status-verified-dark}'`), or one explicit mapping line in Colors that names each light → dark pair.

- **[Component coverage]** — Document card is used but never specified (§ EXPERIENCE.md Flow 1 steps 3–4; State Patterns "Scanned PDF", "Extraction failed")
  Four statuses ("Leser filen …", "Klar", "Kan ikke leses", "Noe gikk galt…") and their actions appear, but there is no row in either file.
  Fix: Add a Document card row: status → label → available actions → badge style (shadcn Badge variant).

- **[Component coverage]** — Dropzone, Generation progress, Quiz question and Edited marker lack a visual spec (§ DESIGN.md Components)
  They have behavioral rows only. The dropzone has no shadcn equivalent, so idle / drag-over / disabled-until-notice appearance is undefined.
  Fix: Add one line each: dropzone = dashed `border` Card, `muted` on drag-over; progress = vertical step list with lucide Circle / Loader2 / Check; edited marker = `text-xs text-muted-foreground`.

- **[State coverage]** — Multiple-choice submit has no loading or failure state (§ EXPERIENCE.md State Patterns, "Short-answer evaluation running/failed")
  AD-9 computes the verdict on the server and sends the correct option only after submit, so MC submit is a round-trip too, but loading/failure states exist only for short answers.
  Fix: Generalize to "Answer submitting" and "Answer submit failed" for both question types; keep the short-answer copy as the AI-specific case.

- **[State coverage]** — Quiz cold-load, empty and resume states are missing (§ EXPERIENCE.md IA "Quiz"; State Patterns)
  Nothing covers loading the quiz, opening "Øv på svake punkter" with zero Weak Points, or returning to a half-finished quiz (FR-22 saves each answer as given).
  Fix: Add three rows: quiz loading (Skeleton), no Weak Points (button disabled or an empty message in du-voice), and leaving mid-quiz (what is kept and where the user resumes).

- **[State coverage]** — Upload in transit is not covered (§ EXPERIENCE.md State Patterns, Upload rows)
  No state for bytes uploading to Storage or for a Storage/network failure; "Leser filen …" appears only in Flow 1.
  Fix: Add "Uploading" (per-file Progress) and "Upload failed" (message + "Prøv igjen") rows, and promote "Leser filen …" to a state row.

- **[Consistency]** — Feedback cap or failed evaluation can stall a quiz (§ EXPERIENCE Component "Quiz question", State "Daily cap reached", "Short-answer evaluation failed"; Spine AD-7, AD-9; PRD FR-22)
  "Neste" is enabled only after feedback and the cap disables "Svar", so a short-answer question leaves the user with no way forward.
  Fix: Add "Hopp over" for short-answer questions when evaluation is unavailable; no `question_answers` row is written. Define how a skipped question counts in `total`.

- **[Consistency]** — Daily-cap message is UX-authored and pre-disables, but caps are server-side (§ EXPERIENCE State "Daily cap reached", Voice; Spine AD-7, Conventions "Action results")
  There is no read API for remaining quota, conventions say the UI shows the server's `error` string as is, and the three caps differ (20 jobs, 50 Q&A, 200 feedback).
  Fix: Have the server return the text as the refused action's `error` and disable the button for the rest of the session after that refusal, or add a small `ai_calls` read query. Name which limit was hit ("Grensen er 50 spørsmål per dag").

- **[Consistency]** — Showing the unverified reason before answering can leak the answer (§ EXPERIENCE State "Unverified question in a quiz", Flow 3 step 1; Spine AD-9)
  `unverified_reason` is free text (e.g. "teksten på side 18 sier X, ikke Y"), and AD-9 says correct options reach the client only after submission.
  Fix: Keep the badge before answering but show the reason with the feedback, or require that question reasons never quote option or model-answer content (prompt rule + test).

- **[Consistency]** — Generation progress always shows five steps (§ EXPERIENCE Component "Generation progress"; Spine AD-6 "Regeneration")
  A regeneration job has the steps `[kind, grounding]`.
  Fix: Render the steps from the job's own step list, not a fixed list of five.

- **[Consistency]** — Stale jobs show "pågår" indefinitely (§ EXPERIENCE State "Job running" / "Job failed"; Spine AD-6 "Stale jobs")
  A `running` job with `heartbeat_at` older than 6 minutes counts as failed, but the row still says `running` until marked.
  Fix: The job-status read treats a stale `running` job as `failed` ("tidsgrense – prøv igjen") and shows "Prøv igjen".

- **[Consistency]** — Regeneration conflicts with user edits; "Prøv igjen" would fail again (§ EXPERIENCE State "Job failed"; Spine AD-11; PRD FR-16)
  AD-11 says the step fails and asks the user to confirm again, but the UX offers only "Prøv igjen" without the confirmation flag.
  Fix: Add a failure variant with an `AlertDialog` ("Du har redigert N elementer som blir erstattet. Fortsette?") that retries with the flag. Can ship with FR-16 (Tier 2).

- **[Consistency]** — Source chip shows only pages in multi-Document contexts (§ DESIGN + EXPERIENCE Components "Source chip"; PRD §3, FR-17, FR-26, UJ-2)
  A Source Reference is Document + Page; course-level Review Sessions and weak-points quizzes mix Documents, so "Kilde: s. 12" is ambiguous.
  Fix: In multi-Document contexts the chip reads "Kilde: {dokumentnavn}, s. 12"; the page-only label stays on single-Document screens.

- **[Consistency]** — FR-7's "extracted text alongside page N" has no UI for PDFs (§ EXPERIENCE Component "Source view"; PRD FR-7)
  Since the 2026-10-22 decision, PDFs show only the rendered page.
  Fix: (User decides.) Add a "Vis tekst" toggle that shows `document_pages.text`, or reword FR-7 so it is checked by test only.

- **[Consistency]** — Q&A "not in the Document" Answer is not specified (§ EXPERIENCE Voice table; PRD FR-30, FR-31; Spine AD-12, AD-8)
  FR-31/AD-12 require every Answer to carry `source_pages` and pass `groundItems()`, but a not-found Answer has no supporting page. The example string is Norwegian, while Answers use the Document's `output_language`.
  Fix: Define a "not found" Answer variant with no source chip and no (or a neutral) badge, generated in the Output Language. Flag FR-31's "at least one Source Reference" wording for a PRD tweak.

- **[Accessibility]** — Unverified left border fails non-text contrast in light mode (§ DESIGN.md frontmatter status-unverified-border; Components "Unverified reason")
  #FCD34D on #FFFFFF = 1.44:1. Not a strict 1.4.11 failure (text carries the state), but the stated purpose ("easy to spot when scrolling") fails for low-vision users.
  Fix: Use amber-600 #D97706 (3.19:1) or amber-700 #B45309 (5.02:1) with `border-l-4`; the badge's own border can stay amber-300.

- **[Accessibility]** — Badge accessible name set via `aria-label` on a non-interactive element (§ EXPERIENCE.md Accessibility Floor, bullet 1)
  shadcn `Badge` has no role; several screen readers skip `aria-label` on generic elements, and in lists the reason would be read twice (WCAG 4.1.2 / 1.3.1).
  Fix: Keep the badge as visible text, mark the icon `aria-hidden`, let the visible reason line give detail; use `sr-only` text if needed. No `aria-label` on the badge.

- **[Accessibility]** — Quiz feedback is both announced via aria-live and focused (§ EXPERIENCE.md Accessibility Floor, bullet 3)
  Screen readers will read it twice, or one announcement cuts off the other (WCAG 4.1.3).
  Fix: Move focus to a feedback heading (`tabIndex={-1}`) with no live region; keep `aria-live` only for messages without a focus change.

- **[Accessibility]** — Multiple-choice feedback may be shown by colour alone (§ EXPERIENCE.md Key Flows, Flow 3 step 2)
  The spec does not say how the correct option is marked; a green/red tint alone fails WCAG 1.4.1.
  Fix: Mark options with text + icon ("✓ Riktig svar" / "Ditt svar", `CheckCircle2`/`XCircle`, foreground colour, not verification green). Lock the `RadioGroup` with `aria-disabled`/readOnly behaviour.

- **[Accessibility]** — Desktop split view has no visible close control (§ EXPERIENCE.md Interaction Primitives)
  Only `Esc` is specified; the browser PDF viewer swallows `Esc` and arrows inside the `iframe`, and mouse users have no close control (WCAG 2.1.1 / 2.4.3).
  Fix: Add "Lukk" to the panel header on every breakpoint; use "Forrige side" / "Neste side" buttons as primary navigation; bind arrows only when focus is in the panel header.

- **[Accessibility]** — Upload dropzone and its errors are not accessible by default (§ EXPERIENCE.md Component Patterns "Upload dropzone"; State "Rejected file")
  Drop zones are often a `div` with `onDrop`, and async errors must be announced (WCAG 2.1.1, 1.3.1, 3.3.1, 4.1.3).
  Fix: Visible "Velg filer" `<Button>` triggering a labelled `<input type="file" multiple>`; drop area as pointer enhancement; per-file errors in a `role="status"` list linked via `aria-describedby`; visible reason while disabled before "Jeg forstår".

- **[Accessibility]** — Spinner and lock states can drop focus (§ EXPERIENCE.md State "Short-answer evaluation running")
  `disabled` on the focused "Svar" button sends focus to `<body>`, and a disabled `Textarea` cannot be read (WCAG 2.4.3).
  Fix: Use `aria-disabled="true"` and ignore clicks while pending, `aria-busy` on the question region, `readOnly` Textarea; keep "Vurderer svaret ditt …" inside the button.

- **[Accessibility]** — A transient toast is the only error channel (§ EXPERIENCE.md State "Short-answer evaluation failed", Flow 3 failure)
  Sonner toasts auto-dismiss after about 4 s; slow readers and magnifier users may miss the only explanation (WCAG 2.2.1 advisory, 3.3.1).
  Fix: Also show the server message inline under "Svar" (`role="alert"`); if a toast is kept, use `duration: Infinity` for errors.

- **[Accessibility]** — Mobile Sheet at 320 px can be filled by the pinned item (§ EXPERIENCE.md Responsive "< lg"; Source view)
  A long flashcard answer at 200 % text size can leave no room for the page (WCAG 1.4.10 / 1.4.4).
  Fix: Cap the pinned item at `max-h-[30vh]` with its own scroll, or make it collapsible; never set `maximum-scale=1` / `user-scalable=no`.

### Low (34)

- **[Flow coverage]** — Flow 2's "Failure" line describes the mobile variant, not a failure (§ EXPERIENCE.md Flow 2)
  The real failure (the source page does not load) exists only in State Patterns.
  Fix: Relabel it "Variant (phone)" and add a one-line failure that points to the "Source page fails to load" state.

- **[Token completeness]** — AA claim asserted without numbers (§ DESIGN.md Colors)
  The contrast claim is not backed by recorded ratios.
  Fix: Record the computed ratios next to each pair.

- **[Token completeness]** — `typography:`, `rounded:` and `spacing:` parse as null (§ DESIGN.md frontmatter)
  The keys hold only comments; spec-strict linters may reject null maps.
  Fix: Drop the keys, or use `{ note: 'inherited from shadcn starter' }` per the spec's platform-convention pattern.

- **[Token completeness]** — Unverified left border is 1.44:1 and the spec does not say it is decorative (§ DESIGN.md Components, Unverified reason)
  `#FCD34D` on a white card is below the 3:1 non-text target. Acceptable because the badge and its text carry the meaning, but unstated.
  Fix: Add "decorative, redundant cue; not relied on for status" so nobody "fixes" it later.

- **[Token completeness]** — Unverified reason and Source view panel have no `components` entry (§ DESIGN.md frontmatter)
  Their visual specs exist only in prose.
  Fix: Add `unverified-reason` (text color plus border token) so the left-border token is machine-bound.

- **[Component coverage]** — Name drift: "Source view panel" vs "Source view" (§ DESIGN.md Components; EXPERIENCE.md Component Patterns, State Patterns, IA)
  The same component has two names across the spines.
  Fix: Use one name in both files.

- **[Component coverage]** — `ScrollArea` missing from the shadcn list; tooltip has no touch path (§ DESIGN.md Components)
  `ScrollArea` is used in the Source view panel spec but not listed. The badge tooltip is hover/focus only (acceptable, as the information is non-essential).
  Fix: Add ScrollArea to the list, and note that the tooltip is skipped on touch.

- **[State coverage]** — Generation queued, completed and already-running states are missing (§ EXPERIENCE.md State Patterns)
  `queued` (FR-15, AD-6), the completed state ("Ferdig! Du har … klare.", Flow 1 only) and the AD-6 one-job-per-Document case are not listed.
  Fix: Add rows, or fold them into the Generation progress row.

- **[State coverage]** — Q&A Answer badge states and the not-found Answer are undefined (§ EXPERIENCE.md IA note, Component Patterns)
  Answers are grounded before they are shown (AD-12), so "Sjekkes" never applies. "Det står ikke i dokumentet." has no defined badge or chip behavior, although FR-31 requires a Source Reference on every Answer.
  Fix: Add one sentence: Answers show only the final states, and the not-found Answer shows no badge or chip (or state what it shows).

- **[State coverage]** — Offline / lost connection is not addressed (§ EXPERIENCE.md State Patterns)
  Acceptable for this scope, but unstated.
  Fix: One line: "Network errors use the standard toast; no offline mode in v1."

- **[Visual reference coverage]** — No "spine wins on conflict" statement (§ EXPERIENCE.md IA)
  Harmless with no visuals, but required once mocks arrive at finalize.
  Fix: Add `→ Composition reference: mockups/… Spine wins on conflict.` under EXPERIENCE.md IA at finalize.

- **[Bloat & overspecification]** — Source view row restates architecture implementation (§ EXPERIENCE.md Component Patterns, "Source view")
  Signed URL lifetime, user-session client and storage policy are already owned by AD-2/AD-5.
  Fix: Cut it to "File fetched per AD-2/AD-5" and keep only UX-visible behavior (embed vs pdf.js, header, navigation).

- **[Inheritance discipline]** — Example numbers disagree (§ EXPERIENCE.md Flow 3 step 4; State Patterns)
  Flow 3 has "Svake punkter: 0 → 4", State Patterns "Quiz finished" has "7 → 3", and PRD UJ-3 has "seven to three".
  Fix: Use 7 → 3 in the weak-points flow and keep the document-quiz example separate.

- **[Inheritance discipline]** — "Daily cap reached" names quiz feedback generically (§ EXPERIENCE.md State Patterns)
  AD-7 caps only AI feedback calls (short answer, 200/day); multiple-choice scoring is not capped.
  Fix: Write "short-answer feedback"; the cap state then disables only "Svar" on short-answer questions.

- **[Shape fit]** — Inspiration & Anti-patterns omitted; EXPERIENCE.md lacks `description` (§ EXPERIENCE.md frontmatter)
  Defensible: the memlog records no reference products, and the PRD's "NotebookLM-style" applies to out-of-scope Q&A.
  Fix: Optionally add a one-line `description`, and a note that Inspiration was skipped under the Fast path.

- **[Consistency]** — Quiz-finish screen depends on Tier 2 features (§ EXPERIENCE State "Quiz finished", IA Quiz; PRD §9.3, FR-25, FR-27)
  The weak-point delta and "Øv på svake punkter" are Tier 2; FR-27 also requires the action unavailable at 0 Weak Points.
  Fix: Add the Tier 1 version (score + "Tilbake til kurset"), hide/disable the button at 0, and define the "before" number as the previous attempt's `weak_point_count_after`.

- **[Consistency]** — "8,5 av 12" needs a non-integer score column (§ EXPERIENCE "Quiz finished"; PRD FR-22; Spine AD-9)
  AD-9 does not give the column type; an `int` column would silently break half-point scoring.
  Fix: Migration note: `score numeric(5,1)`, or store `score_halves int`.

- **[Consistency]** — No explicit status → UI label mapping (§ EXPERIENCE State Patterns, Flow 1; Spine AD-5, AD-6)
  `queued` has no label and step states are derived from `steps_done`.
  Fix: Add a small table: `extracting`→"Leser filen …", `ready`→"Klar", `unsupported_scanned`→"Kan ikke leses", `extraction_failed`→"Noe gikk galt …"; job `queued`→"I kø", `running`→per-step, `completed`→"Ferdig!", `failed`→reason.

- **[Consistency]** — Q&A Answers are never pending (§ EXPERIENCE IA badge list, State "Item checking"; Spine AD-8)
  Answers pass `groundItems()` before display, so "all three states" and "Item checking … Everywhere" should not apply.
  Fix: Answers show only Verifisert / Ikke verifisert, with a separate "Leter i dokumentet …" loading state.

- **[Consistency]** — Native PDF embed failure cannot be detected on desktop (§ EXPERIENCE State "Source page fails to load", Component "Source view")
  A cross-origin iframe/embed gives no failure signal, and desktop Safari's `#page=N` support is unverified; the assumption covers only mobile.
  Fix: Widen the assumption to desktop Safari/Firefox, or use pdf.js on every breakpoint for one code path.

- **[Consistency]** — "Åpne i ny fane" undefined for text Documents; signed URL expires in the new tab (§ EXPERIENCE Component "Source view")
  Text Documents have no file page, and a short-lived URL fails on reload.
  Fix: For PDFs generate a fresh signed URL on click; for text Documents drop the link or point to an app route.

- **[Consistency]** — Two sources of copy for upload limits (§ EXPERIENCE State "Rejected file", Voice; Spine AD-5, Conventions)
  Type/size are browser-checked (UX copy), page count is checked in `registerDocument` (server `error`).
  Fix: Note that the page-limit text belongs to `registerDocument`, and keep 20 MB / 150 in one shared constant.

- **[Consistency]** — No Norwegian term map for PRD glossary terms (§ EXPERIENCE Voice, Flows; PRD §3 Glossary)
  The UI mixes "kort"/"Flashcards", "Kvalitetssjekk"/"sjekkes", "item"/"element"; Review Session, Key Concept and Q&A Session have no fixed label.
  Fix: Add a short PRD-term → Bokmål-label table.

- **[Consistency]** — Smaller gaps: multi-page tooltip, quiz abandonment, FR-24 slow state, Processing Notice placeholder (§ EXPERIENCE Components, States, Flow 1; PRD FR-22, FR-24, FR-8; Spine Deferred)
  The verified tooltip says "side N" for multi-page items; leaving mid-quiz has no UI; FR-24's 10 s limit has no slow state; the Processing Notice text is blocked by a spine Deferred item and is not marked as a placeholder.
  Fix: Use "side 12, 14"; add a "Quiz avbrutt" note ("Svarene dine er lagret"); add slow-state text after ~10 s; mark notice copy `[PENDING: Deferred FR-8 text]`.

- **[Accessibility]** — Embedded PDF accessibility depends on the uploaded file (§ EXPERIENCE.md Source view; Accessibility Floor bullet 5)
  Untagged lecture PDFs read poorly; changing `src` for `#page=N` reloads the frame and silently loses focus (WCAG 1.3.1, 4.1.2).
  Fix: Keep the `title`; update and politely announce "Side N av M" on page change; offer a "Vis som tekst" toggle showing `document_pages` text in the accessible `ScrollArea`.

- **[Accessibility]** — pdf.js rendering details (§ EXPERIENCE.md Source view, < lg)
  PDF pages are 2-D layouts (a 1.4.10 exception), so the text fallback is the reflow answer.
  Fix: Mark the `<canvas>` `aria-hidden`, put the text layer after it in DOM order with `lang` set, and keep it selectable and zoomable.

- **[Accessibility]** — Tooltips carry extra info on the badge (§ EXPERIENCE.md Component Patterns)
  A tooltip needs a focusable trigger; making every badge focusable adds dozens of tab stops, and touch users never see it (WCAG 1.4.13, 2.4.3).
  Fix: Treat the tooltip as optional; don't make badges focusable for it; apply "never hide the reason behind a tooltip only" to the verified text too.

- **[Accessibility]** — Source chip "Kilde: s. 12, 14" link purpose (§ DESIGN.md Components; EXPERIENCE.md Component Patterns)
  One button cannot target two pages, and "s." is read as the letter "s" (WCAG 2.4.4, 2.5.3).
  Fix: One button per page with `<span className="sr-only">side</span>`, or an `aria-label` that starts with the visible text.

- **[Accessibility]** — Source view focus management details (§ EXPERIENCE.md Accessibility Floor bullet 4)
  Desktop heading focus is right if `tabIndex={-1}` and no focus trap; the mobile Radix Sheet focuses the first focusable element by default (WCAG 2.4.3).
  Fix: Use `onOpenAutoFocus` to focus the heading, `SheetTitle` for "Side N av M", `onCloseAutoFocus` to return to the chip, and keep focus on the heading across an `lg` resize swap.

- **[Accessibility]** — `ResizableHandle` needs a name (§ EXPERIENCE.md Responsive "≥ lg")
  react-resizable-panels gives `role="separator"` but no label (WCAG 4.1.2).
  Fix: `aria-label="Endre bredde på kildevisningen"`, plus a default size and `minSize={30}`.

- **[Accessibility]** — Batched announcements and progress (§ EXPERIENCE.md Accessibility Floor bullet 2; Generation progress)
  The live region must be mounted and empty before insertion; step changes and "Ferdig! …" are not announced (WCAG 4.1.3).
  Fix: One polite `sr-only` live region in the document page layout; announce only step completions and the final message; render steps as an `<ol>` with text status.

- **[Accessibility]** — Disabled action at the daily cap hides the reason from keyboard users (§ EXPERIENCE.md State "Daily cap reached")
  A `disabled` button cannot be focused (WCAG 1.3.1, 3.3.1).
  Fix: Keep the inline message next to the button linked via `aria-describedby`; consider `aria-disabled`.

- **[Accessibility]** — Short-lived signed URLs are a hidden time limit (§ EXPERIENCE.md Source view; AD-2)
  A slow reader paging after expiry gets "Vi fikk ikke vist siden" (WCAG 2.2.1 advisory).
  Fix: Fetch a fresh signed URL on every page change, or on error before showing it.

- **[Accessibility]** — Quiz question labelling not specified (§ EXPERIENCE.md Component Patterns "Quiz question")
  WCAG 1.3.1, 3.3.2.
  Fix: Label the `RadioGroup` via `aria-labelledby`, give the `Textarea` a `<Label>`, render "Spørsmål 4 av 12" as a heading, and put badge + reason before the question in DOM order.

## Reviewer files

- Rubric: .docs/planning-artifacts/ux-designs/ux-ai-study-buddy-2026-10-19/review-rubric.md
- Consistency: .docs/planning-artifacts/ux-designs/ux-ai-study-buddy-2026-10-19/review-consistency.md
- Accessibility: .docs/planning-artifacts/ux-designs/ux-ai-study-buddy-2026-10-19/review-accessibility.md
