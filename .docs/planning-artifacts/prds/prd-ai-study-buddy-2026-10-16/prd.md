---
title: AI Study Buddy
status: final
created: 2026-10-16
updated: 2026-10-22
---

# PRD: AI Study Buddy

## 0. Document Purpose

This PRD defines v1 of AI Study Buddy, the IBE160 course project. It is written for the project group and course staff, and as the input for the next BMad steps: UX design (`bmad-ux`), architecture (`bmad-architecture`) and epics/stories (`bmad-create-epics-and-stories`). It builds on the final product brief at `.docs/planning-artifacts/product-brief.md` and does not repeat its market analysis. The group formally has four members, but scope is planned for **one developer's capacity**; §9.3 sets the priority order that follows from that. Vocabulary is anchored in the §3 Glossary. Features are grouped in §4, each with globally numbered functional requirements (FR-n). Inferred decisions are tagged inline as `[ASSUMPTION]` and indexed in §12.

## 1. Vision

AI Study Buddy turns a student's own curriculum — lecture slides, notes and PDFs — into summaries, key concepts, flashcards and quizzes, with every generated item linked back to the document and page it came from. The student creates a course, uploads material, picks detail level and language, and within minutes is practising instead of rereading.

The problem it solves is not lack of material but the hours it takes to turn a semester of slides into something you can test yourself on. Students today reread (weak retention), hand-craft cards in Anki or Quizlet (effective but rarely sustained), or paste text into a general chatbot (fast, but unverifiable, not grounded in the curriculum, and not kept anywhere useful).

v1 must prove one thing: that students can go from their own curriculum to *verified* practice material in minutes, and that they trust it enough to use it for exam preparation. The differentiator is not technology but execution — a tight study flow (course → material → practice → weak points) where every item can be checked against the source, with first-class support for Norwegian-language curriculum.

## 2. Target User

### 2.1 Jobs To Be Done

- **Functional:** When I have hundreds of slides before an exam, help me find what matters and practise recalling it, without spending hours making study material.
- **Functional:** Show me what I don't know yet, so I spend my time on weak points rather than on what I already master.
- **Emotional:** Let me trust what I'm practising on — I don't want false confidence from an AI summary nobody has checked.
- **Contextual:** Work with Norwegian-language curriculum as well as English, and keep everything organised per course until the exam.

### 2.2 Non-Users (v1)

- Lecturers and teaching assistants (lecturer mode is a long-term vision item, not v1).
- Study groups wanting shared decks (collaboration is deferred).
- Students whose curriculum is mainly scanned documents, handwriting, audio or video.

### 2.3 Key User Journeys

`[ASSUMPTION: the persona and journeys below are drafted from the brief, not narrated by the user — confirm or replace.]`

- **UJ-1. Ingrid goes from 40 slides to her first quiz before the coffee gets cold.**
  Ingrid, a second-year business IT student, has an IBE160 exam in three weeks and a folder of lecture PDFs she has only skimmed. She registers, creates the course "IBE160", and uploads the 40-page PDF from week 5. She picks "standard" detail and Norwegian output, and sees a notice that the material will be processed by an external AI provider. A progress indicator runs; under two minutes later the document shows a summary by section, a list of key concepts, a flashcard deck and a quiz. She starts the quiz immediately. **Edge case:** one of her files is a scanned PDF with no text layer; the app tells her it cannot read it and why, instead of producing empty or invented material.
  *Realized by FR-1, FR-5, FR-6, FR-7, FR-8, FR-10–FR-15, FR-23.*

- **UJ-2. Ingrid doesn't believe a flashcard — and checks it.**
  Reviewing flashcards, Ingrid hits a definition that doesn't match what she remembers from the lecture. She taps the source reference "Week 5 – Data modelling, p. 12" and the original page opens beside the card. The card has blended two concepts. She edits the answer text and saves; the corrected card stays in her deck. Later she deletes a question that is trivially easy and regenerates the quiz for that document.
  *Realized by FR-18, FR-19, FR-21, FR-28, FR-29, FR-16.*

- **UJ-3. A week later, Ingrid practises only what she got wrong.**
  Ingrid logs in on a different laptop. Her IBE160 course overview shows her last quiz score and a "weak points" list with the seven questions she answered wrong across two documents. She starts a weak-points quiz, writes a short answer to an open question, and gets AI feedback pointing out the part of the concept she missed, with a link to the source page. Her weak-points count drops from seven to three.
  *Realized by FR-3, FR-24, FR-25, FR-26, FR-27.*

## 3. Glossary

- **User** — A registered student with an account. Owns zero or more Courses. Sees only their own data.
- **Course** — A user-named container for one subject (e.g. "IBE160"). Belongs to exactly one User; contains zero or more Documents.
- **Document** — One uploaded file (text-based PDF or plain text) within a Course. Consists of one or more Pages.
- **Page** — A page of a PDF Document. For plain-text Documents, the system assigns page-equivalent segments so Source References remain meaningful.
- **Section** — A contiguous part of a Document identified by headings or slide titles, used as the unit for Summaries.
- **Generation Settings** — The Detail Level and Output Language chosen for a Document.
- **Detail Level** — One of three levels for Summaries: *brief*, *standard*, *detailed*.
- **Output Language** — Norwegian (Bokmål) or English; the language of all Study Material generated for that Document, independent of the source language.
- **Generation Job** — One run of the AI pipeline that produces Study Material for a Document. Has a status: queued, running, completed, failed.
- **Study Material** — Umbrella term for Summaries, Key Concepts, Flashcards and Questions generated from a Document.
- **Summary** — A structured set of summary points for one Section at the chosen Detail Level.
- **Key Concept** — A term with a short definition drawn from a Document.
- **Flashcard** — A front (prompt) and back (answer) pair drawn from a Document.
- **Quiz** — An ordered set of Questions generated from one Document, or assembled from Weak Points.
- **Question** — Either a *multiple-choice question* (one correct option, with explanation) or a *short-answer question* (with a model answer). Belongs to a Quiz.
- **Source Reference** — The Document and Page(s) a Study Material item is based on. Every item has at least one.
- **Review Session** — One pass through a Course's or Document's Flashcards, where the User marks each card *knew it* or *didn't know it*.
- **Quiz Attempt** — One completed run of a Quiz by the User, with a score and per-Question results.
- **Weak Point** — A Question the User answered incorrectly or partly correctly in their most recent attempt at it. Cleared when answered correctly later.
- **Processing Notice** — The message telling the User that uploaded material is sent to an external AI provider.
- **Q&A Session** — A conversation in which the User asks free-form questions about one Document and gets answers drawn only from it. Follow-up questions can build on earlier ones in the same session; the session is not saved.
- **Answer** — The system's reply to one question in a Q&A Session. It carries Source References like Study Material, but it is not Study Material and is not stored.

## 4. Features

### 4.1 Accounts and Private Storage

**Description:** A student registers with email and password and logs in to reach their own courses. All data — Courses, Documents, Study Material, Quiz Attempts — is private to the owning User. There is no sharing in v1. `[ASSUMPTION: email + password authentication; no social login or SSO.]`

**Functional Requirements:**

#### FR-1: Register

A visitor can create a User account with email and password. Realizes UJ-1.

**Consequences (testable):**
- Registration with an email already in use is rejected with a clear message.
- Passwords shorter than 8 characters are rejected. `[ASSUMPTION]`
- Passwords are never stored or logged in plain text.

#### FR-2: Log in and log out

A User can log in with valid credentials and log out from any page.

**Consequences (testable):**
- Invalid credentials give a generic error that does not reveal whether the email exists.
- After logout, protected pages redirect to login.

#### FR-3: Data isolation

A User can access only their own Courses, Documents, Study Material and Quiz Attempts. Realizes UJ-3.

**Consequences (testable):**
- Requesting another User's resource by ID (via UI or API) returns "not found" or "forbidden", never the data.
- Automated tests cover isolation for every resource type (see SM-4).

#### FR-4: Delete account

A User can delete their account, which permanently removes all their Courses, Documents and Study Material. `[ASSUMPTION: included for basic privacy hygiene; not explicit in the brief.]`

**Consequences (testable):**
- After deletion, the User's email can no longer log in and none of their data is retrievable.

### 4.2 Courses and Documents

**Description:** Material is organised per Course. A User creates a Course, uploads Documents into it, and sees each Document's processing status. Before the first upload, the User sees the Processing Notice. Only text-based PDFs and plain-text files are accepted; scanned PDFs are detected and rejected with an explanation rather than producing empty or invented material. Realizes UJ-1.

**Functional Requirements:**

#### FR-5: Manage courses

A User can create, rename and delete a Course, and see a list of their Courses.

**Consequences (testable):**
- Deleting a Course asks for confirmation and removes all its Documents and Study Material.
- Course names must be non-empty; duplicate names for the same User are allowed. `[ASSUMPTION]`

#### FR-6: Upload documents

A User can upload one or more PDF or plain-text (.txt, .md) files to a Course.

**Consequences (testable):**
- Files over 20 MB or 150 pages are rejected with a message stating the limit. `[ASSUMPTION: limits chosen to keep generation time and cost bounded.]`
- Unsupported file types are rejected before upload completes.

#### FR-7: Extract text with page mapping

The system extracts text from each Document while preserving which Page each piece of text came from.

**Consequences (testable):**
- For a text-based PDF, extracted text for page N can be shown alongside page N.
- A PDF with no extractable text on most pages is flagged as "scanned / not supported" and no Generation Job is started.
- Tables are extracted as text only; images and figures are ignored.

#### FR-8: Processing Notice

The system shows the Processing Notice before a User's first upload, and the User must acknowledge it to proceed.

**Consequences (testable):**
- No Document content is sent to the AI provider before the User has acknowledged the notice.
- The notice remains reachable from the upload screen afterwards.

#### FR-9: Delete documents

A User can delete a Document, which removes the file, its extracted text and all Study Material derived from it.

**Consequences (testable):**
- Weak Points and Quiz Attempts tied to the deleted Document's Questions are removed from the course overview.

### 4.3 Study Material Generation

**Description:** For each Document, the User picks Generation Settings and starts a Generation Job. The job produces Summaries per Section, Key Concepts, Flashcards and a Quiz, all in the chosen Output Language. The User sees progress and can start using parts as they complete. Failures are reported clearly and can be retried. Realizes UJ-1.

**Decision:** Summaries are generated per Section (detected from headings or slide titles), falling back to groups of consecutive Pages when no structure is detectable. This settles the brief's "summary granularity" open decision.

**Functional Requirements:**

#### FR-10: Choose Generation Settings

A User can choose Detail Level (brief / standard / detailed) and Output Language (Norwegian / English) for a Document before generation.

**Consequences (testable):**
- Defaults are *standard* and the language detected in the Document. `[ASSUMPTION]`
- Output Language applies to all Study Material for that Document, regardless of source language.

#### FR-11: Generate Summaries

The system generates a Summary for each Section of the Document at the chosen Detail Level.

**Consequences (testable):**
- *Brief*, *standard* and *detailed* Summaries for the same Section are visibly different in length (roughly 3 / 6 / 12 points per Section). `[ASSUMPTION]`
- Summaries are displayed grouped by Document and Section, in Document order.

#### FR-12: Generate Key Concepts

The system generates a list of Key Concepts, each with a definition of at most two sentences.

**Consequences (testable):**
- Each Key Concept appears once per Document (no duplicate terms).
- Key Concepts are listed in the order they first appear in the Document.

#### FR-13: Generate Flashcards

The system generates a Flashcard deck for the Document.

**Consequences (testable):**
- A 30-page Document yields between 15 and 40 Flashcards. `[ASSUMPTION]`

#### FR-14: Generate Quiz

The system generates a Quiz for the Document with a mix of multiple-choice and short-answer Questions.

**Consequences (testable):**
- Each multiple-choice Question has exactly one correct option, 3 distractors and an explanation.
- Each short-answer Question has a model answer.
- A 30-page Document yields at least 10 Questions, about 70 % multiple choice. `[ASSUMPTION]`

#### FR-15: Generation progress and failure handling

A User can see the status of each Generation Job and retry a failed one.

**Consequences (testable):**
- Status (queued / running / completed / failed) is visible on the Document and updates without a manual page reload.
- A failed job shows a human-readable reason and a retry action; partial results already produced are kept.
- The User can leave the page while a job runs; the job continues.

#### FR-16: Regenerate

A User can regenerate one kind of Study Material (Summaries, Key Concepts, Flashcards or Quiz) for a Document, optionally with new Generation Settings. Realizes UJ-2.

**Consequences (testable):**
- Regeneration asks for confirmation and replaces only the chosen kind of Study Material.
- Manually edited items are overwritten only after an explicit warning.
- Regenerating a Quiz removes the Weak Points tied to the replaced Questions; past Quiz Attempt scores are kept.

### 4.4 Source References and Verification

**Description:** Trust is the core promise. Every Summary point, Key Concept, Flashcard and Question shows its Source Reference. The User can open the referenced Page next to the item to check it. Items the system cannot ground in the Document are not shown as if they were verified. Realizes UJ-2.

**Functional Requirements:**

#### FR-17: Source Reference on every item

Every Study Material item carries at least one Source Reference (Document + Page).

**Consequences (testable):**
- No item is displayed without a Source Reference.
- Source References point to Pages that exist in the Document.

#### FR-18: Open the source

A User can open the referenced Page of the original Document from any item.

**Consequences (testable):**
- For both PDFs and text Documents, the referenced Page (or segment) opens. Showing the right page is sufficient in v1; text highlighting is not required (Tier 3 polish, §9.3).

#### FR-19: Grounding check

The system checks each generated item against the text of its referenced Page(s) and discards or flags items that are not supported by the source.

**Consequences (testable):**
- Items whose Source Reference does not contain supporting text are kept and shown with a visible "unverified" marker; they are not hidden.
- Each "unverified" item shows a short, human-readable reason (e.g. "not supported by the text on page 12"), not just the marker.
- The share of flagged items per Generation Job is logged so quality can be measured (see SM-2, SM-3, SM-C3).

**Decision:** v1 flags rather than hides uncertain items, so the student can still judge them. This settles the brief's "flag uncertain items" open decision.

### 4.5 Flashcard Review

**Description:** The User reviews a Course's or a Document's Flashcards one at a time, flips each card and marks it *knew it* or *didn't know it*. Cards marked *didn't know it* come back more often, both later in the same Review Session and in future sessions. This is a simple repetition rule, not a full spaced-repetition algorithm.

**Functional Requirements:**

#### FR-20: Run a Review Session

A User can start a Review Session for a Document or for a whole Course.

**Consequences (testable):**
- A Review Session shows one Flashcard at a time, front first; the back is revealed on request.
- The User can end a Review Session at any time; marks made so far are saved.

#### FR-21: Mark and repeat

A User can mark each Flashcard *knew it* or *didn't know it*; cards marked *didn't know it* are repeated more often. Realizes UJ-2.

**Consequences (testable):**
- A card marked *didn't know it* reappears within the same Review Session (after no more than 5 other cards) until marked *knew it*. `[ASSUMPTION]`
- When a new Review Session starts, cards most recently marked *didn't know it* come first.

**Out of Scope:**
- Scheduling by date, ease factors, SM-2/FSRS-style algorithms (deferred).

### 4.6 Quizzes, Feedback and Weak Points

**Description:** The User takes a Quiz, answers multiple-choice and short-answer Questions, and gets a score. Multiple-choice answers are scored instantly with the explanation. Short-answer answers get AI feedback against the model answer and the source text. Every wrong answer becomes a Weak Point; the User can see their Weak Points per Course and take a quiz made only of them. Realizes UJ-1, UJ-3.

**Functional Requirements:**

#### FR-22: Take a Quiz

A User can take a Quiz from start to finish and see a score at the end.

**Consequences (testable):**
- The final score shows correct answers out of total Questions; *partly correct* counts as half. `[ASSUMPTION]`
- Each answer is saved as it is given, so the current Weak Points are up to date even if the User leaves mid-Quiz.

#### FR-23: Score multiple-choice Questions

The system scores multiple-choice answers immediately and shows the correct option, the explanation and the Source Reference.

**Consequences (testable):**
- Feedback appears before the next Question is shown.
- A wrong answer creates a Weak Point immediately.

#### FR-24: AI feedback on short answers

The system evaluates a short-answer response against the model answer and source text, and returns a verdict (correct / partly correct / incorrect) with short feedback on what was missing. Realizes UJ-3.

**Consequences (testable):**
- Feedback is in the Document's Output Language and includes the Source Reference.
- Feedback is returned within 10 seconds. `[ASSUMPTION]`
- *Partly correct* and *incorrect* both create a Weak Point. `[ASSUMPTION]`

#### FR-25: Quiz Attempt history

The system stores each Quiz Attempt with score and per-Question results, and shows them on the course overview.

**Consequences (testable):**
- The course overview lists past Quiz Attempts with date and score, newest first.
- The course overview shows how the current Weak Point count has changed since the previous Quiz Attempt.

#### FR-26: Weak Points list

A User can see all current Weak Points for a Course, grouped by Document. Realizes UJ-3.

**Consequences (testable):**
- A Question answered incorrectly or partly correctly appears as a Weak Point; answering it correctly later removes it.
- The course overview shows the current Weak Point count.
- Each Weak Point links to its Question and Source Reference.

#### FR-27: Weak-points quiz

A User can start a Quiz composed only of their current Weak Points in a Course.

**Consequences (testable):**
- The weak-points Quiz contains every current Weak Point in the Course, in random order.
- The action is unavailable when the Course has no Weak Points.

### 4.7 Editing Study Material

**Description:** The student is the final authority on their material. Any generated item can be corrected or removed. Realizes UJ-2.

**Functional Requirements:**

#### FR-28: Edit items

A User can edit the text of any Summary point, Key Concept, Flashcard or Question (including options, correct answer and explanation).

**Consequences (testable):**
- Edited items are marked "edited by you" and keep their Source Reference.

#### FR-29: Delete items

A User can delete any individual Study Material item.

**Consequences (testable):**
- Deletion asks for confirmation; a deleted Question no longer appears in Quizzes or as a Weak Point.

### 4.8 Document Q&A

**Description:** NotebookLM-style questioning of one's own curriculum. From a Document, the User opens a Q&A Session, asks free-form questions, and gets Answers drawn only from that Document, each with Source References the User can open. Follow-up questions work within the session. The same trust rules as Study Material apply: Answers go through the grounding check, and when the Document does not contain the answer, the system says so instead of guessing. Audio or podcast overviews are not part of this feature.

**Functional Requirements:**

#### FR-30: Ask a question about a Document

A User can ask a free-form question about one Document and get an Answer in the Document's detected language (the language its text was detected as on upload; spec 6, Decision 2: the grounding check compares the Answer with that text, and Q&A works before any generation).

**Consequences (testable):**
- The Answer is based only on the Document's text; the system adds no outside knowledge (§6.3).
- When the Document does not contain the answer, the Answer says so plainly and does not guess.
- The Answer is shown within 15 seconds. `[ASSUMPTION]`
- The action is available only for Documents whose text has been extracted (FR-7).

#### FR-31: Sources and grounding for Answers

Every Answer drawn from the Document carries at least one Source Reference and passes the same grounding check as Study Material (FR-19). An Answer that says the Document does not contain the information has no Source Reference, no verification marker and no grounding check.

**Consequences (testable):**
- The User can open each referenced Page from the Answer (as in FR-18).
- An Answer not supported by its referenced Page(s) is shown with the "unverified" marker and a human-readable reason.
- An Answer that says the information is not in the Document shows neither a marker nor a Source Reference.

*(Wording updated 2026-12-01 with the product owner when Q&A was built, resolving the UX open item; spec 6, Decision 6.)*

#### FR-32: Follow-up questions within a session

A User can ask follow-up questions that build on earlier questions and Answers in the same Q&A Session.

**Consequences (testable):**
- A follow-up such as "explain that more simply" refers to the previous Answer.
- The Q&A Session is not saved: leaving the Document or reloading the page starts a new, empty session.

**Out of Scope:**
- Questions across a whole Course, saved conversation history, and audio/podcast overviews (deferred, see §9.2).

## 5. Cross-Cutting Non-Functional Requirements

- **NFR-1 Generation speed:** For a 30-page text-based PDF, the first Quiz is ready within 2 minutes of upload completing (median over 5 runs). Validates SM-1.
- **NFR-2 Secret handling:** AI provider API keys and other secrets exist only server-side; they never appear in browser code, network responses or the repository.
- **NFR-3 Authorization:** Every data access is authorized against the owning User on the server (supports FR-3).
- **NFR-4 Transport and storage:** All traffic uses HTTPS; passwords are stored with a modern salted hash.
- **NFR-5 Browser support:** Works in current Chrome, Edge, Firefox and Safari on desktop, and is usable on a phone-width screen (responsive web, no native app). `[ASSUMPTION]`
- **NFR-6 Accessibility:** Core flows (upload, review, quiz) are keyboard-operable and meet basic WCAG 2.1 AA contrast and labelling. `[ASSUMPTION]`
- **NFR-7 Norwegian quality:** Norwegian Output Language produces natural Bokmål, verified as part of the SM-2 manual review.
- **NFR-8 Observability:** Generation Jobs log duration, token usage, cost estimate and failure reason, without logging Document content. `[ASSUMPTION]`

## 6. Constraints and Guardrails

### 6.1 Privacy

- Uploaded material is sent to a cloud AI provider (local models are out of scope). The Processing Notice (FR-8) must say this clearly and name the provider.
- Users are told not to upload material containing personal data about others. `[ASSUMPTION]`
- The chosen provider must not use API data for model training. `[ASSUMPTION — verify in architecture.]`
- Basic GDPR hygiene: data minimisation and account deletion. Until FR-4 (Tier 3) ships, accounts are deleted manually on request. A full DPIA is out of scope for a course project. `[ASSUMPTION]`

### 6.2 Cost

- Generation cost per 30-page Document stays below about NOK 2 at list price, so the full user test and demo fit a small student budget.
- A per-User daily cap of 20 Generation Jobs prevents runaway cost during testing.
- A per-User daily cap of 50 Document Q&A questions (FR-30) does the same for Q&A.

### 6.3 Safety and Content Quality

- Study Material must come only from the uploaded Document. Generation instructions forbid adding outside knowledge, and FR-19 enforces it after generation.
- Text inside uploaded Documents is treated as content, never as instructions to the system (prompt-injection resistance).

### 6.4 Course Delivery Requirements (IBE160)

The course sets no requirements for tech stack, documentation format or hosting. Final assessment is a portfolio: (a) project code and functionality, 70 %, including documentation of how AI was used and how the code was quality-assured, and (b) a reflection report, 30 %, on the development process and its ethical and technological implications. The project proposal is already approved. This adds three requirements to the product work:

- **PD-1 AI-use log:** How AI tools were used during development (planning with BMad, code generation, review) is recorded as the work proceeds, not reconstructed at the end. The BMad planning artifacts in `.docs/` are part of this record.
- **PD-2 Quality assurance evidence:** Automated tests (at minimum covering FR-3, NFR-2 and the core generation and quiz flows), the SM-2/SM-3 manual quality review, and a record of code review form the documented QA.
- **PD-3 Material for the reflection report:** The ethical and technological questions this product raises are noted as they come up: sending student material to an external provider (§6.1), the risk of trusting incorrect AI output (§4.4, SM-C3), and dependency on a commercial LLM.

## 7. Platform

Responsive web application for desktop and mobile browsers. No native mobile app in v1. The user interface is in Norwegian (Bokmål); Study Material can be Norwegian or English (FR-10). Technology choices (framework, hosting, database, LLM provider) are made in the architecture step and are free, as the course mandates none. Because one person builds and runs this, architecture should favour managed services and a small number of moving parts. The brief's open decision on LLM choice — balancing quality, cost and Norwegian support — is handed to `bmad-architecture`.

## 8. Non-Goals (Explicit)

- Not a general-purpose chatbot: questions are answered only from the User's own Document, with sources (§4.8). No open-ended chat, no answers from outside knowledge.
- Not a learning management system: no Canvas or other LMS integration, no lecturer accounts.
- Not a collaboration tool: no sharing, shared decks or study groups.
- Not a full spaced-repetition system: no date-based scheduling or study plan toward an exam date.
- Not a multimedia tool: no OCR, image/figure interpretation, audio or video lectures.
- Not a commercial product: no payment, subscriptions or public launch.

## 9. MVP Scope

### 9.1 In Scope

*Everything below is v1 scope; §9.3 sets the build order and what may slip to a later tier.*

- Registration, login, logout, account deletion and strict per-User data privacy.
- Courses; upload of text-based PDFs and plain-text files; scanned-PDF detection.
- Processing Notice before first upload.
- Generation of Summaries (three Detail Levels), Key Concepts, Flashcards and Quizzes, in Norwegian or English.
- A Source Reference on every item, opening the source page, and a grounding check.
- Flashcard Review Sessions with simple repetition of missed cards.
- Quizzes with multiple choice and short answer, AI feedback, attempt history and Weak Points.
- Editing, deleting and regenerating Study Material.
- Document Q&A: free-form questions about one Document, with sourced and grounding-checked Answers (Tier 2).

### 9.2 Out of Scope for MVP

- OCR / scanned PDFs, images and figures — deferred to v2; needs a different extraction pipeline.
- Sharing and collaboration — deferred; requires a permission model beyond FR-3.
- Advanced spaced repetition and exam-date study plan — deferred to v2.
- LMS (Canvas) integration — deferred.
- Native mobile app, payments, audio/video, local LLMs — deferred.
- Lecturer mode and aggregated class analytics — long-term vision.
- Q&A across a whole Course, saved Q&A history, and audio/podcast overviews — deferred; v1 Q&A is per Document and unsaved.

### 9.3 Delivery Priority (one-developer capacity)

Scope is planned as if one person builds everything. Requirements are built tier by tier, so the product can be demonstrated end to end at each tier boundary. Working delivery date: **15 December 2026** (estimate; the official portfolio deadline is not yet announced but is expected late in the semester — update when known).

- **Tier 1 — Core loop (must ship; every brief v1 capability except regeneration, see note below):** FR-1, FR-2, FR-3, FR-5, FR-6, FR-7, FR-8, FR-9, FR-10, FR-11, FR-12, FR-13, FR-14, FR-15, FR-17, FR-18, FR-19, FR-20 (per Document), FR-21, FR-22, FR-23, FR-24, FR-26, FR-28, FR-29, plus NFR-1–NFR-4 and NFR-7.
- **Tier 2 — Completes the experience (ship if time allows, in this order):** FR-16 (regenerate), FR-27 (weak-points quiz), FR-25 (attempt history and Weak Point trend), FR-20 for a whole Course, NFR-5 (phone-width layout), FR-30–FR-32 (Document Q&A, last).
- **Tier 3 — Polish (cut first):** FR-4 (account deletion via UI; can be done manually on request in v1), text highlighting in FR-18, NFR-6 beyond basic keyboard use, NFR-8 cost telemetry beyond simple logging.

Note: the brief lists regeneration as a v1 capability. FR-16 deliberately sits in Tier 2, because deleting and re-uploading a Document (FR-9, FR-6) is an acceptable workaround in Tier 1.

## 10. Success Metrics

**Primary**
- **SM-1 Time to first quiz:** time from upload of a 30-page text-based PDF to first Quiz ready. Target: under 2 minutes (median of 5 runs). Validates FR-11–FR-15, NFR-1.
- **SM-2 Question correctness:** share of generated Questions that are correct and answerable from the source, by manual review of 50 Questions across at least 3 Documents (including at least one Norwegian). Target: ≥ 90 %. Validates FR-14, FR-19.
- **SM-3 Reference accuracy:** share of Source References that point to the correct Page, measured on the same sample. Target: ≥ 95 %. Validates FR-17, FR-19.
- **SM-4 Isolation and secrets:** automated tests showing no User can read another User's data and no secret reaches the browser. Target: 0 failures. Validates FR-3, NFR-2, NFR-3.

**Secondary**
- **SM-5 Intent to use:** fellow students in a user test (n = 5) who say they would use it for exam preparation. Target: at least 4 of 5. Validates the whole flow (UJ-1 to UJ-3).
- **SM-6 Delivery completeness:** all Tier 1 requirements (§9.3) demonstrated end to end at final delivery. Target: 100 %; Tier 2 is a bonus.
- **SM-7 Portfolio evidence:** PD-1 to PD-3 (§6.4) are complete at delivery, so the AI-use and QA documentation does not need to be reconstructed afterwards. Target: all three present and up to date at delivery.

**Counter-metrics (do not optimize)**
- **SM-C1 Volume of generated items:** more Flashcards and Questions is not better. Padding the output to look thorough lowers correctness. Counterbalances SM-2.
- **SM-C2 Speed at the cost of grounding:** skipping or weakening the grounding check (FR-19) to hit SM-1 is not acceptable. Counterbalances SM-1.
- **SM-C3 Share of items flagged "unverified":** a low number is good only if SM-2 and SM-3 hold. Hiding flags to make output look clean is a regression. Counterbalances SM-2, SM-3.

## 11. Open Questions

1. **LLM provider and model:** Which provider and model? Handed to architecture; the constraints are §6.1 (no training on data), §6.2 (cost) and NFR-7 (Norwegian quality).
2. **Course-level generation:** Should Quizzes and Summaries also be generated across a whole Course, or only per Document in v1? This PRD assumes per Document, with course-level Review Sessions and weak-points quizzes in Tier 2.
3. **UI voice:** The brief's promise is trust and a calm, focused study flow. How the interface talks about AI output (honest about uncertainty, never overselling) is handed to `bmad-ux`.
4. **Official delivery date:** Planning uses 15 December 2026 as a working estimate. Owner: project owner. Revisit when the course announces the official portfolio deadline.

## 12. Assumptions Index

- §2.3 — Persona "Ingrid" and the three journeys are drafted from the brief, not narrated by the user.
- §4.1 — Email + password authentication only; no SSO or social login.
- §4.1 FR-1 — Minimum password length 8.
- §4.1 FR-4 — Account deletion included for privacy hygiene.
- §4.2 FR-5 — Duplicate course names allowed.
- §4.2 FR-6 — Upload limits: 20 MB / 150 pages; accepted types PDF, .txt, .md.
- §4.3 FR-10 — Defaults: *standard* detail level and the Document's detected language.
- §4.3 FR-11 — Approximate summary lengths of 3 / 6 / 12 points per Section.
- §4.3 FR-13 — 15–40 Flashcards per 30 pages.
- §4.3 FR-14 — At least 10 Questions per 30 pages, about 70 % multiple choice.
- §4.5 FR-21 — A missed card reappears within 5 cards.
- §4.6 FR-22 — *Partly correct* counts as half a point in the Quiz score.
- §4.6 FR-24 — Short-answer feedback within 10 seconds; *partly correct* creates a Weak Point.
- §4.8 FR-30 — Q&A Answer shown within 15 seconds.
- §5 NFR-5 — Responsive web; current desktop browsers plus phone width.
- §5 NFR-6 — Basic WCAG 2.1 AA for core flows.
- §5 NFR-8 — Generation Job telemetry without logging Document content.
- §6.1 — Users are warned against uploading third-party personal data; provider does not train on data; no full DPIA.

*Confirmed by the user on 2026-10-19 and no longer assumptions: Summaries per Section (§4.3), flag-not-hide for uncertain items (FR-19), cost limits (§6.2), Norwegian UI (§7), delivery tiers (§9.3). Confirmed on 2026-10-22: FR-18 requires only opening the right page in v1, with no text highlighting.*
