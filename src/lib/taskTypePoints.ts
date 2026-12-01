// Creative Team (Graphic/UI Design pool) points system — owner's brief, 2026-12-01, and her
// 2026-12-01 follow-up: points are now a real, admin-editable column on task_types itself
// (public.task_types.points — 20270216100000_task_types_points_column.sql), not a hardcoded
// mapping in code. Head of Technical/Executive can add a Task Type and set, change, or clear its
// points entirely from the UI (TaskTypeManager.tsx/TaskTypeInlineManager.tsx) — no code change,
// ever, to add a new priced type or reprice an existing one. This file now only resolves a
// task's points from the live task_types data passed in; it holds no point VALUES of its own.
import { TaskTypeRecord } from '../types/database';
import { getRoleInfo } from '../data/roles';
import { teamsShareDepartment } from '../data/customRoles';

// Points for a task's task_type (a task_types.id, or null/undefined for an untagged/legacy
// task), looked up from the live `taskTypes` list (the same list every screen already has
// loaded — App.tsx's own `taskTypes` state, threaded down as a prop). 0 for an untagged task, a
// deleted/unknown id (defensive — task_types has no DELETE policy, so this should only happen
// for genuinely bad data), or a real type nobody has set points for yet (points defaults to 0 on
// the column itself — see that migration). Accepts either the full array or a prebuilt Map (via
// buildTaskTypePointsMap below) so a caller doing this many times in one render isn't rebuilding
// the lookup on every call.
export function getTaskTypePoints(
  taskTypeId: string | null | undefined,
  taskTypes: Pick<TaskTypeRecord, 'id' | 'points'>[] | Map<string, number>
): number {
  if (!taskTypeId) return 0;
  if (taskTypes instanceof Map) return taskTypes.get(taskTypeId) ?? 0;
  return taskTypes.find((t) => t.id === taskTypeId)?.points ?? 0;
}

// For a caller that resolves points for many tasks in the same pass (capacity cards, the
// performance-period breakdown, the daily-delivered-points scans) — build the id->points Map
// once and pass it to every getTaskTypePoints call instead of re-scanning the array each time.
export function buildTaskTypePointsMap(taskTypes: Pick<TaskTypeRecord, 'id' | 'points'>[]): Map<string, number> {
  return new Map(taskTypes.map((t) => [t.id, t.points]));
}

// Owner correction, 2026-12-02: the previous version of this file hardcoded a flat list of role
// literals (graphic_designer/ui_designer/ui_ux_designer) as "the Creative design pool" — the
// owner flagged this as wrong on two counts: (1) ui_ux_designer is not a real, live role (the
// actual custom role is 'ui_designer' — confirmed against production back in
// 20261119000000_capacity_snapshot_v2.sql), so including it was unjustified duplication; and (2)
// the real grouping isn't a specific trio of role literals at all — it's the whole Creative
// department (public.departments 'creative_design', is_shared_resource=true), which already
// spans graphic_designer (team 'Creative & Design'), ui_designer (custom role, same team), AND
// video_editor (team 'Video Production') per department_member_teams
// (20261101400000_custom_roles_departments_foundation.sql's own seed data). So "does this
// task_types row apply to this role" is now resolved by TEAM membership in that same department
// (teamsShareDepartment, src/data/customRoles.ts — itself table-driven from
// department_member_teams), not by a hardcoded role array. A future role in either team
// automatically shares the same task_types with zero code change; a role in a different
// department never does, with zero code needed to exclude it either.
//
// Whether a task_types row scoped to `scopeValue` (scope_type='role') should be offered to/used
// for an assignee whose role is `assigneeRole`. Exact match always works (pre-existing behavior,
// unchanged). Otherwise, resolves each role's team via getRoleInfo() (works for both built-in and
// custom roles) and checks whether those two teams belong to the same department.
export function taskTypeScopeMatchesRole(scopeValue: string, assigneeRole: string): boolean {
  if (scopeValue === assigneeRole) return true;
  const scopeTeam = getRoleInfo(scopeValue).team;
  const assigneeTeam = getRoleInfo(assigneeRole).team;
  if (!scopeTeam || !assigneeTeam) return false;
  return teamsShareDepartment(scopeTeam, assigneeTeam);
}

// Whether Task Type should be mandatory for a task filed under `team` — owner's 2026-12-01
// follow-up brief: no longer hardcoded to Creative & Design, generalized to any team that
// actually has a path to a task_type, so adding task_types for a new team/role (from the Task
// Type manager UI — no code change) makes it mandatory there automatically going forward.
//
// Required when EITHER:
//   1. an active task_types row is scoped directly to this team (scope_type='team'), OR
//   2. an active task_types row is scoped to a role (scope_type='role') that someone is actually
//      staffed as on this team right now (department-aware via taskTypeScopeMatchesRole above).
// Deliberately keyed off who is CURRENTLY staffed on the team (not this one task's own
// assignee selection) so an as-yet-unassigned task still gets the rule — matching the DB-level
// backstop (tasks_task_type_required_guard, 20270217000000_task_type_required_dynamic.sql),
// which checks the same thing from public.users + public.department_member_teams since a task's
// assignee may not be resolved yet at insert time.
export function isTaskTypeRequiredForTeam(
  team: string,
  taskTypes: Pick<TaskTypeRecord, 'is_active' | 'scope_type' | 'scope_value'>[],
  allUsers: { team?: string | null; role: string }[]
): boolean {
  const hasTeamScopedType = taskTypes.some(
    (t) => t.is_active && t.scope_type === 'team' && t.scope_value === team
  );
  if (hasTeamScopedType) return true;

  const rolesOnTeam = new Set(
    allUsers.filter((u) => u.team === team).map((u) => u.role)
  );
  if (rolesOnTeam.size === 0) return false;

  return taskTypes.some((t) => {
    if (!t.is_active || t.scope_type !== 'role') return false;
    for (const role of rolesOnTeam) {
      if (taskTypeScopeMatchesRole(t.scope_value, role)) return true;
    }
    return false;
  });
}
