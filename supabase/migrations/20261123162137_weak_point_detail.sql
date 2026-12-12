-- Story 3.4: the Weak Point detail panel (FR26, AD-9).
-- * weak_point_detail(p_question_id) returns the caller's LATEST answer to
--   one of their questions, with the answer key that was already shown
--   after that answer (AD-9 allows it once an answer exists): for multiple
--   choice the options, correct_option and explanation; for a short answer
--   the stored answer text and feedback. model_answer is never returned
--   (Story 3.3's rule, unchanged).
-- * It answers for every question the caller has answered, whether or not
--   it is still a Weak Point.
-- * The answer-key columns stay closed to authenticated (column grants from
--   Story 2.4); this security definer function is the only way to read them
--   again, and it filters on auth.uid() explicitly (RLS does not apply
--   inside it).
-- Errors: 28000 not signed in; P0002 when the question does not exist, is
-- another user's, or has no answer by the caller (one message for all
-- three, so the existence of a foreign question cannot be probed).
-- No table, view or existing function changes.

create function public.weak_point_detail(p_question_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_type text;
  v_question text;
  v_options text[];
  v_correct_option integer;
  v_explanation text;
  v_answer public.question_answers%rowtype;
begin
  if v_uid is null then
    raise exception 'weak_point_detail: not signed in' using errcode = '28000';
  end if;

  select q.type, q.question, q.options, q.correct_option, q.explanation
    into v_type, v_question, v_options, v_correct_option, v_explanation
    from public.questions q
    where q.id = p_question_id and q.user_id = v_uid;
  if not found then
    raise exception 'weak_point_detail: not found' using errcode = 'P0002';
  end if;

  -- The latest answer, with the same order as the weak_points view.
  select * into v_answer
    from public.question_answers qa
    where qa.question_id = p_question_id and qa.user_id = v_uid
    order by qa.answered_at desc, qa.attempt_id desc
    limit 1;
  if not found then
    raise exception 'weak_point_detail: not found' using errcode = 'P0002';
  end if;

  if v_type = 'multiple_choice' then
    return jsonb_build_object(
      'type', v_type,
      'question', v_question,
      'options', to_jsonb(v_options),
      'correctOption', v_correct_option,
      'explanation', v_explanation,
      'chosenOption', v_answer.chosen_option,
      'verdict', v_answer.verdict,
      'answeredAt', v_answer.answered_at
    );
  end if;

  return jsonb_build_object(
    'type', v_type,
    'question', v_question,
    'answerText', v_answer.answer_text,
    'feedback', v_answer.feedback,
    'verdict', v_answer.verdict,
    'answeredAt', v_answer.answered_at
  );
end;
$$;

-- Supabase grants execute on new functions to anon and authenticated
-- explicitly, not only through public; revoke all three, then grant
-- authenticated only.
revoke execute on function public.weak_point_detail(uuid)
  from public, anon, authenticated;
grant execute on function public.weak_point_detail(uuid) to authenticated;
