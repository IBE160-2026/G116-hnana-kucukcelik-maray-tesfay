-- Story 1.1: this project does not auto-grant table privileges to the API
-- roles, so grant them explicitly. RLS (profiles_owner_all) still limits
-- every statement to the caller's own row. anon gets nothing.

revoke all on table public.profiles from anon;
grant select, insert, update, delete on table public.profiles to authenticated;
