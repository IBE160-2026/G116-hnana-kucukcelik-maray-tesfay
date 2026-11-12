-- Story 2.1: generation jobs, summary points and the AI call log (AD-2,
-- AD-6, AD-7, AD-8).
-- * documents.detail_level / output_language: the last settings the student
--   chose, written by startGeneration (features/generation).
-- * generation_jobs: one row per job; at most one queued/running job per
--   Document (partial unique index). Created by startGeneration with the
--   user-session client; run by features/generation/runner.ts with the
--   admin client, which stamps the job's user_id on every row it writes.
-- * summary_points: the summaries step's output, one row per point, grouped
--   by Section. Written only through replace_material().
-- * ai_calls: one content-free row per Claude call attempt, written by
--   lib/ai. Select-only for authenticated.
-- Every table: non-null user_id (cascade from auth.users), RLS with one
-- owner policy, explicit grants; status/kind columns are text + check.

-- 1. The Document's settings ------------------------------------------------

alter table public.documents
  add column detail_level text
    check (detail_level in ('kort', 'standard', 'detaljert')),
  add column output_language text
    check (output_language in ('nb', 'en'));

-- 2. generation_jobs --------------------------------------------------------

create table public.generation_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  document_id uuid not null,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'completed', 'failed')),
  detail_level text not null
    check (detail_level in ('kort', 'standard', 'detaljert')),
  output_language text not null
    check (output_language in ('nb', 'en')),
  steps_done text[] not null default '{}'
    check (steps_done <@ array['summaries', 'key_concepts', 'flashcards', 'quiz', 'grounding']),
  heartbeat_at timestamptz not null default now(),
  failure_reason text
    check (failure_reason is null or char_length(failure_reason) between 1 and 500),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint generation_jobs_document_owner_fkey foreign key (document_id, user_id)
    references public.documents (id, user_id) on delete cascade,
  -- A failed job always says why; no other status carries a reason.
  constraint generation_jobs_failure_reason_failed
    check ((status = 'failed') = (failure_reason is not null)),
  -- Lets summary_points and ai_calls reference (job id, owner) together.
  constraint generation_jobs_id_user_id_key unique (id, user_id)
);

-- At most one active job per Document (AD-6).
create unique index generation_jobs_one_active_per_document
  on public.generation_jobs (document_id)
  where status in ('queued', 'running');

create index generation_jobs_user_id_created_at_idx
  on public.generation_jobs (user_id, created_at desc);
create index generation_jobs_document_id_created_at_idx
  on public.generation_jobs (document_id, created_at desc);

alter table public.generation_jobs enable row level security;

create policy "generation_jobs_owner_all"
  on public.generation_jobs
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- startGeneration inserts the job and marks the caller's stale jobs failed
-- with the user-session client; the runner uses the admin client.
revoke all on table public.generation_jobs from anon;
grant select, insert, update on table public.generation_jobs to authenticated;
grant all on table public.generation_jobs to service_role;

-- 3. summary_points ---------------------------------------------------------

create table public.summary_points (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  document_id uuid not null,
  generation_job_id uuid not null,
  section_index integer not null check (section_index >= 0),
  section_title text not null check (char_length(section_title) between 1 and 300),
  section_first_page integer not null check (section_first_page >= 1),
  section_last_page integer not null,
  point_index integer not null check (point_index >= 0),
  text text not null check (char_length(text) between 1 and 4000),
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
  constraint summary_points_document_owner_fkey foreign key (document_id, user_id)
    references public.documents (id, user_id) on delete cascade,
  constraint summary_points_job_owner_fkey foreign key (generation_job_id, user_id)
    references public.generation_jobs (id, user_id) on delete cascade,
  constraint summary_points_section_range
    check (section_last_page >= section_first_page),
  constraint summary_points_unverified_reason
    check (verification_status <> 'unverified' or unverified_reason is not null),
  constraint summary_points_position_key
    unique (document_id, section_index, point_index)
);

create index summary_points_user_id_idx on public.summary_points (user_id);
create index summary_points_generation_job_id_idx
  on public.summary_points (generation_job_id);

alter table public.summary_points enable row level security;

create policy "summary_points_owner_all"
  on public.summary_points
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Read-only for students until the material edit stories add their writes;
-- the runner writes through replace_material() as service_role.
revoke all on table public.summary_points from anon;
grant select on table public.summary_points to authenticated;
grant all on table public.summary_points to service_role;

-- 4. ai_calls ---------------------------------------------------------------

create table public.ai_calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('generation', 'feedback', 'qa')),
  job_id uuid,
  model text not null check (char_length(model) between 1 and 100),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  cost_estimate_usd numeric(12, 6) not null default 0 check (cost_estimate_usd >= 0),
  duration_ms integer not null default 0 check (duration_ms >= 0),
  outcome text not null
    check (outcome in ('success', 'error', 'refusal', 'max_tokens', 'invalid_output')),
  created_at timestamptz not null default now(),
  -- The log outlives its job (the cost record stays when a Document is
  -- deleted); only job_id is cleared.
  constraint ai_calls_job_owner_fkey foreign key (job_id, user_id)
    references public.generation_jobs (id, user_id) on delete set null (job_id)
);

create index ai_calls_user_id_created_at_idx
  on public.ai_calls (user_id, created_at desc);
create index ai_calls_job_id_idx on public.ai_calls (job_id);

alter table public.ai_calls enable row level security;

create policy "ai_calls_owner_all"
  on public.ai_calls
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on table public.ai_calls from anon;
grant select on table public.ai_calls to authenticated;
grant all on table public.ai_calls to service_role;

-- 5. replace_material -------------------------------------------------------

-- Writes one step's output for a job, in one transaction: deletes that
-- kind's rows for the job's Document, inserts the new rows (user_id and
-- document_id stamped from the job, never from the rows) and appends the
-- step to steps_done. Raises (and so writes nothing) if the job is unknown,
-- the kind is unknown, the rows are empty or a page is outside the
-- Document's page range. Called only by features/generation/runner.ts.
create function public.replace_material(job_id uuid, kind text, rows jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_job public.generation_jobs%rowtype;
  v_page_count integer;
begin
  select * into v_job
    from public.generation_jobs j
    where j.id = replace_material.job_id
    for update;
  if not found then
    raise exception 'replace_material: job not found' using errcode = 'P0002';
  end if;

  if kind is distinct from 'summaries' then
    raise exception 'replace_material: unknown kind' using errcode = '22023';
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

  if exists (
    select 1
      from public.summary_points sp
      where sp.generation_job_id = v_job.id
        and (
          sp.section_last_page > v_page_count
          or exists (select 1 from unnest(sp.source_pages) p where p > v_page_count)
        )
  ) then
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
