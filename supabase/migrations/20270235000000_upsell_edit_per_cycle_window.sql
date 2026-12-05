-- Owner's 2026-12-05 follow-up, correcting the previous version of this fix
-- (20270234000000): she's right that an Upsell has nothing to do with a renewal as a BUSINESS
-- event — they only touch the same clients.renewal_value/contract_value column, which is a
-- technical coincidence, not a real link. The previous version over-corrected for that by
-- blocking the edit entirely once ANY renewal had happened since, which made the Upsell's own
-- cycle-mates (recorded before that renewal) unfixable too, for no real reason.
--
-- The right scope is the Upsell's own CYCLE, not "ever since": every Upsell between this one and
-- the NEXT renewal after it (if any) is still part of the same unbroken chain this Upsell started
-- in, and can be safely shifted together. Only clients.renewal_value/contract_value itself is
-- conditional: it only still derives from this chain if NO renewal has happened since (i.e. this
-- is the client's current, live cycle) — if a later renewal reset it independently, the live
-- number is now that renewal's own, so this correction doesn't touch it, only the other Upsells in
-- this old cycle (if any) and nothing else. So: with this version, NO Upsell is ever un-editable
-- any more — every edit always does something sensible, scoped correctly to its own cycle.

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
  v_caller_id        text := public.app_user_id();
  v_event            public.client_upsell_events;
  v_client           public.clients;
  v_delta            numeric;
  v_next_renewal_at  timestamptz;
  v_is_current_cycle boolean;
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

  -- The earliest renewal (event OR payment) that happened AFTER this Upsell, if any — the
  -- boundary of this Upsell's own cycle. Events after this boundary belong to a later cycle and
  -- are never touched.
  select min(t) into v_next_renewal_at
  from (
    select e.created_at as t from public.client_renewal_events e
    where e.client_id = v_event.client_id and e.created_at > v_event.created_at
    union all
    select p.created_at as t from public.client_renewal_payments p
    where p.client_id = v_event.client_id and p.created_at > v_event.created_at
  ) boundaries;

  v_is_current_cycle := v_next_renewal_at is null;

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

  -- Shift every LATER Upsell that's still in THIS SAME CYCLE (before the next renewal, if any) —
  -- each one's own added_value (what IT contributed) stays exactly what it was; only the running
  -- base everyone agrees on moves by the correction amount. An Upsell from a LATER cycle (after
  -- v_next_renewal_at) is a different chain entirely and is never touched.
  update public.client_upsell_events
  set previous_renewal_value = previous_renewal_value + v_delta,
      new_renewal_value = new_renewal_value + v_delta
  where client_id = v_event.client_id
    and created_at > v_event.created_at
    and (v_next_renewal_at is null or created_at < v_next_renewal_at);

  -- Only touch the client's CURRENT live value if this Upsell's cycle IS still the current one —
  -- if a renewal has already reset it independently since, the live number is that renewal's own
  -- and has nothing to do with this correction.
  if v_is_current_cycle then
    update public.clients
    set renewal_value = coalesce(renewal_value, 0) + v_delta,
        contract_value = coalesce(contract_value, 0) + v_delta
    where id = v_event.client_id;
  end if;

  return jsonb_build_object('event_id', p_event_id, 'delta', v_delta, 'applied_to_client', v_is_current_cycle);
end;
$$;

revoke all on function public.update_client_upsell_event(text, text[], text[], text, text, numeric) from public, anon;
grant execute on function public.update_client_upsell_event(text, text[], text[], text, text, numeric) to authenticated;

commit;
