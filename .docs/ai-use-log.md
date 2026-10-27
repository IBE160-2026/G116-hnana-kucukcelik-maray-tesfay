# AI-use log (PD-1)

How AI tools were used to build AI Study Buddy. One entry per story or notable
session. Kept for the IBE160 portfolio (NFR12).

---

## 2026-10-27 — Story 1.1: Registrering og innlogging på et oppsatt prosjekt

**Tool:** Claude Code (Claude Opus 5.5), BMad Method workflow (spec → dev agent → review).

**What the AI did**
- Scaffolded the project from the official `with-supabase` Next.js starter and pinned the stack versions (next 16.4.2, supabase-js 2.118.0, @supabase/ssr 0.12.7, zod, vitest, Supabase CLI).
- Removed starter features we do not need (password reset, email confirm, tutorial pages).
- Wrote the `profiles` migration (RLS policy `user_id = auth.uid()`, auto-create trigger) and a follow-up migration granting table privileges to `authenticated`, applied both to the dev project with the Supabase CLI, and generated `database.types.ts`.
- Pushed the auth config (minimum password 8, email confirmation off) to dev after reviewing the diff.
- Translated the register / log in / log out UI to Norwegian Bokmål and mapped Supabase error codes to safe Norwegian messages (no raw error text shown).
- Added the 10 verification colour tokens, `lang="nb"`, the Vitest harness, an RLS isolation test and a client-bundle secret test.

**What I (the student) did**
- Created the Supabase dev project (Stockholm) and filled in `.env.local` with the keys.
- Reviewed the spec and decided to do the full story now (incl. prod and Vercel).

**Problems the AI hit and how they were solved**
- The new Supabase project did not grant table privileges to the `authenticated` role, so even the owner could not read their own profile. Fixed with a separate grants migration; RLS still limits access to the caller's own row.
- The bundle test flagged `sb_secret_` inside supabase-js itself (a prefix check, not a key). The test now looks for the prefix followed by actual key characters.
- Next.js 16 Cache Components refused to prerender `/courses` because it reads cookies; the auth check now sits inside `<Suspense>` like the starter's protected page.

**Verification**
- `npm run build`, `npm run lint` and `npx vitest run` all pass: 50 tests in 5 files (28 unit tests for the auth messages, validation and submit logic, 4 auth tests against dev, 8 proxy tests incl. one with a real session, 8 RLS isolation tests incl. anon, 2 client-bundle tests that also scan prerendered pages).
- Every row of the spec's I/O & Edge-Case Matrix is covered by an automated test (added after the orchestrator's matrix test audit). The form error mapping and validation now live in `components/auth-messages.ts`, and the submit buttons use `aria-disabled` with a double-submit guard instead of `disabled` (UX-DR19).
- Supabase error codes checked against dev: short password → `weak_password`, duplicate email → `user_already_exists`, wrong password and unknown email both → `invalid_credentials`.

- After code review: a third migration removes insert/delete on `profiles` from `authenticated` (rows come from the trigger and the cascade) and grants `service_role` full access; logout now shows an error instead of navigating when sign-out fails.

**Still open in this story:** prod Supabase project, GitHub repo and Vercel deploy (done together with the orchestrator after review).
