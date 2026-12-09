-- Decouples task-status-change notifications (added in 20261118000000_key_task_notifications_
-- team_feed.sql) from the status-update request itself.
--
-- Until now, moving a task to a "key" status (in_review/completed/closed/blocked, or a revision
-- back to todo/in_progress) ran ALL of this synchronously, inside the SAME transaction as the
-- tasks UPDATE, before the app ever got its response back: task_events INSERT -> its own AFTER
-- trigger (notify_key_task_status_changes) -> a title lookup, an actor-name lookup, a recipient
-- lookup (joining users + task_assignees + task_supervisor_role() per row) -> one notifications
-- INSERT per recipient. None of those steps is expensive on its own, but chained sequentially and
-- gated behind the one request the employee is staring at, they add up to real, felt latency on
-- every single move to "Blocked" (and to the other three key statuses) -- independent of how many
-- people actually end up notified (confirmed with the owner: this is what she was seeing).
--
-- Fix: notify_key_task_status_changes() now does only ONE cheap thing -- INSERT a row into the
-- new task_notification_jobs queue below, keeping the exact same "is this a key transition"
-- filter it already had. All of the actual lookup + fan-out work moves into
-- process_task_notification_jobs(), run by pg_cron on its own schedule, completely outside the
-- employee's request. The tasks UPDATE the employee is waiting on now only ever waits on a single
-- extra one-row INSERT, regardless of how much notification work it eventually causes.
--
-- pg_cron was first enabled in this project by 20270203000000_test_identity_sweep_schedule.sql;
-- `create extension if not exists` is idempotent, so re-stating it here is safe either way.

create extension if not exists pg_cron with schema extensions;

begin;

-- ----------------------------------------------------------------------------
-- 1. task_notification_jobs -- the queue. One row per key status-change task_event, written by
--    the trigger below (cheap: no joins, no function calls, just the columns already on hand).
--    attempts/last_error exist purely so a single bad/unexpected row can't jam the queue forever
--    (see process_task_notification_jobs()'s retry cap below) without needing a separate
--    dead-letter table.
-- ----------------------------------------------------------------------------
create table if not exists public.task_notification_jobs (
  id bigint generated always as identity primary key,
  task_event_id uuid not null references public.task_events(id) on delete cascade,
  task_id uuid not null,
  actor_id uuid,
  old_value text,
  new_value text,
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  attempts int not null default 0,
  last_error text
);

-- Partial index: the queue scan below only ever looks at unprocessed rows, and that set stays
-- small (cleared out every cron run) regardless of how large the table grows historically.
create index if not exists task_notification_jobs_pending_idx
  on public.task_notification_jobs (id)
  where processed_at is null;

alter table public.task_notification_jobs enable row level security;
-- No policies: this table is only ever read/written by security-definer functions below (and by
-- service-role tooling), never directly by app clients -- same posture as task_events.
revoke all on public.task_notification_jobs from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. notify_key_task_status_changes() -- replaces the heavy version from 20261118000000. Same
--    trigger (AFTER INSERT on task_events WHEN event_type = 'status_changed'), same "key
--    transition" filter, but now just enqueues a job instead of doing the lookups + fan-out
--    inline. Still wrapped in its own exception handler for the same reason as before: this fires
--    inside the still-open tasks-UPDATE transaction, and a failure here must never roll back the
--    status change itself.
-- ----------------------------------------------------------------------------
create or replace function public.notify_key_task_status_changes()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_is_revision boolean;
begin
  v_is_revision := new.old_value in ('in_review', 'completed', 'closed') and new.new_value in ('todo', 'in_progress');
  if not (new.new_value in ('in_review', 'completed', 'closed', 'blocked') or v_is_revision) then
    return new;
  end if;

  insert into public.task_notification_jobs (task_event_id, task_id, actor_id, old_value, new_value)
  values (new.id, new.task_id, new.actor_id, new.old_value, new.new_value);

  return new;
exception when others then
  raise warning 'notify_key_task_status_changes (enqueue) failed for task_event % (task %): %', new.id, new.task_id, sqlerrm;
  return new;
end;
$$;

revoke all on function public.notify_key_task_status_changes() from public, anon, authenticated;

-- Trigger already exists and is already bound to this function name (created in
-- 20261118000000_key_task_notifications_team_feed.sql) -- CREATE OR REPLACE FUNCTION above is
-- enough to swap its behavior; the trigger itself does not need to be re-created.

-- ----------------------------------------------------------------------------
-- 3. process_task_notification_jobs() -- the actual fan-out logic, byte-for-byte the same
--    title/actor-name/status-label/message/recipient logic the old inline trigger had, just
--    moved here and run per queued job instead of per live event. Runs on pg_cron's own schedule,
--    never inside anyone's request.
--
--    `for update skip lock` costs nothing with a single cron worker but makes this safe if ever
--    invoked concurrently (e.g. a manual run overlapping the scheduled one) with no extra
--    coordination needed.
--
--    Retry cap: a job that keeps failing (attempts >= 5) is marked processed anyway with its
--    last_error kept, rather than wedging the queue forever over one bad row -- the owner can
--    still see what happened via last_error, but every OTHER job keeps flowing on schedule.
-- ----------------------------------------------------------------------------
create or replace function public.process_task_notification_jobs()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_job record;
  v_task_title text;
  v_actor_name text;
  v_is_revision boolean;
  v_status_label text;
  v_notif_title text;
  v_notif_message text;
  v_recipient record;
begin
  for v_job in
    select *
    from public.task_notification_jobs
    where processed_at is null
    order by id
    limit 50
    for update skip locked
  loop
    begin
      select title into v_task_title from public.tasks where id = v_job.task_id;
      if v_task_title is null then
        -- Task hard-deleted since this job was queued -- nothing left to notify anyone about.
        update public.task_notification_jobs set processed_at = now() where id = v_job.id;
        continue;
      end if;

      v_actor_name := coalesce((select name from public.users where id = v_job.actor_id), 'System');

      v_status_label := case v_job.new_value
        when 'todo' then 'To Do'
        when 'in_progress' then 'In Progress'
        when 'in_review' then 'In Review'
        when 'completed' then 'Completed'
        when 'blocked' then 'Blocked'
        when 'closed' then 'Closed'
        else v_job.new_value
      end;

      v_is_revision := v_job.old_value in ('in_review', 'completed', 'closed') and v_job.new_value in ('todo', 'in_progress');

      if v_is_revision then
        v_notif_title := 'Task Sent Back for Revision';
        v_notif_message := v_actor_name || ' sent "' || v_task_title || '" back for revision (now ' || v_status_label || ').';
      elsif v_job.new_value = 'in_review' then
        v_notif_title := 'Task Ready for Review';
        v_notif_message := v_actor_name || ' moved "' || v_task_title || '" to In Review.';
      elsif v_job.new_value = 'completed' then
        v_notif_title := 'Task Completed';
        v_notif_message := v_actor_name || ' marked "' || v_task_title || '" as Completed.';
      elsif v_job.new_value = 'closed' then
        v_notif_title := 'Task Closed';
        v_notif_message := v_actor_name || ' closed "' || v_task_title || '".';
      else
        v_notif_title := 'Task Blocked';
        v_notif_message := v_actor_name || ' marked "' || v_task_title || '" as Blocked.';
      end if;

      for v_recipient in
        select u.id
        from public.users u
        where u.auth_id is not null
          and u.deactivated_at is null
          and u.id is distinct from v_job.actor_id
          and (
            u.role in ('executive', 'head_of_technical')
            or u.role in (
              select distinct public.task_supervisor_role(au.role)
              from public.task_assignees ta
              join public.users au on au.id = ta.user_id
              where ta.task_id = v_job.task_id
                and public.task_supervisor_role(au.role) is not null
            )
          )
      loop
        insert into public.notifications (id, user_id, title, message, sender_id, is_read, type, link_url, created_at)
        values (
          'notif-' || gen_random_uuid()::text,
          v_recipient.id,
          v_notif_title,
          v_notif_message,
          v_job.actor_id,
          false,
          'task_updated',
          'module:tasks',
          now()
        );
      end loop;

      update public.task_notification_jobs set processed_at = now() where id = v_job.id;
    exception when others then
      update public.task_notification_jobs
      set attempts = attempts + 1,
          last_error = sqlerrm,
          processed_at = case when attempts + 1 >= 5 then now() else null end
      where id = v_job.id;
      raise warning 'process_task_notification_jobs failed for job % (task_event %, task %): %', v_job.id, v_job.task_event_id, v_job.task_id, sqlerrm;
    end;
  end loop;
end;
$$;

revoke all on function public.process_task_notification_jobs() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. Schedule: every 10 seconds -- close enough to instant that nobody notices the delay, while
--    guaranteeing it never runs inside anyone's request. Idempotent unschedule+reschedule, same
--    pattern as 20270203000000_test_identity_sweep_schedule.sql, so re-running this migration
--    never creates a duplicate job.
--
--    If this project's pg_cron version rejects the '10 seconds' interval form (older pg_cron only
--    accepts standard 5-field cron syntax, whose finest grain is 1 minute), replace it with
--    '* * * * *' below and re-run just this one `select cron.schedule(...)` statement.
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from cron.job where jobname = 'process-task-notification-jobs') then
    perform cron.unschedule('process-task-notification-jobs');
  end if;
end;
$$;

select cron.schedule(
  'process-task-notification-jobs',
  '10 seconds',
  $$select public.process_task_notification_jobs();$$
);

commit;
