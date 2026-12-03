-- Owner's 2026-12-03 request: a monthly renewal and an Upsell are two separate things that were
-- being treated identically on the backend (both just patched clients.services/renewal_value
-- through update_client_details, with no history of the Upsell itself anywhere). Owner's own
-- framing: a client signs for e.g. 3 months with 2 services; mid-cycle they add a 3rd service —
-- that's the Upsell, distinct from the renewal that eventually happens at the end of the 3 months
-- (which then carries the 3rd service forward). ClientRenewalsPage.tsx is getting its own "Upsell"
-- tab (a history list, same spirit as the existing Renewal History popover) — this migration gives
-- it something to read from.
--
-- client_upsell_events logs exactly what was added, by whom, and what it changed the renewal value
-- to — added_value is the DELTA (new - previous), never the client's full new total, since the
-- base services were already credited at whatever renewal/upsell set them before. Team Performance
-- (ClientRenewalsPage.tsx's employeeStats) sums this alongside client_renewal_payments.amount_paid
-- per the owner's explicit instruction: "في الاخر مجمعهم يتسجل عند نفس الـ AM عادي في Team
-- Performance" — an Upsell and a renewal payment both count toward the same AM's total.
--
-- record_client_upsell() replaces the old handleRecordRenewalUpsell path (which just called
-- update_client_details with no history kept) — it does the same clients update (now ALSO mirroring
-- into contract_value, per 20270228000000) plus inserts the history row in one transaction.

begin;

create table public.client_upsell_events (
  id text primary key,
  client_id text not null references public.clients (id),
  services_added text[] not null default array[]::text[],
  other_services_added text[] not null default array[]::text[],
  previous_renewal_value numeric,
  new_renewal_value numeric not null,
  added_value numeric not null,
  recorded_by text not null references public.users (id),
  created_at timestamptz not null default now(),
  constraint client_upsell_events_new_value_positive_check check (new_renewal_value > 0),
  constraint client_upsell_events_added_value_check check (added_value >= 0)
);

create index idx_client_upsell_events_client_created_at
  on public.client_upsell_events (client_id, created_at);

alter table public.client_upsell_events enable row level security;

-- Same visibility model as client_renewal_events/client_lifecycle_periods: the parent clients
-- lookup is evaluated under the caller's own clients SELECT policy, so this can never show more
-- than clients the caller can already see.
create policy "client_upsell_events_select_rls"
  on public.client_upsell_events
  for select
  to authenticated
  using (
    exists (
      select 1 from public.clients c
      where c.id = client_upsell_events.client_id
    )
  );

revoke all on public.client_upsell_events from anon, authenticated;
grant select on public.client_upsell_events to authenticated;

create function public.record_client_upsell(
  p_client_id text,
  p_services text[],
  p_other_services text[],
  p_added_service text,
  p_added_other_service text,
  p_new_renewal_value numeric
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client public.clients;
  v_caller_id text := public.app_user_id();
  v_caller_role text := public.app_user_role();
  v_previous_value numeric;
  v_added_value numeric;
  v_event_id text;
  v_services_added text[];
  v_other_services_added text[];
begin
  if auth.uid() is null or v_caller_id is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to record an Upsell.';
  end if;

  select * into v_client from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'Client not found.';
  end if;

  if not (
    v_caller_role in ('executive', 'head_of_technical', 'am_team_lead')
    or (v_caller_role = 'am_agent' and v_client.am_agent_id is not distinct from v_caller_id)
  ) then
    raise exception 'You do not have permission to record an Upsell for this client.';
  end if;

  if not (p_services <@ array['seo', 'social_media', 'media_buying']) then
    raise exception 'services must only contain seo, social_media, media_buying';
  end if;

  if p_services && p_other_services then
    raise exception 'services and other_services must not overlap';
  end if;

  if p_added_service is null and p_added_other_service is null then
    raise exception 'The service that was added must be specified.';
  end if;

  if p_new_renewal_value is null or p_new_renewal_value <= 0 then
    raise exception 'The new renewal value must be a positive amount.';
  end if;

  v_previous_value := coalesce(v_client.renewal_value, v_client.contract_value);

  if v_previous_value is not null and p_new_renewal_value < v_previous_value then
    raise exception 'The new renewal value cannot be lower than the current value for an Upsell.';
  end if;

  v_added_value := p_new_renewal_value - coalesce(v_previous_value, 0);

  v_services_added := array_remove(array[p_added_service], null);
  v_other_services_added := array_remove(array[p_added_other_service], null);

  v_event_id := gen_random_uuid()::text;

  insert into public.client_upsell_events (
    id, client_id, services_added, other_services_added,
    previous_renewal_value, new_renewal_value, added_value, recorded_by
  ) values (
    v_event_id, p_client_id, v_services_added, v_other_services_added,
    v_previous_value, p_new_renewal_value, v_added_value, v_caller_id
  );

  -- Mirrors 20270228000000_mirror_contract_renewal_value.sql's update_client_details change:
  -- contract_value and renewal_value stay in lockstep here too.
  update public.clients
  set services = p_services,
      other_services = p_other_services,
      renewal_value = p_new_renewal_value,
      contract_value = p_new_renewal_value
  where id = p_client_id;

  return jsonb_build_object('event_id', v_event_id, 'added_value', v_added_value);
end;
$$;

revoke all on function public.record_client_upsell(text, text[], text[], text, text, numeric) from public, anon;
grant execute on function public.record_client_upsell(text, text[], text[], text, text, numeric) to authenticated;

commit;
