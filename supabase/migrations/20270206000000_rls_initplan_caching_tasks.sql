-- Performance fix for the reproducible "canceling statement due to statement timeout" (57014)
-- seen on the tasks fetch (see PR #360's investigation). Root cause chain, confirmed by reading
-- the live schema (not guessed):
--   1. task_visible_v2()/task_visible_level() are, correctly, SECURITY DEFINER (needed to read
--      other employees'/clients' rows without recursing into their own restrictive RLS policies —
--      see 20260906120000_rls_policies.sql's "0. Helper functions" comment). Postgres can NEVER
--      inline a SECURITY DEFINER function into the surrounding query, full stop — this is a hard
--      planner limitation (confirmed via Postgres's own mailing list: "SECURITY DEFINER functions
--      can't be inlined --- there would be noplace to effect the change of user ID" -- Tom Lane).
--      That part is inherent to the design and is NOT changed by this migration.
--   2. Separately, and this IS fixable: every bare call to app_user_id()/app_user_role() that
--      appears directly in a table's RLS policy (not hidden inside another function) is currently
--      re-evaluated by Postgres once per candidate row, even though the answer is identical for
--      every row of one statement (it only depends on who is making the request, never on the
--      row). Supabase's own documented RLS performance guidance
--      (https://supabase.com/docs/guides/database/postgres/row-level-security-performance) calls
--      this out explicitly: wrapping such a call in `(select ...)` lets the planner recognize it
--      has no per-row dependency and hoist it into a single InitPlan, computed once for the whole
--      statement instead of once per row.
--   3. 20270125300000_optimize_sql_helper_functions.sql already applied a related, narrower fix
--      (de-duplicating repeated calls to app_user_role()/app_user_id() WITHIN a single function
--      invocation, via a leading CTE) to 4 other helper functions. That is a different, smaller
--      optimization than this one: it stops one function body from asking the same question
--      twice; it does not stop the ENCLOSING query from asking an outer, directly-visible
--      `app_user_id()`/`app_user_role()` call once per row. task_visible_v2's own internal
--      ctx CTE already does the same within-one-invocation dedup (since the Nov 26 incident fix)
--      and is NOT touched here — that part's cost is from joining to OTHER people's rows, which is
--      genuinely row-dependent and cannot be cached this way (see the migration header on
--      20270130000000_non_recursive_task_visibility.sql for why that part can't be inlined either).
--
-- Scope of THIS migration, deliberately narrow (tasks table only, for now):
--   - app_user_id() / app_user_role() / app_user_team(): wrap their own internal auth.uid() call.
--   - tasks_select_rls / tasks_update_rls / tasks_insert_rls: wrap the bare, top-level
--     app_user_id()/app_user_role() calls that appear directly in each policy's own USING/WITH
--     CHECK expression (NOT the task_visible_v2(id) call itself, which takes a row-dependent
--     parameter and cannot be cached this way -- wrapping a function whose result varies per row
--     would be incorrect, not just unhelpful).
-- Nothing about WHO can see WHAT changes. Every condition below is byte-identical in meaning to
-- today's live policy -- only HOW OFTEN Postgres re-evaluates the caller's own identity changes.
--
-- Expected impact: removes redundant per-row re-lookups of the caller's own identity for the
-- "is this my own task" fast-path check in tasks_select_rls/tasks_update_rls/tasks_insert_rls.
-- This does NOT, by itself, remove the per-row cost of task_visible_v2()'s own internal joins
-- (checking OTHER people's team/role/client-agent assignment) for rows the caller did not create
-- themselves -- that part is unavoidable without a separate, larger change (see the architecture
-- discussion this migration followed from). Measure with EXPLAIN ANALYZE before/after; do not
-- assume this alone fully resolves the timeout.
begin;

create or replace function public.app_user_id()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select id from public.users where auth_id = (select auth.uid());
$$;

create or replace function public.app_user_role()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select role from public.users where auth_id = (select auth.uid());
$$;

create or replace function public.app_user_team()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select team from public.users where auth_id = (select auth.uid());
$$;

drop policy if exists tasks_select_rls on public.tasks;
create policy tasks_select_rls on public.tasks for select to authenticated
using (
  (created_by = (select public.app_user_id()) and (select public.app_user_role()) <> 'sales')
  or public.task_visible_v2(id)
);

drop policy if exists tasks_update_rls on public.tasks;
create policy tasks_update_rls on public.tasks for update to authenticated
using (
  (created_by = (select public.app_user_id()) and (select public.app_user_role()) <> 'sales')
  or public.task_visible_v2(id)
)
with check (
  ((created_by = (select public.app_user_id()) and (select public.app_user_role()) <> 'sales') or public.task_visible_v2(id))
  and (
    status <> 'closed'
    or public.task_closable(id)
    or created_by = (select public.app_user_id())
  )
);

drop policy if exists tasks_insert_rls on public.tasks;
create policy tasks_insert_rls on public.tasks for insert to authenticated
with check (
  (select public.app_user_role()) <> 'sales'
  and created_by = (select public.app_user_id())
  and (
    parent_task_id is null
    or public.task_visible_v2(parent_task_id)
  )
  and (
    assigned_to is null
    or assigned_to = (select public.app_user_id())
    or public.user_role_by_id(assigned_to) is null
    or public.user_role_by_id(assigned_to) not in ('executive', 'head_of_technical')
    or ((select public.app_user_role()) = 'executive' and public.user_role_by_id(assigned_to) = 'head_of_technical')
  )
);

commit;
