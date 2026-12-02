-- Critical follow-up to 20270218000000_renewal_payment_channels_extended.sql: that migration
-- only widened the client_renewal_payments_payment_channel_check CHECK CONSTRAINT on the table
-- itself. It missed that record_client_renewal_payment() and update_client_renewal_payment()
-- each carry their OWN hardcoded copy of the old 5-value allow-list ('mahdy','masry','tabby',
-- 'tamara','kesra') and raise 'Unknown payment channel.' before the insert/update ever reaches
-- that constraint. Since the frontend's Paid To dropdown already offers all 8 channels (PR #402,
-- merged), every attempt to record or edit a payment with al_mashreq/western_union/saudi_bank
-- fails at the RPC right now — this closes that gap by reissuing both functions with the exact
-- same bodies, just the widened channel list, no other behavior change.

begin;

create or replace function public.record_client_renewal_payment(
  p_client_id text,
  p_renewal_value numeric,
  p_amount_paid numeric,
  p_payment_channel text,
  p_renewal_duration_months integer,
  p_transfer_screenshot_path text,
  p_next_renewal_date date,
  p_new_contract_path text default null
)
returns text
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

  v_sequence := coalesce(v_client.renewal_history_count, 0) + 1;
  v_payment_id := gen_random_uuid()::text;

  insert into public.client_renewal_payments (
    id, client_id, renewal_sequence, renewal_value, amount_paid, payment_channel,
    renewal_duration_months, transfer_screenshot_path, new_contract_path, recorded_by
  ) values (
    v_payment_id, p_client_id, v_sequence, p_renewal_value, p_amount_paid, p_payment_channel,
    p_renewal_duration_months, p_transfer_screenshot_path, p_new_contract_path, v_caller_id
  );

  update public.clients
  set renewal_value = p_renewal_value, renewal_date = p_next_renewal_date
  where id = p_client_id;

  return v_payment_id;
end;
$$;

create or replace function public.update_client_renewal_payment(
  p_payment_id text,
  p_renewal_value numeric,
  p_amount_paid numeric,
  p_payment_channel text,
  p_renewal_duration_months integer
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id   text := public.app_user_id();
  v_caller_role text := public.app_user_role();
  v_client_id   text;
  v_am_agent_id text;
begin
  if auth.uid() is null or v_caller_id is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to edit a renewal payment.';
  end if;

  select p.client_id into v_client_id
  from public.client_renewal_payments p
  where p.id = p_payment_id
  for update;

  if not found then
    raise exception 'Payment record not found.';
  end if;

  select c.am_agent_id into v_am_agent_id from public.clients c where c.id = v_client_id;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead')
    and not (v_caller_role = 'am_agent' and v_am_agent_id is not distinct from v_caller_id) then
    raise exception 'You do not have permission to edit this payment record.';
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

  update public.client_renewal_payments
     set renewal_value = p_renewal_value,
         amount_paid = p_amount_paid,
         payment_channel = p_payment_channel,
         renewal_duration_months = p_renewal_duration_months
   where id = p_payment_id;
end;
$$;

commit;
