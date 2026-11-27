-- Story 5.2: a quiz of only the Course's current Weak Points (FR27, AD-9).
-- Spec: spec-5-2-quiz-med-bare-svake-punkter.md v2 (frozen).
-- * quiz_attempt_questions: the Questions a weak-points attempt (document_id
--   null) was started with, in a fixed random order. A snapshot of the
--   attempt's membership, not a store of Weak Points (AD-9 clarification);
--   it never changes when Weak Points change. Students may only read it.
-- * start_weak_points_quiz(p_course_id): security definer, auth.uid(); reads
--   the caller's current Weak Points in the Course from weak_points (explicit
--   user filter: RLS does not apply inside a definer function), then inserts
--   the attempt and its membership in one transaction. AS201 when there are
--   none — checked before the inserts and again on the inserted row count,
--   so a Weak Point that disappears between the two statements rolls the
--   whole call back (no attempt with 0 members); P0002 for an unknown or
--   another user's Course.
-- * quiz_attempt_has_question: whether a Question belongs to an attempt —
--   in its Document (document quiz, unchanged) or in its membership
--   (weak-points quiz). The four answer/skip/context RPCs use it instead of
--   "the question is in the attempt's Document", and quiz_attempt_is_complete
--   counts the membership when the attempt has no Document (the same
--   membership predicate written inline). The four bodies are copied from
--   20261119162954 apart from exactly these predicates, the removed
--   "or v_attempt.document_id is null" checks, and answer_question no longer
--   refusing an attempt without a Document (its 22023 guard is removed).
-- Error codes added: AS201 (no Weak Points in the Course).

-- 1. quiz_attempt_questions ----------------------------------------------------------

create table public.quiz_attempt_questions (
  attempt_id uuid not null,
  question_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  position integer not null check (position >= 0),
  constraint quiz_attempt_questions_pkey primary key (attempt_id, question_id),
  constraint quiz_attempt_questions_position_key unique (attempt_id, position),
  constraint quiz_attempt_questions_attempt_fkey foreign key (attempt_id, user_id)
    references public.quiz_attempts (id, user_id) on delete cascade,
  constraint quiz_attempt_questions_question_fkey foreign key (question_id, user_id)
    references public.questions (id, user_id) on delete cascade
);

create index quiz_attempt_questions_question_id_idx on public.quiz_attempt_questions (question_id);
create index quiz_attempt_questions_user_id_idx on public.quiz_attempt_questions (user_id);

alter table public.quiz_attempt_questions enable row level security;

create policy "quiz_attempt_questions_owner_select"
  on public.quiz_attempt_questions
  for select
  to authenticated
  using (user_id = (select auth.uid()));

revoke all on table public.quiz_attempt_questions from anon, authenticated;
grant select on table public.quiz_attempt_questions to authenticated;
grant all on table public.quiz_attempt_questions to service_role;

-- 2. quiz_attempt_has_question --------------------------------------------------------

-- security invoker: called only from the security definer functions below.
create function public.quiz_attempt_has_question(
  p_attempt_id uuid,
  p_document_id uuid,
  p_question_id uuid,
  p_user_id uuid
)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when p_document_id is not null then exists (
      select 1 from public.questions q
        where q.id = p_question_id
          and q.user_id = p_user_id
          and q.document_id = p_document_id
    )
    else exists (
      select 1 from public.quiz_attempt_questions m
        where m.attempt_id = p_attempt_id
          and m.question_id = p_question_id
          and m.user_id = p_user_id
    )
  end;
$$;

revoke execute on function public.quiz_attempt_has_question(uuid, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

-- 3. quiz_attempt_is_complete: the membership for an attempt without a Document --------

create or replace function public.quiz_attempt_is_complete(
  p_attempt_id uuid,
  p_document_id uuid,
  p_user_id uuid
)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when p_document_id is not null then not exists (
      select 1
        from public.questions q
        where q.document_id = p_document_id
          and q.user_id = p_user_id
          and q.type in ('multiple_choice', 'short_answer')
          and not exists (
            select 1 from public.question_answers qa
              where qa.attempt_id = p_attempt_id and qa.question_id = q.id
          )
          and not exists (
            select 1 from public.question_skips qs
              where qs.attempt_id = p_attempt_id and qs.question_id = q.id
          )
    )
    else not exists (
      select 1
        from public.quiz_attempt_questions m
        where m.attempt_id = p_attempt_id
          and m.user_id = p_user_id
          and not exists (
            select 1 from public.question_answers qa
              where qa.attempt_id = p_attempt_id and qa.question_id = m.question_id
          )
          and not exists (
            select 1 from public.question_skips qs
              where qs.attempt_id = p_attempt_id and qs.question_id = m.question_id
          )
    )
  end;
$$;

-- 4. The four RPCs, with quiz_attempt_has_question --------------------------------

create or replace function public.answer_question(
  p_attempt_id uuid,
  p_question_id uuid,
  p_chosen_option integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_attempt public.quiz_attempts%rowtype;
  v_question_id uuid;
  v_options text[];
  v_correct_option integer;
  v_explanation text;
  v_source_pages integer[];
  v_unverified_reason text;
  v_existing public.question_answers%rowtype;
  v_chosen integer;
  v_verdict text;
  v_already boolean := false;
  v_finished boolean;
begin
  if v_uid is null then
    raise exception 'answer_question: not signed in' using errcode = '28000';
  end if;

  select * into v_attempt
    from public.quiz_attempts a
    where a.id = p_attempt_id and a.user_id = v_uid
    for update;
  if not found then
    raise exception 'answer_question: attempt not found' using errcode = 'P0002';
  end if;

  select q.id, q.options, q.correct_option, q.explanation, q.source_pages, q.unverified_reason
    into v_question_id, v_options, v_correct_option, v_explanation, v_source_pages, v_unverified_reason
    from public.questions q
    where q.id = p_question_id
      and q.user_id = v_uid
      and public.quiz_attempt_has_question(v_attempt.id, v_attempt.document_id, q.id, v_uid)
      and q.type = 'multiple_choice';
  if not found then
    raise exception 'answer_question: question not found' using errcode = 'P0002';
  end if;

  select * into v_existing
    from public.question_answers qa
    where qa.attempt_id = v_attempt.id and qa.question_id = v_question_id;

  if found then
    v_chosen := v_existing.chosen_option;
    v_verdict := v_existing.verdict;
    v_already := v_existing.chosen_option is distinct from p_chosen_option;
  else
    if v_attempt.finished_at is not null then
      raise exception 'answer_question: attempt is finished' using errcode = '55000';
    end if;

    if p_chosen_option is null
      or p_chosen_option < 0
      or p_chosen_option >= coalesce(cardinality(v_options), 0) then
      raise exception 'answer_question: invalid option' using errcode = '22023';
    end if;

    v_chosen := p_chosen_option;
    v_verdict := case when v_chosen = v_correct_option then 'correct' else 'incorrect' end;

    insert into public.question_answers (attempt_id, question_id, user_id, chosen_option, verdict)
      values (v_attempt.id, v_question_id, v_uid, v_chosen, v_verdict);

    if public.quiz_attempt_is_complete(v_attempt.id, v_attempt.document_id, v_uid) then
      v_attempt := public.quiz_attempt_finish(v_attempt.id, v_uid);
    end if;
  end if;

  v_finished := v_attempt.finished_at is not null;

  return jsonb_build_object(
    'verdict', v_verdict,
    'chosenOption', v_chosen,
    'correctOption', v_correct_option,
    'explanation', v_explanation,
    'sourcePages', to_jsonb(v_source_pages),
    'unverifiedReason', v_unverified_reason,
    'alreadyAnswered', v_already,
    'finished', v_finished,
    'score', case when v_finished then v_attempt.score end,
    'total', case when v_finished then v_attempt.total end,
    'weakPointCountAfter', case when v_finished then v_attempt.weak_point_count_after end
  );
end;
$$;

create or replace function public.short_answer_context(
  p_user_id uuid,
  p_attempt_id uuid,
  p_question_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_attempt public.quiz_attempts%rowtype;
  v_question_id uuid;
  v_model_answer text;
  v_source_pages integer[];
  v_unverified_reason text;
  v_answered boolean;
  v_skipped boolean;
begin
  if p_user_id is null then
    raise exception 'short_answer_context: no user' using errcode = '28000';
  end if;

  select * into v_attempt
    from public.quiz_attempts a
    where a.id = p_attempt_id and a.user_id = p_user_id;
  if not found then
    raise exception 'short_answer_context: attempt not found' using errcode = 'P0002';
  end if;

  select q.id, q.model_answer, q.source_pages, q.unverified_reason
    into v_question_id, v_model_answer, v_source_pages, v_unverified_reason
    from public.questions q
    where q.id = p_question_id
      and q.user_id = p_user_id
      and public.quiz_attempt_has_question(v_attempt.id, v_attempt.document_id, q.id, p_user_id)
      and q.type = 'short_answer';
  if not found then
    raise exception 'short_answer_context: question not found' using errcode = 'P0002';
  end if;

  v_answered := exists (
    select 1 from public.question_answers qa
      where qa.attempt_id = v_attempt.id and qa.question_id = v_question_id
  );
  v_skipped := exists (
    select 1 from public.question_skips qs
      where qs.attempt_id = v_attempt.id and qs.question_id = v_question_id
  );
  if v_answered or v_skipped then
    return public.short_answer_result(
      v_attempt, v_question_id, v_source_pages, v_unverified_reason, v_answered, v_skipped
    );
  end if;

  if v_attempt.finished_at is not null then
    raise exception 'short_answer_context: attempt is finished' using errcode = '55000';
  end if;

  return jsonb_build_object(
    'modelAnswer', v_model_answer,
    'alreadyAnswered', false,
    'alreadySkipped', false
  );
end;
$$;

create or replace function public.submit_short_answer(
  p_user_id uuid,
  p_attempt_id uuid,
  p_question_id uuid,
  p_answer_text text,
  p_verdict text,
  p_feedback text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.quiz_attempts%rowtype;
  v_question_id uuid;
  v_source_pages integer[];
  v_unverified_reason text;
  v_answered boolean;
  v_skipped boolean;
begin
  if p_user_id is null then
    raise exception 'submit_short_answer: no user' using errcode = '28000';
  end if;

  select * into v_attempt
    from public.quiz_attempts a
    where a.id = p_attempt_id and a.user_id = p_user_id
    for update;
  if not found then
    raise exception 'submit_short_answer: attempt not found' using errcode = 'P0002';
  end if;

  select q.id, q.source_pages, q.unverified_reason
    into v_question_id, v_source_pages, v_unverified_reason
    from public.questions q
    where q.id = p_question_id
      and q.user_id = p_user_id
      and public.quiz_attempt_has_question(v_attempt.id, v_attempt.document_id, q.id, p_user_id)
      and q.type = 'short_answer';
  if not found then
    raise exception 'submit_short_answer: question not found' using errcode = 'P0002';
  end if;

  v_answered := exists (
    select 1 from public.question_answers qa
      where qa.attempt_id = v_attempt.id and qa.question_id = v_question_id
  );
  v_skipped := exists (
    select 1 from public.question_skips qs
      where qs.attempt_id = v_attempt.id and qs.question_id = v_question_id
  );
  if v_answered or v_skipped then
    return public.short_answer_result(
      v_attempt, v_question_id, v_source_pages, v_unverified_reason, v_answered, v_skipped
    );
  end if;

  if v_attempt.finished_at is not null then
    raise exception 'submit_short_answer: attempt is finished' using errcode = '55000';
  end if;

  if p_verdict is null or p_verdict not in ('correct', 'partly_correct', 'incorrect')
    or p_answer_text is null or char_length(btrim(p_answer_text)) = 0
    or char_length(p_answer_text) > 4000
    or p_feedback is null or char_length(btrim(p_feedback)) = 0
    or char_length(p_feedback) > 1000 then
    raise exception 'submit_short_answer: invalid input' using errcode = '22023';
  end if;

  insert into public.question_answers
    (attempt_id, question_id, user_id, answer_text, verdict, feedback)
    values (v_attempt.id, v_question_id, p_user_id, p_answer_text, p_verdict, p_feedback);

  if public.quiz_attempt_is_complete(v_attempt.id, v_attempt.document_id, p_user_id) then
    v_attempt := public.quiz_attempt_finish(v_attempt.id, p_user_id);
  end if;

  return public.short_answer_result(
    v_attempt, v_question_id, v_source_pages, v_unverified_reason, false, false
  );
end;
$$;

create or replace function public.skip_question(
  p_user_id uuid,
  p_attempt_id uuid,
  p_question_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.quiz_attempts%rowtype;
  v_question_id uuid;
  v_source_pages integer[];
  v_unverified_reason text;
  v_answered boolean;
  v_skipped boolean;
begin
  if p_user_id is null then
    raise exception 'skip_question: no user' using errcode = '28000';
  end if;

  select * into v_attempt
    from public.quiz_attempts a
    where a.id = p_attempt_id and a.user_id = p_user_id
    for update;
  if not found then
    raise exception 'skip_question: attempt not found' using errcode = 'P0002';
  end if;

  select q.id, q.source_pages, q.unverified_reason
    into v_question_id, v_source_pages, v_unverified_reason
    from public.questions q
    where q.id = p_question_id
      and q.user_id = p_user_id
      and public.quiz_attempt_has_question(v_attempt.id, v_attempt.document_id, q.id, p_user_id)
      and q.type = 'short_answer';
  if not found then
    raise exception 'skip_question: question not found' using errcode = 'P0002';
  end if;

  v_answered := exists (
    select 1 from public.question_answers qa
      where qa.attempt_id = v_attempt.id and qa.question_id = v_question_id
  );
  v_skipped := exists (
    select 1 from public.question_skips qs
      where qs.attempt_id = v_attempt.id and qs.question_id = v_question_id
  );
  if v_answered or v_skipped then
    return public.short_answer_result(
      v_attempt, v_question_id, v_source_pages, v_unverified_reason, v_answered, v_skipped
    );
  end if;

  if v_attempt.finished_at is not null then
    raise exception 'skip_question: attempt is finished' using errcode = '55000';
  end if;

  insert into public.question_skips (attempt_id, question_id, user_id)
    values (v_attempt.id, v_question_id, p_user_id);

  if public.quiz_attempt_is_complete(v_attempt.id, v_attempt.document_id, p_user_id) then
    v_attempt := public.quiz_attempt_finish(v_attempt.id, p_user_id);
  end if;

  return public.short_answer_result(
    v_attempt, v_question_id, v_source_pages, v_unverified_reason, false, false
  );
end;
$$;

-- 5. start_weak_points_quiz --------------------------------------------------------

create function public.start_weak_points_quiz(p_course_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_attempt_id uuid;
  v_total integer;
begin
  if v_uid is null then
    raise exception 'start_weak_points_quiz: not signed in' using errcode = '28000';
  end if;

  perform 1 from public.courses c where c.id = p_course_id and c.user_id = v_uid;
  if not found then
    raise exception 'start_weak_points_quiz: not found' using errcode = 'P0002';
  end if;

  -- The caller's current Weak Points in the Course (the view is
  -- security_invoker, so filter on the owner explicitly here).
  select count(*) into v_total
    from public.weak_points wp
    where wp.course_id = p_course_id and wp.user_id = v_uid;
  if v_total = 0 then
    raise exception 'start_weak_points_quiz: no weak points' using errcode = 'AS201';
  end if;

  insert into public.quiz_attempts (user_id, course_id, document_id)
    values (v_uid, p_course_id, null)
    returning id into v_attempt_id;

  insert into public.quiz_attempt_questions (attempt_id, question_id, user_id, position)
    select v_attempt_id, r.question_id, v_uid, (r.n - 1)::integer
      from (
        select wp.question_id, row_number() over (order by random()) as n
          from public.weak_points wp
          where wp.course_id = p_course_id and wp.user_id = v_uid
      ) r;
  get diagnostics v_total = row_count;
  -- The count above and this insert see different snapshots (read
  -- committed): if the last Weak Point went away in between, raise, so the
  -- attempt insert rolls back with the call.
  if v_total = 0 then
    raise exception 'start_weak_points_quiz: no weak points' using errcode = 'AS201';
  end if;

  return jsonb_build_object('attemptId', v_attempt_id, 'total', v_total);
end;
$$;

-- 6. Rights ----------------------------------------------------------------------------

-- The four RPCs and quiz_attempt_is_complete keep their grants (create or replace).
revoke all on function public.start_weak_points_quiz(uuid) from public, anon, authenticated;
grant execute on function public.start_weak_points_quiz(uuid) to authenticated;
