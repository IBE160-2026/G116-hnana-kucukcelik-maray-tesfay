-- Story 1.5: .txt/.md uploads and the Document's language (FR6, FR7, AD-5).
-- documents.detected_language is the Output Language default and the `lang`
-- of source text: 'nb' (Bokmål and Nynorsk) or 'en', set by
-- features/documents when a Document becomes ready, null before that. The
-- existing RLS policy and grants on documents cover the new column.

alter table public.documents
  add column detected_language text
    check (detected_language in ('nb', 'en'));

alter table public.documents
  add constraint documents_detected_language_ready
    check (detected_language is null or status = 'ready');

-- The bucket now also takes plain text and Markdown (still 20 MB). The app's
-- shared limits in features/documents/limits.ts say the same.
update storage.buckets
  set allowed_mime_types = array['application/pdf', 'text/plain', 'text/markdown']
  where id = 'documents';
