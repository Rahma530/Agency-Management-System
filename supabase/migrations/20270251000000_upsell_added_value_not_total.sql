-- Owner report (2026-12-12): recording an Upsell for مها المصممة (Moderation, typed "1000") failed
-- — root cause (found via the error-message-masking fix in another PR, which finally surfaced the
-- real message) was record_client_upsell's own validation: "The new renewal value cannot be lower
-- than the current value for an Upsell." The "New Value" field was asking for the client's new
-- TOTAL value after the Upsell, computed as (previous_value + this Upsell's own contribution) —
-- but an AM naturally reads "New Value" for an Upsell (which is explicitly NOT the client's real
-- contract value — see the popover's own amber note) as "how much this Upsell is worth", i.e. the
-- amount being added, not a running total they have to compute by hand first.
--
-- Owner's explicit follow-up decision: the field should ask for the ADDED value directly (e.g.
-- 1000), and the system computes the running total itself internally, purely for its own
-- added_value bookkeeping — this NEVER touches the client's actual contract/renewal value, same as
-- before (that's still only ever changed by a human via Edit Client; nothing here changes that).
--
-- Fix: both record_client_upsell and update_client_upsell_event now take p_added_value instead of
-- p_new_renewal_value. Correction (2026-12-12, confirmed against the live DB): renaming an
-- existing IN parameter is NOT safe with a plain CREATE OR REPLACE after all — Postgres rejects it
-- with "cannot change name of input parameter ... HINT: Use DROP FUNCTION ... first" (error
-- 42P13), same requirement as adding a new trailing parameter (20270240000000's note on that
-- case), just a different trigger. Both functions are therefore explicitly DROPped (by their
-- current/old 7-arg signature, p_new_renewal_value included) before being recreated below.
--
-- record_client_upsell: removes the "new value can't be lower than current" check entirely (it no
-- longer makes sense — an added value is validated as simply > 0 instead) and computes
-- v_new_renewal_value := v_previous_value + p_added_value instead of taking it as input.
-- update_client_upsell_event does the same against the event's own stored previous_renewal_value.
-- Both now also return the computed new_value in their jsonb result, so the frontend never has to
-- duplicate this addition itself — one source of truth, in the database, for how the running
-- total is derived.
--
-- Owner's further 2026-12-12 decision, after discussing why a "running total" exists at all (it's
-- display-only — a readable "went from X to Y" in the Upsell log itself, never used for Team
-- Performance credit, which always sums each event's own added_value — see ClientRenewalsPage.tsx
-- ~line 1065): the Upsell log must be a FULLY SELF-CONTAINED record, chaining only off its own
-- past entries — it must never read the client's actual renewal/contract value, and must never
-- chain off a real renewal-period event (client_renewal_events/client_renewal_payments) either.
-- record_client_upsell therefore no longer computes any "cycle boundary" from renewal events/
-- payments, and no longer falls back to v_client.renewal_value/contract_value when no prior
-- Upsell is found. Instead it resets purely on the company's own fixed billing cycle — the 24th
-- of one calendar month through the 23rd of the next (same rule as businessMonthKeyFor in
-- ClientRenewalsPage.tsx, reimplemented here in SQL since this runs server-side): the first
-- Upsell recorded for a client in a given cycle always starts its own running total from 0, never
-- from the client's current contract/renewal figure or from any earlier cycle's Upsells.
--
-- Rollback: re-apply 20270241000000_upsell_new_client_payment_channel_idempotent.sql's two
-- function bodies (back to taking p_new_renewal_value as the total, chained off renewal events).
begin;

drop function if exists public.record_client_upsell(text, text[], text[], text, text, numeric, text);
drop function if exists public.update_client_upsell_event(text, text[], text[], text, text, numeric, text);

create or replace function public.record_client_upsell(
  p_client_id text,
  p_services text[],
  p_other_services text[],
  p_added_service text,
  p_added_other_service text,
  p_added_value numeric,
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
  v_new_renewal_value numeric;
  v_event_id text;
  v_services_added text[];
  v_other_services_added text[];
  v_cycle_start date;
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

  if p_added_value is null or p_added_value <= 0 then
    raise exception 'The added value must be a positive amount.';
  end if;

  if p_payment_channel is not null and p_payment_channel not in (
    'mahdy', 'masry', 'tabby', 'tamara', 'kesra', 'al_mashreq', 'western_union', 'saudi_bank'
  ) then
    raise exception 'Unrecognized payment channel.';
  end if;

  -- Self-contained billing-cycle reset (2026-12-12) — the 24th of one calendar month through the
  -- 23rd of the next, same rule as businessMonthKeyFor (ClientRenewalsPage.tsx). No reference to
  -- client_renewal_events/client_renewal_payments or to v_client's own renewal/contract value.
  v_cycle_start := (
    case
      when extract(day from now())::int >= 24
      then date_trunc('month', now()) + interval '23 days'
      else date_trunc('month', now()) - interval '1 month' + interval '23 days'
    end
  )::date;

  select new_renewal_value into v_previous_value
  from public.client_upsell_events
  where client_id = p_client_id
    and created_at >= v_cycle_start
  order by created_at desc
  limit 1;

  -- No prior Upsell this cycle → this cycle's running total starts at 0, never at the client's
  -- real contract/renewal value and never carried over from an earlier cycle.
  v_previous_value := coalesce(v_previous_value, 0);

  v_new_renewal_value := v_previous_value + p_added_value;

  v_services_added := array_remove(array[p_added_service], null);
  v_other_services_added := array_remove(array[p_added_other_service], null);

  v_event_id := gen_random_uuid()::text;

  insert into public.client_upsell_events (
    id, client_id, services_added, other_services_added,
    previous_renewal_value, new_renewal_value, added_value, recorded_by, payment_channel
  ) values (
    v_event_id, p_client_id, v_services_added, v_other_services_added,
    v_previous_value, v_new_renewal_value, p_added_value, v_caller_id, p_payment_channel
  );

  return jsonb_build_object(
    'event_id', v_event_id,
    'added_value', p_added_value,
    'previous_value', v_previous_value,
    'new_value', v_new_renewal_value
  );
end;
$$;

revoke all on function public.record_client_upsell(text, text[], text[], text, text, numeric, text) from public, anon;
grant execute on function public.record_client_upsell(text, text[], text[], text, text, numeric, text) to authenticated;

create or replace function public.update_client_upsell_event(
  p_event_id text,
  p_services text[],
  p_other_services text[],
  p_added_service text,
  p_added_other_service text,
  p_added_value numeric,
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
  v_new_value numeric;
begin
  if auth.uid() is null or v_caller_id is null then
    raise exception 'You must be signed in as a KMS employee to edit an Upsell.';
  end if;

  select * into v_event from public.client_upsell_events where id = p_event_id for update;
  if not found then
    raise exception 'Upsell record not found.';
  end if;

  if p_added_value is null or p_added_value <= 0 then
    raise exception 'The added value must be a positive amount.';
  end if;

  if p_payment_channel is not null and p_payment_channel not in (
    'mahdy', 'masry', 'tabby', 'tamara', 'kesra', 'al_mashreq', 'western_union', 'saudi_bank'
  ) then
    raise exception 'Unrecognized payment channel.';
  end if;

  v_new_value := coalesce(v_event.previous_renewal_value, 0) + p_added_value;

  update public.client_upsell_events
  set new_renewal_value = v_new_value,
      added_value = p_added_value,
      payment_channel = coalesce(p_payment_channel, payment_channel)
  where id = p_event_id;

  return jsonb_build_object('event_id', p_event_id, 'added_value', p_added_value, 'new_value', v_new_value);
end;
$$;

revoke all on function public.update_client_upsell_event(text, text[], text[], text, text, numeric, text) from public, anon;
grant execute on function public.update_client_upsell_event(text, text[], text[], text, text, numeric, text) to authenticated;

commit;
