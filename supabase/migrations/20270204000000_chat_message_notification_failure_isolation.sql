-- Follow-up fix to 20270131000000_assignee_notification_failure_isolation.sql.
--
-- That migration fixed public.set_task_assignees(): a notification insert bundled into the SAME
-- transaction as a "real" operation, with no exception handling, meant any failure of the
-- notification (e.g. a notifications_insert_rls violation) silently rolled back the real
-- operation too — reported symptom: "the task assignment didn't stick".
--
-- public.notify_new_chat_message() (supabase/migrations/20261004100000_chat_message_notification_trigger.sql)
-- has the IDENTICAL bug shape, confirmed by reading its live body: it is an AFTER INSERT trigger
-- on public.chat_messages, and its notifications insert has no exception handling around it. In
-- Postgres, an AFTER ROW trigger runs inside the same transaction as the statement that fired it
-- (here, the chat message insert) unless the trigger wraps its own work in a sub-transaction. So
-- if this notification insert ever fails for any reason, the entire insert into chat_messages is
-- rolled back with it — the practical symptom would be "my message didn't send", with a higher
-- blast radius than the task-assignee bug since it fires on every single chat message, not only
-- on task assignment.
--
-- This migration changes nothing about who gets notified, when, or what the message says — it
-- only isolates the notification insert in its own exception-handling sub-block (an implicit
-- savepoint in plpgsql), exactly mirroring the pattern already used in
-- notify_key_task_status_changes() and the just-fixed set_task_assignees(). A failure in the
-- notification insert is now caught, logged as a warning, and swallowed — it can never again take
-- down the chat message it was meant to announce.

begin;

create or replace function public.notify_new_chat_message()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  sender_name text;
begin
  select name into sender_name from public.users where id = new.sender_id;

  -- THE FIX: the insert below is now isolated in its own exception-handling sub-block, so a
  -- failure here (e.g. an RLS check violation) is caught, logged as a warning, and swallowed —
  -- it can never again roll back the chat_messages insert that this trigger fires on.
  begin
    insert into public.notifications (id, user_id, title, message, sender_id, is_read, type, link_url, created_at)
    values (
      'notif-chat-' || new.id,
      new.receiver_id,
      'New message from ' || coalesce(sender_name, 'a colleague'),
      left(new.content, 140),
      new.sender_id,
      false,
      'general',
      'chat:' || new.sender_id,
      new.created_at
    );
  exception when others then
    raise warning 'notify_new_chat_message: notification insert failed for chat message % (message still sent): %',
      new.id, sqlerrm;
  end;

  return new;
end;
$$;

commit;
