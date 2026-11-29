-- Enables Supabase Realtime (postgres_changes) on public.client_renewal_events.
--
-- Found during a frontend review investigating "Realtime isn't behaving as it should": App.tsx's
-- useConsolidatedRealtimeSync entries list (the single 'app_sync_all' channel) subscribes to
-- client_renewal_events (Client Renewals page renewal-history timeline) alongside ~36 other
-- tables, but this one table was never actually added to the supabase_realtime publication in any
-- prior migration (20261217000000_screens_realtime_batch2.sql and
-- 20261218000000_screens_realtime_batch3.sql — the two migrations that enabled the rest of that
-- entries list — both omit it; confirmed by diffing the full entries list in App.tsx against
-- every `alter publication supabase_realtime add table` statement across every migration, static
-- and dynamic). Since Postgres never emits a WAL change event for a table that isn't in the
-- publication, this subscription silently never fires — changes to client_renewal_events only
-- ever reach an open tab via that hook's own polling fallback (20s baseline, backing off to 5
-- minutes while the channel stays unsubscribed), never instantly like every other screen.
--
-- Same idempotent pattern as the batch2/batch3 migrations: skip if already present (e.g. if this
-- was already added by hand in the SQL Editor).

begin;

do $migration$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'client_renewal_events'
  ) then
    execute 'alter publication supabase_realtime add table public.client_renewal_events';
  end if;
end
$migration$;

commit;
