-- Owner's 2026-12-05 request: unify the AM Renewal page's "full details" popover across every
-- tab so clicking a client's name always shows it (done in the frontend-only change alongside
-- this migration), AND make sure every one of the 3 event types it can show (Renewal, Upsell, New
-- Client) can display a "جهة الدفع" (Paid To / payment channel) — not just a renewal payment,
-- which was the only one of the three that ever had this field. Chose (per the owner's own
-- decision) to add it as a real, going-forward field for Upsell and New Client too, rather than
-- borrowing/faking it from an unrelated renewal payment.
--
-- Both new columns are NULLABLE: every row recorded before this migration (every existing Upsell,
-- every existing New Client registration) simply has no payment channel on file — the frontend
-- shows "Not recorded" for those, same as it already does for a renewal with no payment logged
-- yet. Going forward the frontend requires picking one before either form can be submitted, but
-- that is a frontend-only requirement — nothing here makes either column NOT NULL, so an old row
-- is never retroactively "invalid".

begin;

alter table public.client_upsell_events
  add column payment_channel text;

alter table public.client_upsell_events
  add constraint client_upsell_events_payment_channel_check
  check (payment_channel is null or payment_channel in (
    'mahdy', 'masry', 'tabby', 'tamara', 'kesra', 'al_mashreq', 'western_union', 'saudi_bank'
  ));

alter table public.clients
  add column am_renewal_registration_payment_channel text;

alter table public.clients
  add constraint clients_am_renewal_registration_payment_channel_check
  check (am_renewal_registration_payment_channel is null or am_renewal_registration_payment_channel in (
    'mahdy', 'masry', 'tabby', 'tamara', 'kesra', 'al_mashreq', 'western_union', 'saudi_bank'
  ));

-- record_client_upsell / update_client_upsell_event both need a new trailing parameter — Postgres
-- can't add a parameter to an existing function via CREATE OR REPLACE (that defines a second,
-- overloaded function instead, which then confuses PostgREST's RPC resolution), so the old
-- 6-argument signatures are dropped first. Bodies are otherwise IDENTICAL to the current live
-- versions (20270238000000/20270239000000's single-record-only Edit, no-restriction Delete) —
-- only the payment_channel plumbing is new.

drop function if exists public.record_client_upsell(text, text[], text[], text, text, numeric);

create function public.record_client_upsell(
  p_client_id text,
  p_services text[],
  p_other_services text[],
  p_added_service text,
  p_added_other_service text,
  p_new_renewal_value numeric,
  p_payment_channel text default null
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
  v_cycle_start timestamptz;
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

  if p_payment_channel is not null and p_payment_channel not in (
    'mahdy', 'masry', 'tabby', 'tamara', 'kesra', 'al_mashreq', 'western_union', 'saudi_bank'
  ) then
    raise exception 'Unrecognized payment channel.';
  end if;

  select max(t) into v_cycle_start
  from (
    select e.created_at as t from public.client_renewal_events e where e.client_id = p_client_id
    union all
    select p.created_at as t from public.client_renewal_payments p where p.client_id = p_client_id
  ) boundaries;

  select new_renewal_value into v_previous_value
  from public.client_upsell_events
  where client_id = p_client_id
    and (v_cycle_start is null or created_at > v_cycle_start)
  order by created_at desc
  limit 1;

  if v_previous_value is null then
    v_previous_value := coalesce(v_client.renewal_value, v_client.contract_value);
  end if;

  if v_previous_value is not null and p_new_renewal_value < v_previous_value then
    raise exception 'The new renewal value cannot be lower than the current value for an Upsell.';
  end if;

  v_added_value := p_new_renewal_value - coalesce(v_previous_value, 0);

  v_services_added := array_remove(array[p_added_service], null);
  v_other_services_added := array_remove(array[p_added_other_service], null);

  v_event_id := gen_random_uuid()::text;

  insert into public.client_upsell_events (
    id, client_id, services_added, other_services_added,
    previous_renewal_value, new_renewal_value, added_value, recorded_by, payment_channel
  ) values (
    v_event_id, p_client_id, v_services_added, v_other_services_added,
    v_previous_value, p_new_renewal_value, v_added_value, v_caller_id, p_payment_channel
  );

  return jsonb_build_object('event_id', v_event_id, 'added_value', v_added_value, 'previous_value', v_previous_value);
end;
$$;

revoke all on function public.record_client_upsell(text, text[], text[], text, text, numeric, text) from public, anon;
grant execute on function public.record_client_upsell(text, text[], text[], text, text, numeric, text) to authenticated;

drop function if exists public.update_client_upsell_event(text, text[], text[], text, text, numeric);

create function public.update_client_upsell_event(
  p_event_id text,
  p_services text[],
  p_other_services text[],
  p_added_service text,
  p_added_other_service text,
  p_new_renewal_value numeric,
  p_payment_channel text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id text := public.app_user_id();
  v_event     public.client_upsell_events;
  v_delta     numeric;
begin
  if auth.uid() is null or v_caller_id is null then
    raise exception 'You must be signed in as a KMS employee to edit an Upsell.';
  end if;

  select * into v_event from public.client_upsell_events where id = p_event_id for update;
  if not found then
    raise exception 'Upsell record not found.';
  end if;

  if p_new_renewal_value is null or p_new_renewal_value <= 0 then
    raise exception 'The new renewal value must be a positive amount.';
  end if;

  if v_event.previous_renewal_value is not null and p_new_renewal_value < v_event.previous_renewal_value then
    raise exception 'The new renewal value cannot be lower than the value before this Upsell.';
  end if;

  if p_payment_channel is not null and p_payment_channel not in (
    'mahdy', 'masry', 'tabby', 'tamara', 'kesra', 'al_mashreq', 'western_union', 'saudi_bank'
  ) then
    raise exception 'Unrecognized payment channel.';
  end if;

  v_delta := p_new_renewal_value - v_event.new_renewal_value;

  update public.client_upsell_events
  set new_renewal_value = p_new_renewal_value,
      added_value = p_new_renewal_value - coalesce(previous_renewal_value, 0),
      payment_channel = coalesce(p_payment_channel, payment_channel)
  where id = p_event_id;

  return jsonb_build_object('event_id', p_event_id, 'delta', v_delta);
end;
$$;

revoke all on function public.update_client_upsell_event(text, text[], text[], text, text, numeric, text) from public, anon;
grant execute on function public.update_client_upsell_event(text, text[], text[], text, text, numeric, text) to authenticated;

commit;
