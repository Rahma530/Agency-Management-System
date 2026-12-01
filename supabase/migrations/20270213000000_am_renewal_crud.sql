-- AM Renewal screen: every row the AM adds (a confirmed renewal, a logged payment) needs its own
-- Edit/Delete, not just Create — until now both client_renewal_events and client_renewal_payments
-- were write-once (client_renewal_events: "Phase 1 intentionally exposes no direct authenticated
-- write path" per 20261031300000; client_renewal_payments: select+insert only, see
-- 20270113000000). A typo'd date or amount, or a payment logged against the wrong client by
-- mistake, had no way to be corrected except asking an engineer to fix it directly in the
-- database.
--
-- Same RPC-gated write pattern as every other mutation on these two tables (SECURITY DEFINER,
-- explicit role/am_agent-ownership check, raise exception on anything invalid) — no raw
-- table-level UPDATE/DELETE grant to `authenticated` for client_renewal_events (keeps its
-- existing "no direct write path" posture), and for client_renewal_payments a direct DELETE RLS
-- policy (mirroring client_contracts' own delete policy) plus an UPDATE RPC (so the editable
-- columns stay whitelisted — file paths, client_id, recorded_by and created_at are never
-- touchable from the edit form).
--
-- client_renewal_events: ANY renewal record can be deleted, not just the latest (2026-12-01
-- rework — the owner wants delete to behave like a normal feature on every row, not a
-- latest-only special case). Deleting one does NOT renumber the rows that are left: sequence
-- numbers are a historical label (1st renewal, 2nd renewal, ...), and renumbering them after a
-- mid-sequence delete would silently reassign existing client_renewal_payments rows (which carry
-- their own renewal_sequence, see 20270113000000) to the wrong cycle. Instead,
-- clients.renewal_history_count — which confirm_client_renewal/record_client_renewal_payment
-- treat as "the highest renewal_sequence that exists" — is simply recomputed as
-- max(renewal_sequence) over whatever rows remain for that client after the delete (0 if none
-- remain). Deleting the latest renewal naturally lowers this counter by 1 as before; deleting a
-- renewal in the middle leaves a visible gap in the sequence (an honest record that something
-- was removed) and leaves the counter untouched, since the true latest renewal didn't change.
--
-- client_renewal_payments: deleting a payment only removes the ledger row (and, from the
-- frontend, its Storage files) — it deliberately does NOT try to recompute clients.renewal_value
-- backwards (there is no single well-defined "previous value" once more than one payment has
-- been logged against a cycle). If deleting a payment leaves clients.renewal_value stale, editing
-- or re-recording a payment corrects it the same way it was set in the first place.
begin;

-- ---------------------------------------------------------------------------------------------
-- client_renewal_events: edit / delete-latest-only
-- ---------------------------------------------------------------------------------------------

create or replace function public.update_client_renewal_event(
  p_event_id text,
  p_completed_target_date date,
  p_actual_renewal_date date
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
    raise exception 'You must be signed in as a KMS employee to edit a renewal record.';
  end if;

  select e.client_id into v_client_id
  from public.client_renewal_events e
  where e.id = p_event_id
  for update;

  if not found then
    raise exception 'Renewal record not found.';
  end if;

  select c.am_agent_id into v_am_agent_id from public.clients c where c.id = v_client_id;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead')
    and not (v_caller_role = 'am_agent' and v_am_agent_id is not distinct from v_caller_id) then
    raise exception 'You do not have permission to edit this renewal record.';
  end if;

  if p_completed_target_date is null then
    raise exception 'The target date is required.';
  end if;
  if p_actual_renewal_date is null then
    raise exception 'The confirmed date is required.';
  end if;

  update public.client_renewal_events
     set completed_target_date = p_completed_target_date,
         actual_renewal_date = p_actual_renewal_date
   where id = p_event_id;
end;
$$;

revoke all on function public.update_client_renewal_event(text, date, date) from public, anon;
grant execute on function public.update_client_renewal_event(text, date, date) to authenticated;

create or replace function public.delete_client_renewal_event(p_event_id text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id      text := public.app_user_id();
  v_caller_role    text := public.app_user_role();
  v_client_id      text;
  v_am_agent_id    text;
  v_new_max        integer;
begin
  if auth.uid() is null or v_caller_id is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to delete a renewal record.';
  end if;

  select e.client_id into v_client_id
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

  delete from public.client_renewal_events where id = p_event_id;

  -- Recompute, never just decrement — a mid-sequence delete must leave the counter exactly
  -- where it was (the true latest renewal is unchanged), only a latest-row delete should lower
  -- it, and this one query covers both without needing to know which case it was.
  select max(renewal_sequence) into v_new_max
  from public.client_renewal_events
  where client_id = v_client_id;

  update public.clients
     set renewal_history_count = coalesce(v_new_max, 0)
   where id = v_client_id;
end;
$$;

revoke all on function public.delete_client_renewal_event(text) from public, anon;
grant execute on function public.delete_client_renewal_event(text) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- client_renewal_payments: edit (non-file fields) / delete (row only — Storage cleanup is the
-- frontend's job, same order already used for client_contracts: remove the Storage object(s)
-- first, then delete the metadata row)
-- ---------------------------------------------------------------------------------------------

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
  if p_payment_channel not in ('mahdy', 'masry', 'tabby', 'tamara', 'kesra') then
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

revoke all on function public.update_client_renewal_payment(text, numeric, numeric, text, integer) from public, anon;
grant execute on function public.update_client_renewal_payment(text, numeric, numeric, text, integer) to authenticated;

-- app_user_role()/app_user_id() wrapped in `(select ...)` so Postgres hoists them into a single
-- InitPlan per statement instead of re-running the users-table lookup for every candidate row --
-- same technique already proven for tasks_select_rls/tasks_update_rls/tasks_insert_rls in
-- 20270206000000_rls_initplan_caching_tasks.sql (see its header for the full rationale/citation).
-- Not applying this here from the start would mean shipping a known-inefficient policy only to
-- immediately need a follow-up migration to patch it -- so it's done now, before this file is
-- ever run.
create policy "client_renewal_payments_delete_rls" on public.client_renewal_payments
for delete to authenticated
using (
  (select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead')
  or ((select public.app_user_role()) = 'am_agent' and public.client_am_agent_is_caller(client_id))
);

grant delete on public.client_renewal_payments to authenticated;

create policy "client_renewal_payments_objects_delete_rls" on storage.objects
for delete to authenticated
using (
  bucket_id = 'client-renewal-payments'
  and (
    (select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead')
    or public.client_am_agent_is_caller((storage.foldername(name))[1])
  )
);

commit;
