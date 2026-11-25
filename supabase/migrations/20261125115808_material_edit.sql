-- Story 4.1 + 4.2: edit and delete single material items (FR28, FR29,
-- AD-9 exception, AD-10, AD-11). Spec: spec-4-redigere-og-slette-studiemateriell.md v2.1.
-- * Delete: grant delete on the four material tables to authenticated. The
--   existing <table>_owner_all policies (cmd ALL, user_id = auth.uid())
--   already limit it to the caller's own rows; cascades (AD-10) remove
--   question_answers / question_skips / flashcard_marks.
-- * Edit: five security definer RPCs bound to auth.uid(): edit_summary_point,
--   edit_key_concept, edit_flashcard, edit_question, and the read
--   question_edit_detail (the one named AD-9 exception: it returns the answer
--   key for the edit dialog). They set the edited fields plus
--   edited_by_user = true and never touch type, source_pages,
--   verification_status or unverified_reason.
-- * Three private helpers mirror lib/ai's trimming, term storage and normaliseTerm (Postgres'
--   own trim() strips only spaces): _material_trim, _material_collapse, _material_normalise.
-- Errors: 28000 not signed in; P0002 "<function>: not found" for a missing
-- or foreign row (one message for both); 22023 invalid input; 23505 a
-- duplicate key concept term / question text in the Document; 55000 the
-- Question already has an answer (edit_question only).
-- No table, column, view or existing function changes.

-- 1. Delete grants ----------------------------------------------------------------

grant delete on table public.summary_points to authenticated;
grant delete on table public.key_concepts to authenticated;
grant delete on table public.flashcards to authenticated;
grant delete on table public.questions to authenticated;

-- 2. Private helpers ---------------------------------------------------------------

-- Whitespace is the explicit class of JavaScript's \s (ECMAScript WhiteSpace
-- + LineTerminator): tab, LF, VT, FF, CR, space, U+00A0, U+1680,
-- U+2000-U+200A, U+2028, U+2029, U+202F, U+205F, U+3000 and U+FEFF. Not
-- Postgres' own \s (ICU u_isspace), which misses U+FEFF and also matches
-- U+0085 and U+001C-U+001F (Story 4 review B2/E5/V2).

-- Leading/trailing whitespace, exactly like String.prototype.trim.
create function public._material_trim(t text)
returns text
language sql
immutable
security invoker
set search_path = ''
as $$
  select regexp_replace(
    t,
    '^[\t\n\v\f\r    -     　﻿]+|[\t\n\v\f\r    -     　﻿]+$',
    '',
    'g'
  );
$$;

-- Trimmed, inner whitespace collapsed to one space (lib/ai's
-- trim().replace(/\s+/gu, " ")): how generation stores a key concept term.
create function public._material_collapse(t text)
returns text
language sql
immutable
security invoker
set search_path = ''
as $$
  select regexp_replace(
    public._material_trim(t),
    '[\t\n\v\f\r    -     　﻿]+',
    ' ',
    'g'
  );
$$;

-- lib/ai/key-concepts.ts normaliseTerm: trimmed, inner whitespace collapsed
-- to one space, lower-cased.
create function public._material_normalise(t text)
returns text
language sql
immutable
security invoker
set search_path = ''
as $$
  select lower(public._material_collapse(t));
$$;

revoke all on function public._material_trim(text) from public, anon, authenticated, service_role;
revoke all on function public._material_collapse(text) from public, anon, authenticated, service_role;
revoke all on function public._material_normalise(text) from public, anon, authenticated, service_role;

-- 3. edit_summary_point ------------------------------------------------------------

create function public.edit_summary_point(p_id uuid, p_text text)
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
    set text = v_text, edited_by_user = true
    where sp.id = p_id and sp.user_id = v_uid
    returning sp.* into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'text', v_row.text,
    'editedByUser', v_row.edited_by_user
  );
end;
$$;

-- 4. edit_key_concept --------------------------------------------------------------

create function public.edit_key_concept(p_id uuid, p_term text, p_definition text)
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
    set term = v_term, definition = v_definition, edited_by_user = true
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

-- 5. edit_flashcard ----------------------------------------------------------------

create function public.edit_flashcard(p_id uuid, p_front text, p_back text)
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
    set front = v_front, back = v_back, edited_by_user = true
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

-- 6. question_edit_detail (the AD-9 exception) ----------------------------------------

create function public.question_edit_detail(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.questions%rowtype;
begin
  if v_uid is null then
    raise exception 'question_edit_detail: not signed in' using errcode = '28000';
  end if;

  select * into v_row
    from public.questions q
    where q.id = p_id and q.user_id = v_uid;
  if not found then
    raise exception 'question_edit_detail: not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'type', v_row.type,
    'question', v_row.question,
    'options', to_jsonb(v_row.options),
    'correctOption', v_row.correct_option,
    'explanation', v_row.explanation,
    'modelAnswer', v_row.model_answer,
    'editedByUser', v_row.edited_by_user,
    'hasAnswers', exists (
      select 1 from public.question_answers qa where qa.question_id = p_id
    )
  );
end;
$$;

-- 7. edit_question -----------------------------------------------------------------

create function public.edit_question(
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
          edited_by_user = true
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
          edited_by_user = true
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

-- 8. Rights ------------------------------------------------------------------------

-- Supabase grants execute on new functions to anon and authenticated
-- explicitly, not only through public; revoke all three, then grant
-- authenticated only.
revoke all on function public.edit_summary_point(uuid, text) from public, anon, authenticated;
revoke all on function public.edit_key_concept(uuid, text, text) from public, anon, authenticated;
revoke all on function public.edit_flashcard(uuid, text, text) from public, anon, authenticated;
revoke all on function public.question_edit_detail(uuid) from public, anon, authenticated;
revoke all on function public.edit_question(uuid, text, text[], integer, text, text) from public, anon, authenticated;

grant execute on function public.edit_summary_point(uuid, text) to authenticated;
grant execute on function public.edit_key_concept(uuid, text, text) to authenticated;
grant execute on function public.edit_flashcard(uuid, text, text) to authenticated;
grant execute on function public.question_edit_detail(uuid) to authenticated;
grant execute on function public.edit_question(uuid, text, text[], integer, text, text) to authenticated;
