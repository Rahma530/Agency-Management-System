-- 2026-12-05: the previous migration (20270240000000) errored when re-run with
-- "column \"payment_channel\" of relation \"client_upsell_events\" already exists" — meaning
-- that migration (or at least its first statement) had already been applied at some earlier
-- point, so a plain ADD COLUMN / ADD CONSTRAINT is not safe to run twice. This migration does
-- the exact same two column + constraint additions, but guarded so it is safe to run no matter
-- which parts of 20270240000000 already succeeded: ADD COLUMN IF NOT EXISTS for the columns, and
-- a DO block that only adds each CHECK constraint if it doesn't already exist. The
-- record_client_upsell / update_client_upsell_event function drop+recreate from 20270240000000
-- was already idempotent (DROP FUNCTION IF EXISTS before CREATE) and does not need repeating
-- here — but it's harmless to run 20270240000000's function section again if you want to be sure
-- both functions are on the 7-argument (with payment_channel) signature.
--
-- Run this whole file. It will not error whether the columns/constraints already exist or not,
-- and it will leave the database in the exact same end state either way.

begin;

alter table public.client_upsell_events
  add column if not exists payment_channel text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'client_upsell_events_payment_channel_check'
  ) then
    alter table public.client_upsell_events
      add constraint client_upsell_events_payment_channel_check
      check (payment_channel is null or payment_channel in (
        'mahdy', 'masry', 'tabby', 'tamara', 'kesra', 'al_mashreq', 'western_union', 'saudi_bank'
      ));
  end if;
end $$;

alter table public.clients
  add column if not exists am_renewal_registration_payment_channel text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'clients_am_renewal_registration_payment_channel_check'
  ) then
    alter table public.clients
      add constraint clients_am_renewal_registration_payment_channel_check
      check (am_renewal_registration_payment_channel is null or am_renewal_registration_payment_channel in (
        'mahdy', 'masry', 'tabby', 'tamara', 'kesra', 'al_mashreq', 'western_union', 'saudi_bank'
      ));
  end if;
end $$;

commit;
