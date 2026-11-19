-- Story 3.2: quiz attempts, answers and Weak Points (AD-9, AD-10, FR22, FR23).
-- * questions gets unique (id, user_id) so question_answers can reference it
--   with a composite owner FK (same pattern as flashcards in Story 3.1).
-- * documents gets unique (id, course_id, user_id) so quiz_attempts can
--   require its document_id and course_id to belong together.
-- * quiz_attempts: created by features/quiz (Server Action, user session);
--   finished_at, score, total and weak_point_count_after are set only by
--   answer_question. course_id cascades; document_id is nullable (null for a
--   future weak-points quiz) and cascades.
-- * question_answers: written only by answer_question (no client write
--   grant). Cascades from its attempt and from its question, so a
--   regeneration removes per-question results but keeps attempt scores.
-- * weak_points: the only source of Weak Points (security_invoker view).
-- * answer_question: security definer RPC that computes the verdict on the
--   server and returns the answer key only for the answered question.

-- 1. Composite FK targets -------------------------------------------------------------

alter table public.questions
  add constraint questions_id_user_id_key unique (id, user_id);

alter table public.documents
  add constraint documents_id_course_id_user_id_key unique (id, course_id, user_id);

-- 2. quiz_attempts ----------------------------------------------------------------------

create table public.quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid not null,
  document_id uuid,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  score numeric(5,1) check (score >= 0),
  total integer check (total >= 0),
  weak_point_count_after integer check (weak_point_count_after >= 0),
  constraint quiz_attempts_course_fkey foreign key (course_id, user_id)
    references public.courses (id, user_id) on delete cascade,
  -- MATCH SIMPLE: a null document_id satisfies this trivially.
  constraint quiz_attempts_document_fkey foreign key (document_id, course_id, user_id)
    references public.documents (id, course_id, user_id) on delete cascade,
  constraint quiz_attempts_id_user_id_key unique (id, user_id)
);

create index quiz_attempts_user_id_idx on public.quiz_attempts (user_id);
create index quiz_attempts_course_id_idx on public.quiz_attempts (course_id);
create index quiz_attempts_document_id_idx on public.quiz_attempts (document_id);

-- 3. question_answers -------------------------------------------------------------------

create table public.question_answers (
  attempt_id uuid not null,
  question_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  chosen_option integer check (chosen_option >= 0),
  verdict text not null check (verdict in ('correct', 'partly_correct', 'incorrect')),
  answered_at timestamptz not null default now(),
  primary key (attempt_id, question_id),
  constraint question_answers_attempt_fkey foreign key (attempt_id, user_id)
    references public.quiz_attempts (id, user_id) on delete cascade,
  constraint question_answers_question_fkey foreign key (question_id, user_id)
    references public.questions (id, user_id) on delete cascade
);

create index question_answers_user_id_idx on public.question_answers (user_id);
create index question_answers_question_id_idx on public.question_answers (question_id);

-- 4. RLS and privileges -----------------------------------------------------------------

alter table public.quiz_attempts enable row level security;

create policy "quiz_attempts_owner_all"
  on public.quiz_attempts
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table public.question_answers enable row level security;

create policy "question_answers_owner_all"
  on public.question_answers
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Supabase's default privileges give anon and authenticated TRUNCATE,
-- REFERENCES, TRIGGER and MAINTAIN on a new public table; revoke them all.
-- Students read their attempts and create one (user_id, course_id,
-- document_id only); never update. Answers are read-only for students:
-- every write goes through answer_question.
revoke all on table public.quiz_attempts from anon, authenticated;
grant select on table public.quiz_attempts to authenticated;
grant insert (user_id, course_id, document_id) on table public.quiz_attempts to authenticated;
grant all on table public.quiz_attempts to service_role;

revoke all on table public.question_answers from anon, authenticated;
grant select on table public.question_answers to authenticated;
grant all on table public.question_answers to service_role;

-- 5. weak_points ------------------------------------------------------------------------

-- A Weak Point is a question whose latest answer (across all attempts) is
-- not correct. security_invoker: the view runs with the caller's rights, so
-- the owner policies on question_answers, questions and documents apply. It
-- reads only columns of questions that authenticated may select.
create view public.weak_points
with (security_invoker = true)
as
select
  latest.user_id,
  latest.question_id,
  q.document_id,
  d.course_id,
  latest.attempt_id,
  latest.verdict,
  latest.answered_at
from (
  select distinct on (qa.user_id, qa.question_id)
    qa.user_id,
    qa.question_id,
    qa.attempt_id,
    qa.verdict,
    qa.answered_at
  from public.question_answers qa
  -- answered_at is the transaction's start time; attempt_id breaks a tie.
  order by qa.user_id, qa.question_id, qa.answered_at desc, qa.attempt_id desc
) latest
join public.questions q on q.id = latest.question_id
join public.documents d on d.id = q.document_id
where latest.verdict <> 'correct';

revoke all on table public.weak_points from anon, authenticated;
grant select on table public.weak_points to authenticated;
grant all on table public.weak_points to service_role;

-- 6. answer_question --------------------------------------------------------------------

-- Answers one multiple-choice question in one of the caller's attempts, in
-- one transaction. Order (Decisions 7 and 8):
--   lock the attempt → find the question → an existing answer is replayed
--   (alreadyAnswered when the option differs; never an error, never a new
--   row, also on a finished attempt) → a new answer on a finished attempt
--   is refused → validate the option → insert → finish the attempt when no
--   multiple-choice question of the Document is left unanswered.
-- security definer bypasses RLS (also through the security_invoker view),
-- so every read filters on v_uid explicitly.
-- Errors: 28000 not signed in; P0002 attempt or question not found (or not
-- the caller's); 22023 invalid option or attempt without a Document; 55000
-- new answer on a finished attempt.
create function public.answer_question(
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
    -- Idempotent replay (Decision 8): the stored result, before the
    -- finished check, so a timed-out but committed last answer still
    -- succeeds on retry.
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

    if not exists (
      select 1
        from public.questions q
        where q.document_id = v_attempt.document_id
          and q.user_id = v_uid
          and q.type = 'multiple_choice'
          and not exists (
            select 1
              from public.question_answers qa
              where qa.attempt_id = v_attempt.id and qa.question_id = q.id
          )
    ) then
      update public.quiz_attempts a
        set finished_at = now(),
            total = (
              select count(*)
                from public.question_answers qa
                where qa.attempt_id = v_attempt.id
            ),
            score = (
              select count(*) filter (where qa.verdict = 'correct')
                     + 0.5 * count(*) filter (where qa.verdict = 'partly_correct')
                from public.question_answers qa
                where qa.attempt_id = v_attempt.id
            ),
            weak_point_count_after = (
              select count(*)
                from public.weak_points wp
                where wp.course_id = v_attempt.course_id
                  and wp.user_id = v_uid
            )
        where a.id = v_attempt.id
        returning * into v_attempt;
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

-- Supabase grants execute on new functions to anon and authenticated
-- explicitly, not only through public; revoke all three, then grant
-- authenticated only.
revoke execute on function public.answer_question(uuid, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.answer_question(uuid, uuid, integer) to authenticated;
