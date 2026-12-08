-- Owner's 2026-12-08 request: she needs to be able to Unassign a specialist (seo/media_buying/
-- social_media) from a client WITHOUT being forced to pick a replacement agent at the same
-- moment — e.g. to free up their capacity first, review everyone's load, then assign someone new
-- separately. public.assignments currently has no DELETE path at all: no DELETE grant to
-- `authenticated` (20260928100000_canonical_schema_v4.sql only ever granted select/insert/update)
-- and no DELETE RLS policy has ever existed for this table — confirmed by searching every prior
-- migration. This isn't something that silently broke; the capability was simply never built.
--
-- Grants DELETE and adds an "assignments_delete_rls" policy with the exact same scope as the
-- current "assignments_update_rls" policy (20261124000000_ai_engineer_deprivilege.sql) — the same
-- people who can reassign a row (executive/head_of_technical for any service; each department's
-- own team lead for their own service_type; an agent for their own row) can now also clear it
-- entirely, rather than only ever overwrite agent_id with someone else's id.

begin;

grant delete on public.assignments to authenticated;

drop policy if exists "assignments_delete_rls" on public.assignments;
create policy "assignments_delete_rls" on public.assignments
for delete to authenticated
using (
  public.app_user_role() in ('executive', 'head_of_technical')
  or (public.app_user_role() = 'seo_team_lead' and service_type = 'seo')
  or (public.app_user_role() = 'media_buying_team_lead' and service_type = 'media_buying')
  or (public.app_user_role() = 'social_media_team_lead' and service_type = 'social_media')
  or (public.app_user_role() = 'seo_agent' and service_type = 'seo' and agent_id = public.app_user_id())
  or (public.app_user_role() = 'media_buying_agent' and service_type = 'media_buying' and agent_id = public.app_user_id())
  or (public.app_user_role() = 'social_media_agent' and service_type = 'social_media' and agent_id = public.app_user_id())
);

commit;
