-- Rollback for 20270246000000_tasks_rls_inline_visibility.sql: restores
-- tasks_select_rls/tasks_update_rls to calling task_visible_v2_cached(id, ...) directly, exactly as
-- they were defined in 20270208000000_task_visible_v2_cached_identity.sql. No change to
-- task_visible_v2_cached or task_visible_level is needed -- neither was touched by the forward
-- migration.
begin;

drop policy if exists tasks_select_rls on public.tasks;
create policy tasks_select_rls on public.tasks for select to authenticated
using (
  (created_by = (select public.app_user_id()) and (select public.app_user_role()) <> 'sales')
  or public.task_visible_v2_cached(
    id,
    (select public.app_user_role()),
    (select public.app_user_id()),
    (select public.app_user_team())
  )
);

drop policy if exists tasks_update_rls on public.tasks;
create policy tasks_update_rls on public.tasks for update to authenticated
using (
  (created_by = (select public.app_user_id()) and (select public.app_user_role()) <> 'sales')
  or public.task_visible_v2_cached(
    id,
    (select public.app_user_role()),
    (select public.app_user_id()),
    (select public.app_user_team())
  )
)
with check (
  (
    (created_by = (select public.app_user_id()) and (select public.app_user_role()) <> 'sales')
    or public.task_visible_v2_cached(
      id,
      (select public.app_user_role()),
      (select public.app_user_id()),
      (select public.app_user_team())
    )
  )
  and (
    status <> 'closed'
    or public.task_closable(id)
    or created_by = (select public.app_user_id())
  )
);

commit;
