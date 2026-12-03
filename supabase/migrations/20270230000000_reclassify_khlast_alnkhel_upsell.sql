-- Owner's 2026-12-03 confirmation: khlast-alnkhel's existing client_renewal_payments row (the one
-- flagged by the earlier orphan-payments diagnostic — a single sequence=1 payment with no
-- matching confirmed client_renewal_events row, renewal_history_count null) was actually an
-- Upsell, logged through the old "Renewal" flow before client_upsell_events existed (there was no
-- dedicated Upsell history table back then, so it had nowhere else to go). This migrates that row
-- into client_upsell_events — its correct home — and removes it from client_renewal_payments, so
-- it stops being counted as a confirmed renewal (Achievements) while it was never one, and shows
-- correctly under the Upsell tab instead. Team Performance's own total is unaffected either way,
-- since it already sums both tables unconditionally — this only fixes WHICH tab/history it lives
-- under.
--
-- Depends on 20270229000000_client_upsell_events.sql having already been run (client_upsell_events
-- must exist) — run this one AFTER it.
--
-- Best-effort numbers, since the old flow kept no history of what was actually added: added_value
-- is the orphan payment's amount_paid, new_renewal_value is the client's current contract_value,
-- and previous_renewal_value is derived as contract_value - amount_paid. services_added/
-- other_services_added are left empty since the old flow never recorded which service this was
-- for — tell me the service if you want it filled in and I'll adjust it afterward with a one-line
-- update.

begin;

insert into public.client_upsell_events (
  id, client_id, services_added, other_services_added,
  previous_renewal_value, new_renewal_value, added_value, recorded_by, created_at
)
select
  gen_random_uuid()::text,
  p.client_id,
  array[]::text[],
  array[]::text[],
  c.contract_value - p.amount_paid,
  c.contract_value,
  p.amount_paid,
  p.recorded_by,
  p.created_at
from public.client_renewal_payments p
join public.clients c on c.id = p.client_id
where p.client_id = 'cl-7466'
  and not exists (
    select 1 from public.client_renewal_events e
    where e.client_id = p.client_id and e.renewal_sequence = p.renewal_sequence
  );

delete from public.client_renewal_payments p
where p.client_id = 'cl-7466'
  and not exists (
    select 1 from public.client_renewal_events e
    where e.client_id = p.client_id and e.renewal_sequence = p.renewal_sequence
  );

commit;
