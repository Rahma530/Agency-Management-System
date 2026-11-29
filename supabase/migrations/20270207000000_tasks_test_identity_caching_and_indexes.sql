-- Follow-up to 20270206000000_rls_initplan_caching_tasks.sql. That migration was verified live
-- with EXPLAIN ANALYZE against the production tasks fetch (fetchTasksWindowed's real filter/order/
-- pagination, under an actual team-lead/am_agent session, not a simplified test). Confirmed facts
-- from that real run, not guessed:
--   1. InitPlan 1/InitPlan 2 (app_user_id()/app_user_role()) each ran with loops=1 -- the Nov
--      2026 fix is confirmed working: the caller's own identity is computed once per statement,
--      not once per row, exactly as designed.
--   2. 7168ms out of a 7174ms total execution time (99%) was spent inside the Seq Scan's own
--      Filter -- the line that calls task_visible_v2(id) once per candidate row (~3072 rows in
--      that run). This is the cost flagged as NOT addressable by InitPlan caching in
--      20270206000000's own header comment, because task_visible_v2 takes the row's own id as a
--      parameter and must genuinely be evaluated per row. Nothing in this migration touches
--      task_visible_v2 or changes who can see what -- that larger, architecturally different
--      problem (replacing N per-row function calls with a precomputed/cached visibility source)
--      is the ACL-table/View discussion already had and deliberately deferred, not reopened here.
--
-- This migration only does the two small, independently safe things identified while reading
-- that real query plan -- neither touches visibility logic, both are pure "do the same work
-- faster" changes:
--
-- (A) A second, previously-unreviewed bare SECURITY DEFINER call was spotted directly in the
--     real Filter line: `(NOT app_user_is_test_identity()) OR is_test`. This comes from the
--     "deny_test_identity_cross_contamination_tasks" RESTRICTIVE policy added by
--     20270201000000_test_identity_foundation.sql (a separate, later Testing Portal feature --
--     not part of what 20270206000000 touched, and not previously reviewed in this performance
--     investigation). app_user_is_test_identity() has the exact same shape and the exact same
--     per-row-independence as app_user_id()/app_user_role(): its answer depends only on who is
--     asking, never on which task row is being checked. It gets the same fix: wrap the function's
--     own internal auth.uid() lookup in (select ...), and wrap the bare call inside the tasks
--     restrictive policy in (select ...) so Postgres can cache it as an InitPlan too, same as (A).
--     Scope kept narrow and consistent with 20270206000000: only the tasks policy is touched
--     here. The same function is also used, bare, in users/clients restrictive policies and in
--     several report/brief RPC function bodies -- those are a separate, later change if wanted,
--     not included here to keep this migration small and independently verifiable.
--
-- (B) fetchTasksWindowed's real filter is `status <> 'closed' OR completed_at >= :sinceIso`
--     (src/lib/supabase.ts). Checked every migration that creates an index on public.tasks:
--     there has never been an index on status or completed_at. Without one, Postgres must read
--     and test every row in the table against this filter (and, before this migration, against
--     task_visible_v2 for every one of them) before it can even apply ORDER BY/LIMIT. Two new
--     indexes let Postgres satisfy each side of the OR with an index (BitmapOr), cutting the
--     number of rows that ever reach the expensive task_visible_v2 filter in the first place.
--     This changes nothing about which rows are visible to whom -- it only changes how quickly
--     Postgres can find the candidate rows before visibility is checked. Expected to matter more
--     as the tasks table grows; with today's ~3000 rows the win may be modest, but it costs
--     nothing and only gets more valuable over time (matches the standing practice of designing
--     for scale from the start, not just for today's row count).
--
-- Honest expectation, stated plainly: neither (A) nor (B) is expected to meaningfully close the
-- ~7-second gap on its own -- the dominant cost (task_visible_v2's own per-row joins/function-call
-- overhead) is untouched by design, per the discussion above. Re-run the same real EXPLAIN ANALYZE
-- after this migration to see the actual (likely small) effect; do not assume a big improvement
-- without measuring it.
begin;

-- (A) Cache app_user_is_test_identity() the same way app_user_id()/app_user_role() were cached.
create or replace function public.app_user_is_test_identity()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(is_test_identity, false) from public.users where auth_id = (select auth.uid());
$$;

drop policy if exists "deny_test_identity_cross_contamination_tasks" on public.tasks;
create policy "deny_test_identity_cross_contamination_tasks" on public.tasks
as restrictive for all to authenticated
using (not (select public.app_user_is_test_identity()) or is_test)
with check (not (select public.app_user_is_test_identity()) or is_test);

-- (B) Support fetchTasksWindowed's real OR filter with an index on each side, so Postgres can
-- find candidate rows without a full sequential scan, independent of and in addition to (A).
create index if not exists idx_tasks_status_open on public.tasks (status) where status <> 'closed';
create index if not exists idx_tasks_completed_at on public.tasks (completed_at);

commit;
