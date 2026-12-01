-- Generalizes "Task Type is mandatory" beyond the hardcoded team = 'Creative & Design' rule from
-- 20270216000000_creative_task_type_required.sql — owner's 2026-12-02 follow-up brief: Task Type
-- should be required for ANY team/role that actually has task_types configured for it (so task
-- creation never silently breaks for a team with nothing to pick), and the moment she adds
-- task_types rows for a new team/role from the Task Type manager UI (head_of_technical/executive
-- only), that team/role must become mandatory automatically — no migration, no code change.
--
-- A CHECK constraint cannot do this: it cannot subquery another table (task_types, users), only
-- look at columns on the row itself — which is exactly why the superseded migration had to
-- hardcode a literal team name instead of asking "does task_types have anything for this team".
-- This mirrors the same CHECK -> trigger move already made once in this codebase for an
-- identical reason (20261101500000_users_role_validation_trigger.sql's own comment explains it).
--
-- Required when EITHER:
--   1. an active task_types row is scoped directly to this task's team (scope_type='team'), OR
--   2. an active task_types row is scoped to a role (scope_type='role') that someone is actually
--      staffed as, right now, on this team OR on any other team that shares the same DEPARTMENT
--      (public.department_member_teams) — e.g. 'Creative & Design' and 'Video Production' both
--      belong to the 'creative_design' department (is_shared_resource=true, seeded in
--      20261101400000_custom_roles_departments_foundation.sql), so graphic_designer (Creative &
--      Design), ui_designer (same team, custom role), and video_editor (Video Production) all
--      count as one group for this check. Owner correction, 2026-12-02: an earlier draft of this
--      migration hardcoded a flat role list (graphic_designer/ui_designer/ui_ux_designer) here —
--      wrong on two counts: ui_ux_designer isn't a real/live role (the actual custom role is
--      'ui_designer' — confirmed back in 20261119000000_capacity_snapshot_v2.sql), and the real
--      grouping is the department, not an arbitrary trio of role literals. Resolving it via
--      department_member_teams instead means this condition needs NO hardcoded role list at all —
--      a brand new team added to an existing department (or a brand new shared department) is
--      picked up automatically, with no code or SQL change.
-- Condition 2 is checked against who is CURRENTLY STAFFED on the team/department (public.users),
-- not the specific task's own assignee — tasks.assigned_to is frequently still null at the
-- moment a task row is first inserted (create_task_copy() always inserts it null, then calls
-- set_task_assignees() afterwards — see 20261105000000_task_assignees_rpcs.sql's own comment), so
-- a trigger that only looked at NEW.assigned_to would miss an unassigned-at-creation task
-- entirely. Keying off team/department staffing instead means the rule applies uniformly
-- regardless of whether/when an assignee is attached, and mirrors the frontend's own check
-- (isTaskTypeRequiredForTeam + taskTypeScopeMatchesRole, src/lib/taskTypePoints.ts, also
-- department-driven via src/data/customRoles.ts's teamsShareDepartment()) exactly, so a task the
-- UI accepted as valid is never rejected here, and vice versa.
--
-- The trigger only fires on INSERT or on an UPDATE that touches task_type/team (`of task_type,
-- team`) — exactly like the role-validation trigger's `of role` — so it never re-validates a row
-- that is not being touched on either of those columns, and (same as the superseded CHECK's NOT
-- VALID) never retroactively touches historical rows that already have a null task_type: an old
-- row is only re-checked if someone deliberately edits its task_type or team going forward.
begin;

-- ----------------------------------------------------------------------------
-- 1. Drop the superseded, hardcoded-to-Creative-&-Design CHECK constraint.
-- ----------------------------------------------------------------------------
alter table public.tasks drop constraint if exists tasks_creative_task_type_required;

-- ----------------------------------------------------------------------------
-- 2. Trigger function.
-- ----------------------------------------------------------------------------
create or replace function public.tasks_task_type_required_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- Nothing to validate once a type is actually set.
  if new.task_type is not null then
    return new;
  end if;

  -- 1) Team-scope: is there an active task_types row scoped directly to this team?
  if exists (
    select 1 from public.task_types tt
    where tt.is_active and tt.scope_type = 'team' and tt.scope_value = new.team
  ) then
    raise exception 'Task Type is required for the % team.', new.team;
  end if;

  -- 2) Role-scope: is there an active task_types row scoped to a role that someone is actually
  --    staffed as, right now, on this team or any other team in the same department? (see header
  --    comment — department_member_teams-driven, no hardcoded role list)
  if exists (
    select 1
    from public.task_types tt
    where tt.is_active
      and tt.scope_type = 'role'
      and exists (
        select 1
        from public.users u
        where u.role = tt.scope_value
          and u.team in (
            select dmt2.team_value
            from public.department_member_teams dmt1
            join public.department_member_teams dmt2 on dmt2.department_id = dmt1.department_id
            where dmt1.team_value = new.team
          )
      )
  ) then
    raise exception 'Task Type is required for the % team.', new.team;
  end if;

  return new;
end;
$$;

revoke all on function public.tasks_task_type_required_guard() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. Attach the trigger.
-- ----------------------------------------------------------------------------
drop trigger if exists tasks_task_type_required_guard_trigger on public.tasks;
create trigger tasks_task_type_required_guard_trigger
before insert or update of task_type, team on public.tasks
for each row
execute function public.tasks_task_type_required_guard();

commit;
