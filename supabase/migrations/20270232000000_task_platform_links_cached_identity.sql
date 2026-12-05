-- Owner report (2026-12-05): Task Board data (tasks/task_assignees/task_platform_links) still
-- painfully slow on login, screenshots showing task_platform_links alone taking 8.55s for a single
-- page.
--
-- Root cause: 20270208000000_task_visible_v2_cached_identity.sql fixed the exact same per-row-RLS
-- cost (confirmed via real EXPLAIN ANALYZE: 18234ms of an 18295ms query was task_visible_v2(id)
-- re-deriving the caller's own role/uid/team from scratch on every one of 2829 candidate rows) but
-- —by its own header's explicit admission— scoped the fix to only the two policies implicated by
-- that one measurement (tasks_select_rls/tasks_update_rls). It left ~15 other call sites, including
-- task_platform_links_select_rls (20261108000000_task_platforms.sql), still calling the slow,
-- uncached task_visible_v2(task_id) directly, with no ticket ever opened to revisit them.
--
-- task_platform_links is exactly the kind of table that fix never reached: one row per task PER
-- LINKED PLATFORM (its own fetchTaskPlatformLinks() comment notes it "grows at least as fast as
-- tasks" — in practice faster, since a task can have more than one platform), now large enough to
-- paginate (fetchAllRows), and its RLS evaluates task_visible_v2 fresh for every row of every page.
--
-- Fix: switch task_platform_links_select_rls to the same task_visible_v2_cached(...) function
-- 20270208000000 already created, passing role/uid/team as InitPlan-cached parameters instead of
-- letting the function recompute them per row — identical pattern, identical visibility semantics,
-- no new function needed. task_assignees_select_rls is NOT touched here: its own policy is a plain
-- `exists (select 1 from tasks t where t.id = ...)`, which already goes through tasks' own
-- (already-cached) tasks_select_rls automatically whenever Postgres evaluates that subquery, so it
-- was never exposed to this cost in the first place.
--
-- task_comments_select_rls/task_attachments_select_rls still call the uncached function too, but
-- are bounded by the frontend's own `.in('task_id', activeTaskIds)` filter (open tasks only) rather
-- than scanning the whole table — lower-urgency than task_platform_links, left for a follow-up if
-- still slow after this.
--
-- Rollback: `drop policy if exists "task_platform_links_select_rls" on public.task_platform_links;
-- create policy "task_platform_links_select_rls" on public.task_platform_links for select to
-- authenticated using (public.task_visible_v2(task_id));`
begin;

drop policy if exists "task_platform_links_select_rls" on public.task_platform_links;
create policy "task_platform_links_select_rls" on public.task_platform_links
for select to authenticated
using (
  public.task_visible_v2_cached(
    task_id,
    (select public.app_user_role()),
    (select public.app_user_id()),
    (select public.app_user_team())
  )
);

commit;
