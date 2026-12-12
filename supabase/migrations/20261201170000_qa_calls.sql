-- Story 6.1 + 6.2: Document Q&A call logging and daily cap (FR30-FR32,
-- NFR10, AD-7, AD-12). Spec: spec-6-spor-dokumentet.md v2 (frozen).
-- * ai_calls gets the prompt-cache token columns (Decision 11): Anthropic
--   reports cache writes and reads outside input_tokens.
-- * reserve_qa_call(p_model): security definer, auth.uid(). Under a
--   per-user transaction lock it counts the caller's 'qa' rows since
--   Europe/Oslo midnight; at 50 or more it refuses WITHOUT writing a row,
--   otherwise it inserts the placeholder (outcome 'error', all numbers 0)
--   and returns it (Decisions 3 and 9). The lock is needed because the
--   insert is not visible to a concurrent call before commit.
-- * finish_qa_call(...): security definer, auth.uid(). Writes the final
--   values on the caller's own 'qa' row while it is still the placeholder;
--   anything else is P0002.
-- * No p_user_id: the caller always has a user session (unlike the
--   service_role-only quiz RPCs). Table grants and policies on ai_calls are
--   unchanged: authenticated still has select only. The outcome check is
--   unchanged: a refused reservation leaves no row.
-- Error codes: 28000 (not signed in), 22023 (invalid model), P0002 (no such
-- reservation).

-- 1. Prompt-cache token columns --------------------------------------------------

alter table public.ai_calls
  add column cache_creation_input_tokens integer not null default 0
    check (cache_creation_input_tokens >= 0),
  add column cache_read_input_tokens integer not null default 0
    check (cache_read_input_tokens >= 0);

-- 2. reserve_qa_call -------------------------------------------------------------

create function public.reserve_qa_call(p_model text)
returns table (id uuid, created_at timestamptz, admitted boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  -- Europe/Oslo midnight of today, as an instant (lib/time.ts osloDayStart).
  v_day_start timestamptz :=
    (date_trunc('day', now() at time zone 'Europe/Oslo')) at time zone 'Europe/Oslo';
  v_used integer;
  v_id uuid;
  v_created_at timestamptz;
begin
  if v_uid is null then
    raise exception 'reserve_qa_call: not signed in' using errcode = '28000';
  end if;
  if p_model is null or char_length(p_model) not between 1 and 100 then
    raise exception 'reserve_qa_call: invalid model' using errcode = '22023';
  end if;

  -- One reservation at a time per user, so the count below sees every
  -- earlier reservation of the same user (DAILY_QA_CAP in features/qa/cap.ts).
  perform pg_advisory_xact_lock(hashtextextended('reserve_qa_call:' || v_uid::text, 0));

  select count(*) into v_used
    from public.ai_calls c
    where c.user_id = v_uid and c.kind = 'qa' and c.created_at >= v_day_start;
  if v_used >= 50 then
    return query select null::uuid, null::timestamptz, false;
    return;
  end if;

  insert into public.ai_calls as c
    (user_id, kind, job_id, model, input_tokens, output_tokens,
     cache_creation_input_tokens, cache_read_input_tokens,
     cost_estimate_usd, duration_ms, outcome)
  values (v_uid, 'qa', null, p_model, 0, 0, 0, 0, 0, 0, 'error')
  returning c.id, c.created_at into v_id, v_created_at;

  return query select v_id, v_created_at, true;
end;
$$;

revoke all on function public.reserve_qa_call(text) from public, anon, authenticated;
grant execute on function public.reserve_qa_call(text) to authenticated;

-- 3. finish_qa_call --------------------------------------------------------------

create function public.finish_qa_call(
  p_id uuid,
  p_model text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_cache_creation_input_tokens integer,
  p_cache_read_input_tokens integer,
  p_cost_estimate_usd numeric,
  p_duration_ms integer,
  p_outcome text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'finish_qa_call: not signed in' using errcode = '28000';
  end if;

  -- Only the caller's own 'qa' reservation, and only while it is still the
  -- placeholder reserve_qa_call wrote. The table's check constraints
  -- validate the values (outcome, non-negative numbers, model length).
  update public.ai_calls c
    set model = p_model,
        input_tokens = p_input_tokens,
        output_tokens = p_output_tokens,
        cache_creation_input_tokens = p_cache_creation_input_tokens,
        cache_read_input_tokens = p_cache_read_input_tokens,
        cost_estimate_usd = p_cost_estimate_usd,
        duration_ms = p_duration_ms,
        outcome = p_outcome
    where c.id = p_id
      and c.user_id = v_uid
      and c.kind = 'qa'
      and c.outcome = 'error'
      and c.input_tokens = 0
      and c.output_tokens = 0
      and c.cache_creation_input_tokens = 0
      and c.cache_read_input_tokens = 0
      and c.cost_estimate_usd = 0
      and c.duration_ms = 0;
  if not found then
    raise exception 'finish_qa_call: no such reservation' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.finish_qa_call(uuid, text, integer, integer, integer, integer, numeric, integer, text)
  from public, anon, authenticated;
grant execute on function public.finish_qa_call(uuid, text, integer, integer, integer, integer, numeric, integer, text)
  to authenticated;
