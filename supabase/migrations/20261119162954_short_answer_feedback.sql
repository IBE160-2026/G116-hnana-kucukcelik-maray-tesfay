-- Story 3.3: short answers with AI feedback in the same quiz attempt
-- (AD-3, AD-7, AD-9, FR22, FR24).
-- * question_answers gets answer_text and feedback; a check ties each row to
--   exactly one shape (multiple choice: chosen_option; short answer:
--   answer_text + feedback).
-- * question_skips: "Hopp over" rows (short answers only). A skipped question
--   is not in question_answers, so it is left out of total and is never a
--   Weak Point.
-- * quiz_attempt_is_complete: the one finish check (every multiple-choice or
--   short-answer question of the Document has an answer or a skip row);
--   quiz_attempt_finish sets score, total and weak_point_count_after.
-- * answer_question (Story 3.2) is replaced with the same signature and
--   grants; its only change is the shared finish check, so a mixed attempt
--   is not finished when its last multiple-choice question is answered.
-- * short_answer_context, submit_short_answer and skip_question are callable
--   only by service_role (the features/quiz Server Actions, AD-3 extension),
--   with the caller's user id as p_user_id, since auth.uid() is null there.
--   A student can therefore never send a verdict, read model_answer or skip
--   directly. ai_calls is written by lib/ai, not here.
-- Every write path locks the attempt row (for update) and follows: owner →
-- stored answer/skip (replay, never an error) → finished (55000) → write →
-- shared finish check.

-- 1. question_answers ----------------------------------------------------------------

alter table public.question_answers
  add column answer_text text check (char_length(answer_text) between 1 and 4000),
  add column feedback text check (char_length(feedback) between 1 and 1000);

alter table public.question_answers
  add constraint question_answers_type_shape check (
    (chosen_option is not null and answer_text is null and feedback is null)
    or (chosen_option is null and answer_text is not null and feedback is not null)
  );

-- 2. question_skips -------------------------------------------------------------------

create table public.question_skips (
  attempt_id uuid not null,
  question_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  skipped_at timestamptz not null default now(),
  primary key (attempt_id, question_id),
  constraint question_skips_attempt_fkey foreign key (attempt_id, user_id)
    references public.quiz_attempts (id, user_id) on delete cascade,
  constraint question_skips_question_fkey foreign key (question_id, user_id)
    references public.questions (id, user_id) on delete cascade
);

create index question_skips_user_id_idx on public.question_skips (user_id);
create index question_skips_question_id_idx on public.question_skips (question_id);

alter table public.question_skips enable row level security;

create policy "question_skips_owner_all"
  on public.question_skips
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on table public.question_skips from anon, authenticated;
grant select on table public.question_skips to authenticated;
grant all on table public.question_skips to service_role;

-- 3. Shared finish check and finish --------------------------------------------------

-- security invoker: called only from the security definer functions below
-- (it then runs with their owner's rights); not executable by client roles.
create function public.quiz_attempt_is_complete(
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
  select not exists (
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
  );
$$;

revoke execute on function public.quiz_attempt_is_complete(uuid, uuid, uuid)
  from public, anon, authenticated;

-- Sets finished_at, score (correct + 0.5 × partly_correct), total (answers
-- only, so skipped questions are left out) and weak_point_count_after (the
-- Course's Weak Points, filtered on the owner explicitly: no RLS applies
-- inside the definer callers). Returns the updated row.
create function public.quiz_attempt_finish(p_attempt_id uuid, p_user_id uuid)
returns public.quiz_attempts
language sql
volatile
security invoker
set search_path = ''
as $$
  update public.quiz_attempts a
    set finished_at = now(),
        total = (
          select count(*) from public.question_answers qa
            where qa.attempt_id = a.id
        ),
        score = (
          select count(*) filter (where qa.verdict = 'correct')
                 + 0.5 * count(*) filter (where qa.verdict = 'partly_correct')
            from public.question_answers qa
            where qa.attempt_id = a.id
        ),
        weak_point_count_after = (
          select count(*) from public.weak_points wp
            where wp.course_id = a.course_id and wp.user_id = p_user_id
        )
    where a.id = p_attempt_id and a.user_id = p_user_id
    returning a.*;
$$;

revoke execute on function public.quiz_attempt_finish(uuid, uuid)
  from public, anon, authenticated;

-- 4. answer_question (Story 3.2), shared finish check -------------------------------

-- Unchanged from 20261118171725_quiz_attempts.sql except the finish check.
-- It does not read question_skips: skips exist only for short answers,
-- which this function rejects by type.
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

  if v_attempt.document_id is null then
    raise exception 'answer_question: attempt has no document' using errcode = '22023';
  end if;

  select q.id, q.options, q.correct_option, q.explanation, q.source_pages, q.unverified_reason
    into v_question_id, v_options, v_correct_option, v_explanation, v_source_pages, v_unverified_reason
    from public.questions q
    where q.id = p_question_id
      and q.user_id = v_uid
      and q.document_id = v_attempt.document_id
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

-- create or replace keeps the grants; restated for clarity.
revoke execute on function public.answer_question(uuid, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.answer_question(uuid, uuid, integer) to authenticated;

-- 5. Short-answer result shape (internal) ---------------------------------------------

-- The jsonb every short-answer path returns (Decisions 1c and 5):
-- { alreadyAnswered, alreadySkipped, verdict, feedback, answerText,
--   sourcePages, unverifiedReason, finished, score, total, weakPointCountAfter }.
-- The stored answer (if any) of the question in the attempt; finish fields
-- only when the attempt is finished. Never model_answer.
create function public.short_answer_result(
  p_attempt public.quiz_attempts,
  p_question_id uuid,
  p_source_pages integer[],
  p_unverified_reason text,
  p_already_answered boolean,
  p_already_skipped boolean
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'alreadyAnswered', p_already_answered,
    'alreadySkipped', p_already_skipped,
    'verdict', qa.verdict,
    'feedback', qa.feedback,
    'answerText', qa.answer_text,
    'sourcePages', case when qa.attempt_id is not null then to_jsonb(p_source_pages) end,
    'unverifiedReason', case when qa.attempt_id is not null then p_unverified_reason end,
    'finished', p_attempt.finished_at is not null,
    'score', case when p_attempt.finished_at is not null then p_attempt.score end,
    'total', case when p_attempt.finished_at is not null then p_attempt.total end,
    'weakPointCountAfter',
      case when p_attempt.finished_at is not null then p_attempt.weak_point_count_after end
  )
  from (select 1) one
  left join public.question_answers qa
    on qa.attempt_id = p_attempt.id and qa.question_id = p_question_id;
$$;

revoke execute on function public.short_answer_result(
  public.quiz_attempts, uuid, integer[], text, boolean, boolean
) from public, anon, authenticated;

-- 6. short_answer_context (read only) --------------------------------------------------

-- Order (Decision 1): p_user_id null → 28000; owner and short_answer type →
-- else P0002; stored answer/skip → replay (no model_answer); finished →
-- 55000; else { modelAnswer, alreadyAnswered: false, alreadySkipped: false }.
-- No lock: it writes nothing; submit_short_answer re-checks under the lock.
create function public.short_answer_context(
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
  if not found or v_attempt.document_id is null then
    raise exception 'short_answer_context: attempt not found' using errcode = 'P0002';
  end if;

  select q.id, q.model_answer, q.source_pages, q.unverified_reason
    into v_question_id, v_model_answer, v_source_pages, v_unverified_reason
    from public.questions q
    where q.id = p_question_id
      and q.user_id = p_user_id
      and q.document_id = v_attempt.document_id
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

-- 7. submit_short_answer ----------------------------------------------------------------

-- Order (Decision 5): p_user_id null → 28000; lock the attempt (for update)
-- and check owner and short_answer type → P0002; stored answer/skip →
-- replay; finished → 55000; validate (22023); insert; shared finish check.
-- Does not write ai_calls (lib/ai does).
create function public.submit_short_answer(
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
  if not found or v_attempt.document_id is null then
    raise exception 'submit_short_answer: attempt not found' using errcode = 'P0002';
  end if;

  select q.id, q.source_pages, q.unverified_reason
    into v_question_id, v_source_pages, v_unverified_reason
    from public.questions q
    where q.id = p_question_id
      and q.user_id = p_user_id
      and q.document_id = v_attempt.document_id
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

-- 8. skip_question ----------------------------------------------------------------------

-- Same order as submit_short_answer; inserts a question_skips row (short
-- answers only); never writes question_answers.
create function public.skip_question(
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
  if not found or v_attempt.document_id is null then
    raise exception 'skip_question: attempt not found' using errcode = 'P0002';
  end if;

  select q.id, q.source_pages, q.unverified_reason
    into v_question_id, v_source_pages, v_unverified_reason
    from public.questions q
    where q.id = p_question_id
      and q.user_id = p_user_id
      and q.document_id = v_attempt.document_id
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

-- 9. Rights for the short-answer RPCs: service_role only --------------------------------

revoke execute on function public.short_answer_context(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.short_answer_context(uuid, uuid, uuid) to service_role;

revoke execute on function public.submit_short_answer(uuid, uuid, uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.submit_short_answer(uuid, uuid, uuid, text, text, text)
  to service_role;

revoke execute on function public.skip_question(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.skip_question(uuid, uuid, uuid) to service_role;
