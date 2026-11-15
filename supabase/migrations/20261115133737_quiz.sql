-- Story 2.4: Quiz generation (AD-2, AD-6, AD-8, AD-9, AD-14).
-- * questions: the quiz step's output, multiple choice and short answer in
--   one table, with the AD-8 columns. A check ties each type to its columns.
-- * Grants (decision 1): the answer columns correct_option, explanation and
--   model_answer are closed to the authenticated role now, not in Story 3.2.
--   Students get a column-level select on the other columns only, so a
--   select of an answer column (or select *) is refused, even on own rows.
-- * replace_material: accepts quiz as a fourth kind, with the same rules.
-- generation_jobs.planned_steps already allows 'quiz' (Story 2.3), so the
-- job table is unchanged.

-- 1. questions -------------------------------------------------------------------

create table public.questions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  document_id uuid not null,
  generation_job_id uuid not null,
  position integer not null check (position >= 0),
  type text not null check (type in ('multiple_choice', 'short_answer')),
  question text not null check (char_length(question) between 1 and 1000),
  options text[],
  correct_option integer,
  explanation text check (char_length(explanation) between 1 and 2000),
  model_answer text check (char_length(model_answer) between 1 and 2000),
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
  constraint questions_document_owner_fkey foreign key (document_id, user_id)
    references public.documents (id, user_id) on delete cascade,
  constraint questions_job_owner_fkey foreign key (generation_job_id, user_id)
    references public.generation_jobs (id, user_id) on delete cascade,
  constraint questions_unverified_reason
    check (verification_status <> 'unverified' or unverified_reason is not null),
  constraint questions_position_key unique (document_id, position),
  -- Each type has exactly its own columns (AD-14). Option text rules a
  -- check cannot express (trimmed, pairwise distinct, length) are enforced
  -- in lib/ai/quiz.ts before anything is written.
  constraint questions_type_shape check (
    (
      type = 'multiple_choice'
      and options is not null
      and cardinality(options) = 4
      and array_position(options, null) is null
      and '' <> all (options)
      and correct_option is not null
      and correct_option between 0 and 3
      and explanation is not null
      and model_answer is null
    )
    or (
      type = 'short_answer'
      and model_answer is not null
      and options is null
      and correct_option is null
      and explanation is null
    )
  )
);

create index questions_user_id_idx on public.questions (user_id);
create index questions_generation_job_id_idx on public.questions (generation_job_id);

alter table public.questions enable row level security;

create policy "questions_owner_all"
  on public.questions
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Supabase's default privileges give anon and authenticated TRUNCATE,
-- REFERENCES, TRIGGER and MAINTAIN on a new public table (no select).
-- Revoke everything from both, then grant authenticated select on the safe
-- columns only (decision 1): no table-level select, so an answer column
-- (or select *) is refused. No insert, update or delete: only the runner
-- writes, through replace_material.
revoke all on table public.questions from anon, authenticated;
grant select (
  id,
  user_id,
  document_id,
  generation_job_id,
  position,
  type,
  question,
  options,
  source_pages,
  verification_status,
  unverified_reason,
  edited_by_user,
  created_at
) on table public.questions to authenticated;
grant all on table public.questions to service_role;

-- 2. replace_material --------------------------------------------------------------

-- Unchanged from Story 2.3 except the quiz kind: writes one step's output
-- for a running job in one transaction; deletes that kind's rows for the
-- job's Document, inserts the new rows (user_id, document_id and
-- generation_job_id stamped from the job, never from the rows), checks
-- every page against the Document's page range and appends the step to
-- steps_done once. Raises (and so writes nothing) on an unknown job, a job
-- that is not running, a kind the job did not plan, empty rows or a page
-- outside the Document.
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

  if kind is null or kind not in ('summaries', 'key_concepts', 'flashcards', 'quiz') then
    raise exception 'replace_material: unknown kind' using errcode = '22023';
  end if;

  -- Only a step this job was created to run (Story 2.3, decision 2).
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

  elsif kind = 'flashcards' then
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

  else -- quiz
    delete from public.questions q
      where q.document_id = v_job.document_id;

    -- Rows: {position, type, question, options, correct_option,
    -- explanation, model_answer, source_pages}; the fields of the other
    -- type are null (questions_type_shape rejects anything else).
    insert into public.questions (
      user_id, document_id, generation_job_id,
      position, type, question,
      options, correct_option, explanation, model_answer,
      source_pages
    )
    select
      v_job.user_id, v_job.document_id, v_job.id,
      r.position, r.type, r.question,
      r.options, r.correct_option, r.explanation, r.model_answer,
      r.source_pages
    from jsonb_to_recordset(rows) as r(
      position integer,
      type text,
      question text,
      options text[],
      correct_option integer,
      explanation text,
      model_answer text,
      source_pages integer[]
    );

    select exists (
      select 1
        from public.questions q
        where q.generation_job_id = v_job.id
          and exists (select 1 from unnest(q.source_pages) p where p > v_page_count)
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
