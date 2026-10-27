# PRD Quality Review — AI Study Buddy

*Reviewer: rubric walker (inline, no subagents), 2026-10-19. Stakes: course project, one developer, chain-top PRD feeding UX → architecture → stories.*

## Overall verdict

The PRD has a clear thesis (verified, source-grounded practice material in minutes) and the features, counter-metrics and grounding check all serve it. The main risk was internal consistency after the one-developer re-scope: tier placement contradicted §9.1, a Tier 1 FR depended on a Tier 2 FR, and FR-19's consequence still allowed the "hide" option the user rejected. All are mechanical to fix; no phase-blockers remain.

## Decision-readiness — strong

Brief open decisions are settled explicitly (§4.3 granularity, FR-19 flagging) or handed off with constraints (Open Question 1 → architecture). The FR-16 tier trade-off is stated with its workaround.

### Findings
- **high** FR-19 consequence contradicts its own decision (§4.4) — consequence says items are "either removed or shown with a visible 'unverified' marker"; the decision is flag-not-hide. *Fix:* consequence states items are kept and flagged.

## Substance over theater — strong

One persona, three journeys, each driving specific FRs. NFRs carry product-specific thresholds. No differentiation theater (brief's honest "no moat" stance carried over).

## Strategic coherence — strong

Thesis → FR-17–FR-19 → SM-2/SM-3 → SM-C2/SM-C3 forms a closed loop. Scope kind is problem-solving MVP; tiering follows the core loop.

### Findings
- **high** §9.3 Tier 1 claims to cover "every brief v1 capability", but FR-16 (regenerate) is Tier 2; §9.1 still lists regeneration, attempt history and account deletion as plainly in scope. *Fix:* reword Tier 1 claim; annotate §9.1 with tiers.
- **medium** §6.1 cites FR-4 for GDPR hygiene, but FR-4 is Tier 3. *Fix:* state manual deletion on request as the Tier 1 fallback.

## Done-ness clarity — adequate

Most FRs have testable consequences. Several do not.

### Findings
- **high** FR-26 (Tier 1) requires showing Weak Point change "since the previous Quiz Attempt", which depends on FR-25 (Tier 2). *Fix:* move the trend consequence to FR-25.
- **medium** FR-12, FR-20, FR-22, FR-23, FR-25, FR-27, FR-29 have no testable consequences. *Fix:* add one or two each.
- **medium** FR-16 does not say what happens to Weak Points and Quiz Attempts when a Quiz is regenerated. *Fix:* add consequence.

## Scope honesty — strong

Non-Goals, Out of Scope and tiers are explicit. 17 remaining `[ASSUMPTION]` tags are all parameter-level (limits, counts, defaults) — acceptable for this stakes level; none blocks UX or architecture.

## Downstream usability — adequate

Glossary is complete and mostly used verbatim; IDs are contiguous (FR-1–29, NFR-1–8, SM-1–7, SM-C1–3, PD-1–3, UJ-1–3).

### Findings
- **medium** Glossary "Weak Point" says "answered wrong", while FR-24 makes *partly correct* create a Weak Point. *Fix:* align glossary.
- **low** §0 says assumptions are indexed in §11; they are in §12.

## Shape fit — strong

Consumer-like, UX-heavy product → UJs with a named protagonist are appropriate. Length (~8 pages) fits a course project.

## Mechanical notes

- "Working title — confirm." under the H1 is stale; the brief fixes the name.
- Assumptions Index round-trips with inline tags.
