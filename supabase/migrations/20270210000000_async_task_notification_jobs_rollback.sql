-- Rollback for 20270210000000_async_task_notification_jobs.sql.
--
-- Restores notify_key_task_status_changes() to its previous, synchronous, inline-fan-out
-- behavior (byte-for-byte the version from 20261118000000_key_task_notifications_team_feed.sql),
-- unschedules the cron job, and drops the queue infrastructure. Does NOT drop the pg_cron
-- extension itself -- 20270203000000_test_identity_sweep_schedule.sql's job depends on it too.

begin;

select cron.unschedule('process-task-notification-jobs')
where exists (select 1 from cron.job where jobname = 'process-task-notification-jobs');

drop function if exists public.process_task_notification_jobs();

create or replace function public.notify_key_task_status_changes()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_task_title text;
  v_actor_name text;
  v_is_revision boolean;
  v_status_label text;
  v_notif_title text;
  v_notif_message text;
  v_recipient record;
begin
  v_is_revision := new.old_value in ('in_review', 'completed', 'closed') and new.new_value in ('todo', 'in_progress');
  if not (new.new_value in ('in_review', 'completed', 'closed', 'blocked') or v_is_revision) then
    return new;
  end if;

  select title into v_task_title from public.tasks where id = new.task_id;
  if v_task_title is null then
    return new;
  end if;

  v_actor_name := coalesce((select name from public.users where id = new.actor_id), 'System');

  v_status_label := case new.new_value
    when 'todo' then 'To Do'
    when 'in_progress' then 'In Progress'
    when 'in_review' then 'In Review'
    when 'completed' then 'Completed'
    when 'blocked' then 'Blocked'
    when 'closed' then 'Closed'
    else new.new_value
  end;

  if v_is_revision then
    v_notif_title := 'Task Sent Back for Revision';
    v_notif_message := v_actor_name || ' sent "' || v_task_title || '" back for revision (now ' || v_status_label || ').';
  elsif new.new_value = 'in_review' then
    v_notif_title := 'Task Ready for Review';
    v_notif_message := v_actor_name || ' moved "' || v_task_title || '" to In Review.';
  elsif new.new_value = 'completed' then
    v_notif_title := 'Task Completed';
    v_notif_message := v_actor_name || ' marked "' || v_task_title || '" as Completed.';
  elsif new.new_value = 'closed' then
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
      and u.id is distinct from new.actor_id
      and (
        u.role in ('executive', 'head_of_technical')
        or u.role in (
          select distinct public.task_supervisor_role(au.role)
          from public.task_assignees ta
          join public.users au on au.id = ta.user_id
          where ta.task_id = new.task_id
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
      new.actor_id,
      false,
      'task_updated',
      'module:tasks',
      now()
    );
  end loop;

  return new;
exception when others then
  raise warning 'notify_key_task_status_changes failed for task_event % (task %): %', new.id, new.task_id, sqlerrm;
  return new;
end;
$$;

revoke all on function public.notify_key_task_status_changes() from public, anon, authenticated;

drop table if exists public.task_notification_jobs;

commit;
