-- Owner's 2026-12-02 request: 3 new "Paid To" channels for Record Payment on the AM Renewal
-- screen, alongside the original 5 from 20270113000000_client_renewal_payments.sql:
--   حساب بنكي مصري (Egyptian bank account) — reuses the EXISTING 'masry' value; only its display
--     label changed (ClientRenewalsPage.tsx's PAYMENT_CHANNEL_LABELS), so no existing
--     client_renewal_payments row needs touching here.
--   حساب المشرق (Al Mashreq account)   — new value 'al_mashreq'
--   ويسترن (Western Union)            — new value 'western_union'
--   حساب سعودي (Saudi account)         — new value 'saudi_bank'
-- 'mahdy'/'tabby'/'tamara'/'kesra' are unchanged. This only widens the CHECK constraint to allow
-- the 3 new values going forward — it does not rewrite or reorder anything already stored.

begin;

alter table public.client_renewal_payments drop constraint if exists client_renewal_payments_payment_channel_check;

alter table public.client_renewal_payments
  add constraint client_renewal_payments_payment_channel_check
  check (payment_channel in ('mahdy', 'masry', 'tabby', 'tamara', 'kesra', 'al_mashreq', 'western_union', 'saudi_bank'));

commit;
