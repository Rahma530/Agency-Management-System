begin;

-- Owner's 2026-12-03 request: editing an already-logged renewal payment (Payment History popover)
-- must also let the AM replace a wrong/missing transfer screenshot or contract, same as the
-- Renewal History edit (client_renewal_events, 20270225000000) already does. Both new params are
-- optional and coalesce onto the existing value, so a plain ledger-fields-only edit (passing null
-- for both, as the existing handleUpdateClientRenewalPayment call already does) never wipes either
-- file.
drop function if exists public.update_client_renewal_payment(text, numeric, numeric, text, integer);

create or replace function public.update_client_renewal_payment(
  p_payment_id text,
  p_renewal_value numeric,
  p_amount_paid numeric,
  p_payment_channel text,
  p_renewal_duration_months integer,
  p_transfer_screenshot_path text default null,
  p_new_contract_path text default null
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
         renewal_duration_months = p_renewal_duration_months,
         transfer_screenshot_path = coalesce(p_transfer_screenshot_path, transfer_screenshot_path),
         new_contract_path = coalesce(p_new_contract_path, new_contract_path)
   where id = p_payment_id;
end;
$$;

revoke all on function public.update_client_renewal_payment(text, numeric, numeric, text, integer, text, text) from public, anon;
grant execute on function public.update_client_renewal_payment(text, numeric, numeric, text, integer, text, text) to authenticated;

commit;
