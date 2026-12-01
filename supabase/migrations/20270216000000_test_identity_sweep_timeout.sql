-- Root cause of "test identity rows never get swept" confirmed via net._http_response (owner ran
-- it directly, 2026-12-01): the daily cron's net.http_post call to test-identity-service timed
-- out every single time it ran (29/30 Nov, 1 Dec) -- `timed_out = true`, error_msg "Timeout of
-- 5000 ms reached" -- despite DNS + TCP/SSL handshake together taking under 160ms, meaning the
-- connection itself was fine and the Edge Function simply hadn't finished within net.http_post's
-- default 5-second budget. cron.job_run_details still showed "succeeded / 1 row" every time,
-- because that only reflects the SQL statement (queuing the async request) completing, not the
-- HTTP response -- this is why the problem looked invisible from cron.job_run_details alone.
--
-- Two independent fixes, both needed:
--   1. (this migration) net.http_post's own timeout_milliseconds is now explicit and generous
--      (60s) instead of relying on pg_net's 5s default -- a scheduled background sweep has no
--      human waiting on the response, so there is no reason to cut it off quickly.
--   2. (supabase/functions/test-identity-service/index.ts, same date) the sweep handler itself
--      used to close backlogged sessions one at a time in a sequential for-loop; switched to
--      Promise.all so the total time no longer grows linearly with how many sessions piled up
--      while the cron kept silently timing out. Needs `supabase functions deploy
--      test-identity-service` run by hand -- Edge Function deploys are not part of the frontend
--      FTP pipeline.
--
-- Idempotent, same as the original schedule (20270203000000): safe to run more than once.
begin;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'test-identity-sweep') then
    perform cron.unschedule('test-identity-sweep');
  end if;
end;
$$;

select cron.schedule(
  'test-identity-sweep',
  '0 3 * * *', -- unchanged: once a day, 03:00 UTC
  $$
  select net.http_post(
    url := 'https://goxbgyjdgmvtjyaylgdu.supabase.co/functions/v1/test-identity-service',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Sweep-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'test_identity_sweep_secret')
    ),
    body := jsonb_build_object('action', 'sweep'),
    timeout_milliseconds := 60000
  );
  $$
);

commit;
