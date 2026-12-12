-- Story 1.1 review fix: profiles rows are created by the auth trigger and
-- removed by the cascade from auth.users, so the API role needs only
-- select and update. The secret-key admin client (service_role) gets full
-- access; it bypasses RLS and is used only by privileged server code/tests.

revoke insert, delete on table public.profiles from authenticated;
grant all on table public.profiles to service_role;
