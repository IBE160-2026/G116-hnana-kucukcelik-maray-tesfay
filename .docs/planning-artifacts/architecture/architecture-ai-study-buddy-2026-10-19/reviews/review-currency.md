---
review: currency (reality check of committed technology decisions)
target: ../ARCHITECTURE-SPINE.md (+ ../.memlog.md)
date: 2026-10-19
method: npm registry (`npm view`), GitHub (vercel/next.js examples/with-supabase on canary), nextjs.org, vercel.com/docs, platform.claude.com/docs, supabase.com pricing/docs
---

# Currency Review — AI Study Buddy Architecture Spine

**Verdict:** Most of it checks out. Every npm version the spine says it verified matches the registry. The starter, `after()`, `unpdf`, both Claude model IDs, structured outputs, prompt caching and the Supabase free-plan facts are all confirmed. But the stack row "tailwindcss 4.3.3 (as pinned by starter)" is wrong, and some limits the spine never researched (the Server Action / Vercel upload size cap, where Vercel Functions run, the deprecation of the `service_role` key, and jobs left stuck when `after()` hits the 300 s limit) bear directly on adopted decisions.

## Findings

### F1 — HIGH: Tailwind row says "4.3.3 as pinned by starter", but the starter pins Tailwind 3
- **Evidence:** `examples/with-supabase/package.json` on canary (last touched 2026-10-19) pins `"tailwindcss": "^3.4.1"`, `tailwindcss-animate`, `autoprefixer`, and has a `tailwind.config.ts`, which is the v3 setup. It also pins `"typescript": "^5"`, `"@types/node": "^20"` and `"eslint-config-next": "15.3.1"`, while `next`, `@supabase/ssr` and `@supabase/supabase-js` are `latest`. The registry's latest `tailwindcss` is 4.3.3 and latest `typescript` is 7.0.2. The memlog has no entry for Tailwind, so this row was assumed, not checked.
- **Risk:** An agent may "fix" the version to 4.3.3. That migrates the config and breaks the starter's shadcn/ui setup, which is a heavy task for a beginner.
- **Fix:** Change the row to `tailwindcss | ^3.4.1 (starter-pinned; do not upgrade to v4 in v1)`. Add `typescript | ^5 (starter-pinned; do not move to 7.x)` so "as pinned by starter" has a concrete value.

### F2 — HIGH: Work in `after()` shares the request's 300 s limit, and a killed job stays `running` forever
- **Evidence:**
  - Vercel Hobby with Fluid Compute allows a 300 s maximum, which is also the default (confirmed in the Vercel duration and limits docs, 2026-08-24).
  - Vercel's `waitUntil` docs: "Promises passed to `waitUntil()` will have the same timeout as the function itself. If the function times out, the promises will be cancelled." `getDeadline` is a "shared invocation deadline … includes request processing and asynchronous `waitUntil` tasks".
  - Next.js says `after` "will run for the platform's default or configured max duration of your route".
  - So the time the Server Action spends on the request and all of the `after()` work share one 300 s budget.
- **Risk:** AD-6 assumes each failing step can write `failed` and a `failure_reason`. But when the function is killed at the deadline, no code runs. The job row stays `running` with no end. The partial unique index ("one queued/running job per Document") then blocks retry, and the UI shows "running" forever. The spine's Deferred entry treats the 300 s limit only as a throughput risk.
- **Fix:** Add three things to AD-6:
  1. A `heartbeat_at`/`step_started_at` column. A `running` job whose heartbeat is older than about 330 s counts as failed with the Norwegian reason "tidsavbrudd" and can be resumed. Retry and the UI both check for this.
  2. Before starting each step, check the remaining time and stop cleanly if there isn't enough for the step.
  3. Set `export const maxDuration = 300` on the route segment that hosts `startGeneration`.

### F3 — MEDIUM: A PDF upload through a Server Action hits the 1 MB / 4.5 MB body limits
- **Evidence:** The Next.js `serverActions.bodySizeLimit` default is **1 MB**, and it can be raised. A Vercel Function has a hard **4.5 MB** request body limit (`413 FUNCTION_PAYLOAD_TOO_LARGE`). The Supabase free plan allows uploads up to 50 MB per file.
- **Risk:** AD-4 sends every mutation through Server Actions, so an upload would send the file through the function. Lecture PDFs are often larger than 4.5 MB, and raising the Next limit cannot get past Vercel's cap.
- **Fix:** Add to AD-4/AD-5:
  1. The browser uploads straight to Supabase Storage with the user-session client, under the `<user_id>/<document_id>/` path that AD-2's storage policy already protects.
  2. A Server Action then receives only the storage path. It downloads the file server-side, runs `unpdf` and writes `document_pages`.
  3. State a maximum file size in the UI.

### F4 — MEDIUM: Supabase legacy `service_role` keys are deprecated by the end of 2026
- **Evidence:** Supabase API keys docs: "Supabase is deprecating the `anon` and `service_role` keys by the end of 2026." Secret keys (`sb_secret_…`) replace them, and they still bypass RLS. The starter already uses `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, the new key style.
- **Risk:** The deprecation falls inside the project window (deadline about 2026-12-15). The spine's Config row names `SUPABASE_SERVICE_ROLE_KEY`.
- **Fix:** Rename it to `SUPABASE_SECRET_KEY` (a secret key, `sb_secret_…`) in AD-3 and Consistency Conventions → Config. The AD-14 bundle-leak test should check for this name.

### F5 — MEDIUM: "Data stays in the EU" doesn't cover where Vercel Functions run
- **Evidence:** Vercel's limits docs say Functions "run in a single region by default (`iad1`)", which is Washington DC; Hobby can change it. On Supabase, the generic "Europe" option can land in London or Zurich, which are not EU member states. The specific EU regions are eu-west-1 (Ireland), eu-west-3 (Paris), eu-central-1 (Frankfurt) and eu-north-1 (Stockholm).
- **Risk:** AD-13 promises EU storage, but document text would be processed in the US by default. Every Supabase call would also cross the Atlantic, which adds latency to each generation step.
- **Fix:** Add to AD-13:
  1. Pick a specific Supabase EU region. eu-north-1 Stockholm is closest to Norway; eu-central-1 Frankfurt also works.
  2. Set the Vercel Functions region to match: `arn1` with Stockholm or `fra1` with Frankfurt.
  3. The Processing Notice (FR-8) should still say that Anthropic processes the text outside the EU.

### F6 — LOW: Claude cost assumptions in the memlog are slightly wrong
- **Haiku 5.5 long-context pricing:** above 100,000 prompt tokens, Haiku 5.5 costs $0.50 input and $2.50 output per MTok. That is **5x** the base price, not "doubles" as the memlog says. Cache reads and writes count toward the threshold. A large Document plus a long Q&A history can cross it. Fix: count tokens in `lib/ai`, and cap the Q&A history or the Document size so prompts stay under 100K.
- **Thinking tokens:** Haiku 5.5 and Sonnet 5.5 use adaptive thinking. Default effort is `medium` on Haiku and `high` on Sonnet. Thinking tokens are billed as output, and the memlog's estimate left them out. Fix: set `effort` explicitly in `lib/ai`, for example low or medium for extraction-type steps, and log thinking tokens in the usage line.
- **Cache invalidation:** the structured-outputs docs say that changing `output_config.format` invalidates the prompt cache for that thread. Each of the five generation steps uses a different schema, so they should not be expected to share one cached document prefix. The memlog's figure for Sonnet "with caching" is optimistic. Q&A, which always uses the same schema, can still cache.

### F7 — LOW: Starter terminology and auth calls have moved on
- **Evidence:** Next 16 renamed middleware to **proxy**. The starter has `proxy.ts` plus `lib/supabase/proxy.ts`, and it calls `supabase.auth.getClaims()`, not `getUser()`. Its login and sign-up forms are client components that call `supabase.auth.signInWithPassword` / `signUp` directly, not Server Actions.
- **Fix:**
  - Consistency Conventions → Auth in UI: write "the starter's proxy redirect", not "middleware".
  - Source tree: add `proxy.ts` to `lib/supabase/`.
  - AD-4: state that the starter's client-side auth forms are an explicit exception to "all mutations are Server Actions".
  - `getUser()` in AD-4 is still valid and the stricter choice, because it is verified by the Auth server. Keep it, but say why, so agents don't "align" it with the starter's `getClaims()`.

### F8 — LOW / info: Structured-output schema limits affect the zod schemas
- **Evidence:** Structured outputs are GA with no beta header, and `claude-haiku-5-5` and `claude-sonnet-5-5` are both listed as supported. The TypeScript SDK has `zodOutputFormat` (`@anthropic-ai/sdk/helpers/zod`) together with `client.messages.parse()`. The JSON Schema subset does **not** support `minLength`/`maxLength`, `minimum`/`maximum`, or array `minItems` above 1. `additionalProperties` must be `false`.
- **Effect:** AD-8's page-range check for "non-empty `source_pages`" must happen in zod or code after parsing, not in the schema sent to the API. AD-8 already says "validated before insert", so this is consistent. It is worth noting in `lib/ai` so nobody puts `.min()`/`.max()` on page numbers and expects the API to enforce them.

## Confirmed (no action)

| Claim in spine / memlog | Result | Source |
| --- | --- | --- |
| next 16.4.2 | Matches latest (modified 2026-10-17) | npm |
| @supabase/supabase-js 2.118.0 | Matches latest | npm |
| @supabase/ssr 0.12.7 | Matches latest; peer `@supabase/supabase-js ^2.114.0` | npm |
| supabase CLI 2.121.0 | Matches latest | npm |
| @anthropic-ai/sdk 0.135.0 | Matches latest | npm |
| unpdf 1.9.1 | Matches latest; `engines.node >=22` | npm |
| zod 4.6.7, vitest 5.0.5, @playwright/test 1.64.1 | Match latest | npm |
| Node 24.x on Vercel | 24.x is Vercel's default (22.x also available); local node v24.21.0 | vercel.com/docs node-js-versions |
| `with-supabase` example exists, uses `@supabase/ssr` and password auth | Yes: `lib/supabase/{client,server,proxy}.ts`, `signInWithPassword`, auth pages login/sign-up/forgot-password/update-password/confirm; active (commits 2026-10-08, 2026-10-19) | github.com/vercel/next.js |
| `after()` is stable and usable in Server Actions | Stable since v15.1.0; works in Server Functions; on Vercel it is implemented with `waitUntil` | nextjs.org/docs/app/api-reference/functions/after |
| Vercel Hobby max duration 300 s with Fluid Compute | Confirmed: 300 s default and maximum on Hobby (but see F2: shared with `after()`) | vercel.com/docs/functions/limitations |
| `unpdf` per-page text in Node/serverless | `extractText(pdf)` without `mergePages` returns `string[]` per page plus `totalPages`; serverless PDF.js build with inlined worker; Node 22+ | unpdf README |
| `claude-haiku-5-5`, `claude-sonnet-5-5` exist | Yes, current models. Retirement not before 2027-10-07 / 2027-09-28. 1M context, 128K max output | platform.claude.com models overview |
| Pricing Haiku 5.5 $0.10/$0.50, Sonnet 5.5 $2/$10 | Confirmed (Haiku for prompts up to 100K; see F6) | platform.claude.com pricing |
| Structured outputs `output_config.format` on both models | GA, both listed | platform.claude.com structured-outputs |
| Prompt caching on both models | Supported on all active models; minimum 512 tokens for Haiku 5.5 and Sonnet 5.5; TTL 5 min (default) or 1 h | platform.claude.com prompt-caching |
| Citations incompatible with structured outputs (memlog, AD-5 rationale) | Confirmed: combining them returns a 400 | platform.claude.com citations |
| Supabase free plan: 2 projects, pause after 7 days idle | Confirmed ("paused after 1 week of inactivity"; 2 active projects; paused ones don't count) | supabase.com/pricing |
| Supabase free storage (memlog: "500 MB–1 GB, sources disagree") | Settled: **1 GB** file storage, **50 MB** max per file, 500 MB DB, 5 GB egress, no automatic backups | supabase.com/pricing |
| Supabase Realtime on free plan | Yes: 200 concurrent connections, 2M messages/month | supabase.com/pricing |
| Supabase EU regions | Ireland, Paris, Frankfurt, Stockholm (see F5 on the generic "Europe" option) | supabase.com/docs regions |

## Not confirmed (still open)

- **Supabase free plan region choice:** the regions page doesn't say which regions are offered on the free tier. In practice the region is chosen when a project is created on any plan, but confirm this in the dashboard when creating `dev`/`prod`.
- **Anthropic data retention and no-training terms:** already Deferred in the spine and blocking the FR-8 text. Not re-checked here.
- **Whether prompt caching works together with `output_config.format`:** the docs only say that changing the format invalidates the cache. Verify on the first Q&A calls by checking `cache_read_input_tokens > 0`.
- **Starter dependency set at generation time:** `next`/`@supabase/*` are `latest` in the example, so the generated `package.json` will resolve to whatever is current then. The spine already says the starter's pins take precedence, which is correct. Fix only the incorrect Tailwind row (F1).
