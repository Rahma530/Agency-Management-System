-- Make Upsell registration durable, like Renewal already is (2026-12-01 owner request).
--
-- CORRECTING THE PREMISE FIRST: investigated both places an Upsell can be added —
-- ClientRenewalsPage.tsx's "Register Event → Upsell" flow (the AM Renewal screen's own Event 3)
-- and ClientDashboard.tsx's own quick "Upsell" control (the comment right above
-- handleAddUpsellService there literally says "no new RPC, no separate 'upsell' storage: once
-- added, it IS just a normal part of the client's package from then on (owner's explicit
-- request)", dated 2026-11-18). Nothing is broken and nothing is being silently dropped: both
-- paths call update_client_details with a plain patch, every single time, and it always lands
-- on the client's row. There was never a bug causing "missing" Upsells — there was simply never
-- any history table for them, by an earlier explicit decision. This migration reverses that
-- decision. It does NOT change the Renewal-vs-Upsell business logic (Upsell still never touches
-- client_renewal_payments — it isn't a payment).
--
-- HISTORICAL RECOVERY: this migration cannot and does not attempt to reconstruct past Upsells.
-- Since no table, log, or trigger ever recorded one, the clients.services/other_services/
-- renewal_value columns only ever held the CURRENT merged state with every prior value
-- overwritten in place — there is no stored diff anywhere in this schema to recover from. Going
-- forward only.
--
-- client_upsells: one row per Upsell, written by record_client_upsell in the SAME transaction as
-- the clients patch it causes, so the two can never drift apart. services_added/
-- other_services_added are computed server-side as the set difference between the new arrays the
-- RPC was called with and the client's arrays immediately before the update — never trusted from
-- the frontend — so the stored history always matches what was actually added, not what the
-- caller merely claims it added. A call that would add nothing new and leave renewal_value
-- unchanged is rejected (clients_upsells_has_change_check) rather than silently logging a no-op,
-- and an identical same-day resubmission (same client, same additions, same new value) is
-- rejected too, as a basic duplicate-click guard.
--
-- Same RPC-gated write pattern as client_renewal_events (no raw UPDATE/DELETE grant to
-- `authenticated` — every write goes through a SECURITY DEFINER function with its own role/
-- am_agent-ownership check). Editing or deleting a client_upsells row only ever touches that
-- row's own stored numbers/note for record-keeping — it never re-touches the live clients row,
-- the same deliberate boundary already drawn for editing/deleting a client_renewal_payments row
-- (an Upsell, once logged, behaves like any other part of the client's package from then on;
-- undoing that is a separate, explicit action, not an automatic side effect of correcting the
-- historical record).
begin;

create table public.client_upsells (
  id text primary key,
  client_id text not null references public.clients (id),
  recorded_by text not null references public.users (id),
  upsell_date date not null default current_date,
  services_added text[] not null default '{}',
  other_services_added text[] not null default '{}',
  previous_renewal_value numeric,
  new_renewal_value numeric,
  note text,
  created_at timestamptz not null default now()
);

alter table public.client_upsells
  add constraint client_upsells_has_change_check
  check (
    array_length(services_added, 1) > 0
    or array_length(other_services_added, 1) > 0
    or new_renewal_value is distinct from previous_renewal_value
  );

create index idx_client_upsells_client_id on public.client_upsells (client_id);
create index idx_client_upsells_recorded_by on public.client_upsells (recorded_by);

alter table public.client_upsells enable row level security;

-- Same role set as client_renewal_payments (collections/account data, not Sales' own record).
-- app_user_role() wrapped in `(select ...)` for InitPlan caching -- same reasoning as the
-- delete policy added alongside this one in 20270213000000_am_renewal_crud.sql.
create policy "client_upsells_select_rls" on public.client_upsells
for select to authenticated
using (
  (select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead')
  or ((select public.app_user_role()) = 'am_agent' and public.client_am_agent_is_caller(client_id))
);

grant select on public.client_upsells to authenticated;

create or replace function public.record_client_upsell(
  p_client_id text,
  p_services text[],
  p_other_services text[],
  p_new_renewal_value numeric default null,
  p_note text default null
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client public.clients;
  v_caller_id text := public.app_user_id();
  v_caller_role text := public.app_user_role();
  v_services_added text[];
  v_other_services_added text[];
  v_upsell_id text;
  v_duplicate_count integer;
begin
  if auth.uid() is null or v_caller_id is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to record an upsell.';
  end if;

  select * into v_client from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'Client not found.';
  end if;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead')
    and not (v_caller_role = 'am_agent' and v_client.am_agent_id is not distinct from v_caller_id) then
    raise exception 'You do not have permission to record an upsell for this client.';
  end if;

  -- Computed from what's actually on the client row right now, not trusted from the caller —
  -- the only source of truth for "what did this upsell actually add".
  select coalesce(array_agg(s order by s), '{}') into v_services_added
  from unnest(coalesce(p_services, '{}')) as s
  where s <> all (coalesce(v_client.services, '{}'));

  select coalesce(array_agg(s order by s), '{}') into v_other_services_added
  from unnest(coalesce(p_other_services, '{}')) as s
  where s <> all (coalesce(v_client.other_services, '{}'));

  if array_length(v_services_added, 1) is null
    and array_length(v_other_services_added, 1) is null
    and p_new_renewal_value is not distinct from v_client.renewal_value then
    raise exception 'No new service or renewal value change to record as an upsell.';
  end if;

  select count(*) into v_duplicate_count
  from public.client_upsells
  where client_id = p_client_id
    and upsell_date = current_date
    and services_added = v_services_added
    and other_services_added = v_other_services_added
    and new_renewal_value is not distinct from p_new_renewal_value;

  if v_duplicate_count > 0 then
    raise exception 'This exact upsell was already recorded today for this client.';
  end if;

  v_upsell_id := gen_random_uuid()::text;

  insert into public.client_upsells (
    id, client_id, recorded_by, services_added, other_services_added,
    previous_renewal_value, new_renewal_value, note
  ) values (
    v_upsell_id, p_client_id, v_caller_id, v_services_added, v_other_services_added,
    v_client.renewal_value, coalesce(p_new_renewal_value, v_client.renewal_value),
    nullif(trim(coalesce(p_note, '')), '')
  );

  update public.clients
     set services = p_services,
         other_services = p_other_services,
         renewal_value = coalesce(p_new_renewal_value, renewal_value)
   where id = p_client_id;

  return v_upsell_id;
end;
$$;

revoke all on function public.record_client_upsell(text, text[], text[], numeric, text) from public, anon;
grant execute on function public.record_client_upsell(text, text[], text[], numeric, text) to authenticated;

create or replace function public.update_client_upsell(
  p_upsell_id text,
  p_new_renewal_value numeric,
  p_note text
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
  v_previous    numeric;
  v_am_agent_id text;
begin
  if auth.uid() is null or v_caller_id is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to edit an upsell record.';
  end if;

  select u.client_id, u.previous_renewal_value into v_client_id, v_previous
  from public.client_upsells u
  where u.id = p_upsell_id
  for update;

  if not found then
    raise exception 'Upsell record not found.';
  end if;

  select c.am_agent_id into v_am_agent_id from public.clients c where c.id = v_client_id;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead')
    and not (v_caller_role = 'am_agent' and v_am_agent_id is not distinct from v_caller_id) then
    raise exception 'You do not have permission to edit this upsell record.';
  end if;

  update public.client_upsells
     set new_renewal_value = p_new_renewal_value,
         note = nullif(trim(coalesce(p_note, '')), '')
   where id = p_upsell_id;
end;
$$;

revoke all on function public.update_client_upsell(text, numeric, text) from public, anon;
grant execute on function public.update_client_upsell(text, numeric, text) to authenticated;

create or replace function public.delete_client_upsell(p_upsell_id text)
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
    raise exception 'You must be signed in as a KMS employee to delete an upsell record.';
  end if;

  select u.client_id into v_client_id from public.client_upsells u where u.id = p_upsell_id for update;

  if not found then
    raise exception 'Upsell record not found.';
  end if;

  select c.am_agent_id into v_am_agent_id from public.clients c where c.id = v_client_id;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead')
    and not (v_caller_role = 'am_agent' and v_am_agent_id is not distinct from v_caller_id) then
    raise exception 'You do not have permission to delete this upsell record.';
  end if;

  delete from public.client_upsells where id = p_upsell_id;
end;
$$;

revoke all on function public.delete_client_upsell(text) from public, anon;
grant execute on function public.delete_client_upsell(text) to authenticated;

commit;
