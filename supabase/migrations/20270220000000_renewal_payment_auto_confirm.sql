-- Owner's 2026-12-02 request: close the gap between the two renewal flows that were living side
-- by side with no connection to each other —
--   (1) record_client_renewal_payment (AM Renewal page's "Record Payment") — only ever wrote
--       client_renewal_payments + clients.renewal_value/renewal_date. Never touched
--       clients.status, clients.renewal_history_count, or client_renewal_events.
--   (2) confirm_client_renewal (Client Dashboard's "Confirm Renewal", 20261031500000 /
--       20270109000000) — the ONLY thing that flips clients.status away from 'renewal', bumps
--       renewal_history_count, and inserts a client_renewal_events row. AMQueue's "Renewal Queue"
--       widget reads clients.status === 'renewal' and nothing else.
-- Net effect before this migration: an AM could fully pay off a client's renewal through the new
-- page (showing correctly in the Achievements tab) and the client would STILL sit in AMQueue's
-- Renewal Queue — with a stale value — until someone remembered to separately click "Confirm
-- Renewal" in Client Dashboard. Two manual steps for one real-world event, easy to desync.
--
-- Fix: record_client_renewal_payment now does confirm_client_renewal's three side effects itself,
-- in the SAME transaction, but only once the cycle is actually fully paid — not on every partial/
-- installment payment. A client's renewal_value can be paid across more than one
-- record_client_renewal_payment call (ClientRenewalsPage.tsx's own paidForCycle/remainingForCycle
-- already assume this), so bumping renewal_history_count on a partial payment would wrongly
-- close out a cycle that's still being collected, and would also split what should be one
-- cycle's future installments across two renewal_sequence numbers. So after inserting this
-- payment, the function re-sums every client_renewal_payments row for this same cycle
-- (renewal_sequence) — this insert included — and only when that running total has reached
-- p_renewal_value does it also:
--   - insert the client_renewal_events row (completed_target_date = the client's renewal_date
--     from BEFORE this call, actual_renewal_date = today, same renewal_sequence as the payment —
--     so the payment ledger and the renewal history agree on which cycle this was)
--   - set clients.status = 'active' (clearing it out of AMQueue's Renewal Queue)
--   - set clients.renewal_history_count = this cycle's sequence (so the NEXT payment call starts
--     a fresh cycle, exactly like confirm_client_renewal already did)
-- A partial payment still updates renewal_value/renewal_date as before (unchanged behavior) but
-- leaves status/renewal_history_count/client_renewal_events alone — the client correctly stays
-- visible in both the Achievements tab (any payment counts there) AND AMQueue's Renewal Queue
-- (not fully settled yet) until the balance is cleared.
--
-- Return value changes from a bare payment id (text) to jsonb, so the frontend can tell whether
-- this call also confirmed the cycle and update clients/client_renewal_events locally without
-- waiting on a realtime refresh: {"payment_id", "renewal_sequence", "confirmed" (bool),
-- "event_id" (set only when confirmed)}.
--
-- Known gap, flagged rather than silently left: editing or deleting an existing payment
-- (update_client_renewal_payment / the delete path) does NOT retroactively re-evaluate or undo
-- this — e.g. deleting the payment that had completed a cycle leaves clients.status/
-- renewal_history_count/client_renewal_events exactly as the confirmation already set them. That
-- would need its own follow-up if it turns out to matter in practice.
--
-- The old confirm_client_renewal RPC and Client Dashboard's "Confirm Renewal" button are left in
-- place (untouched) for now as a manual fallback, not removed by this migration.

begin;

drop function if exists public.record_client_renewal_payment(text, numeric, numeric, text, integer, text, date, text);

create function public.record_client_renewal_payment(
  p_client_id text,
  p_renewal_value numeric,
  p_amount_paid numeric,
  p_payment_channel text,
  p_renewal_duration_months integer,
  p_transfer_screenshot_path text,
  p_next_renewal_date date,
  p_new_contract_path text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client public.clients;
  v_caller_id text;
  v_caller_role text;
  v_sequence integer;
  v_payment_id text;
  v_event_id text;
  v_old_renewal_date date;
  v_total_paid numeric;
  v_confirmed boolean := false;
begin
  v_caller_id := public.app_user_id();

  if auth.uid() is null or v_caller_id is null then
    raise exception 'You must be signed in as a KMS employee to record a renewal payment.';
  end if;

  v_caller_role := public.app_user_role();

  select * into v_client from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'Client not found.';
  end if;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead')
    and not (v_caller_role = 'am_agent' and v_client.am_agent_id is not distinct from v_caller_id) then
    raise exception 'You do not have permission to record a renewal payment for this client.';
  end if;

  if p_renewal_value is null or p_renewal_value <= 0 then
    raise exception 'Renewal value must be a positive amount.';
  end if;

  if p_amount_paid is null or p_amount_paid <= 0 then
    raise exception 'Amount paid must be a positive amount.';
  end if;

  if p_payment_channel not in ('mahdy', 'masry', 'tabby', 'tamara', 'kesra', 'al_mashreq', 'western_union', 'saudi_bank') then
    raise exception 'Unknown payment channel.';
  end if;

  if p_renewal_duration_months not in (1, 3, 6, 12) then
    raise exception 'Renewal duration must be 1, 3, 6, or 12 months.';
  end if;

  if p_transfer_screenshot_path is null or length(trim(p_transfer_screenshot_path)) = 0 then
    raise exception 'A transfer screenshot is required to record a renewal payment.';
  end if;

  if p_next_renewal_date is null then
    raise exception 'The next renewal date is required — it is never auto-calculated.';
  end if;

  v_old_renewal_date := v_client.renewal_date;
  v_sequence := coalesce(v_client.renewal_history_count, 0) + 1;
  v_payment_id := gen_random_uuid()::text;

  insert into public.client_renewal_payments (
    id, client_id, renewal_sequence, renewal_value, amount_paid, payment_channel,
    renewal_duration_months, transfer_screenshot_path, new_contract_path, recorded_by
  ) values (
    v_payment_id, p_client_id, v_sequence, p_renewal_value, p_amount_paid, p_payment_channel,
    p_renewal_duration_months, p_transfer_screenshot_path, p_new_contract_path, v_caller_id
  );

  select coalesce(sum(amount_paid), 0)
  into v_total_paid
  from public.client_renewal_payments
  where client_id = p_client_id and renewal_sequence = v_sequence;

  if v_total_paid >= p_renewal_value then
    v_confirmed := true;
    v_event_id := gen_random_uuid()::text;

    insert into public.client_renewal_events (
      id, client_id, completed_target_date, actual_renewal_date, renewal_sequence, recorded_by
    ) values (
      v_event_id, p_client_id, coalesce(v_old_renewal_date, p_next_renewal_date), current_date, v_sequence, v_caller_id
    );

    update public.clients
    set renewal_value = p_renewal_value,
        renewal_date = p_next_renewal_date,
        status = 'active',
        renewal_history_count = v_sequence
    where id = p_client_id;
  else
    update public.clients
    set renewal_value = p_renewal_value, renewal_date = p_next_renewal_date
    where id = p_client_id;
  end if;

  return jsonb_build_object(
    'payment_id', v_payment_id,
    'renewal_sequence', v_sequence,
    'confirmed', v_confirmed,
    'event_id', v_event_id
  );
end;
$$;

revoke all on function public.record_client_renewal_payment(text, numeric, numeric, text, integer, text, date, text) from public;
revoke all on function public.record_client_renewal_payment(text, numeric, numeric, text, integer, text, date, text) from anon;
grant execute on function public.record_client_renewal_payment(text, numeric, numeric, text, integer, text, date, text) to authenticated;

commit;
