---
title: 'Story 1.5: Tekstfiler, skannede PDF-er og språkgjenkjenning'
type: 'feature'
created: '2026-11-11'
status: 'done'
route: 'dispatch'
review_loop_iteration: 0
baseline_commit: '0260786777f0bd2f66beda84c2fcdab3e4c46488'
context:
  - '{project-root}/.docs/implementation-artifacts/epic-1-context.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Only PDFs can be uploaded, a scanned PDF ends as "Klar" with empty pages that would later be sent to the AI, and nothing records a Document's language for the Output Language default and `lang` on source text (FR6, FR7).

**Approach:** Extend Story 1.4's upload and `registerDocument` so `.txt` and `.md` files are accepted and split into fixed-size segments stored as `document_pages`, PDFs where most pages have no text end as `unsupported_scanned` with the explanatory card, and every `ready` Document gets `detected_language` (`nb` or `en`).

## Boundaries & Constraints

**Always:** Schema and bucket changes only via new migrations on dev, then `supabase gen types`. `documents.detected_language` is `text` + `check (detected_language in ('nb','en'))`, null until a Document is `ready`. All logic stays in `features/documents` (single writer); the shared limits constant gains the text types. Browser and server accept `.pdf`, `.txt`, `.md` (by extension and, when known, MIME type); the type is decided on the server from the extension plus content (PDF signature for `.pdf`; valid UTF-8 for text). Text files: decoded as UTF-8, split into segments of at most 3000 characters, preferring a paragraph, then line, then whitespace break, `page_number` from 1; a text file needing more than 150 segments is rejected like a PDF over 150 pages (object deleted, no row). Scanned PDF: a page "has text" when it has at least 20 non-whitespace characters; if more than half the pages have none, status `unsupported_scanned`, no `document_pages` rows, no `detected_language`. Language: stopword heuristic over the stored text, no new dependency; Bokmål and Nynorsk count as `nb`; ties or too little text fall back to `nb`. Card for `unsupported_scanned`: badge "Kan ikke leses" (`destructive`) and exactly "Denne PDF-en er skannet, så vi kan ikke lese teksten. Prøv en PDF med tekst.", no action besides what Story 1.6 adds. Same action shape, logging and test style as Story 1.4.

**Never:** No OCR, no AI calls, no delete action (Story 1.6), no Markdown rendering or stripping (text is stored as written). No change to Story 1.4's limits (20 MB, 150 pages). No prod migration in implementation.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Text file | 7 000-char `.txt` | `ready`, 3 pages (1–3), each ≤ 3000 chars, no text lost or duplicated | N/A |
| Markdown | `.md` with headings | stored as written, segmented like `.txt` | N/A |
| Empty text file | 0-byte or whitespace-only `.txt` | rejected in browser (0 bytes) / `extraction_failed` (whitespace only) | browser: names the file |
| Not UTF-8 | `.txt` with invalid UTF-8 | `extraction_failed` | N/A |
| Too long text | `.txt` needing 180 segments | object deleted, no row | message naming the 150-page limit |
| Wrong type | `.docx`, or `.txt` with a PDF inside | rejected (browser by name; server by content) | "Bare PDF-, .txt- og .md-filer støttes." |
| Scanned PDF | 10 pages, 8 without text | `unsupported_scanned`, no pages, card text as above | N/A |
| Mostly text PDF | 10 pages, 3 without text | `ready`, 10 pages | N/A |
| Norwegian | Bokmål or Nynorsk text | `detected_language = 'nb'` | N/A |
| English | English text | `detected_language = 'en'` | N/A |
| Unclear | numbers only / German | `detected_language = 'nb'` | N/A |

</frozen-after-approval>

## Code Map

- `features/documents/limits.ts` -- `UPLOAD_LIMITS` (PDF only), `UPLOAD_ACCEPT`, `MESSAGE_ONLY_PDF`, `checkFile`, `hasPdfSignature`, `storageFileName` (strips `.pdf`), `STORAGE_FILE_NAME_PATTERN` (ends `.pdf`), `messageTooManyPages`; generalize to the three types and replace the PDF-only message.
- `features/documents/document-input.ts` -- `parseStoragePath` uses `STORAGE_FILE_NAME_PATTERN`; must accept `.txt`/`.md` keys.
- `features/documents/register.ts` -- `registerDocumentWith`: steps 1–7 (input, user + notice, path, existing, Course, download + checks, insert `extracting`, extract + pages in batches of 50, `ready`/`extraction_failed`, `cleanText`). Branch by type after download; add scanned check and language before `ready`. Keep the Story 1.4 review fixes (23505 keeps the object, pages-insert failure → `extraction_failed`, cleanup on Course/download errors).
- `features/documents/upload-to-storage.ts` -- sets `Content-Type: application/pdf`; send the type for the file's extension.
- `features/documents/components/document-list.tsx` -- `STATUS_BADGE` already has `unsupported_scanned`; check the card text matches exactly.
- `features/documents/components/upload-area.tsx` -- uses `UPLOAD_ACCEPT` and `checkFile`; copy follows the new message.
- `supabase/migrations/20261105141000_documents_storage.sql` -- bucket `documents` allows only `application/pdf`; a new migration updates `allowed_mime_types` to add `text/plain` and `text/markdown`.
- `tests/helpers/pdf.ts` (`makeTextPdf`, `makeNumberedPdf`, `makeCorruptPdf`), `tests/unit/register-document.test.ts` (fake client records `eq`), `tests/unit/document-limits.test.ts`, `tests/isolation/documents.test.ts` -- extend; a scanned PDF can be generated as pages with empty text.

## Tasks & Acceptance

**Execution:**
- [x] `supabase/migrations/<ts>_documents_language_text.sql` -- add `documents.detected_language` with the check; update bucket `documents` `allowed_mime_types` to `application/pdf`, `text/plain`, `text/markdown` -- AD-5
- [x] `lib/supabase/database.types.ts` -- regenerate -- AD-14
- [x] `features/documents/limits.ts`, `document-input.ts` -- three types, new type message, file-name pattern and `storageFileName` keep the extension, Content-Type per extension -- FR6
- [x] `features/documents/segments.ts` -- `splitIntoSegments(text, max = 3000)` -- AD-5
- [x] `features/documents/language.ts` -- `detectLanguage(texts): 'nb' | 'en'` -- FR7
- [x] `features/documents/register.ts` -- type branch, text decode + segments, scanned rule, language on `ready` -- FR6, FR7
- [x] `features/documents/upload-to-storage.ts`, `components/*` -- Content-Type per file, card text for `unsupported_scanned` -- UX-DR10
- [x] `tests/unit/segments.test.ts`, `tests/unit/language.test.ts` -- matrix rows for splitting (boundaries, no loss, exact 3000, long word) and language (nb, nynorsk, en, unclear)
- [x] `tests/unit/register-document.test.ts`, `tests/unit/document-limits.test.ts` -- text path, invalid UTF-8, too long text, scanned and mostly-text PDFs, wrong type by content, language stored
- [x] `tests/isolation/documents.test.ts` -- A uploads and registers a `.txt` and a `.md` (`ready`, pages, `nb`/`en`) and a scanned PDF (`unsupported_scanned`, no pages); B cannot read A's text-file object -- FR3
- [x] `.docs/ai-use-log.md` -- entry -- NFR12

**Acceptance Criteria:**
- Given `npm run dev`, when an acknowledged student uploads a `.txt`, a `.md` and a scanned PDF, then the Course page shows "Klar" with the page count for the two text files and the scanned-PDF card text for the PDF.

## Implementation Notes

- Planning note (orchestrator): the dev agent writes the migration and may run `npx supabase db push --dry-run` against dev, but must not run the real `db push` or `supabase gen types`. The orchestrator applies it after the human's explicit yes. Until then, type errors caused only by the missing column are expected; report them (no hand-edited types, no casts).
- Dev agent (2026-11-11): beyond the task list, the migration adds `documents_detected_language_ready` (language only while `ready`), so later code moving a Document out of `ready` must clear it. Segments only break at a paragraph/line/space in the second half of a segment; whitespace-only runs are dropped; long words are cut without splitting surrogate pairs. `.md` accepts browser types `text/markdown`, `text/x-markdown`, `text/plain` or empty; the upload sends `text/plain` / `text/markdown` without charset. The scanned-PDF text is one constant used by the card and the upload row. `tests/helpers/pdf.ts` now writes longer page text (the 20-character rule made Story 1.4 test PDFs look scanned) and gains a scanned-PDF generator.
- Orchestrator (2026-11-11): after the human's yes, the dry run showed only `20261111120000_documents_language_text.sql`; applied to dev, types regenerated. `tsc`, `npm run lint`, `npm run build`, `npx vitest run` (16 files, 210 tests, incl. the documents isolation test on dev) pass. Matrix audit: every row is covered by passing tests in `tests/unit/segments.test.ts`, `language.test.ts`, `register-document.test.ts`, `document-limits.test.ts` and `tests/isolation/documents.test.ts`; the card and upload-row rendering need a manual browser check.
- Review patch (2026-11-11): "Filen er tom." for 0-byte files (browser and server); `accept` is `.pdf,.txt,.md` and `.txt`/`.md` also accept `application/octet-stream`; a 0-page PDF ends as `extraction_failed`; segment breaks handle CRLF and `max` must be an integer ≥ 2; new tests for the upload Content-Type, the exact scanned text, the language constraint name and the BOM (escaped). No new migrations. `tsc`, `npm run lint`, `npm run build`, `npx vitest run` (17 files, 219 tests) pass.

## Spec Change Log

## Review Triage Log

Pass 1 (2026-11-11). B = blind hunter, E = edge-case hunter, V = verification gap.

| # | Finding | Verdict | Evidence | Route |
|---|---------|---------|----------|-------|
| B1 | `database.types.ts` missing from the diff | false | Regenerated in the working tree; left out of the review diff as a generated file | reject |
| B2 | AI-use log says the migration is not applied | low | Stale lines in the Story 1.5 entry | patch (done by orchestrator) |
| B3 | Spec and sprint status disagree; logs empty | false | Sprint status is synced at presentation; deviations are in Implementation Notes; this log is filled here | reject |
| B4 | Text files over ~450 k characters are refused only after upload, with a "pages" message | low | Behaviour and message follow the frozen rule ("rejected like a PDF over 150 pages", matrix: message naming the 150-page limit); changing them edits the spec | reject |
| B5 | Whole text is split before the 150-segment check | low | Splitting 20 MB is milliseconds of work; fix adds a parameter | reject |
| B6/E8 | Empty file gets the type message | low | `checkFile` and the server return the type message for 0 bytes; misleading for a `.txt`; direct correction | patch |
| B7 | Documents from Story 1.4 have no language and old scanned PDFs stay `ready` | low | Only Documents uploaded since Story 1.4 went live; Epic 2 must treat a null language on `ready` as `nb` | defer |
| B8 | 20-character rule may mark slide decks with short titles as scanned | maybe-false | The rule is the approved frozen decision; whether real lecture decks trip it needs a real deck. Raised with the human | reject (fix edits frozen intent) |
| B9 | Read side does not expose `detected_language` | low | No consumer before Epic 2 | reject |
| B10/E7 | Display name extension not checked against the key | low | Only reachable by a crafted call on the caller's own row | reject |
| B11 | `accept` includes `text/plain`, so the picker offers `.csv`/`.json`; `text/x-markdown` missing | low | Picker shows files that `checkFile` then refuses; extensions-only `accept` is a direct correction | patch |
| B12 | Spec contradicts itself on invalid UTF-8 | false | The frozen matrix row says `extraction_failed`; "valid UTF-8" in Always describes extraction, and the code follows the matrix | reject |
| B13 | Constraint test passes on any `23514` | low | Direct assertion on the constraint name | patch |
| B14 | BOM test relies on an invisible character | low | Direct correction to an escape | patch |
| B15/E3 | 0-page PDF becomes `ready` with no pages | low | `isScanned([])` is false; direct guard | patch |
| B15 | CRLF text never finds a paragraph break | low | `\r\n\r\n` contains no `\n\n`, so Windows text breaks at lines only; direct correction plus test | patch |
| B15 | No direct tests for `isScanned` / `decodeUtf8`; no `.pdf` key with text content | false | Covered through `registerDocumentWith` tests, incl. "a .pdf that is not a PDF is refused" | reject |
| B16 | English stopwords overlap Norwegian words; comment overstates the German exclusion | low | Fallback needs ≥ 3 English hits and more than Norwegian; harmless outcome | reject |
| E1 | Scanned status update matching 0 rows still reports scanned | low | Needs a concurrent delete (none before 1.6) | reject |
| E2 | Scanned status update error leaves the row `extracting` | low | Same stuck-state class as Story 1.4's deferred item | reject (covered by the 1.4 deferred item) |
| E4/E5 | `splitIntoSegments` loops forever for `max <= 0` / splits a surrogate pair at `max = 1` | low | Only called with the default 3000; a one-line guard | patch |
| E6 | `.md` reported as `application/octet-stream` is refused in the browser | low | Some OS/browser combinations do this; the server checks content anyway; direct correction | patch |
| E9 | "No loss" claim while whitespace-only runs are dropped | low | Only whitespace is dropped | reject |
| V1 | `uploadToStorage` Content-Type per extension never tested | medium | Pre-verified: reverting to a fixed `application/pdf` keeps all tests green | patch |
| V2 | `MESSAGE_SCANNED` text and the `FileRow` scanned branch untested | medium | Pre-verified; constant assertion is direct; render test needs the deferred DOM harness | patch (constant); reject (render, covered by the Story 1.3 deferred harness item) |

## Verification

**Commands:**
- `npm run build` -- expected: succeeds, no type errors
- `npm run lint` -- expected: no errors
- `npx vitest run` -- expected: all tests pass, including the new unit tests and `tests/isolation/documents.test.ts`

**Manual checks (if no CLI):**
- Browser: upload a `.txt`, a `.md`, a scanned PDF and a `.docx`; check cards, page counts and the type message.
