-- Owner's 2026-12-05 clarification (the decisive one): an Upsell must NEVER automatically change
-- the client's actual contract value or services — not on record, not on edit, not on delete.
-- Only the AM or Management, acting deliberately through Edit Client (update_client_details), may
-- change what the client is actually contracted for. An Upsell from here on is purely a financial
-- CREDIT entry for Team Performance: "this AM brought in this much extra, logged on this date" —
-- nothing more. This fully retires the whole "applied_to_client"/cycle-sync-to-clients mechanism
-- added in 20270234000000/20270235000000/20270236000000 — none of the three Upsell RPCs below
-- touch public.clients any more.
--
-- One piece still needs care: record_client_upsell used to read the client's LIVE renewal_value
-- as "the value before this Upsell" — safe only because every earlier Upsell had already written
-- its own new value back onto the client row. Now that nothing writes back, a client's live value
-- stays frozen at whatever it was before ANY Upsell in this cycle, so a second (or third) Upsell
-- recorded before Management has manually applied the first one would otherwise double-count
-- against that same frozen base. Fixed by chaining off the latest UPSELL EVENT still in this
-- cycle (if one exists) instead of the client row — same "cycle window" boundary concept as
-- before (bounded by the client's last confirmed renewal, if any), just no longer touching
-- clients at all. update_client_upsell_event's existing "shift later same-cycle events" logic
-- already keeps that chain self-consistent when an earlier entry gets corrected, so it's kept
-- unchanged — only the write-to-clients branch is removed from it.

begin;

create or replace function public.record_client_upsell(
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

  -- The boundary of the client's CURRENT cycle: its last confirmed renewal (event OR payment), if
  -- any. An Upsell recorded before that boundary belongs to an old, already-renewed cycle and is
  -- never chained off.
  select max(t) into v_cycle_start
  from (
    select e.created_at as t from public.client_renewal_events e where e.client_id = p_client_id
    union all
    select p.created_at as t from public.client_renewal_payments p where p.client_id = p_client_id
  ) boundaries;

  -- Chain off the latest Upsell still in this cycle, if one exists (it carries forward whatever
  -- that Upsell's own new_renewal_value was) — otherwise fall back to the client's own live value,
  -- which is exactly the client's actual current contract/renewal figure since nothing has
  -- touched it yet this cycle.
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
    previous_renewal_value, new_renewal_value, added_value, recorded_by
  ) values (
    v_event_id, p_client_id, v_services_added, v_other_services_added,
    v_previous_value, p_new_renewal_value, v_added_value, v_caller_id
  );

  -- No write to public.clients here any more, on purpose (owner's 2026-12-05 decision): an
  -- Upsell only credits the recording AM in Team Performance. The client's actual services and
  -- contract/renewal value change only through Edit Client, done deliberately by the AM or
  -- Management.

  return jsonb_build_object('event_id', v_event_id, 'added_value', v_added_value, 'previous_value', v_previous_value);
end;
$$;

revoke all on function public.record_client_upsell(text, text[], text[], text, text, numeric) from public, anon;
grant execute on function public.record_client_upsell(text, text[], text[], text, text, numeric) to authenticated;

create or replace function public.update_client_upsell_event(
  p_event_id text,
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
  v_caller_id        text := public.app_user_id();
  v_event            public.client_upsell_events;
  v_delta            numeric;
  v_next_renewal_at  timestamptz;
begin
  if auth.uid() is null or v_caller_id is null then
    raise exception 'You must be signed in as a KMS employee to edit an Upsell.';
  end if;

  select * into v_event from public.client_upsell_events where id = p_event_id for update;
  if not found then
    raise exception 'Upsell record not found.';
  end if;

  -- The boundary of this Upsell's own cycle — the earliest renewal (event OR payment) that
  -- happened AFTER it, if any. Only later Upsells still inside that same window get shifted below.
  select min(t) into v_next_renewal_at
  from (
    select e.created_at as t from public.client_renewal_events e
    where e.client_id = v_event.client_id and e.created_at > v_event.created_at
    union all
    select p.created_at as t from public.client_renewal_payments p
    where p.client_id = v_event.client_id and p.created_at > v_event.created_at
  ) boundaries;

  if p_new_renewal_value is null or p_new_renewal_value <= 0 then
    raise exception 'The new renewal value must be a positive amount.';
  end if;

  if v_event.previous_renewal_value is not null and p_new_renewal_value < v_event.previous_renewal_value then
    raise exception 'The new renewal value cannot be lower than the value before this Upsell.';
  end if;

  v_delta := p_new_renewal_value - v_event.new_renewal_value;

  update public.client_upsell_events
  set new_renewal_value = p_new_renewal_value,
      added_value = p_new_renewal_value - coalesce(previous_renewal_value, 0)
  where id = p_event_id;

  -- Shift every LATER Upsell still in THIS SAME CYCLE so their own previous_renewal_value/
  -- new_renewal_value stay consistent with the correction — each one's own added_value (what IT
  -- contributed) stays exactly what it was. An Upsell from a LATER cycle is a different chain
  -- entirely and is never touched. No write to public.clients here — see this migration's header.
  update public.client_upsell_events
  set previous_renewal_value = previous_renewal_value + v_delta,
      new_renewal_value = new_renewal_value + v_delta
  where client_id = v_event.client_id
    and created_at > v_event.created_at
    and (v_next_renewal_at is null or created_at < v_next_renewal_at);

  return jsonb_build_object('event_id', p_event_id, 'delta', v_delta);
end;
$$;

revoke all on function public.update_client_upsell_event(text, text[], text[], text, text, numeric) from public, anon;
grant execute on function public.update_client_upsell_event(text, text[], text[], text, text, numeric) to authenticated;

create or replace function public.delete_client_upsell_event(p_event_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id text := public.app_user_id();
  v_event     public.client_upsell_events;
  v_next_renewal_at  timestamptz;
begin
  if auth.uid() is null or v_caller_id is null then
    raise exception 'You must be signed in as a KMS employee to delete an Upsell.';
  end if;

  select * into v_event from public.client_upsell_events where id = p_event_id for update;
  if not found then
    raise exception 'Upsell record not found.';
  end if;

  select min(t) into v_next_renewal_at
  from (
    select e.created_at as t from public.client_renewal_events e
    where e.client_id = v_event.client_id and e.created_at > v_event.created_at
    union all
    select p.created_at as t from public.client_renewal_payments p
    where p.client_id = v_event.client_id and p.created_at > v_event.created_at
  ) boundaries;

  -- The one real restriction left: no LATER Upsell in this SAME cycle may exist — deleting one
  -- out from under a later entry chained off its new_renewal_value would orphan that later
  -- entry's previous_renewal_value. No restriction tied to renewals or to public.clients any
  -- more — nothing here touches that table either way.
  if exists (
    select 1 from public.client_upsell_events u
    where u.client_id = v_event.client_id
      and u.created_at > v_event.created_at
      and (v_next_renewal_at is null or u.created_at < v_next_renewal_at)
  ) then
    raise exception 'A later Upsell exists in this same cycle — delete that one first before this one can be removed.';
  end if;

  delete from public.client_upsell_events where id = p_event_id;

  return jsonb_build_object('client_id', v_event.client_id);
end;
$$;

revoke all on function public.delete_client_upsell_event(text) from public, anon;
grant execute on function public.delete_client_upsell_event(text) to authenticated;

commit;
