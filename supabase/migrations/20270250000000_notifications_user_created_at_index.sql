-- Composite index to support the bounded, ordered notifications fetch added in
-- src/App.tsx's refreshNotifications (`.eq('user_id', ...).order('created_at', {ascending:false}).
-- limit(200)`), part of the 2026-12-12 CPU-overload audit.
--
-- Before: idx_notifications_user_id (user_id) alone lets Postgres find a user's rows quickly, but
-- still has to sort ALL of them by created_at to satisfy the ORDER BY -- for a long-tenured
-- employee with a large notification history, that per-call sort cost was unbounded and ran on
-- every single realtime 'notifications' change company-wide (no row filter on that subscription),
-- for every connected tab. The new LIMIT bounds how much is returned, but this index lets Postgres
-- walk the rows already in the right order and stop at 200 -- no sort step at all.
--
-- Idempotent (create index if not exists). No rollback needed beyond `drop index` -- purely
-- additive, changes no behavior, only how cheaply the existing query plan can satisfy it.

begin;

create index if not exists idx_notifications_user_id_created_at
  on public.notifications (user_id, created_at desc);

commit;
