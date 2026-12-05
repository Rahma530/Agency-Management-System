-- Owner's 2026-12-05 follow-up: remove the "Locked" restriction that only let the single latest
-- Upsell be edited — she wants to be able to correct a value on an older Upsell entry too, on
-- every tab, not just the newest row.
--
-- The honest engineering limit here (explained to her directly, not silently kept): an Upsell's
-- new_renewal_value isn't independent — it's "previous value + whatever was added". Editing an
-- older one safely means shifting every Upsell AFTER it (within the same not-yet-renewed cycle)
-- by the same amount, so the chain of previous/new values stays internally consistent, and
-- shifting the client's current renewal_value/contract_value by that same amount too.
--
-- That shift is only safe while NOTHING has reset the client's value independently of this
-- Upsell chain since — i.e. no renewal (client_renewal_events/client_renewal_payments) has
-- happened for this client after this Upsell event. A renewal sets its own agreed price, which
-- has no fixed mathematical relationship to "previous Upsell value + delta" (a renewal can raise,
-- lower, or hold the price for reasons that have nothing to do with a later-discovered data-entry
-- mistake in an old Upsell) — shifting blindly across a renewal boundary could silently move the
-- client's CURRENT live number by an amount that has nothing to do with what was actually agreed
-- at renewal. So: edit now works on any Upsell in the client's current cycle (no renewal since);
-- an Upsell from an already-renewed cycle still cannot be edited directly here.
--
-- Delete is UNCHANGED by this migration (still latest-only) — deleting (not just correcting a
-- number on) an older Upsell would also have to unwind which services every later Upsell's own
-- full services/other_services snapshot carried forward, which isn't safe to do automatically.

begin;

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
  v_caller_id    text := public.app_user_id();
  v_event        public.client_upsell_events;
  v_client       public.clients;
  v_delta        numeric;
  v_renewal_since boolean;
begin
  if auth.uid() is null or v_caller_id is null then
    raise exception 'You must be signed in as a KMS employee to edit an Upsell.';
  end if;

  select * into v_event from public.client_upsell_events where id = p_event_id for update;
  if not found then
    raise exception 'Upsell record not found.';
  end if;

  select * into v_client from public.clients where id = v_event.client_id for update;
  if not found then
    raise exception 'Client not found.';
  end if;

  -- Has a renewal happened for this client AFTER this Upsell was recorded? If so, the client's
  -- current value was re-based independently at that renewal — shifting the chain across that
  -- boundary isn't safe, so this Upsell can no longer be edited directly.
  select exists (
    select 1 from public.client_renewal_events e
    where e.client_id = v_event.client_id and e.created_at > v_event.created_at
  ) or exists (
    select 1 from public.client_renewal_payments p
    where p.client_id = v_event.client_id and p.created_at > v_event.created_at
  ) into v_renewal_since;

  if v_renewal_since then
    raise exception 'A renewal has already happened for this client since this Upsell was recorded — it can no longer be edited directly.';
  end if;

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

  -- Shift every LATER Upsell for this same client by the same delta — each one's own added_value
  -- (what IT added on top of whatever came before) stays exactly what it was; only the running
  -- base everyone agrees on moves by the correction amount.
  update public.client_upsell_events
  set previous_renewal_value = previous_renewal_value + v_delta,
      new_renewal_value = new_renewal_value + v_delta
  where client_id = v_event.client_id
    and created_at > v_event.created_at;

  update public.clients
  set renewal_value = coalesce(renewal_value, 0) + v_delta,
      contract_value = coalesce(contract_value, 0) + v_delta
  where id = v_event.client_id;

  return jsonb_build_object('event_id', p_event_id, 'delta', v_delta);
end;
$$;

revoke all on function public.update_client_upsell_event(text, text[], text[], text, text, numeric) from public, anon;
grant execute on function public.update_client_upsell_event(text, text[], text[], text, text, numeric) to authenticated;

commit;
