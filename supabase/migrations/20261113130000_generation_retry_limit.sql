-- Story 2.2 review decision: at most 3 retries per job.
-- A retry reuses the job row and never counts against the 20-per-day cap
-- (AD-7), so without a limit "Prøv igjen" could make unlimited paid Claude
-- calls. After 3 retries the student starts a new job with
-- "Lag studiemateriell", which does count against the cap.
-- * generation_jobs.retry_count: how many times the job was retried. Written
--   only by retry_generation_job (security definer); Story 2.1's column grants
--   give students no insert or update on it.
-- * retry_generation_job: refuses with AS103 once retry_count has reached 3,
--   and increments it on every successful retry. Everything else unchanged.

-- 1. The counter ------------------------------------------------------------

alter table public.generation_jobs
  add column retry_count integer not null default 0
    check (retry_count between 0 and 3);

-- 2. retry_generation_job ----------------------------------------------------

-- Error codes, mapped to Norwegian messages in features/generation/retry.ts:
--   P0002  job not found (unknown id, or another user's job)
--   AS101  the job's Document is not ready
--   AS102  the job cannot be retried (completed, running and fresh, or not
--          the Document's newest job)
--   AS103  the job has already been retried 3 times
--   23505  another job for the Document is already queued/running
--          (partial unique index generation_jobs_one_active_per_document)
create or replace function public.retry_generation_job(job_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.generation_jobs%rowtype;
  v_document_status text;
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

  -- At most 3 retries per job; after that only a new job (counted) helps.
  if v_job.retry_count >= 3 then
    raise exception 'retry_generation_job: retry limit reached' using errcode = 'AS103';
  end if;

  select d.status into v_document_status
    from public.documents d
    where d.id = v_job.document_id
      and d.user_id = v_job.user_id;
  if v_document_status is distinct from 'ready' then
    raise exception 'retry_generation_job: document not ready' using errcode = 'AS101';
  end if;

  -- Same row, same settings; the runner resumes at the first step not in
  -- steps_done. The partial unique index still guards one active job.
  update public.generation_jobs j
    set status = 'queued',
        failure_reason = null,
        finished_at = null,
        heartbeat_at = now(),
        retry_count = j.retry_count + 1
    where j.id = v_job.id;
end;
$$;

-- Unchanged: students call it through the user-session client; anon never.
revoke execute on function public.retry_generation_job(uuid) from public, anon;
grant execute on function public.retry_generation_job(uuid) to authenticated;
