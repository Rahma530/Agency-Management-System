-- Fixes a real data leak reported by the user: daily_logs and extra_notes ("Extra Effort") rows
-- created by a synthetic test identity during a Testing Portal session are NEVER deleted when the
-- session closes. closeSession() in supabase/functions/test-identity-service/index.ts only ever
-- deletes tasks, clients, users and the Auth account -- it has no code path for these two tables
-- (or for reports/briefs created mid-session, or for anything else that references the synthetic
-- user/client/task). Two separate problems combine here:
--
--   1. daily_logs DOES have an is_test column + RLS cross-contamination guard (Phase 2,
--      20270202000000), but that only stops a *test identity* from reading/writing *real* rows --
--      per that migration's own documented convention, it never stops a *real* user from seeing a
--      *test* row. So even the already-"protected" daily_logs rows stay visible to real users
--      forever once a session leaks, exactly as reported.
--   2. extra_notes was explicitly out of scope for that same migration (see its own header
--      comment) and has no is_test column at all in any migration -- confirmed via
--      `grep -rn "extra_notes" supabase/migrations/*.sql`. A synthetic Extra Effort note is
--      currently indistinguishable from a real one at the schema level.
--
-- Rather than hand-extending closeSession() table-by-table again (the same mistake that let this
-- gap exist in the first place -- daily_logs/extra_notes were simply never added when the session
-- cleanup code was first written), this migration adds one generic, schema-introspecting cleanup
-- function that finds and deletes EVERY row referencing the synthetic user/client/task, across the
-- whole schema, the same way the manual one-off cleanup done earlier in chat worked (via
-- pg_constraint), but now callable by the Edge Function on every close and every sweep. Any table
-- added to the schema later that references users/clients/tasks is covered automatically -- no
-- future edit needed here, matching this project's "build it once, correctly, at scale" standard.
begin;

-- 1. Close the extra_notes gap: same is_test + trigger + RLS pattern already applied to
--    briefs/daily_logs/reports in 20270202000000. force_is_test_from_caller() is generic and
--    already exists -- reused as-is.
alter table public.extra_notes add column if not exists is_test boolean not null default false;
comment on column public.extra_notes.is_test is 'true for a synthetic Extra Effort note created inside a Testing Portal session -- never a real one.';

drop trigger if exists force_is_test_extra_notes on public.extra_notes;
create trigger force_is_test_extra_notes before insert on public.extra_notes
  for each row execute function public.force_is_test_from_caller();

alter table public.extra_notes enable row level security;

drop policy if exists "deny_test_identity_cross_contamination_extra_notes" on public.extra_notes;
create policy "deny_test_identity_cross_contamination_extra_notes" on public.extra_notes
as restrictive for all to authenticated
using (not public.app_user_is_test_identity() or is_test)
with check (not public.app_user_is_test_identity() or is_test);

-- 2. Generic full-cleanup function for a closed/expired test session. Deletes, in FK-safe order:
--      a) every row in any table with a single-column FK to tasks.id, for the synthetic task plus
--         any other task under the synthetic client (a session can create more than one task)
--      b) every row in any table with a single-column FK to reports.id, for any report generated
--         under the synthetic client
--      c) every row in any table with a single-column FK to users.id, for the synthetic user
--         (this is what actually deletes daily_logs and extra_notes -- by ownership, not by a
--         visibility flag, so it works immediately without needing extra_notes' new column above)
--      d) every row in any table with a single-column FK to clients.id, for the synthetic client
--         (covers daily_logs by client_id too, briefs, reports, assignments, meetings, etc.)
--      e) finally the task/report/client/user rows themselves.
--    This is the same pg_constraint-walk approach used for the one-off manual cleanup earlier,
--    generalized and made reusable instead of a hand-maintained table list.
create or replace function public.cleanup_test_identity_session(
  p_user_id text,
  p_client_id text,
  p_task_id text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_task_ids text[];
  v_report_ids text[];
  v_counts jsonb := '{}'::jsonb;
  v_deleted integer;
begin
  -- Collect every task under the synthetic client, plus the session's own synthetic task (in case
  -- it was reassigned to a different client, or the client row is already gone).
  select coalesce(array_agg(id), array[]::text[]) into v_task_ids
  from public.tasks
  where (p_client_id is not null and client_id = p_client_id)
     or (p_task_id is not null and id = p_task_id);

  if array_length(v_task_ids, 1) > 0 then
    for r in
      select con.conrelid::regclass::text as tbl, att.attname as col
      from pg_constraint con
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = con.conkey[1]
      where con.confrelid = 'public.tasks'::regclass and con.contype = 'f'
        and array_length(con.conkey, 1) = 1
    loop
      execute format('delete from %s where %I = any($1)', r.tbl, r.col) using v_task_ids;
      get diagnostics v_deleted = row_count;
      if v_deleted > 0 then
        v_counts := v_counts || jsonb_build_object(r.tbl || '.' || r.col, v_deleted);
      end if;
    end loop;
  end if;

  -- Collect every report generated under the synthetic client.
  select coalesce(array_agg(id), array[]::text[]) into v_report_ids
  from public.reports where p_client_id is not null and client_id = p_client_id;

  if array_length(v_report_ids, 1) > 0 then
    for r in
      select con.conrelid::regclass::text as tbl, att.attname as col
      from pg_constraint con
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = con.conkey[1]
      where con.confrelid = 'public.reports'::regclass and con.contype = 'f'
        and array_length(con.conkey, 1) = 1
    loop
      execute format('delete from %s where %I = any($1)', r.tbl, r.col) using v_report_ids;
      get diagnostics v_deleted = row_count;
      if v_deleted > 0 then
        v_counts := v_counts || jsonb_build_object(r.tbl || '.' || r.col, v_deleted);
      end if;
    end loop;
  end if;

  -- Every row referencing the synthetic user directly (daily_logs, extra_notes, notifications,
  -- chat_messages, activities, task_assignees/_log, etc.) -- whatever exists today or is added later.
  if p_user_id is not null then
    for r in
      select con.conrelid::regclass::text as tbl, att.attname as col
      from pg_constraint con
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = con.conkey[1]
      where con.confrelid = 'public.users'::regclass and con.contype = 'f'
        and array_length(con.conkey, 1) = 1
    loop
      execute format('delete from %s where %I = $1', r.tbl, r.col) using p_user_id;
      get diagnostics v_deleted = row_count;
      if v_deleted > 0 then
        v_counts := v_counts || jsonb_build_object(r.tbl || '.' || r.col, v_deleted);
      end if;
    end loop;
  end if;

  -- Every row referencing the synthetic client directly (daily_logs by client_id, briefs, reports
  -- not already caught above, assignments, meetings, social/analytics/seo/media_buying insights,
  -- client_lifecycle_periods, client_renewal_events, client_access_attachments, etc.).
  if p_client_id is not null then
    for r in
      select con.conrelid::regclass::text as tbl, att.attname as col
      from pg_constraint con
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = con.conkey[1]
      where con.confrelid = 'public.clients'::regclass and con.contype = 'f'
        and array_length(con.conkey, 1) = 1
    loop
      execute format('delete from %s where %I = $1', r.tbl, r.col) using p_client_id;
      get diagnostics v_deleted = row_count;
      if v_deleted > 0 then
        v_counts := v_counts || jsonb_build_object(r.tbl || '.' || r.col, v_deleted);
      end if;
    end loop;
  end if;

  -- Finally the rows themselves, in dependency order: tasks/reports before clients/users.
  if array_length(v_task_ids, 1) > 0 then
    delete from public.tasks where id = any(v_task_ids);
  end if;
  if array_length(v_report_ids, 1) > 0 then
    delete from public.reports where id = any(v_report_ids);
  end if;
  if p_client_id is not null then
    delete from public.clients where id = p_client_id;
  end if;
  if p_user_id is not null then
    delete from public.users where id = p_user_id;
  end if;

  return jsonb_build_object(
    'task_ids', to_jsonb(v_task_ids),
    'report_ids', to_jsonb(v_report_ids),
    'deleted_counts', v_counts
  );
end;
$$;

comment on function public.cleanup_test_identity_session(text, text, text) is
  'Full cleanup for one Testing Portal session: deletes every row anywhere in the schema that '
  'references the given synthetic user/client/task (daily_logs, extra_notes, reports, briefs, '
  'notifications, etc. included), then the user/client/task rows themselves. Called by '
  'test-identity-service''s closeSession() on manual close and on the daily sweep of expired '
  'sessions, replacing the old hand-written per-table delete list that never covered daily_logs '
  'or extra_notes.';

-- Only the service role (the Edge Function's admin client) calls this -- it deliberately bypasses
-- RLS by design, the same way the existing delete_clients() does for a very similar reason.
revoke all on function public.cleanup_test_identity_session(text, text, text) from public;
grant execute on function public.cleanup_test_identity_session(text, text, text) to service_role;

commit;
