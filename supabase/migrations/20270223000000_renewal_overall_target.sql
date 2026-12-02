-- Client Renewals page, quick Due/Achievements header bar (owner's 2026-12-02 request): a single
-- team-wide renewal target shown and edited right next to "Achieved", distinct from the existing
-- per-employee targets in the Team Performance tab (renewal_employee_targets). "Achieved" next to
-- it is NOT stored here or anywhere editable — it stays a live sum of real client_renewal_payments
-- rows, so it can never drift from the actual payment ledger. Only this one team-wide number is a
-- manually-set value. Keyed by month (first-of-month date), same convention as
-- renewal_employee_targets, so "2026-12-01" means "December 2026's overall target".

begin;

create table public.renewal_overall_targets (
  id text primary key,
  month date not null unique,
  target_value numeric not null check (target_value >= 0),
  set_by text not null references public.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.renewal_overall_targets enable row level security;

-- Read: anyone signed in — this is the same quick summary bar every AM/TL/management role already
-- sees on the Due/Achievements tabs, so there's nothing to restrict (it carries no per-employee
-- breakdown, unlike renewal_employee_targets).
create policy "renewal_overall_targets_select_rls" on public.renewal_overall_targets
for select to authenticated
using (true);

-- Write: same roles allowed to set per-employee targets (executive/head_of_technical/
-- am_team_lead) — never a plain am_agent.
create policy "renewal_overall_targets_insert_rls" on public.renewal_overall_targets
for insert to authenticated
with check (
  set_by = public.app_user_id()
  and public.app_user_role() in ('executive', 'head_of_technical', 'am_team_lead')
);

create policy "renewal_overall_targets_update_rls" on public.renewal_overall_targets
for update to authenticated
using (public.app_user_role() in ('executive', 'head_of_technical', 'am_team_lead'))
with check (
  set_by = public.app_user_id()
  and public.app_user_role() in ('executive', 'head_of_technical', 'am_team_lead')
);

grant select, insert, update on public.renewal_overall_targets to authenticated;

-- upsert_renewal_overall_target: single write path (insert-or-replace for a given month), same
-- pattern as upsert_renewal_employee_target, so the frontend never races the unique constraint.
create function public.upsert_renewal_overall_target(
  p_month date,
  p_target_value numeric
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id text;
  v_caller_role text;
  v_month date;
begin
  v_caller_id := public.app_user_id();
  if auth.uid() is null or v_caller_id is null then
    raise exception 'You must be signed in as a KMS employee to set a renewal target.';
  end if;

  v_caller_role := public.app_user_role();
  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead') then
    raise exception 'You do not have permission to set the overall renewal target.';
  end if;

  if p_target_value is null or p_target_value < 0 then
    raise exception 'Target value must be zero or a positive amount.';
  end if;

  -- Normalize to the first of the month regardless of what date the caller passed, matching
  -- renewal_employee_targets's own convention.
  v_month := date_trunc('month', p_month)::date;

  insert into public.renewal_overall_targets (id, month, target_value, set_by)
  values (gen_random_uuid()::text, v_month, p_target_value, v_caller_id)
  on conflict (month)
  do update set target_value = excluded.target_value, set_by = excluded.set_by, updated_at = now();
end;
$$;

revoke all on function public.upsert_renewal_overall_target(date, numeric) from public;
revoke all on function public.upsert_renewal_overall_target(date, numeric) from anon;
grant execute on function public.upsert_renewal_overall_target(date, numeric) to authenticated;

commit;
