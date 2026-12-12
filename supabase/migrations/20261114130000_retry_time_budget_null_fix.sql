-- Story 2.3 fix: retry_generation_job ignored the 3-retry limit when
-- failure_code was null (every job that failed before Story 2.3, or without a
-- code). `failure_code = 'time_budget'` is NULL for a null code, so
-- `not v_time_budget_stop` was NULL and the AS103 check never fired; the
-- update then hit the retry_count check (23514) and the student saw the
-- generic message instead of the limit message. The limit itself held.
-- Only change: `is not distinct from`, so a null code counts as "not a
-- time-budget stop". Everything else is as in 20261114120000.

-- Error codes, mapped to Norwegian messages in features/generation/retry.ts:
--   P0002  job not found (unknown id, or another user's job)
--   AS101  the job's Document is not ready
--   AS102  the job cannot be retried (completed, running and fresh, or not
--          the Document's newest job)
--   AS103  the job has already been retried 3 times (time-budget stops
--          excepted)
--   23505  another job for the Document is already queued/running
create or replace function public.retry_generation_job(job_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.generation_jobs%rowtype;
  v_document_status text;
  v_time_budget_stop boolean;
begin
  -- Only the job's owner; security definer bypasses RLS, so check here.
  select * into v_job
    from public.generation_jobs j
    where j.id = retry_generation_job.job_id
      and j.user_id = (select auth.uid())
    for update;
  if not found then
    raise exception 'retry_generation_job: job not found' using errcode = 'P0002';
  end if;

  -- Retryable: failed, or queued/running with a heartbeat older than
  -- 6 minutes (stale; treated as failed).
  if not (
    v_job.status = 'failed'
    or (
      v_job.status in ('queued', 'running')
      and v_job.heartbeat_at < now() - interval '6 minutes'
    )
  ) then
    raise exception 'retry_generation_job: not retryable' using errcode = 'AS102';
  end if;

  -- Only the Document's newest job, so an old job can never overwrite the
  -- material of a newer one.
  if exists (
    select 1
      from public.generation_jobs newer
      where newer.document_id = v_job.document_id
        and newer.created_at > v_job.created_at
  ) then
    raise exception 'retry_generation_job: not the newest job' using errcode = 'AS102';
  end if;

  -- A time-budget stop does not count against the limit (decision 3); a
  -- stale queued/running job and every other failure do.
  v_time_budget_stop := v_job.status = 'failed'
    and v_job.failure_code is not distinct from 'time_budget';

  if not v_time_budget_stop and v_job.retry_count >= 3 then
    raise exception 'retry_generation_job: retry limit reached' using errcode = 'AS103';
  end if;

  select d.status into v_document_status
    from public.documents d
    where d.id = v_job.document_id
      and d.user_id = v_job.user_id;
  if v_document_status is distinct from 'ready' then
    raise exception 'retry_generation_job: document not ready' using errcode = 'AS101';
  end if;

  -- Same row, same settings and planned steps; the runner resumes at the
  -- first planned step not in steps_done.
  update public.generation_jobs j
    set status = 'queued',
        failure_reason = null,
        failure_code = null,
        finished_at = null,
        heartbeat_at = now(),
        retry_count = case when v_time_budget_stop then j.retry_count else j.retry_count + 1 end
    where j.id = v_job.id;
end;
$$;

-- Unchanged: students call it through the user-session client; anon never.
revoke execute on function public.retry_generation_job(uuid) from public, anon;
grant execute on function public.retry_generation_job(uuid) to authenticated;
