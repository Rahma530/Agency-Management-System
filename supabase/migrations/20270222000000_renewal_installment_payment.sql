-- Owner's 2026-12-02 follow-up (same day as 20270221000000_renewal_confirm_every_payment.sql):
-- confirmed scenario — a client agreed to pay their renewal in installments, e.g. half now and
-- half next month. The first payment should (and now does, per 20270221000000) immediately count
-- as the renewal: status -> active, client_renewal_events row inserted, renewal_history_count
-- bumped. But a SECOND payment toward that SAME agreed renewal must land as another row under
-- the SAME renewal_sequence (reducing "Remaining" in ClientRenewalsPage.tsx's
-- paidForCycle/remainingForCycle), not as a brand new confirmed renewal with its own sequence —
-- which is exactly what calling record_client_renewal_payment a second time would now do, since
-- it always advances renewal_history_count + 1 and re-confirms.
--
-- This adds a second, narrower RPC — record_renewal_installment — for that specific case: "add
-- money toward the renewal that's already been confirmed for this client," distinct from "Record
-- Payment" ("start/confirm a renewal"). It only ever appends to the CURRENT confirmed cycle
-- (client.renewal_history_count — no +1), copies that cycle's own renewal_value/
-- renewal_duration_months from its most recent payment row (so paidForCycle keeps summing
-- correctly), and never touches clients.status, renewal_history_count, or client_renewal_events —
-- the confirmation already happened on the first payment; this just adds to the ledger.

begin;

create function public.record_renewal_installment(
  p_client_id text,
  p_amount_paid numeric,
  p_payment_channel text,
  p_transfer_screenshot_path text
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
  v_latest public.client_renewal_payments;
  v_payment_id text;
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

  if p_amount_paid is null or p_amount_paid <= 0 then
    raise exception 'Amount paid must be a positive amount.';
  end if;

  if p_payment_channel not in ('mahdy', 'masry', 'tabby', 'tamara', 'kesra', 'al_mashreq', 'western_union', 'saudi_bank') then
    raise exception 'Unknown payment channel.';
  end if;

  if p_transfer_screenshot_path is null or length(trim(p_transfer_screenshot_path)) = 0 then
    raise exception 'A transfer screenshot is required to record a renewal payment.';
  end if;

  if v_client.renewal_history_count is null or v_client.renewal_history_count < 1 then
    raise exception 'This client has no confirmed renewal yet — use Record Payment first, then add further installments here.';
  end if;

  v_sequence := v_client.renewal_history_count;

  select * into v_latest
  from public.client_renewal_payments
  where client_id = p_client_id and renewal_sequence = v_sequence
  order by created_at desc
  limit 1;

  if not found then
    raise exception 'No payment record found for this client''s current renewal cycle.';
  end if;

  v_payment_id := gen_random_uuid()::text;

  insert into public.client_renewal_payments (
    id, client_id, renewal_sequence, renewal_value, amount_paid, payment_channel,
    renewal_duration_months, transfer_screenshot_path, new_contract_path, recorded_by
  ) values (
    v_payment_id, p_client_id, v_sequence, v_latest.renewal_value, p_amount_paid, p_payment_channel,
    v_latest.renewal_duration_months, p_transfer_screenshot_path, null, v_caller_id
  );

  return jsonb_build_object('payment_id', v_payment_id, 'renewal_sequence', v_sequence);
end;
$$;

revoke all on function public.record_renewal_installment(text, numeric, text, text) from public;
revoke all on function public.record_renewal_installment(text, numeric, text, text) from anon;
grant execute on function public.record_renewal_installment(text, numeric, text, text) to authenticated;

commit;
