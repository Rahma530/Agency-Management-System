-- Owner's 2026-12-03 report: a client ("مها المصممة") had its contract_value raised from
-- ClientDashboard.tsx's Edit form, but ClientRenewalsPage.tsx's RENEWAL VALUE column kept showing
-- the old number. Root cause: that column's effectiveRenewalValue() reads
-- `client.renewal_value ?? client.contract_value` — once a client has ANY confirmed renewal,
-- renewal_value is set and permanently wins over contract_value, so an edit to contract_value from
-- ClientDashboard becomes invisible everywhere in AM Renewal from that point on. The two fields
-- have been drifting apart with no reconciliation between them, same shape of bug as this file's
-- renewal_delete_reconciliation predecessor.
--
-- Owner's decision: the two should mirror each other both ways — editing either one updates the
-- other to match, everywhere either field can be written:
--   - update_client_details(): ClientDashboard's own Edit form (contract_value) and the Upsell
--     popover in ClientRenewalsPage.tsx (renewal_value) both go through this one RPC. When the
--     patch sets ONLY one of the pair, the other now mirrors it. If a caller ever sends both
--     explicitly in the same patch, each keeps its own given value — no forced overwrite.
--   - record_client_renewal_payment(): "Record Payment" (AM Renewal's own renewal-confirm flow)
--     already sets clients.renewal_value directly; it now sets contract_value to match in the same
--     statement.
--   - record_renewal_installment() and update_client_renewal_payment() are untouched: neither
--     writes to clients.renewal_value/contract_value at all (the installment RPC only appends a
--     ledger row copying the cycle's existing value; the payment-edit RPC only edits that ledger
--     row's own snapshot) — nothing to mirror there.

begin;

create or replace function public.update_client_details(p_client_id text, p_patch jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client public.clients;
  v_key text;
  v_patch_keys text[];
  v_margin_only boolean;
  v_lifecycle_only boolean;
  v_allowed_keys text[] := array[
    'name', 'client_contact_name', 'phone_number', 'website_or_social_link', 'sector', 'industry',
    'company', 'services', 'other_services', 'sales_brief', 'contract_value', 'due_value',
    'remaining_value', 'contract_duration_months', 'start_date', 'renewal_date', 'profit_margin_pct',
    'renewal_value', 'churn_reason'
  ];
  v_name text;
  v_sector text;
  v_company text;
  v_services text[];
  v_other_services text[];
  v_contract_value numeric;
  v_due_value numeric;
  v_remaining_value numeric;
  v_contract_duration_months integer;
  v_start_date date;
  v_renewal_date date;
  v_profit_margin_pct numeric;
  v_renewal_value numeric;
  v_churn_reason text;
begin
  select * into v_client from public.clients where id = p_client_id;
  if not found then
    raise exception 'Client not found';
  end if;

  select coalesce(array_agg(key), array[]::text[]) into v_patch_keys from jsonb_object_keys(p_patch) as key;
  v_margin_only := v_patch_keys <@ array['profit_margin_pct'];
  v_lifecycle_only := v_patch_keys <@ array['churn_reason'];

  if not (
    public.app_user_role() in ('executive', 'head_of_technical', 'am_team_lead')
    or (public.app_user_role() = 'am_agent' and v_client.am_agent_id = public.app_user_id())
    or (public.app_user_role() = 'sales' and v_client.sales_owner_id = public.app_user_id() and not v_lifecycle_only)
    or (public.app_user_role() = 'media_buying_team_lead' and v_margin_only)
    or (
      public.app_user_role() = 'media_buying_agent' and v_margin_only
      and exists (
        select 1 from public.assignments a
        where a.client_id = p_client_id
          and a.service_type = 'media_buying'
          and a.agent_id = public.app_user_id()
      )
    )
  ) then
    raise exception 'You do not have permission to edit this client.';
  end if;

  for v_key in select jsonb_object_keys(p_patch) loop
    if not (v_key = any(v_allowed_keys)) then
      raise exception 'Unknown or disallowed field: %', v_key;
    end if;
  end loop;

  if p_patch ? 'churn_reason' and v_client.status != 'closed' then
    raise exception 'churn_reason can only be set on a closed client — use Mark as Closed instead.';
  end if;

  if p_patch ? 'name' then
    v_name := p_patch ->> 'name';
    if v_name is null or btrim(v_name) = '' then
      raise exception 'name cannot be blank';
    end if;
  end if;

  if p_patch ? 'sector' then
    v_sector := nullif(p_patch ->> 'sector', '');
    if v_sector is not null and v_sector not in ('E-Commerce', 'Service') then
      raise exception 'sector must be E-Commerce, Service, or null';
    end if;
  end if;

  if p_patch ? 'company' then
    v_company := nullif(p_patch ->> 'company', '');
    if v_company is not null and v_company not in ('kesra', 'fast_growth', 'top_rate') then
      raise exception 'company must be kesra, fast_growth, top_rate, or null';
    end if;
  end if;

  if p_patch ? 'services' then
    select coalesce(array_agg(value), array[]::text[]) into v_services
    from jsonb_array_elements_text(p_patch -> 'services');
    if not (v_services <@ array['seo', 'social_media', 'media_buying']) then
      raise exception 'services must only contain seo, social_media, media_buying';
    end if;
  end if;

  if p_patch ? 'other_services' then
    select coalesce(array_agg(value), array[]::text[]) into v_other_services
    from jsonb_array_elements_text(p_patch -> 'other_services');
  end if;

  if p_patch ? 'services' or p_patch ? 'other_services' then
    if coalesce(v_services, v_client.services) && coalesce(v_other_services, v_client.other_services) then
      raise exception 'services and other_services must not overlap';
    end if;
  end if;

  if p_patch ? 'contract_value' then
    v_contract_value := nullif(p_patch ->> 'contract_value', '')::numeric;
    if v_contract_value is not null and v_contract_value < 0 then
      raise exception 'contract_value must be >= 0';
    end if;
  end if;

  if p_patch ? 'due_value' then
    v_due_value := nullif(p_patch ->> 'due_value', '')::numeric;
    if v_due_value is not null and v_due_value < 0 then
      raise exception 'due_value must be >= 0';
    end if;
  end if;

  if p_patch ? 'remaining_value' then
    v_remaining_value := nullif(p_patch ->> 'remaining_value', '')::numeric;
    if v_remaining_value is not null and v_remaining_value < 0 then
      raise exception 'remaining_value must be >= 0';
    end if;
  end if;

  if p_patch ? 'contract_duration_months' then
    v_contract_duration_months := nullif(p_patch ->> 'contract_duration_months', '')::integer;
    if v_contract_duration_months is not null and v_contract_duration_months < 0 then
      raise exception 'contract_duration_months must be >= 0';
    end if;
  end if;

  if p_patch ? 'start_date' then
    v_start_date := nullif(p_patch ->> 'start_date', '')::date;
  end if;

  if p_patch ? 'renewal_date' then
    v_renewal_date := nullif(p_patch ->> 'renewal_date', '')::date;
  end if;

  if p_patch ? 'profit_margin_pct' then
    v_profit_margin_pct := nullif(p_patch ->> 'profit_margin_pct', '')::numeric;
    if v_profit_margin_pct is not null and (v_profit_margin_pct < 0 or v_profit_margin_pct > 1) then
      raise exception 'profit_margin_pct must be between 0 and 1 (a fraction, e.g. 0.3 for 30%%)';
    end if;
  end if;

  if p_patch ? 'renewal_value' then
    v_renewal_value := nullif(p_patch ->> 'renewal_value', '')::numeric;
    if v_renewal_value is not null and v_renewal_value < 0 then
      raise exception 'renewal_value must be >= 0';
    end if;
  end if;

  if p_patch ? 'churn_reason' then
    v_churn_reason := nullif(p_patch ->> 'churn_reason', '');
  end if;

  update public.clients set
    name = case when p_patch ? 'name' then v_name else name end,
    client_contact_name = case when p_patch ? 'client_contact_name' then nullif(p_patch ->> 'client_contact_name', '') else client_contact_name end,
    phone_number = case when p_patch ? 'phone_number' then nullif(p_patch ->> 'phone_number', '') else phone_number end,
    website_or_social_link = case when p_patch ? 'website_or_social_link' then nullif(p_patch ->> 'website_or_social_link', '') else website_or_social_link end,
    sector = case when p_patch ? 'sector' then v_sector else sector end,
    industry = case when p_patch ? 'industry' then nullif(p_patch ->> 'industry', '') else industry end,
    company = case when p_patch ? 'company' then v_company else company end,
    services = case when p_patch ? 'services' then v_services else services end,
    other_services = case when p_patch ? 'other_services' then v_other_services else other_services end,
    sales_brief = case when p_patch ? 'sales_brief' then nullif(p_patch ->> 'sales_brief', '') else sales_brief end,
    -- Owner's 2026-12-03 decision: contract_value and renewal_value now mirror each other — editing
    -- just one of the pair carries the same new figure onto the other, so ClientDashboard and AM
    -- Renewal never show two different numbers for the same client again. Sending both explicitly
    -- in one patch keeps each its own given value (no forced overwrite between them).
    contract_value = case
      when p_patch ? 'contract_value' then v_contract_value
      when p_patch ? 'renewal_value' then v_renewal_value
      else contract_value
    end,
    due_value = case when p_patch ? 'due_value' then v_due_value else due_value end,
    remaining_value = case when p_patch ? 'remaining_value' then v_remaining_value else remaining_value end,
    contract_duration_months = case when p_patch ? 'contract_duration_months' then v_contract_duration_months else contract_duration_months end,
    start_date = case when p_patch ? 'start_date' then v_start_date else start_date end,
    renewal_date = case when p_patch ? 'renewal_date' then v_renewal_date else renewal_date end,
    profit_margin_pct = case when p_patch ? 'profit_margin_pct' then v_profit_margin_pct else profit_margin_pct end,
    renewal_value = case
      when p_patch ? 'renewal_value' then v_renewal_value
      when p_patch ? 'contract_value' then v_contract_value
      else renewal_value
    end,
    churn_reason = case when p_patch ? 'churn_reason' then v_churn_reason else churn_reason end
  where id = p_client_id;
end;
$$;

revoke execute on function public.update_client_details(text, jsonb) from public, anon;
grant execute on function public.update_client_details(text, jsonb) to authenticated, service_role;

-- "Record Payment" (AM Renewal's renewal-confirm flow) already sets clients.renewal_value to the
-- figure the AM typed — now mirrors it onto contract_value too, in the same update, for the same
-- reason as above.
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
  v_event_id := gen_random_uuid()::text;

  insert into public.client_renewal_payments (
    id, client_id, renewal_sequence, renewal_value, amount_paid, payment_channel,
    renewal_duration_months, transfer_screenshot_path, new_contract_path, recorded_by
  ) values (
    v_payment_id, p_client_id, v_sequence, p_renewal_value, p_amount_paid, p_payment_channel,
    p_renewal_duration_months, p_transfer_screenshot_path, p_new_contract_path, v_caller_id
  );

  insert into public.client_renewal_events (
    id, client_id, completed_target_date, actual_renewal_date, renewal_sequence, recorded_by
  ) values (
    v_event_id, p_client_id, coalesce(v_old_renewal_date, p_next_renewal_date), current_date, v_sequence, v_caller_id
  );

  update public.clients
  set renewal_value = p_renewal_value,
      contract_value = p_renewal_value,
      renewal_date = p_next_renewal_date,
      status = 'active',
      renewal_history_count = v_sequence
  where id = p_client_id;

  return jsonb_build_object(
    'payment_id', v_payment_id,
    'renewal_sequence', v_sequence,
    'confirmed', true,
    'event_id', v_event_id
  );
end;
$$;

commit;
