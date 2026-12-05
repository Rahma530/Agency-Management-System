-- Owner's 2026-12-05 report: cherieavenue (cl-9021) shows 5 "renewals" in its Full Details view,
-- but only #5 is real — #1 through #4 were created by mistake (confirmed by the owner directly).
--
-- Diagnostic she ran confirms this precisely: all 5 client_renewal_events rows were created
-- within under 3 hours of each other on 2026-12-03, by the same user, all sharing the exact same
-- actual_renewal_date (2026-12-03) — the unmistakable fingerprint of repeated/test confirmations,
-- same root-cause shape as khlast-alnkhel's earlier fix. Only renewal_sequence 5 has a matching
-- client_renewal_payments row (the one with a real transfer screenshot + contract attached);
-- sequences 1-4 are orphan events with no payment behind them at all.
--
-- This migration, targeting the exact IDs from that diagnostic (never a general "find orphans"
-- condition, same discipline as the khlast-alnkhel fix):
--   - deletes the 4 mistaken events (sequences 1-4)
--   - renumbers the one real renewal (event + its payment) from sequence 5 down to 1, since it's
--     actually the client's first and only confirmed renewal
--   - recomputes clients.renewal_history_count for cl-9021 to match

begin;

delete from public.client_renewal_events
where id in (
  'bd99a280-8da7-4362-b497-cc5618de439c', -- sequence 1
  '6b4c67ed-4b36-47ea-a0cd-031bae757d0b', -- sequence 2
  'a408ac09-46f5-48ef-89d4-9cf90a56c0e3', -- sequence 3
  '50effd00-f768-4a29-9610-45a6e2267059'  -- sequence 4
);

update public.client_renewal_events
set renewal_sequence = 1
where id = 'e351ba78-f3a4-4b5a-bfd9-89232671ba89' and renewal_sequence = 5;

update public.client_renewal_payments
set renewal_sequence = 1
where id = '8e26b8a1-fac8-4dd0-9b40-c07645803fe3' and renewal_sequence = 5;

update public.clients
set renewal_history_count = coalesce(
  (select max(renewal_sequence) from public.client_renewal_events where client_id = 'cl-9021'),
  0
)
where id = 'cl-9021';

commit;
