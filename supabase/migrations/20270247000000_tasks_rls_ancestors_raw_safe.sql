-- Fixes the production outage caused by 20270246000000_tasks_rls_inline_visibility.sql, which was
-- rolled back live via 20270246000000_tasks_rls_inline_visibility_rollback.sql (manual SQL in
-- Supabase SQL Editor -- production has been back on task_visible_v2_cached()-based
-- tasks_select_rls/tasks_update_rls, exactly as defined in 20270208000000_task_visible_v2_cached_
-- identity.sql, since that rollback; this migration re-applies the fix on top of that same base,
-- so this file -- not 20270246000000 -- is now the source of truth for these two policies. Anyone
-- running migrations from scratch will briefly apply 20270246000000's broken version and then have
-- it immediately overwritten by this one, since migrations run in filename order; no manual step is
-- needed to reconcile that.
--
-- Root problem 20270246000000 tried to fix (confirmed live via EXPLAIN ANALYZE as a real
-- authenticated session, 2026-12-10): task_visible_v2_cached(id, role, uid, team) is called once per
-- candidate row in a tasks scan, and its own body re-resolves the row's parent/grandparent/client
-- via LEFT JOINs *inside* a SECURITY DEFINER function every single call -- Postgres's planner can't
-- see or optimize across that opaque boundary, which is the dominant cost under load (772ms best
-- case measured 2026-12-10, 8-50+ second statement_timeout failures measured live the same day).
--
-- Why 20270246000000 broke production: it inlined the parent/grandparent `tasks`-to-`tasks` self-
-- join directly into tasks_select_rls/tasks_update_rls's own USING/WITH CHECK text, which runs
-- under the calling (authenticated) role -- but that role is itself subject to tasks_select_rls, so
-- the self-join re-triggered the same policy recursively ("infinite recursion detected in policy
-- for relation 'tasks'"). Postgres's rule: a table referencing itself in its own RLS policy can only
-- do so safely through a SECURITY DEFINER function, which bypasses the table's RLS entirely.
--
-- This migration's fix keeps that constraint, but splits what 20270246000000 merged wrongly:
--   1. task_ancestors_raw(p_task_id): a new, logic-free SECURITY DEFINER function that ONLY resolves
--      a task's self/parent/grandparent client_id/created_by/is_inhouse/is_test data via the same
--      LEFT JOINs task_visible_v2_cached used internally -- nothing else. Still SECURITY DEFINER
--      (required, since it joins `tasks` to itself), but it does no visibility computation.
--   2. task_visible_level(...) (unchanged, untouched by this migration) is called directly from
--      tasks_select_rls/tasks_update_rls's own USING/WITH CHECK text, instead of being nested a
--      further layer deep inside task_visible_v2_cached. task_visible_level never references
--      public.tasks itself (confirmed by reading its body), so calling it directly from the policy
--      carries no recursion risk -- only the self-referencing JOIN (step 1) needed to stay
--      SECURITY DEFINER.
--
-- The result lets Postgres's planner see and optimize the visibility check directly against the
-- policy's own scan, instead of treating it as one opaque per-row function call. Confirmed via a
-- BEGIN...ROLLBACK test against real production data (2026-12-10, am_agent-equivalent session):
-- Execution Time 14.960ms vs the 772ms task_visible_v2_cached baseline on the same shape of query --
-- confirmed with NO recursion error. Visibility semantics are intended to be identical to
-- task_visible_v2_cached's (same self/parent/grandparent task_visible_level calls, same sales/
-- is_test_identity gating) -- this is a performance change, not an access-control change.
--
-- task_visible_v2_cached() and task_visible_v2() are both left completely UNCHANGED and still used
-- by task_comments_select_rls/task_attachments_select_rls/task_platform_links_select_rls and ~15
-- other call sites -- only tasks_select_rls/tasks_update_rls are switched here.
--
-- Rollback: 20270247000000_tasks_rls_ancestors_raw_safe_rollback.sql (restores the
-- task_visible_v2_cached()-based versions, i.e. today's live production definitions).
begin;

create or replace function public.task_ancestors_raw(p_task_id text)
returns table (
  self_created_by text, self_client_id text, self_is_inhouse boolean, self_is_test boolean,
  p_id text, p_created_by text, p_client_id text, p_is_inhouse boolean,
  gp_id text, gp_created_by text, gp_client_id text, gp_is_inhouse boolean
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    tk.created_by, tk.client_id, coalesce(c.is_inhouse, false), tk.is_test,
    p.id, p.created_by, p.client_id, coalesce(pc.is_inhouse, false),
    gp.id, gp.created_by, gp.client_id, coalesce(gpc.is_inhouse, false)
  from public.tasks tk
  left join public.clients c on c.id = tk.client_id
  left join public.tasks p on p.id = tk.parent_task_id
  left join public.clients pc on pc.id = p.client_id
  left join public.tasks gp on gp.id = p.parent_task_id
  left join public.clients gpc on gpc.id = gp.client_id
  where tk.id = p_task_id;
$$;

revoke all on function public.task_ancestors_raw(text) from public, anon;
grant execute on function public.task_ancestors_raw(text) to authenticated;

drop policy if exists tasks_select_rls on public.tasks;
create policy tasks_select_rls on public.tasks for select to authenticated
using (
  (created_by = (select public.app_user_id()) and (select public.app_user_role()) <> 'sales')
  or exists (
    select 1 from public.task_ancestors_raw(tasks.id) a
    where (select public.app_user_role()) <> 'sales'
      and (not (select public.app_user_is_test_identity()) or a.self_is_test)
      and (
        public.task_visible_level(tasks.id, a.self_created_by, a.self_client_id, a.self_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team()))
        or (a.p_id is not null and public.task_visible_level(a.p_id, a.p_created_by, a.p_client_id, a.p_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())))
        or (a.gp_id is not null and public.task_visible_level(a.gp_id, a.gp_created_by, a.gp_client_id, a.gp_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())))
      )
  )
);

drop policy if exists tasks_update_rls on public.tasks;
create policy tasks_update_rls on public.tasks for update to authenticated
using (
  (created_by = (select public.app_user_id()) and (select public.app_user_role()) <> 'sales')
  or exists (
    select 1 from public.task_ancestors_raw(tasks.id) a
    where (select public.app_user_role()) <> 'sales'
      and (not (select public.app_user_is_test_identity()) or a.self_is_test)
      and (
        public.task_visible_level(tasks.id, a.self_created_by, a.self_client_id, a.self_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team()))
        or (a.p_id is not null and public.task_visible_level(a.p_id, a.p_created_by, a.p_client_id, a.p_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())))
        or (a.gp_id is not null and public.task_visible_level(a.gp_id, a.gp_created_by, a.gp_client_id, a.gp_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())))
      )
  )
)
with check (
  (
    (created_by = (select public.app_user_id()) and (select public.app_user_role()) <> 'sales')
    or exists (
      select 1 from public.task_ancestors_raw(tasks.id) a
      where (select public.app_user_role()) <> 'sales'
        and (not (select public.app_user_is_test_identity()) or a.self_is_test)
        and (
          public.task_visible_level(tasks.id, a.self_created_by, a.self_client_id, a.self_is_inhouse,
            (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team()))
          or (a.p_id is not null and public.task_visible_level(a.p_id, a.p_created_by, a.p_client_id, a.p_is_inhouse,
            (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())))
          or (a.gp_id is not null and public.task_visible_level(a.gp_id, a.gp_created_by, a.gp_client_id, a.gp_is_inhouse,
            (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())))
        )
    )
  )
  and (
    status <> 'closed'
    or public.task_closable(id)
    or created_by = (select public.app_user_id())
  )
);

commit;
