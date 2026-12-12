---
title: 'Fix 2.1: repair summaries output instead of rejecting it (#16, #49)'
type: 'bugfix'
created: '2026-12-03'
status: 'done'
route: 'dispatch'
review_loop_iteration: 0
baseline_commit: 'b477f90fd35242943f5780b2e060577c62e93450'
context:
  - '{project-root}/.docs/implementation-artifacts/spec-2-1-sammendrag.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** `validateSummaries` (`lib/ai/summaries.ts`) returns `null` when the output breaks any one rule anywhere, and the whole summaries step then fails with `invalid_output`. Nothing is saved, and the job stops before key concepts, flashcards and quiz. Two causes are diagnosed:
- #16: a short Section got 2 points, below the `standard` minimum of 3.
- #49: several headings on one page came back as several Sections on the same page, which breaks the "no overlap" rule.

The more Sections a Document has, the more chances one rule is broken somewhere. On the text-rich 30-page Document, 4 of 5 runs failed (NFR re-measurement 2026-12-03).

**Approach:** Repair instead of reject. Code fixes every mechanical rule break deterministically, keeps everything usable, and returns `null` only when no Section survives. Every repair is logged as a content-free reason code. The prompt says that a shared boundary page is allowed.

**Decisions (product owner, 2026-12-03):**
- Approach (c) was chosen over prompt-only (a) and merging Sections (b).
- The points floor drops from the Detail Level minimum to 1. The maximum is unchanged.
- This deliberately changes Story 2.1's rule and AD-8's "output that fails validation fails the call" for summaries only.

## Boundaries & Constraints

**Always:**
- **Repair rules.** Applied in this order.
  1. Per Section: clamp `first_page` and `last_page` into `1..pageCount` (`range_clamped`, once per Section). Then, if `last < first`, swap them (`range_reversed`).
  2. Stable sort by the repaired `(first_page, last_page)`. Code `sections_reordered` (at most once) if this order differs from the model's order.
  3. Steps 3–7 then run per Section in sorted order. "Previous kept Section" means the last Section that survived step 6; a dropped Section never affects the next one.
     - Shared boundary page: `first_page == previous kept last_page` is valid and needs no repair. This covers several Sections on one page.
     - Real overlap (`first < previous kept last`): `first = previous kept last`, `last = max(last, first)`. Code `overlap_clamped`, once per Section.
  4. Points:
     - Trim the text. An empty point is dropped (`point_empty`, per point).
     - `source_pages` keeps only pages inside the Section's repaired range. `source_pages_trimmed` is counted once per point that lost an out-of-range page. If none remain, the point is dropped (`point_no_source_pages`, per point).
     - Deduplicating and sorting `source_pages`, and trimming text and title, are not repairs (as today).
  5. Point count:
     - More than `pointsRange(level).max`: keep the first `max` points (`points_truncated`, once per Section).
     - Between 1 and `min - 1`: accepted (`points_below_min`, once per Section).
  6. 0 points left: the Section is dropped (`section_empty`, once per Section).
  7. Title:
     - Trimmed. If it is empty, use a fallback in the Output Language from the repaired range: `Side X–Y` (nb) or `Pages X–Y` (en), with `Side X` / `Page X` when `X == Y`. Code `title_fallback`.
     - Why a fallback rather than dropping the Section: its points are valid, and losing them over a cosmetic field is worse than a plain title.
  8. No Section left: return `null` (`invalid_output`). Code `no_usable_section`, once.
  9. `section_index` and `point_index` are renumbered contiguously from 0 over what was kept.
- **Logging.** Only when `validate` ran, not on refusal, `max_tokens` or parse errors. `generateSummaries` logs once through `logAi`:
  - `summaries_rejected` if `validate` returned `null`;
  - `summaries_repaired` if it returned rows and at least one code was counted.

  The extra field is `repairs: { <code>: count }`. It holds codes and counts only, never titles, text or pages (NFR8).
- **Prompt.** Rule 1 of `buildSystemPrompt` says that a Section may start on the page where the previous one ends (a new heading mid-page), and that several Sections may share one page. Ranges must otherwise not overlap. The "between min and max (aim for target)" line is unchanged.
- **No migration.** The database already accepts the repaired rows:
  - `summary_points` checks `section_first_page >= 1`, `section_last_page >= section_first_page`, `source_pages` non-empty and ≥ 1, title 1–300 characters, and a unique `(document_id, section_index, point_index)`;
  - `replace_material` checks pages ≤ `page_count`;
  - nothing checks overlap between Sections.
- **UI needs no change.** The Section range is only shown as text (`formatRange` in `features/generation/components/summary-list.tsx`). `ItemSourceChip` and SourceView open each point's own `source_pages`, so two Sections that share a page display and open correctly.

**Never:**
- Change key concepts, flashcards or quiz validation. Their failure on large Documents is an accepted limitation.
- Merge Sections, or make an extra Claude call to repair.
- Log titles, point text or page numbers.
- Change `POINTS_PER_SECTION`, the schema, or the database.

## I/O & Edge-Case Matrix

| Scenario | Input | Expected |
|---|---|---|
| #49 | 6 Sections, all pages 1–1, 2 points each (`kort`) | 6 Sections kept, no `overlap_clamped` |
| #16 | Section pages 1–2 with 2 points (`standard`) | Kept, `points_below_min: 1` |
| Real overlap | (1–3), (2–5) | Second becomes 3–5; its points' pages 2 are trimmed |
| Out of order | (3–3), (1–2) | Sorted to (1–2), (3–3), `sections_reordered` |
| Too many | 12 points (`standard`) | First 9 kept, `points_truncated` |
| Bad pages | `last_page` 40 in a 30-page Document | Clamped to 30 |
| Nothing usable | Every point has pages outside its Section | `null`, `summaries_rejected` with `no_usable_section` |
| Valid output | Old-rule-compliant output, including unsorted or duplicate `source_pages` | Same rows as before, no log event |

</frozen-after-approval>

## Code Map

- `lib/ai/summaries.ts`:
  - `validateSummaries` (line ~89): rewrite to the repair rules. New optional parameters: `outputLanguage` (for the title fallback) and `report?: (code) => void`.
  - `buildSystemPrompt`: rule 1 text.
  - The header comment (lines ~21–22, "fails the call"): update it.
  - `generateSummaries`: collect the codes in the `validate` closure, then call `logAi` after `structuredCall` returns.
  - Export the `SummaryRepairCode` union.
- `lib/ai/call.ts`: reuse `logAi(event, ctx, extra)` (line ~225) and `structuredCall`. No change.
- `tests/unit/ai-gateway.test.ts`:
  - the `validateSummaries` describe (line ~371) currently asserts rejections; replace them with repair assertions;
  - the "a page outside the range → invalid_output" test (line ~339) becomes a test that is still rejected when nothing is usable;
  - the "logs never contain … model output" test (line ~466) must cover the new events.
- `tests/unit/e2e-fixture.test.ts` and `tests/e2e/fixture.ts`: the fixture must still pass unchanged (a regression guard).
- `.docs/planning-artifacts/architecture/architecture-ai-study-buddy-2026-10-19/ARCHITECTURE-SPINE.md` line ~150: add the summaries exception.

## Tasks & Acceptance

**Execution:**
- [x] `lib/ai/summaries.ts`: implement the repair rules, the codes, the logging and the prompt sentence, as specified above.
- [x] `tests/unit/ai-gateway.test.ts`: one test per repair rule and per matrix row, including:
  - renumbering;
  - the log event contains only `repairs` codes and counts;
  - valid output gives the same rows and no event;
  - the prompt contains the shared-page sentence.
- [x] `ARCHITECTURE-SPINE.md`: under "Schemas and validation", note that summaries repairs mechanical rule breaks (spec fix-2-1) and fails only when no Section is usable.
- [x] `deferred-work.md`: mark #16 and #49 as resolved by this fix, with the acceptance numbers.

**Acceptance Criteria:**
- Given the full test suite, when `npx tsc --noEmit`, `npm run lint` and `npm test` run, then all pass (apart from the documented rate-limit and short-answer flakes).
- Given `nfr-30-sider.pdf` (the text-rich 30-page Document from the 2026-12-03 re-measurement), when 5 real generations run on dev with the Story 2.4 method (`standard`, `nb`), then at least 4 of 5 jobs complete with no `invalid_output` in any step. The time and cost per run are recorded in Implementation Notes. The one-off script is never committed, and test users and files are cleaned up.

## Implementation Notes

- Dev agent (2026-12-03): `validateSummaries(output, pageCount, detailLevel, outputLanguage = "nb", report?)` implements repair rules 1–9; `SummaryRepairCode` and `fallbackSectionTitle` are exported (the code type also from `lib/ai/index.ts`). `generateSummaries` counts codes in the `validate` closure and logs `summaries_rejected` / `summaries_repaired` with `{ repairs }` only after `validate` ran. Reading of rule 4: a point whose every page lies outside the range counts both `source_pages_trimmed` and `point_no_source_pages`; a point whose `source_pages` was already empty counts only `point_no_source_pages`. Source pages are filtered against the range after the overlap clip (matrix "Real overlap").
- Verification (dev agent, PowerShell): `npx tsc --noEmit` and `npm run lint` clean. `npx vitest run`: 2148 passed, 1 failed (`tests/isolation/documents.test.ts`, sign-up `over_request_rate_limit`, the known flake); an earlier run had 12 dev-database failures (statement timeouts, 57014) in isolation tests that do not touch summaries. `tests/unit/ai-gateway.test.ts` and `tests/unit/e2e-fixture.test.ts`: 73/73. `npm run test:e2e`: 16 passed, 1 failed in the Q&A answer wait of `a11y.spec.ts` (8 then did not run); a rerun of `a11y.spec.ts` passed 11/11.
- Not done by the dev agent: the 5 real generations on dev (acceptance criterion 2). The orchestrator ran them; the product owner had already approved them in the fix assignment.
- Full verification after Pass 2 patches (orchestrator, 2026-12-03/04, PowerShell):
  - `npx tsc --noEmit` 0 and `npm run lint` 0.
  - `npm test` (build + Vitest): 2082 passed, 75 skipped, 1 failed. 4 isolation files failed on dev-database flakes: `Hook timed out in 30000ms`, a sign-up retry giving `user_already_exists`, and a slow cascade delete in `courses.test.ts`. None of them touch summaries.
  - A re-run of those 4 files alone passed 95/95.
  - `npm run test:e2e`: 25 passed, 2 skipped (as designed).
  - Cleanup: 2 leftover test users from the flaky run were deleted; 0 orphaned Storage files.
- Acceptance criterion 2 (orchestrator, 2026-12-04): 5 real generations of `nfr-30-sider.pdf` on dev, Story 2.4 method (fresh upload + `registerDocumentWith` + `startGenerationWith` + real `runJob`, `standard`, `nb`, `claude-haiku-5-5`).
  - **5 of 5 completed with no `invalid_output` in any step**, against 1 of 5 before the fix (2026-12-03).
  - Upload complete → job end: 61.8 / 65.9 / 67.5 / 70.0 / 74.9 s, **median 67.5 s**.
  - Register: 1.3–1.8 s.
  - Cost USD 0.0198–0.0207 per Document (about NOK 0.22 at 11 NOK/USD); total USD 0.10.
  - Per job: 28–30 summary points, 26–41 key concepts, 30–39 flashcards, 14–16 questions.
  - Repairs: 4 runs needed none. 1 run logged `summaries_repaired` with `overlap_clamped: 2`, `source_pages_trimmed: 8`, `point_no_source_pages: 7`, `section_empty: 1`, `points_below_min: 1` and `points_truncated: 1`; under the old rules that run would have failed.
  - **Observation:** the jobs had 28–30 summary points, against 63 in the single successful pre-fix run. The cause is unclear (one earlier data point; possibly the new prompt sentence, or Claude grouping more coarsely). The repair logs explain at most 7 lost points, in one run. Worth watching, but not a failure of this fix.
  - The one-off test file was deleted and never committed. Test users and files were cleaned up: 0 left.

## Spec Change Log

## Review Triage Log

Pass 1 (2026-12-03). Reviewers: Blind Hunter (BH), Edge Case Hunter (EC) and Verification Gap (VG).

| # | Finding | Verdict | Evidence | Route |
|---|---|---|---|---|
| VG1 | The e2e fixture guard (`tests/unit/e2e-fixture.test.ts:48`) no longer catches fixture drift, because repairs make a broken fixture pass | medium | The test calls `validateSummaries` without `report` and asserts only not-null and `source_pages`; a drifted fixture is now repaired silently | patch |
| VG2 | No test for the sort tie-break on `last_page` | low | (1–3),(1–1) without `\|\| a.last - b.last` would clip and drop the second Section; no current test fails on that | patch |
| BH1 | `deferred-work` says "fixed" before the acceptance run | low | Both status lines say "fixed in code" while AC2 is pending | patch |
| BH2 | AC2 ("no `invalid_output` in any step") conflicts with the accepted limitation on later steps | false | The accepted limitation is for large (150-page) Documents. Later steps never failed on the 30-page Document (re-measurement 2026-12-03). The fix would edit this spec, which the rules forbid | reject |
| BH3a | The AD-8 exception does not say that a partial save now happens | low | "drops … unusable points and Sections" implies it but never says the rest is saved | patch |
| BH3b | `spec-2-1-sammendrag.md` is not updated | low | Done specs are historical records. AD-8 and this spec carry the new rule | reject |
| BH4 | No limit on how much can be dropped | false | The intent decides that the call fails only when no Section survives | reject |
| BH5 | Repair counts are not stored on `ai_calls` | false | The intent forbids database changes and specifies logging via `logAi` | reject |
| BH6 | A nested Section (1–5),(2–3) → 5–5 points to the wrong page | false | `source_pages` are filtered to the repaired range, so a kept point only shows pages the model cited inside it. Points on pages 2–3 are dropped, not redirected | reject |
| BH7 | Repair counts pile up across retries | false | `structuredCall` calls `validate` once (`call.ts:702`), with no retry loop (EC confirmed) | reject |
| BH8 | A title over 300 characters is not repaired | false | The zod schema caps the title at 300 and the text at 4000 (`schemas.ts:24,29`); longer output fails parsing before `validate` | reject |
| BH9 / EC1 | `pageCount` 0 lets `first_page` 0 through | low | Unreachable: `runner.ts:524` stops a job with `pageCount === 0` before the call. Rejected as low, unlikely, and fixable only with a new guard | reject |
| BH10 | `outputLanguage` defaults to `"nb"` | low | The only production caller (`generateSummaries`) passes it. Spec choice. Unlikely to matter | reject |
| BH11 | Missing combination tests: clamp+reverse counts, bad-pages repair counts, truncation after drops | low | No test asserts these code counts or the order | patch |
| BH12 | Step comments out of order ("9" before "8") | low | `summaries.ts`: renumber; direct correction | patch |
| BH13 | The Story 2.4 NFR entry has no cross-reference or new numbers | false | The #17 entry already has the 2026-12-03 status line. The fix cross-reference is the pending `deferred-work` task | reject |

Pass 1 patches (VG1, VG2, BH1, BH3a, BH11, BH12) were applied by the dev agent and verified: `ai-gateway` and `e2e-fixture` 76/76.

Pass 2 (2026-12-03, all three layers on the patched diff). VG: no gaps. EC: no findings. BH:

| # | Finding | Verdict | Evidence | Route |
|---|---|---|---|---|
| P2-1 | (1–3),(2–4),(3–3): the clip of (2–4) to (3–4) pushes (3–3) to (4–4) and drops it | low | Real, and it follows rule 3 literally. It needs the model to send a real overlap followed by a Section on the boundary page; not seen in any diagnosis run. A fix would need a different overlap algorithm | reject |
| P2-2 | The user gets no signal when content is dropped | false | The intent decides: no UI change, and the product owner chose repair | reject |
| P2-3 | The logs cannot show how much was lost | false | `section_empty`, `point_empty`, `point_no_source_pages` and `points_truncated` already count every loss | reject |
| P2-4 | The #49 summary contradicts its new status line | low | `deferred-work` entries are append-only, and status lines supersede them. The final status update after acceptance names approach (c) | reject (handled in the acceptance update) |
| P2-5 | Stale bookkeeping: `review_loop_iteration` 0, patches not marked as applied | false / low | `review_loop_iteration` counts loopbacks, and there were none. Applied patches are now noted above | reject |
| P2-6 | Code step numbers disagree with the spec after BH12 | low | Comments "8."/"9." versus spec rules 8/9 | patch |
| P2-7 | The `validated` cast lacks a comment | low | Needed because TypeScript does not track closure assignments; without a comment it invites a breaking cleanup | patch |
| P2-8 | Awkward `validateSummaries` signature / `"nb"` default | low | Carried BH10 | reject (carried) |
| P2-9 | Code Map line numbers are stale | low | Approximate, and the fix would edit this spec | reject |
| P2-10 | The "repaired output" test depends on the shared `INPUT.pageCount` | low | Direct correction | patch |
| P2-11 | The "no summaries event" test does not assert valid-case success and matches with `includes` | low | Direct correction | patch |

## Verification

**Commands:**
- `npx tsc --noEmit`, `npm run lint` -- expected: 0 errors.
- `npm test` (from PowerShell) -- expected: all pass apart from the known flakes.
- `npm run test:e2e` -- expected: unchanged results, since the summaries fixture is still valid.

### Prod (verified 2026-12-06)

The student verified the fix in prod personally:
- They generated summaries for a real course PDF in prod. The job completed without errors.
- The summary points showed the correct source page and verification status.

No migration was needed. The fix reached prod with the Vercel deploy of merge commit `56bf85794c8b2c24b48f0b525a4c837a08788ae2`.
