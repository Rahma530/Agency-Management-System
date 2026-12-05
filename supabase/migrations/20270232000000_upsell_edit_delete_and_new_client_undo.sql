-- Owner's 2026-12-05 request: every AM Renewal tab should let the viewer edit or undo an entry
-- they (or anyone else, per her explicit answer below) got wrong — mirroring the edit/delete
-- already shipped for client_renewal_payments (PaymentHistoryPopover, see
-- 20270226000000_renewal_payment_edit_proof.sql / 20270227000000_renewal_delete_reconciliation.sql).
--
-- Permission, explicitly clarified this session:
--   - client_renewal_payments delete/edit STAYS as it already is: Management
--     (executive/head_of_technical/am_team_lead) or the client's own am_agent only. Not touched here.
--   - The NEW capability below (Upsell edit/delete, New Client undo) is open to ANY authenticated
--     KMS employee who can already see the client ("أي حد عنده access للصفحة") — no ownership
--     check — per her explicit answer when asked to choose between the two.
--
-- Upsell edit/delete (update_client_upsell_event / delete_client_upsell_event):
--   An Upsell event isn't just a log row — recording one also overwrites clients.services/
--   other_services/renewal_value/contract_value (see record_client_upsell). So editing or undoing
--   one has to correctly reverse/replay that same clients update, which is only safe to do
--   automatically when NOTHING has changed the client's renewal value since this exact event —
--   otherwise an edit/delete here could silently clobber a later renewal or a later Upsell. Both
--   RPCs therefore require this to be the client's CURRENT state (clients.renewal_value still
--   equals this event's new_renewal_value) before touching anything, and raise a clear error
--   instead of guessing if a later event has already moved the value on.
--
-- New Client "Undo" (undo_client_renewal_registration):
--   The New Client tab reads straight off clients.am_renewal_registered_by — there's no separate
--   event row to edit, and the "event" here is the client's own creation, not something that can
--   be safely reversed by deleting the whole client (that would also drop any tasks, briefs,
--   renewal/Upsell history etc. already attached to them since). So "Undo" here is scoped to
--   exactly what the New Client tab itself represents: it just clears
--   am_renewal_registered_by, removing the client from this specific log/tab. It does NOT delete
--   the client record — editing the client's own data (contract value, services, etc.) already
--   goes through Client Dashboard, unchanged by this migration.

begin;

create or replace function public.update_client_upsell_event(
  p_event_id text,
  p_services text[],
  p_other_services text[],
  p_added_service text,
  p_added_other_service text,
  p_new_renewal_value numeric
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id   text := public.app_user_id();
  v_event       public.client_upsell_events;
  v_client      public.clients;
  v_services_added text[];
  v_other_services_added text[];
  v_added_value numeric;
begin
  if auth.uid() is null or v_caller_id is null then
    raise exception 'You must be signed in as a KMS employee to edit an Upsell.';
  end if;

  select * into v_event from public.client_upsell_events where id = p_event_id for update;
  if not found then
    raise exception 'Upsell record not found.';
  end if;

  select * into v_client from public.clients where id = v_event.client_id for update;
  if not found then
    raise exception 'Client not found.';
  end if;

  -- Only safe to edit while this is still the client's CURRENT state — if a later renewal or
  -- Upsell has already moved renewal_value on, editing this one blind could clobber that.
  if coalesce(v_client.renewal_value, v_client.contract_value) is distinct from v_event.new_renewal_value then
    raise exception 'This Upsell is no longer the client''s current state (a later renewal or Upsell has happened since) — it can no longer be edited directly.';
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

  if p_new_renewal_value is null or p_new_renewal_value <= 0 then
    raise exception 'The new renewal value must be a positive amount.';
  end if;

  if v_event.previous_renewal_value is not null and p_new_renewal_value < v_event.previous_renewal_value then
    raise exception 'The new renewal value cannot be lower than the value before this Upsell.';
  end if;

  v_services_added := array_remove(array[p_added_service], null);
  v_other_services_added := array_remove(array[p_added_other_service], null);
  v_added_value := p_new_renewal_value - coalesce(v_event.previous_renewal_value, 0);

  update public.client_upsell_events
  set services_added = v_services_added,
      other_services_added = v_other_services_added,
      new_renewal_value = p_new_renewal_value,
      added_value = v_added_value
  where id = p_event_id;

  update public.clients
  set services = p_services,
      other_services = p_other_services,
      renewal_value = p_new_renewal_value,
      contract_value = p_new_renewal_value
  where id = v_event.client_id;

  return jsonb_build_object('event_id', p_event_id, 'added_value', v_added_value);
end;
$$;

revoke all on function public.update_client_upsell_event(text, text[], text[], text, text, numeric) from public, anon;
grant execute on function public.update_client_upsell_event(text, text[], text[], text, text, numeric) to authenticated;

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

  if coalesce(v_client.renewal_value, v_client.contract_value) is distinct from v_event.new_renewal_value then
    raise exception 'This Upsell is no longer the client''s current state (a later renewal or Upsell has happened since) — it can no longer be deleted directly.';
  end if;

  -- Reconstruct the services set as it was BEFORE this Upsell: current services minus exactly
  -- what this event added. Safe only because the "still current" check above guarantees nothing
  -- has touched services since this event was recorded.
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

  return jsonb_build_object('client_id', v_event.client_id);
end;
$$;

revoke all on function public.delete_client_upsell_event(text) from public, anon;
grant execute on function public.delete_client_upsell_event(text) to authenticated;

-- New Client tab "Undo": clears am_renewal_registered_by only — never touches any other client
-- column, and never deletes the client row itself (see this migration's header comment for why).
create or replace function public.undo_client_renewal_registration(p_client_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id text := public.app_user_id();
  v_client    public.clients;
begin
  if auth.uid() is null or v_caller_id is null then
    raise exception 'You must be signed in as a KMS employee to undo this.';
  end if;

  select * into v_client from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'Client not found.';
  end if;

  if v_client.am_renewal_registered_by is null then
    raise exception 'This client was not registered through the AM Renewal page.';
  end if;

  update public.clients
  set am_renewal_registered_by = null
  where id = p_client_id;

  return jsonb_build_object('client_id', p_client_id);
end;
$$;

revoke all on function public.undo_client_renewal_registration(text) from public, anon;
grant execute on function public.undo_client_renewal_registration(text) to authenticated;

commit;
