-- Performance audit of the AM Renewal tab (owner report, 2026-12-01: "heavy/slow in the Renewals
-- tab", flagged by Head of Technical). Confirmed root cause by reading the live policies (not
-- guessed) -- this is the SAME bug class 20270206000000_rls_initplan_caching_tasks.sql already
-- found and fixed, but that migration deliberately scoped itself to tasks only ("for now") and
-- was never extended to the other tables this tab's own login-time fetch depends on.
--
-- Bug class 1 -- un-cached per-row identity lookups: every one of these policies calls
-- public.app_user_role()/app_user_id() directly (not wrapped in `(select ...)`), so Postgres
-- re-evaluates the function -- a real, uncached `select ... from public.users where auth_id = ...`
-- -- once for EVERY candidate row of the table, every time it's queried, instead of once per
-- statement. Confirmed never fixed for these tables:
--   - public.clients (clients_select_rls) -- the single heaviest table in the whole app, read on
--     every login and every one of this tab's own re-renders.
--   - public.client_contracts (select/insert/delete policies + 3 storage.objects policies)
--   - public.client_renewal_payments (select/insert policies -- the delete policy added
--     2026-12-01 was written already-fixed, see 20270213000000_am_renewal_crud.sql)
--   - public.renewal_employee_targets (select/insert/update policies) -- backs this tab's own
--     "Team Performance" sub-tab specifically
--   - public.client_renewal_events (select policy -- see bug class 2 below, worse than this)
-- (public.client_upsells was written already-fixed in 20270214000000_client_upsells_history.sql,
-- same session.)
-- All five tables above are fetched together, concurrently, in the same login batch the Renewals
-- tab's data comes from (App.tsx's Batch 5) -- so this tab pays the per-row cost five times over,
-- on top of whatever every other tab already pays once for clients alone. This is very likely the
-- main driver of the reported heaviness.
--
-- Bug class 2 -- recursive RLS, worse than bug class 1 because it doesn't just add a lookup, it
-- re-runs an ENTIRE other policy per row:
--   - client_renewal_events_select_rls reads `public.clients` directly in a plain `exists(select 1
--     from public.clients c where c.id = ...)` subquery. Because this is a normal (non-SECURITY
--     DEFINER) read, Postgres transparently re-applies clients_select_rls -- the heaviest policy
--     in the schema -- to that inner read, for every client_renewal_events row. This is the exact
--     same mistake already diagnosed and fixed for a different table in
--     20270210000000_clients_select_rls_bypass_tasks_rls.sql (see its header). Fixed here the same
--     way: move the existence check into a SECURITY DEFINER helper, which (being exempt from RLS
--     as the function owner) never re-triggers clients_select_rls at all.
--   - client_contracts' `sales` branch (select/insert/delete, + all 3 storage.objects policies)
--     has the identical pattern: `exists(select 1 from public.clients c where c.id = ... and
--     c.sales_owner_id = ...)`. Fixed the same way with a new helper,
--     client_sales_owner_is_caller(), mirroring the existing client_am_agent_is_caller().
--
-- Visibility semantics are UNCHANGED everywhere in this file -- every condition below means
-- exactly what it meant before; only how often Postgres re-evaluates the caller's own identity
-- (and, for the two recursive cases, whether it re-triggers another table's RLS) changes. Measure
-- with EXPLAIN ANALYZE before/after, same as 20270206000000 -- do not assume this alone fully
-- resolves the reported heaviness (the clients table's own row count and index coverage still
-- matter; this migration removes an added, avoidable cost, not every cost).
begin;

-- ---------------------------------------------------------------------------------------------
-- New helpers (SECURITY DEFINER -> exempt from the RLS of the table they read, so they can check
-- a `clients` fact without recursively re-running clients_select_rls).
-- ---------------------------------------------------------------------------------------------

create or replace function public.client_sales_owner_is_caller(p_client_id text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.clients c
    where c.id = p_client_id and c.sales_owner_id = public.app_user_id()
  );
$$;

revoke all on function public.client_sales_owner_is_caller(text) from public, anon;
grant execute on function public.client_sales_owner_is_caller(text) to authenticated;

create or replace function public.client_row_exists(p_client_id text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.clients c where c.id = p_client_id);
$$;

revoke all on function public.client_row_exists(text) from public, anon;
grant execute on function public.client_row_exists(text) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- public.clients -- the heaviest one. Same CASE, same branches, same meaning; app_user_role()
-- evaluated once per statement via `case (select public.app_user_role())`, and every bare
-- app_user_id() wrapped the same way.
-- ---------------------------------------------------------------------------------------------

drop policy if exists "clients_select_rls" on public.clients;
create policy "clients_select_rls"
on public.clients
for select
to authenticated
using (
  case (select public.app_user_role())
    when 'sales' then sales_owner_id = (select public.app_user_id())
    when 'executive' then true
    when 'head_of_technical' then true
    when 'am_team_lead' then true
    when 'am_agent' then am_agent_id = (select public.app_user_id())
    when 'media_buying_team_lead' then true
    when 'media_buying_agent' then public.agent_assigned(id, 'media_buying')
    when 'seo_team_lead' then true
    when 'social_media_team_lead' then true
    when 'head_of_sales' then true
    when 'seo_agent' then (
      public.agent_assigned(id, 'seo')
      or public.client_has_visible_task_link(id)
    )
    when 'social_media_agent' then (
      public.agent_assigned(id, 'social_media')
      or public.client_has_visible_task_link(id)
    )
    when 'marketing_manager' then (
      is_inhouse
      or public.client_has_visible_task_link(id)
    )
    else public.client_has_visible_task_link(id)
  end
);

-- ---------------------------------------------------------------------------------------------
-- public.client_contracts + storage.objects (client-contracts bucket)
-- ---------------------------------------------------------------------------------------------

drop policy if exists "client_contracts_select_rls" on public.client_contracts;
create policy "client_contracts_select_rls" on public.client_contracts for select to authenticated using (
  (select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead')
  or ((select public.app_user_role()) = 'am_agent' and public.client_am_agent_is_caller(client_id))
  or ((select public.app_user_role()) = 'sales' and public.client_sales_owner_is_caller(client_id))
);

drop policy if exists "client_contracts_insert_rls" on public.client_contracts;
create policy "client_contracts_insert_rls" on public.client_contracts for insert to authenticated with check (
  uploaded_by = (select public.app_user_id()) and (
    (select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead')
    or ((select public.app_user_role()) = 'am_agent' and public.client_am_agent_is_caller(client_id))
    or ((select public.app_user_role()) = 'sales' and public.client_sales_owner_is_caller(client_id))
  )
);

drop policy if exists "client_contracts_delete_rls" on public.client_contracts;
create policy "client_contracts_delete_rls" on public.client_contracts for delete to authenticated using (
  (select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead')
  or ((select public.app_user_role()) = 'am_agent' and public.client_am_agent_is_caller(client_id))
  or ((select public.app_user_role()) = 'sales' and public.client_sales_owner_is_caller(client_contracts.client_id))
);

drop policy if exists "client_contracts_objects_select_rls" on storage.objects;
create policy "client_contracts_objects_select_rls" on storage.objects
for select
to authenticated
using (
  bucket_id = 'client-contracts'
  and (
    (select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead')
    or public.client_am_agent_is_caller((storage.foldername(storage.objects.name))[1])
    or public.client_sales_owner_is_caller((storage.foldername(storage.objects.name))[1])
  )
);

drop policy if exists "client_contracts_objects_insert_rls" on storage.objects;
create policy "client_contracts_objects_insert_rls" on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'client-contracts'
  and (
    (select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead')
    or public.client_am_agent_is_caller((storage.foldername(storage.objects.name))[1])
    or public.client_sales_owner_is_caller((storage.foldername(storage.objects.name))[1])
  )
);

drop policy if exists "client_contracts_objects_delete_rls" on storage.objects;
create policy "client_contracts_objects_delete_rls" on storage.objects for delete to authenticated using (
  bucket_id = 'client-contracts' and (
    (select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead')
    or public.client_am_agent_is_caller((storage.foldername(name))[1])
    or public.client_sales_owner_is_caller((storage.foldername(name))[1])
  )
);

-- ---------------------------------------------------------------------------------------------
-- public.client_renewal_payments -- select/insert only; the delete policy (2026-12-01) was
-- already written InitPlan-cached, see 20270213000000_am_renewal_crud.sql.
-- ---------------------------------------------------------------------------------------------

drop policy if exists "client_renewal_payments_select_rls" on public.client_renewal_payments;
create policy "client_renewal_payments_select_rls" on public.client_renewal_payments
for select to authenticated
using (
  (select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead')
  or ((select public.app_user_role()) = 'am_agent' and public.client_am_agent_is_caller(client_id))
);

drop policy if exists "client_renewal_payments_insert_rls" on public.client_renewal_payments;
create policy "client_renewal_payments_insert_rls" on public.client_renewal_payments
for insert to authenticated
with check (
  recorded_by = (select public.app_user_id())
  and (
    (select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead')
    or ((select public.app_user_role()) = 'am_agent' and public.client_am_agent_is_caller(client_id))
  )
);

-- ---------------------------------------------------------------------------------------------
-- public.renewal_employee_targets -- backs this tab's own "Team Performance" sub-tab.
-- ---------------------------------------------------------------------------------------------

drop policy if exists "renewal_employee_targets_select_rls" on public.renewal_employee_targets;
create policy "renewal_employee_targets_select_rls" on public.renewal_employee_targets
for select to authenticated
using (
  employee_id = (select public.app_user_id())
  or (select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead')
  or exists (
    select 1 from public.users u where u.id = renewal_employee_targets.employee_id and u.manager_id = (select public.app_user_id())
  )
);

drop policy if exists "renewal_employee_targets_insert_rls" on public.renewal_employee_targets;
create policy "renewal_employee_targets_insert_rls" on public.renewal_employee_targets
for insert to authenticated
with check (
  set_by = (select public.app_user_id())
  and (
    (select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead')
    or exists (select 1 from public.users u where u.id = employee_id and u.manager_id = (select public.app_user_id()))
  )
);

drop policy if exists "renewal_employee_targets_update_rls" on public.renewal_employee_targets;
create policy "renewal_employee_targets_update_rls" on public.renewal_employee_targets
for update to authenticated
using (
  (select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead')
  or exists (select 1 from public.users u where u.id = employee_id and u.manager_id = (select public.app_user_id()))
)
with check (
  set_by = (select public.app_user_id())
  and (
    (select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead')
    or exists (select 1 from public.users u where u.id = employee_id and u.manager_id = (select public.app_user_id()))
  )
);

-- ---------------------------------------------------------------------------------------------
-- public.client_renewal_events -- bug class 2 (recursive clients_select_rls re-evaluation).
-- Same visibility as before ("a client row with this id exists at all"), just computed without
-- recursing into clients_select_rls.
-- ---------------------------------------------------------------------------------------------

drop policy if exists "client_renewal_events_select_rls" on public.client_renewal_events;
create policy "client_renewal_events_select_rls"
  on public.client_renewal_events
  for select
  to authenticated
  using (
    public.client_row_exists(client_id)
  );

commit;
