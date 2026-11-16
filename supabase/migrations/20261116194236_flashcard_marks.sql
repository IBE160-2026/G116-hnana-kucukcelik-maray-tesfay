-- Story 3.1: review marks for flashcards (AD-2, AD-10, AD-11, FR20/FR21).
-- * flashcards gets unique (id, user_id) so flashcard_marks can reference it
--   with a composite owner FK (same pattern as courses_id_user_id_key).
-- * flashcard_marks: one row per flashcard (the latest mark only, no
--   history), owned by the student, cascading from its flashcard; deleting
--   a Document or replacing the flashcards (replace_material) removes the
--   marks with them.
-- * marked_at is always set by the database (trigger), never by the client.
-- * Students write their own marks through the user-session client (the
--   features/review Server Action, PostgREST upsert on flashcard_id); no
--   delete through the API.

-- 1. flashcards: target for the composite owner FK -------------------------------

alter table public.flashcards
  add constraint flashcards_id_user_id_key unique (id, user_id);

-- 2. flashcard_marks ---------------------------------------------------------------

create table public.flashcard_marks (
  id uuid primary key default gen_random_uuid(),
  flashcard_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  mark text not null check (mark in ('knew', 'did_not_know')),
  marked_at timestamptz not null default now(),
  -- The pair must be one of the caller's own flashcards; with the RLS check
  -- on user_id below, a mark can never point at another student's card.
  constraint flashcard_marks_flashcard_owner_fkey foreign key (flashcard_id, user_id)
    references public.flashcards (id, user_id) on delete cascade,
  constraint flashcard_marks_flashcard_id_key unique (flashcard_id)
);

create index flashcard_marks_user_id_idx on public.flashcard_marks (user_id);

-- 3. marked_at is always the database's clock (decision 5) ---------------------------

create function public.flashcard_marks_set_marked_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.marked_at := now();
  return new;
end;
$$;

revoke execute on function public.flashcard_marks_set_marked_at()
  from public, anon, authenticated;

create trigger flashcard_marks_set_marked_at
  before insert or update on public.flashcard_marks
  for each row execute function public.flashcard_marks_set_marked_at();

-- 4. RLS and privileges ----------------------------------------------------------------

alter table public.flashcard_marks enable row level security;

create policy "flashcard_marks_owner_all"
  on public.flashcard_marks
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Supabase's default privileges give anon and authenticated TRUNCATE,
-- REFERENCES, TRIGGER and MAINTAIN on a new public table; revoke them all.
-- Students may read their marks and write only flashcard_id, user_id and
-- mark: PostgREST's upsert (ON CONFLICT (flashcard_id) DO UPDATE SET ...)
-- sets every column it inserted, so update needs the same three. id and
-- marked_at are never client-writable; no delete through the API.
revoke all on table public.flashcard_marks from anon, authenticated;
grant select on table public.flashcard_marks to authenticated;
grant insert (flashcard_id, user_id, mark) on table public.flashcard_marks to authenticated;
grant update (flashcard_id, user_id, mark) on table public.flashcard_marks to authenticated;
grant all on table public.flashcard_marks to service_role;
