-- Story 1.3 review fix: enforce in the database that the Processing Notice
-- acknowledgement is set once, with database time, and never cleared.
-- authenticated may update its own profiles row, so without this a direct
-- API call could clear, back-date or reset processing_notice_ack_at.

create function public.profiles_keep_notice_ack()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.processing_notice_ack_at is not null then
    -- Already acknowledged: keep the first time, whatever was sent.
    new.processing_notice_ack_at := old.processing_notice_ack_at;
  elsif new.processing_notice_ack_at is not null then
    -- First acknowledgement: use database time, not the caller's value.
    new.processing_notice_ack_at := now();
  end if;
  return new;
end;
$$;

-- Only the trigger should run this function.
revoke execute on function public.profiles_keep_notice_ack()
  from public, anon, authenticated;

create trigger profiles_keep_notice_ack
  before update on public.profiles
  for each row execute function public.profiles_keep_notice_ack();
