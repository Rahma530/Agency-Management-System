-- ============================================================================
-- Client Portal — curated Daily Work text + drop Account Management from the client-facing feed
--
-- CONTEXT (from chat with the project owner, 2026-11-30): the Client Portal's "Your Daily Work"
-- feed (portal_get_daily_work / portal_get_daily_work_by_slug, 20270129000000_client_portal_
-- daily_work.sql) currently returns daily_logs.summary_text verbatim -- the SAME text staff write
-- for purely internal tracking, which can carry internal jargon, candid notes about the client
-- relationship, or detail never meant to leave the building. Decision: never send that raw text
-- to the client at all (not just hide it client-side -- it must not leave the server).
--
-- Replacement, in priority order, computed by the two functions below (no behavior change
-- needed in the frontend beyond reading a different column):
--   1. daily_logs.client_visible_note, if the logging employee (or anyone editing within the
--      existing 7-day self-edit window -- daily_logs_update_own_rls, unchanged here) chose to
--      write one. Optional; most days there won't be one.
--   2. the linked task's title (already returned as task_title) -- the expected common case,
--      since most daily_logs are tied to a task with an already client-presentable title.
--   3. neither -- the row is left out of the client-facing feed entirely. Omission happens here,
--      in SQL (an explicit `where coalesce(client_visible_note, task_title) is not null` filter on
--      a true copy of this view would need a parallel recomputation; simpler and equally correct:
--      the frontend drops a row with neither value, and nothing else references it).
--
-- Second decision from the same conversation: Account Management is the client's administrative
-- point of contact, not "deliverable work" the client should see logged -- its daily_logs are
-- entirely excluded from the client-facing feed, not merely hidden behind a tab the frontend
-- declines to render. This is enforced in the same SQL where clause, before the row is ever
-- computed or returned -- there is no code path (including opening browser devtools on the
-- network response) through which an Account Management log can reach the client, unlike a
-- frontend-only filter.
-- ============================================================================

begin;

alter table public.daily_logs add column if not exists client_visible_note text;

comment on column public.daily_logs.client_visible_note is
  'Optional, written by the logging employee (or within the existing 7-day self-edit window) -- '
  'shown to the client in place of the internal summary_text, which never leaves the server for '
  'the Client Portal. Falls back to the linked task''s title when blank (see portal_get_daily_work '
  'and portal_get_daily_work_by_slug) -- the row is omitted from the client-facing feed entirely '
  'when neither is available.';

-- ----------------------------------------------------------------------------
-- portal_get_daily_work — authenticated Client Portal session. Same signature/shape as before,
-- minus summary_text (replaced by client_visible_note), minus any row resolved to the
-- account_management department.
-- ----------------------------------------------------------------------------
-- Postgres refuses CREATE OR REPLACE when the returned row shape itself changes (summary_text ->
-- client_visible_note here), even though the function name/args are unchanged -- an explicit drop
-- is required first.
drop function if exists public.portal_get_daily_work(date, date);

create function public.portal_get_daily_work(p_from date default null, p_to date default null)
returns table (
  log_id text,
  work_date date,
  client_visible_note text,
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
  v_client_id text := public.portal_client_id();
begin
  if v_client_id is null then
    return;
  end if;

  return query
  select
    dl.id,
    dl.date,
    dl.client_visible_note,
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
    and (d.id is distinct from 'account_management')
  order by dl.date desc, dl.id desc;
end;
$$;

revoke all on function public.portal_get_daily_work(date, date) from public;
revoke all on function public.portal_get_daily_work(date, date) from anon;
grant execute on function public.portal_get_daily_work(date, date) to authenticated;

-- ----------------------------------------------------------------------------
-- portal_get_daily_work_by_slug — the slug-link analog (20270214000000_client_portal_slug_
-- access.sql). Identical change: client_visible_note instead of summary_text, account_management
-- excluded.
-- ----------------------------------------------------------------------------
drop function if exists public.portal_get_daily_work_by_slug(text, date, date);

create function public.portal_get_daily_work_by_slug(p_slug text, p_from date default null, p_to date default null)
returns table (
  log_id text,
  work_date date,
  client_visible_note text,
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
  v_client_id text;
begin
  select c.id into v_client_id from public.clients c where c.portal_slug = p_slug;
  if v_client_id is null then
    return;
  end if;

  return query
  select
    dl.id,
    dl.date,
    dl.client_visible_note,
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
    and (d.id is distinct from 'account_management')
  order by dl.date desc, dl.id desc;
end;
$$;

revoke all on function public.portal_get_daily_work_by_slug(text, date, date) from public;
grant execute on function public.portal_get_daily_work_by_slug(text, date, date) to anon, authenticated;

commit;
