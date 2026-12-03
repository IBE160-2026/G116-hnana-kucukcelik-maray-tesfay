-- Story 7.3: cost and quality overview per Generation Job (NFR8, FR19,
-- NFR12). Spec: spec-7-3-kostnads-og-kvalitetsoversikt-per-generering.md
-- v2 (frozen).
-- * generation_jobs gets grounded_checked_count / grounded_flagged_count
--   (Decision 1). The runner writes both once, in the same UPDATE that
--   appends 'grounding' to steps_done, counted from the job's material rows
--   (verified + unverified, unverified). NULL means "not checked": grounding
--   gated on language, not planned, not reached, or a job that had passed
--   grounding before this migration (A1, no backfill; an older job that is
--   retried afterwards and reaches grounding does get counts). Both NULL or
--   both set.
-- * generation_job_report: one row per job with duration, tokens, cost (its
--   'generation' ai_calls rows), failure reason and flagged share. No
--   Document content: failure_reason is one of the fixed REASON_* texts.
--   security_invoker, as weak_points. Only service_role may select it
--   (Decision 5); the developer script reads it through the Management API
--   as supabase_read_only_user (pg_read_all_data), which needs no grant.
--   The project's default privileges give anon/authenticated/service_role
--   only Dxtm on new relations in public (checked on dev 2026-12-03); the
--   revoke strips those from anon and authenticated.
--
-- ROLLOUT (spec 7.3 task 9): run this migration in prod before the code is
-- deployed. The migration is safe on its own: the columns are nullable and
-- the old runner never names them. The other way round is not: the new runner
-- names both columns in the UPDATE that finishes grounding, so without them
-- PostgREST rejects it, and every job with grounding that is not
-- language-gated fails at grounding (REASON_SAVE_FAILED), after its Claude calls
-- are paid. Each retry fails the same way until the migration has run (and
-- uses up the 3 retries). A job that failed this way and still has a retry
-- left is recovered by a retry once the migration is in place: steps_done
-- keeps the earlier steps, so only grounding runs again. A job with no retry
-- left needs a new job, and its Claude calls are paid again. Gated jobs are not affected. Before merging, a
-- read-only check confirms that the columns exist in prod.

-- 1. Grounding counts on the job row ---------------------------------------------

alter table public.generation_jobs
  add column grounded_checked_count integer,
  add column grounded_flagged_count integer;

alter table public.generation_jobs
  add constraint generation_jobs_grounded_pair_check
    check ((grounded_checked_count is null) = (grounded_flagged_count is null)),
  add constraint generation_jobs_grounded_checked_check
    check (grounded_checked_count is null or grounded_checked_count >= 0),
  add constraint generation_jobs_grounded_flagged_check
    check (grounded_flagged_count is null or grounded_flagged_count >= 0),
  add constraint generation_jobs_grounded_flagged_le_checked_check
    check (grounded_flagged_count is null or grounded_flagged_count <= grounded_checked_count);

-- 2. The report view -------------------------------------------------------------

create view public.generation_job_report
with (security_invoker = true)
as
select
  j.id as job_id,
  j.user_id,
  j.document_id,
  j.status,
  j.created_at,
  j.finished_at,
  -- bigint: a job retried weeks later would overflow integer (24.8 days in ms).
  (extract(epoch from (coalesce(j.finished_at, j.heartbeat_at) - j.created_at)) * 1000)::bigint
    as wall_duration_ms,
  j.failure_code,
  j.failure_reason,
  j.retry_count,
  j.conflict_retry_count,
  coalesce(c.call_count, 0) as call_count,
  coalesce(c.input_tokens, 0) as input_tokens,
  coalesce(c.output_tokens, 0) as output_tokens,
  coalesce(c.cache_creation_input_tokens, 0) as cache_creation_input_tokens,
  coalesce(c.cache_read_input_tokens, 0) as cache_read_input_tokens,
  coalesce(c.cost_estimate_usd, 0) as cost_estimate_usd,
  coalesce(c.sum_call_duration_ms, 0) as sum_call_duration_ms,
  j.grounded_checked_count,
  j.grounded_flagged_count,
  -- NULL when not checked, and when nothing was checked (0/0 is no share, U1).
  case
    when j.grounded_checked_count is null or j.grounded_checked_count = 0 then null
    else round(j.grounded_flagged_count::numeric / j.grounded_checked_count, 4)
  end as flagged_share
from public.generation_jobs j
left join (
  select
    job_id,
    count(*) as call_count,
    sum(input_tokens) as input_tokens,
    sum(output_tokens) as output_tokens,
    sum(cache_creation_input_tokens) as cache_creation_input_tokens,
    sum(cache_read_input_tokens) as cache_read_input_tokens,
    sum(cost_estimate_usd) as cost_estimate_usd,
    sum(duration_ms) as sum_call_duration_ms
  from public.ai_calls
  where kind = 'generation'
  group by job_id
) c on c.job_id = j.id;

revoke all on table public.generation_job_report from public, anon, authenticated;
grant select on table public.generation_job_report to service_role;
