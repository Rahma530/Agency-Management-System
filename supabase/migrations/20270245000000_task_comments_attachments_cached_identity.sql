-- Follow-up flagged in 20270232000000_task_platform_links_cached_identity.sql's own header:
-- "task_comments_select_rls/task_attachments_select_rls still call the uncached function too, but
-- are bounded by the frontend's own `.in('task_id', activeTaskIds)` filter (open tasks only) rather
-- than scanning the whole table -- lower-urgency than task_platform_links, left for a follow-up if
-- still slow after this."
--
-- Doing that follow-up now as a precautionary measure ahead of the Thu-Sat peak-load window
-- (owner request, 2026-12-09), independent of the swap/CPU reading that prompted it -- a review of
-- pg_stat_statements showed the current swap pressure is actually coming from a Supabase Studio
-- dashboard introspection query, not from this app's own traffic, so this migration is not "the
-- fix" for that reading; it's the already-identified, still-open app-side follow-up, done while
-- we're looking at this.
--
-- Both policies currently call public.task_visible_v2(t.id) once per row of their EXISTS subquery
-- (once per comment / once per attachment on a task), which -- per 20270208000000's own measured
-- finding -- recomputes the caller's own role/uid/team from scratch on every single call via its
-- internal `ctx` CTE, instead of reusing the three values already InitPlan-cached once per query at
-- the policy level. A task with many comments or many attachments pays that per-row cost on every
-- fetch of its own comments/attachments list.
--
-- Fix: identical pattern to 20270232000000 -- switch both SELECT policies to
-- task_visible_v2_cached(task_id, role, uid, team), passing (select public.app_user_role())/
-- (select public.app_user_id())/(select public.app_user_team()) so Postgres InitPlan-caches those
-- three calls once per query. No new function needed (task_visible_v2_cached already exists from
-- 20270208000000). Visibility semantics are unchanged -- task_visible_v2_cached computes the exact
-- same boolean as task_visible_v2 for the same (task, role, uid, team) inputs; this is a pure
-- performance change.
--
-- Scope, deliberately narrow (matching the flagged follow-up exactly): only the two SELECT
-- policies are touched here. task_comments_insert_rls/task_attachments_insert_rls and the
-- task-attachments storage.objects select/insert policies all still call task_visible_v2(t.id)
-- unchanged -- each of those only ever evaluates the function for ONE row (the single comment/
-- attachment/file being inserted or fetched), so they were never exposed to the per-row-scan cost
-- this migration addresses, and touching them would be scope creep beyond what was flagged.
--
-- Rollback: re-apply 20261104100000_task_visibility_cutover.sql's task_comments_select_rls /
-- task_attachments_select_rls definitions (back to calling task_visible_v2(t.id) directly).
begin;

drop policy if exists task_comments_select_rls on public.task_comments;
create policy task_comments_select_rls on public.task_comments for select to authenticated
using (exists (
  select 1 from public.tasks t
  where t.id = task_comments.task_id
    and public.task_visible_v2_cached(
      t.id,
      (select public.app_user_role()),
      (select public.app_user_id()),
      (select public.app_user_team())
    )
));

drop policy if exists task_attachments_select_rls on public.task_attachments;
create policy task_attachments_select_rls on public.task_attachments for select to authenticated
using (exists (
  select 1 from public.tasks t
  where t.id = task_attachments.task_id
    and public.task_visible_v2_cached(
      t.id,
      (select public.app_user_role()),
      (select public.app_user_id()),
      (select public.app_user_team())
    )
));

commit;
