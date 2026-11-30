-- Fixes a real failure the user hit while manually sweeping leaked test-identity data:
--
--   ERROR: 23503: update or delete on table "clients" violates foreign key constraint
--   "tasks_client_id_fkey" on table "tasks"
--   DETAIL: Key (id)=(test-clt-...) is still referenced from table "tasks".
--   CONTEXT: ... PL/pgSQL function cleanup_test_identity_session(text,text,text) line 57 ...
--
-- Root cause: cleanup_test_identity_session() (20270203000000_test_identity_full_cleanup.sql)
-- walks pg_constraint for every single-column FK pointing at users.id/clients.id/tasks.id/
-- reports.id and blindly DELETEs the referencing row. That is correct for log/activity data
-- (daily_logs, extra_notes, notifications, ...), which has no reason to exist without the
-- synthetic user/client/task. It is WRONG when the referencing table is itself one of the four
-- entity tables (clients, tasks, reports, users) via an *assignment* column -- e.g.
-- clients.am_team_lead_id / clients.am_agent_id referencing the synthetic user. The synthetic
-- client there isn't junk data to delete as a side effect of cleaning up the user; it's the
-- exact same client the function is about to delete anyway, in its own carefully-ordered step
-- later (tasks under it, then the client itself). Deleting it early, out of order, via the
-- generic per-user walk breaks the moment that client still has a task pointing at it -- which
-- it always will, since the task is deleted by this same function a few statements later, not
-- before.
--
-- Fix: when the generic walk finds a referencing row in clients/tasks/reports/users
-- specifically, skip it entirely instead of deleting it (an earlier attempt nulled the column
-- instead -- see the v_entity_tables comment below for why that also failed, on a NOT NULL
-- column). The row's actual deletion stays exactly where it already was -- driven only by
-- v_task_ids/v_report_ids/p_client_id/p_user_id in their existing, correct order at the end of
-- the function. Every other table (the log/activity data this function exists to clean up) is
-- unaffected -- still deleted exactly as before.
begin;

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
  -- Entity tables with their own later, explicitly-ordered deletion step below. A column on one
  -- of these referencing users/clients/tasks/reports is an assignment/ownership link (e.g.
  -- clients.am_team_lead_id, tasks.assigned_to), never junk data to delete as a side effect --
  -- so a match here is skipped entirely, and the row itself is left for its own proper step.
  --
  -- Unqualified names deliberately: with search_path set to "public, pg_temp" just above,
  -- conrelid::regclass::text renders an unambiguous public-schema table as e.g. "clients", not
  -- "public.clients" -- schema-qualifying only kicks in when the name would otherwise be
  -- ambiguous. A first version of this fix compared against 'public.clients' etc. and silently
  -- never matched anything, which is exactly why the FK violation this migration fixes kept
  -- happening even after that version was applied.
  --
  -- A second version nulled the column on an entity-table match instead of skipping it, which
  -- then failed differently: tasks.created_by is NOT NULL, so "update tasks set created_by =
  -- null where created_by = $1" (hit when the synthetic user is the task's own creator -- which
  -- it always is) violated that constraint. Every entity-table match this function ever
  -- actually sees is one of the exact rows it's about to delete explicitly anyway (the synthetic
  -- task/client themselves, always created together as one unit) -- so there is nothing useful
  -- to write into that column at all; the right move is to touch it not at all and let the row's
  -- own deletion step below remove it, column value and all.
  v_entity_tables constant text[] := array['clients', 'tasks', 'reports', 'users'];
begin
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
      if r.tbl = any(v_entity_tables) then
        -- Skip: this row is one of the exact entities this function deletes explicitly below.
        continue;
      end if;
      execute format('delete from %s where %I = any($1)', r.tbl, r.col) using v_task_ids;
      get diagnostics v_deleted = row_count;
      if v_deleted > 0 then
        v_counts := v_counts || jsonb_build_object(r.tbl || '.' || r.col, v_deleted);
      end if;
    end loop;
  end if;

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
      if r.tbl = any(v_entity_tables) then
        continue;
      end if;
      execute format('delete from %s where %I = any($1)', r.tbl, r.col) using v_report_ids;
      get diagnostics v_deleted = row_count;
      if v_deleted > 0 then
        v_counts := v_counts || jsonb_build_object(r.tbl || '.' || r.col, v_deleted);
      end if;
    end loop;
  end if;

  if p_user_id is not null then
    for r in
      select con.conrelid::regclass::text as tbl, att.attname as col
      from pg_constraint con
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = con.conkey[1]
      where con.confrelid = 'public.users'::regclass and con.contype = 'f'
        and array_length(con.conkey, 1) = 1
    loop
      if r.tbl = any(v_entity_tables) then
        continue;
      end if;
      execute format('delete from %s where %I = $1', r.tbl, r.col) using p_user_id;
      get diagnostics v_deleted = row_count;
      if v_deleted > 0 then
        v_counts := v_counts || jsonb_build_object(r.tbl || '.' || r.col, v_deleted);
      end if;
    end loop;
  end if;

  if p_client_id is not null then
    for r in
      select con.conrelid::regclass::text as tbl, att.attname as col
      from pg_constraint con
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = con.conkey[1]
      where con.confrelid = 'public.clients'::regclass and con.contype = 'f'
        and array_length(con.conkey, 1) = 1
    loop
      if r.tbl = any(v_entity_tables) then
        continue;
      end if;
      execute format('delete from %s where %I = $1', r.tbl, r.col) using p_client_id;
      get diagnostics v_deleted = row_count;
      if v_deleted > 0 then
        v_counts := v_counts || jsonb_build_object(r.tbl || '.' || r.col, v_deleted);
      end if;
    end loop;
  end if;

  -- Entity rows themselves, in dependency order: tasks/reports before clients/users. Unchanged
  -- from before this fix -- this was always the correct order; the generic walks above now just
  -- no longer race ahead of it.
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
  'notifications, etc. included), skipping any assignment-style column match on the '
  'clients/tasks/reports/users entity tables themselves (those rows are deleted in their own '
  'explicitly-ordered step just below instead), then deletes the task/report/client/user rows '
  'in that order. Called by test-identity-service''s closeSession() on manual close and on the '
  'daily sweep of expired sessions.';

revoke all on function public.cleanup_test_identity_session(text, text, text) from public;
grant execute on function public.cleanup_test_identity_session(text, text, text) to service_role;

commit;
