-- Story 5.1: regenerate one kind of Study Material (FR16, AD-6, AD-11).
-- Spec: spec-5-1-regenerere-ett-materiell.md v2.3 (frozen; v2.3 adds H1 and H3).
-- * edited_at on the four material tables, set only by the four edit RPCs
--   (clock_timestamp(), not now(): a waiting edit's transaction start can lie
--   before a job created meanwhile). New rows: null; rows already edited when
--   this migration runs get the migration time (one-time transition, review H3).
-- * generation_jobs.edit_baseline_at: set when a job is created and again
--   when the student confirms a retry after an edit conflict. A row of a kind
--   with edited_at > edit_baseline_at was edited after the job.
-- * failure_code 'edit_conflict' (set only by the runner; the student trigger
--   still allows only 'stale'); exempt from the 3-retry limit like
--   'time_budget'.
-- * start_generation_job: the only way to create a job (insert revoked from
--   authenticated). Locks the affected kinds' rows (for share), counts edited
--   rows in a following statement, and either asks for confirmation or
--   inserts the job with the baseline, in one transaction.
-- * replace_material: locks the kind's rows (for update) and raises AS104 if
--   any was edited after the baseline, before deleting anything.
-- * retry_generation_job(p_job_id, p_confirm): AS105 for an edit_conflict job
--   without confirmation; with it, a new baseline.
-- Error codes added: AS104 (edit conflict, replace_material), AS105
-- (confirmation required, retry_generation_job), AS106 (edit-conflict retry
-- limit of 5 per job reached, retry_generation_job; review H1).
-- One-time transition (review H3): existing jobs get edit_baseline_at =
-- created_at, and rows already edited get edited_at = the migration time, so
-- a retry of a job created before this migration detects edits made before
-- it. The rule for new rows and jobs is unchanged (decision 3).

-- 1. Columns, constraint, grants ---------------------------------------------------

alter table public.summary_points add column edited_at timestamptz;
alter table public.key_concepts add column edited_at timestamptz;
alter table public.flashcards add column edited_at timestamptz;
alter table public.questions add column edited_at timestamptz;

-- summary_points, key_concepts and flashcards grant select on the whole table
-- to authenticated; questions uses column grants.
grant select (edited_at) on table public.questions to authenticated;

alter table public.generation_jobs
  add column edit_baseline_at timestamptz not null default clock_timestamp();

-- Review H1: confirmed retries after an edit conflict, capped at 5 per job
-- (separate from retry_count and its limit of 3).
alter table public.generation_jobs
  add column conflict_retry_count integer not null default 0
    check (conflict_retry_count between 0 and 5);

-- Review H3: the one-time transition for rows and jobs that exist now.
update public.generation_jobs set edit_baseline_at = created_at;
update public.summary_points set edited_at = clock_timestamp() where edited_by_user and edited_at is null;
update public.key_concepts set edited_at = clock_timestamp() where edited_by_user and edited_at is null;
update public.flashcards set edited_at = clock_timestamp() where edited_by_user and edited_at is null;
update public.questions set edited_at = clock_timestamp() where edited_by_user and edited_at is null;
-- authenticated can read it on its own jobs: generation_jobs has had a
-- table-wide select grant for authenticated since 20261112120000 (Story 2.1),
-- and RLS limits that to the caller's own jobs. Only the RPCs and the runner
-- use it; it is no secret (the student's own timestamp).

alter table public.generation_jobs drop constraint generation_jobs_failure_code_check;
alter table public.generation_jobs add constraint generation_jobs_failure_code_check
  check (failure_code in ('time_budget', 'stale', 'error', 'edit_conflict'));

-- Jobs are created only through start_generation_job.
revoke insert on table public.generation_jobs from authenticated;

-- 2. The four edit RPCs (Story 4), now also setting edited_at ------------------------

create or replace function public.edit_summary_point(p_id uuid, p_text text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_text text;
  v_row public.summary_points%rowtype;
begin
  if v_uid is null then
    raise exception 'edit_summary_point: not signed in' using errcode = '28000';
  end if;

  perform 1 from public.summary_points sp
    where sp.id = p_id and sp.user_id = v_uid
    for update;
  if not found then
    raise exception 'edit_summary_point: not found' using errcode = 'P0002';
  end if;

  v_text := public._material_trim(p_text);
  if v_text is null or char_length(v_text) < 1 or char_length(v_text) > 4000 then
    raise exception 'edit_summary_point: invalid text' using errcode = '22023';
  end if;

  update public.summary_points sp
    set text = v_text, edited_by_user = true, edited_at = clock_timestamp()
    where sp.id = p_id and sp.user_id = v_uid
    returning sp.* into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'text', v_row.text,
    'editedByUser', v_row.edited_by_user
  );
end;
$$;

create or replace function public.edit_key_concept(p_id uuid, p_term text, p_definition text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_document_id uuid;
  v_term text;
  v_definition text;
  v_row public.key_concepts%rowtype;
begin
  if v_uid is null then
    raise exception 'edit_key_concept: not signed in' using errcode = '28000';
  end if;

  select kc.document_id into v_document_id
    from public.key_concepts kc
    where kc.id = p_id and kc.user_id = v_uid
    for update;
  if not found then
    raise exception 'edit_key_concept: not found' using errcode = 'P0002';
  end if;

  -- Stored like generation stores a term: trimmed, inner whitespace collapsed
  -- (Story 4 review V8).
  v_term := public._material_collapse(p_term);
  v_definition := public._material_trim(p_definition);
  if v_term is null or char_length(v_term) < 1 or char_length(v_term) > 200 then
    raise exception 'edit_key_concept: invalid term' using errcode = '22023';
  end if;
  if v_definition is null or char_length(v_definition) < 1 or char_length(v_definition) > 1000 then
    raise exception 'edit_key_concept: invalid definition' using errcode = '22023';
  end if;

  -- Serialise duplicate checks per Document, so two concurrent edits of
  -- different rows cannot both pass with the same new term.
  perform pg_advisory_xact_lock(hashtext('material_edit:' || v_document_id::text));
  if exists (
    select 1 from public.key_concepts kc
      where kc.document_id = v_document_id
        and kc.user_id = v_uid
        and kc.id <> p_id
        and public._material_normalise(kc.term) = public._material_normalise(v_term)
  ) then
    raise exception 'edit_key_concept: duplicate term' using errcode = '23505';
  end if;

  update public.key_concepts kc
    set term = v_term, definition = v_definition, edited_by_user = true, edited_at = clock_timestamp()
    where kc.id = p_id and kc.user_id = v_uid
    returning kc.* into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'term', v_row.term,
    'definition', v_row.definition,
    'editedByUser', v_row.edited_by_user
  );
end;
$$;

create or replace function public.edit_flashcard(p_id uuid, p_front text, p_back text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_front text;
  v_back text;
  v_row public.flashcards%rowtype;
begin
  if v_uid is null then
    raise exception 'edit_flashcard: not signed in' using errcode = '28000';
  end if;

  perform 1 from public.flashcards fc
    where fc.id = p_id and fc.user_id = v_uid
    for update;
  if not found then
    raise exception 'edit_flashcard: not found' using errcode = 'P0002';
  end if;

  v_front := public._material_trim(p_front);
  v_back := public._material_trim(p_back);
  if v_front is null or char_length(v_front) < 1 or char_length(v_front) > 500 then
    raise exception 'edit_flashcard: invalid front' using errcode = '22023';
  end if;
  if v_back is null or char_length(v_back) < 1 or char_length(v_back) > 2000 then
    raise exception 'edit_flashcard: invalid back' using errcode = '22023';
  end if;

  update public.flashcards fc
    set front = v_front, back = v_back, edited_by_user = true, edited_at = clock_timestamp()
    where fc.id = p_id and fc.user_id = v_uid
    returning fc.* into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'front', v_row.front,
    'back', v_row.back,
    'editedByUser', v_row.edited_by_user
  );
end;
$$;

create or replace function public.edit_question(
  p_id uuid,
  p_question text,
  p_options text[],
  p_correct_option integer,
  p_explanation text,
  p_model_answer text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_type text;
  v_document_id uuid;
  v_question text;
  v_options text[];
  v_explanation text;
  v_model_answer text;
  v_row public.questions%rowtype;
begin
  if v_uid is null then
    raise exception 'edit_question: not signed in' using errcode = '28000';
  end if;

  select q.type, q.document_id into v_type, v_document_id
    from public.questions q
    where q.id = p_id and q.user_id = v_uid
    for update;
  if not found then
    raise exception 'edit_question: not found' using errcode = 'P0002';
  end if;

  -- Decision 12: a Question with any stored answer can no longer be edited.
  if exists (select 1 from public.question_answers qa where qa.question_id = p_id) then
    raise exception 'edit_question: already answered' using errcode = '55000';
  end if;

  v_question := public._material_trim(p_question);
  if v_question is null or char_length(v_question) < 1 or char_length(v_question) > 1000 then
    raise exception 'edit_question: invalid question' using errcode = '22023';
  end if;

  -- Decision 11 / K4: against every other Question of the Document, either type.
  perform pg_advisory_xact_lock(hashtext('material_edit:' || v_document_id::text));
  if exists (
    select 1 from public.questions q
      where q.document_id = v_document_id
        and q.user_id = v_uid
        and q.id <> p_id
        and public._material_normalise(q.question) = public._material_normalise(v_question)
  ) then
    raise exception 'edit_question: duplicate question' using errcode = '23505';
  end if;

  if v_type = 'multiple_choice' then
    if p_options is null
       or cardinality(p_options) <> 4
       or array_position(p_options, null) is not null then
      raise exception 'edit_question: invalid options' using errcode = '22023';
    end if;
    select array_agg(public._material_trim(o) order by i) into v_options
      from unnest(p_options) with ordinality as t(o, i);
    if exists (
      select 1 from unnest(v_options) o
        where char_length(o) < 1 or char_length(o) > 500
    ) or (
      select count(distinct public._material_normalise(o)) from unnest(v_options) o
    ) <> 4 then
      raise exception 'edit_question: invalid options' using errcode = '22023';
    end if;
    if p_correct_option is null or p_correct_option < 0 or p_correct_option > 3 then
      raise exception 'edit_question: invalid correct option' using errcode = '22023';
    end if;
    v_explanation := public._material_trim(p_explanation);
    if v_explanation is null or char_length(v_explanation) < 1 or char_length(v_explanation) > 2000 then
      raise exception 'edit_question: invalid explanation' using errcode = '22023';
    end if;
    if p_model_answer is not null then
      raise exception 'edit_question: model answer not allowed' using errcode = '22023';
    end if;

    update public.questions q
      set question = v_question,
          options = v_options,
          correct_option = p_correct_option,
          explanation = v_explanation,
          edited_by_user = true, edited_at = clock_timestamp()
      where q.id = p_id and q.user_id = v_uid
      returning q.* into v_row;
  else
    v_model_answer := public._material_trim(p_model_answer);
    if v_model_answer is null or char_length(v_model_answer) < 1 or char_length(v_model_answer) > 2000 then
      raise exception 'edit_question: invalid model answer' using errcode = '22023';
    end if;
    if p_options is not null or p_correct_option is not null or p_explanation is not null then
      raise exception 'edit_question: fields of the other type' using errcode = '22023';
    end if;

    update public.questions q
      set question = v_question,
          model_answer = v_model_answer,
          edited_by_user = true, edited_at = clock_timestamp()
      where q.id = p_id and q.user_id = v_uid
      returning q.* into v_row;
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'type', v_row.type,
    'question', v_row.question,
    'options', to_jsonb(v_row.options),
    'correctOption', v_row.correct_option,
    'explanation', v_row.explanation,
    'modelAnswer', v_row.model_answer,
    'editedByUser', v_row.edited_by_user
  );
end;
$$;

-- 3. replace_material (Story 2.3/2.4), now with the edit-conflict guard -------------------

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
    -- Story 5.1 (AD-11): lock this kind's rows, then refuse if any was edited
    -- after the job's edit baseline; nothing is deleted or written then.
    perform 1 from public.summary_points sp
      where sp.document_id = v_job.document_id
      for update;
    if exists (
      select 1 from public.summary_points sp
        where sp.document_id = v_job.document_id
          and sp.edited_at > v_job.edit_baseline_at
    ) then
      raise exception 'replace_material: edited after the job was created' using errcode = 'AS104';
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
    -- Story 5.1 (AD-11): lock this kind's rows, then refuse if any was edited
    -- after the job's edit baseline; nothing is deleted or written then.
    perform 1 from public.key_concepts kc
      where kc.document_id = v_job.document_id
      for update;
    if exists (
      select 1 from public.key_concepts kc
        where kc.document_id = v_job.document_id
          and kc.edited_at > v_job.edit_baseline_at
    ) then
      raise exception 'replace_material: edited after the job was created' using errcode = 'AS104';
    end if;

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
    -- Story 5.1 (AD-11): lock this kind's rows, then refuse if any was edited
    -- after the job's edit baseline; nothing is deleted or written then.
    perform 1 from public.flashcards fc
      where fc.document_id = v_job.document_id
      for update;
    if exists (
      select 1 from public.flashcards fc
        where fc.document_id = v_job.document_id
          and fc.edited_at > v_job.edit_baseline_at
    ) then
      raise exception 'replace_material: edited after the job was created' using errcode = 'AS104';
    end if;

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
    -- Story 5.1 (AD-11): lock this kind's rows, then refuse if any was edited
    -- after the job's edit baseline; nothing is deleted or written then.
    perform 1 from public.questions q
      where q.document_id = v_job.document_id
      for update;
    if exists (
      select 1 from public.questions q
        where q.document_id = v_job.document_id
          and q.edited_at > v_job.edit_baseline_at
    ) then
      raise exception 'replace_material: edited after the job was created' using errcode = 'AS104';
    end if;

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

-- 4. start_generation_job -------------------------------------------------------------

create function public.start_generation_job(
  p_document_id uuid,
  p_kind text,
  p_detail_level text,
  p_output_language text,
  p_confirm boolean
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_document_id uuid;
  v_document_status text;
  v_document_language text;
  v_kinds text[];
  v_edited integer;
  v_job_id uuid;
begin
  if v_uid is null then
    raise exception 'start_generation_job: not signed in' using errcode = '28000';
  end if;

  select d.id, d.status, d.output_language
    into v_document_id, v_document_status, v_document_language
    from public.documents d
    where d.id = p_document_id and d.user_id = v_uid
    -- Review E4: the Document row first, the same order as deleteDocument
    -- (documents, then the material through the cascade): no deadlock.
    for update;
  if not found then
    raise exception 'start_generation_job: not found' using errcode = 'P0002';
  end if;
  if v_document_status <> 'ready' then
    raise exception 'start_generation_job: document not ready' using errcode = '55000';
  end if;

  if p_detail_level is null or p_detail_level not in ('kort', 'standard', 'detaljert') then
    raise exception 'start_generation_job: invalid detail level' using errcode = '22023';
  end if;
  if p_output_language is null or p_output_language not in ('nb', 'en') then
    raise exception 'start_generation_job: invalid output language' using errcode = '22023';
  end if;

  if p_kind is null then
    v_kinds := array['summaries', 'key_concepts', 'flashcards', 'quiz'];
  elsif p_kind in ('summaries', 'key_concepts', 'flashcards', 'quiz') then
    v_kinds := array[p_kind];
    -- AD-6: one kind keeps the Document's language, from an earlier generation.
    if v_document_language is null or v_document_language <> p_output_language then
      raise exception 'start_generation_job: output language locked' using errcode = '22023';
    end if;
  else
    raise exception 'start_generation_job: invalid kind' using errcode = '22023';
  end if;

  -- Lock first (an edit holding for update makes this wait), then count in a
  -- following statement, which sees an edit committed while we waited.
  if 'summaries' = any (v_kinds) then
    perform 1 from public.summary_points sp where sp.document_id = v_document_id for share;
  end if;
  if 'key_concepts' = any (v_kinds) then
    perform 1 from public.key_concepts kc where kc.document_id = v_document_id for share;
  end if;
  if 'flashcards' = any (v_kinds) then
    perform 1 from public.flashcards fc where fc.document_id = v_document_id for share;
  end if;
  if 'quiz' = any (v_kinds) then
    perform 1 from public.questions q where q.document_id = v_document_id for share;
  end if;

  select
    (case when 'summaries' = any (v_kinds) then (select count(*) from public.summary_points sp
       where sp.document_id = v_document_id and sp.edited_by_user) else 0 end)
    + (case when 'key_concepts' = any (v_kinds) then (select count(*) from public.key_concepts kc
       where kc.document_id = v_document_id and kc.edited_by_user) else 0 end)
    + (case when 'flashcards' = any (v_kinds) then (select count(*) from public.flashcards fc
       where fc.document_id = v_document_id and fc.edited_by_user) else 0 end)
    + (case when 'quiz' = any (v_kinds) then (select count(*) from public.questions q
       where q.document_id = v_document_id and q.edited_by_user) else 0 end)
    into v_edited;

  if v_edited > 0 and not coalesce(p_confirm, false) then
    return jsonb_build_object('needsConfirmation', true, 'editedCount', v_edited);
  end if;

  -- Decision 14: the Document's settings change only on a full generation.
  if p_kind is null then
    update public.documents d
      set detail_level = p_detail_level, output_language = p_output_language
      where d.id = v_document_id and d.user_id = v_uid;
  end if;

  insert into public.generation_jobs (
    user_id, document_id, detail_level, output_language, planned_steps, edit_baseline_at
  ) values (
    v_uid, v_document_id, p_detail_level, p_output_language,
    case when p_kind is null
      then array['summaries', 'key_concepts', 'flashcards', 'quiz', 'grounding']
      else array[p_kind, 'grounding']
    end,
    clock_timestamp()
  )
  returning id into v_job_id;

  return jsonb_build_object('jobId', v_job_id);
end;
$$;

-- 5. retry_generation_job(p_job_id, p_confirm) ----------------------------------------
-- As 20261114130000, plus: an edit_conflict job needs p_confirm (else AS105),
-- is exempt from the 3-retry limit like a time-budget stop, and gets a new
-- edit baseline after its remaining kinds' rows are locked (for share).

drop function public.retry_generation_job(uuid);

create function public.retry_generation_job(p_job_id uuid, p_confirm boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.generation_jobs%rowtype;
  v_document_id uuid;
  v_document_status text;
  v_time_budget_stop boolean;
  v_edit_conflict boolean;
  v_remaining text[];
begin
  -- Only the job's owner; security definer bypasses RLS, so check here.
  select * into v_job
    from public.generation_jobs j
    where j.id = p_job_id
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

  v_edit_conflict := v_job.status = 'failed'
    and v_job.failure_code is not distinct from 'edit_conflict';
  -- Review H1: at most 5 confirmed retries after an edit conflict per job.
  if v_edit_conflict and v_job.conflict_retry_count >= 5 then
    raise exception 'retry_generation_job: edit conflict retry limit reached' using errcode = 'AS106';
  end if;
  if v_edit_conflict and not coalesce(p_confirm, false) then
    raise exception 'retry_generation_job: confirmation required' using errcode = 'AS105';
  end if;

  -- A time-budget stop and an edit conflict do not count against the limit
  -- (Story 2.3 decision 3; Story 5.1 decision 2); a stale queued/running job
  -- and every other failure do.
  v_time_budget_stop := v_job.status = 'failed'
    and v_job.failure_code is not distinct from 'time_budget';

  if not (v_time_budget_stop or v_edit_conflict) and v_job.retry_count >= 3 then
    raise exception 'retry_generation_job: retry limit reached' using errcode = 'AS103';
  end if;

  select d.status into v_document_status
    from public.documents d
    where d.id = v_job.document_id
      and d.user_id = v_job.user_id;
  if v_document_status is distinct from 'ready' then
    raise exception 'retry_generation_job: document not ready' using errcode = 'AS101';
  end if;

  if v_edit_conflict then
    -- The planned material kinds the job has not written yet.
    v_document_id := v_job.document_id;
    select coalesce(array_agg(s), '{}') into v_remaining
      from unnest(v_job.planned_steps) s
      where s <> 'grounding' and not (s = any (v_job.steps_done));
  if 'summaries' = any (v_remaining) then
    perform 1 from public.summary_points sp where sp.document_id = v_document_id for share;
  end if;
  if 'key_concepts' = any (v_remaining) then
    perform 1 from public.key_concepts kc where kc.document_id = v_document_id for share;
  end if;
  if 'flashcards' = any (v_remaining) then
    perform 1 from public.flashcards fc where fc.document_id = v_document_id for share;
  end if;
  if 'quiz' = any (v_remaining) then
    perform 1 from public.questions q where q.document_id = v_document_id for share;
  end if;
  end if;

  -- Same row, same settings and planned steps; the runner resumes at the
  -- first planned step not in steps_done.
  update public.generation_jobs j
    set status = 'queued',
        failure_reason = null,
        failure_code = null,
        finished_at = null,
        heartbeat_at = now(),
        edit_baseline_at = case when v_edit_conflict then clock_timestamp() else j.edit_baseline_at end,
        retry_count = case when v_time_budget_stop or v_edit_conflict then j.retry_count else j.retry_count + 1 end,
        conflict_retry_count = case when v_edit_conflict then j.conflict_retry_count + 1 else j.conflict_retry_count end
    where j.id = v_job.id;
end;
$$;

-- 6. Rights ---------------------------------------------------------------------------

revoke all on function public.start_generation_job(uuid, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.start_generation_job(uuid, text, text, text, boolean) to authenticated;
revoke all on function public.retry_generation_job(uuid, boolean) from public, anon, authenticated;
grant execute on function public.retry_generation_job(uuid, boolean) to authenticated;
-- The four edit RPCs and replace_material keep their grants (create or replace).
