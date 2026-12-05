-- Owner's 2026-12-05 final word: confirmed — open Delete on every Upsell, always. The one
-- restriction left (20270236000000's "no later Upsell in the same cycle") existed only to protect
-- a chain-consistency guarantee (a later Upsell's previous_renewal_value staying anchored to a
-- real earlier record) that the owner has now explicitly ruled out maintaining automatically
-- anyway (20270238000000: any such correction is a deliberate, separate, human-made edit). With
-- no automatic chain to protect, the restriction has nothing left to protect — so it's dropped.
-- Deleting an Upsell is now just: remove that one historical row. Nothing else, ever — not
-- public.clients, not any other client_upsell_events row.

begin;

create or replace function public.delete_client_upsell_event(p_event_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id text := public.app_user_id();
  v_event     public.client_upsell_events;
begin
  if auth.uid() is null or v_caller_id is null then
    raise exception 'You must be signed in as a KMS employee to delete an Upsell.';
  end if;

  select * into v_event from public.client_upsell_events where id = p_event_id for update;
  if not found then
    raise exception 'Upsell record not found.';
  end if;

  delete from public.client_upsell_events where id = p_event_id;

  return jsonb_build_object('client_id', v_event.client_id);
end;
$$;

revoke all on function public.delete_client_upsell_event(text) from public, anon;
grant execute on function public.delete_client_upsell_event(text) to authenticated;

commit;
