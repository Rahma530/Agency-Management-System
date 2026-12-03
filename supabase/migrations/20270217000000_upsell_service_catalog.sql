-- Owner request (2026-12-03): add "Moderation" as a service the AM Renewal screen's Upsell flow
-- can add to a client's package, and let future additions be made from the System UI from now
-- on -- without needing a code change/deploy each time.
--
-- WHY NOT JUST ADD IT TO ServiceType: Upsell's "Add Service" dropdown (ClientRenewalsPage.tsx's
-- UpsellPopover) currently only offers CLIENT_SERVICE_OPTIONS -- the same closed ServiceType
-- enum that Team Size (renewalTeamSizes.ts), report-section routing, and brief eligibility all
-- key off. "Moderation" has no agreed Team Size weight and no routing/eligibility role in any of
-- those systems today -- widening ServiceType to fit it would ripple into all of them for
-- something that, as asked, is just an extra package add-on. clients.services/other_services are
-- already plain `text[]` columns (no DB enum), and clientServices.ts's splitClientServices()
-- already keeps a free-text "custom" lane for exactly this (the same lane the Registration
-- form's "Add another service" field writes to) -- so Moderation needs no schema/type change at
-- all, only a place for the LABEL itself to live so it can be picked from a dropdown and added to
-- by anyone allowed to, through the UI.
--
-- This table is that place: a small, flat, admin-managed catalog of extra labels Upsell can
-- offer beyond the ServiceType set. Adding a row here never touches Team Size/reports/briefs --
-- if a later addition needs one of those too, that's its own explicit follow-up, same as any
-- other service would need.
--
-- Same visibility as the rest of the Upsell feature (mirrors client_upsells_select_rls): every
-- role that can open the AM Renewal page can see, pick from, AND add to the catalog -- am_agent
-- included, since am_agent is the role that actually registers most Upsells day to day; blocking
-- that role from adding would leave the one who needs a new label most often unable to add it.
-- Only REMOVING an option is kept to executive/head_of_technical/am_team_lead (an am_agent typo
-- or accidental duplicate is still cleanable by a lead, same ownership level as every other
-- catalog-management action in this schema) -- RPC-gated, no raw INSERT/DELETE grant to
-- `authenticated`, same convention as every other write path here (record_client_upsell,
-- set_client_status, etc.).
begin;

create table public.upsell_service_options (
  id text primary key default ('upsvc-' || replace(gen_random_uuid()::text, '-', '')),
  label text not null,
  created_by text references public.users (id),
  created_at timestamptz not null default now()
);

alter table public.upsell_service_options
  add constraint upsell_service_options_label_not_blank check (btrim(label) <> '');

-- Case-insensitive uniqueness so "Moderation" and "moderation" can't both get added by two
-- different people racing each other; add_upsell_service_option() below also pre-checks this
-- and returns the existing row's id instead of erroring, so a double-click/double-submit is a
-- harmless no-op from the UI's point of view.
create unique index idx_upsell_service_options_label_lower
  on public.upsell_service_options (lower(btrim(label)));

alter table public.upsell_service_options enable row level security;

create policy "upsell_service_options_select_rls" on public.upsell_service_options
for select to authenticated
using ((select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead', 'am_agent'));

grant select on public.upsell_service_options to authenticated;

create or replace function public.add_upsell_service_option(p_label text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_role text := public.app_user_role();
  v_label text := btrim(coalesce(p_label, ''));
  v_id text;
  v_existing_id text;
begin
  if auth.uid() is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to add a service option.';
  end if;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead', 'am_agent') then
    raise exception 'You do not have permission to add a new Upsell service option.';
  end if;

  if v_label = '' then
    raise exception 'Service name cannot be empty.';
  end if;

  select id into v_existing_id from public.upsell_service_options where lower(btrim(label)) = lower(v_label);
  if v_existing_id is not null then
    return v_existing_id;
  end if;

  v_id := 'upsvc-' || replace(gen_random_uuid()::text, '-', '');
  insert into public.upsell_service_options (id, label, created_by)
  values (v_id, v_label, public.app_user_id());

  return v_id;
end;
$$;

revoke all on function public.add_upsell_service_option(text) from public, anon;
grant execute on function public.add_upsell_service_option(text) to authenticated;

create or replace function public.delete_upsell_service_option(p_id text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_role text := public.app_user_role();
begin
  if auth.uid() is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to remove a service option.';
  end if;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead') then
    raise exception 'You do not have permission to remove an Upsell service option.';
  end if;

  delete from public.upsell_service_options where id = p_id;
end;
$$;

revoke all on function public.delete_upsell_service_option(text) from public, anon;
grant execute on function public.delete_upsell_service_option(text) to authenticated;

-- "Moderation" was seeded here originally, then promoted to a real ServiceType the same day
-- (owner decision, 2026-12-03 -- see 20270218000000_upsell_moderation_core_service_cleanup.sql,
-- which removes the now-redundant seeded row from a DB that already ran this migration). Nothing
-- is seeded here anymore -- every future catalog entry is added purely from the UI.

commit;
