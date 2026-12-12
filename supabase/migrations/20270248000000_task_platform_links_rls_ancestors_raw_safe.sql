-- Follow-up to 20270247000000_tasks_rls_ancestors_raw_safe.sql, flagged there but not fixed yet:
-- task_platform_links_select_rls (20270232000000_task_platform_links_cached_identity.sql) still
-- calls task_visible_v2_cached(task_id, role, uid, team) once per candidate row -- exactly the
-- same opaque-SECURITY-DEFINER-function-per-row cost that made tasks_select_rls slow, and this
-- table is flagged in that same 20270232000000 migration's own header as growing "at least as fast
-- as tasks -- in practice faster" (a task can have more than one linked platform), large enough to
-- paginate.
--
-- Depends on task_ancestors_raw(), created in 20270247000000 -- this migration must run after it.
--
-- Fix is the identical split used for tasks_select_rls/tasks_update_rls: resolve ancestor data via
-- the (already SECURITY DEFINER, already-created) task_ancestors_raw(), and call
-- task_visible_level() directly instead of leaving it nested a layer deeper inside
-- task_visible_v2_cached. No table self-reference is introduced here (task_platform_links doesn't
-- reference itself), so there is no recursion risk to begin with -- this is purely about letting
-- the planner see through the per-row cost, same as the tasks fix.
--
-- Visibility semantics unchanged from task_visible_v2_cached's (same self/parent/grandparent
-- task_visible_level calls, same sales/is_test_identity gating) -- performance-only change.
--
-- Rollback: 20270248000000_task_platform_links_rls_ancestors_raw_safe_rollback.sql (restores
-- today's live task_visible_v2_cached()-based definition).
begin;

drop policy if exists "task_platform_links_select_rls" on public.task_platform_links;
create policy "task_platform_links_select_rls" on public.task_platform_links
for select to authenticated
using (
  exists (
    select 1 from public.task_ancestors_raw(task_platform_links.task_id) a
    where (select public.app_user_role()) <> 'sales'
      and (not (select public.app_user_is_test_identity()) or a.self_is_test)
      and (
        public.task_visible_level(task_platform_links.task_id, a.self_created_by, a.self_client_id, a.self_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team()))
        or (a.p_id is not null and public.task_visible_level(a.p_id, a.p_created_by, a.p_client_id, a.p_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())))
        or (a.gp_id is not null and public.task_visible_level(a.gp_id, a.gp_created_by, a.gp_client_id, a.gp_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())))
      )
  )
);

commit;
