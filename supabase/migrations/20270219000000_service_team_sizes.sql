-- Owner request (2026-12-03, same day "Moderation" was promoted to a real ServiceType): make each
-- service's Team Size weight (renewalTeamSizes.ts's SERVICE_HEADCOUNT, which drives the "number
-- of employees handling this client" column on the AM Renewal page) editable from the System UI
-- instead of hardcoded in code -- same motive as the Upsell catalog becoming UI-managed earlier
-- today (20270217000000_upsell_service_catalog.sql): avoid a code change/deploy every time this
-- number needs to move.
--
-- One row per ServiceType, holding how many extra employees that service adds ON TOP OF the base
-- 4 ("أساسيين"). BASE_HEADCOUNT itself stays a constant in code -- not asked to be editable, and
-- every client carries it unconditionally regardless of which services they have. Seeded with
-- today's exact hardcoded numbers (owner-confirmed 2026-12-01/02/03) so nothing changes for any
-- existing client the moment this migration runs -- only an explicit edit from the new UI control
-- changes a number from here on.
begin;

create table public.service_team_sizes (
  service_type text primary key,
  headcount integer not null default 0 check (headcount >= 0),
  updated_by text references public.users (id),
  updated_at timestamptz not null default now()
);

insert into public.service_team_sizes (service_type, headcount) values
  ('seo', 5),
  ('social_media', 4),
  ('media_buying', 4),
  ('interface', 2),
  ('creation', 2),
  ('branding', 0),
  ('graphic_design', 0),
  ('moderation', 0);

alter table public.service_team_sizes enable row level security;

-- Same visibility as the Team Size column itself: every role that can see the AM Renewal page
-- (am_agent included) can read these numbers, since the column renders for everyone there --
-- only EDITING is restricted below.
create policy "service_team_sizes_select_rls" on public.service_team_sizes
for select to authenticated
using ((select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead', 'am_agent'));

grant select on public.service_team_sizes to authenticated;

-- Write access kept to executive/head_of_technical/am_team_lead -- the owner's own choice for
-- this control, matching exactly the roles that already manage Team Performance (employee/overall
-- renewal targets) on this same page, and the same roles allowed to remove an Upsell catalog
-- option. No raw UPDATE grant to `authenticated` -- RPC-gated, same convention as every other
-- write path in this schema (record_client_upsell, set_client_status,
-- add_upsell_service_option/delete_upsell_service_option, etc.).
create or replace function public.set_service_team_size(p_service_type text, p_headcount int)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_role text := public.app_user_role();
begin
  if auth.uid() is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to edit Team Size settings.';
  end if;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead') then
    raise exception 'You do not have permission to edit Team Size settings.';
  end if;

  if p_headcount is null or p_headcount < 0 then
    raise exception 'Team Size must be 0 or more.';
  end if;

  insert into public.service_team_sizes (service_type, headcount, updated_by, updated_at)
  values (btrim(coalesce(p_service_type, '')), p_headcount, public.app_user_id(), now())
  on conflict (service_type) do update
    set headcount = excluded.headcount,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;
end;
$$;

revoke all on function public.set_service_team_size(text, int) from public, anon;
grant execute on function public.set_service_team_size(text, int) to authenticated;

commit;
