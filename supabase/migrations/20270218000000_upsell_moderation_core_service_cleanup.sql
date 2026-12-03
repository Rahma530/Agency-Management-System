-- Owner decision (2026-12-03, same day as 20270217000000_upsell_service_catalog.sql): after
-- seeing Moderation live only inside the Upsell popover's separate "custom" catalog, the owner
-- asked for it to be promoted into a real, first-class ServiceType instead (src/types/
-- database.ts), same treatment as 'branding' -- appears in Registration/Edit/Upsell alike, adds
-- +0 to Team Size (renewalTeamSizes.ts has no entry for it, same as 'branding'/'graphic_design').
--
-- This DB already has the "Moderation" row seeded into upsell_service_options by the previous
-- migration (run before this decision). Now that Moderation lives in the real ServiceType set,
-- leaving that row in place would make it show up TWICE in the Upsell "Add Service" dropdown --
-- once as a normal built-in option, once as a "custom" catalog pick. This migration removes it.
--
-- The catalog itself (upsell_service_options, add/delete RPCs) is untouched and still fully
-- usable for any future Upsell-only label that isn't promoted into ServiceType.
begin;

delete from public.upsell_service_options where lower(btrim(label)) = 'moderation';

commit;
