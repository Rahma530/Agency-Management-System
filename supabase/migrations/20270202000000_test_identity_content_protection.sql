-- Phase 2 of the Testing Portal work: extends the is_test / app_user_is_test_identity() guard
-- pattern introduced in 20270201000000_test_identity_foundation.sql (clients + tasks) to the
-- three areas flagged there as a known follow-up: briefs (incl. mark_brief_viewed), daily_logs,
-- reports. Deliberately NOT in scope here (unchanged from the earlier migration's own note, and
-- not part of what was requested for this pass): extra_notes, client_portal_* tables,
-- record_client_renewal_payment, confirm_client_renewal, set_task_assignees.
--
-- Same two-path reasoning as Phase 1:
--   1) Direct table reads/writes governed by Postgres RLS (briefs_select_rls, daily_logs_*_rls,
--      reports_*_rls, ...) -- a single new RESTRICTIVE policy per table covers this path, same as
--      clients/tasks/users before.
--   2) RPC calls to SECURITY DEFINER functions, which bypass RLS entirely. Rather than patching
--      every one of the ~19 report/brief functions individually, this migration patches the small
--      set of *shared gatekeeper* functions that nearly all of them already route through:
--        report_scope_accessible()   -- client-scope access (used by report_subject_creatable,
--                                        reports_select_rls, reports_update_rls, ...)
--        direct_report_visible()     -- employee-scope access (used by report_scope_accessible's
--                                        agent branch, report_row_readable, reports_select_rls)
--        report_subject_creatable()  -- creation-time scope check (used by create_report_draft_v2,
--                                        report_source_manifest_v2)
--        report_row_editable()       -- used by approve_report(_v2), archive_report(_v2),
--                                        save_report_version(_v2), create_report_ai_suggestion,
--                                        apply_report_ai_suggestion, delete_report_permanently,
--                                        update_legacy_report_draft, reports_update_rls
--        report_row_readable()       -- used by reports_select_rls equivalents elsewhere
--      Patching these five protects every function/policy layered on top of them for free.
--      Two functions have their own independent checks that don't route through the above, and
--      are patched directly instead: mark_brief_viewed() and delete_clients() (the latter because
--      a test identity holding an elevated role, e.g. executive, must never be able to use it to
--      hard-delete real clients and their real briefs/reports/daily_logs).
--
-- Every guard below is one-directional, matching Phase 1's own convention exactly: it only ever
-- blocks a test identity from touching a non-test row. It never blocks a real user from seeing a
-- test row -- that was Phase 1's choice for clients/tasks too, kept consistent here rather than
-- introducing a stricter, different rule for these three tables.
--
-- How new rows get flagged: rather than finding and editing every insert site by hand (direct
-- browser writes through briefs_write_rls / daily_logs_insert_self_rls, plus RPC inserts like
-- create_report_draft_v2 and the auto_daily_log_from_delivered_task trigger), a single BEFORE
-- INSERT trigger (force_is_test_from_caller) stamps is_test from the caller's own
-- app_user_is_test_identity() whenever the insert happens under a real authenticated session
-- (auth.uid() is not null). It leaves service_role inserts (auth.uid() is null) untouched, since
-- the test-identity-service Edge Function already sets is_test explicitly and must keep doing so.
begin;

-- 1. Schema: one is_test flag per table, same convention as clients/tasks.
alter table public.briefs     add column if not exists is_test boolean not null default false;
alter table public.daily_logs add column if not exists is_test boolean not null default false;
alter table public.reports    add column if not exists is_test boolean not null default false;

comment on column public.briefs.is_test     is 'true for a synthetic brief created inside a Testing Portal session -- never a real client brief.';
comment on column public.daily_logs.is_test is 'true for a synthetic daily log created inside a Testing Portal session -- never a real work log.';
comment on column public.reports.is_test    is 'true for a synthetic report created inside a Testing Portal session -- never a real client/internal report.';

-- 2. Auto-stamp is_test on insert for every real authenticated session, so no insert site (direct
-- table write or RPC) has to be found and edited by hand to set this column correctly.
create or replace function public.force_is_test_from_caller()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is not null then
    new.is_test := public.app_user_is_test_identity();
  end if;
  return new;
end;
$$;

drop trigger if exists force_is_test_briefs on public.briefs;
create trigger force_is_test_briefs before insert on public.briefs
  for each row execute function public.force_is_test_from_caller();

drop trigger if exists force_is_test_daily_logs on public.daily_logs;
create trigger force_is_test_daily_logs before insert on public.daily_logs
  for each row execute function public.force_is_test_from_caller();

drop trigger if exists force_is_test_reports on public.reports;
create trigger force_is_test_reports before insert on public.reports
  for each row execute function public.force_is_test_from_caller();

-- 3. Path (1): restrictive policies on the tables themselves (direct RLS-governed reads/writes).
alter table public.briefs enable row level security;
alter table public.daily_logs enable row level security;
alter table public.reports enable row level security;

drop policy if exists "deny_test_identity_cross_contamination_briefs" on public.briefs;
create policy "deny_test_identity_cross_contamination_briefs" on public.briefs
as restrictive for all to authenticated
using (not public.app_user_is_test_identity() or is_test)
with check (not public.app_user_is_test_identity() or is_test);

drop policy if exists "deny_test_identity_cross_contamination_daily_logs" on public.daily_logs;
create policy "deny_test_identity_cross_contamination_daily_logs" on public.daily_logs
as restrictive for all to authenticated
using (not public.app_user_is_test_identity() or is_test)
with check (not public.app_user_is_test_identity() or is_test);

drop policy if exists "deny_test_identity_cross_contamination_reports" on public.reports;
create policy "deny_test_identity_cross_contamination_reports" on public.reports
as restrictive for all to authenticated
using (not public.app_user_is_test_identity() or is_test)
with check (not public.app_user_is_test_identity() or is_test);

-- 4. Path (2): guards inside the shared gatekeeper functions. Same signature as the current
-- definition in each case -- CREATE OR REPLACE preserves existing grants -- and the only change
-- from the live body is the guard clause/line added. Everything else is copied verbatim.

create or replace function public.report_scope_accessible(p_client_id text, p_agent_id text)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  with ctx as (
    select public.app_user_role() as role, public.app_user_id() as uid
  )
  select case
    when p_client_id is not null then (
      -- Test-identity guard: checked first, unconditionally, before any role-permission branch
      -- below, so no shortcut (executive/head_of_technical included) can cross the boundary.
      (not public.app_user_is_test_identity() or coalesce((select c.is_test from public.clients c where c.id = p_client_id), false))
      and (
        ctx.role in ('executive','head_of_technical','am_team_lead')
        or (ctx.role='am_agent' and public.client_am_agent_is_caller(p_client_id))
        or (ctx.role='media_buying_team_lead' and public.client_has_service(p_client_id,'media_buying'))
        or (ctx.role='media_buying_agent' and public.agent_assigned(p_client_id,'media_buying'))
        or (ctx.role='seo_team_lead' and public.client_has_service(p_client_id,'seo'))
        or (ctx.role in ('seo_agent','store_manager','seo_content_agent','seo_backlink_agent') and public.agent_assigned(p_client_id,'seo'))
        or (ctx.role='social_media_team_lead' and public.client_has_service(p_client_id,'social_media'))
        or (ctx.role='social_media_agent' and public.agent_assigned(p_client_id,'social_media'))
        or (exists(
          select 1 from public.custom_roles cr
          join public.custom_role_modules crm on crm.role_id=cr.id and crm.module_id='reports'
          join public.assignments a on a.agent_id=ctx.uid and a.client_id=p_client_id
          where cr.id=ctx.role and cr.is_active
        ))
      )
    )
    when p_agent_id is not null then public.direct_report_visible(p_agent_id)
    else false end
  from ctx;
$$;

create or replace function public.direct_report_visible(target_id text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with ctx as (
    select public.app_user_role() as role, public.app_user_id() as uid
  )
  select
    -- Test-identity guard: same reasoning as report_scope_accessible above.
    (not public.app_user_is_test_identity() or coalesce((select u.is_test_identity from public.users u where u.id = target_id), false))
    and (
      target_id = ctx.uid
      or ctx.role in ('executive', 'head_of_technical')
      or exists (
        select 1 from public.users u where u.id = target_id and (
          (ctx.role = 'am_team_lead' and u.role = 'am_agent')
          or (ctx.role = 'media_buying_team_lead' and u.role = 'media_buying_agent')
          or (ctx.role = 'seo_team_lead' and u.role in ('seo_agent', 'programming_agent'))
          or (ctx.role = 'social_media_team_lead' and u.role = 'social_media_agent')
        )
      )
    )
  from ctx;
$$;

create or replace function public.report_subject_creatable(
  p_scope_type text,
  p_client_id text,
  p_subject_user_id text
) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_me text := public.app_user_id();
  v_role text := public.app_user_role();
  v_target_role text;
begin
  if v_me is null or not public.report_module_accessible()
    or p_scope_type not in ('client', 'employee') then
    return false;
  end if;
  if p_scope_type = 'employee' then
    if p_subject_user_id is null or p_client_id is not null then return false; end if;
    select role into v_target_role from public.users where id = p_subject_user_id and deactivated_at is null;
    if v_target_role is null or not public.report_role_is_subject(v_target_role) then return false; end if;
    -- Test-identity guard: checked before the self/executive/team-lead shortcuts below, so no
    -- shortcut can let a real caller create a report about a test subject (or the reverse).
    if public.app_user_is_test_identity()
      and not coalesce((select is_test_identity from public.users where id = p_subject_user_id), false) then
      return false;
    end if;
    if p_subject_user_id = v_me then return true; end if;
    if v_role in ('executive', 'head_of_technical') then return true; end if;
    if v_role = 'ai_engineer' then return false; end if;
    return (v_role = 'am_team_lead' and v_target_role = 'am_agent')
      or (v_role = 'media_buying_team_lead' and v_target_role = 'media_buying_agent')
      or (v_role = 'seo_team_lead' and v_target_role in ('seo_agent','store_manager','seo_content_agent','seo_backlink_agent'))
      or (v_role = 'social_media_team_lead' and v_target_role = 'social_media_agent');
  end if;
  if p_client_id is null or p_subject_user_id is not null or v_role = 'ai_engineer' then return false; end if;
  return public.report_scope_accessible(p_client_id, null);
end;
$$;

create or replace function public.report_row_editable(p_report_id text) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_report public.reports%rowtype; v_cached_role text;
begin
  v_cached_role:=public.app_user_role();

  if not public.report_module_accessible() then return false; end if;
  select * into v_report from public.reports where id = p_report_id;
  if not found then return false; end if;
  -- Test-identity guard: checked before the generated_by/executive shortcuts below, which would
  -- otherwise let a test identity holding an elevated role edit a real report.
  if public.app_user_is_test_identity() and not v_report.is_test then return false; end if;
  if v_report.generated_by = public.app_user_id() then return true; end if;
  if v_cached_role in ('executive', 'head_of_technical') then return true; end if;
  if v_cached_role = 'ai_engineer' then return false; end if;
  if v_report.scope_type is null and v_report.comparison_id is not null then
    return public.comparison_scope_accessible(v_report.comparison_id);
  end if;
  return public.report_subject_creatable(v_report.scope_type, v_report.client_id, v_report.subject_user_id);
end;
$$;

create or replace function public.report_row_readable(p_report_id text) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select public.report_module_accessible() and exists (
    select 1 from public.reports r
    where r.id = p_report_id
      -- Test-identity guard: same reasoning as report_row_editable above.
      and (not public.app_user_is_test_identity() or r.is_test)
      and (
      r.generated_by = public.app_user_id()
      or (r.scope_type = 'employee' and public.direct_report_visible(r.subject_user_id))
      or (r.scope_type = 'client' and public.report_scope_accessible(r.client_id, null))
      or (r.scope_type is null and r.comparison_id is not null and public.comparison_scope_accessible(r.comparison_id))
    )
  );
$$;

create or replace function public.mark_brief_viewed(p_brief_id text)
returns public.briefs
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_brief public.briefs; v_cached_role text;
begin
  v_cached_role:=public.app_user_role();

  select * into v_brief from public.briefs where id = p_brief_id;
  if not found then
    raise exception 'Brief not found';
  end if;
  if public.app_user_is_test_identity() and not v_brief.is_test then
    raise exception 'A test identity may only mark test briefs as viewed.';
  end if;
  if not (
    v_cached_role = 'head_of_technical'
    or (v_cached_role = 'seo_team_lead' and v_brief.service_type = 'seo' and public.client_has_service(v_brief.client_id, 'seo'))
    or (v_cached_role = 'media_buying_team_lead' and v_brief.service_type = 'media_buying' and public.client_has_service(v_brief.client_id, 'media_buying'))
    or (v_cached_role = 'social_media_team_lead' and v_brief.service_type = 'social_media' and public.client_has_service(v_brief.client_id, 'social_media'))
  ) then
    raise exception 'You do not have permission to mark this brief as viewed.';
  end if;
  update public.briefs set team_lead_viewed_at = now()
  where id = p_brief_id returning * into v_brief;
  return v_brief;
end;
$$;

create or replace function public.delete_clients(p_client_ids text[])
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor_role text := public.app_user_role();
  v_actor_id text := public.app_user_id();
  v_client_id text;
  v_client public.clients;
  v_task_ids text[];
  v_report_ids text[];
  v_tasks_count integer;
  v_reports_count integer;
  v_briefs_count integer;
  v_daily_logs_count integer;
  v_deleted_count integer;
  v_all_client_ids text[] := array[]::text[];
begin
  if v_actor_role not in ('executive', 'head_of_technical') then
    raise exception 'Only executive or head_of_technical may permanently delete a client and its data.';
  end if;

  if p_client_ids is null or array_length(p_client_ids, 1) is null then
    raise exception 'p_client_ids must not be empty.';
  end if;

  if array_length(p_client_ids, 1) > 25 then
    raise exception 'Cannot delete more than 25 clients in a single call (got %).', array_length(p_client_ids, 1);
  end if;

  foreach v_client_id in array p_client_ids loop
    select * into v_client from public.clients where id = v_client_id;
    if v_client.id is null then
      continue;
    end if;

    -- Test-identity guard: a test identity (even one holding executive/head_of_technical) may
    -- only permanently delete clients it created for testing -- never real production clients.
    if public.app_user_is_test_identity() and not v_client.is_test then
      raise exception 'A test identity may only delete test clients, not real production clients.';
    end if;

    with recursive subtree as (
      select t.id from public.tasks t where t.client_id = v_client_id
      union all
      select c.id from public.tasks c join subtree s on c.parent_task_id = s.id
    )
    select array_agg(id) into v_task_ids from subtree;

    select array_agg(id) into v_report_ids from public.reports where client_id = v_client_id;

    select count(*) into v_tasks_count from unnest(coalesce(v_task_ids, array[]::text[])) x;
    select count(*) into v_reports_count from unnest(coalesce(v_report_ids, array[]::text[])) x;
    select count(*) into v_briefs_count from public.briefs where client_id = v_client_id;
    select count(*) into v_daily_logs_count from public.daily_logs where client_id = v_client_id;

    insert into public.deletion_log (entity_type, entity_id, entity_name, deleted_by, snapshot, related_counts)
    values (
      'client',
      v_client.id,
      v_client.name,
      v_actor_id,
      to_jsonb(v_client),
      jsonb_build_object(
        'tasks', v_tasks_count,
        'reports', v_reports_count,
        'briefs', v_briefs_count,
        'daily_logs', v_daily_logs_count
      )
    );

    if v_task_ids is not null then
      delete from public.task_comments where task_id = any(v_task_ids);
      delete from public.task_attachments where task_id = any(v_task_ids);
      delete from public.task_assignee_log where task_id = any(v_task_ids);
      delete from public.tasks where id = any(v_task_ids);
    end if;

    if v_report_ids is not null then
      delete from public.report_ai_suggestions where report_id = any(v_report_ids);
      delete from public.report_audit_events where report_id = any(v_report_ids);
      delete from public.report_source_items where report_id = any(v_report_ids);
      delete from public.report_content_versions where report_id = any(v_report_ids);
      delete from public.reports where id = any(v_report_ids);
    end if;
    delete from public.report_source_items where client_id = v_client_id;

    delete from public.briefs where client_id = v_client_id;

    delete from public.assignments where client_id = v_client_id;
    delete from public.client_contracts where client_id = v_client_id;
    delete from public.client_portal_users where client_id = v_client_id;
    delete from public.meetings where client_id = v_client_id;
    delete from public.social_insights where client_id = v_client_id;
    delete from public.analytics_insights where client_id = v_client_id;
    delete from public.platform_connections where client_id = v_client_id;
    delete from public.client_comparisons where client_id = v_client_id;
    delete from public.daily_logs where client_id = v_client_id;
    delete from public.seo_insights where client_id = v_client_id;
    delete from public.media_buying_insights where client_id = v_client_id;
    delete from public.client_lifecycle_periods where client_id = v_client_id;
    delete from public.client_renewal_events where client_id = v_client_id;
    delete from public.client_access_attachments where client_id = v_client_id;

    v_all_client_ids := v_all_client_ids || v_client_id;
  end loop;

  if array_length(v_all_client_ids, 1) is null then
    return jsonb_build_object(
      'requested_count', array_length(p_client_ids, 1),
      'deleted_client_ids', '[]'::jsonb,
      'total_deleted_count', 0
    );
  end if;

  delete from public.clients where id = any(v_all_client_ids);
  get diagnostics v_deleted_count = row_count;

  return jsonb_build_object(
    'requested_count', array_length(p_client_ids, 1),
    'deleted_client_ids', to_jsonb(v_all_client_ids),
    'total_deleted_count', v_deleted_count
  );
end;
$$;

commit;