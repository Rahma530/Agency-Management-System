-- ============================================================================
-- Client Portal — slug-only access (no Supabase Auth account per client)
--
-- CONTEXT:
-- The existing Client Portal login (client_portal_users / email+password, see
-- 20260913100000_client_portal.sql) still works exactly as before for any client already set up
-- on it — this migration does not touch that path or remove anything.
--
-- This adds a second, parallel way in: a long random token stored on clients.portal_slug (the
-- same column added in 20260913100000_client_portal.sql as "cosmetic/bookmarking only" — it now
-- becomes the real access control for this path). Opening
-- https://kms.kesraa.com/#/client-portal/<slug> shows the client's portal with NO Supabase Auth
-- account created at all: no signup, no password, no session, no email even required. The slug
-- itself is the only credential — knowing it is equivalent to being signed in.
--
-- Every read/write below mirrors an existing portal_* function 1:1, with the only difference
-- being how the target client_id is resolved:
--   existing (authenticated session)   ->  public.portal_client_id()            (from auth.uid())
--   new (slug link, no session)        ->  public.portal_client_id_for_slug(p_slug)
-- All of these run as SECURITY DEFINER, so RLS on the underlying tables is irrelevant to them —
-- the real security boundary is each function's own fixed column list / resolved client_id, same
-- as portal_get_client() already established for the authenticated path.
--
-- SECURITY NOTE (read before relying on this):
-- A slug is a 32-hex-character token derived from gen_random_uuid() (122 bits of randomness —
-- not brute-forceable), but it is a bearer credential: whoever has the link has full read access
-- to that client's reports/briefs/comparisons/daily work, indistinguishably from the real client,
-- until the link is rotated (portal_rotate_slug) or cleared (portal_clear_slug). There is no
-- per-viewer identity, no "sign out", and no audit of who actually opened it. Rotating a link
-- invalidates every copy of the old one, for everyone, at once — there is no way to revoke just
-- one person's copy. This is a deliberate trade-off (no Auth account per client at all, as
-- decided by the owner), not an oversight — see the chat discussion that introduced this.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 0. client_portal_work_ratings.created_by must become nullable: a rating submitted through the
--    slug link has no client_portal_users row to attribute it to (there is no login at all).
-- ----------------------------------------------------------------------------
alter table public.client_portal_work_ratings alter column created_by drop not null;

-- ----------------------------------------------------------------------------
-- 1. portal_rotate_slug(client_id) — staff action: generate a fresh slug (replacing any existing
--    one, which immediately stops working for everyone holding the old link).
-- ----------------------------------------------------------------------------
create or replace function public.portal_rotate_slug(p_client_id text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_new_slug text;
begin
  if not (
    public.app_user_role() in ('executive', 'head_of_technical', 'am_team_lead')
    or (public.app_user_role() = 'am_agent' and public.client_am_agent_is_caller(p_client_id))
  ) then
    raise exception 'Not authorized to manage this client''s portal link.';
  end if;

  if not exists (select 1 from public.clients where id = p_client_id) then
    raise exception 'Client not found.';
  end if;

  -- 32 hex chars from a v4 UUID (122 bits of randomness) — same order of unguessability as a
  -- typical API secret token; collisions are not a practical concern at this table's scale.
  v_new_slug := replace(gen_random_uuid()::text, '-', '');

  update public.clients set portal_slug = v_new_slug where id = p_client_id;

  return v_new_slug;
end;
$$;

revoke all on function public.portal_rotate_slug(text) from public;
revoke all on function public.portal_rotate_slug(text) from anon;
grant execute on function public.portal_rotate_slug(text) to authenticated;

-- ----------------------------------------------------------------------------
-- 2. portal_clear_slug(client_id) — staff action: cut the link off immediately without issuing a
--    replacement (same "I need this closed right now" intent as Remove Portal Login, for this
--    access path).
-- ----------------------------------------------------------------------------
create or replace function public.portal_clear_slug(p_client_id text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not (
    public.app_user_role() in ('executive', 'head_of_technical', 'am_team_lead')
    or (public.app_user_role() = 'am_agent' and public.client_am_agent_is_caller(p_client_id))
  ) then
    raise exception 'Not authorized to manage this client''s portal link.';
  end if;

  update public.clients set portal_slug = null where id = p_client_id;
end;
$$;

revoke all on function public.portal_clear_slug(text) from public;
revoke all on function public.portal_clear_slug(text) from anon;
grant execute on function public.portal_clear_slug(text) to authenticated;

-- ----------------------------------------------------------------------------
-- 3. portal_client_id_for_slug(slug) — private helper, the slug-link analog of
--    portal_client_id(). No grant to anon/authenticated at all: only callable from inside the
--    other SECURITY DEFINER functions below (a function body runs as its owner for privilege
--    checks, including calls to other functions that owner can execute — this is intentionally
--    not directly callable by the browser, to avoid handing out a raw "does this slug exist"
--    oracle for no reason).
-- ----------------------------------------------------------------------------
create or replace function public.portal_client_id_for_slug(p_slug text)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select id from public.clients where portal_slug = p_slug;
$$;

revoke all on function public.portal_client_id_for_slug(text) from public;
revoke all on function public.portal_client_id_for_slug(text) from anon;
revoke all on function public.portal_client_id_for_slug(text) from authenticated;

-- ----------------------------------------------------------------------------
-- 4. portal_get_client_by_slug — the slug-link analog of portal_get_client(). Identical safe
--    column list; keep both in sync if that one ever changes.
-- ----------------------------------------------------------------------------
create or replace function public.portal_get_client_by_slug(p_slug text)
returns table (
  id text,
  name text,
  sector text,
  industry text,
  company text,
  client_contact_name text,
  phone_number text,
  website_or_social_link text,
  services text[],
  other_services text[],
  portal_slug text,
  start_date date,
  design_drive_link text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    c.id,
    c.name,
    c.sector,
    c.industry,
    c.company,
    c.client_contact_name,
    c.phone_number,
    c.website_or_social_link,
    c.services,
    c.other_services,
    c.portal_slug,
    c.start_date,
    c.design_drive_link
  from public.clients c
  where c.portal_slug = p_slug;
$$;

revoke all on function public.portal_get_client_by_slug(text) from public;
grant execute on function public.portal_get_client_by_slug(text) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. portal_get_am_agent_name_by_slug — the slug-link analog of portal_am_agent_name().
-- ----------------------------------------------------------------------------
create or replace function public.portal_get_am_agent_name_by_slug(p_slug text)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select u.name
  from public.clients c
  join public.users u on u.id = c.am_agent_id
  where c.portal_slug = p_slug;
$$;

revoke all on function public.portal_get_am_agent_name_by_slug(text) from public;
grant execute on function public.portal_get_am_agent_name_by_slug(text) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. portal_get_briefs_by_slug — the slug-link analog of briefs_select_portal_rls.
-- ----------------------------------------------------------------------------
create or replace function public.portal_get_briefs_by_slug(p_slug text)
returns setof public.briefs
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select b.*
  from public.briefs b
  join public.clients c on c.id = b.client_id
  where c.portal_slug = p_slug;
$$;

revoke all on function public.portal_get_briefs_by_slug(text) from public;
grant execute on function public.portal_get_briefs_by_slug(text) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 7. portal_get_comparisons_by_slug — the slug-link analog of client_comparisons_select_portal_rls.
-- ----------------------------------------------------------------------------
create or replace function public.portal_get_comparisons_by_slug(p_slug text)
returns setof public.client_comparisons
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select cc.*
  from public.client_comparisons cc
  join public.clients c on c.id = cc.client_id
  where c.portal_slug = p_slug
  order by cc.created_at desc;
$$;

revoke all on function public.portal_get_comparisons_by_slug(text) from public;
grant execute on function public.portal_get_comparisons_by_slug(text) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 8. portal_get_reports_by_slug — the slug-link analog of reports_select_portal_rls, with the
--    same status/archived filter ClientPortalView.tsx already applies client-side for the
--    authenticated path (type='client', status='final', archived_at is null) — enforced here in
--    SQL instead, since there is no RLS layer backing this path at all.
-- ----------------------------------------------------------------------------
create or replace function public.portal_get_reports_by_slug(p_slug text)
returns setof public.reports
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select r.*
  from public.reports r
  join public.clients c on c.id = r.client_id
  where c.portal_slug = p_slug
    and r.type = 'client'
    and r.status = 'final'
    and r.archived_at is null;
$$;

revoke all on function public.portal_get_reports_by_slug(text) from public;
grant execute on function public.portal_get_reports_by_slug(text) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 9. portal_get_brief_field_schemas — brief_field_schemas is global, non-sensitive form-field
--    metadata (not client-scoped at all), currently only readable `to authenticated`. The
--    anonymous slug session has no authenticated role, so it needs its own read path too — no
--    slug parameter needed since this table has no per-client data in it.
-- ----------------------------------------------------------------------------
create or replace function public.portal_get_brief_field_schemas()
returns setof public.brief_field_schemas
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select * from public.brief_field_schemas;
$$;

revoke all on function public.portal_get_brief_field_schemas() from public;
grant execute on function public.portal_get_brief_field_schemas() to anon;

-- ----------------------------------------------------------------------------
-- 10. portal_get_daily_work_by_slug — the slug-link analog of portal_get_daily_work(), identical
--     department-resolution logic (see 20270129000000_client_portal_daily_work.sql's header
--     comment for why it's built this way).
-- ----------------------------------------------------------------------------
create or replace function public.portal_get_daily_work_by_slug(p_slug text, p_from date default null, p_to date default null)
returns table (
  log_id text,
  work_date date,
  summary_text text,
  department_id text,
  department_label text,
  task_id text,
  task_title text,
  rating smallint,
  rating_comment text
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_client_id text := public.portal_client_id_for_slug(p_slug);
begin
  if v_client_id is null then
    return;
  end if;

  return query
  select
    dl.id,
    dl.date,
    dl.summary_text,
    d.id,
    d.label,
    t.task_id,
    t.title,
    r.rating,
    r.comment
  from public.daily_logs dl
  left join lateral (
    select tt.id as task_id, tt.title, tt.team
    from unnest(dl.linked_task_ids) with ordinality as lt(task_id, ord)
    join public.tasks tt on tt.id = lt.task_id
    order by lt.ord
    limit 1
  ) t on true
  left join public.users u on u.id = dl.user_id
  left join public.department_member_teams dmt on dmt.team_value = coalesce(t.team, u.team)
  left join public.departments d on d.id = dmt.department_id and d.is_active
  left join public.client_portal_work_ratings r
    on r.client_id = v_client_id and r.department_id = d.id and r.work_date = dl.date
  where dl.client_id = v_client_id
    and (p_from is null or dl.date >= p_from)
    and (p_to is null or dl.date <= p_to)
  order by dl.date desc, dl.id desc;
end;
$$;

revoke all on function public.portal_get_daily_work_by_slug(text, date, date) from public;
grant execute on function public.portal_get_daily_work_by_slug(text, date, date) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 11. portal_submit_work_rating_by_slug — the slug-link analog of portal_submit_work_rating().
--     created_by is always null here (no client_portal_users row exists for this path) — see
--     step 0 above for the column nullability change this relies on.
-- ----------------------------------------------------------------------------
create or replace function public.portal_submit_work_rating_by_slug(
  p_slug text,
  p_department_id text,
  p_work_date date,
  p_rating smallint,
  p_comment text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client_id text := public.portal_client_id_for_slug(p_slug);
begin
  if v_client_id is null then
    raise exception 'Invalid or expired portal link.';
  end if;

  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'Rating must be between 1 and 5.';
  end if;

  if not exists (select 1 from public.departments where id = p_department_id) then
    raise exception 'Unknown department.';
  end if;

  insert into public.client_portal_work_ratings
    (id, client_id, department_id, work_date, rating, comment, created_by)
  values
    (gen_random_uuid()::text, v_client_id, p_department_id, p_work_date, p_rating, p_comment, null)
  on conflict (client_id, department_id, work_date)
  do update set rating = excluded.rating, comment = excluded.comment, updated_at = now();
end;
$$;

revoke all on function public.portal_submit_work_rating_by_slug(text, text, date, smallint, text) from public;
grant execute on function public.portal_submit_work_rating_by_slug(text, text, date, smallint, text) to anon, authenticated;

commit;
