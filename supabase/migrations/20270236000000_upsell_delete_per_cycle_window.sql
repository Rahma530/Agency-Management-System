-- Owner's 2026-12-05 follow-up: her own point from the Edit fix (20270235000000) applies here
-- too — "ليه لازم اخر upsell او تجديد بس؟" / an Upsell and a renewal are unrelated events, so
-- Delete shouldn't be gated on "is this still the client's live value" either, since a RENEWAL
-- (not just a later Upsell) changes that live value and would silently re-couple Delete back to
-- renewals — exactly the coupling 20270235000000 just removed from Edit.
--
-- The REAL reason Delete has ever needed restricting has nothing to do with renewals: it's that
-- deleting an Upsell means unwinding the services it added, which is only safe if no LATER
-- Upsell in the SAME cycle built on top of it (order matters for that unwind). That's the one
-- restriction that's still real. Whether a renewal has since closed that cycle is irrelevant to
-- it — so now: Delete is allowed whenever this Upsell is the LAST one in its own cycle (bounded
-- by the next renewal, if any), exactly mirroring Edit's own cycle-window scope. If that cycle is
-- still the current one, deleting it also rolls back the client's live services/value (as
-- before). If a renewal has already closed that cycle, the live record already belongs to that
-- renewal, so deleting this Upsell only removes the historical row — nothing live is touched.

begin;

create or replace function public.delete_client_upsell_event(p_event_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id text := public.app_user_id();
  v_event     public.client_upsell_events;
  v_client    public.clients;
  v_restored_services text[];
  v_restored_other_services text[];
  v_next_renewal_at  timestamptz;
  v_is_current_cycle boolean;
begin
  if auth.uid() is null or v_caller_id is null then
    raise exception 'You must be signed in as a KMS employee to delete an Upsell.';
  end if;

  select * into v_event from public.client_upsell_events where id = p_event_id for update;
  if not found then
    raise exception 'Upsell record not found.';
  end if;

  select * into v_client from public.clients where id = v_event.client_id for update;
  if not found then
    raise exception 'Client not found.';
  end if;

  -- Same cycle boundary as update_client_upsell_event: the earliest renewal (event OR payment)
  -- that happened AFTER this Upsell, if any.
  select min(t) into v_next_renewal_at
  from (
    select e.created_at as t from public.client_renewal_events e
    where e.client_id = v_event.client_id and e.created_at > v_event.created_at
    union all
    select p.created_at as t from public.client_renewal_payments p
    where p.client_id = v_event.client_id and p.created_at > v_event.created_at
  ) boundaries;

  v_is_current_cycle := v_next_renewal_at is null;

  -- The one real restriction: no LATER Upsell in this SAME cycle may exist (safe unwind order).
  -- A renewal having happened since does NOT block this on its own.
  if exists (
    select 1 from public.client_upsell_events u
    where u.client_id = v_event.client_id
      and u.created_at > v_event.created_at
      and (v_next_renewal_at is null or u.created_at < v_next_renewal_at)
  ) then
    raise exception 'A later Upsell exists in this same cycle — delete that one first before this one can be removed.';
  end if;

  if v_is_current_cycle then
    -- This Upsell's cycle is still the client's live one: unwind services/value on clients too,
    -- exactly as before.
    select coalesce(array_agg(s), array[]::text[]) into v_restored_services
    from unnest(coalesce(v_client.services, array[]::text[])) s
    where s <> all (coalesce(v_event.services_added, array[]::text[]));

    select coalesce(array_agg(s), array[]::text[]) into v_restored_other_services
    from unnest(coalesce(v_client.other_services, array[]::text[])) s
    where s <> all (coalesce(v_event.other_services_added, array[]::text[]));

    delete from public.client_upsell_events where id = p_event_id;

    update public.clients
    set services = v_restored_services,
        other_services = v_restored_other_services,
        renewal_value = v_event.previous_renewal_value,
        contract_value = coalesce(v_event.previous_renewal_value, v_client.contract_value)
    where id = v_event.client_id;
  else
    -- A renewal has already closed this cycle — the live record belongs to that renewal now, so
    -- only the historical row goes; nothing on clients is touched.
    delete from public.client_upsell_events where id = p_event_id;
  end if;

  return jsonb_build_object('client_id', v_event.client_id, 'applied_to_client', v_is_current_cycle);
end;
$$;

revoke all on function public.delete_client_upsell_event(text) from public, anon;
grant execute on function public.delete_client_upsell_event(text) to authenticated;

commit;
