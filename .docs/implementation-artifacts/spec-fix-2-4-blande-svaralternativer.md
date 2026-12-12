---
title: 'Fix 2.4: shuffle multiple-choice options so the correct answer is not predictable'
type: 'bugfix'
created: '2026-12-06'
status: 'done'
route: 'dispatch'
review_loop_iteration: 0
baseline_commit: '53ee6e966345e7717b9c2c605269bc116c894bfa'
context:
  - '{project-root}/.docs/implementation-artifacts/spec-2-4-generere-quiz.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The code never changes the order of a multiple-choice question's options. `validateQuiz` (`lib/ai/quiz.ts`) trims and checks them, and then `options`/`correct_option` are saved exactly as Claude returned them. The UI shows them in database order. So Claude alone decides where the correct answer goes, and it tends to put it early:
- dev, read-only, 2026-12-06: positions 0/1/2/3 = 6/5/0/1 of 12, so 11 of 12 at 0–1;
- the student noticed the same pattern in prod.

A student can learn to guess, and the quiz stops measuring understanding.

**Approach:**
- After `validateQuiz` has accepted the output, shuffle each multiple-choice question's four options with Fisher–Yates and move `correct_option` to wherever the correct option text ends up.
- Add two prompt rules so that no text depends on position.
- Only new generations are affected.

**Decisions (product owner, 2026-12-06):**
- Fix now as a small bugfix story.
- Use a proper uniform shuffle (Fisher–Yates).
- Add two prompt rules: the explanation never refers to an option by letter or position, and there are no "all/none of the above" options.

## Boundaries & Constraints

**Always:**
- **Shuffle after validation.** Every existing check runs exactly as today, on the model's order: count, share, trimmed non-empty options, `optionsDistinct`, `correct_option` 0–3, explanation. The shuffle is applied only to rows of an accepted output.
  - Rationale: all the checks are order-independent, so rejection behaviour stays identical, and no randomness is spent on output that is thrown away.
  - The shuffle runs on the trimmed options. `correct_option` becomes the new index of the correct option's text.
- **Fisher–Yates.** For `i` from 3 down to 1, `j = min(i, floor(random() * (i + 1)))`, then swap `i` and `j`.
  - The `min` guards a `random` that returns 1; `random` is expected to return values in [0, 1).
  - `random` is an optional last parameter of `validateQuiz` (`() => number`, default `Math.random`). Tests inject a deterministic generator; `generateQuiz` passes nothing.
  - Call order: 3 calls per multiple-choice row (`i` = 3, 2, 1), rows in position order. Short-answer rows consume none.
  - Each of the 24 permutations is equally likely for a uniform `random`.
- **Short-answer rows** are unchanged.
- **Prompt (`buildQuizPrompt`, rule 3)** gets two added sentences:
  - The explanation must never refer to an option by letter or position (for example "option A", "the first option"); it names the correct content instead.
  - No option may refer to other options ("all of the above", "none of the above", "both A and B"), because the options are shuffled.
- **No migration.** The `questions` columns and `replace_material` are unchanged; a shuffled row has the same shape and constraints.
- **No UI change.** The quiz session, feedback and Weak Points render `options` in stored order, which is now the shuffled order. The answer check compares the chosen index with the stored `correct_option`, so it stays consistent.
- **Existing questions** in the database are untouched. Material edit (Story 4.1) and the weak-points quiz (5.2) reuse stored rows as they are.
- **Tests that assert a stored `correct_option` or an option order** from a fake Claude reply switch to asserting content: the stored `options` equal the reply's options as a set, and `options[correct_option]` equals the reply's correct text. Alternatively they inject a deterministic `random` where they call `validateQuiz` directly.
  - E2E needs no change: it picks options by text.

**Never:**
- Shuffle in the UI or at read time.
- Change existing rows.
- Change the validation rules or the schema.
- Use a sort-based or otherwise biased shuffle.

## I/O & Edge-Case Matrix

| Scenario | Input | Expected |
|---|---|---|
| Content kept | MC `["A","B","C","D"]`, correct 0 | Stored options are a permutation of A–D; `options[correct_option] === "A"` |
| Trim first | `[" A ","B","C","D"]` | Shuffled options are the trimmed texts |
| Deterministic | Injected `random` | Exact, reproducible order and index |
| Uniform | 40,000 shuffles with a seeded generator | Correct-answer position: chi-square vs 25 % each below 16.27 (df 3, p = 0.001). All 24 permutations occur, each within ±10 % of 1/24 |
| Rejected output | Duplicate options, or `correct_option` 4 | `null` exactly as today; `random` never called |
| Short answer | `short_answer` row | Unchanged |
| Prompt | `buildQuizPrompt` | Contains both new rules |

</frozen-after-approval>

## Code Map

- `lib/ai/quiz.ts`:
  - `validateQuiz` (~line 108): add the `random` parameter. After the loop has built all rows, shuffle each multiple-choice row. A helper `shuffleOptions(options, correct, random)` returns `{ options, correct_option }`; export it for tests.
  - `buildQuizPrompt` rule 3 (~line 177): the two sentences.
  - Header comment: mention the shuffle.
- `tests/unit/quiz.test.ts`:
  - The "rows: all eight keys…" test (~line 160) expects `options` in order and `correct_option: 0`. Inject a deterministic `random`, or assert content.
  - Add the matrix tests.
- `tests/unit/e2e-fixture.test.ts` (~line 75, "multiple choice at 0 (correct 0)"): assert by content, `options[correct_option]` equal to the correct text of `QUIZ_ANSWER`.
- `tests/isolation/generation.test.ts`, test "A starts a job…" (~line 277). It breaks at ~379 (`options` order) and ~403 (`correct_option: 0`).
  - Add `options` to the admin select at ~398.
  - Assert that `options` sorted equals `["A0","B0","C0","D0"]`.
  - Assert `options[correct_option] === "A0"` (the reply's correct option 0).
- Verified unaffected:
  - `regenerate.test.ts` and `generation-runner.test.ts`: they inject mocked rows, so `validateQuiz` never runs.
  - `generation-report.test.ts` and the grounding test in `generation.test.ts` (~1734): they assert only verification fields.
  - The isolation tests `quiz`, `short-answer`, `weak-points`, `weak-points-quiz` and `quiz-history`: they insert through `replace_material` directly.
- Do not change:
  - `tests/e2e/*` (picks options by text);
  - `tests/e2e/mobile-seed.ts` (inserts rows directly);
  - `features/quiz/*`;
  - migrations.
- The uniformity test uses an inline mulberry32 generator (the repo has none).

## Tasks & Acceptance

**Execution:**
- [x] `lib/ai/quiz.ts`: shuffle after validation, the `random` parameter, `shuffleOptions`, the prompt sentences, as specified.
- [x] `tests/unit/quiz.test.ts`: one test per matrix row. The uniformity test uses a seeded generator, so it is deterministic and never flaky.
- [x] `tests/unit/e2e-fixture.test.ts`, `tests/isolation/generation.test.ts`, and any other test listed in the Code Map that breaks: switch to content assertions.

**Acceptance Criteria:**
- Given the full suite, when `npx tsc --noEmit`, `npm run lint`, `npm test` and `npm run test:e2e` run, then all pass, apart from the documented dev-database and rate-limit flakes.
- Given `nfr-30-sider.pdf` on dev, when 3 real generations run with the Story 2.4 method (`standard`, `nb`), then:
  - the stored `correct_option` positions of every multiple-choice question are counted at database level;
  - Claude's raw `correct_option` from the same replies is counted for comparison. The one-off script taps it before the shuffle by passing a `RunOptions.generateQuiz` override that calls the real `generateQuiz` with `ctx.client` wrapped, so the stream's `finalMessage` records `parsed_output.questions[].correct_option`. Only the indices are recorded, never content;
  - the stored distribution has a chi-square vs uniform below 11.34 (df 3, p = 0.01).

  Both distributions are recorded in Implementation Notes. The one-off script is never committed, and test users and files are cleaned up.

## Implementation Notes

- Known risk (planning): nothing checks in code that Claude follows the two new prompt rules. An explanation such as "alternativ A er riktig" would be wrong after the shuffle. This is accepted by the frozen decisions (prompt rules only, no code check). It can be spot-checked in the acceptance run by reading a few stored explanations locally.
- Dev agent (2026-12-06): Implemented the three execution tasks. `lib/ai/quiz.ts`: `shuffleOptions(options, correct, random)` (exported; Fisher–Yates with the `min` guard, does not mutate its input), `validateQuiz(output, pageCount, random = Math.random)`, which shuffles multiple-choice rows only after every check has passed; the two prompt sentences are added to rule 3, and the header comment is updated. Tests: `quiz.test.ts` gets an identity `random` for the "rows: all eight keys" test and a new "option shuffle (fix 2.4)" block covering every matrix row, plus call order (21 calls for 7 MC rows; the first 3 shuffle row 0), the `random() = 1` guard, no input mutation, and the prompt rules. The uniformity test uses mulberry32 with seed 20261206 over 40,000 shuffles. `e2e-fixture.test.ts` and `isolation/generation.test.ts` now assert by content (the admin select adds `options`). No other test needed a change. Verification: `npx tsc --noEmit` exit 0; `npm run lint` exit 0; `npm test` (PowerShell) 2,166 of 2,169 passed. The 3 failures were `documents.test.ts` (sign-up rate limit) and two in `short-answer.test.ts` (parallel cap 6 > 5, a 30 s timeout); all three files, together with `generation.test.ts`, passed on a rerun (111/111). `npm run test:e2e`: 25 passed, 2 skipped. Not done: the acceptance run with 3 real generations on dev (real Claude calls, chi-square < 11.34), which is left for the orchestrator.
- Final verification (orchestrator, 2026-12-06, after both review passes): `npx tsc --noEmit` 0; `npm run lint` 0; `npm test` 2,171 of 2,171 passed (115 files, no flakes); `npm run test:e2e` 25 passed, 2 skipped.
- **Acceptance (2026-12-06, dev, `nfr-30-sider.pdf`, `standard`/`nb`, Story 2.4 method, one-off script deleted afterwards).**
  - Three generations completed, in 88, 76 and 75 s, with 10, 16 and 11 multiple-choice questions (n = 37).
  - Claude's raw `correct_option` (tapped before the shuffle) at positions 0/1/2/3: **12/12/12/1**, chi-square 9.81.
  - Stored `correct_option` (database): **11/11/9/6**, chi-square **1.81**, below 11.34, so the criterion is met.
  - In all 37 rows `options[correct_option]` is set.
  - Pattern counts over the stored rows: position references in explanations 0, letter or position references in question text 0, "all/none of the above"-style options 0.
  - Baseline before the fix: dev 6/5/0/1 (n = 12).
  - The raw tap shows that Claude's placement varies between runs (one run 9/5/2/0, another 0/2/7/1) and almost never uses position 3. The stored order no longer depends on it.
  - One extra attempt was excluded. Its `runJob` returned with the job still `running` and no quiz rows, and its events were muted, so the cause is unknown. In this code path that state means either a step returned `cancelled` or both status writes failed; it is not the shuffle, because a shuffle error would have marked the job `failed`. A replacement run with event logging completed every step normally (summaries → key_concepts → flashcards → quiz → grounding → completed).
  - Test users left: 0; orphaned storage files: 0.

## Spec Change Log

## Review Triage Log

Pass 1 (2026-12-06):

| # | Layer | Finding | Verdict | Route / evidence |
|---|---|---|---|---|
| 1 | edge | `random()` NaN/negative gives `undefined` options | low | reject: production passes `Math.random` (always in [0,1)); tests inject valid generators; a guard adds complexity for an unreachable case |
| 2 | edge | `order.indexOf(correct)` may return −1 | false | `validateQuiz` rejects `correct_option` outside 0–3 before shuffling, and `order` is a permutation of 0–3, so the index is always found |
| 3 | edge | No code check that explanations avoid position references | medium | reject: the frozen PO decision is prompt rules only, with no code check (risk accepted in Implementation Notes); counted in the acceptance run |
| 4 | edge | No code check for "all/none of the above" options | medium | reject: same frozen decision as #3; counted in the acceptance run |
| 5 | edge | Removing `options` from the user-A read means owner access to options is no longer checked | medium | patch: assert the sorted options on the user-A read |
| 6 | blind | Prompt examples are English only, though output is usually `nb` | medium | patch: make both rules explicitly language-independent |
| 7 | blind | No code check / logging that the prompt rules work | medium | reject: same as #3 (frozen decision); measured in the acceptance run |
| 8 | blind | `shuffleOptions` does not validate `correct` or `random` | low | reject: same as #1 and #2; the only caller validates first |
| 9 | blind | "3 calls per row" is hardcoded instead of `OPTION_COUNT − 1` | low | reject: the schema fixes four options; the spec states 3 |
| 10 | blind | "content kept" and "every MC row" tests use real `Math.random` (not reproducible) | low | patch: seeded or exhaustive; cheap, and the spec asks for deterministic tests |
| 11 | blind | The "deterministic" test does not pin seeded output | false | the same test pins exact results for `sequence([0])` → `["B","C","D","A"]`/3 and `sequence([0.5])` → `["A","D","B","C"]`/0 |
| 12 | blind | Null checks in the post-loop `.map` could silently skip the shuffle | false | the loop always builds multiple-choice rows with non-null `options`/`correct_option`; the checks only narrow the type |
| 13 | blind | No unit test shows that `generateQuiz` shuffles on the default path | low | reject: the isolation test `generation.test.ts` covers the stored content through the real `generateQuiz`, and E2E grades by text |
| 14 | blind | `expect(E2E_CORRECT_OPTION).toBe(0)` is misleading after the shuffle | low | reject: cosmetic; it pins the fixture reply's index, which the new comment above it explains |
| 15 | blind | Existing quizzes keep the bias; no follow-up recorded | false | out of scope by the frozen PO decision ("Existing questions … untouched") |
| 16 | blind | Acceptance results are not recorded | false | the acceptance run is a later step of this workflow; results go into Implementation Notes |
| 17 | verification-gap | No gaps found | — | — |

Pass 1 outcome: #5, #6 and #10 patched (the owner-read assertion; "in any language" plus Norwegian examples in rule 3; the content tests now exhaustive over the 24 permutations or seeded, with one default-path call kept).

Pass 2 (2026-12-06):

| # | Layer | Finding | Verdict | Route / evidence |
|---|---|---|---|---|
| 18 | edge | `random()` NaN/negative | low | carried #1: reject |
| 19 | edge | `shuffleOptions` with `correct` out of range | low | carried #8: reject |
| 20 | verification-gap | The production path (`generateQuiz` → default `Math.random`) is never shown to shuffle; an identity order passes every content-only test | medium | patch (pre-verified gap): spy on `Math.random` in the mocked `generateQuiz` test; assert the call count and the rotated order |
| 21 | blind | `generateQuiz` is not shown to shuffle | medium | same as #20 → patch |
| 22 | blind | The prompt rule is unchecked in code | medium | carried #7: reject (frozen decision) |
| 23 | blind | Existing quizzes not addressed; backfill unsafe because attempts store indices | false | carried #15: out of scope by PO decision; the trade-off goes in the user report |
| 24 | blind | E2E constant asserts / `tests/e2e/fixture.ts` wording say "correct at 0" | low | carried #14: reject (reply indices; E2E clicks by text) |
| 25 | blind | "3 calls" hardcoded | low | carried #9: reject |
| 26 | blind | Dead null checks in the shuffle map | false | carried #12 |
| 27 | blind | The isolation test no longer checks that `correct_option` is an integer 0–3 | low | reject: a null or out-of-range value makes `options[correct_option]` undefined, which fails `toBe("A0")`; only the message is less clear |
| 28 | blind | Prompt examples not keyed by `OutputLanguage` | low | reject: only `nb`/`en` exist, and both are covered by the "in any language" wording |
| 29 | blind | The uniformity bounds are only stable with the fixed seed; no comment says so | low | reject: cosmetic; the test already uses a named fixed seed |

Pass 2 outcome: #20/#21 patched. A new test, "the production path shuffles with Math.random (fix 2.4)", spies on `Math.random` (returning 0), asserts (OPTION_COUNT − 1) × 7 = 21 calls, and asserts row 0 = `["B0","C0","D0","A0"]` with `correct_option` 3 → "A0". No further review loop: every remaining finding is carried, low or false.

## Verification

**Commands:**
- `npx tsc --noEmit`, `npm run lint` -- expected: 0 errors.
- `npm test` (from PowerShell) -- expected: all pass apart from the known flakes.
- `npm run test:e2e` -- expected: unchanged results.

### Prod (verified 2026-12-06)

The student tested the fix manually in prod. At first the correct answer seemed to land on the last option suspiciously often. With the student's explicit approval, a read-only count was then run against real prod data: Management API with `read_only: true`, counts and timestamps only, no content. Multiple-choice questions were split on `created_at` against the push of merge commit `2081c97` (2026-12-06 15:00:57 UTC). No question had been edited by the user.

| Group | Jobs | Positions 0/1/2/3 | n | Chi-square (df 3) |
|---|---|---|---|---|
| Before the fix | 14 | 49/19/10/2 | 80 | 63.3 (strongly skewed towards 0) |
| After the fix | 2 | 3/2/3/8 | 16 | 5.50 (p ≈ 0.14, not significant) |

- Combined with the dev acceptance run (11/11/9/6), the shuffled data come to 14/13/12/14 (n = 53), which is close to uniform.
- The apparent skew came from one job with 5 of 7 answers at one position (about 5 % chance under a uniform shuffle when any position may stand out).
- The code review found no defect:
  - `shuffleOptions` is a correct Fisher–Yates using unseeded `Math.random`.
  - Nothing sorts or reverses the options.
  - `replace_material` stores them in order.
  - The UI renders them in stored order.

Conclusion: the fix works, there is no code defect, and the observation was noise in a small sample. A new read-only count at about 60 or more post-fix questions can be run later if wanted; it is not planned.

No migration was needed. The fix reached prod with the Vercel deploy of merge commit `2081c97`.
