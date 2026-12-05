-- Owner's 2026-12-05 follow-up, final word on this: "أي تعديل يأثر في الـ record الخاص بيه بس،
-- ميعدلش حاجة لا قبله ولا بعده — أي تعديل يتم بتدخل بشري." Editing an Upsell must touch ONLY
-- that Upsell's own row — never cascade a correction onto any OTHER Upsell recorded before or
-- after it. 20270235000000 had update_client_upsell_event also shift every LATER Upsell in the
-- same cycle by the same delta, to keep the previous_renewal_value/new_renewal_value chain
-- internally consistent automatically. That's exactly the kind of automatic cross-record
-- cascading the owner is now ruling out: if a later Upsell's own recorded numbers need correcting
-- because an earlier one changed, that's a second, deliberate, separate edit a human makes on
-- that later Upsell directly — never something this RPC does on its own.
--
-- This also makes the whole cycle-boundary computation in update_client_upsell_event pointless
-- (it existed only to scope which later events got shifted), so it's dropped entirely — the
-- function is now a straight, single-row correction.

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

  v_delta := p_new_renewal_value - v_event.new_renewal_value;

  -- Touches ONLY this Upsell's own row. No other client_upsell_events row, and no public.clients
  -- row, is ever changed by this — any further correction a later Upsell needs is a separate,
  -- deliberate edit a human makes on that record directly.
  update public.client_upsell_events
  set new_renewal_value = p_new_renewal_value,
      added_value = p_new_renewal_value - coalesce(previous_renewal_value, 0)
  where id = p_event_id;

  return jsonb_build_object('event_id', p_event_id, 'delta', v_delta);
end;
$$;

revoke all on function public.update_client_upsell_event(text, text[], text[], text, text, numeric) from public, anon;
grant execute on function public.update_client_upsell_event(text, text[], text[], text, text, numeric) to authenticated;

commit;
