-- Story 1.4: the private Storage bucket for uploaded files (AD-2, FR8).
-- Objects live at <user_id>/<document_id>/<file>. Each policy matches the
-- first path segment to the caller, so a user only ever sees, writes or
-- deletes objects under their own prefix. Uploading also requires that the
-- caller has acknowledged the Processing Notice, so no content is stored
-- before FR8. The bucket enforces 20 MB and PDF only (the app's shared
-- limits in features/documents/limits.ts say the same); the global
-- [storage] file_size_limit in config.toml stays higher.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 20971520, array['application/pdf']);

create policy "documents_owner_select"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "documents_owner_insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1
      from public.profiles p
      where p.user_id = (select auth.uid())
        and p.processing_notice_ack_at is not null
    )
  );

create policy "documents_owner_delete"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
