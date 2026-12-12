-- Story 1.3: when the student acknowledged the Processing Notice (FR8).
-- Null until acknowledged. Written only by features/account, which sets it
-- once (server time) and never clears it. Existing RLS (profiles_owner_all)
-- and grants (authenticated: select, update) already cover the new column.

alter table public.profiles
  add column processing_notice_ack_at timestamptz;
