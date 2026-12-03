-- Owner's 2026-12-03 correction to the previous day's backfill idea: a renewal that happened
-- before client_renewal_payments existed should have its missing proof attached to the renewal
-- record that ALREADY EXISTS for it (client_renewal_events, from Renewal History) — not live
-- alongside it as a brand-new, separate client_renewal_payments row. The contract itself needs no
-- new column at all: it's already shown automatically by reading the client's existing
-- client_contracts row (ClientRenewalsPage.tsx), same as Record Payment's "Keep existing
-- contract" already does — nothing to store per-event for that part.
--
-- client_renewal_events keeps a full-table `grant select ... to authenticated` (no column-level
-- allowlist like clients has — see 20261031300000), so the new column needs no extra grant here.
--
-- update_client_renewal_event gets a new optional 4th param. coalesce(...) means passing null (the
-- default, e.g. every existing frontend call before this PR) leaves whatever screenshot is
-- already there untouched — editing just the two dates can never accidentally wipe out a
-- screenshot that was already attached.

begin;

alter table public.client_renewal_events
  add column transfer_screenshot_path text;

drop function if exists public.update_client_renewal_event(text, date, date);

create or replace function public.update_client_renewal_event(
  p_event_id text,
  p_completed_target_date date,
  p_actual_renewal_date date,
  p_transfer_screenshot_path text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id   text := public.app_user_id();
  v_caller_role text := public.app_user_role();
  v_client_id   text;
  v_am_agent_id text;
begin
  if auth.uid() is null or v_caller_id is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to edit a renewal record.';
  end if;

  select e.client_id into v_client_id
  from public.client_renewal_events e
  where e.id = p_event_id
  for update;

  if not found then
    raise exception 'Renewal record not found.';
  end if;

  select c.am_agent_id into v_am_agent_id from public.clients c where c.id = v_client_id;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead')
    and not (v_caller_role = 'am_agent' and v_am_agent_id is not distinct from v_caller_id) then
    raise exception 'You do not have permission to edit this renewal record.';
  end if;

  if p_completed_target_date is null then
    raise exception 'The target date is required.';
  end if;
  if p_actual_renewal_date is null then
    raise exception 'The confirmed date is required.';
  end if;

  update public.client_renewal_events
     set completed_target_date = p_completed_target_date,
         actual_renewal_date = p_actual_renewal_date,
         transfer_screenshot_path = coalesce(p_transfer_screenshot_path, transfer_screenshot_path)
   where id = p_event_id;
end;
$$;

revoke all on function public.update_client_renewal_event(text, date, date, text) from public, anon;
grant execute on function public.update_client_renewal_event(text, date, date, text) to authenticated;

-- The transfer screenshot for an event is uploaded to the SAME private bucket/RLS the payment
-- ledger already uses (client-renewal-payments, 20270113000000) — same folder-per-client
-- convention, just keyed by the event's id instead of a payment's id. No bucket/policy changes
-- needed here; those policies already check client_am_agent_is_caller((storage.foldername(name))[1]),
-- which only looks at the client_id folder segment, not what kind of id the filename carries.

commit;
