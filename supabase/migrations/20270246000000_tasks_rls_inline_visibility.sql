-- Tasks create/refresh slowness under concurrent load -- confirmed via real EXPLAIN ANALYZE
-- (authenticated, non-superuser session, 2026-12-10): fetching 50 open tasks cost 772ms total,
-- with 3865 shared buffer hits for only 55 candidate rows (~70 buffers / ~14ms per row). Under
-- normal single-user load this is just slow; under concurrent load (several employees creating
-- tasks / refreshing the board at once) the same per-row cost, multiplied across many simultaneous
-- callers competing for CPU, pushed real requests past statement_timeout outright -- the exact
-- "Failed to create task: ... assignees/platforms could not be refreshed: canceling statement due
-- to statement timeout" error reported in production the same day.
--
-- This is the deliberately-deferred follow-up flagged in 20270208000000_task_visible_v2_cached_identity.sql's
-- own header: that migration fixed ONE identified cost (task_visible_v2's internal ctx CTE
-- recomputing the caller's role/uid/team on every row instead of reusing the InitPlan-cached
-- values) by introducing task_visible_v2_cached(id, role, uid, team). It explicitly did NOT touch
-- the other cost living inside that same function: task_visible_v2_cached is itself an opaque,
-- non-inlineable SECURITY DEFINER function, so -- exactly like the problem it was built to fix --
-- Postgres must invoke it as a black-box call once per candidate tasks row, and cannot fold its own
-- internal joins (resolving the task's client, parent task + parent's client, grandparent task +
-- grandparent's client) into the outer query's plan. That per-row function-call-and-rejoin cost is
-- the dominant cost measured in this migration's EXPLAIN ANALYZE (the identity-caching InitPlans
-- here total ~18ms for the whole query; the per-row Index Scan filter cost is ~754ms).
--
-- Fix: move that exact same ancestor-resolution logic (verbatim from task_visible_v2_cached's own
-- `t` CTE in 20270208000000) OUT of the opaque SECURITY DEFINER function and directly into
-- tasks_select_rls/tasks_update_rls's own USING/WITH CHECK text, as plain correlated
-- subqueries/EXISTS against the already-visible `tasks` row. Because this is now ordinary SQL in
-- the policy itself (not hidden behind a function call), Postgres's planner can see it, choose
-- proper index-backed joins, and -- critically -- short-circuit the parent/grandparent checks
-- entirely for the very common case of a top-level task (parent_task_id is null), instead of
-- always paying for an opaque function invocation regardless.
--
-- task_visible_level(...) itself (the actual per-role access-control decision: executive bypass,
-- creator, assignee, team-lead/team-member matching, am_agent client-ownership, marketing_manager
-- rules, etc.) is left COMPLETELY UNCHANGED, under its own name/signature, called with the exact
-- same four resolved inputs (task_id, created_by, client_id, is_inhouse) task_visible_v2_cached
-- always passed it, for the same three levels (self, parent, grandparent). Visibility semantics
-- are therefore unchanged -- this is a pure performance change, not a policy change.
--
-- task_visible_v2_cached itself is left in place, UNCHANGED, because 3 other call sites still use
-- it (task_comments_select_rls / task_attachments_select_rls from 20270245000000, and
-- task_platform_links_select_rls from 20270232000000) and were not implicated by the measured
-- 772ms query -- those remain an open follow-up if they show up as a bottleneck on their own, not
-- scope creep for this migration.
--
-- Deliberately NOT done here (flagged, not fixed): task_assignees_select_rls currently allows
-- reading any task_assignees row as long as the referenced task exists at all, with no visibility
-- check -- a separate, pre-existing access-scope question, not a performance regression from this
-- migration and not touched by it.
--
-- Rollback: re-apply 20270208000000_task_visible_v2_cached_identity.sql's tasks_select_rls /
-- tasks_update_rls definitions (back to calling task_visible_v2_cached(id, ...) directly). See the
-- paired _rollback.sql file.
begin;

drop policy if exists tasks_select_rls on public.tasks;
create policy tasks_select_rls on public.tasks for select to authenticated
using (
  (created_by = (select public.app_user_id()) and (select public.app_user_role()) <> 'sales')
  or (
    (select public.app_user_role()) <> 'sales'
    and (
      not (select public.app_user_is_test_identity())
      or is_test
    )
    and (
      public.task_visible_level(
        id, created_by, client_id,
        coalesce((select c.is_inhouse from public.clients c where c.id = tasks.client_id), false),
        (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())
      )
      or exists (
        select 1 from public.tasks p
        where p.id = tasks.parent_task_id
          and public.task_visible_level(
            p.id, p.created_by, p.client_id,
            coalesce((select pc.is_inhouse from public.clients pc where pc.id = p.client_id), false),
            (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())
          )
      )
      or exists (
        select 1 from public.tasks p
        join public.tasks gp on gp.id = p.parent_task_id
        where p.id = tasks.parent_task_id
          and public.task_visible_level(
            gp.id, gp.created_by, gp.client_id,
            coalesce((select gpc.is_inhouse from public.clients gpc where gpc.id = gp.client_id), false),
            (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())
          )
      )
    )
  )
);

drop policy if exists tasks_update_rls on public.tasks;
create policy tasks_update_rls on public.tasks for update to authenticated
using (
  (created_by = (select public.app_user_id()) and (select public.app_user_role()) <> 'sales')
  or (
    (select public.app_user_role()) <> 'sales'
    and (
      not (select public.app_user_is_test_identity())
      or is_test
    )
    and (
      public.task_visible_level(
        id, created_by, client_id,
        coalesce((select c.is_inhouse from public.clients c where c.id = tasks.client_id), false),
        (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())
      )
      or exists (
        select 1 from public.tasks p
        where p.id = tasks.parent_task_id
          and public.task_visible_level(
            p.id, p.created_by, p.client_id,
            coalesce((select pc.is_inhouse from public.clients pc where pc.id = p.client_id), false),
            (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())
          )
      )
      or exists (
        select 1 from public.tasks p
        join public.tasks gp on gp.id = p.parent_task_id
        where p.id = tasks.parent_task_id
          and public.task_visible_level(
            gp.id, gp.created_by, gp.client_id,
            coalesce((select gpc.is_inhouse from public.clients gpc where gpc.id = gp.client_id), false),
            (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())
          )
      )
    )
  )
)
with check (
  (
    (created_by = (select public.app_user_id()) and (select public.app_user_role()) <> 'sales')
    or (
      (select public.app_user_role()) <> 'sales'
      and (
        not (select public.app_user_is_test_identity())
        or is_test
      )
      and (
        public.task_visible_level(
          id, created_by, client_id,
          coalesce((select c.is_inhouse from public.clients c where c.id = tasks.client_id), false),
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())
        )
        or exists (
          select 1 from public.tasks p
          where p.id = tasks.parent_task_id
            and public.task_visible_level(
              p.id, p.created_by, p.client_id,
              coalesce((select pc.is_inhouse from public.clients pc where pc.id = p.client_id), false),
              (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())
            )
        )
        or exists (
          select 1 from public.tasks p
          join public.tasks gp on gp.id = p.parent_task_id
          where p.id = tasks.parent_task_id
            and public.task_visible_level(
              gp.id, gp.created_by, gp.client_id,
              coalesce((select gpc.is_inhouse from public.clients gpc where gpc.id = gp.client_id), false),
              (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())
            )
        )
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
