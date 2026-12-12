-- Story 1.2: a student's Courses (AD-2 RLS pattern). Written only by
-- features/courses. Deleting the auth user removes their Courses.

create table public.courses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  created_at timestamptz not null default now()
);

create index courses_user_id_idx on public.courses (user_id);

alter table public.courses enable row level security;

create policy "courses_owner_all"
  on public.courses
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- This project does not auto-grant table privileges to the API roles.
-- RLS (courses_owner_all) still limits every statement to the caller's rows.
revoke all on table public.courses from anon;
grant select, insert, update, delete on table public.courses to authenticated;
grant all on table public.courses to service_role;
