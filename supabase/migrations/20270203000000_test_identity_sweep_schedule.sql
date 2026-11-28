-- Phase 2 (part 2) of the Testing Portal work: schedules the test-identity-service Edge
-- Function's 'sweep' action to run automatically once a day. Until now 'sweep' existed in code
-- (see supabase/functions/test-identity-service/index.ts) but nothing ever called it -- the only
-- real close path was the manual "Close Session Now" button. This migration is only the safety
-- net: it catches a session the requester forgot to close, 24h after it was created (expires_at).
-- It changes nothing about the normal, immediate, manual close flow.
--
-- pg_cron / pg_net have never been used anywhere in this project before (confirmed: only a
-- dangling, never-executed comment in 20260915100000_platform_connections.sql). Both are
-- Supabase-provided extensions and are safe to enable from the SQL Editor.
--
-- The X-Sweep-Secret header value is deliberately NOT hardcoded anywhere in this file (this file
-- is committed to git, and a secret hardcoded here would sit in the repo's history forever, even
-- if later rotated) -- it is pulled at call time from Supabase Vault instead, by name. Before
-- running this migration, store the secret in Vault once (this one statement is NOT part of this
-- migration file and should be run by hand, on its own, in the SQL Editor -- see the separate
-- message with the exact value to paste):
--   select vault.create_secret('<the TEST_IDENTITY_SWEEP_SECRET value>', 'test_identity_sweep_secret');
-- If the Edge Function's secret is ever rotated later, update the Vault copy instead
-- (select vault.update_secret(id, '<new value>') where name = 'test_identity_sweep_secret',
-- or delete and recreate it) -- nothing in this migration needs to change.

create extension if not exists pg_cron with schema extensions;
create extension if not exists pg_net with schema extensions;
create extension if not exists supabase_vault with schema vault;

begin;

-- Idempotent: safe to run this migration more than once (e.g. if re-applied) without creating
-- duplicate scheduled jobs.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'test-identity-sweep') then
    perform cron.unschedule('test-identity-sweep');
  end if;
end;
$$;

select cron.schedule(
  'test-identity-sweep',
  '0 3 * * *', -- once a day, 03:00 UTC -- sessions are only ever swept after their 24h expires_at anyway
  $$
  select net.http_post(
    url := 'https://goxbgyjdgmvtjyaylgdu.supabase.co/functions/v1/test-identity-service',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Sweep-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'test_identity_sweep_secret')
    ),
    body := jsonb_build_object('action', 'sweep')
  );
  $$
);

commit;