-- khlast-alnkhel (cl-7466) was confirmed by the owner to be an Upsell, not a renewal.
-- Migration 20270230 tried to fix this by moving any "orphan" payment (a payment
-- with no matching confirmed renewal event) into client_upsell_events.
-- It silently did nothing for cl-7466 because a confirmed renewal event
-- (id 6970d028-7882-4414-8552-6104cbb422b3) was manually created for this client
-- on 2026-12-03, AFTER the original orphan diagnosis and BEFORE this migration ran.
-- So the payment was no longer "orphan" by the time 20270230 ran, and it skipped it.
--
-- This migration targets this exact client/payment/event by id directly, regardless
-- of whether a matching event exists, and:
--   1) deletes the wrongly-created confirmed renewal event
--   2) moves the payment into client_upsell_events
--   3) deletes the payment from client_renewal_payments
--   4) recalculates renewal_history_count from what's actually left in client_renewal_events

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
where p.id = 'bc1136c3-5bcb-4444-a7ca-90e8a52bc1fb';

delete from public.client_renewal_payments
where id = 'bc1136c3-5bcb-4444-a7ca-90e8a52bc1fb';

delete from public.client_renewal_events
where id = '6970d028-7882-4414-8552-6104cbb422b3';

update public.clients
set renewal_history_count = coalesce(
  (select max(renewal_sequence) from public.client_renewal_events where client_id = 'cl-7466'),
  0
)
where id = 'cl-7466';

commit;
