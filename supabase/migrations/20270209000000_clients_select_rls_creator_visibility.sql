-- Fix: clients_select_rls was missing a "task creator" visibility path that
-- task_visible_level() (governing task visibility) already grants.
--
-- Root cause (confirmed with real production data, 3 verified (user, client) pairs):
-- an employee whose role falls into the seo_agent / social_media_agent /
-- marketing_manager / else branches of clients_select_rls can see a TASK they
-- created (task_visible_level grants visibility via `created_by = p_uid`, a path
-- that is independent of task_assignees), but could NOT see the CLIENT that task
-- belongs to, because every one of those branches only checks
--   exists (select 1 from task_assignees ta where ta.task_id = t.id and ta.user_id = app_user_id())
-- with no equivalent "or t.created_by = app_user_id()" path. Net effect: the task
-- shows up in the UI, but its client lookup (a pure client-side array lookup
-- against the clients the user is allowed to SELECT) comes back empty, so the
-- task appears with its client info missing / "unassigned".
--
-- This is a pure visibility-scope fix: no column-level grants change, no other
-- role's access changes, and no existing access is narrowed — this only ADDS a
-- creator-based path, mirroring task_visible_level()'s own
-- `p_created_by = p_uid` branch (see 20270130000000_non_recursive_task_visibility.sql).
--
-- Not a performance/timeout fix: raising statement_timeout was already applied
-- separately as an interim stopgap for the unrelated slow-query investigation;
-- this migration does not touch timeouts, retries, or loading behavior.
--
-- Every branch below is copied verbatim from the live policy
-- (20270104000000_head_of_sales_role.sql) except for the added creator check in
-- seo_agent / social_media_agent / marketing_manager / else.

begin;

drop policy if exists "clients_select_rls" on public.clients;
create policy "clients_select_rls"
on public.clients
for select
to authenticated
using (
  case public.app_user_role()
    when 'sales' then sales_owner_id = public.app_user_id()
    when 'executive' then true
    when 'head_of_technical' then true
    when 'am_team_lead' then true
    when 'am_agent' then am_agent_id = public.app_user_id()
    when 'media_buying_team_lead' then true
    when 'media_buying_agent' then public.agent_assigned(id, 'media_buying')
    when 'seo_team_lead' then true
    when 'social_media_team_lead' then true
    when 'head_of_sales' then true
    when 'seo_agent' then (
      public.agent_assigned(id, 'seo')
      or exists (
        select 1
        from public.tasks t
        where t.client_id = clients.id
          and (
            t.created_by = public.app_user_id()
            or exists (select 1 from public.task_assignees ta where ta.task_id = t.id and ta.user_id = public.app_user_id())
          )
      )
    )
    when 'social_media_agent' then (
      public.agent_assigned(id, 'social_media')
      or exists (
        select 1
        from public.tasks t
        where t.client_id = clients.id
          and (
            t.created_by = public.app_user_id()
            or exists (select 1 from public.task_assignees ta where ta.task_id = t.id and ta.user_id = public.app_user_id())
          )
      )
    )
    when 'marketing_manager' then (
      is_inhouse
      or exists (
        select 1
        from public.tasks t
        where t.client_id = clients.id
          and (
            t.created_by = public.app_user_id()
            or exists (select 1 from public.task_assignees ta where ta.task_id = t.id and ta.user_id = public.app_user_id())
          )
      )
    )
    else exists (
      select 1
      from public.tasks t
      where t.client_id = clients.id
        and (
          t.created_by = public.app_user_id()
          or exists (select 1 from public.task_assignees ta where ta.task_id = t.id and ta.user_id = public.app_user_id())
        )
    )
  end
);

commit;
