-- Story 2.1 review fixes (AD-2, AD-6).
-- 1. Students may write only the generation_jobs columns startGeneration
--    needs: insert (user_id, document_id, detail_level, output_language) and,
--    for marking stale jobs failed, update (status, failure_reason,
--    finished_at). created_at (the daily cap counts it), steps_done and
--    heartbeat_at are written only by the database defaults and the runner
--    (service_role). RLS still limits every row to its owner.
-- 2. replace_material writes only for a job that is `running`, so a runner
--    whose job was marked stale cannot overwrite a newer job's material.

revoke insert, update on table public.generation_jobs from authenticated;
grant insert (user_id, document_id, detail_level, output_language)
  on table public.generation_jobs to authenticated;
grant update (status, failure_reason, finished_at)
  on table public.generation_jobs to authenticated;

create or replace function public.replace_material(job_id uuid, kind text, rows jsonb)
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

  -- Only the job that is running may write (a stale-marked one may not).
  if v_job.status <> 'running' then
    raise exception 'replace_material: job is not running' using errcode = '55000';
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
