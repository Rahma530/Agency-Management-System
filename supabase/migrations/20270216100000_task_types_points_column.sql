-- Makes the Creative points mapping (introduced in 20270216000000_creative_task_type_required.sql
-- as a hardcoded id->points table in src/lib/taskTypePoints.ts) a real, admin-editable column on
-- public.task_types instead — owner's follow-up request, 2026-12-01: she wants to be able to add
-- a Task Type AND set/edit/delete its points entirely from the UI (Head of Technical/Executive),
-- never by touching code again.
--
-- No new table, no new RLS: task_types already has exactly the write access this needs —
-- task_types_write_rls/task_types_update_rls (20261031900000_task_types.sql) already restrict
-- insert/update to executive/head_of_technical only, so adding one more column to update through
-- those same two policies requires no policy change at all. Read access stays open to every
-- authenticated user (unchanged) — same as every other task_types column, and harmless: a point
-- value isn't sensitive data, and the task CREATE/EDIT form never displays it to the employee
-- filling out a task (only the admin-only Task Type manager screens do — see
-- TaskTypeManager.tsx/TaskTypeInlineManager.tsx, both already gated to
-- executive/head_of_technical client-side via canManageTaskTypes, on top of this RLS).
--
-- default 0, not null: a task type with no points explicitly set (every non-Creative type: SEO's
-- 6 rows, programming_agent's 2 rows, and any "Other" row) is 0 points, same fallback value
-- getTaskTypePoints() already returned for an unmapped type before this migration — no behavior
-- change for anything outside the 6 graphic_designer-scoped rows backfilled below.
begin;

alter table public.task_types add column if not exists points integer not null default 0;
alter table public.task_types add constraint task_types_points_non_negative check (points >= 0);

-- Backfill the owner's point values onto the exact existing rows (never new rows — see
-- 20261031900000_task_types.sql's own seed data) for every real (non-"Other") task type in the
-- graphic_designer scope, i.e. the whole Creative design pool (also used by the ui_designer/
-- ui_ux_designer custom roles via taskTypeScopeMatchesRole() — see that file's own comment).
-- Post=1, Story=1, Logo=5, Brand Identity/Profile=10 (original 2026-12-01 brief), and — per the
-- owner's explicit 2026-12-01 follow-up — Banners=1 and صور منتجات المتجر (product photos)=1,
-- the two rows that were left at the 0-point default in the first pass pending her confirmation.
update public.task_types set points = 1 where id = 'tt-role-gd-1'; -- Social Media Post ("Post")
update public.task_types set points = 1 where id = 'tt-role-gd-2'; -- Social Media Story ("Story")
update public.task_types set points = 5 where id = 'tt-role-gd-3'; -- logo ("Logo")
update public.task_types set points = 10 where id = 'tt-role-gd-4'; -- Identity ("Brand Identity / Profile")
update public.task_types set points = 1 where id = 'tt-role-gd-5'; -- Banners
update public.task_types set points = 1 where id = 'tt-role-gd-6'; -- صور منتجات المتجر (product photos)

commit;
