-- "Paused" -> "Hold": the stored status VALUE on public.clients stays 'paused' (no enum/data
-- migration across every referencing RPC, policy and historical row) — only the user-facing
-- DISPLAY LABEL changes to "Hold" (src/lib/clientStatus.ts, frontend-only, no SQL needed for
-- that part).
--
-- What DOES need SQL: when an active client goes on Hold, the AM team now wants to record how
-- long the pause is expected to last (so a "which clients are on Hold and for how long" view is
-- possible), not just an undated status flag as today. Adds:
--   hold_started_on      date  — required when transitioning active -> paused
--   hold_expected_end_on date  — required when transitioning active -> paused, >= hold_started_on
--   hold_note            text  — optional free-text ("needs structured dates, plus free text if
--                                 I need to note something extra" per the product owner)
-- All three are cleared (set back to null) whenever the client leaves 'paused' for any other
-- status, so a later Hold doesn't inherit a stale previous Hold's dates.
--
-- Column-grant convention (established in 20261030500000_protect_client_access_columns.sql: no
-- blanket table-level SELECT grant on public.clients since then) — every new column needs its own
-- explicit grant, confirmed precedent in 20270113000000_client_renewal_payments.sql
-- (`add column renewal_value` + `grant select (renewal_value)` in the same file).
--
-- set_client_status(p_client_id, p_new_status) picks up 3 new TRAILING parameters, each with a
-- default of null. This is additive-compatible: CREATE OR REPLACE FUNCTION allows appending new
-- parameters as long as they have defaults, so the existing 2-argument call sites (none left after
-- this migration's App.tsx companion change, but kept compatible regardless) keep working
-- unchanged; only the 'paused' branch now requires the two date parameters to be non-null.
begin;

alter table public.clients
  add column if not exists hold_started_on date,
  add column if not exists hold_expected_end_on date,
  add column if not exists hold_note text;

alter table public.clients
  add constraint clients_hold_end_after_start
  check (hold_expected_end_on is null or hold_started_on is null or hold_expected_end_on >= hold_started_on);

grant select (hold_started_on) on public.clients to authenticated;
grant select (hold_expected_end_on) on public.clients to authenticated;
grant select (hold_note) on public.clients to authenticated;

create or replace function public.set_client_status(
  p_client_id text,
  p_new_status text,
  p_hold_started_on date default null,
  p_hold_expected_end_on date default null,
  p_hold_note text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id   text := public.app_user_id();
  v_caller_role text := public.app_user_role();
  v_current     text;
  v_am_agent_id text;
begin
  if auth.uid() is null or v_caller_id is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to change a client status.';
  end if;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead', 'am_agent') then
    raise exception 'You do not have permission to change this client status.';
  end if;

  select c.status, c.am_agent_id
    into v_current, v_am_agent_id
  from public.clients c
  where c.id = p_client_id
  for update;

  if not found then
    raise exception 'Client not found.';
  end if;

  if v_caller_role = 'am_agent' and v_am_agent_id is distinct from v_caller_id then
    raise exception 'You do not have permission to change this client status.';
  end if;

  if v_current = p_new_status then
    return; -- idempotent: already there (e.g. double click / second tab)
  end if;

  if not (
       (v_current = 'onboarding' and p_new_status = 'active')
    or (v_current = 'active'     and p_new_status in ('renewal', 'paused'))
    or (v_current = 'paused'     and p_new_status = 'active')
  ) then
    raise exception 'Status change from % to % is not allowed here (closing, reopening and confirming a renewal have their own forms).', v_current, p_new_status;
  end if;

  if p_new_status = 'paused' then
    if p_hold_started_on is null then
      raise exception 'A Hold start date is required when placing a client on Hold.';
    end if;
    if p_hold_expected_end_on is null then
      raise exception 'An expected Hold end date is required when placing a client on Hold.';
    end if;
    if p_hold_expected_end_on < p_hold_started_on then
      raise exception 'The expected Hold end date cannot be earlier than the Hold start date.';
    end if;
  end if;

  update public.clients
     set status = p_new_status,
         hold_started_on = case when p_new_status = 'paused' then p_hold_started_on else null end,
         hold_expected_end_on = case when p_new_status = 'paused' then p_hold_expected_end_on else null end,
         hold_note = case when p_new_status = 'paused' then nullif(btrim(coalesce(p_hold_note, '')), '') else null end
   where id = p_client_id;
end;
$$;

revoke all on function public.set_client_status(text, text, date, date, text) from public;
revoke all on function public.set_client_status(text, text, date, date, text) from anon;
grant execute on function public.set_client_status(text, text, date, date, text) to authenticated;

commit;
