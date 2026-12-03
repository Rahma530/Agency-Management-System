-- Owner's 2026-12-03 report: two different clients ended up in an inconsistent state —
-- clients.renewal_history_count disagreeing with what's actually in client_renewal_events /
-- client_renewal_payments for them (one showed an inflated renewal count from repeated test
-- confirmations; the other had a leftover payment row with no matching confirmed event, which
-- flip-flopped between the Achievements and Due tabs depending on exactly how the two tables'
-- (now-fixed, see ClientRenewalsPage.tsx 2026-12-03) "is this cycle done" check read them).
--
-- Root cause: client_renewal_events and client_renewal_payments are written together, atomically,
-- by record_client_renewal_payment/confirm_client_renewal (same renewal_sequence in both tables,
-- clients.renewal_history_count bumped to match) — but up to now they could be DELETED
-- independently, with no reconciliation between them:
--   - delete_client_renewal_event (20270213000000) recomputes renewal_history_count from
--     remaining EVENTS only, and never touches client_renewal_payments — deleting an event leaves
--     its paired payment row behind, orphaned, no longer matching any confirmed event.
--   - Deleting a payment row has never gone through an RPC at all — just a direct
--     client_renewal_payments_delete_rls-backed DELETE from the frontend (see
--     handleDeleteClientRenewalPayment in App.tsx) — which never touches client_renewal_events or
--     clients.renewal_history_count either, leaving the event/count side claiming a confirmed
--     renewal that no longer has a payment behind it.
--
-- This migration makes both deletes reconcile the other table in the same transaction, so a
-- renewal's event and its payment(s) can no longer drift apart:
--   - delete_client_renewal_event now also deletes every client_renewal_payments row sharing that
--     exact (client_id, renewal_sequence) — deleting the confirmation means that cycle's ledger
--     entries go with it — and returns their storage paths so the frontend can clean up Storage
--     (SQL can delete the metadata row; it can't reach into Storage).
--   - client_renewal_payments no longer has a direct-DELETE RLS policy; all deletes go through the
--     new delete_client_renewal_payment RPC, which deletes the one payment row, and — only once NO
--     payment rows remain for that (client_id, renewal_sequence) — also deletes the matching
--     confirmed event and recomputes renewal_history_count the same way
--     delete_client_renewal_event always has. Deleting one of several installment payments toward
--     an already-confirmed cycle leaves that cycle confirmed, as before; deleting the last/only one
--     un-confirms it.
--
-- This does NOT retroactively fix the two already-corrupted clients from the owner's report — that
-- needs a one-off data decision (which of several confirmed renewals were real vs. test) that only
-- the owner can make; see the follow-up message for the specific cleanup once she confirms. This
-- migration only stops the same drift from happening again going forward.

begin;

-- The existing function returns void; Postgres refuses a bare CREATE OR REPLACE across a return
-- type change (42P13), so the old signature has to be dropped first.
drop function if exists public.delete_client_renewal_event(text);

create or replace function public.delete_client_renewal_event(p_event_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id        text := public.app_user_id();
  v_caller_role      text := public.app_user_role();
  v_client_id        text;
  v_sequence         integer;
  v_am_agent_id      text;
  v_new_max          integer;
  v_removed_paths    text[];
begin
  if auth.uid() is null or v_caller_id is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to delete a renewal record.';
  end if;

  select e.client_id, e.renewal_sequence into v_client_id, v_sequence
  from public.client_renewal_events e
  where e.id = p_event_id
  for update;

  if not found then
    raise exception 'Renewal record not found.';
  end if;

  select c.am_agent_id into v_am_agent_id from public.clients c where c.id = v_client_id for update;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead')
    and not (v_caller_role = 'am_agent' and v_am_agent_id is not distinct from v_caller_id) then
    raise exception 'You do not have permission to delete this renewal record.';
  end if;

  -- Collect the Storage paths of every payment row tied to this exact cycle before deleting them
  -- — this RPC can delete the metadata rows, but Storage cleanup itself is the frontend's job
  -- (same split as every other delete in this app), so it needs these paths back.
  select array_remove(
           array_agg(p.transfer_screenshot_path) || array_agg(p.new_contract_path),
           null
         )
  into v_removed_paths
  from public.client_renewal_payments p
  where p.client_id = v_client_id and p.renewal_sequence = v_sequence;

  delete from public.client_renewal_payments
  where client_id = v_client_id and renewal_sequence = v_sequence;

  delete from public.client_renewal_events where id = p_event_id;

  -- Recompute, never just decrement — a mid-sequence delete must leave the counter exactly where
  -- it was (the true latest renewal is unchanged), only a latest-row delete should lower it, and
  -- this one query covers both without needing to know which case it was.
  select max(renewal_sequence) into v_new_max
  from public.client_renewal_events
  where client_id = v_client_id;

  update public.clients
     set renewal_history_count = coalesce(v_new_max, 0)
   where id = v_client_id;

  return jsonb_build_object('removed_payment_paths', coalesce(to_jsonb(v_removed_paths), '[]'::jsonb));
end;
$$;

revoke all on function public.delete_client_renewal_event(text) from public, anon;
grant execute on function public.delete_client_renewal_event(text) to authenticated;

-- client_renewal_payments: delete now goes through this RPC only — see this migration's own
-- comment for why the table's old direct-DELETE RLS policy let payments and events drift apart.
create or replace function public.delete_client_renewal_payment(p_payment_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id        text := public.app_user_id();
  v_caller_role      text := public.app_user_role();
  v_client_id        text;
  v_sequence         integer;
  v_am_agent_id      text;
  v_remaining_count  integer;
  v_event_deleted    boolean := false;
  v_new_max          integer;
  v_new_history_count integer;
begin
  if auth.uid() is null or v_caller_id is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to delete a renewal payment.';
  end if;

  select p.client_id, p.renewal_sequence into v_client_id, v_sequence
  from public.client_renewal_payments p
  where p.id = p_payment_id
  for update;

  if not found then
    raise exception 'Payment record not found.';
  end if;

  select c.am_agent_id into v_am_agent_id from public.clients c where c.id = v_client_id for update;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead')
    and not (v_caller_role = 'am_agent' and v_am_agent_id is not distinct from v_caller_id) then
    raise exception 'You do not have permission to delete this payment record.';
  end if;

  delete from public.client_renewal_payments where id = p_payment_id;

  select count(*) into v_remaining_count
  from public.client_renewal_payments
  where client_id = v_client_id and renewal_sequence = v_sequence;

  -- Only once every payment for this exact cycle is gone does the cycle itself stop being
  -- "confirmed" — deleting one of several installments toward an already-confirmed renewal must
  -- leave that renewal confirmed (same as before this migration); deleting the last/only one
  -- un-confirms it, same reconciliation delete_client_renewal_event already does.
  if v_remaining_count = 0 then
    delete from public.client_renewal_events
    where client_id = v_client_id and renewal_sequence = v_sequence;
    if found then
      v_event_deleted := true;
    end if;

    select max(renewal_sequence) into v_new_max
    from public.client_renewal_events
    where client_id = v_client_id;

    v_new_history_count := coalesce(v_new_max, 0);

    update public.clients
       set renewal_history_count = v_new_history_count
     where id = v_client_id;
  end if;

  return jsonb_build_object(
    'event_deleted', v_event_deleted,
    'new_renewal_history_count', v_new_history_count
  );
end;
$$;

revoke all on function public.delete_client_renewal_payment(text) from public, anon;
grant execute on function public.delete_client_renewal_payment(text) to authenticated;

drop policy if exists "client_renewal_payments_delete_rls" on public.client_renewal_payments;
revoke delete on public.client_renewal_payments from authenticated;

commit;
