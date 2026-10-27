# Spine Pair Review — AI Study Buddy

Reviewed 2026-10-22 against the narrow scope in `.memlog.md` (verification-state display, UI voice / PRD OQ3, key screens upload / quiz / source view; stock shadcn/ui). Surfaces outside that scope (Courses, material lists, Review Sessions, Q&A, Weak Points) are judged only where the spines themselves make claims about them.

## Overall verdict

**Adequate.** The verification layer is a clean, source-extractable contract. The three states map 1:1 to `verification_status`, every color token has a hex value and a dark pair, all text combinations pass AA, and the architecture references (AD-2/5/9/11, FR-8/18, NFR-5/6) resolve. The one gap a consumer will trip over is quiz answer feedback. The quiz is an in-scope screen, but it has no visual or behavioral spec for correct / partly correct / incorrect, and the "green only for Verifisert" rule rules out the obvious default. The other gaps are mid-sized: the Document card and the edit affordance are used but never specified, and the quiz and upload states are incomplete.

## 1. Flow coverage — adequate

Checked: UJ-1, UJ-2 and UJ-3 from PRD §2.3 (the source named in frontmatter) against Key Flows 1–3. All three have a named protagonist (Ingrid), numbered steps, a bold climax and a failure line.

### Findings
- **medium** Flow 3 is tagged UJ-3 but does not act it out. UJ-3 is a *weak-points quiz* started from the course overview, and its payoff is the count *dropping* (7 → 3). Flow 3 is a document quiz whose climax shows the count *rising* ("Svake punkter: 0 → 4") (EXPERIENCE.md Key Flows, Flow 3). *Fix:* add a short Flow 4 (or a variant paragraph): Course page → "Øv på svake punkter" → weak-points quiz → "Svake punkter: 7 → 3". Or retag Flow 3 as UJ-1 only.
- **medium** Flow 2's climax depends on "Rediger" (edit and save), but the edit affordance has no specification. Nothing says where the button sits, whether editing is inline or in a Dialog, how cancel works, or what a failed save looks like (EXPERIENCE.md Flow 2 step 4; Component Patterns has only "Edited marker"). *Fix:* add an "Item edit" row to Component Patterns (placement, inline vs Dialog, save/cancel, failure toast), or state that edit UI is out of scope and uses a plain shadcn Dialog form.
- **low** Flow 2's "Failure" line describes the mobile variant, not a failure. The real failure (the source page does not load) exists only in State Patterns (EXPERIENCE.md Flow 2). *Fix:* relabel it "Variant (phone)" and add a one-line failure that points to the "Source page fails to load" state.

## 2. Token completeness — adequate

Extracted 10 color tokens (5 light, 5 dark) and 4 component entries. Prose references (`{colors.status-verified}`, `-verified-bg`, `-unverified`, `-unverified-bg`, `-unverified-border`) all resolve. All values are hex. Computed text contrast: verified 5.21:1 (light) / 7.88:1 (dark); unverified 8.15:1 / 12.03:1; the unverified reason on a white card is 9.07:1. All pass AA.

### Findings
- **medium** The component tokens bind only the light tokens. Dark-mode binding depends on a naming convention stated in one prose sentence ("Dark mode uses the `-dark` variants") (DESIGN.md frontmatter `components.badge-verified`, `badge-unverified`; Colors last bullet). A consumer generating CSS variables from frontmatter alone would ship light-only badges. *Fix:* add explicit dark bindings per component (e.g. `foreground-dark: '{colors.status-verified-dark}'`), or one explicit mapping line in Colors that names each light → dark pair.
- **low** The AA claim is asserted without numbers (DESIGN.md Colors). *Fix:* record the ratios above next to each pair.
- **low** `typography:`, `rounded:` and `spacing:` hold only comments, so they parse as `null` (DESIGN.md frontmatter). Spec-strict linters may reject null maps. *Fix:* drop the keys, or use `{ note: 'inherited from shadcn starter' }` per the spec's platform-convention pattern.
- **low** The unverified left border (`#FCD34D` on a white card) is 1.44:1, below the 3:1 target for non-text UI. That is acceptable because the badge and its text carry the meaning, but it is not stated (DESIGN.md Components, Unverified reason). *Fix:* add "decorative, redundant cue; not relied on for status" so nobody "fixes" it later.
- **low** The Unverified reason and the Source view panel have visual specs in prose but no `components` frontmatter entry (DESIGN.md frontmatter). *Fix:* add `unverified-reason` (text color plus border token) so the left-border token is machine-bound.

## 3. Component coverage — thin

Components named across both spines: Verification badge, Unverified reason, Source chip, Source view / Source view panel, Edited marker, Upload dropzone, Generation progress, Quiz question, Document card, quiz feedback, score screen, Processing Notice dialog, item edit ("Rediger"). Only the first four have rows in both files.

### Findings
- **high** Quiz answer feedback (verdict correct / partly correct / incorrect, correct option, explanation, source chip) has no row in either spine. It sits on an in-scope screen, and DESIGN.md reserves green for "Verifisert" ("never used for buttons, success toasts or decoration"), so a developer has no sanctioned way to style "Riktig" / "Feil". They will likely reach for green/red and either break the reservation or blur verdict with verification (EXPERIENCE.md Component Patterns "Quiz question" only says "Feedback appears below the question"; DESIGN.md Components has nothing). *Fix:* add an "Answer feedback" row to both files. Specify the verdict as icon + text (e.g. lucide Check / CircleDot / X + "Riktig" / "Delvis riktig" / "Feil") in `foreground` on `muted`, with no emerald and `destructive` only if explicitly allowed. Also give the layout order: verdict → correct option → explanation → source chip.
- **medium** The Document card is used with four statuses ("Leser filen …", "Klar", "Kan ikke leses", "Noe gikk galt…") and their actions, but it has no row in either file (EXPERIENCE.md Flow 1 steps 3–4; State Patterns "Scanned PDF", "Extraction failed"). *Fix:* add a Document card row: status → label → available actions → badge style (shadcn Badge variant).
- **medium** Upload dropzone, Generation progress, Quiz question and Edited marker have behavioral rows but no visual spec. The dropzone has no shadcn equivalent, so its appearance (idle / drag-over / disabled-until-notice) is undefined (DESIGN.md Components lists only the four verification-layer pieces). *Fix:* add one line each to DESIGN.md Components. For example: dropzone = dashed `border` Card, `muted` on drag-over; progress = vertical step list with lucide Circle / Loader2 / Check; edited marker = `text-xs text-muted-foreground`.
- **low** Name drift: "Source view panel" (DESIGN.md Components) vs "Source view" (EXPERIENCE.md Component Patterns, State Patterns, IA). *Fix:* use one name in both files.
- **low** `ScrollArea` is used in the Source view panel spec but is missing from DESIGN.md's list of shadcn components used unchanged. The badge tooltip is "hover/focus" with no touch path (the information is non-essential, so this is acceptable). *Fix:* add ScrollArea to the list, and note that the tooltip is skipped on touch.

## 4. State coverage — adequate

Walked the four IA surfaces. Upload: notice, rejected file, scanned, extraction failed are covered. Generation: running, failed, cap are covered. Quiz: unverified question, short-answer evaluating / failed, finished, cap are covered. Source view: loading, failed, embed fallback are covered.

### Findings
- **medium** Multiple-choice submit is a server round-trip (AD-9: the verdict is computed on the server and the correct option is sent only after submit), but loading and failure states exist only for short answers (EXPERIENCE.md State Patterns, "Short-answer evaluation running/failed"). *Fix:* generalize to "Answer submitting" and "Answer submit failed" for both question types. Keep the short-answer copy as the AI-specific case.
- **medium** Quiz cold-load, empty and resume states are missing. Nothing covers loading the quiz, opening "Øv på svake punkter" with zero Weak Points (an IA entry point), or returning to a half-finished quiz (FR-22 saves each answer as given) (EXPERIENCE.md IA "Quiz"; State Patterns). *Fix:* add three rows: quiz loading (Skeleton), no Weak Points (button disabled or an empty message in du-voice), and leaving mid-quiz (what is kept and where the user resumes).
- **medium** Upload in transit is not covered. There is no state for file bytes uploading to Storage or for a Storage/network failure, and "Leser filen …" (extracting) appears only in Flow 1 (EXPERIENCE.md State Patterns, Upload rows). *Fix:* add "Uploading" (per-file Progress) and "Upload failed" (message + "Prøv igjen") rows, and promote "Leser filen …" to a state row.
- **low** Generation's `queued` status (FR-15, AD-6), the completed state ("Ferdig! Du har … klare.", Flow 1 only) and "a job is already running for this Document" (AD-6 partial unique index) are not in State Patterns. *Fix:* add rows, or fold them into the Generation progress row.
- **low** The Q&A Answer badge is claimed in scope (IA note, Component Patterns), but Answers are grounded before they are shown (AD-12), so "Sjekkes" never applies. The "Det står ikke i dokumentet." case also has no defined badge or source chip behavior, although FR-31 requires a Source Reference on every Answer. *Fix:* add one sentence: Answers show only the final states, and the not-found Answer shows no badge or chip (or state what it shows).
- **low** Offline / lost connection is not addressed on any surface. That is acceptable for this scope. *Fix:* one line in State Patterns: "Network errors use the standard toast; no offline mode in v1."

## 5. Visual reference coverage — adequate

`mockups/` and `wireframes/` do not exist yet. `imports/` and `.working/` are empty. There are no orphans and no unspecific references.

### Findings
- **low** Neither spine has a "spine wins on conflict" statement. With no visuals this is harmless, but it must be added when mocks arrive at finalize. *Fix:* add `→ Composition reference: mockups/… Spine wins on conflict.` under EXPERIENCE.md IA at finalize, as in the examples.

## 6. Bloat & overspecification — strong

Both spines are lean, rely on tables, and keep scope restatement to a single paragraph.

### Findings
- **low** The Source view row restates architecture implementation (signed URL lifetime, user-session client, storage policy) that AD-2/AD-5 already own (EXPERIENCE.md Component Patterns, "Source view"). *Fix:* cut it to "File fetched per AD-2/AD-5" and keep only the UX-visible behavior (embed vs pdf.js, header, navigation).

## 7. Inheritance discipline — adequate

Both `sources` paths resolve. PRD glossary terms (Study Material, Document, Page, Question, Answer, Review Session, Weak Point, Processing Notice, Output Language, Detail Level) are used verbatim. The step order matches AD-6. Column names (`verification_status`, `unverified_reason`, `source_pages`, `edited_by_user`, `failure_reason`, `document_pages`) match AD-6/AD-8. The status values match exactly.

### Findings
- **low** The example numbers disagree: Flow 3 has "Svake punkter: 0 → 4", State Patterns "Quiz finished" has "7 → 3", and PRD UJ-3 has "seven to three" (EXPERIENCE.md Flow 3 step 4; State Patterns). *Fix:* align them. Use 7 → 3 in the weak-points flow and keep the document-quiz example separate.
- **low** The "Daily cap reached" state lists "Quiz feedback" generically, but AD-7 caps only AI feedback calls (short answer, 200/day). Multiple-choice scoring is not capped (EXPERIENCE.md State Patterns). *Fix:* write "short-answer feedback". The cap state then disables only "Svar" on short-answer questions.

## 8. Shape fit — strong

DESIGN.md sections are in canonical order (Brand & Style → Colors → Typography → Layout & Spacing → Elevation & Depth → Shapes → Components → Do's and Don'ts). EXPERIENCE.md has every required default plus Responsive & Platform, which applies because of the split view vs Sheet breakpoint.

### Findings
- **low** Inspiration & Anti-patterns is omitted. That is defensible: the memlog records no reference products, and the PRD's "NotebookLM-style" applies to out-of-scope Q&A. EXPERIENCE.md frontmatter also lacks `description`. *Fix:* optionally add a one-line `description`, and a note that Inspiration was skipped under the Fast path.

## Mechanical notes

- Component name drift: "Source view panel" (DESIGN) vs "Source view" (EXPERIENCE).
- Cross-refs checked and resolving: AD-2, AD-5, AD-9, AD-11 (architecture spine); FR-8, FR-18, NFR-5, NFR-6, OQ3 (PRD); "spine Consistency Conventions" (architecture §Consistency Conventions).
- Frontmatter: DESIGN.md has `name`, `description`, `colors` (10 hex), `components` (4); `typography` / `rounded` / `spacing` are null. EXPERIENCE.md has `name`, `scope`, `sources`; `description` is absent.
- Light/dark pairs are complete for all five status tokens. There is no `status-verified-border` (none is used).
- `badge-checking` uses icon "Loader2 (static, no spin)". That is intentional but unusual, and EXPERIENCE.md never mentions it. Consider a non-spinner icon (e.g. lucide `Clock`) so a static Loader2 does not read as frozen.
- Keyboard shortcut `1`–`4` assumes at most 4 options. The PRD and architecture do not fix the option count (AD-7 only says "options counts" are validated).
- No Mermaid in either spine.
- Example figures to keep in sync: "32 kort og 12 spørsmål", "8,5 av 12", "0 → 4" / "7 → 3".
