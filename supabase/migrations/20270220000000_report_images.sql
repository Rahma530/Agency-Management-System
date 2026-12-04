-- Owner request (2026-12-04): let whoever is editing a report's draft text insert an image
-- anywhere in it (not only the images that already arrive automatically via a linked task's own
-- attachments), and have it persist with the saved report. Same established metadata-table +
-- private-Storage-bucket shape as task_attachments/daily_log_attachments, at report grain, with a
-- dedicated bucket ('report-images', owner's own choice over reusing task-attachments, to keep
-- report-authored images cleanly separated from task evidence).
--
-- Visibility deliberately mirrors report_row_readable/report_row_editable (not a re-derived
-- predicate of its own) for the same reason daily_log_attachments' header gives for daily_logs:
-- those two functions already encode every report-visibility branch this schema has grown
-- (scope_type, generated_by, executive/head_of_technical, test-identity guard, comparison-only
-- legacy rows, ...) and copying any of that here would drift the moment report_row_readable/
-- report_row_editable next changes. SELECT uses report_row_readable (anyone who can open the
-- report can see images already inserted into it); INSERT uses report_row_editable (same gate
-- save_report_version_v2 itself enforces) — a read-only viewer cannot add a new image. DELETE is
-- uploader-only, same stricter-than-edit convention every other attachment table in this schema
-- already uses (a deleted file is often unrecoverable, unlike a text edit which Undo/version
-- history can still recover).
--
-- Link lifetime: signed URLs from this bucket use the SAME 30-day TTL as every other attachment
-- link embedded in a report's content_text (ATTACHMENT_LINK_TTL_SECONDS in
-- ReportDraftWorkspace.tsx) — the owner's own choice, consistent with the existing, accepted
-- limitation that a private bucket's link eventually expires if the report sits unopened/
-- unexported past that window (documented where ATTACHMENT_LINK_TTL_SECONDS is defined).
begin;

create table public.report_images (
  id text primary key,
  report_id text not null references public.reports (id) on delete cascade,
  storage_path text not null,
  filename text not null,
  file_size bigint not null,
  mime_type text not null,
  uploaded_by text not null references public.users (id),
  uploaded_at timestamptz not null default now()
);

create index idx_report_images_report_id on public.report_images (report_id);

alter table public.report_images enable row level security;

create policy "report_images_select_rls" on public.report_images
for select to authenticated
using (public.report_row_readable(report_id));

create policy "report_images_insert_rls" on public.report_images
for insert to authenticated
with check (
  uploaded_by = public.app_user_id()
  and public.report_row_editable(report_id)
);

create policy "report_images_delete_rls" on public.report_images
for delete to authenticated
using (uploaded_by = public.app_user_id());

grant select, insert, delete on public.report_images to authenticated;

-- Private bucket, folder-per-report (first path segment is report_id, matched by the storage
-- policies below). Images only (unlike task/daily-log attachments, which also accept docs/video —
-- this is specifically "insert a picture into the draft text"), same 50MB cap as every other
-- attachment bucket.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'report-images',
  'report-images',
  false,
  52428800,
  array['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "report_images_objects_select_rls" on storage.objects
for select to authenticated
using (
  bucket_id = 'report-images'
  and public.report_row_readable((storage.foldername(storage.objects.name))[1])
);

create policy "report_images_objects_insert_rls" on storage.objects
for insert to authenticated
with check (
  bucket_id = 'report-images'
  and public.report_row_editable((storage.foldername(storage.objects.name))[1])
);

-- DELETE — keyed off the still-existing report_images metadata row (storage_path), same pattern
-- as task_attachments/daily_log_attachments: the frontend must call Storage .remove() BEFORE
-- deleting the report_images row.
create policy "report_images_objects_delete_rls" on storage.objects
for delete to authenticated
using (
  bucket_id = 'report-images'
  and exists (
    select 1 from public.report_images a
    where a.storage_path = storage.objects.name
      and a.uploaded_by = public.app_user_id()
  )
);

commit;
