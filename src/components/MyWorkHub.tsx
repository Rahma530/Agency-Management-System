import React, { useEffect, useMemo, useState } from 'react';
import type { DashboardTab } from './ClientDashboard';
import {
  Building2,
  CheckSquare,
  Clock,
  AlertTriangle,
  FileText,
  Star,
  Gauge,
  PlusCircle,
  ArrowUpRight,
  ChevronRight,
  X,
  CheckCircle2,
  TrendingUp,
  TrendingDown,
  Search,
  Edit2,
  Trash2,
} from 'lucide-react';
import {
  UserRecord,
  ClientRecord,
  AssignmentRecord,
  TaskRecord,
  TaskAssigneeRecord,
  TaskCommentRecord,
  TaskAttachmentRecord,
  DailyLogRecord,
  DailyLogAttachmentRecord,
  ExtraNoteRecord,
  CapacityLogRecord,
  TaskStatus,
  UserRole,
  ServiceType,
  TaskTypeRecord,
} from '../types/database';
import { getRoleInfo, AppModuleId } from '../data/roles';
import { getTodayStr, isTaskDueToday, isTaskOverdueForAssignee, getSortedEmployeeTasks, isTaskWorkloadOpen } from '../lib/employeeWork';
import { TASK_STATUS_ORDER, isTaskDone, resolveTaskAssigneeIds } from '../lib/taskLifecycle';
import { resolveDepartmentClients, resolveComparisonPeriods } from '../lib/reportingEngine';
import { canSeeContractValue, canAccessClientOnboarding, canHardDeleteTasks } from '../lib/permissions';
import { computeTaskDeletionPreview, collectTaskSubtreeIds, StagedTaskAttachment } from '../lib/taskOperations';
import { TaskAttachmentPicker } from './TaskAttachmentPicker';
import { DailyLogAttachmentsList } from './DailyLogAttachmentsList';
import { CLIENT_STATUS_META, isPausedClient } from '../lib/clientStatus';
import { matchesClientQuery } from '../lib/clientSearch';
import { canEditOwnDailyLog } from '../lib/dailyLogs';
import { DateRangeFilterState, defaultDateRangeFilterState, resolveDateRangeFilter } from '../lib/dateRangePresets';
import { EmployeePerformancePage } from './EmployeePerformancePage';
import { DailyLogClientPicker } from './DailyLogClientPicker';
import { DailyLogEditModal } from './DailyLogEditModal';
import { DateRangeFilterControl } from './DateRangeFilterControl';
import { TaskDeleteConfirmModal } from './TaskDeleteConfirmModal';
import { getErrorMessage } from '../lib/errorMessage';

interface MyWorkHubProps {
  currentUser: UserRecord;
  clients: ClientRecord[];
  assignments: AssignmentRecord[];
  tasks: TaskRecord[];
  // Real multi-assignee membership — see resolveTaskAssigneeIds. Visibility audit finding: the
  // task-derived "my clients"/"unviewed" filters below previously read only the legacy single
  // assigned_to column, missing a co-assignee added after the first.
  taskAssignees?: TaskAssigneeRecord[];
  // Only read for computeTaskDeletionPreview's own count below (Task Delete confirm modal) —
  // same already-RLS-scoped App.tsx state CrossTeamTaskBoard.tsx uses for the exact same purpose.
  taskComments?: TaskCommentRecord[];
  taskAttachments?: TaskAttachmentRecord[];
  // App.tsx now only bulk-loads comments/attachments for still-open tasks (see its own comment on
  // loadedTaskThreadIdsRef) — called with the selected task ids right before the delete-preview
  // modal needs real counts for them, so a closed/archived task among the selection still shows its
  // actual comment/attachment count instead of 0.
  onEnsureTaskThreadsLoaded?: (taskIds: string[]) => void;
  dailyLogs: DailyLogRecord[];
  // Optional: a parent that doesn't pass these simply never shows the attachment picker/list on
  // the daily log form (same optional-prop convention as onUpdateExtraNote/onDeleteExtraNote
  // below).
  dailyLogAttachments?: DailyLogAttachmentRecord[];
  users?: UserRecord[];
  extraNotes: ExtraNoteRecord[];
  capacityLogs: CapacityLogRecord[];
  // Creative points system (owner's brief, 2026-12-01) — forwarded straight to
  // EmployeePerformancePage's "My Performance" modal below.
  taskTypes: TaskTypeRecord[];
  onUpdateTaskStatus: (taskId: string, newStatus: TaskStatus) => Promise<void>;
  // Returns the persisted row's id — needed to then attach any staged files to this specific log
  // via onUploadDailyLogAttachment, which must happen AFTER the row exists.
  onCreateDailyLog: (logData: {
    user_id: string;
    date: string;
    summary_text: string;
    linked_task_ids: string[];
    client_id?: string | null;
  }) => Promise<string>;
  onUpdateDailyLog: (
    logId: string,
    updates: { date: string; summary_text: string; linked_task_ids: string[]; client_id: string | null }
  ) => Promise<void>;
  onDeleteDailyLog: (logId: string) => Promise<void>;
  onUploadDailyLogAttachment?: (dailyLogId: string, file: File) => Promise<void>;
  onDeleteDailyLogAttachment?: (attachmentId: string) => Promise<void>;
  onCreateExtraNote: (noteData: {
    user_id: string;
    date: string;
    note_text: string;
    category: string;
  }) => Promise<void>;
  // Edit/delete own extra_notes row (extra_notes_update_own_rls/extra_notes_delete_own_rls,
  // 20261215200000_extra_notes_edit_own.sql) — same author-only, 7-day window as
  // onUpdateDailyLog/onDeleteDailyLog above. Optional: a parent that doesn't pass these simply
  // never shows the edit/delete controls on a note.
  onUpdateExtraNote?: (noteId: string, updates: { date: string; note_text: string; category: string }) => Promise<void>;
  onDeleteExtraNote?: (noteId: string) => Promise<void>;
  onNavigateToModule?: (module: AppModuleId, prefillAssigneeName?: string) => void;
  onMarkTaskViewed?: (taskId: string) => Promise<void> | void;
  // Task hard delete (delete_tasks() RPC) — same handler App.tsx already passes into
  // CrossTeamTaskBoard.tsx, wired in here too so executive/head_of_technical can delete a task
  // without leaving this screen. Optional and role-re-checked below via canHardDeleteTasks: absent
  // or wrong role, the delete affordance simply never renders — never a silent no-op button.
  onHardDeleteTasks?: (taskIds: string[]) => Promise<void>;
  // Opens the full ClientDashboard (same one AMQueue/CampaignManagementModule already use) for a
  // specific client, from a My Clients card or a task card's client name — App.tsx owns the actual
  // modal/state, this is just the trigger. The optional tab argument (2026-11-17, owner request)
  // jumps straight to that tab (used by the task card's client name to open Briefs directly) —
  // omitted, it falls back to Overview, same as the My Clients cards always have. Optional and
  // re-checked at each render site below: absent, the affected element is plain, non-clickable
  // info, same as before this feature existed.
  onOpenClientDashboard?: (clientId: string, tab?: DashboardTab) => void;
}

// Ordering only, not section presence: am_agent/am_team_lead/sales lead with
// their client relationships (that's their actual unit of work — same
// distinction lib/capacity.ts already draws for usedCapacity); every other
// role leads with tasks. Every role except ai_engineer gets a My Clients
// section either way (see myClients below) — this only decides which section
// comes first.
const CLIENT_FIRST_LAYOUT_ROLES: UserRole[] = ['am_agent', 'am_team_lead', 'sales'];

// ai_engineer has no client relationship of any kind in this app's model —
// not even the task-derived one graphic_designer/video_editor get — so it's
// the one role with no My Clients section at all.
const hasClientsSection = (role: UserRole) => role !== 'ai_engineer';

// Sales has no TaskRecord assignments in this app's model — a task section
// for them would always be empty, so it's simply omitted rather than shown
// as a permanent "no tasks" placeholder.
const hasTasksSection = (role: UserRole) => role !== 'sales';

// The three pooled-client departments, keyed by their ServiceType — same
// mapping serviceFilterForRole in lib/reportingEngine.ts uses.
const SERVICE_BY_ROLE: Partial<Record<UserRole, ServiceType>> = {
  media_buying_team_lead: 'media_buying',
  media_buying_agent: 'media_buying',
  seo_team_lead: 'seo',
  seo_agent: 'seo',
  store_manager: 'seo',
  seo_content_agent: 'seo',
  seo_backlink_agent: 'seo',
  social_media_team_lead: 'social_media',
  social_media_agent: 'social_media',
};
const SERVICE_TEAM_LEAD_ROLES: UserRole[] = ['media_buying_team_lead', 'seo_team_lead', 'social_media_team_lead'];

// Owner's 2026-12-08 report: for graphic_designer/ui_ux_designer specifically, this comment is now
// stale — 'graphic_design' and 'interface' both got a real assignments-table relationship a while
// back (see SERVICE_ASSIGNMENT_CONFIG in lib/serviceAssignment.ts; ClientDashboard's own
// graphicDesignerClientCounts/Workload already use it), this file was just never updated to match.
// Two confirmed symptoms from the plain "any task, ever" derivation below: (1) a closed client
// never dropped out, since it never checked clients.status at all, and (2) a designer who merely
// covered a colleague's task once or twice — without actually owning the client — permanently
// picked that client up here, since it matched on ANY task regardless of status (even a long-done
// completed one) rather than a currently open one.
//
// video_editor/programming_agent genuinely have no AssignmentRecord relationship (programming_agent
// was deliberately kept task-based only per Module 12 Phase 1) — for those two only, still derive
// from task assignment, but narrowed to an actually OPEN (workload) task on a non-closed/paused
// client, matching resolveActiveClientIds' own definition (lib/capacity.ts) instead of "ever had
// any task at all".
const TASK_DERIVED_CLIENT_ROLES: UserRole[] = ['video_editor', 'programming_agent'];
const ASSIGNMENT_SERVICE_BY_DESIGN_ROLE: Partial<Record<UserRole, ServiceType>> = {
  graphic_designer: 'graphic_design',
  ui_ux_designer: 'interface',
};

const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'To Do',
  in_progress: 'In Progress',
  completed: 'Completed',
  blocked: 'Blocked',
  closed: 'Closed',
  edit: 'Edit',
};

export const MyWorkHub: React.FC<MyWorkHubProps> = ({
  currentUser,
  clients,
  assignments,
  tasks,
  taskAssignees = [],
  taskComments = [],
  taskAttachments = [],
  onEnsureTaskThreadsLoaded,
  dailyLogs,
  dailyLogAttachments = [],
  users = [],
  extraNotes,
  capacityLogs,
  taskTypes,
  onUpdateTaskStatus,
  onCreateDailyLog,
  onUpdateDailyLog,
  onDeleteDailyLog,
  onUploadDailyLogAttachment,
  onDeleteDailyLogAttachment,
  onCreateExtraNote,
  onUpdateExtraNote,
  onDeleteExtraNote,
  onNavigateToModule,
  onMarkTaskViewed,
  onHardDeleteTasks,
  onOpenClientDashboard,
}) => {
  const roleInfo = getRoleInfo(currentUser.role);
  const layout: 'client-first' | 'task-first' = CLIENT_FIRST_LAYOUT_ROLES.includes(currentUser.role)
    ? 'client-first'
    : 'task-first';
  const showClients = hasClientsSection(currentUser.role);

  // Task hard delete — same confirm-modal pattern as CrossTeamTaskBoard.tsx's own single-task
  // delete button, reusing its exact TaskDeleteConfirmModal/computeTaskDeletionPreview.
  const canDeleteTasks = !!onHardDeleteTasks && canHardDeleteTasks(currentUser.role);
  const [deleteModalTaskIds, setDeleteModalTaskIds] = useState<string[] | null>(null);
  const [isDeletingTasks, setIsDeletingTasks] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // computeTaskDeletionPreview below needs real comment/attachment counts for the FULL subtree
  // (selected tasks plus their subtasks, same walk computeTaskDeletionPreview itself does) — back-
  // fill any of them App.tsx didn't already bulk-load (a closed/archived task or subtask).
  useEffect(() => {
    if (deleteModalTaskIds && deleteModalTaskIds.length > 0) {
      onEnsureTaskThreadsLoaded?.(collectTaskSubtreeIds(deleteModalTaskIds, tasks));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deleteModalTaskIds, onEnsureTaskThreadsLoaded]);
  const handleConfirmDeleteTasks = async () => {
    if (!deleteModalTaskIds || !onHardDeleteTasks) return;
    setIsDeletingTasks(true);
    setDeleteError(null);
    try {
      await onHardDeleteTasks(deleteModalTaskIds);
      setDeleteModalTaskIds(null);
    } catch (err) {
      setDeleteError(getErrorMessage(err, 'Unable to delete the selected task(s).'));
    } finally {
      setIsDeletingTasks(false);
    }
  };

  const [notification, setNotification] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const showNotification = (text: string, type: 'success' | 'error' = 'success') => {
    setNotification({ text, type });
    setTimeout(() => setNotification(null), 3800);
  };

  const [isPerformanceOpen, setIsPerformanceOpen] = useState(false);

  const [isLoggingDailyActivity, setIsLoggingDailyActivity] = useState(false);
  const [dailySummary, setDailySummary] = useState('');
  const [logDate, setLogDate] = useState(() => getTodayStr());
  // Multi-client create form — same pattern as DailyOperationsModule.tsx: one daily_logs row per
  // selected client, empty selection keeps the "not specific to one client" behavior.
  const [selectedLogClientIds, setSelectedLogClientIds] = useState<string[]>([]);
  const [createLogError, setCreateLogError] = useState<string | null>(null);
  const [logClientFilter, setLogClientFilter] = useState('all');
  // Shared date-range filter for both the Daily Log and Extra Effort feeds below. null means
  // "nothing picked yet" -- both feeds stay hidden until a day or range is explicitly chosen (see
  // myRecentLogs/myRecentExtraNotes below), matching DailyOperationsModule.tsx's own behavior.
  const [logDateRangeFilter, setLogDateRangeFilter] = useState<DateRangeFilterState | null>(null);
  const resolvedLogDateRange = useMemo(
    () => (logDateRangeFilter ? resolveDateRangeFilter(logDateRangeFilter) : null),
    [logDateRangeFilter]
  );
  const [isSubmittingLog, setIsSubmittingLog] = useState(false);
  const [editingDailyLog, setEditingDailyLog] = useState<DailyLogRecord | null>(null);
  // Staged files for the daily log form below — uploaded only AFTER the daily_logs row(s) exist
  // (see handleSubmitDailyLog), same StagedTaskAttachment shape/picker TaskAttachmentPicker
  // already uses for tasks (it's generic — just {id, file} — so it's reused here as-is).
  const [dailyLogStagedAttachments, setDailyLogStagedAttachments] = useState<StagedTaskAttachment[]>([]);

  const [isLoggingExtraEffort, setIsLoggingExtraEffort] = useState(false);
  const [extraEffortText, setExtraEffortText] = useState('');
  // Mirrors logDate above (Log Today's Activity) — DailyOperationsModule.tsx's own "Log Extra
  // Effort" form already lets the date be picked; this compact widget was the one place still
  // hardcoding today's date.
  const [extraEffortDate, setExtraEffortDate] = useState(() => getTodayStr());
  const [isSubmittingExtraEffort, setIsSubmittingExtraEffort] = useState(false);

  // Inline edit of an existing extra_notes row (extra_notes_update_own_rls — self-only, 7-day
  // window). editingExtraNoteId null = not editing; set to a note's id to swap that row's static
  // text for an editable date + textarea in place.
  const [editingExtraNoteId, setEditingExtraNoteId] = useState<string | null>(null);
  const [editExtraNoteDate, setEditExtraNoteDate] = useState('');
  const [editExtraNoteText, setEditExtraNoteText] = useState('');
  const [isSavingExtraNoteEdit, setIsSavingExtraNoteEdit] = useState(false);
  const [deletingExtraNoteId, setDeletingExtraNoteId] = useState<string | null>(null);

  const [clientMetricsPeriod, setClientMetricsPeriod] = useState<'month' | 'quarter' | 'all_time'>('month');
  const [clientSearchQuery, setClientSearchQuery] = useState('');

  const todayStr = useMemo(() => getTodayStr(), []);

  // ---------------------------------------------------------------------
  // My Clients — every role except ai_engineer (see hasClientsSection),
  // resolved differently per role's actual relationship to a client.
  // ---------------------------------------------------------------------
  const myClients = useMemo(() => {
    if (!showClients) return [];
    const role = currentUser.role;

    if (role === 'sales') {
      return clients.filter((c) => c.sales_owner_id === currentUser.id);
    }
    // am_team_lead: sees a client from the moment it's created (they're
    // responsible for receiving/routing it) — no status filter.
    if (role === 'am_team_lead') {
      return clients;
    }
    // am_agent: a client only gets an am_agent_id at the onboarding->active
    // handoff, so this already excludes pre-handoff clients without needing
    // an explicit status filter.
    if (role === 'am_agent') {
      return clients.filter((c) => c.am_agent_id === currentUser.id);
    }

    const service = SERVICE_BY_ROLE[role];
    if (service) {
      const departmentClients = resolveDepartmentClients(service, clients);
      if (SERVICE_TEAM_LEAD_ROLES.includes(role)) return departmentClients;
      // Agent: further narrowed to clients they're formally assigned to for
      // this exact service — mirrors resolveClientsForSubject's agent branch.
      return departmentClients.filter((c) =>
        assignments.some((a) => a.client_id === c.id && a.service_type === service && a.agent_id === currentUser.id)
      );
    }

    // graphic_designer/ui_ux_designer: real assignments-table relationship (see comment above the
    // constants) — same source ClientDashboard's own designer-assignment picker uses. Owner's
    // 2026-12-08 clarification: a closed client should still be LISTED here (not disappear — its
    // own status badge already renders via CLIENT_STATUS_META below), it just shouldn't be counted
    // toward the workload number — see activeMyClientsCount below, which is what actually drops it.
    const designAssignmentService = ASSIGNMENT_SERVICE_BY_DESIGN_ROLE[role];
    if (designAssignmentService) {
      return clients.filter((c) =>
        assignments.some((a) => a.client_id === c.id && a.service_type === designAssignmentService && a.agent_id === currentUser.id)
      );
    }

    if (TASK_DERIVED_CLIENT_ROLES.includes(role)) {
      return clients.filter((c) =>
        tasks.some(
          (t) =>
            t.client_id === c.id &&
            isTaskWorkloadOpen(t.status) &&
            resolveTaskAssigneeIds(t.id, taskAssignees, t.assigned_to).includes(currentUser.id)
        )
      );
    }

    return [];
  }, [showClients, currentUser.role, currentUser.id, clients, assignments, tasks, taskAssignees]);

  // The "My Clients" header count (line ~692 below) — unlike the list itself, this is meant to
  // read as the employee's current workload, so a closed/paused client is excluded from the
  // number even though it stays visible (with its own status badge) in the list underneath.
  const activeMyClientsCount = useMemo(
    () => myClients.filter((c) => c.status !== 'closed' && !isPausedClient(c)).length,
    [myClients]
  );

  // Module 14: search narrows only the rendered "My Clients" list — the gained/lost metrics
  // below stay scoped to the full myClients roster, not the search-narrowed view.
  const displayedMyClients = useMemo(
    () => myClients.filter((c) => matchesClientQuery(c, clientSearchQuery)),
    [myClients, clientSearchQuery]
  );

  // Module 13 Phase 4: per-agent gained/lost client metrics, period-scoped via the same
  // resolveComparisonPeriods used for churn reporting elsewhere. "Gained" = clients whose
  // am_agent_assigned_at (bumped only on an actual reassignment, see App.tsx's
  // handleAssignAMAgent) falls in the period; "Lost" = clients currently on this agent's roster
  // that closed (churned_at) within the period — am_agent_id is never cleared on close, so a
  // closed client's last agent stays attributable for this metric.
  const clientMetricsRange = useMemo(() => {
    if (clientMetricsPeriod === 'all_time') return null;
    const granularity = clientMetricsPeriod === 'month' ? 'monthly' : 'quarterly';
    return resolveComparisonPeriods(granularity).current.range;
  }, [clientMetricsPeriod]);

  const gainedLostStats = useMemo(() => {
    if (currentUser.role !== 'am_agent') return null;
    const inRange = (dateStr: string) =>
      !clientMetricsRange || (dateStr >= clientMetricsRange.start && dateStr <= clientMetricsRange.end);

    const gained = clients.filter(
      (c) => c.am_agent_id === currentUser.id && !!c.am_agent_assigned_at && inRange(c.am_agent_assigned_at.split('T')[0])
    );
    const lost = clients.filter(
      (c) =>
        c.am_agent_id === currentUser.id &&
        c.status === 'closed' &&
        !!c.churned_at &&
        inRange(c.churned_at.split('T')[0])
    );
    return { gained: gained.length, lost: lost.length };
  }, [currentUser.role, currentUser.id, clients, clientMetricsRange]);

  // Module 12 Phase 5: "New" notification badge for programming_agent's task-derived clients.
  // They have no assignments row (see TASK_DERIVED_CLIENT_ROLES above), so there's no
  // assignments.viewed_at to hang the badge on — a per-assignee task_assignees.viewed_at (or,
  // for an older task with no task_assignees row at all, the legacy tasks.assignee_viewed_at
  // mirror) is the equivalent signal, keyed here by client so a client shows "New" while it
  // still has any unseen task. Membership itself also goes through real task_assignees rows now
  // (visibility audit), not just the legacy assigned_to column.
  const newClientTaskIds = useMemo(() => {
    const map = new Map<string, string[]>();
    if (currentUser.role !== 'programming_agent') return map;
    tasks
      .filter((t) => {
        if (!resolveTaskAssigneeIds(t.id, taskAssignees, t.assigned_to).includes(currentUser.id)) return false;
        const assigneeRow = taskAssignees.find((row) => row.task_id === t.id && row.user_id === currentUser.id);
        return assigneeRow ? !assigneeRow.viewed_at : !t.assignee_viewed_at;
      })
      .forEach((t) => {
        const list = map.get(t.client_id) || [];
        list.push(t.id);
        map.set(t.client_id, list);
      });
    return map;
  }, [currentUser.role, currentUser.id, tasks, taskAssignees]);

  // My Work is the only client-facing surface this role gets, so opening it IS "seeing" the
  // new assignment — mirrors the mount-effect pattern ClientDashboard uses for other roles.
  React.useEffect(() => {
    if (!onMarkTaskViewed) return;
    newClientTaskIds.forEach((taskIds) => taskIds.forEach((id) => onMarkTaskViewed(id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newClientTaskIds]);

  // ---------------------------------------------------------------------
  // My Tasks & Deadlines
  // ---------------------------------------------------------------------
  const showTasks = hasTasksSection(currentUser.role);
  const sortedTasks = useMemo(
    () => (showTasks ? getSortedEmployeeTasks(tasks, currentUser.id) : []),
    [showTasks, tasks, currentUser.id]
  );
  // in_review is delivered, waiting on the client — never Overdue; neither is a revision
  // (revision_count > 0) even past its unmoved due_date (owner decision — see
  // isTaskOverdueForAssignee's own comment in lib/employeeWork.ts).
  const overdueTasks = useMemo(() => sortedTasks.filter((t) => isTaskOverdueForAssignee(t, todayStr)), [sortedTasks, todayStr]);
  const dueTodayTasks = useMemo(() => sortedTasks.filter((t) => isTaskDueToday(t, todayStr)), [sortedTasks, todayStr]);
  const activeTasks = useMemo(() => sortedTasks.filter((t) => !isTaskDone(t.status)), [sortedTasks]);

  // Deep-work escape hatch: whichever of the role's task-shaped modules is
  // actually available, preferring the richer Daily Operations board.
  const taskEscapeModule: AppModuleId | null = roleInfo.allowedModules.includes('daily_operations')
    ? 'daily_operations'
    : roleInfo.allowedModules.includes('tasks')
    ? 'tasks'
    : null;

  // Full-client-queue escape hatch: for AM/sales, 'onboarding' IS their
  // client queue (AMQueue/SalesPortalView). For the department roles this
  // section now also covers, 'onboarding' would route to AMQueue instead —
  // not their client queue at all — so they get service_briefs (their own
  // actual client-facing queue) if they have it, otherwise no escape hatch
  // rather than a wrong one. graphic_designer/video_editor have neither, so
  // this My Clients card is the only client view they get, full stop.
  const clientEscapeModule: AppModuleId | null = CLIENT_FIRST_LAYOUT_ROLES.includes(currentUser.role)
    ? canAccessClientOnboarding(currentUser.role)
      ? 'onboarding'
      : null
    : roleInfo.allowedModules.includes('service_briefs')
    ? 'service_briefs'
    : null;

  const handleAdvanceStatus = async (task: TaskRecord) => {
    const idx = TASK_STATUS_ORDER.indexOf(task.status);
    if (idx < 0 || idx >= TASK_STATUS_ORDER.length - 1) return;
    try {
      await onUpdateTaskStatus(task.id, TASK_STATUS_ORDER[idx + 1]);
      showNotification(`"${task.title}" moved to ${STATUS_LABELS[TASK_STATUS_ORDER[idx + 1]]}.`);
    } catch {
      showNotification('Unable to update task status.', 'error');
    }
  };

  // ---------------------------------------------------------------------
  // Daily Log & Extra Effort — self-only, same shape as DailyOperationsModule.tsx
  // ---------------------------------------------------------------------
  // UX requirement (same as DailyOperationsModule.tsx's team feed): stays hidden until a date or
  // date range is explicitly picked via logDateRangeFilter — never dumps every log at once, and no
  // longer falls back to an unfiltered "last 5" view when nothing is picked.
  const myRecentLogs = useMemo(() => {
    if (!resolvedLogDateRange) return [];
    const { start, end } = resolvedLogDateRange;
    return dailyLogs
      .filter(
        (l) =>
          l.user_id === currentUser.id &&
          (logClientFilter === 'all' || l.client_id === logClientFilter) &&
          l.date >= start &&
          l.date <= end
      )
      .sort((a, b) => b.date.localeCompare(a.date) || (b.created_at || '').localeCompare(a.created_at || ''));
  }, [dailyLogs, currentUser.id, logClientFilter, resolvedLogDateRange]);

  // Same hidden-until-picked rule for Extra Effort notes -- previously this always showed the
  // last 5 regardless of any date filter, which is exactly the leak the user reported.
  const myRecentExtraNotes = useMemo(() => {
    if (!resolvedLogDateRange) return [];
    const { start, end } = resolvedLogDateRange;
    return extraNotes
      .filter((n) => n.user_id === currentUser.id && n.category !== 'blocker' && n.date >= start && n.date <= end)
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [extraNotes, currentUser.id, resolvedLogDateRange]);

  // Writes one daily_logs row per selected client (or a single client_id: null row when none are
  // selected) — same multi-insert-with-partial-failure pattern as
  // DailyOperationsModule.tsx's handleSubmitDailyLog.
  const handleSubmitDailyLog = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateLogError(null);
    if (!dailySummary.trim()) return;
    setIsSubmittingLog(true);
    try {
      const targets: (string | null)[] = selectedLogClientIds.length > 0 ? selectedLogClientIds : [null];
      const results = await Promise.allSettled(
        targets.map((clientId) =>
          onCreateDailyLog({
            user_id: currentUser.id,
            date: logDate,
            summary_text: dailySummary.trim(),
            linked_task_ids: [],
            client_id: clientId,
          })
        )
      );
      const failed = targets.filter((_, i) => results[i].status === 'rejected');

      if (failed.length === 0) {
        // Attachments are uploaded AFTER every row exists (each target client gets its own
        // daily_logs row, so the same staged files are uploaded once per row — see
        // handleUploadDailyLogAttachment's own comment in App.tsx). A failure here doesn't
        // reopen the form or mark the log save itself as failed; the log is already saved, so
        // this just surfaces as its own notification.
        if (dailyLogStagedAttachments.length > 0 && onUploadDailyLogAttachment) {
          const newLogIds = results
            .filter((r): r is PromiseFulfilledResult<string> => r.status === 'fulfilled')
            .map((r) => r.value);
          const uploadResults = await Promise.allSettled(
            newLogIds.flatMap((logId) =>
              dailyLogStagedAttachments.map((staged) => onUploadDailyLogAttachment(logId, staged.file))
            )
          );
          if (uploadResults.some((r) => r.status === 'rejected')) {
            showNotification('Daily log saved, but one or more attachments failed to upload.', 'error');
          }
        }

        setDailySummary('');
        setSelectedLogClientIds([]);
        setDailyLogStagedAttachments([]);
        setIsLoggingDailyActivity(false);
        showNotification(
          targets.length > 1
            ? `Daily activity log saved for ${targets.length} clients.`
            : 'Daily activity log saved successfully.'
        );
      } else {
        const failedClientNames = failed
          .filter((id): id is string => !!id)
          .map((id) => clients.find((c) => c.id === id)?.name || id);
        setCreateLogError(
          failedClientNames.length > 0
            ? `Saved for ${targets.length - failed.length} of ${targets.length} client(s). Failed to save for: ${failedClientNames.join(', ')}. Fix and try again.`
            : 'Unable to save the daily activity. Try again.'
        );
        setSelectedLogClientIds(failed.filter((id): id is string => !!id));
      }
    } catch (err: any) {
      setCreateLogError(err?.message || 'Unable to save the daily activity.');
    } finally {
      setIsSubmittingLog(false);
    }
  };

  const handleSaveEditedDailyLog = async (updates: {
    date: string;
    summary_text: string;
    linked_task_ids: string[];
    client_id: string | null;
  }) => {
    if (!editingDailyLog) return;
    await onUpdateDailyLog(editingDailyLog.id, updates);
    setEditingDailyLog(null);
    showNotification('Daily activity log updated successfully.');
  };

  const handleDeleteDailyLogClick = async (log: DailyLogRecord) => {
    if (!window.confirm('Delete this daily log? This cannot be undone.')) return;
    try {
      await onDeleteDailyLog(log.id);
      showNotification('Daily activity log deleted.');
    } catch (err: any) {
      showNotification(err?.message || 'Unable to delete this log.', 'error');
    }
  };

  const handleSubmitExtraEffort = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extraEffortText.trim()) return;
    setIsSubmittingExtraEffort(true);
    try {
      await onCreateExtraNote({
        user_id: currentUser.id,
        date: extraEffortDate,
        note_text: extraEffortText.trim(),
        category: 'initiative',
      });
      setExtraEffortText('');
      setExtraEffortDate(todayStr);
      setIsLoggingExtraEffort(false);
      showNotification('Extra effort documented successfully.');
    } catch {
      showNotification('Unable to save the extra effort note.', 'error');
    } finally {
      setIsSubmittingExtraEffort(false);
    }
  };

  const startEditingExtraNote = (note: ExtraNoteRecord) => {
    setEditingExtraNoteId(note.id);
    setEditExtraNoteDate(note.date);
    setEditExtraNoteText(note.note_text);
  };

  const cancelEditingExtraNote = () => {
    setEditingExtraNoteId(null);
    setEditExtraNoteDate('');
    setEditExtraNoteText('');
  };

  const handleSaveExtraNoteEdit = async (noteId: string) => {
    if (!onUpdateExtraNote || !editExtraNoteText.trim()) return;
    setIsSavingExtraNoteEdit(true);
    try {
      await onUpdateExtraNote(noteId, {
        date: editExtraNoteDate,
        note_text: editExtraNoteText.trim(),
        category: 'initiative',
      });
      cancelEditingExtraNote();
      showNotification('Extra effort note updated.');
    } catch (err: any) {
      showNotification(err?.message || 'Unable to update this note.', 'error');
    } finally {
      setIsSavingExtraNoteEdit(false);
    }
  };

  const handleDeleteExtraNoteClick = async (noteId: string) => {
    if (!onDeleteExtraNote) return;
    if (!window.confirm('Delete this extra effort note? This cannot be undone.')) return;
    setDeletingExtraNoteId(noteId);
    try {
      await onDeleteExtraNote(noteId);
      showNotification('Extra effort note deleted.');
    } catch (err: any) {
      showNotification(err?.message || 'Unable to delete this note.', 'error');
    } finally {
      setDeletingExtraNoteId(null);
    }
  };

  // ---------------------------------------------------------------------
  // Sections
  // ---------------------------------------------------------------------
  const clientsSection = showClients && (
    <div className="p-4 rounded-[18px] space-y-3" style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}>
      <div className="flex items-center justify-between pb-2 border-b border-stone-800">
        <div className="flex items-center gap-2">
          <Building2 className="w-4 h-4 text-purple-400" />
          <h3 className="text-xs font-bold text-white">My Clients</h3>
        </div>
        <span className="text-[11px] text-stone-400 font-mono">{activeMyClientsCount}</span>
      </div>

      {myClients.length > 0 && (
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={clientSearchQuery}
            onChange={(e) => setClientSearchQuery(e.target.value)}
            placeholder="Search name or phone..."
            className="w-full pl-9 pr-3 py-1.5 rounded-xl text-xs bg-stone-900/60 border border-stone-800 text-white placeholder-stone-500 outline-none focus:border-purple-400"
          />
        </div>
      )}

      {gainedLostStats && (
        <div className="p-3 rounded-xl bg-stone-900/60 border border-stone-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-stone-400 uppercase tracking-wider">Client Gains &amp; Losses</span>
            <div className="flex items-center gap-1">
              {(['month', 'quarter', 'all_time'] as const).map((opt) => (
                <button
                  key={opt}
                  onClick={() => setClientMetricsPeriod(opt)}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all ${
                    clientMetricsPeriod === opt ? 'bg-purple-600/40 text-white' : 'text-stone-500 hover:text-white'
                  }`}
                >
                  {opt === 'month' ? 'Month' : opt === 'quarter' ? 'Quarter' : 'All-Time'}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5" style={{ color: 'var(--roas-good)' }} />
              <span className="text-sm font-bold font-mono" style={{ color: 'var(--roas-good)' }}>
                {gainedLostStats.gained}
              </span>
              <span className="text-[10px] text-stone-500">gained</span>
            </div>
            <div className="flex items-center gap-1.5">
              <TrendingDown className="w-3.5 h-3.5" style={{ color: 'var(--roas-bad)' }} />
              <span className="text-sm font-bold font-mono" style={{ color: 'var(--roas-bad)' }}>
                {gainedLostStats.lost}
              </span>
              <span className="text-[10px] text-stone-500">lost</span>
            </div>
          </div>
        </div>
      )}

      {displayedMyClients.length === 0 ? (
        <p className="text-xs text-stone-500 py-4 text-center">
          {clientSearchQuery ? 'No clients match your search.' : 'No clients currently assigned to you.'}
        </p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto">
          {displayedMyClients.map((client) => {
            const showValue = canSeeContractValue(currentUser.role, client.sales_owner_id === currentUser.id);
            const isNewAssignment = newClientTaskIds.has(client.id);
            const openable = !!onOpenClientDashboard;
            return (
              <div
                key={client.id}
                onClick={openable ? () => onOpenClientDashboard!(client.id) : undefined}
                title={openable ? 'Open client dashboard' : undefined}
                className={`p-3 rounded-xl border border-stone-800 bg-stone-900/60 flex items-center justify-between gap-2 ${
                  openable ? 'cursor-pointer hover:border-purple-500/40 hover:bg-stone-900 transition-all' : ''
                }`}
              >
                <div>
                  <p className="text-xs font-bold text-white inline-flex items-center gap-1.5">
                    {client.name}
                    {isNewAssignment && (
                      <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold uppercase bg-purple-600 text-white">
                        New
                      </span>
                    )}
                  </p>
                  <span
                    className="inline-block mt-1 px-1.5 py-0.2 rounded-full text-[9px] font-bold"
                    style={{
                      background: CLIENT_STATUS_META[client.status].bg,
                      color: CLIENT_STATUS_META[client.status].color,
                      border: `1px solid ${CLIENT_STATUS_META[client.status].border}`,
                    }}
                  >
                    {CLIENT_STATUS_META[client.status].label}
                  </span>
                </div>
                <div className="text-right flex items-center gap-2">
                  <div>
                    {showValue && client.contract_value ? (
                      <span className="text-[10px] font-mono text-emerald-400 block">
                        {client.contract_value.toLocaleString()} SAR
                      </span>
                    ) : null}
                    {client.renewal_date && (
                      <span className="text-[10px] font-mono text-stone-500">Renews {client.renewal_date}</span>
                    )}
                  </div>
                  {openable && <ArrowUpRight className="w-3.5 h-3.5 text-purple-400 shrink-0" />}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {onNavigateToModule && clientEscapeModule && (
        <button
          onClick={() => onNavigateToModule(clientEscapeModule)}
          className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-xl text-[11px] font-bold text-purple-200 bg-purple-900/20 hover:bg-purple-800/40 hover:text-white border border-purple-700/30 transition-all"
        >
          <span>Open full client queue</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );

  const tasksSection = showTasks && (
    <div className="p-4 rounded-[18px] space-y-3" style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}>
      <div className="flex items-center justify-between pb-2 border-b border-stone-800">
        <div className="flex items-center gap-2">
          <CheckSquare className="w-4 h-4 text-purple-400" />
          <h3 className="text-xs font-bold text-white">My Tasks & Deadlines</h3>
        </div>
        <div className="flex items-center gap-1.5">
          {overdueTasks.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-red-950/80 text-red-400 border border-red-500/40 font-mono">
              {overdueTasks.length} overdue
            </span>
          )}
          {dueTodayTasks.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-amber-950/80 text-amber-300 border border-amber-500/40 font-mono">
              {dueTodayTasks.length} due today
            </span>
          )}
        </div>
      </div>

      {activeTasks.length === 0 ? (
        <div className="p-6 text-center text-stone-400 text-xs border border-dashed border-stone-800 rounded-xl">
          <CheckCircle2 className="w-6 h-6 text-emerald-400 mx-auto mb-1.5 opacity-80" />
          <p>All clear! No active tasks pending.</p>
        </div>
      ) : (
        <div className="space-y-2 max-h-80 overflow-y-auto">
          {activeTasks.map((task) => {
            const client = clients.find((c) => c.id === task.client_id);
            const overdue = isTaskOverdueForAssignee(task, todayStr);
            const dueToday = isTaskDueToday(task, todayStr);
            return (
              <div
                key={task.id}
                className="p-3 rounded-xl border border-stone-800 hover:border-purple-500/40 bg-stone-900/60 transition-all flex items-center justify-between gap-3"
              >
                <div className="space-y-1 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-bold text-white">{task.title}</span>
                    {overdue && (
                      <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-red-950 text-red-400">Overdue</span>
                    )}
                    {!overdue && dueToday && (
                      <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-amber-950 text-amber-300">Due today</span>
                    )}
                    {(task.revision_count ?? 0) > 0 && (
                      <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-amber-950 text-amber-400">Revision #{task.revision_count}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2.5 text-[11px] text-stone-400">
                    {/* Owner request (2026-11-17): one click on the client's name opens that
                        client's Briefs tab directly (brief + Design Drive link together), with
                        Tasks & Deliverables one tab away for this client's past work — instead of
                        designers having no way to reach either from their own task card. */}
                    {client && onOpenClientDashboard ? (
                      <button
                        type="button"
                        onClick={() => onOpenClientDashboard(client.id, 'briefs')}
                        className="flex items-center gap-1 hover:text-purple-300 hover:underline transition-colors"
                      >
                        <Building2 className="w-3 h-3 text-purple-400" />
                        {client.name}
                      </button>
                    ) : (
                      <span className="flex items-center gap-1">
                        <Building2 className="w-3 h-3 text-purple-400" />
                        {client ? client.name : 'Unassigned client'}
                      </span>
                    )}
                    <span className="flex items-center gap-1 font-mono">
                      <Clock className="w-3 h-3" />
                      {STATUS_LABELS[task.status]}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {!isTaskDone(task.status) && task.status !== 'blocked' && (
                    <button
                      onClick={() => handleAdvanceStatus(task)}
                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-purple-600/30 text-purple-200 hover:bg-purple-600/50 transition-colors"
                    >
                      Advance
                    </button>
                  )}
                  {canDeleteTasks && (
                    <button
                      onClick={() => setDeleteModalTaskIds([task.id])}
                      className="p-1.5 rounded-lg text-red-400 hover:text-red-300 hover:bg-red-950/40 transition-colors"
                      title="Delete Task"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {onNavigateToModule && taskEscapeModule && (
        <button
          onClick={() => onNavigateToModule(taskEscapeModule)}
          className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-xl text-[11px] font-bold text-purple-200 bg-purple-900/20 hover:bg-purple-800/40 hover:text-white border border-purple-700/30 transition-all"
        >
          <span>Open full task board</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );

  const dailyLogSection = (
    <div className="p-4 rounded-[18px] space-y-3" style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}>
      <div className="flex items-center justify-between pb-2 border-b border-stone-800 flex-wrap gap-2">
        <div className="flex items-center gap-2 shrink-0">
          <FileText className="w-4 h-4 text-purple-400" />
          <h3 className="text-xs font-bold text-white whitespace-nowrap">Daily Log</h3>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {myClients.length > 0 && (
            <select
              value={logClientFilter}
              onChange={(e) => setLogClientFilter(e.target.value)}
              className="px-2 py-1.5 rounded-lg text-[11px] bg-stone-900 border border-stone-800 text-white outline-none focus:border-purple-400"
            >
              <option value="all" className="bg-stone-900">All Clients</option>
              {myClients.map((c) => (
                <option key={c.id} value={c.id} className="bg-stone-900">
                  {c.name}
                </option>
              ))}
            </select>
          )}
          <div className="w-40">
            {logDateRangeFilter ? (
              <DateRangeFilterControl
                value={logDateRangeFilter}
                onChange={setLogDateRangeFilter}
                trailing={
                  <button
                    type="button"
                    onClick={() => setLogDateRangeFilter(null)}
                    aria-label="Clear date filter"
                    className="text-stone-500 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                }
              />
            ) : (
              <button
                type="button"
                onClick={() => setLogDateRangeFilter(defaultDateRangeFilterState())}
                title="Select a date or date range to view your Daily Log and Extra Effort entries"
                className="w-full px-2 py-1.5 rounded-lg text-[11px] bg-stone-900 border border-stone-800 text-left text-stone-400 hover:text-white hover:border-purple-400 outline-none"
              >
                Select Date / Range
              </button>
            )}
          </div>
          <button
            onClick={() => {
              setEditingDailyLog(null);
              setCreateLogError(null);
              setIsLoggingDailyActivity(true);
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold text-white shadow-md hover:opacity-90 transition-all"
            style={{ background: 'var(--gradient-badge)', border: '1px solid var(--border-strong)' }}
          >
            <PlusCircle className="w-3.5 h-3.5 text-purple-200" />
            <span>Log Today's Activity</span>
          </button>
        </div>
      </div>

      {isLoggingDailyActivity && (
        <form onSubmit={handleSubmitDailyLog} className="p-3 rounded-xl bg-stone-900/60 border border-stone-800 space-y-2">
          {createLogError && (
            <div className="p-2.5 rounded-lg text-xs flex items-center justify-between gap-3 bg-[rgba(245,163,163,0.15)] border border-[var(--roas-bad)] text-[var(--roas-bad)]">
              <span className="font-semibold">{createLogError}</span>
              <button
                type="button"
                onClick={() => setCreateLogError(null)}
                className="text-xs opacity-70 hover:opacity-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <textarea
            value={dailySummary}
            onChange={(e) => setDailySummary(e.target.value)}
            placeholder="What did you work on today?"
            rows={3}
            className="w-full px-3 py-2 rounded-lg text-xs bg-black/30 border border-stone-800 text-white outline-none focus:border-purple-400"
            autoFocus
          />

          <div>
            <label className="text-[11px] font-semibold text-stone-400 block mb-1">Report Date:</label>
            <input
              type="date"
              required
              value={logDate}
              onChange={(e) => setLogDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-xs bg-black/30 border border-stone-800 text-white outline-none focus:border-purple-400"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-stone-400 block mb-1">Client(s) (optional):</label>
            <DailyLogClientPicker
              clients={clients}
              selectedClientIds={selectedLogClientIds}
              onChange={setSelectedLogClientIds}
            />
          </div>

          {onUploadDailyLogAttachment && (
            <div>
              <label className="text-[11px] font-semibold text-stone-400 block mb-1">Attachments (optional):</label>
              <TaskAttachmentPicker
                files={dailyLogStagedAttachments}
                onChange={setDailyLogStagedAttachments}
                disabled={isSubmittingLog}
              />
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setIsLoggingDailyActivity(false);
                setDailySummary('');
                setCreateLogError(null);
                setDailyLogStagedAttachments([]);
              }}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-stone-400 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmittingLog || !dailySummary.trim()}
              className="px-3.5 py-1.5 rounded-lg text-xs font-bold text-white bg-purple-600 hover:bg-purple-500 disabled:opacity-50 transition-all"
            >
              {isSubmittingLog ? 'Saving...' : 'Save Log'}
            </button>
          </div>
        </form>
      )}

      {!logDateRangeFilter ? (
        <p className="text-xs text-stone-500 py-2 text-center">Select a date or date range above to view your daily logs.</p>
      ) : myRecentLogs.length === 0 ? (
        <p className="text-xs text-stone-500 py-2 text-center">No daily logs in this range.</p>
      ) : (
        <div className="space-y-1.5">
          {myRecentLogs.map((log) => {
            const logClient = log.client_id ? clients.find((c) => c.id === log.client_id) : null;
            const isFutureLog = log.date > todayStr;
            const canEditThisLog = canEditOwnDailyLog(log, currentUser.id);
            return (
              <div key={log.id} className="p-2.5 rounded-lg bg-stone-900/50 border border-stone-800/60 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-stone-500 font-mono text-[10px]">{log.date}</span>
                    {isFutureLog && (
                      <span className="text-[9px] px-1.5 py-0.5 rounded-full font-bold uppercase bg-sky-900/60 text-sky-300 border border-sky-700/50">
                        Future
                      </span>
                    )}
                    {logClient && (
                      <span className="text-[10px] font-bold text-purple-300 bg-purple-950/50 px-1.5 py-0.5 rounded-full border border-purple-800/60">
                        {logClient.name}
                      </span>
                    )}
                  </div>
                  {canEditThisLog && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => setEditingDailyLog(log)}
                        className="p-1 rounded bg-stone-900 text-stone-400 hover:text-white"
                        title="Edit this log"
                      >
                        <Edit2 className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => handleDeleteDailyLogClick(log)}
                        className="p-1 rounded bg-stone-900 text-stone-400 hover:text-red-400"
                        title="Delete this log"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
                <p className="text-stone-200 mt-0.5 whitespace-pre-wrap break-words">{log.summary_text}</p>
                <DailyLogAttachmentsList
                  dailyLogId={log.id}
                  attachments={dailyLogAttachments}
                  users={users}
                  canDelete={canEditThisLog}
                  onDelete={onDeleteDailyLogAttachment}
                />
              </div>
            );
          })}
        </div>
      )}

      {editingDailyLog && (
        <DailyLogEditModal
          log={editingDailyLog}
          clients={clients}
          tasks={tasks}
          onSave={handleSaveEditedDailyLog}
          onClose={() => setEditingDailyLog(null)}
        />
      )}
    </div>
  );

  const extraEffortSection = (
    <div className="p-4 rounded-[18px] space-y-3" style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}>
      <div className="flex items-center justify-between pb-2 border-b border-stone-800 flex-wrap gap-2">
        <div className="flex items-center gap-2 shrink-0">
          <Star className="w-4 h-4 text-amber-300" />
          <h3 className="text-xs font-bold text-white whitespace-nowrap">Log Extra Effort</h3>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* Shares logDateRangeFilter with the Daily Log section above -- picking/clearing it
              here keeps both feeds in sync, since they're reviewed together. */}
          <div className="w-40">
            {logDateRangeFilter ? (
              <DateRangeFilterControl
                value={logDateRangeFilter}
                onChange={setLogDateRangeFilter}
                trailing={
                  <button
                    type="button"
                    onClick={() => setLogDateRangeFilter(null)}
                    aria-label="Clear date filter"
                    className="text-stone-500 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                }
              />
            ) : (
              <button
                type="button"
                onClick={() => setLogDateRangeFilter(defaultDateRangeFilterState())}
                title="Select a date or date range to view your Daily Log and Extra Effort entries"
                className="w-full px-2 py-1.5 rounded-lg text-[11px] bg-stone-900 border border-stone-800 text-left text-stone-400 hover:text-white hover:border-amber-400 outline-none"
              >
                Select Date / Range
              </button>
            )}
          </div>
          <button
            onClick={() => setIsLoggingExtraEffort(true)}
            className="brand-gold-action flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold text-amber-200 bg-amber-950/30 hover:bg-amber-900/40 border border-amber-800/40 transition-all"
            title="Document effort beyond normal task scope"
          >
            <Star className="w-3.5 h-3.5 text-amber-300" />
            <span>Log Extra Effort</span>
          </button>
        </div>
      </div>

      {isLoggingExtraEffort && (
        <form onSubmit={handleSubmitExtraEffort} className="p-3 rounded-xl bg-stone-900/60 border border-stone-800 space-y-2">
          <div>
            <label className="text-[11px] font-semibold text-stone-400 block mb-1">Date:</label>
            <input
              type="date"
              required
              value={extraEffortDate}
              onChange={(e) => setExtraEffortDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-xs bg-black/30 border border-stone-800 text-white outline-none focus:border-amber-400"
            />
          </div>
          <textarea
            value={extraEffortText}
            onChange={(e) => setExtraEffortText(e.target.value)}
            placeholder="Describe the initiative or effort beyond your normal scope..."
            rows={3}
            className="w-full px-3 py-2 rounded-lg text-xs bg-black/30 border border-stone-800 text-white outline-none focus:border-amber-400"
            autoFocus
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setIsLoggingExtraEffort(false);
                setExtraEffortText('');
                setExtraEffortDate(todayStr);
              }}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-stone-400 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmittingExtraEffort || !extraEffortText.trim()}
              className="px-3.5 py-1.5 rounded-lg text-xs font-bold text-white bg-amber-700 hover:bg-amber-600 disabled:opacity-50 transition-all"
            >
              {isSubmittingExtraEffort ? 'Saving...' : 'Save'}
            </button>
          </div>
        </form>
      )}

      {!logDateRangeFilter ? (
        <p className="text-xs text-stone-500 py-2 text-center">Select a date or date range above to view your Extra Effort notes.</p>
      ) : myRecentExtraNotes.length === 0 ? (
        <p className="text-xs text-stone-500 py-2 text-center">Nothing documented in this range.</p>
      ) : (
        <div className="space-y-1.5">
          {myRecentExtraNotes.map((note) =>
            editingExtraNoteId === note.id ? (
              <div key={note.id} className="p-2.5 rounded-lg bg-stone-900/70 border border-amber-800/40 text-xs space-y-2">
                <input
                  type="date"
                  value={editExtraNoteDate}
                  onChange={(e) => setEditExtraNoteDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-black/30 border border-stone-800 text-white outline-none focus:border-amber-400"
                />
                <textarea
                  value={editExtraNoteText}
                  onChange={(e) => setEditExtraNoteText(e.target.value)}
                  rows={2}
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-black/30 border border-stone-800 text-white outline-none focus:border-amber-400"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={cancelEditingExtraNote}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-medium text-stone-400 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSaveExtraNoteEdit(note.id)}
                    disabled={isSavingExtraNoteEdit || !editExtraNoteText.trim()}
                    className="px-3 py-1 rounded-lg text-[11px] font-bold text-white bg-amber-700 hover:bg-amber-600 disabled:opacity-50"
                  >
                    {isSavingExtraNoteEdit ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </div>
            ) : (
              <div key={note.id} className="p-2.5 rounded-lg bg-stone-900/50 border border-stone-800/60 text-xs group">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-stone-500 font-mono text-[10px]">{note.date}</span>
                  {(onUpdateExtraNote || onDeleteExtraNote) && (
                    <div className="flex items-center gap-1 opacity-70 group-hover:opacity-100">
                      {onUpdateExtraNote && (
                        <button
                          type="button"
                          onClick={() => startEditingExtraNote(note)}
                          className="p-1 rounded-md text-stone-500 hover:text-amber-300 transition-colors"
                          title="Edit this note"
                        >
                          <Edit2 className="w-3 h-3" />
                        </button>
                      )}
                      {onDeleteExtraNote && (
                        <button
                          type="button"
                          onClick={() => handleDeleteExtraNoteClick(note.id)}
                          disabled={deletingExtraNoteId === note.id}
                          className="p-1 rounded-md text-stone-500 hover:text-red-400 transition-colors disabled:opacity-50"
                          title="Delete this note"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <p className="text-stone-200 mt-0.5">{note.note_text}</p>
              </div>
            )
          )}
        </div>
      )}
    </div>
  );

  const orderedSections =
    layout === 'client-first'
      ? [clientsSection, tasksSection, dailyLogSection, extraEffortSection]
      : [tasksSection, clientsSection, dailyLogSection, extraEffortSection];

  return (
    <div className="space-y-6" id="my-work-hub">
      {notification && (
        <div
          className={`p-3.5 rounded-xl text-xs flex items-center justify-between gap-3 shadow-lg transition-all ${
            notification.type === 'success'
              ? 'bg-[rgba(169,245,193,0.15)] border border-[var(--roas-good)] text-[var(--roas-good)]'
              : 'bg-[rgba(245,163,163,0.15)] border border-[var(--roas-bad)] text-[var(--roas-bad)]'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span className="font-semibold">{notification.text}</span>
          </div>
          <button onClick={() => setNotification(null)} className="text-xs opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header */}
      <div
        className="p-4 rounded-[18px] flex flex-col md:flex-row md:items-center justify-between gap-4"
        style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}
      >
        <div className="flex items-center gap-3">
          <div
            className="w-11 h-11 rounded-xl flex items-center justify-center font-bold text-white shadow-md shrink-0"
            style={{ background: 'var(--gradient-badge)', border: '1px solid var(--border-strong)' }}
          >
            {currentUser.name.charAt(0)}
          </div>
          <div>
            <h2 className="text-base font-bold text-white">Welcome, {currentUser.name}</h2>
            <p className="text-xs text-stone-400 mt-0.5">
              {roleInfo.englishTitle} • {todayStr}
            </p>
          </div>
        </div>

        <button
          onClick={() => setIsPerformanceOpen(true)}
          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-emerald-200 bg-emerald-900/20 hover:bg-emerald-800/40 hover:text-white border border-emerald-700/30 transition-all"
        >
          <Gauge className="w-3.5 h-3.5" />
          <span>My Performance</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Sections, ordered by layout */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {orderedSections.map((section, i) => (
          <React.Fragment key={i}>{section}</React.Fragment>
        ))}
      </div>

      {isPerformanceOpen && (
        <EmployeePerformancePage
          employee={currentUser}
          clients={clients}
          tasks={tasks}
          taskAssignees={taskAssignees}
          assignments={assignments}
          capacityLogs={capacityLogs}
          taskTypes={taskTypes}
          onClose={() => setIsPerformanceOpen(false)}
        />
      )}

      {deleteModalTaskIds && (() => {
        const preview = computeTaskDeletionPreview(deleteModalTaskIds, tasks, taskComments, taskAttachments);
        const taskNames = deleteModalTaskIds.map((id) => tasks.find((t) => t.id === id)?.title || id);
        return (
          <TaskDeleteConfirmModal
            taskNames={taskNames}
            subtaskCount={preview.subtaskCount}
            commentCount={preview.commentCount}
            attachmentCount={preview.attachmentCount}
            isDeleting={isDeletingTasks}
            error={deleteError}
            onConfirm={handleConfirmDeleteTasks}
            onClose={() => {
              setDeleteModalTaskIds(null);
              setDeleteError(null);
            }}
          />
        );
      })()}
    </div>
  );
};
