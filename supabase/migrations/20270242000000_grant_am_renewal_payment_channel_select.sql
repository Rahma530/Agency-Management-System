-- HOTFIX (2026-12-05): clients, and every screen that depends on it (Achievements, Due,
-- Renewal, New Client, Upsell tabs, Client Onboarding, and anything that derives a client-id
-- list from `clients` and uses it to filter other tables, e.g. tasks/campaigns/insights scoped
-- to an agent's clients), started returning nothing — confirmed via the browser network tab as
-- `clients?select=...am_renewal_registration_payment_channel... → 403`.
--
-- Root cause: 20261030500000_protect_client_access_columns.sql (the same migration whose closing
-- comment is quoted in NON_SENSITIVE_CLIENT_COLUMNS's own warning, and the exact same mistake as
-- the design_drive_link incident fixed by 20270112000000) replaced the old blanket
-- `grant select on public.clients to authenticated` with an explicit, named column-level grant.
-- `am_renewal_registration_payment_channel` was added to the `clients` table and to the
-- frontend's NON_SENSITIVE_CLIENT_COLUMNS allowlist by 20270240000000, but was never added to
-- that column-level grant list — so Postgres denies `authenticated` permission to read it at
-- all, and since PostgREST resolves one `select(col1,col2,...)` as a single query, a 403 on any
-- one requested column fails the WHOLE query, not just that column. That is why the previous
-- idempotent re-run (20270241000000) didn't help: the column and its CHECK constraint were
-- already correctly in place — only the GRANT was missing.
--
-- am_renewal_registration_payment_channel is not one of the 10 sensitive "Client Access"
-- columns — it's an ordinary, non-sensitive field (same category as design_drive_link and the
-- other already-granted columns), so this simply adds it to that same grant.

begin;

grant select (am_renewal_registration_payment_channel) on public.clients to authenticated;

commit;
