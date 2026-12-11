---
name: AI Study Buddy
description: Experience spine for the verification layer, UI voice and the upload / quiz / source view screens.
status: final
created: 2026-10-19
updated: 2026-12-11
scope: 'Narrow: verification-state display, UI voice (PRD OQ3), key screens upload / quiz / source view. Other surfaces are built from the PRD and the shadcn defaults.'
sources:
  - .docs/planning-artifacts/prds/prd-ai-study-buddy-2026-10-16/prd.md
  - .docs/planning-artifacts/architecture/architecture-ai-study-buddy-2026-10-19/ARCHITECTURE-SPINE.md
---

# AI Study Buddy — Experience Spine

**Open items:**
- The Processing Notice text is pending (architecture spine, Deferred).
- ~~A Q&A Answer that is not in the Document has no source, which conflicts with FR-31. The PRD wording needs adjusting when Q&A is built.~~ Resolved 2026-12-01: FR-31 now allows it (spec 6, Decision 6).
- `[ASSUMPTION]` A quiz cannot be resumed in v1.

## Foundation

AI Study Buddy is a responsive web app (PRD §7, NFR-5) built with shadcn/ui on Next.js and Tailwind 3 from the `with-supabase` starter. `DESIGN.md` is the visual reference. This spine specifies only the behavior that differs from shadcn's defaults.

- **Languages.**
  - The UI is in Norwegian Bokmål. UI strings are written directly in components.
  - Set `<html lang="nb">`; the starter ships `lang="en"`.
  - Study Material and AI feedback use the Document's Output Language; Q&A Answers use the Document's detected language (spec 6, Decision 2). Their container gets `lang` from that language.
  - Source text gets `lang` from `documents.detected_language`.
- **Scope.** This spine is deliberately narrow. It covers the verification states everywhere, the UI voice, and three key screens: upload, quiz, and source view. Courses, the material lists, Review Sessions, Q&A, and Weak Points follow the PRD and the patterns below; they have no screen spec of their own here.

## Information Architecture

| Surface | Reached from | Purpose |
|---|---|---|
| Landing page (2026-12-11) | `/` for a logged-out visitor | h1 "AI Study Buddy", the lead "Last opp pensum og øv med sammendrag, kort og quiz.", a short trust text (every item shows its source page and is checked against the text; what we cannot find again is marked "Ikke verifisert" with a reason), the real "Verifisert" and "Ikke verifisert" badges as an example, "Logg inn" and "Registrer deg", three numbered steps (Last opp forelesningene / Få studiemateriell / Sjekk kilden) and a note on data processing |
| Upload | Course page, "Last opp" button | Processing Notice (first time), file selection, file checks, upload and extraction status |
| Generation settings + progress | Document page once the Document is "Klar" | Detail Level, Output Language, "Lag studiemateriell", job progress per step |
| Quiz | Document page "Ta quiz"; Course page "Øv på svake punkter" (Tier 2, FR-27) | One Question at a time, feedback after each answer, score at the end |
| Source view | Any source chip: on an item, in quiz feedback, or on a Q&A Answer | The referenced page next to the item |

→ Visual references: [`mockups/upload.html`](mockups/upload.html) (upload, Processing Notice, generation progress), [`mockups/quiz.html`](mockups/quiz.html) (question before and after answering, failed submit, score), and [`mockups/source-view.html`](mockups/source-view.html) (split view, mobile Sheet, all four badges). The mocks illustrate the spec. Where a mock and this spine disagree, the spine wins.

## Voice and Tone

The voice is informal and uses "du", like a study buddy who is on your side. It is honest about uncertainty and never oversells the AI. These are microcopy rules; the visual rules live in `DESIGN.md`.

| Do | Don't |
|---|---|
| "Vi fant ikke dette på side 12. Sjekk kilden før du stoler på det." | "Feil: elementet kunne ikke valideres." |
| "Ikke verifisert" with a concrete reason | "AI-en kan ta feil" as a generic disclaimer everywhere |
| "Sjekkes …" (while the grounding step runs) | "Venter på validering av innhold" |
| "Ferdig! Du har 32 kort og 12 spørsmål klare." | "Genereringen ble fullført vellykket ✓" |
| "Denne PDF-en er skannet, så vi kan ikke lese teksten. Prøv en PDF med tekst." | "Ustøttet format." |
| "Nesten! Du fikk med X, men glemte Y." | "Delvis riktig svar registrert." |
| Short sentences, verbs first, at most one "!" per screen | Emojis, hype words ("magisk", "superrask"), "AI-drevet" |

**Who writes the text.** Server Actions return messages that are already Norwegian and safe to show (architecture spine, Consistency Conventions), and the UI displays them as they are. That covers the page limit, the daily caps, `failure_reason`, and evaluation errors. A refusal for a daily cap names the limit, for example "Du har brukt dagens 50 spørsmål. Prøv igjen i morgen." The UI writes its own text only for checks done in the browser (file type and size) and for the states in State Patterns.

**Term map.** Use these labels on every screen:

| PRD term | UI label |
|---|---|
| Study Material | studiemateriell |
| Summary | sammendrag |
| Key Concept | nøkkelbegrep |
| Flashcard | kort (in running text); "Flashcards" as a section heading |
| Question / Quiz | spørsmål / quiz |
| Review Session | repetisjon |
| Weak Point | svakt punkt / svake punkter |
| Source Reference | kilde |
| Q&A Session | spør dokumentet |
| Grounding step | kvalitetssjekk |

## Component Patterns

These are behavioral rules. The visual specs live in `DESIGN.md` Components.

| Component | Use | Behavioral rules |
|---|---|---|
| Verification badge | Every Summary point, Key Concept, Flashcard (both sides of the card in a Review Session), Question, and Q&A Answer | Shows the item's verification status (see **Badge state mapping** below). It never blocks anything: the item can be read, practiced, edited, and opened in the source view whatever its status. It has no tooltip; the source chip carries the page. |
| Unverified reason | Unverified items | Always visible under the content and never collapsed. Shows `unverified_reason` as stored. Exception: on a quiz question, it appears only in the answer feedback (see Quiz question). |
| Source chip | Every item, quiz feedback, Q&A Answer | One button per page in `source_pages`; each one opens the source view at that page. Lists that mix Documents (course-wide repetition, weak-points quiz, Weak Points list) put the Document name before the page. |
| Source view | Desktop: split view next to the item; mobile: full-screen `Sheet` | Shows the referenced page (see **Source view content** below). No text highlighting in v1 (FR-18). |
| Item edit | Every item | A "Rediger" button on the card opens a `Dialog` with the item's text fields, "Lagre", and "Avbryt". If saving fails, the server message is shown inline in the dialog and the text is kept. A saved edit sets the edited marker; the badge and the sources stay the same (AD-11). |
| Edited marker | Items with `edited_by_user` | The text "Redigert av deg" next to the badge. |
| Upload dropzone | Upload | A real `<input type="file" multiple>`, labelled and opened by the "Velg filer" button. Dragging files in works as an extra on desktop. File type and size are checked in the browser; the page count is checked on the server. The error list names each file and its limit, and is associated with the input through `aria-describedby`. |
| Document card | Course page, Document page | Shows the Document status: `extracting` → "Leser filen …", `ready` → "Klar", `unsupported_scanned` → "Kan ikke leses", `extraction_failed` → "Noe gikk galt". The actions for each status are in State Patterns. |
| Generation progress | Document page | Shows the steps of *this* job, read from the job row (see **Generation progress and refresh** below). Each finished step has an "Åpne" link to that kind of material. |
| Quiz question | Quiz | One Question per screen, under the heading "Spørsmål N av M". Multiple choice: a `RadioGroup` labelled by the question text; the arrow keys select an option, and "Svar" submits it. Short answer: a `Textarea` with a `Label`, then "Svar". An unverified question shows the "Ikke verifisert" badge before it is answered; its reason is shown only in the feedback, so it cannot give away the answer (AD-9). |
| Answer feedback | Quiz | Appears under the question once the server has returned the verdict, and replaces the `RadioGroup`: the options are then listed only inside the feedback. "Neste" is the next button in the tab order. For focus, see Accessibility Floor. |
| Skip | Quiz, short answer | "Hopp over" appears when an evaluation fails or the feedback cap has been reached. A skipped question is not stored, does not count in `total`, and does not become a Weak Point. |

**Badge state mapping.**

| Status | Condition | Badge |
|---|---|---|
| `pending` | Job still `queued` or `running` | "Sjekkes" |
| `pending` | Job has ended (the item was edited before the check finished) | "Ikke sjekket", with the line "Redigert før sjekken ble ferdig." |
| `verified` | — | "Verifisert" |
| `unverified` | — | "Ikke verifisert" |

Q&A Answers are grounded before they are shown (AD-12), so they only ever show "Verifisert" or "Ikke verifisert".

**Source view content.**
- **PDF Documents.** The page is rendered with `react-pdf` (pdf.js) at every screen size, with its text layer, per AD-5. A fresh signed URL is fetched each time the view opens or changes page, and again if loading fails, so it never expires on the user.
- **Text Documents.** The segment text from `document_pages`.
- **Header.** "Side N av M", "Forrige side" / "Neste side", "Vis som tekst", and "Lukk".
  - "Vis som tekst" shows the `document_pages` text for the same page (FR-7) and is always available for PDFs.
  - "Åpne i ny fane" is shown for PDFs only; each click fetches a fresh URL.
- **Mobile.** The item is pinned at the top, at most 30% of the screen height, and collapsible ("Skjul kortet" / "Vis kortet").

**Generation progress and refresh.**
- **Steps.** Shows the steps listed on the job row: five for a new job, `[kind, kvalitetssjekk]` for a regeneration (AD-6). Each step reads "venter", "pågår", or "ferdig". A `queued` job shows "I kø".
- **Refresh.** The UI reads only the job row. When `grounding` is added to `steps_done`, or the job reaches `completed` or `failed`, the UI refetches that Document's material once, and the badges update. This works whether job status arrives by Realtime or by polling (architecture spine, Deferred).

## State Patterns

| State | Surface | Treatment |
|---|---|---|
| Processing Notice not acknowledged | Upload | A `Dialog` titled "Om databehandling", with the notice text and a "Jeg forstår" button. The dropzone is disabled, with the visible line "Du må lese om databehandling før du kan laste opp." Afterwards, an "Om databehandling" link stays on the screen (FR-8). The notice text is `[PENDING: spine Deferred "Processing Notice text"]`. |
| Uploading | Upload | One `Progress` bar per file. |
| Upload failed | Upload | "Opplastingen feilet." with "Prøv igjen" for that file. The other files keep uploading. |
| Rejected file | Upload | An inline error that names the file and the limit, for example "Filen er for stor (24 MB). Grensen er 20 MB." The page-limit text comes from the server. The 20 MB and 150-page limits live in one shared constant. |
| Extracting | Document card | "Leser filen …". There are no actions yet. |
| Scanned PDF | Document card | "Kan ikke leses", with the scanned-PDF text from Voice and Tone. The only action is "Slett". There is no generation button. |
| Extraction failed | Document card | "Noe gikk galt da vi leste filen.", with "Slett" and "Last opp på nytt". |
| Job running | Document page | Shows the Generation progress steps. The user can leave the page, and a toast says "Du kan gå videre, vi jobber i bakgrunnen." |
| Job already running | Document page | "Lag studiemateriell" is hidden while the Document has a `queued` or `running` job. |
| Job stale | Document page | A `running` job whose `heartbeat_at` is more than 6 minutes old is shown as failed, with the message "tidsgrense – prøv igjen" and a "Prøv igjen" button (AD-6). |
| Job failed | Document page | The stored `failure_reason`, with "Prøv igjen". Finished kinds stay usable. |
| Job completed | Document page | "Ferdig! Du har N kort og M spørsmål klare." (with "N ikke verifisert." when grounding found any). Since 2026-12-11 the page is ordered for the next step: this sentence and a large primary "Ta quiz" at the top; then "Studiemateriell" as a list ("Åpne …" links with counts where the page already has them, "Åpne spørsmålene", "Spør dokumentet") next to "Fra sammendraget" with up to two example points, the first unverified one before the first verified one, each with badge, reason and source chip; then "Fremdrift" (without repeating the sentence) and the "Lag på nytt" form. While a job is queued, running or failed, the page keeps the earlier order. |
| Regeneration would overwrite edits (Tier 2) | Document page | An `AlertDialog`: "Du har redigert N elementer som blir erstattet. Fortsette?" Confirming starts the job, or retries it, with the confirmation flag (AD-11). |
| Quiz loading | Quiz | A `Skeleton` in the shape of a question. |
| Submitting an answer | Quiz | Applies to both question types, because the verdict comes from the server (AD-9). The "Svar" button is `aria-disabled` and shows "Sjekker …", or "Vurderer svaret ditt …" for a short answer, and the `Textarea` becomes `readOnly`. After 10 seconds, the line "Dette tar litt lenger tid enn vanlig." appears next to the button. |
| Submit failed | Quiz | The server message is shown inline under "Svar" (`role="alert"`). The answer is kept, and "Svar" works again. For a short answer, "Hopp over" also appears. Nothing is stored (AD-9). |
| Leaving mid-quiz | Quiz | Every answer is saved as it is given (FR-22), so Weak Points are already up to date. A quiz cannot be resumed in v1 `[ASSUMPTION]`; "Ta quiz" starts a new attempt. |
| Quiz finished | Quiz | Shows the score, for example "8,5 av 12", with "Tilbake til kurset". Tier 2 adds the Weak Point change since the previous attempt, for example "Svake punkter: 7 → 3" (FR-25), and "Øv på svake punkter". |
| Source page loading | Source view | A `Skeleton` the size of a page. |
| Source page fails to load | Source view | "Vi fikk ikke vist siden.", with "Prøv igjen" and "Vis som tekst". |
| Q&A Answer loading | Q&A | "Leter i dokumentet …" |
| Q&A Answer not in the Document | Q&A | The model says so briefly (at most 600 characters) in the Document's detected language. This Answer has no badge and no source chip. (FR-31 updated 2026-12-01, spec 6.) |
| No Weak Points | Course page | "Øv på svake punkter" is disabled, with "Ingen svake punkter akkurat nå. Bra jobba!" (FR-27). |
| Item checking | Everywhere | The "Sjekkes" badge, which changes to its final badge when the material is refetched. One polite announcement per batch (see Accessibility Floor). |
| Daily cap reached | Generation, short-answer feedback, Q&A | Shows the server's refusal message inline next to the action. The action stays `aria-disabled` for the rest of the session. In the quiz, only short-answer "Svar" is affected, and "Hopp over" is offered. Multiple choice is not capped. |
| Network error | Everywhere | Shown inline next to the action that failed. There is no offline mode in v1. |

## Interaction Primitives

- Every action is a real button or link. There is no swipe-only or hover-only affordance, and no global single-key shortcut.
- **Quiz.** The digit keys `1`–`4` select an option only while focus is inside the question's `RadioGroup`, and never with Ctrl, Alt, or Meta held down. They are ignored in `input` and `textarea`. `Ctrl+Enter` submits a short answer from the `Textarea`. There is no global `Enter` handler.
- **Source view.**
  - `Esc` closes it.
  - `←` / `→` change the page only while focus is in the header. Inside the page itself, the arrow keys scroll.
  - "Lukk" is always visible, on desktop as well.
- Dialogs are only one level deep. The source view never opens on top of another dialog.

## Accessibility Floor

This section covers behavior; contrast is measured in `DESIGN.md`. The baseline is NFR-6, WCAG 2.1 AA for the core flows.

- **Badges.** A badge's accessible name is its visible text, and its icon is `aria-hidden`. Do not put `aria-label` on a badge. The reason line carries the detail.
- **Announcements.** The Document page layout has one polite `aria-live` region, mounted while still empty. It announces step completions, the final "Ferdig!" message, and the grounding batch result, for example "Kvalitetssjekk ferdig: 3 ikke verifisert." It never announces once per item.
- **Quiz feedback.** Focus moves to the verdict heading (`tabIndex={-1}`). The feedback has no live region, so it is not read twice.
- **Busy states.** Use `aria-disabled`, `aria-busy`, and `readOnly`, never `disabled`, on a control that has focus.
- **Source view focus.**
  - Desktop: the source view is not a dialog and has no focus trap. Focus moves to the "Side N av M" heading when it opens, and returns to the source chip when it closes.
  - Mobile: the `Sheet` uses the same heading as its `SheetTitle`, and focuses it on open.
  - The resize handle is labelled "Endre bredde på kildevisningen".
- **PDF page.** The page canvas is `aria-hidden`, and the pdf.js text layer follows it in the reading order. "Vis som tekst" is the reflow and screen-reader path. Zoom is never disabled (no `user-scalable=no`).
- **Labels.** Each source-chip button's accessible name starts with its visible text, for example "s. 12, åpne side 12".
- **Keyboard.** Upload, quiz, and source view can be operated entirely with the keyboard.

## Responsive & Platform

| Breakpoint | Behavior |
|---|---|
| `≥ lg` (1024px+) | The source view is a split view, with the item on the left and the page on the right. Column widths are in `DESIGN.md` Layout & Spacing. |
| `< lg` | The source view is a full-screen `Sheet` (see **Source view content**). |

At every size, the PDF page fits the panel width, and the quiz and upload layouts are single-column.

## Key Flows

The names follow the PRD (§2.3). Ingrid is a second-year business IT student.

### Flow 1: First upload (UJ-1)

1. Ingrid opens the course "IBE160" and clicks "Last opp".
2. The Processing Notice dialog appears. She reads it and clicks "Jeg forstår".
3. She picks `uke5-datamodellering.pdf` (40 pages). A progress bar fills, then the Document card shows "Leser filen …".
4. The card changes to "Klar". She keeps the defaults (standard detail, Norwegian) and clicks "Lag studiemateriell".
5. The progress list ticks through the steps. When Sammendrag is done, she opens it through "Åpne"; its items show "Sjekkes" badges while the next steps run.
6. **Climax:** in under two minutes she sees "Ferdig! Du har 32 kort og 12 spørsmål klare." Almost every item has changed to "Verifisert", and two are amber with a reason. She can see at a glance what has been checked and what hasn't, and she clicks "Ta quiz".

Failure: one of her files is a scanned PDF. Its card says it can't be read, and why, and the only action is "Slett". No empty or invented material is produced.

### Flow 2: Checking a doubtful flashcard (UJ-2)

1. During a repetition, Ingrid flips a card whose answer doesn't match what she remembers.
2. The card is marked "Verifisert", but she clicks "Kilde: s. 12" anyway.
3. On her laptop, page 12 of the PDF opens to the right of the card.
4. **Climax:** she reads the page and sees that the card has blended two concepts. She clicks "Rediger", corrects the answer in the dialog, and clicks "Lagre". The card shows "Redigert av deg" and keeps its source.

Variant (phone): the same click opens a full-screen Sheet with the card pinned at the top. "Lukk" takes her back to the card.

Failure: the page doesn't load. She sees "Vi fikk ikke vist siden." and picks "Vis som tekst" to read the page's text instead.

### Flow 3: Document quiz with an unverified question (UJ-1)

1. Ingrid starts the quiz. Question 4 shows the amber "Ikke verifisert" badge.
2. She answers anyway. The feedback shows "Feil", the correct option marked "✓ Riktig svar", the explanation, the reason "ikke støttet av teksten på side 18", and "Kilde: s. 18".
3. She writes a short answer to question 7. "Vurderer svaret ditt …" appears, and then "Delvis riktig — Nesten! Du fikk med X, men glemte Y." with a source chip.
4. **Climax:** the score screen says "8,5 av 12". She knows exactly which questions to go back to.

Failure: the evaluation of question 7 fails. The message appears under "Svar", her answer is still there, and she can either try again or click "Hopp over".

### Flow 4: Practicing Weak Points (UJ-3, Tier 2)

1. A week later, Ingrid logs in on another laptop. Her IBE160 course page shows seven Weak Points across two Documents.
2. She clicks "Øv på svake punkter" and gets those seven questions in random order.
3. Each answer gets feedback with a source chip, which shows the Document name because the questions come from two Documents.
4. **Climax:** the score screen says "Svake punkter: 7 → 3". She can see her progress.

Failure: none of her Weak Points are left. The button is disabled, with "Ingen svake punkter akkurat nå. Bra jobba!"

## Change log

### 2026-12-11: Minimal+ landing page and Document page order

The student chose design direction Minimal+ from the five sketched on 2026-12-11 (`.docs/planning-artifacts/ux-designs/design-directions-2026-12-11/`). Two surfaces change behaviour or content; the visual side (one blue primary colour) is in `DESIGN.md`.

- **Landing page:** now explains what the app does and why it can be trusted (source page and checking), with the two real badges as an example, three numbered steps and a note on data processing. The h1 and the button names "Logg inn" and "Registrer deg" are unchanged. The lead now says "sammendrag, kort og quiz", the app's own words, instead of "oppsummeringer, flashcards og quiz".
- **Document page after a completed job:** the completion sentence and "Ta quiz" come first, then the study material and two example points, then progress and "Lag på nytt" (see State Patterns, "Job completed"). All texts and button names are unchanged, and the single polite live region still announces the steps and the completion sentence.
