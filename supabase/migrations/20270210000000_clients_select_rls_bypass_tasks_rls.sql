-- Root cause (confirmed via real EXPLAIN ANALYZE against production, 2026-11-29): the
-- seo_agent / social_media_agent / marketing_manager / else branches of clients_select_rls
-- (20270209000000_clients_select_rls_creator_visibility.sql) check client visibility with an
-- inline `exists (select 1 from public.tasks t where t.client_id = clients.id and ...)`.
--
-- Because this reads directly from public.tasks, Postgres transparently re-applies tasks'
-- OWN row-level security policy (tasks_select_rls) to that nested read -- RLS is enforced on
-- every access to a table, regardless of which policy's subquery is doing the reading. This
-- forced clients_select_rls to pay the FULL cost of tasks_select_rls's own
-- task_visible_v2_cached(...) evaluation across every candidate row of `tasks` (a full Seq
-- Scan, ~0.9ms per row, ~3100 rows) every time a client's visibility needed to fall through to
-- this branch -- even though clients_select_rls never needed that logic at all; it only needed
-- a simple "did I create or get assigned a task for this client" check.
--
-- Confirmed real-world impact: a designer-role clients query took ~3s with a warm cache (shared
-- buffer hits only); the SAME query, for the ai_engineer role, timed out completely shortly
-- after (screenshot: "Failed to load clients from the server: canceling statement due to
-- statement timeout"), with explicitly NO concurrent load reported by the owner -- consistent
-- with the exact same query becoming disk-I/O-bound instead of memory-bound (e.g. right after a
-- project restart, or any event that evicts Postgres's shared buffer cache), which a full Seq
-- Scan over `tasks` is especially exposed to.
--
-- Fix: move the "did I create or get assigned a task for this client" check into its own
-- SECURITY DEFINER function. A SECURITY DEFINER function executes as its OWNER, and a table's
-- owner is exempt from that table's own RLS policies by default (no FORCE ROW LEVEL SECURITY is
-- set anywhere in this schema) -- this is the exact same bypass every other visibility helper in
-- this codebase already relies on (task_visible_v2 / task_visible_v2_cached / task_visible_level
-- themselves read public.tasks and public.clients internally via LEFT JOINs with zero recursive
-- RLS cost, confirmed by their own EXPLAIN ANALYZE output never showing a second nested
-- tasks_select_rls evaluation). Wrapping this one remaining inline check the same way means
-- clients_select_rls never touches tasks_select_rls's expensive per-row function at all --
-- it becomes two simple indexed lookups (idx_tasks_client_id / idx_tasks_created_by for the
-- creator check, idx_task_assignees_user_id for the assignee check), with a cost that does not
-- depend on cache temperature or the total number of tasks in the system.
--
-- Visibility semantics are UNCHANGED -- same "created_by = me OR I'm an assignee" condition as
-- 20270209000000, just evaluated without the accidental extra tasks_select_rls layer. Every
-- other branch of clients_select_rls (sales, executive, head_of_technical, am_team_lead,
-- am_agent, media_buying_team_lead, media_buying_agent, seo_team_lead, social_media_team_lead,
-- head_of_sales) is untouched.
--
-- Rollback: re-apply 20270209000000_clients_select_rls_creator_visibility.sql's
-- clients_select_rls definition (and optionally `drop function
-- public.client_has_visible_task_link(text);`).

begin;

create or replace function public.client_has_visible_task_link(p_client_id text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.tasks t
    where t.client_id = p_client_id
      and (
        t.created_by = public.app_user_id()
        or exists (select 1 from public.task_assignees ta where ta.task_id = t.id and ta.user_id = public.app_user_id())
      )
  );
$$;

revoke all on function public.client_has_visible_task_link(text) from public, anon;
grant execute on function public.client_has_visible_task_link(text) to authenticated;

drop policy if exists "clients_select_rls" on public.clients;
create policy "clients_select_rls"
on public.clients
for select
to authenticated
using (
  case public.app_user_role()
    when 'sales' then sales_owner_id = public.app_user_id()
    when 'executive' then true
    when 'head_of_technical' then true
    when 'am_team_lead' then true
    when 'am_agent' then am_agent_id = public.app_user_id()
    when 'media_buying_team_lead' then true
    when 'media_buying_agent' then public.agent_assigned(id, 'media_buying')
    when 'seo_team_lead' then true
    when 'social_media_team_lead' then true
    when 'head_of_sales' then true
    when 'seo_agent' then (
      public.agent_assigned(id, 'seo')
      or public.client_has_visible_task_link(id)
    )
    when 'social_media_agent' then (
      public.agent_assigned(id, 'social_media')
      or public.client_has_visible_task_link(id)
    )
    when 'marketing_manager' then (
      is_inhouse
      or public.client_has_visible_task_link(id)
    )
    else public.client_has_visible_task_link(id)
  end
);

commit;
