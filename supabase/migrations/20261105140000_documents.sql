-- Story 1.4: uploaded Documents and their text, page by page (AD-2, AD-5).
-- Written only by features/documents. Every row has a non-null user_id
-- (cascade from auth.users), RLS with one owner policy and explicit grants.
-- Deleting a Course removes its Documents; deleting a Document removes its
-- pages. Later steps read text only from document_pages.

-- Lets documents reference (course id, owner) together, so a Document can
-- only ever belong to a Course of the same user, even through raw API calls
-- (a plain foreign key check ignores RLS).
alter table public.courses
  add constraint courses_id_user_id_key unique (id, user_id);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid not null,
  file_name text not null check (char_length(file_name) between 1 and 255),
  storage_path text not null unique,
  size_bytes bigint not null check (size_bytes > 0),
  page_count integer check (page_count >= 0),
  status text not null default 'extracting'
    check (status in ('extracting', 'ready', 'unsupported_scanned', 'extraction_failed')),
  created_at timestamptz not null default now(),
  constraint documents_course_owner_fkey foreign key (course_id, user_id)
    references public.courses (id, user_id) on delete cascade,
  -- The Storage object lives at <user_id>/<document id>/<file>.
  constraint documents_storage_path_owner
    check (storage_path like (user_id::text || '/' || id::text || '/%')),
  -- Lets document_pages reference (document id, owner) together.
  constraint documents_id_user_id_key unique (id, user_id)
);

create index documents_user_id_idx on public.documents (user_id);
create index documents_course_id_created_at_idx
  on public.documents (course_id, created_at desc);

alter table public.documents enable row level security;

create policy "documents_owner_all"
  on public.documents
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create table public.document_pages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  document_id uuid not null,
  page_number integer not null check (page_number >= 1),
  text text not null default '',
  constraint document_pages_document_owner_fkey foreign key (document_id, user_id)
    references public.documents (id, user_id) on delete cascade,
  constraint document_pages_document_id_page_number_key
    unique (document_id, page_number)
);

create index document_pages_user_id_idx on public.document_pages (user_id);

alter table public.document_pages enable row level security;

create policy "document_pages_owner_all"
  on public.document_pages
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- This project does not auto-grant table privileges to the API roles.
-- RLS (the owner policies above) still limits every statement to the
-- caller's rows. anon gets nothing.
revoke all on table public.documents from anon;
grant select, insert, update, delete on table public.documents to authenticated;
grant all on table public.documents to service_role;

revoke all on table public.document_pages from anon;
grant select, insert, update, delete on table public.document_pages to authenticated;
grant all on table public.document_pages to service_role;
