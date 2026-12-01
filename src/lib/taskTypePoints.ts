// Creative Team (Graphic/UI Design pool) points system — owner's brief, 2026-12-01.
//
// A fixed, centralized points mapping for the 4 real (non-"Other") task_types rows already
// seeded under scope_type='role', scope_value='graphic_designer' (20261031900000_task_types.sql):
// Post=1, Story=1, Logo=5, Brand Identity/Profile=10. Keyed by task_types.id, NOT by label —
// labels can be renamed via TaskTypeInlineManager/TaskTypeManager's "Rename" action without the
// row's id changing, and the owner's explicit constraint is "map to the task types that already
// exist... do not create duplicate Task Types", so no new task_types rows were added for this.
//
// 'tt-role-gd-5' (Banners) and 'tt-role-gd-6' (صور منتجات المتجر) are real, active, non-"Other"
// task types under the same scope that the owner's brief did NOT name a point value for. They
// resolve to 0 points via getTaskTypePoints's fallback below, same as "Other" and "no type at
// all" — flagged explicitly in the delivery report as a decision needing her confirmation, not
// silently guessed.
export const CREATIVE_TASK_TYPE_POINTS: Record<string, number> = {
  'tt-role-gd-1': 1, // "Social Media Post" -> brief's "Post"
  'tt-role-gd-2': 1, // "Social Media Story" -> brief's "Story"
  'tt-role-gd-3': 5, // "logo" -> brief's "Logo"
  'tt-role-gd-4': 10, // "Identity" -> brief's "Brand Identity / Profile"
};

// Points for a task's task_type (a task_types.id, or null/undefined for an untagged/legacy task).
// Never manually overridable from the UI — there is no points field on TaskRecord and no input
// anywhere that writes one; a task's points are ALWAYS derived from its task_type at read time,
// by every screen that shows them (Capacity dashboard, My Performance, employee Capacity view),
// so there is nothing for an employee to edit and nothing that can drift out of sync with the
// type mapping above.
export function getTaskTypePoints(taskTypeId: string | null | undefined): number {
  if (!taskTypeId) return 0;
  return CREATIVE_TASK_TYPE_POINTS[taskTypeId] ?? 0;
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
