-- ROOT CAUSE of "Impersonate only shows a subset of employees" (investigated 2026-12-01):
--
-- This is a REGRESSION OF A REGRESSION, not a pagination/caching/stale-state bug and not
-- something that gets progressively worse the more times Impersonate is used -- it is a fixed,
-- deterministic RLS gap that was already found and fixed once before, then silently reintroduced
-- by an unrelated later migration. Full chain, in the order these functions were actually
-- (re)defined:
--
--   1. 20261124000000_ai_engineer_deprivilege.sql removed the leading
--      `public.app_user_role() = 'ai_engineer' or` disjunct from employee_visible(target_id,
--      target_role) -- the SECURITY DEFINER function behind users_select_rls
--      (`using (public.employee_visible(id, role))`, unchanged since
--      20260928100000_canonical_schema_v4.sql). EmployeeImpersonation.tsx (the "Impersonate
--      Employee" picker) has no RLS scope of its own: it is simply handed the same global `users`
--      list every other screen reads (App.tsx's loadData(), `supabaseRaw.from('users').select('*')`,
--      RLS-filtered by users_select_rls) and filters it client-side to isActiveEmployee(). So this
--      one change silently narrowed "ai_engineer can impersonate anyone" down to "ai_engineer can
--      only see/impersonate the handful of people the rest of employee_visible()'s per-department
--      branches happen to allow" -- in practice, almost nobody, since ai_engineer (an engineering
--      role) matches none of those operational/department branches.
--   2. 20270107000000_restore_ai_engineer_impersonation_visibility.sql correctly diagnosed exactly
--      this and restored the disjunct, on top of the then-current body.
--   3. 20270123000000_optimize_employee_visible_report_scope_functions.sql -- a pure performance
--      pass (wrapping app_user_role()/app_user_id() in a leading CTE so they're evaluated once per
--      row instead of up to 23 times) -- rewrote employee_visible() again, but its author built the
--      rewrite from employee_visible()'s pre-restore body (the one in
--      20270106000000_head_of_sales_team_and_brief_visibility.sql, which still has the
--      head_of_sales branch but never got the ai_engineer fix merged into it) instead of from
--      20270107000000's already-corrected body. That migration's own stated intent was purely
--      mechanical (wrap repeated calls in a CTE, "zero logic change") -- dropping the ai_engineer
--      disjunct was unintentional, but it is the function's current, live definition today: the
--      restore from step 2 never survived into it.
--
-- This matches the reported symptom exactly ("only shows a subset of employees" / "some roles
-- disappear") and needs no theory about impersonation sessions, caching, or repeated use to
-- explain it -- it is simply what employee_visible() has been returning for ai_engineer on every
-- single call since 20270123000000 was applied, impersonation session count irrelevant.
--
-- Fix: identical approach to 20270107000000 -- restore exactly one disjunct
-- (`ctx.role = 'ai_engineer' or`), first in the OR chain, on top of 20270123000000's CURRENT
-- (CTE-optimized) body. The performance work from that migration is kept as-is; every other
-- branch, including the head_of_sales one, is byte-identical to the live function today. No other
-- object is touched -- report_scope_accessible (also rewritten by 20270123000000) is deliberately
-- left alone: 20261124000000_ai_engineer_deprivilege.sql removing ai_engineer's Reports access was
-- intentional and is not part of this bug.
--
-- Same trade-off as 20270107000000, restated: this restores ai_engineer's view of every
-- employee's basic profile row (name, email, role -- not edit/update rights, which stay
-- independently denied elsewhere) everywhere the app reads the global `users` list, not only
-- inside the impersonation modal. There is still no cheaper, narrower fix available without
-- giving the impersonation picker its own dedicated data path (a larger change, not done here).
begin;

create or replace function public.employee_visible(target_id text, target_role text)
returns boolean language sql stable security definer set search_path to 'public', 'pg_temp' as $function$
  with ctx as (
    select public.app_user_role() as role, public.app_user_id() as uid
  )
  select ctx.role = 'ai_engineer'
    or target_id = ctx.uid
    or ctx.role in ('executive', 'head_of_technical')
    or (target_role in ('graphic_designer', 'video_editor') and ctx.role <> 'sales')
    or (ctx.role = 'am_team_lead' and target_role in ('am_team_lead', 'am_agent'))
    or (ctx.role = 'media_buying_team_lead' and target_role in ('media_buying_team_lead', 'media_buying_agent'))
    or (ctx.role = 'seo_team_lead' and target_role in ('seo_team_lead', 'seo_agent', 'programming_agent', 'seo_content_agent', 'seo_backlink_agent', 'store_manager'))
    or (ctx.role = 'social_media_team_lead' and target_role in ('social_media_team_lead', 'social_media_agent'))
    or (ctx.role = 'am_agent' and target_role in ('am_agent', 'am_team_lead'))
    or (ctx.role = 'media_buying_agent' and target_role in ('media_buying_agent', 'media_buying_team_lead'))
    or (ctx.role = 'seo_agent' and target_role in ('seo_agent', 'seo_team_lead'))
    or (ctx.role = 'programming_agent' and target_role in ('programming_agent', 'seo_team_lead'))
    or (ctx.role = 'seo_content_agent' and target_role in ('seo_content_agent', 'seo_team_lead'))
    or (ctx.role = 'seo_backlink_agent' and target_role in ('seo_backlink_agent', 'seo_team_lead'))
    or (ctx.role = 'store_manager' and target_role in ('store_manager', 'seo_team_lead'))
    or (ctx.role = 'social_media_agent' and target_role in ('social_media_agent', 'social_media_team_lead'))
    or (ctx.role = 'sales' and target_role = 'sales')
    or (
      ctx.role = 'head_of_sales'
      and target_role in (
        'am_team_lead', 'am_agent',
        'media_buying_team_lead', 'media_buying_agent',
        'seo_team_lead', 'seo_agent', 'programming_agent', 'seo_content_agent', 'seo_backlink_agent', 'store_manager',
        'social_media_team_lead', 'social_media_agent',
        'graphic_designer', 'video_editor'
      )
    )
    or (
      target_role in ('am_agent', 'am_team_lead') and exists (
        select 1 from public.clients c
        where (c.am_agent_id = target_id or c.am_team_lead_id = target_id) and (
          ctx.role in ('media_buying_team_lead', 'seo_team_lead', 'social_media_team_lead')
          or (ctx.role = 'media_buying_agent' and public.agent_assigned(c.id, 'media_buying'))
          or (ctx.role = 'seo_agent' and public.agent_assigned(c.id, 'seo'))
          or (ctx.role = 'store_manager' and public.agent_assigned(c.id, 'seo'))
          or (ctx.role = 'social_media_agent' and public.agent_assigned(c.id, 'social_media'))
          or exists (
            select 1 from public.tasks t
            where t.client_id = c.id
              and exists (select 1 from public.task_assignees ta where ta.task_id = t.id and ta.user_id = ctx.uid)
          )
        )
      )
    )
    or (
      ctx.role <> 'sales'
      and exists (
        select 1 from public.custom_roles cr
        join public.departments d on d.id = cr.department_id
        where cr.id = target_role and cr.is_active and d.is_shared_resource
      )
    )
    or (
      public.app_has_permission('employees.view_department_peers')
      and exists (
        select 1 from public.custom_roles me
        join public.custom_roles other on other.department_id = me.department_id
        where me.id = ctx.role and other.id = target_role
          and other.is_active and me.is_active
      )
    )
  from ctx;
$function$;

commit;
