-- Circuit breaker for create_report_draft_v2 against a stuck/automated caller retrying the same
-- failing draft creation in a tight loop.
--
-- Incident (2026-12-11, holiday, no real employee activity): Logs Explorer showed
-- create_report_draft_v2 being called roughly once per second, continuously, for 56+ minutes,
-- every single call failing with "Report sources changed; rebuild the preview." (errcode 40001).
-- pg_stat_activity showed up to 7 concurrent connections executing it. Believed to be the
-- dominant cause of sustained ~99% CPU over a multi-hour window. The exact external caller could
-- not be identified from Postgres-side telemetry (PostgREST always connects via loopback, so
-- client_addr is always ::1 and auth_user is always null in these log views regardless of the
-- real caller) -- confirmed this isn't a bug in our own frontend, pg_cron jobs, Edge Functions,
-- or GitHub Actions (none of them call this function on any schedule or loop).
--
-- Root cause of the COST (not of who is calling it): a creation_key that has never successfully
-- produced a `reports` row gets the full expensive treatment on every single attempt --
-- report_source_manifest_v2() re-scans the whole period's tasks/daily_logs/etc and recomputes a
-- hash from scratch -- because the function's existing idempotency short-circuit (the `select *
-- from reports where creation_key=...` near the top) only ever helps a creation_key that has
-- ALREADY succeeded once. A key that keeps failing before the insert gets no such protection and
-- pays full price forever.
--
-- Fix: track recent failures per creation_key in a small new table, and short-circuit cheaply
-- BEFORE calling report_source_manifest_v2() if the same creation_key has failed >=3 times in the
-- last 60 seconds. The window self-expires -- a key that goes 60 seconds without a new failure is
-- treated as fresh again -- so this can never permanently lock out a real employee: a genuine
-- retry pattern (rebuild preview, try again) essentially never fails 3 times in under a minute for
-- the exact same report, while an automated loop retrying every second hits the block within the
-- first few seconds and stays blocked only as long as it keeps retrying that fast.
--
-- Deliberately narrow: only the source-hash-mismatch path (the one actually driving the CPU cost)
-- records a failure and is gated by the breaker. The other validation errors in this function
-- (bad scope, unauthorized, bad content, etc.) are cheap on their own and unrelated to this
-- incident, so they are left untouched.
--
-- Idempotent: create table if not exists + create or replace function. No separate forward/
-- rollback pair needed -- see the rollback notes at the bottom of this file for how to revert.

begin;

-- ----------------------------------------------------------------------------
-- 1. report_draft_creation_failures -- one row per creation_key currently "in a failing streak".
--    Same posture as task_notification_jobs: RLS enabled, no policies, no grants -- only ever
--    touched from inside the security-definer function below.
-- ----------------------------------------------------------------------------
create table if not exists public.report_draft_creation_failures (
  creation_key text primary key,
  user_id text not null,
  fail_count int not null default 1,
  last_failed_at timestamptz not null default now()
);

alter table public.report_draft_creation_failures enable row level security;
revoke all on public.report_draft_creation_failures from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. create_report_draft_v2 -- byte-identical to 20261224000000_report_content_text_limit.sql
--    except: new declared variables v_fail_count/v_last_failed_at, the circuit-breaker check
--    inserted right before the report_source_manifest_v2() call, the failure-recording insert/
--    update right before the "Report sources changed" raise, and a cleanup delete on success.
-- ----------------------------------------------------------------------------
create or replace function public.create_report_draft_v2(
  p_scope_type text,p_client_id text,p_subject_user_id text,p_responsible_user_id text,
  p_employee_scope_mode text,p_employee_client_ids text[],p_period_start date,p_period_end_exclusive date,
  p_creator_note text,p_content_text text,p_expected_source_hash text,p_creation_key text,
  p_service_filter text default null
) returns public.reports language plpgsql security definer set search_path=public,pg_temp
as $$
declare v_report public.reports%rowtype; v_manifest jsonb; v_hash text; v_version_id text; v_expected_responsible text;
  v_ids text[]; v_existing_content text; v_effective_filter text;
  v_fail_count int; v_last_failed_at timestamptz;
begin
  if exists(select 1 from unnest(coalesce(p_employee_client_ids,array[]::text[])) value where nullif(trim(value),'') is null) then
    raise exception 'Client ids must be non-empty.' using errcode='22023';
  end if;
  select coalesce(array_agg(distinct value order by value),array[]::text[]) into v_ids
  from unnest(coalesce(p_employee_client_ids,array[]::text[])) value where nullif(trim(value),'') is not null;
  if nullif(trim(coalesce(p_creation_key,'')),'') is null or char_length(p_creation_key)>120 then
    raise exception 'A bounded creation key is required.' using errcode='22023';
  end if;
  if not public.report_subject_creatable(p_scope_type,p_client_id,p_subject_user_id) then
    raise exception 'Not authorized to create this report.' using errcode='42501';
  end if;
  if p_scope_type='client' then
    select am_agent_id into v_expected_responsible from public.clients where id=p_client_id;
  else
    v_expected_responsible:=p_subject_user_id;
  end if;
  if p_responsible_user_id is distinct from v_expected_responsible then
    raise exception 'Responsible employee mismatch.' using errcode='23514';
  end if;
  select * into v_report from public.reports where generated_by=public.app_user_id() and creation_key=p_creation_key;
  if found then
    select content_text into v_existing_content from public.report_content_versions where id=v_report.current_version_id;
    if v_report.scope_type is distinct from p_scope_type or v_report.client_id is distinct from p_client_id
      or v_report.subject_user_id is distinct from p_subject_user_id or v_report.employee_scope_mode is distinct from p_employee_scope_mode
      or coalesce(v_report.employee_scope_client_ids,array[]::text[]) is distinct from v_ids
      or v_report.period_start is distinct from p_period_start or v_report.period_end_exclusive is distinct from p_period_end_exclusive
      or v_report.responsible_user_id is distinct from v_expected_responsible
      or v_report.creator_note is distinct from coalesce(p_creator_note,'')
      or v_report.source_hash is distinct from p_expected_source_hash or v_existing_content is distinct from p_content_text then
      raise exception 'Creation key was already used for a different report request.' using errcode='23505';
    end if;
    return v_report;
  end if;
  if nullif(trim(coalesce(p_content_text,'')),'') is null or char_length(p_content_text)>60000
    or char_length(coalesce(p_creator_note,''))>4000 then raise exception 'Invalid report content.' using errcode='22023'; end if;

  select fail_count, last_failed_at into v_fail_count, v_last_failed_at
    from public.report_draft_creation_failures where creation_key=p_creation_key;
  if found and v_fail_count>=3 and v_last_failed_at > now()-interval '60 seconds' then
    raise exception 'This draft keeps failing to build; please wait a moment and refresh the preview before retrying.';
  end if;

  v_manifest:=public.report_source_manifest_v2(p_scope_type,p_client_id,p_subject_user_id,p_employee_scope_mode,
    v_ids,p_period_start,p_period_end_exclusive,p_service_filter);
  v_hash:=v_manifest->>'source_hash';
  v_effective_filter:=v_manifest->>'effective_service_filter';
  if p_expected_source_hash is distinct from v_hash then
    insert into public.report_draft_creation_failures(creation_key,user_id,fail_count,last_failed_at)
      values(p_creation_key,public.app_user_id(),1,now())
    on conflict (creation_key) do update set
      fail_count=case when public.report_draft_creation_failures.last_failed_at > now()-interval '60 seconds'
        then public.report_draft_creation_failures.fail_count+1 else 1 end,
      last_failed_at=now();
    raise exception 'Report sources changed; rebuild the preview.' using errcode='40001';
  end if;
  insert into public.reports(id,client_id,type,period,generated_by,status,scope_type,subject_user_id,responsible_user_id,
    period_start,period_end_exclusive,creator_note,employee_scope_mode,employee_scope_client_ids,creation_key,source_hash,
    client_service_filter,created_at,updated_at)
  values('rpt-'||replace(gen_random_uuid()::text,'-',''),p_client_id,case when p_scope_type='client' then 'client' else 'internal' end,
    p_period_start::text||'_'||(p_period_end_exclusive-1)::text,public.app_user_id(),'draft',p_scope_type,p_subject_user_id,
    v_expected_responsible,p_period_start,p_period_end_exclusive,coalesce(p_creator_note,''),p_employee_scope_mode,
    case when p_employee_scope_mode='selected_clients' then v_ids else null end,p_creation_key,v_hash,
    v_effective_filter,now(),now()) returning * into v_report;
  insert into public.report_source_items(report_id,source_kind,source_id,source_date,user_id,client_id,snapshot)
  select v_report.id,x.source_kind,x.source_id,x.source_date,x.user_id,x.client_id,x.snapshot
  from jsonb_to_recordset(v_manifest->'sources') as x(source_kind text,source_id text,source_date date,user_id text,client_id text,snapshot jsonb);
  v_version_id:='rver-'||replace(gen_random_uuid()::text,'-','');
  insert into public.report_content_versions(id,report_id,version_no,content_text,source_hash,origin,created_by)
    values(v_version_id,v_report.id,1,p_content_text,v_hash,'generated',public.app_user_id());
  update public.reports set current_version_id=v_version_id where id=v_report.id returning * into v_report;
  insert into public.report_audit_events(report_id,actor_id,action,metadata) values(v_report.id,public.app_user_id(),'created',
    jsonb_build_object('source_count',v_manifest->'source_count','employee_scope_mode',p_employee_scope_mode,
      'employee_scope_client_ids',case when p_employee_scope_mode='selected_clients' then to_jsonb(v_ids) else null end,
      'client_service_filter',v_effective_filter));
  delete from public.report_draft_creation_failures where creation_key=p_creation_key;
  return v_report;
exception when unique_violation then
  select * into v_report from public.reports where generated_by=public.app_user_id() and creation_key=p_creation_key;
  if found then
    select content_text into v_existing_content from public.report_content_versions where id=v_report.current_version_id;
    if v_report.scope_type is distinct from p_scope_type or v_report.client_id is distinct from p_client_id
      or v_report.subject_user_id is distinct from p_subject_user_id or v_report.employee_scope_mode is distinct from p_employee_scope_mode
      or coalesce(v_report.employee_scope_client_ids,array[]::text[]) is distinct from v_ids
      or v_report.period_start is distinct from p_period_start or v_report.period_end_exclusive is distinct from p_period_end_exclusive
      or v_report.responsible_user_id is distinct from v_expected_responsible
      or v_report.creator_note is distinct from coalesce(p_creator_note,'')
      or v_report.source_hash is distinct from p_expected_source_hash or v_existing_content is distinct from p_content_text then
      raise exception 'Creation key was already used for a different report request.' using errcode='23505';
    end if;
    return v_report;
  end if;
  raise;
end;
$$;

commit;

-- Rollback: drop the circuit breaker and restore the prior function body verbatim.
--   begin;
--   drop table if exists public.report_draft_creation_failures;
--   -- then re-run the `create or replace function public.create_report_draft_v2(...)` body
--   -- exactly as it appears in 20261224000000_report_content_text_limit.sql.
--   commit;
