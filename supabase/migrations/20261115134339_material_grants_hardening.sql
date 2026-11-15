-- Story 2.4 side fix (AD-2, AD-3): the generated material and the AI call log
-- are written only by the runner and the lib/ai gateway (service_role).
-- Students read them through RLS and nothing else.
--
-- Checked on dev (2026-11-15, information_schema.role_table_grants): the
-- authenticated role has no insert, update or delete on these four tables,
-- but it still holds TRUNCATE, REFERENCES and TRIGGER (and MAINTAIN), which
-- Supabase's default privileges for tables created by postgres in public
-- give to anon, authenticated and service_role (acl Dxtm). TRUNCATE ignores
-- RLS. None of these is reachable through the Data API today, but the
-- student role should hold select and nothing more.
--
-- revoke all, then grant select again: the result is select only, and the
-- insert/update/delete revocation is explicit should anything have granted
-- them. documents, document_pages, courses and profiles are not touched
-- here; they have student-driven writes and need their own review.

revoke all on table public.summary_points from authenticated;
grant select on table public.summary_points to authenticated;

revoke all on table public.key_concepts from authenticated;
grant select on table public.key_concepts to authenticated;

revoke all on table public.flashcards from authenticated;
grant select on table public.flashcards to authenticated;

revoke all on table public.ai_calls from authenticated;
grant select on table public.ai_calls to authenticated;
