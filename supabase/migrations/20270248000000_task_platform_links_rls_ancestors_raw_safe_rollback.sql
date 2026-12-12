-- Rollback for 20270248000000_task_platform_links_rls_ancestors_raw_safe.sql: restores
-- task_platform_links_select_rls to calling task_visible_v2_cached(task_id, ...) directly, exactly
-- as defined in 20270232000000_task_platform_links_cached_identity.sql.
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
