// Creative Team (Graphic/UI Design pool) points system — owner's brief, 2026-12-01, and her
// 2026-12-01 follow-up: points are now a real, admin-editable column on task_types itself
// (public.task_types.points — 20270216100000_task_types_points_column.sql), not a hardcoded
// mapping in code. Head of Technical/Executive can add a Task Type and set, change, or clear its
// points entirely from the UI (TaskTypeManager.tsx/TaskTypeInlineManager.tsx) — no code change,
// ever, to add a new priced type or reprice an existing one. This file now only resolves a
// task's points from the live task_types data passed in; it holds no point VALUES of its own.
import { TaskTypeRecord } from '../types/database';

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

// The team value shared by every role in the Creative design pool below (graphic_designer.team,
// confirmed in data/roles.ts, and Shimaa Marouf's own `ui_designer` custom-role row — see the
// 2026-11-30 investigation). video_editor is Creative in the BROADER
// designerScheduling.ts:getCreativeTeams() sense (its own 'Video Production' team, for daily
// delivery-target/scheduling purposes) but is a different team value and has no task_types rows
// of its own either way — deliberately NOT included here, so this feature never touches video
// editing tasks.
export const CREATIVE_DESIGN_TEAM = 'Creative & Design';

// The role literals that should see/use the SAME task_types rows seeded under
// scope_value='graphic_designer' — i.e. "is this role part of the Creative design pool for Task
// Type purposes". Mirrors two existing, independently-arrived-at groupings already in this
// codebase (capacity.ts's DAILY_WORK_CREATIVE_ROLES and CrossTeamTaskBoard.tsx's own
// PICKER_CREATIVE_ROLES) rather than inventing a new one — 'ui_designer' is the real, live custom
// role value (not 'ui_ux_designer', confirmed against production); 'ui_ux_designer' is kept here
// too since it's a legitimate UserRole literal for the same job. Plain string[], not UserRole[],
// so 'ui_designer' (a custom role id, not part of the static UserRole union) compares cleanly.
const CREATIVE_DESIGN_TASK_TYPE_POOL: string[] = ['graphic_designer', 'ui_designer', 'ui_ux_designer'];

// Whether a task_types row scoped to `scopeValue` (scope_type='role') should be offered to/used
// for an assignee whose role is `assigneeRole`. Exact match always works (pre-existing behavior,
// unchanged); the pool-equivalence check is the new part — it's what lets a `ui_designer` like
// Shimaa see and be scored against the same 4 Post/Story/Logo/Identity rows a `graphic_designer`
// already had, with NO new task_types rows and no per-role duplication.
export function taskTypeScopeMatchesRole(scopeValue: string, assigneeRole: string): boolean {
  if (scopeValue === assigneeRole) return true;
  return (
    CREATIVE_DESIGN_TASK_TYPE_POOL.includes(scopeValue) &&
    CREATIVE_DESIGN_TASK_TYPE_POOL.includes(assigneeRole)
  );
}
