-- Follow-up to 20270206000000_rls_initplan_caching_tasks.sql (InitPlan-caches the BARE
-- app_user_id()/app_user_role() calls written directly in tasks_select_rls/tasks_update_rls's own
-- USING/WITH CHECK text) and 20270207000000_tasks_test_identity_caching_and_indexes.sql (indexes +
-- test-identity caching). Both already confirmed, via real EXPLAIN ANALYZE against production,
-- that those two fixes work (InitPlan 1/2/3 run with loops=1). What they explicitly did NOT touch
-- -- noted in both files' own headers -- is the per-row cost of calling task_visible_v2(id) itself
-- once for every candidate row in a tasks scan.
--
-- New EXPLAIN ANALYZE against production (am_team_lead session, fetchTasksWindowed's real filter,
-- 2026-11-29), confirms task_visible_v2(id) is now the dominant cost and has gotten WORSE as the
-- table has grown: 18234ms out of an 18295ms total execution time was spent evaluating
-- task_visible_v2(tasks.id) across 2829 candidate rows (1052 passed + 1777 removed by the filter)
-- -- roughly 6.4ms per call, with 229,050 total buffer hits for that one Bitmap Heap Scan.
--
-- Root cause (confirmed by reading task_visible_v2's live body in
-- 20270201000000_test_identity_foundation.sql, not guessed): the function's own internal `ctx` CTE
-- --
--   with ctx as (
--     select public.app_user_role() as role, public.app_user_id() as uid, public.app_user_team() as team
--   )
-- -- recomputes the CALLER's own identity (role/uid/team -- the exact same three values already
-- InitPlan-cached once by 20270206000000 at the POLICY level) from scratch on every single one of
-- the 2829 invocations, because task_visible_v2 is itself an opaque, non-inlineable SECURITY
-- DEFINER function -- Postgres cannot see through it to realize ctx's value never changes across
-- rows of the same query. Each of those three nested SECURITY DEFINER calls carries its own
-- non-trivial per-call overhead (confirmed in the same EXPLAIN ANALYZE: app_user_role() alone took
-- 2.7ms for a SINGLE call at the policy level) -- multiplied by 2829 rows, this plausibly accounts
-- for most of the observed 18.2s.
--
-- Fix (the "pass cached ctx as parameters" idea discussed and explicitly confirmed with the owner
-- before implementing -- NOT the previously-rejected ACL/cache-table approach: no new tables, no
-- triggers, no write-time load, nothing stored anywhere):
--
--   A NEW function, task_visible_v2_cached(p_task_id, p_role, p_uid, p_team), with the exact same
--   body as today's live task_visible_v2(text) (copied verbatim, is_test check included), except
--   its ctx CTE is replaced by just using the three passed-in parameters directly -- no internal
--   recomputation at all. Only the two hot-path policies actually implicated by the measured
--   18.2s query -- tasks_select_rls and tasks_update_rls, both of which scan many candidate rows
--   per query -- are switched to call this new function, passing (select
--   public.app_user_role())/(select public.app_user_id())/(select public.app_user_team()) so
--   Postgres InitPlan-caches those three calls ONCE per query (same proven mechanism as
--   20270206000000), then reuses the cached scalars across all 2829+ invocations instead of
--   recomputing them each time.
--
--   The original task_visible_v2(text) function is left completely UNCHANGED, under its own
--   unchanged name and signature. Every other call site that uses it today (task_comments_*_rls,
--   task_attachments_*_rls, tasks_insert_rls's parent-task check, daily_logs/reports visibility,
--   storage policies, etc. -- roughly 15 other places) keeps calling task_visible_v2(text) exactly
--   as before, completely unaffected by this migration. This avoids ever having to DROP the
--   existing function (which Postgres would refuse without CASCADE, since RLS policies that
--   reference it register a dependency on it -- CASCADE would silently drop every policy that
--   uses it) and keeps the blast radius limited to exactly the two policies the real data
--   implicated.
--
-- Visibility semantics are unchanged -- task_visible_v2_cached computes the exact same boolean as
-- task_visible_v2 always has, for the same (task, role, uid, team) inputs; this is a pure
-- performance change, not a policy change. Verify with a fresh EXPLAIN ANALYZE after applying.
--
-- Rollback: `drop function if exists public.task_visible_v2_cached(text, text, text, text);` then
-- re-apply 20270206000000_rls_initplan_caching_tasks.sql's tasks_select_rls/tasks_update_rls
-- definitions (back to calling task_visible_v2(id) directly).
begin;

create or replace function public.task_visible_v2_cached(
  p_task_id text,
  p_role text,
  p_uid text,
  p_team text
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with t as (
    select
      tk.id, tk.created_by, tk.client_id, tk.is_test,
      coalesce(c.is_inhouse, false) as is_inhouse,
      p.id as p_id, p.created_by as p_created_by, p.client_id as p_client_id,
      coalesce(pc.is_inhouse, false) as p_is_inhouse,
      gp.id as gp_id, gp.created_by as gp_created_by, gp.client_id as gp_client_id,
      coalesce(gpc.is_inhouse, false) as gp_is_inhouse
    from public.tasks tk
    left join public.clients c on c.id = tk.client_id
    left join public.tasks p on p.id = tk.parent_task_id
    left join public.clients pc on pc.id = p.client_id
    left join public.tasks gp on gp.id = p.parent_task_id
    left join public.clients gpc on gpc.id = gp.client_id
    where tk.id = p_task_id
  )
  select
    p_role <> 'sales'
    and exists (select 1 from t)
    and (not public.app_user_is_test_identity() or exists (select 1 from t where t.is_test))
    and (
      exists (
        select 1 from t
        where public.task_visible_level(t.id, t.created_by, t.client_id, t.is_inhouse, p_role, p_uid, p_team)
      )
      or exists (
        select 1 from t
        where t.p_id is not null
          and public.task_visible_level(t.p_id, t.p_created_by, t.p_client_id, t.p_is_inhouse, p_role, p_uid, p_team)
      )
      or exists (
        select 1 from t
        where t.gp_id is not null
          and public.task_visible_level(t.gp_id, t.gp_created_by, t.gp_client_id, t.gp_is_inhouse, p_role, p_uid, p_team)
      )
    );
$$;

revoke all on function public.task_visible_v2_cached(text, text, text, text) from public, anon;
grant execute on function public.task_visible_v2_cached(text, text, text, text) to authenticated;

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
