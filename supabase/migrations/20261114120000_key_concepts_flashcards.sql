-- Story 2.3: Key Concepts and Flashcards (AD-2, AD-6, AD-8).
-- * generation_jobs.planned_steps: the steps this job was created to run
--   (decision 2). Existing jobs ran only summaries, so the default and the
--   backfill are {summaries}; startGeneration sends GENERATION_STEPS.
-- * generation_jobs.failure_code: why a job failed (decision 3). Needed
--   because REASON_STALE and REASON_TIME_BUDGET share the same text since
--   Story 2.2, so failure_reason cannot tell them apart.
-- * key_concepts, flashcards: two new material tables with the AD-8 columns.
-- * replace_material: writes summaries, key_concepts or flashcards, and only
--   a kind the job planned.
-- * retry_generation_job: a time-budget stop does not count against the
--   3-retry limit; every other failure (and a stale job) still does.

-- 1. generation_jobs ---------------------------------------------------------

alter table public.generation_jobs
  add column planned_steps text[] not null default '{summaries}'
    check (
      cardinality(planned_steps) >= 1
      and planned_steps <@ array['summaries', 'key_concepts', 'flashcards', 'quiz', 'grounding']
    ),
  add column failure_code text
    check (failure_code in ('time_budget', 'stale', 'error'));

-- Existing jobs: summaries was the only step when they were created.
update public.generation_jobs set planned_steps = '{summaries}';

-- A failure code only on a failed job.
alter table public.generation_jobs
  add constraint generation_jobs_failure_code_failed
    check (failure_code is null or status = 'failed');

-- Students insert planned_steps (startGeneration) and set failure_code when
-- they mark a stale job failed. The trigger below keeps them to 'stale', so
-- they cannot label a real failure 'time_budget' to dodge the retry limit.
grant insert (planned_steps) on table public.generation_jobs to authenticated;
grant update (failure_code) on table public.generation_jobs to authenticated;

create function public.generation_jobs_student_failure_code()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user = 'authenticated'
     and new.failure_code is distinct from old.failure_code
     and new.failure_code is distinct from 'stale' then
    raise exception 'generation_jobs: students may only set failure_code to stale'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function public.generation_jobs_student_failure_code()
  from public, anon, authenticated;

create trigger generation_jobs_student_failure_code
  before update on public.generation_jobs
  for each row execute function public.generation_jobs_student_failure_code();

-- 2. key_concepts --------------------------------------------------------------

create table public.key_concepts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  document_id uuid not null,
  generation_job_id uuid not null,
  position integer not null check (position >= 0),
  term text not null check (char_length(term) between 1 and 200),
  definition text not null check (char_length(definition) between 1 and 1000),
  source_pages integer[] not null
    check (
      cardinality(source_pages) >= 1
      and array_position(source_pages, null) is null
      and 1 <= all (source_pages)
    ),
  verification_status text not null default 'pending'
    check (verification_status in ('pending', 'verified', 'unverified')),
  unverified_reason text,
  edited_by_user boolean not null default false,
  created_at timestamptz not null default now(),
  constraint key_concepts_document_owner_fkey foreign key (document_id, user_id)
    references public.documents (id, user_id) on delete cascade,
  constraint key_concepts_job_owner_fkey foreign key (generation_job_id, user_id)
    references public.generation_jobs (id, user_id) on delete cascade,
  constraint key_concepts_unverified_reason
    check (verification_status <> 'unverified' or unverified_reason is not null),
  constraint key_concepts_position_key unique (document_id, position)
);

create index key_concepts_user_id_idx on public.key_concepts (user_id);
create index key_concepts_generation_job_id_idx on public.key_concepts (generation_job_id);

alter table public.key_concepts enable row level security;

create policy "key_concepts_owner_all"
  on public.key_concepts
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on table public.key_concepts from anon;
grant select on table public.key_concepts to authenticated;
grant all on table public.key_concepts to service_role;

-- 3. flashcards ------------------------------------------------------------------

create table public.flashcards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  document_id uuid not null,
  generation_job_id uuid not null,
  position integer not null check (position >= 0),
  front text not null check (char_length(front) between 1 and 500),
  back text not null check (char_length(back) between 1 and 2000),
  source_pages integer[] not null
    check (
      cardinality(source_pages) >= 1
      and array_position(source_pages, null) is null
      and 1 <= all (source_pages)
    ),
  verification_status text not null default 'pending'
    check (verification_status in ('pending', 'verified', 'unverified')),
  unverified_reason text,
  edited_by_user boolean not null default false,
  created_at timestamptz not null default now(),
  constraint flashcards_document_owner_fkey foreign key (document_id, user_id)
    references public.documents (id, user_id) on delete cascade,
  constraint flashcards_job_owner_fkey foreign key (generation_job_id, user_id)
    references public.generation_jobs (id, user_id) on delete cascade,
  constraint flashcards_unverified_reason
    check (verification_status <> 'unverified' or unverified_reason is not null),
  constraint flashcards_position_key unique (document_id, position)
);

create index flashcards_user_id_idx on public.flashcards (user_id);
create index flashcards_generation_job_id_idx on public.flashcards (generation_job_id);

alter table public.flashcards enable row level security;

create policy "flashcards_owner_all"
  on public.flashcards
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on table public.flashcards from anon;
grant select on table public.flashcards to authenticated;
grant all on table public.flashcards to service_role;

-- 4. replace_material ------------------------------------------------------------

-- Writes one step's output for a running job in one transaction: deletes
-- that kind's rows for the job's Document, inserts the new rows (user_id,
-- document_id and generation_job_id stamped from the job, never from the
-- rows), checks every page against the Document's page range and appends
-- the step to steps_done once. Raises (and so writes nothing) on an unknown
-- job, a job that is not running, a kind the job did not plan, empty rows
-- or a page outside the Document.
create or replace function public.replace_material(job_id uuid, kind text, rows jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_job public.generation_jobs%rowtype;
  v_page_count integer;
  v_bad_page boolean;
begin
  select * into v_job
    from public.generation_jobs j
    where j.id = replace_material.job_id
    for update;
  if not found then
    raise exception 'replace_material: job not found' using errcode = 'P0002';
  end if;

  -- Only the job that is running may write (a stale-marked one may not).
  if v_job.status <> 'running' then
    raise exception 'replace_material: job is not running' using errcode = '55000';
  end if;

  if kind is null or kind not in ('summaries', 'key_concepts', 'flashcards') then
    raise exception 'replace_material: unknown kind' using errcode = '22023';
  end if;

  -- Only a step this job was created to run (decision 2).
  if not (kind = any (v_job.planned_steps)) then
    raise exception 'replace_material: kind not planned for this job' using errcode = '22023';
  end if;

  if rows is null or jsonb_typeof(rows) <> 'array' or jsonb_array_length(rows) = 0 then
    raise exception 'replace_material: no rows' using errcode = '22023';
  end if;

  select d.page_count into v_page_count
    from public.documents d
    where d.id = v_job.document_id and d.user_id = v_job.user_id;
  if v_page_count is null then
    raise exception 'replace_material: document not found' using errcode = 'P0002';
  end if;

  if kind = 'summaries' then
    delete from public.summary_points sp
      where sp.document_id = v_job.document_id;

    insert into public.summary_points (
      user_id, document_id, generation_job_id,
      section_index, section_title, section_first_page, section_last_page,
      point_index, text, source_pages
    )
    select
      v_job.user_id, v_job.document_id, v_job.id,
      r.section_index, r.section_title, r.section_first_page, r.section_last_page,
      r.point_index, r.text, r.source_pages
    from jsonb_to_recordset(rows) as r(
      section_index integer,
      section_title text,
      section_first_page integer,
      section_last_page integer,
      point_index integer,
      text text,
      source_pages integer[]
    );

    select exists (
      select 1
        from public.summary_points sp
        where sp.generation_job_id = v_job.id
          and (
            sp.section_last_page > v_page_count
            or exists (select 1 from unnest(sp.source_pages) p where p > v_page_count)
          )
    ) into v_bad_page;

  elsif kind = 'key_concepts' then
    delete from public.key_concepts kc
      where kc.document_id = v_job.document_id;

    insert into public.key_concepts (
      user_id, document_id, generation_job_id,
      position, term, definition, source_pages
    )
    select
      v_job.user_id, v_job.document_id, v_job.id,
      r.position, r.term, r.definition, r.source_pages
    from jsonb_to_recordset(rows) as r(
      position integer,
      term text,
      definition text,
      source_pages integer[]
    );

    select exists (
      select 1
        from public.key_concepts kc
        where kc.generation_job_id = v_job.id
          and exists (select 1 from unnest(kc.source_pages) p where p > v_page_count)
    ) into v_bad_page;

  else -- flashcards
    delete from public.flashcards fc
      where fc.document_id = v_job.document_id;

    insert into public.flashcards (
      user_id, document_id, generation_job_id,
      position, front, back, source_pages
    )
    select
      v_job.user_id, v_job.document_id, v_job.id,
      r.position, r.front, r.back, r.source_pages
    from jsonb_to_recordset(rows) as r(
      position integer,
      front text,
      back text,
      source_pages integer[]
    );

    select exists (
      select 1
        from public.flashcards fc
        where fc.generation_job_id = v_job.id
          and exists (select 1 from unnest(fc.source_pages) p where p > v_page_count)
    ) into v_bad_page;
  end if;

  if v_bad_page then
    raise exception 'replace_material: page outside the document' using errcode = '22023';
  end if;

  update public.generation_jobs j
    set steps_done = array_append(array_remove(j.steps_done, kind), kind)
    where j.id = v_job.id;
end;
$$;

-- Only the runner (service_role) may call it.
revoke execute on function public.replace_material(uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.replace_material(uuid, text, jsonb) to service_role;

-- 5. retry_generation_job ----------------------------------------------------------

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
  v_time_budget_stop := v_job.status = 'failed' and v_job.failure_code = 'time_budget';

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
