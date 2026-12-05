-- Owner's 2026-12-05 request: clients registered via the AM Renewal page's "New Client" event
-- before am_renewal_registration_payment_channel existed (or where the AM skipped/mis-picked it)
-- currently have no way to go back and set/correct it — the field is only ever written once, at
-- registration time, by handleRegisterClient's insert. Adds it to update_client_details()'s own
-- allow-list (same RPC EditClientModal already uses for every other general client field, and the
-- one design_drive_link was just added to by 20270232000000) so it can be edited after the fact
-- through the same "Edit Client" permission model — whoever can edit a client's other general
-- fields (executive/head_of_technical/am_team_lead, or the client's own am_agent/sales) can also
-- set/correct this one. Not margin-only or lifecycle-only, so it does not affect
-- v_margin_only/v_lifecycle_only. Frontend wiring (an inline "Edit" control on the New Client tab)
-- is a separate, non-SQL change in the same change set.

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
    'name', 'client_contact_name', 'phone_number', 'website_or_social_link', 'design_drive_link',
    'sector', 'industry', 'company', 'services', 'other_services', 'sales_brief', 'contract_value',
    'due_value', 'remaining_value', 'contract_duration_months', 'start_date', 'renewal_date',
    'profit_margin_pct', 'renewal_value', 'churn_reason', 'am_renewal_registration_payment_channel'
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
  v_am_renewal_registration_payment_channel text;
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

  if p_patch ? 'am_renewal_registration_payment_channel' then
    v_am_renewal_registration_payment_channel := nullif(p_patch ->> 'am_renewal_registration_payment_channel', '');
    if v_am_renewal_registration_payment_channel is not null and v_am_renewal_registration_payment_channel not in (
      'mahdy', 'masry', 'tabby', 'tamara', 'kesra', 'al_mashreq', 'western_union', 'saudi_bank'
    ) then
      raise exception 'Unrecognized payment channel.';
    end if;
  end if;

  update public.clients set
    name = case when p_patch ? 'name' then v_name else name end,
    client_contact_name = case when p_patch ? 'client_contact_name' then nullif(p_patch ->> 'client_contact_name', '') else client_contact_name end,
    phone_number = case when p_patch ? 'phone_number' then nullif(p_patch ->> 'phone_number', '') else phone_number end,
    website_or_social_link = case when p_patch ? 'website_or_social_link' then nullif(p_patch ->> 'website_or_social_link', '') else website_or_social_link end,
    design_drive_link = case when p_patch ? 'design_drive_link' then nullif(p_patch ->> 'design_drive_link', '') else design_drive_link end,
    sector = case when p_patch ? 'sector' then v_sector else sector end,
    industry = case when p_patch ? 'industry' then nullif(p_patch ->> 'industry', '') else industry end,
    company = case when p_patch ? 'company' then v_company else company end,
    services = case when p_patch ? 'services' then v_services else services end,
    other_services = case when p_patch ? 'other_services' then v_other_services else other_services end,
    sales_brief = case when p_patch ? 'sales_brief' then nullif(p_patch ->> 'sales_brief', '') else sales_brief end,
    -- contract_value/renewal_value mirroring (20270228000000) unchanged below.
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
    churn_reason = case when p_patch ? 'churn_reason' then v_churn_reason else churn_reason end,
    am_renewal_registration_payment_channel = case
      when p_patch ? 'am_renewal_registration_payment_channel' then v_am_renewal_registration_payment_channel
      else am_renewal_registration_payment_channel
    end
  where id = p_client_id;
end;
$$;

revoke execute on function public.update_client_details(text, jsonb) from public, anon;
grant execute on function public.update_client_details(text, jsonb) to authenticated, service_role;

commit;
