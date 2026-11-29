-- Daily Logs slowness fix. Same family of bug as task_visible_v2 (see
-- 20270208000000_task_visible_v2_cached_identity.sql) and already flagged, but not fully fixed,
-- by 20270122000000_optimize_task_visibility_functions.sql's own header comment:
--   "direct_report_visible (daily_logs' own visibility helper) has the identical pattern: six
--   calls to app_user_role(), one to app_user_id(), in one invocation."
--
-- 20270122000000 fixed the WITHIN-ONE-INVOCATION redundancy (direct_report_visible's live body,
-- in 20270202000000_test_identity_content_protection.sql, already computes app_user_role()/
-- app_user_id() exactly once per call via its own leading `ctx` CTE). What it did NOT fix -- the
-- exact same gap task_visible_v2 had before 20270208000000 -- is that direct_report_visible is
-- still an opaque SECURITY DEFINER function, so Postgres cannot see that its OWN ctx CTE never
-- changes ACROSS the many rows of one daily_logs query: it still gets invoked, and still
-- recomputes its own ctx, once per candidate daily_logs row under daily_logs_select_rls.
--
-- Fix: the exact same proven pattern as task_visible_v2_cached -- a new function,
-- direct_report_visible_cached(target_id, p_role, p_uid, p_is_test_identity), identical body to
-- the live direct_report_visible(text) (copied verbatim), except it takes the caller's identity
-- as parameters instead of recomputing it internally. Only daily_logs_select_rls is switched to
-- call it, passing (select public.app_user_role())/(select public.app_user_id())/(select
-- public.app_user_is_test_identity()) so Postgres InitPlan-caches those three once per query
-- (same mechanism as 20270206000000/20270208000000) instead of once per row.
--
-- direct_report_visible(text) itself is left completely UNCHANGED, under its own name and
-- signature -- it has ~15 other call sites across reporting/report-drafts/KPI policies, none of
-- which are touched by this migration and none of which showed up as a measured bottleneck.
--
-- Visibility semantics are UNCHANGED -- direct_report_visible_cached computes the exact same
-- boolean as direct_report_visible always has, for the same (target_id, role, uid,
-- is_test_identity) inputs; this is a pure performance change.
--
-- Rollback: `drop function if exists public.direct_report_visible_cached(text, text, text,
-- boolean);` then re-apply 20261124000000_ai_engineer_deprivilege.sql's daily_logs_select_rls
-- definition (back to calling direct_report_visible(user_id) directly).

begin;

create or replace function public.direct_report_visible_cached(
  target_id text,
  p_role text,
  p_uid text,
  p_is_test_identity boolean
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    (not p_is_test_identity or coalesce((select u.is_test_identity from public.users u where u.id = target_id), false))
    and (
      target_id = p_uid
      or p_role in ('executive', 'head_of_technical')
      or exists (
        select 1 from public.users u where u.id = target_id and (
          (p_role = 'am_team_lead' and u.role = 'am_agent')
          or (p_role = 'media_buying_team_lead' and u.role = 'media_buying_agent')
          or (p_role = 'seo_team_lead' and u.role in ('seo_agent', 'programming_agent'))
          or (p_role = 'social_media_team_lead' and u.role = 'social_media_agent')
        )
      )
    );
$$;

revoke all on function public.direct_report_visible_cached(text, text, text, boolean) from public, anon;
grant execute on function public.direct_report_visible_cached(text, text, text, boolean) to authenticated;

drop policy if exists "daily_logs_select_rls" on public.daily_logs;
create policy "daily_logs_select_rls" on public.daily_logs
for select to authenticated
using (
  public.direct_report_visible_cached(
    user_id,
    (select public.app_user_role()),
    (select public.app_user_id()),
    (select public.app_user_is_test_identity())
  )
  or (client_id is not null and (
    (select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead')
    or ((select public.app_user_role()) = 'am_agent' and public.client_am_agent_is_caller(client_id))
  ))
);

commit;
