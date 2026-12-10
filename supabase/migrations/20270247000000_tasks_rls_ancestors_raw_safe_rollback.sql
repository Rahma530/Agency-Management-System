-- Rollback for 20270247000000_tasks_rls_ancestors_raw_safe.sql: restores
-- tasks_select_rls/tasks_update_rls to calling task_visible_v2_cached(id, ...) directly -- i.e.
-- today's live (pre-this-migration) production definitions, exactly as defined in
-- 20270208000000_task_visible_v2_cached_identity.sql. Does not drop task_ancestors_raw (harmless to
-- leave in place, unused) -- drop it manually afterwards if desired:
--   drop function if exists public.task_ancestors_raw(text);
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
