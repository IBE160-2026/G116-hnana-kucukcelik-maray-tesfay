---
title: 'Story 1.1: Registrering og innlogging på et oppsatt prosjekt'
type: 'feature'
created: '2026-10-27'
status: 'done'
route: 'dispatch'
review_loop_iteration: 0
baseline_commit: 'NO_VCS'
context:
  - '{project-root}/.docs/implementation-artifacts/epic-1-context.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** There is no code yet. A student cannot get a private account, and later stories have no project, schema discipline, theme or test harness to build on.

**Approach:** Scaffold from the official `with-supabase` starter into the repo root, pin the Stack, wire it to the Supabase `dev` project, and turn the starter's auth into Norwegian register / log in / log out with a `profiles` table under the AD-2 RLS pattern. Add the theme tokens, `lang="nb"`, the Vitest harness (isolation + bundle-secret tests) and the PD-1 log.

## Boundaries & Constraints

**Always:** Starter `package.json` wins over the Stack table where it pins. Schema only via `supabase/migrations/*.sql` + CLI, then `supabase gen types`. Only `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` are public; secrets only in git-ignored `.env.local` (and Vercel env). UI strings Norwegian Bokmål, "du" form, directly in components. Stock shadcn neutral theme untouched.

**Never:** No route handlers (`app/**/route.ts`). No password-reset / update-password / email-confirm flows (no FR; email confirmation is off). No Tailwind v4 upgrade. No dashboard schema edits. No i18n framework. No Course/upload features (Stories 1.2+).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Register OK | new email, password ≥ 8, repeat matches | account + `profiles` row created, logged in, lands on `/courses` | N/A |
| Short password | password < 8 chars | not submitted / rejected | "Passordet må ha minst 8 tegn." |
| Email taken | registered email | no new account | "Det finnes allerede en konto med denne e-postadressen." |
| Login wrong | unknown email or wrong password | stays on login | generic "Feil e-post eller passord." (same for both) |
| Logged out | visit `/courses` | redirect to `/auth/login` via `proxy.ts` | N/A |
| Cross-user | User B selects/updates User A's `profiles` row | 0 rows returned / affected | N/A |

**Decision (2026-10-27): full story now.** The user creates Supabase `dev` + `prod` projects (Stockholm, `eu-north-1`), a GitHub repo and a Vercel project, guided step by step; account creation and pasting keys are the user's own actions. The migration and auth config are applied to dev, then prod. Vercel Production (prod env vars, Functions in `arn1`) deploys from the GitHub repo; Preview uses dev env vars.

</frozen-after-approval>

## Code Map

- `(repo root)` -- contains only `.claude/`, `.docs/`, `_bmad/`; not a git repo. `create-next-app` refuses non-empty dirs → scaffold into the scratchpad, then move files into the root.
- Starter auth to keep: `lib/supabase/{client,server}.ts`, `proxy.ts` (+ its session helper), `components/{login-form,sign-up-form,logout-button}.tsx`, `app/auth/{login,sign-up}`. `sign-up-form` sets `emailRedirectTo` and routes to `/auth/sign-up-success` — remove both. Starter forms render `error.message` raw.
- Starter files to delete: `app/auth/{forgot-password,update-password,confirm,sign-up-success,error}`, `components/{forgot-password-form,update-password-form,auth-button}.tsx`, tutorial/hero/logo/deploy-button/env-var-warning components, `app/protected` (incl. its layout/nav). Re-check with a grep for imports after deleting.
- New: `app/courses/page.tsx` (protected placeholder home), `supabase/`, `lib/supabase/database.types.ts`, `tests/`, `.docs/ai-use-log.md`, `vercel.json`.
- Tools present: Node 24.21, npm 11.19, git 2.56. Supabase CLI not installed → add as devDependency, run via `npx supabase`. Shell is Windows: run CLI output redirects in Git Bash (PowerShell 5.1 `>` writes UTF-16).

## Tasks & Acceptance

**Execution:**
- [x] `(root)` -- scaffold `with-supabase` in scratchpad; move everything except `.git` and `node_modules` into root; `git init`; `.gitignore` covers `.env*.local` and `.claude/settings.local.json`; pin `next@16.4.2`, `@supabase/supabase-js@2.118.0`, `@supabase/ssr@0.12.7`, `zod`, `vitest`, `supabase` CLI to Stack versions (exact, replacing any `latest`); `npm install` -- AD-1
- [x] **User step (guided)** -- create Supabase `dev` project (eu-north-1); `npx supabase login`; `npx supabase link --project-ref <dev>` (DB password); write `.env.local` with URL, publishable key, `SUPABASE_SECRET_KEY` -- prerequisite for every task below
- [x] `supabase/config.toml` -- `npx supabase init`; `[auth] minimum_password_length = 8`, `[auth.email] enable_confirmations = false`; `site_url` for dev = `http://localhost:3000`, prod values in a `[remotes.prod]` block keyed by its `project_id`; `npx supabase config push` -- AD-1
- [x] `supabase/migrations/<ts>_profiles.sql` -- `public.profiles(user_id uuid primary key references auth.users on delete cascade, created_at timestamptz not null default now())`; RLS on; one policy `for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())`; trigger fn `security definer set search_path = ''` inserting into `public.profiles`, `after insert on auth.users`; `npx supabase db push` -- AD-2
- [x] `lib/supabase/database.types.ts` -- `npx supabase gen types typescript --linked --schema public > lib/supabase/database.types.ts` (Git Bash, UTF-8) -- AD-14
- [x] `components/sign-up-form.tsx`, `components/login-form.tsx`, `components/logout-button.tsx`, `app/auth/*` -- Norwegian copy; client check ≥ 8 chars and repeat match; map `user_already_exists` / `weak_password` to the matrix messages; any other sign-up error → "Noe gikk galt. Prøv igjen."; every login error → generic message; never render `error.message`; redirect to `/courses` on success -- FR1, FR2
- [x] `proxy.ts` -- unauthenticated users on any route except `/` and `/auth/*` → `/auth/login` -- FR2
- [x] `app/page.tsx`, `app/layout.tsx`, `app/courses/page.tsx` -- Norwegian landing with "Logg inn" / "Registrer deg"; `<html lang="nb">`; Norwegian metadata; protected `/courses` placeholder with "Logg ut" -- UX-DR2, UX-DR18
- [x] `app/globals.css`, `tailwind.config.ts` -- 10 CSS variables in `:root` (the DESIGN.md names, light and `-dark`), each mapped in `theme.extend.colors` as `'status-verified': 'var(--status-verified)'` etc.; change nothing else -- UX-DR1
- [x] `vitest.config.ts`, `tests/isolation/profiles.test.ts` -- load `.env.local` (`loadEnv` from vite); two `persistSession:false` clients sign up random addresses on a domain Supabase's validator accepts (check on first run); positive control: A reads its own row (1 row); B: select → 0 rows, `update(...).select()` → `[]`, insert with A's `user_id` → RLS error, delete → A's row still exists; `afterAll` deletes both users with a test-only admin client from `SUPABASE_SECRET_KEY` -- FR3, AD-15
- [x] `tests/security/client-bundle.test.ts` -- assert `.next/static` exists and has files (fail otherwise, telling to run `npm run build`); no file contains `SUPABASE_SECRET_KEY`, `ANTHROPIC_API_KEY`, `AI_MODEL`, `sb_secret_`, or the actual secret value from env -- NFR2
- [x] `.docs/ai-use-log.md` -- PD-1 log, first entry for this story -- NFR12
- [ ] `vercel.json`, prod rollout -- `regions: ["arn1"]`; after dev is green: user creates `prod` project; link prod, `db push` + `config push`; push repo to GitHub; user imports it in Vercel and sets Production env vars (prod) and Preview env vars (dev); set prod `site_url` to the Vercel URL -- AD-13

**Acceptance Criteria:**
- Given the dev project and `.env.local`, when `npm run dev` runs, then register → `/courses` → log out → log in works in Norwegian.
- Given `npx supabase db push`, when the migration applies to dev, then `profiles` exists with RLS on and a row per new user.
- Given the repo, when `git status` lists tracked files, then no secret or `.env.local` is among them.
- Given the Vercel Production URL, when a visitor registers and logs in, then it works against the `prod` project over HTTPS.

## Implementation Notes

- Planning note (orchestrator): the user step is done before implementation starts — the dev project exists and `.env.local` already sits in the repo root with `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_DB_PASSWORD`, `SUPABASE_DEV_PROJECT_REF` and `SUPABASE_ACCESS_TOKEN`. There is no interactive `supabase login` (non-TTY shell): export `SUPABASE_ACCESS_TOKEN` from `.env.local` into the environment of each CLI command instead. Do not overwrite or print it; read the DB password from it for `supabase link -p`. The implementer does every task through dev and leaves the last task (prod rollout, GitHub, Vercel) unticked: the orchestrator does it with the user after review.

## Spec Change Log

## Review Triage Log

Pass 1 (2026-10-27). B = blind hunter, E = edge-case hunter, V = verification gap, O = orchestrator during verification.

| # | Finding | Verdict | Evidence | Route |
|---|---------|---------|----------|-------|
| B1/E5 | Prod sign-up shows "Noe gikk galt" if prod requires email confirmation | maybe-false (medium if true) | Base `[auth.email] enable_confirmations = false`; whether `config push` to `[remotes.prod]` inherits it is settled by the prod config-push diff | resolved |
| B2 | ui components / database.types missing from diff | false | Files exist on disk; the orchestrator excluded them from the review diff | reject |
| B3/E12 | `authenticated` may delete/insert its own profile row | low | Grants migration grants insert/delete; trigger is the only intended writer; direct revoke | patch |
| B4 | No test for `anon` access to profiles | low | Revoke exists, no test; direct test addition | patch |
| B5 | No backfill for pre-existing auth users | false | Dev has 0 auth users (checked with admin listUsers); prod is new | reject |
| B6 | Logged-in users not redirected away from `/`, `/auth/*` | low | Not required by intent; adds branches | reject |
| B7 | No `?next=` after login | low | No deep routes exist yet | reject |
| B8/E1/E2 | Logout ignores signOut error and double clicks | low | gotrue returns error without clearing the session on network failure, then redirect suggests logged out; security-relevant on shared PCs | patch |
| B9 | "8" hard-coded in messages and config | low | FR1 fixes 8; developer-only drift | reject |
| B10 | Form error not linked via aria-describedby/aria-invalid | low | `role="alert"` announces it; basic floor met | reject |
| B11 | Inputs editable while submitting | false | Values are captured at submit; no wrong outcome | reject |
| B12/E14/V-o2 | `npm test` can scan a stale or missing build | low | Bundle test reads whatever `.next` holds; missing fails loud, stale passes | patch |
| B13/E13 | `deleteTestUsers` ignores errors | low | `tests/helpers/supabase.ts:57-61` discards results | patch |
| B14 | Bundle test skips prerendered HTML/RSC sent to browser | low | Only `.next/static` is scanned | patch |
| B15 | `eslint-config-next` 15.3.1 with next 16 | maybe-false | Starter pin, pre-existing | defer |
| B16 | Verification tokens don't flip under `.dark` | low | Matches DESIGN.md's 10 named tokens as the spec requires; change needs a spec edit | reject |
| B17 | `components.json` empty tailwind config path | maybe-false | Starter file, pre-existing; matters for `shadcn add` | defer |
| B18 | `metadataBase` uses per-deploy `VERCEL_URL` | low | Starter code, pre-existing | defer |
| B19 | AI-use log silent about open prod rollout | low | Log is updated when the story closes | reject |
| E3/E4 | Form stays busy if navigation bounces back | low | Unlikely; fix adds guards | reject |
| E6 | `email_address_invalid` maps to generic text | low | Missing case; direct correction | patch |
| E7 | Password > 72 bytes gets generic text | low | Unlikely; adds a branch | reject |
| E8 | `weak_password` for non-length reasons | false | Only length is configured; leaked-password/character rules are off | reject |
| E9/E10 | Missing env vars crash opaquely | low | Surfaces immediately at deploy; adds guards | reject |
| E11 | Proxy redirect drops refreshed-cookie headers | low | Starter pattern, pre-existing | defer |
| E15 | Value check passes when only other secrets are set | low | `secretValues.length > 0` accepts ACCESS_TOKEN alone; direct correction | patch |
| E16 | Bundle test allows bare `sb_secret_` | false | supabase-js contains the bare prefix; documented deviation; fix would edit spec | reject |
| V1 | Form submit handlers untested (raw error.message could return) | medium | No test touches the handlers | patch |
| V2 | Proxy never tested with a session | medium | All proxy tests are cookie-less | patch |
| V3 | Logout untested | low | Filed as defer by the layer | defer |
| V4 | `/courses` server check untested | low | Filed as defer; needs render setup | defer |
| V-o1 | Delete test's date assertion can never fail | low | PostgREST vs JS ISO strings differ; direct correction | patch |
| O1 | `service_role` has no privileges on profiles | medium | Admin client query returned "permission denied for table profiles"; AD-3 admin code will hit it | patch |

## Verification

**Commands:**
- `npm run build` -- expected: succeeds with no type errors
- `npm run lint` -- expected: no errors
- `npx vitest run` -- expected: isolation and bundle tests pass

**Manual checks (if no CLI):**
- Browser: register, wrong-password login, logout redirect, `lang="nb"` in page source.
