import React, { useState, useMemo, useEffect } from 'react';
import {
  Calendar,
  Clock,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  PlayCircle,
  CheckSquare,
  Building2,
  Layers,
  User,
  Users,
  ChevronRight,
  ChevronLeft,
  X,
  FileText,
  Filter,
  Search,
  PlusCircle,
  ExternalLink,
  ShieldAlert,
  ArrowRight,
  TrendingUp,
  Tag,
  Briefcase,
  Send,
  HelpCircle,
  MessageSquare,
  ArrowUpRight,
  Check,
  Star,
  Link2,
  Edit2,
  Trash2,
} from 'lucide-react';
import {
  TaskRecord,
  UserRecord,
  ClientRecord,
  BriefRecord,
  DailyLogRecord,
  DailyLogAttachmentRecord,
  ExtraNoteRecord,
  TaskStatus,
  TaskPriority,
  TaskAssigneeRecord,
  TaskAttachmentRecord,
  TaskCommentRecord,
  TaskTypeRecord,
  UserRole,
} from '../types/database';
import { getTodayStr, isTaskDueToday, isTaskOverdueForAssignee, isTaskWorkloadOpen, sortTasksByPriorityThenDueDate, countDeliveredTodayByActor, sumDeliveredTodayPointsByActor, DeliveryEventRow } from '../lib/employeeWork';
import { isActiveEmployee, canHardDeleteTasks } from '../lib/permissions';
import { TEAM_LEAD_ROLES, resolveDailyWorkCapacityLimit, isCreativeCapacityRole } from '../lib/capacity';
import { buildTaskTypePointsMap } from '../lib/taskTypePoints';
import { resolveDailyTaskTarget } from '../lib/designerScheduling';
import { TASK_STATUS_ORDER, isTaskDone, canCloseTask, canSubmitTaskForClosing, canShowDoneLink, parseDoneLinks, resolveTaskAssigneeIds } from '../lib/taskLifecycle';
import { computeTaskDeletionPreview, collectTaskSubtreeIds, StagedTaskAttachment } from '../lib/taskOperations';
import { canEditOwnDailyLog } from '../lib/dailyLogs';
import { DateRangeFilterState, defaultDateRangeFilterState, resolveDateRangeFilter } from '../lib/dateRangePresets';
import { SearchableMultiSelect } from './SearchableMultiSelect';
import { DailyLogClientPicker } from './DailyLogClientPicker';
import { DailyLogEditModal } from './DailyLogEditModal';
import { DailyLogAttachmentsPreview } from './DailyLogAttachmentsPreview';
import { DailyLogAttachmentsList } from './DailyLogAttachmentsList';
import { DateRangeFilterControl } from './DateRangeFilterControl';
import { TaskAttachmentPicker } from './TaskAttachmentPicker';
import { TaskDeleteConfirmModal } from './TaskDeleteConfirmModal';
import { getErrorMessage } from '../lib/errorMessage';

interface DailyOperationsModuleProps {
  tasks: TaskRecord[];
  // Real multi-assignee membership — see resolveTaskAssigneeIds. Every "is this task this
  // employee's" filter below must go through it, never tasks.assigned_to alone (visibility
  // audit finding: a co-assignee added after the first was invisible to every filter here).
  taskAssignees?: TaskAssigneeRecord[];
  // Recent completed transitions (see App.tsx's taskDeliveryEvents). Drives the
  // Delivered-today count by actor, so a re-delivery on a later day still counts that day.
  taskDeliveryEvents?: DeliveryEventRow[];
  // Already RLS-scoped (App.tsx's global state, loaded once via loadData()) — handed straight to
  // DailyLogAttachmentsPreview per log, never re-fetched here.
  taskAttachments?: TaskAttachmentRecord[];
  // Only read for computeTaskDeletionPreview's own count below (Task Delete confirm modal) —
  // same already-RLS-scoped App.tsx state CrossTeamTaskBoard.tsx uses for the exact same purpose.
  taskComments?: TaskCommentRecord[];
  // Creative points system (owner's brief, 2026-12-01) — admin-editable points now live on
  // task_types.points, resolved live here, same as everywhere else (CapacityManagement.tsx,
  // EmployeePerformancePage.tsx).
  taskTypes: TaskTypeRecord[];
  // App.tsx now only bulk-loads comments/attachments for still-open tasks (see its own comment on
  // loadedTaskThreadIdsRef) — called the moment a task's Details modal opens, and again with the
  // whole selection right before the bulk-delete preview needs real counts, so a closed/archived
  // task still shows its actual thread/count instead of nothing or 0.
  onEnsureTaskThreadLoaded?: (taskId: string) => void;
  onEnsureTaskThreadsLoaded?: (taskIds: string[]) => void;
  users: UserRecord[];
  taskDirectoryUsers: UserRecord[];
  clients: ClientRecord[];
  briefs: BriefRecord[];
  dailyLogs: DailyLogRecord[];
  // The daily log's OWN attachments (whoever filled in the log attached these directly) — distinct
  // from DailyLogAttachmentsPreview above, which shows attachments already on the log's LINKED
  // tasks. Optional: a parent that doesn't pass these simply never shows the picker/list.
  dailyLogAttachments?: DailyLogAttachmentRecord[];
  extraNotes?: ExtraNoteRecord[];
  currentUser: UserRecord;
  onUpdateTaskStatus: (taskId: string, newStatus: TaskStatus) => Promise<void>;
  onUpdateTask: (taskId: string, updates: Partial<TaskRecord>) => Promise<void>;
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
  onCreateExtraNote?: (noteData: {
    user_id: string;
    date: string;
    note_text: string;
    category: string;
  }) => Promise<void>;
  // "Today" for the Delivered-today card — Africa/Cairo's current date, the same authority
  // get_server_today() backs elsewhere (see getServerToday's own comment in
  // src/lib/taskOperations.ts). Fetched once on mount; falls back to the browser's own local
  // today (getTodayStr()) if absent or the call fails — unlike the designer-scheduling
  // suggester's own stricter posture (never shows without it), this card always has something to
  // show.
  onGetServerToday?: () => Promise<string>;
  // Task hard delete (delete_tasks() RPC) — same handler App.tsx already passes into
  // CrossTeamTaskBoard.tsx, wired in here too so executive/head_of_technical can delete a task
  // without having to leave this screen (e.g. the Blockers tab below). Optional and
  // role-re-checked below via canHardDeleteTasks: absent or wrong role, the delete affordance
  // simply never renders — never a silent no-op button.
  onHardDeleteTasks?: (taskIds: string[]) => Promise<void>;
}

export type OperationSubTab = 'daily_view' | 'my_tasks' | 'blockers' | 'daily_activity' | 'manager_view';

export const DailyOperationsModule: React.FC<DailyOperationsModuleProps> = ({
  tasks,
  taskAssignees = [],
  taskDeliveryEvents = [],
  taskAttachments = [],
  taskComments = [],
  taskTypes,
  onEnsureTaskThreadLoaded,
  onEnsureTaskThreadsLoaded,
  users,
  taskDirectoryUsers,
  clients,
  briefs,
  dailyLogs,
  dailyLogAttachments = [],
  extraNotes = [],
  currentUser,
  onUpdateTaskStatus,
  onUpdateTask,
  onCreateDailyLog,
  onUpdateDailyLog,
  onDeleteDailyLog,
  onUploadDailyLogAttachment,
  onDeleteDailyLogAttachment,
  onCreateExtraNote,
  onGetServerToday,
  onHardDeleteTasks,
}) => {
  // Navigation between sub views
  const [activeSubTab, setActiveSubTab] = useState<OperationSubTab>('daily_view');

  // Delivered-today card's "today" — Africa/Cairo via the server, never the browser's own clock/
  // timezone, when available (see onGetServerToday's own comment on the props interface above).
  const [serverTodayStr, setServerTodayStr] = useState<string | null>(null);
  useEffect(() => {
    if (!onGetServerToday) return;
    let cancelled = false;
    onGetServerToday()
      .then((today) => {
        if (!cancelled) setServerTodayStr(today);
      })
      .catch(() => {
        /* falls back to the browser-local todayStr below */
      });
    return () => {
      cancelled = true;
    };
  }, [onGetServerToday]);

  // Selected Employee filter (defaults to currentUser, can be changed by managers/team leads).
  // This one drives every single-actor tab/action (daily_view, my_tasks, blockers, "Log Today's
  // Activity", "Log Extra Effort") — those only ever make sense for one person at a time.
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>(currentUser.id);

  // Daily Logs & Standup tab only: lets a manager/team lead add MORE teammates to the feed on
  // top of the Active Employee above, so they can review several people's logs together instead
  // of switching one at a time. The Active Employee is always included (via lockedIds below) so
  // toggling nobody here keeps the exact behavior from before this existed.
  const [extraLogEmployeeIds, setExtraLogEmployeeIds] = useState<string[]>([]);

  // Filters for My Tasks
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Modals state
  const [selectedTaskDetails, setSelectedTaskDetails] = useState<TaskRecord | null>(null);
  const [blockerModalTask, setBlockerModalTask] = useState<TaskRecord | null>(null);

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
  // Back-fill a task's comments/attachments the moment its Details modal opens — App.tsx only
  // bulk-loads threads for still-open tasks (see loadedTaskThreadIdsRef's own comment), so a
  // closed/archived task's thread otherwise wouldn't be in state at all until this fires.
  useEffect(() => {
    if (selectedTaskDetails?.id) {
      onEnsureTaskThreadLoaded?.(selectedTaskDetails.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTaskDetails?.id]);
  const handleConfirmDeleteTasks = async () => {
    if (!deleteModalTaskIds || !onHardDeleteTasks) return;
    setIsDeletingTasks(true);
    setDeleteError(null);
    try {
      await onHardDeleteTasks(deleteModalTaskIds);
      if (selectedTaskDetails && deleteModalTaskIds.includes(selectedTaskDetails.id)) {
        setSelectedTaskDetails(null);
      }
      setDeleteModalTaskIds(null);
    } catch (err) {
      setDeleteError(getErrorMessage(err, 'Unable to delete the selected task(s).'));
    } finally {
      setIsDeletingTasks(false);
    }
  };
  // Done Link draft, synced whenever a different task's details open — same pattern as
  // CrossTeamTaskBoard.tsx's own Drive/Done Link drafts.
  const [doneLinkDraft, setDoneLinkDraft] = useState('');
  const [isSavingDoneLink, setIsSavingDoneLink] = useState(false);
  useEffect(() => {
    setDoneLinkDraft(selectedTaskDetails?.done_link || '');
  }, [selectedTaskDetails?.id]);
  const [blockerReason, setBlockerReason] = useState('');
  const [isLoggingDailyActivity, setIsLoggingDailyActivity] = useState(false);

  // Daily Log Form State
  const [dailySummary, setDailySummary] = useState('');
  const [selectedLinkedTasks, setSelectedLinkedTasks] = useState<string[]>([]);
  const [logDate, setLogDate] = useState(getTodayStr());
  // Multi-client create form — one daily_logs row gets written per selected client (see
  // handleSubmitDailyLog below); empty selection keeps the original "not specific to one client"
  // behavior.
  const [selectedLogClientIds, setSelectedLogClientIds] = useState<string[]>([]);
  const [createLogError, setCreateLogError] = useState<string | null>(null);
  const [logClientFilter, setLogClientFilter] = useState('all');
  // Shared date-range filter for both the Daily Logs feed and the Extra Effort feed below. null
  // means "nothing picked yet" -- see the UX requirement note by relevantDailyLogs/relevantExtraNotes:
  // both feeds stay hidden until a day or range is explicitly chosen, they never dump everything.
  const [logDateRangeFilter, setLogDateRangeFilter] = useState<DateRangeFilterState | null>(null);
  const resolvedLogDateRange = useMemo(
    () => (logDateRangeFilter ? resolveDateRangeFilter(logDateRangeFilter) : null),
    [logDateRangeFilter]
  );
  const [isSubmittingLog, setIsSubmittingLog] = useState(false);
  // Editing an existing log opens DailyLogEditModal (a separate single-row form, rendered below)
  // rather than reusing this multi-client create modal.
  const [editingDailyLog, setEditingDailyLog] = useState<DailyLogRecord | null>(null);
  // Files staged in the create form before the log row(s) exist — uploaded to every newly-created
  // log id right after handleSubmitDailyLog's rows succeed. Same pattern as MyWorkHub.tsx.
  const [dailyLogStagedAttachments, setDailyLogStagedAttachments] = useState<StagedTaskAttachment[]>([]);

  // Extra Effort Log Form State — the genuine "document initiative beyond
  // normal task scope" entry point. Distinct category from the incidental
  // 'blocker' notes the blocker-resolution flow auto-logs below, so the
  // Employee Performance score's initiative indicator only counts
  // voluntarily-documented effort, not routine blocker bookkeeping.
  const [isLoggingExtraEffort, setIsLoggingExtraEffort] = useState(false);
  const [extraEffortText, setExtraEffortText] = useState('');
  const [extraEffortDate, setExtraEffortDate] = useState(getTodayStr());
  const [isSubmittingExtraEffort, setIsSubmittingExtraEffort] = useState(false);

  // Notification toast
  const [notification, setNotification] = useState<{ text: string; type: 'success' | 'info' | 'error' } | null>(null);

  const showNotification = (text: string, type: 'success' | 'info' | 'error' = 'success') => {
    setNotification({ text, type });
    setTimeout(() => setNotification(null), 3800);
  };

  // Determine permissions: Is current user a Team Lead or Manager? marketing_manager included —
  // its cross-cutting Creative-pool oversight (see teamMembers below) is manager-shaped access
  // too, matching the same pattern already established for it elsewhere (Task Board's
  // Creative-only filter, assignable_employees()-scoped access).
  const isManagerOrLead = useMemo(() => {
    const managerRoles: UserRole[] = [
      'executive',
      'head_of_technical',
      'marketing_manager',
      ...TEAM_LEAD_ROLES,
    ];
    return managerRoles.includes(currentUser.role);
  }, [currentUser.role]);

  // If currentUser changes, ensure selectedEmployeeId stays aligned if not in manager mode
  const effectiveEmployee = useMemo(() => {
    return users.find((u) => u.id === selectedEmployeeId) || currentUser;
  }, [users, selectedEmployeeId, currentUser]);

  // Today's date string (YYYY-MM-DD)
  const todayStr = useMemo(() => getTodayStr(), []);

  // Delivered-today card — Africa/Cairo's "today" when the server call succeeded, else the
  // browser-local fallback above (see onGetServerToday's own comment).
  const effectiveTodayStr = serverTodayStr || todayStr;
  const deliveredToday = useMemo(
    () => countDeliveredTodayByActor(effectiveEmployee.id, taskDeliveryEvents, taskAssignees, effectiveTodayStr),
    [taskDeliveryEvents, taskAssignees, effectiveEmployee.id, effectiveTodayStr]
  );
  const dailyTaskTarget = useMemo(() => resolveDailyTaskTarget(effectiveEmployee), [effectiveEmployee]);
  const taskTypePointsMap = useMemo(() => buildTaskTypePointsMap(taskTypes), [taskTypes]);
  // Creative points system (owner's brief, 2026-12-01) — employee-facing "Delivered Today" card,
  // points instead of (really: alongside) plain task count. Same event-sourced data as
  // deliveredToday above, just summed as points — see sumDeliveredTodayPointsByActor's own
  // comment for why this never double-counts a task delivered more than once today, and why a
  // task-type edit on an already-delivered task is picked up on the next render, not frozen.
  // Added as its own figure rather than replacing dailyTaskTarget's units (tasks/day, admin-set) —
  // see CapacityManagement.tsx's identical reasoning on this same owner's-decision point.
  const pointsToday = useMemo(
    () =>
      isCreativeCapacityRole(effectiveEmployee.role)
        ? sumDeliveredTodayPointsByActor(effectiveEmployee.id, taskDeliveryEvents, taskAssignees, tasks, effectiveTodayStr, taskTypePointsMap)
        : 0,
    [taskDeliveryEvents, taskAssignees, tasks, effectiveEmployee.id, effectiveEmployee.role, effectiveTodayStr, taskTypePointsMap]
  );

  // Helper date functions — shared with MyWorkHub.tsx via lib/employeeWork.ts. isOverdue uses
  // isTaskOverdueForAssignee (not the plain isTaskOverdue): only Workload-open statuses can ever
  // be Overdue, and neither can a revision (revision_count > 0) even past its unmoved due_date —
  // see that function's own comment.
  const isOverdue = (task: TaskRecord) => isTaskOverdueForAssignee(task, todayStr);
  const isDueToday = (task: TaskRecord) => isTaskDueToday(task, todayStr);

  // 1. All tasks assigned to the effective employee — real task_assignees membership, not just
  // the legacy single assigned_to column (visibility audit: a co-assignee added after the first
  // was previously invisible here).
  const employeeTasks = useMemo(() => {
    return tasks.filter((t) => resolveTaskAssigneeIds(t.id, taskAssignees, t.assigned_to).includes(effectiveEmployee.id));
  }, [tasks, taskAssignees, effectiveEmployee.id]);

  // Sorted employee tasks: Priority (Urgent first), then Due Date (closest first)
  const sortedEmployeeTasks = useMemo(() => sortTasksByPriorityThenDueDate(employeeTasks), [employeeTasks]);

  // Tasks completed on whichever date the Daily Log modal currently has
  // selected (not hardcoded to literal-today, so retroactively logging a
  // past day still gets the right suggestion). Drives both the "Link tasks"
  // checklist highlight/pre-check and the auto-suggested summary draft.
  const tasksCompletedOnLogDate = useMemo(() => {
    return employeeTasks.filter(
      (t) => isTaskDone(t.status) && t.completed_at?.split('T')[0] === logDate
    );
  }, [employeeTasks, logDate]);

  // Checklist display order for the Daily Log modal: today's (well,
  // logDate's) completions surfaced first, everything else keeps its usual
  // priority/due-date order below. Does not affect sortedEmployeeTasks
  // itself, which several other views (My Tasks, KPI counts) rely on.
  const dailyLogChecklistTasks = useMemo(() => {
    const completedIds = new Set(tasksCompletedOnLogDate.map((t) => t.id));
    return [...sortedEmployeeTasks].sort((a, b) => {
      const aCompleted = completedIds.has(a.id) ? 1 : 0;
      const bCompleted = completedIds.has(b.id) ? 1 : 0;
      return bCompleted - aCompleted;
    });
  }, [sortedEmployeeTasks, tasksCompletedOnLogDate]);

  // Auto-suggestion: pre-check logDate's completions and draft a starting
  // summary sentence — but only while the form is still untouched, so a
  // preserved draft (Cancel/X don't reset this modal's state) is never
  // clobbered.
  useEffect(() => {
    if (!isLoggingDailyActivity) return;
    if (dailySummary.trim() || selectedLinkedTasks.length > 0) return;
    if (tasksCompletedOnLogDate.length === 0) return;

    setSelectedLinkedTasks(tasksCompletedOnLogDate.map((t) => t.id));
    setDailySummary(`Completed: ${tasksCompletedOnLogDate.map((t) => t.title).join(', ')}.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoggingDailyActivity, logDate, tasksCompletedOnLogDate]);

  // Filtered employee tasks based on search & filters
  const filteredEmployeeTasks = useMemo(() => {
    return sortedEmployeeTasks.filter((task) => {
      if (statusFilter !== 'all' && task.status !== statusFilter) return false;
      if (priorityFilter !== 'all' && task.priority !== priorityFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const client = clients.find((c) => c.id === task.client_id);
        const matchTitle = task.title.toLowerCase().includes(q);
        const matchDesc = task.description?.toLowerCase().includes(q) || false;
        const matchClient = client?.name.toLowerCase().includes(q) || false;
        if (!matchTitle && !matchDesc && !matchClient) return false;
      }
      return true;
    });
  }, [sortedEmployeeTasks, statusFilter, priorityFilter, searchQuery, clients]);

  // 2. DAILY WORK VIEW CALCULATIONS (Today's Agenda, Overdue, Priority Focus)
  const overdueTasks = useMemo(() => {
    return sortedEmployeeTasks.filter(isOverdue);
  }, [sortedEmployeeTasks, todayStr]);

  const dueTodayTasks = useMemo(() => {
    return sortedEmployeeTasks.filter(isDueToday);
  }, [sortedEmployeeTasks, todayStr]);

  const priorityFirstTasks = useMemo(() => {
    return sortedEmployeeTasks.filter(
      (t) => (t.priority === 'urgent' || t.priority === 'high') && !isTaskDone(t.status)
    );
  }, [sortedEmployeeTasks]);

  const inProgressTasks = useMemo(() => {
    return sortedEmployeeTasks.filter((t) => t.status === 'in_progress');
  }, [sortedEmployeeTasks]);

  const blockedEmployeeTasks = useMemo(() => {
    return sortedEmployeeTasks.filter((t) => t.status === 'blocked');
  }, [sortedEmployeeTasks]);

  // Revisions: workload-open AND previously delivered at least once (revision_count > 0) — real
  // work the client sent back, shown separately from "What to do today" so it's clear which
  // tasks are a second (or third...) pass rather than first-time work.
  const revisionTasks = useMemo(() => {
    return sortedEmployeeTasks.filter((t) => isTaskWorkloadOpen(t.status) && (t.revision_count ?? 0) > 0);
  }, [sortedEmployeeTasks]);

  // 3. TEAM / MANAGER VIEW CALCULATIONS
  // Team members accessible under current user's RLS scope
  const teamMembers = useMemo(() => {
    let result: UserRecord[];
    if (currentUser.role === 'executive' || currentUser.role === 'head_of_technical') {
      result = users.filter((u) => u.role !== 'client');
    } else if (currentUser.role === 'am_team_lead') {
      result = users.filter(
        (u) =>
          u.team === 'Account Management' ||
          u.manager_id === currentUser.id ||
          u.role === 'graphic_designer' ||
          u.role === 'video_editor' ||
          u.id === currentUser.id
      );
    } else if (
      currentUser.role === 'seo_team_lead' ||
      currentUser.role === 'media_buying_team_lead' ||
      currentUser.role === 'social_media_team_lead'
    ) {
      result = users.filter(
        (u) =>
          (currentUser.team && u.team === currentUser.team) ||
          u.manager_id === currentUser.id ||
          u.role === 'graphic_designer' ||
          u.role === 'video_editor' ||
          u.id === currentUser.id
      );
    } else if (currentUser.role === 'graphic_designer' || currentUser.role === 'video_editor') {
      // Shared creative peers for Graphic Designer & Video Editor
      result = users.filter((u) => u.role === 'graphic_designer' || u.role === 'video_editor' || u.id === currentUser.id);
    } else if (currentUser.role === 'marketing_manager') {
      // Cross-cutting Creative-pool oversight — not a team lead of graphic_designer/video_editor,
      // but has manager-shaped access to that pool the same way it does elsewhere (Task Board's
      // Creative-only filter, assignable_employees()-scoped assignment rights).
      result = users.filter((u) => u.role === 'graphic_designer' || u.role === 'video_editor' || u.id === currentUser.id);
    } else {
      result = [currentUser];
    }
    // Executive and Head of Technical never receive task assignments, so they
    // never belong in this workload/team-member list — even when the viewer
    // is one of them. ai_engineer is a real, task-assigned operational role
    // (see departmentStaffing.ts) and is deliberately NOT excluded here.
    // Pending and deactivated employees are excluded too — neither can ever be
    // the logged-in currentUser, so this never filters out "yourself".
    return result.filter((u) => u.role !== 'executive' && u.role !== 'head_of_technical' && isActiveEmployee(u));
  }, [users, currentUser]);

  // teamMembers can shrink (a report leaves, a permission scope changes) — never leave a stale
  // pick from extraLogEmployeeIds pointing at someone no longer selectable, mirroring the same
  // reset pattern used for the Tasks Board's assignee/employee filters.
  useEffect(() => {
    if (extraLogEmployeeIds.length === 0) return;
    const validIds = new Set(teamMembers.map((m) => m.id));
    setExtraLogEmployeeIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [teamMembers]);

  // All blockers across visible tasks for Blockers Hub — a blocked task with ANY real assignee
  // (task_assignees membership, not just the legacy column) on this team is included.
  const allVisibleBlockers = useMemo(() => {
    const visibleMemberIds = new Set(teamMembers.map((m) => m.id));
    return tasks.filter((t) => {
      if (t.status !== 'blocked') return false;
      const assigneeIds = resolveTaskAssigneeIds(t.id, taskAssignees, t.assigned_to);
      return assigneeIds.length === 0 || assigneeIds.some((id) => visibleMemberIds.has(id));
    });
  }, [tasks, taskAssignees, teamMembers]);

  // Employee workload metrics for manager
  const teamWorkloadSummary = useMemo(() => {
    return teamMembers.map((member) => {
      const memberTasks = tasks.filter((t) => resolveTaskAssigneeIds(t.id, taskAssignees, t.assigned_to).includes(member.id));
      // Workload-open (todo/in_progress/blocked/edit) feeds the active count and the capacity
      // rate below — a duplicated Edit-column task counts as active workload, same as any other
      // open task (owner decision, 2026-11-08).
      const active = memberTasks.filter((t) => isTaskWorkloadOpen(t.status));
      const completed = memberTasks.filter((t) => isTaskDone(t.status));
      const overdue = memberTasks.filter(isOverdue);
      const blocked = memberTasks.filter((t) => t.status === 'blocked');
      const editing = memberTasks.filter((t) => t.status === 'edit');
      const limit = resolveDailyWorkCapacityLimit(member);
      // Team leads may genuinely have a limit of 0 (no tracked buffer) — not
      // an error, just nothing to compute a rate against.
      const isUntracked = limit === 0;
      const rate = isUntracked ? 0 : Math.round((active.length / limit) * 100);
      const deliveredToday = countDeliveredTodayByActor(member.id, taskDeliveryEvents, taskAssignees, effectiveTodayStr);
      const dailyTarget = resolveDailyTaskTarget(member);
      // Same points figure as the self-view card above, for the manager's per-member summary —
      // see pointsToday's own comment.
      const pointsToday = isCreativeCapacityRole(member.role)
        ? sumDeliveredTodayPointsByActor(member.id, taskDeliveryEvents, taskAssignees, tasks, effectiveTodayStr, taskTypePointsMap)
        : 0;

      return {
        member,
        memberTasks,
        activeCount: active.length,
        completedCount: completed.length,
        overdueCount: overdue.length,
        blockedCount: blocked.length,
        editingCount: editing.length,
        deliveredToday,
        pointsToday,
        dailyTarget,
        limit,
        isUntracked,
        rate,
      };
    });
  }, [teamMembers, tasks, taskAssignees, taskDeliveryEvents, todayStr, effectiveTodayStr, taskTypePointsMap]);

  // Daily Logs filtered for current employee or team — sorted by the log's own `date` (newest
  // first), then by `created_at` as a tiebreaker for logs sharing the same date, so a backdated
  // or future-dated entry sits where its date says, not wherever it happened to be inserted.
  // Active Employee + whoever was added via the Daily Logs tab's own multi-select — the Active
  // Employee always stays in (see lockedIds on that control), so not touching it keeps the exact
  // single-employee feed this showed before extraLogEmployeeIds existed.
  const relevantLogEmployeeIds = useMemo(() => {
    return new Set([effectiveEmployee.id, ...extraLogEmployeeIds]);
  }, [effectiveEmployee.id, extraLogEmployeeIds]);

  // UX requirement: the feed stays empty (with a "pick a date" prompt, see the Logs Feed render
  // below) until a specific date or date range is chosen — never dumps every log for the selected
  // employee(s) at once. logDateRangeFilter === null is treated as "nothing chosen yet".
  const relevantDailyLogs = useMemo(() => {
    if (!resolvedLogDateRange) return [];
    const { start, end } = resolvedLogDateRange;
    return dailyLogs
      .filter((log) => {
        if (!relevantLogEmployeeIds.has(log.user_id)) return false;
        if (logClientFilter !== 'all' && log.client_id !== logClientFilter) return false;
        if (log.date < start || log.date > end) return false;
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date) || (b.created_at || '').localeCompare(a.created_at || ''));
  }, [dailyLogs, relevantLogEmployeeIds, logClientFilter, resolvedLogDateRange]);

  // Same hidden-until-picked rule applies to Extra Effort notes (extra_notes) — previously this
  // screen had no Extra Effort feed at all (only the submission form), which is a separate gap
  // from this one. 'blocker' category notes are excluded, same convention MyWorkHub.tsx already
  // uses -- those are internal bookkeeping written alongside a blocked task, not a real Extra
  // Effort entry meant for review here.
  const relevantExtraNotes = useMemo(() => {
    if (!resolvedLogDateRange) return [];
    const { start, end } = resolvedLogDateRange;
    return extraNotes
      .filter((note) => {
        if (!relevantLogEmployeeIds.has(note.user_id)) return false;
        if (note.category === 'blocker') return false;
        if (note.date < start || note.date > end) return false;
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date) || (b.created_at || '').localeCompare(a.created_at || ''));
  }, [extraNotes, relevantLogEmployeeIds, resolvedLogDateRange]);

  // Handlers for task status
  const handleAdvanceStatus = async (taskId: string, currentStatus: TaskStatus) => {
    // Never advances into 'closed' — isTaskDone(currentStatus) already excludes 'completed' from
    // ever reaching this point via the render-side guards below, so this only ever walks
    // todo -> in_progress -> completed. Closing is a separate, gated action (see handleCloseTask
    // below), not something this generic advance button can reach. 'edit' is never a step this
    // button walks through either (TASK_STATUS_ORDER excludes it) — a task in the Edit column
    // simply has no Advance Status control shown for it (see the render-side guard).
    const currentIndex = TASK_STATUS_ORDER.indexOf(currentStatus);
    if (currentIndex >= 0 && currentIndex < TASK_STATUS_ORDER.length - 1) {
      const nextStatus = TASK_STATUS_ORDER[currentIndex + 1];
      if (nextStatus === 'closed') return;
      try {
        await onUpdateTaskStatus(taskId, nextStatus);
        showNotification(`Task status updated to "${getStatusLabel(nextStatus)}".`);
      } catch (err) {
        showNotification('An error occurred while updating the task status.', 'error');
      }
    }
  };

  const handleQuickStatusChange = async (taskId: string, targetStatus: TaskStatus) => {
    try {
      await onUpdateTaskStatus(taskId, targetStatus);
      showNotification(`Task status changed to "${getStatusLabel(targetStatus)}".`);
    } catch (err) {
      showNotification('Unable to update task status.', 'error');
    }
  };

  // Dedicated, gated action for the one transition every other status change above is NOT gated
  // for — matches CrossTeamTaskBoard.tsx's own handleMoveStatus 'closed' guard and
  // tasks_update_rls's server-side check.
  const handleCloseTask = async (task: TaskRecord) => {
    if (!canCloseTask(task, currentUser, taskAssignees) || !canSubmitTaskForClosing(task)) {
      showNotification(
        !canSubmitTaskForClosing(task)
          ? 'This task must reach Completed before it can be closed.'
          : "Only the task's creator, any current assignee, or Executive/Head of Technical/AI Engineer can close it.",
        'error'
      );
      return;
    }
    try {
      await onUpdateTaskStatus(task.id, 'closed');
      showNotification(`"${task.title}" closed.`);
    } catch (err) {
      showNotification('Unable to close the task.', 'error');
    }
  };

  const handleSaveDoneLink = async () => {
    if (!selectedTaskDetails) return;
    const nextValue = doneLinkDraft.trim() || null;
    setIsSavingDoneLink(true);
    try {
      await onUpdateTask(selectedTaskDetails.id, { done_link: nextValue });
      setSelectedTaskDetails({ ...selectedTaskDetails, done_link: nextValue });
      showNotification('Done Link saved.');
    } catch (err) {
      showNotification('Unable to save the Done Link.', 'error');
    } finally {
      setIsSavingDoneLink(false);
    }
  };

  // Handler to mark task as Blocked with reason
  const handleConfirmBlocker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!blockerModalTask) return;

    try {
      const newDesc = blockerReason.trim()
        ? `[Blocker: ${blockerReason.trim()}] ${blockerModalTask.description || ''}`
        : blockerModalTask.description;

      await onUpdateTask(blockerModalTask.id, {
        status: 'blocked',
        description: newDesc,
      });

      // Optionally record in extra_notes table if available
      if (onCreateExtraNote && blockerReason.trim()) {
        await onCreateExtraNote({
          user_id: currentUser.id,
          date: todayStr,
          note_text: `Task blocked: "${blockerModalTask.title}" — ${blockerReason.trim()}`,
          category: 'blocker',
        });
      }

      setBlockerModalTask(null);
      setBlockerReason('');
      showNotification('Blocker documented and task marked as Blocked.', 'info');
    } catch (err) {
      showNotification('Failed to document the blocker.', 'error');
    }
  };

  // Handler to unblock / resolve blocker
  const handleResolveBlocker = async (task: TaskRecord) => {
    try {
      await onUpdateTask(task.id, {
        status: 'in_progress',
      });
      showNotification(`Blocker resolved — work resumed on "${task.title}".`, 'success');
    } catch (err) {
      showNotification('Unable to resolve the blocker.', 'error');
    }
  };

  // Daily Activity Submission Handler — writes one daily_logs row per selected client (or a
  // single client_id: null row when none are selected). Each insert is awaited independently
  // (Promise.allSettled) so a partial failure never silently drops a client: the form stays open
  // with only the failed clients still selected, and the error names them.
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
            user_id: effectiveEmployee.id,
            date: logDate,
            summary_text: dailySummary.trim(),
            linked_task_ids: selectedLinkedTasks,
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
        setSelectedLinkedTasks([]);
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
    if (!extraEffortText.trim() || !onCreateExtraNote) return;

    setIsSubmittingExtraEffort(true);
    try {
      await onCreateExtraNote({
        user_id: effectiveEmployee.id,
        date: extraEffortDate,
        note_text: extraEffortText.trim(),
        category: 'initiative',
      });

      setExtraEffortText('');
      setIsLoggingExtraEffort(false);
      showNotification('Extra effort documented successfully.');
    } catch (err) {
      showNotification('Unable to save the extra effort note.', 'error');
    } finally {
      setIsSubmittingExtraEffort(false);
    }
  };

  // Helper Labels & Colors
  const getStatusLabel = (status: TaskStatus) => {
    switch (status) {
      case 'todo': return 'To Do';
      case 'in_progress': return 'In Progress';
      case 'completed': return 'Completed';
      case 'blocked': return 'Blocked';
      case 'closed': return 'Closed';
      case 'edit': return 'Edit';
      default: return status;
    }
  };

  const getStatusBadge = (status: TaskStatus) => {
    switch (status) {
      case 'completed':
      case 'closed':
        return { bg: 'rgba(169, 245, 193, 0.15)', text: 'var(--roas-good)', border: 'rgba(169, 245, 193, 0.3)' };
      case 'in_progress':
        return { bg: 'rgba(123, 47, 247, 0.25)', text: 'var(--purple-light)', border: 'rgba(123, 47, 247, 0.4)' };
      case 'blocked':
        return { bg: 'rgba(245, 163, 163, 0.25)', text: 'var(--roas-bad)', border: 'rgba(245, 163, 163, 0.4)' };
      case 'edit':
        return { bg: 'var(--indigo-tint)', text: 'var(--indigo-ink)', border: 'var(--border-indigo)' };
      case 'todo':
      default:
        return { bg: 'rgba(168, 155, 184, 0.15)', text: 'var(--grey)', border: 'rgba(168, 155, 184, 0.3)' };
    }
  };

  const getPriorityBadge = (priority: TaskPriority) => {
    switch (priority) {
      case 'urgent':
        return { label: 'Urgent', bg: 'var(--ops-priority-urgent-tint)', text: 'var(--roas-bad)', border: 'var(--priority-urgent-border)' };
      case 'high':
        return { label: 'High', bg: 'var(--priority-high-tint)', text: 'var(--priority-high-ink)', border: 'var(--priority-high-border)' };
      case 'medium':
        return { label: 'Medium', bg: 'var(--ops-priority-medium-tint)', text: 'var(--roas-mid)', border: 'var(--priority-medium-border)' };
      case 'low':
        return { label: 'Low', bg: 'var(--ops-priority-low-tint)', text: 'var(--grey)', border: 'var(--ops-priority-low-border)' };
    }
  };

  const getTeamColor = (teamName?: string | null) => {
    switch (teamName) {
      case 'SEO':
        return { text: 'var(--team-seo-ink)', bg: 'var(--team-seo-tint)' };
      case 'Social Media':
        return { text: 'var(--team-social-media-ink)', bg: 'var(--team-social-media-tint)' };
      case 'Media Buying':
        return { text: 'var(--team-media-buying-ink)', bg: 'var(--team-media-buying-tint)' };
      case 'Creative & Design':
        return { text: 'var(--team-creative-ink)', bg: 'var(--team-creative-tint)' };
      case 'Video Production':
        return { text: 'var(--team-video-ink)', bg: 'var(--team-video-tint)' };
      case 'Account Management':
        return { text: 'var(--team-am-ink)', bg: 'var(--team-am-tint)' };
      default:
        return { text: 'var(--grey)', bg: 'var(--team-default-tint)' };
    }
  };

  return (
    <div className="space-y-6" id="daily-operations-module">
      {/* Toast Notification */}
      {notification && (
        <div
          className={`p-3.5 rounded-xl text-xs flex items-center justify-between gap-3 shadow-lg transition-all ${
            notification.type === 'success'
              ? 'bg-[rgba(169,245,193,0.15)] border border-[var(--roas-good)] text-[var(--roas-good)]'
              : notification.type === 'error'
              ? 'bg-[rgba(245,163,163,0.15)] border border-[var(--roas-bad)] text-[var(--roas-bad)]'
              : 'bg-[rgba(123,47,247,0.2)] border border-[var(--purple-light)] text-[var(--lilac)]'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : notification.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <PlayCircle className="w-4 h-4 shrink-0" />
            )}
            <span className="font-semibold">{notification.text}</span>
          </div>
          <button onClick={() => setNotification(null)} className="text-xs opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TOP HEADER & OPERATIONAL EMPLOYEE SELECTOR */}
      <div
        className="p-4 rounded-[18px] flex flex-col md:flex-row md:items-center justify-between gap-4"
        style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}
      >
        <div className="flex items-center gap-3">
          <div
            className="w-11 h-11 rounded-xl flex items-center justify-center font-bold text-white shadow-md shrink-0"
            style={{ background: 'var(--gradient-badge)', border: '1px solid var(--border-strong)' }}
          >
            <Clock className="w-5 h-5 text-purple-200" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-white">Daily Operations & Task Execution</h2>
              <span
                className="text-[10px] px-2 py-0.5 rounded-full font-bold"
                style={{
                  background: 'rgba(169, 245, 193, 0.2)',
                  color: 'var(--roas-good)',
                  border: '1px solid rgba(169, 245, 193, 0.3)',
                }}
              >
                Today: {todayStr}
              </span>
            </div>
          </div>
        </div>

        {/* Employee Selector for Manager or Self */}
        <div className="flex items-center flex-wrap gap-3">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-stone-900/80 border border-stone-800 text-xs">
            <User className="w-3.5 h-3.5 text-purple-400" />
            <span className="text-stone-400 text-[11px]">Active Employee:</span>
            {isManagerOrLead ? (
              <select
                value={selectedEmployeeId}
                onChange={(e) => setSelectedEmployeeId(e.target.value)}
                className="bg-transparent text-xs font-bold text-white focus:outline-none cursor-pointer"
              >
                {teamMembers.map((member) => (
                  <option key={member.id} value={member.id} className="bg-stone-900 text-white">
                    {member.name} ({member.team || member.role})
                  </option>
                ))}
              </select>
            ) : (
              <span className="font-bold text-white">{currentUser.name}</span>
            )}
          </div>

          <button
            onClick={() => {
              setEditingDailyLog(null);
              setCreateLogError(null);
              setIsLoggingDailyActivity(true);
            }}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-white transition-all shadow-md hover:opacity-90 active:scale-98"
            style={{ background: 'var(--gradient-badge)', border: '1px solid var(--border-strong)' }}
          >
            <PlusCircle className="w-3.5 h-3.5 text-purple-200" />
            <span>Log Today's Activity</span>
          </button>

          {/* Self-only: extra_notes can only ever be authored as yourself
              (RLS), and "documented initiative" is inherently self-reported
              — a manager viewing someone else's board shouldn't see this. */}
          {onCreateExtraNote && effectiveEmployee.id === currentUser.id && (
            <button
              onClick={() => setIsLoggingExtraEffort(true)}
              className="brand-gold-action flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-amber-200 bg-amber-950/30 hover:bg-amber-900/40 border border-amber-800/40 transition-all"
              title="Document effort beyond normal task scope"
            >
              <Star className="w-3.5 h-3.5 text-amber-300" />
              <span>Log Extra Effort</span>
            </button>
          )}
        </div>
      </div>

      {/* SUB-NAVIGATION TABS */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 border-b border-stone-800">
        <button
          onClick={() => setActiveSubTab('daily_view')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shrink-0 ${
            activeSubTab === 'daily_view'
              ? 'bg-purple-600/30 text-white border border-purple-500/50 shadow-md'
              : 'text-stone-400 hover:text-white border border-transparent'
          }`}
        >
          <Calendar className="w-3.5 h-3.5" />
          <span>Daily Work View</span>
          {overdueTasks.length > 0 && (
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-red-950/80 text-red-400 border border-red-500/40 font-mono">
              {overdueTasks.length} overdue
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveSubTab('my_tasks')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shrink-0 ${
            activeSubTab === 'my_tasks'
              ? 'bg-purple-600/30 text-white border border-purple-500/50 shadow-md'
              : 'text-stone-400 hover:text-white border border-transparent'
          }`}
        >
          <CheckSquare className="w-3.5 h-3.5" />
          <span>My Tasks</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-stone-800 text-stone-300 font-mono">
            {employeeTasks.length}
          </span>
        </button>

        <button
          onClick={() => setActiveSubTab('blockers')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shrink-0 ${
            activeSubTab === 'blockers'
              ? 'bg-red-950/60 text-red-300 border border-red-500/50 shadow-md'
              : 'text-stone-400 hover:text-red-400 border border-transparent'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
          <span>Blockers Hub</span>
          {allVisibleBlockers.length > 0 && (
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-red-900 text-red-200 font-bold font-mono">
              {allVisibleBlockers.length}
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveSubTab('daily_activity')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shrink-0 ${
            activeSubTab === 'daily_activity'
              ? 'bg-purple-600/30 text-white border border-purple-500/50 shadow-md'
              : 'text-stone-400 hover:text-white border border-transparent'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          <span>Daily Logs</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-stone-800 text-stone-300 font-mono">
            {relevantDailyLogs.length}
          </span>
        </button>

        {/* Manager View Tab — restricted to isManagerOrLead (team leads, executive,
            head_of_technical, marketing_manager); a plain agent must never see this tab at all. */}
        {isManagerOrLead && (
          <button
            onClick={() => setActiveSubTab('manager_view')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shrink-0 ${
              activeSubTab === 'manager_view'
                ? 'bg-purple-600/30 text-white border border-purple-500/50 shadow-md'
                : 'text-stone-400 hover:text-white border border-transparent'
            }`}
          >
            <Users className="w-3.5 h-3.5 text-purple-400" />
            <span>Manager View</span>
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-purple-950 text-purple-300 border border-purple-800 font-mono">
              {teamMembers.length} members
            </span>
          </button>
        )}
      </div>

      {/* ========================================================================= */}
      {/* 1. DAILY WORK VIEW: What to do today, Overdue, Priority First, Workload */}
      {/* ========================================================================= */}
      {activeSubTab === 'daily_view' && (
        <div className="space-y-6">
          {/* Daily Workload KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3">
            {/* Delivered Today — replaces the old hours-based "Total Hours Today" card (owner
                decision: completed/delivered_at-based, no estimated/actual hours anywhere in
                this view). No cap: if delivered exceeds the target, shown as "+k" over it. */}
            <div
              className="p-3.5 rounded-[16px] flex flex-col justify-between"
              style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}
            >
              <div className="flex items-center justify-between text-stone-400">
                <span className="text-[11px] font-semibold">Delivered Today</span>
                <CheckCircle2 className="w-3.5 h-3.5 text-purple-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-white">
                  {dailyTaskTarget !== null ? (
                    <>
                      {deliveredToday} / {dailyTaskTarget}
                      {deliveredToday > dailyTaskTarget && (
                        <span className="text-xs font-normal text-emerald-400 ml-1">+{deliveredToday - dailyTaskTarget}</span>
                      )}
                    </>
                  ) : (
                    deliveredToday
                  )}
                </p>
                {isCreativeCapacityRole(effectiveEmployee.role) && (
                  <p className="text-[10px] text-purple-300 mt-0.5">{pointsToday} pts today</p>
                )}
              </div>
            </div>

            {/* In Progress */}
            <div
              className="p-3.5 rounded-[16px] flex flex-col justify-between"
              style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}
            >
              <div className="flex items-center justify-between text-stone-400">
                <span className="text-[11px] font-semibold">Currently In Progress</span>
                <PlayCircle className="w-3.5 h-3.5 text-purple-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-purple-300">{inProgressTasks.length}</p>
              </div>
            </div>

            {/* Overdue Alert */}
            <div
              className={`p-3.5 rounded-[16px] flex flex-col justify-between ${
                overdueTasks.length > 0 ? 'ring-1 ring-red-500/50 bg-red-950/20' : ''
              }`}
              style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}
            >
              <div className="flex items-center justify-between text-stone-400">
                <span className="text-[11px] font-semibold">Overdue</span>
                <AlertTriangle className="w-3.5 h-3.5 text-red-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-red-400">{overdueTasks.length}</p>
              </div>
            </div>

            {/* Priority Focus */}
            <div
              className="p-3.5 rounded-[16px] flex flex-col justify-between"
              style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}
            >
              <div className="flex items-center justify-between text-stone-400">
                <span className="text-[11px] font-semibold">Urgent & High Priority</span>
                <AlertCircle className="w-3.5 h-3.5 text-amber-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-amber-400">{priorityFirstTasks.length}</p>
              </div>
            </div>

            {/* Blocked Tasks */}
            <div
              className="p-3.5 rounded-[16px] flex flex-col justify-between"
              style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}
            >
              <div className="flex items-center justify-between text-stone-400">
                <span className="text-[11px] font-semibold">Blocked</span>
                <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
              </div>
              <div className="mt-2">
                <p className="text-2xl font-bold text-rose-300">{blockedEmployeeTasks.length}</p>
              </div>
            </div>
          </div>

          {/* Section 1: OVERDUE TASKS (Must be addressed first) */}
          {overdueTasks.length > 0 && (
            <div
              className="p-4 rounded-[18px] border border-red-500/40 space-y-3"
              style={{ background: 'rgba(245, 163, 163, 0.08)' }}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-red-400 font-bold text-xs">
                  <AlertTriangle className="w-4 h-4 animate-pulse" />
                  <span>Tasks past their due date — needs immediate attention</span>
                </div>
                <span className="text-[11px] text-red-400/90 font-mono">
                  {overdueTasks.length} overdue tasks
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {overdueTasks.map((task) => {
                  const client = clients.find((c) => c.id === task.client_id);
                  const priority = getPriorityBadge(task.priority);

                  return (
                    <div
                      key={task.id}
                      className="p-3.5 rounded-xl border border-red-500/30 bg-stone-900/80 flex flex-col justify-between gap-3 shadow-md"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span
                            className="px-2 py-0.5 rounded text-[10px] font-bold inline-block mb-1.5"
                            style={{ background: priority.bg, color: priority.text }}
                          >
                            {priority.label}
                          </span>
                          <h4
                            onClick={() => setSelectedTaskDetails(task)}
                            className="text-xs font-bold text-white hover:text-purple-300 cursor-pointer transition-colors"
                          >
                            {task.task_number != null && (
                              <span className="text-stone-500 font-mono font-normal">#{task.task_number} </span>
                            )}
                            {task.title}
                          </h4>
                          <p className="text-[11px] text-stone-400 flex items-center gap-1.5 mt-1">
                            <Building2 className="w-3 h-3 text-purple-400" />
                            <span>{client ? client.name : 'Unassigned client'}</span>
                          </p>
                        </div>
                        <span className="text-[10px] font-mono font-bold text-red-400 bg-red-950/60 px-2 py-1 rounded border border-red-500/40 shrink-0">
                          Due: {task.due_date}
                        </span>
                      </div>

                      <div className="flex items-center justify-end pt-2 border-t border-stone-800 text-[11px]">
                        <div className="flex items-center gap-1.5">
                          {!isTaskDone(task.status) && task.status !== 'edit' && (
                            <button
                              onClick={() => handleAdvanceStatus(task.id, task.status)}
                              className="px-2.5 py-1 rounded bg-purple-600/30 text-purple-200 hover:bg-purple-600/50 font-semibold text-[11px] transition-colors"
                            >
                              Advance Status
                            </button>
                          )}
                          <button
                            onClick={() => setBlockerModalTask(task)}
                            className="px-2.5 py-1 rounded bg-red-950/80 text-red-400 hover:bg-red-900/80 font-semibold text-[11px] transition-colors"
                          >
                            Report Blocker
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Section 2: WHAT TO DO TODAY & PRIORITY FIRST QUEUE */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Column 1 & 2: Active Daily Queue */}
            <div
              className="lg:col-span-2 p-4 rounded-[18px] space-y-4"
              style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}
            >
              <div className="flex items-center justify-between pb-2 border-b border-stone-800">
                <div className="flex items-center gap-2">
                  <PlayCircle className="w-4 h-4 text-purple-400" />
                  <h3 className="text-xs font-bold text-white">What to do today, in priority order</h3>
                </div>
              </div>

              {sortedEmployeeTasks.filter((t) => isTaskWorkloadOpen(t.status)).length === 0 ? (
                <div className="p-8 text-center text-stone-400 text-xs border border-dashed border-stone-800 rounded-xl">
                  <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto mb-2 opacity-80" />
                  <p className="font-bold text-white text-sm">All clear! No active tasks pending for you today.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {sortedEmployeeTasks
                    .filter((t) => isTaskWorkloadOpen(t.status))
                    .map((task) => {
                      const client = clients.find((c) => c.id === task.client_id);
                      const priority = getPriorityBadge(task.priority);
                      const statusBadge = getStatusBadge(task.status);
                      const teamColor = getTeamColor(task.team);
                      const overdue = isOverdue(task);

                      return (
                        <div
                          key={task.id}
                          className="p-3.5 rounded-xl border border-stone-800 hover:border-purple-500/40 bg-stone-900/60 transition-all flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-md"
                        >
                          <div className="space-y-1.5 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className="px-2 py-0.5 rounded text-[10px] font-bold"
                                style={{ background: priority.bg, color: priority.text }}
                              >
                                {priority.label}
                              </span>
                              <span
                                className="px-2 py-0.5 rounded text-[10px] font-bold"
                                style={{ background: teamColor.bg, color: teamColor.text }}
                              >
                                {task.team || 'General Team'}
                              </span>
                              <span
                                className="px-2 py-0.5 rounded-full text-[10px] font-semibold"
                                style={{ background: statusBadge.bg, color: statusBadge.text }}
                              >
                                {getStatusLabel(task.status)}
                              </span>
                              {overdue && (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-950 text-red-400">
                                  Overdue
                                </span>
                              )}
                              {/* Revision: a previously-delivered task the client sent back — real
                                  workload, but shown as "Revision #n," never as Overdue, even past
                                  its (unmoved) due_date (owner decision). */}
                              {(task.revision_count ?? 0) > 0 && (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-950 text-amber-400">
                                  Revision #{task.revision_count}
                                </span>
                              )}
                            </div>

                            <h4
                              onClick={() => setSelectedTaskDetails(task)}
                              className="text-xs font-bold text-white hover:text-purple-300 cursor-pointer transition-colors"
                            >
                              {task.task_number != null && (
                                <span className="text-stone-500 font-mono font-normal">#{task.task_number} </span>
                              )}
                              {task.title}
                            </h4>

                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-stone-400">
                              <span className="flex items-center gap-1">
                                <Building2 className="w-3 h-3 text-purple-400" />
                                <span>{client ? client.name : 'Unassigned client'}</span>
                              </span>
                              <span className="flex items-center gap-1 font-mono">
                                <Calendar className="w-3 h-3 text-stone-400" />
                                <span>Due: {task.due_date || 'Not set'}</span>
                              </span>
                            </div>
                          </div>

                          {/* Quick Workflow Action Buttons */}
                          <div className="flex items-center gap-1.5 shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-stone-800">
                            {/* Status Advancement Button */}
                            {!isTaskDone(task.status) && task.status !== 'blocked' && task.status !== 'edit' && (
                              <button
                                onClick={() => handleAdvanceStatus(task.id, task.status)}
                                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-purple-600/30 text-purple-200 hover:bg-purple-600/50 transition-colors flex items-center gap-1"
                              >
                                <span>Advance Status</span>
                                <ChevronLeft className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {/* If blocked, allow Unblock */}
                            {task.status === 'blocked' ? (
                              <button
                                onClick={() => handleResolveBlocker(task)}
                                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-950/80 text-emerald-300 hover:bg-emerald-900 border border-emerald-500/40 transition-colors"
                              >
                                Resolve Blocker
                              </button>
                            ) : (
                              <button
                                onClick={() => setBlockerModalTask(task)}
                                className="px-2 py-1.5 rounded-lg text-xs font-semibold bg-stone-900 text-red-400 hover:bg-red-950/60 transition-colors"
                                title="Report a blocker"
                              >
                                <ShieldAlert className="w-3.5 h-3.5" />
                              </button>
                            )}

                            <button
                              onClick={() => setSelectedTaskDetails(task)}
                              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-stone-800 text-stone-300 hover:text-white transition-colors"
                            >
                              Details
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>

            {/* Revisions — workload-open AND previously delivered at least once. Real work, never
                Overdue (owner decision: the client's review cycle isn't the assignee being late). */}
            {revisionTasks.length > 0 && (
              <div
                className="rounded-[18px] p-4 space-y-3"
                style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}
              >
                <div className="flex items-center justify-between pb-2 border-b border-stone-800">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                    <h3 className="text-xs font-bold text-white">Revisions</h3>
                  </div>
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-950 text-amber-400">
                    {revisionTasks.length}
                  </span>
                </div>
                <div className="space-y-2">
                  {revisionTasks.map((task) => (
                    <div
                      key={task.id}
                      onClick={() => setSelectedTaskDetails(task)}
                      className="p-2.5 rounded-xl border border-stone-800 hover:border-purple-500/40 bg-stone-900/60 transition-all cursor-pointer flex items-center justify-between gap-2"
                    >
                      <span className="text-xs font-semibold text-white truncate">
                        {task.task_number != null && (
                          <span className="text-stone-500 font-mono">#{task.task_number} </span>
                        )}
                        {task.title}
                      </span>
                      <span className="flex items-center gap-2 shrink-0">
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-950 text-amber-400">
                          Revision #{task.revision_count}
                        </span>
                        <span className="text-[10px] text-stone-400 font-mono">Due: {task.due_date || 'Not set'}</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 2. MY TASKS VIEW: Comprehensive List Sorted by Priority & Due Date       */}
      {/* ========================================================================= */}
      {activeSubTab === 'my_tasks' && (
        <div className="space-y-4">
          {/* Filters Bar */}
          <div
            className="p-4 rounded-[18px] grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3"
            style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}
          >
            {/* Search */}
            <div>
              <label className="text-[11px] font-semibold text-stone-400 block mb-1">Search your tasks:</label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute right-3 top-2.5 text-stone-500" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by title or client..."
                  className="w-full pr-8 pl-3 py-1.5 rounded-xl text-xs bg-stone-900/80 border border-stone-800 text-white placeholder-stone-500 focus:outline-none focus:border-purple-500"
                />
              </div>
            </div>

            {/* Status Filter */}
            <div>
              <label className="text-[11px] font-semibold text-stone-400 block mb-1">Status:</label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full px-3 py-1.5 rounded-xl text-xs bg-stone-900/80 border border-stone-800 text-white focus:outline-none focus:border-purple-500"
              >
                <option value="all" className="bg-stone-900 text-white">All Statuses ({sortedEmployeeTasks.length})</option>
                <option value="todo" className="bg-stone-900 text-white">To Do</option>
                <option value="in_progress" className="bg-stone-900 text-white">In Progress</option>
                <option value="completed" className="bg-stone-900 text-white">Completed</option>
                <option value="blocked" className="bg-stone-900 text-white">Blocked</option>
                {/* View-only filter — 'edit' is never a pick in the status-change dropdowns below
                    (reaching Edit always means a fresh duplicate, never relabeling this row), but
                    this one just filters the list, so it's safe and useful to include. */}
                <option value="edit" className="bg-stone-900 text-white">Edit</option>
              </select>
            </div>

            {/* Priority Filter */}
            <div>
              <label className="text-[11px] font-semibold text-stone-400 block mb-1">Priority Level:</label>
              <select
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value)}
                className="w-full px-3 py-1.5 rounded-xl text-xs bg-stone-900/80 border border-stone-800 text-white focus:outline-none focus:border-purple-500"
              >
                <option value="all" className="bg-stone-900 text-white">All Priorities</option>
                <option value="urgent" className="bg-stone-900 text-white">Urgent</option>
                <option value="high" className="bg-stone-900 text-white">High</option>
                <option value="medium" className="bg-stone-900 text-white">Medium</option>
                <option value="low" className="bg-stone-900 text-white">Low</option>
              </select>
            </div>

            {/* Quick Filter Reset */}
            <div className="flex items-end">
              <button
                onClick={() => {
                  setStatusFilter('all');
                  setPriorityFilter('all');
                  setSearchQuery('');
                }}
                className="w-full py-1.5 rounded-xl text-xs font-semibold bg-stone-900 hover:bg-stone-800 border border-stone-800 text-stone-300 transition-colors"
              >
                Reset Filters
              </button>
            </div>
          </div>

          {/* Tasks Table / Cards */}
          <div
            className="rounded-[18px] overflow-hidden border border-stone-800"
            style={{ background: 'var(--gradient-card)' }}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-stone-900/90 text-stone-300 border-b border-stone-800">
                  <tr>
                    <th className="p-3.5">Task</th>
                    <th className="p-3.5">Client</th>
                    <th className="p-3.5">Team & Service</th>
                    <th className="p-3.5 text-center">Priority</th>
                    <th className="p-3.5 text-center">Due Date</th>
                    <th className="p-3.5 text-center">Done Date</th>
                    <th className="p-3.5 text-center">Est. Hours</th>
                    <th className="p-3.5 text-center">Actual Hours</th>
                    <th className="p-3.5 text-center">Status</th>
                    <th className="p-3.5 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-800/60">
                  {filteredEmployeeTasks.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="p-8 text-center text-stone-400">
                        No tasks match the current search criteria for the selected employee.
                      </td>
                    </tr>
                  ) : (
                    filteredEmployeeTasks.map((task) => {
                      const client = clients.find((c) => c.id === task.client_id);
                      const priority = getPriorityBadge(task.priority);
                      const statusBadge = getStatusBadge(task.status);
                      const teamColor = getTeamColor(task.team);
                      const overdue = isOverdue(task);

                      return (
                        <tr
                          key={task.id}
                          className="hover:bg-stone-900/40 transition-colors cursor-pointer"
                          onClick={() => setSelectedTaskDetails(task)}
                        >
                          <td className="p-3.5">
                            <p className="font-bold text-white hover:text-purple-300 transition-colors">
                              {task.task_number != null && (
                                <span className="text-stone-500 font-mono font-normal">#{task.task_number} </span>
                              )}
                              {task.title}
                            </p>
                            {task.description && (
                              <p className="text-[11px] text-stone-400 line-clamp-1 max-w-xs">
                                {task.description}
                              </p>
                            )}
                          </td>

                          <td className="p-3.5 font-medium text-stone-300">
                            {client ? client.name : '—'}
                          </td>

                          <td className="p-3.5">
                            <span
                              className="px-2 py-0.5 rounded text-[10px] font-bold"
                              style={{ background: teamColor.bg, color: teamColor.text }}
                            >
                              {task.team || 'General Team'}
                            </span>
                          </td>

                          <td className="p-3.5 text-center">
                            <span
                              className="px-2 py-0.5 rounded-full text-[10px] font-semibold inline-block"
                              style={{ background: priority.bg, color: priority.text }}
                            >
                              {priority.label}
                            </span>
                          </td>

                          <td className="p-3.5 text-center font-mono">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                overdue
                                  ? 'bg-red-950/80 text-red-400 border border-red-500/40 font-bold'
                                  : 'text-stone-300'
                              }`}
                            >
                              {task.due_date || '—'}
                            </span>
                          </td>

                          <td className="p-3.5 text-center font-mono text-stone-300">
                            {task.completed_at ? new Date(task.completed_at).toLocaleString() : '—'}
                          </td>

                          <td className="p-3.5 text-center font-mono text-stone-300">
                            {task.estimated_hours || 0}h
                          </td>

                          <td className="p-3.5 text-center font-mono text-stone-300">
                            {task.actual_hours != null ? `${task.actual_hours}h` : '—'}
                          </td>

                          <td className="p-3.5 text-center">
                            <span
                              className="px-2.5 py-1 rounded-full text-[10px] font-bold inline-block"
                              style={{
                                background: statusBadge.bg,
                                color: statusBadge.text,
                                border: `1px solid ${statusBadge.border}`,
                              }}
                            >
                              {getStatusLabel(task.status)}
                            </span>
                          </td>

                          <td className="p-3.5 text-center" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-center gap-1.5">
                              {/* Quick status dropdown */}
                              <select
                                value={task.status}
                                onChange={(e) => handleQuickStatusChange(task.id, e.target.value as TaskStatus)}
                                className="px-2 py-1 rounded bg-stone-900 border border-stone-800 text-[11px] text-white focus:outline-none"
                              >
                                <option value="todo" className="bg-stone-900 text-white">To Do</option>
                                <option value="in_progress" className="bg-stone-900 text-white">In Progress</option>
                                <option value="completed" className="bg-stone-900 text-white">Completed</option>
                                <option value="blocked" className="bg-stone-900 text-white">Blocked</option>
                              </select>

                              {canDeleteTasks && (
                                <button
                                  onClick={() => setDeleteModalTaskIds([task.id])}
                                  className="p-1 rounded text-red-400 hover:text-red-300 hover:bg-red-950/40"
                                  title="Delete Task"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 3. BLOCKERS HUB: Record, Display & Resolve Blockers                      */}
      {/* ========================================================================= */}
      {activeSubTab === 'blockers' && (
        <div className="space-y-4">
          <div
            className="p-4 rounded-[18px] flex items-center justify-between"
            style={{ background: 'rgba(245, 163, 163, 0.08)', border: '1px solid rgba(245, 163, 163, 0.3)' }}
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-950/80 border border-red-500/40 flex items-center justify-center text-red-400">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Blockers Hub</h3>
              </div>
            </div>
            <span className="px-3 py-1 rounded-full text-xs font-bold bg-red-950 text-red-400 border border-red-500/40 font-mono">
              {allVisibleBlockers.length} blocked tasks
            </span>
          </div>

          {allVisibleBlockers.length === 0 ? (
            <div
              className="p-10 text-center rounded-[18px] border border-stone-800"
              style={{ background: 'var(--gradient-card)' }}
            >
              <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto mb-2 opacity-90" />
              <h4 className="text-sm font-bold text-white">No blocked tasks right now!</h4>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {allVisibleBlockers.map((task) => {
                const client = clients.find((c) => c.id === task.client_id);
                const assignee = taskDirectoryUsers.find((u) => u.id === task.assigned_to);
                const priority = getPriorityBadge(task.priority);

                return (
                  <div
                    key={task.id}
                    className="p-4 rounded-[16px] border border-red-500/40 bg-stone-900/90 flex flex-col justify-between gap-3 shadow-lg relative overflow-hidden"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="px-2 py-0.5 rounded text-[10px] font-bold"
                          style={{ background: priority.bg, color: priority.text }}
                        >
                          {priority.label}
                        </span>
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-red-950 text-red-400 border border-red-500/40">
                          Blocked
                        </span>
                      </div>

                      <h4
                        onClick={() => setSelectedTaskDetails(task)}
                        className="text-xs font-bold text-white hover:text-purple-300 cursor-pointer transition-colors leading-snug"
                      >
                        {task.task_number != null && (
                          <span className="text-stone-500 font-mono font-normal">#{task.task_number} </span>
                        )}
                        {task.title}
                      </h4>

                      <div className="p-2.5 rounded-lg bg-red-950/40 border border-red-500/30 text-[11px] text-red-300 leading-relaxed">
                        <p className="font-semibold text-red-200 mb-0.5">Recorded blocker reason:</p>
                        <p className="line-clamp-3">{task.description || 'No blocker details recorded.'}</p>
                      </div>

                      <div className="space-y-1 text-[11px] text-stone-400 pt-1">
                        <p className="flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                          <span className="truncate">{client ? client.name : '—'}</span>
                        </p>
                        <p className="flex items-center gap-1.5">
                          <User className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                          <span>
                            Assignee:{' '}
                            {assignee ? assignee.name : task.assigned_to ? 'Unknown employee' : 'Unassigned'}
                          </span>
                        </p>
                        <p className="flex items-center gap-1.5 font-mono">
                          <Calendar className="w-3.5 h-3.5 text-stone-500 shrink-0" />
                          <span>Due: {task.due_date || 'Not set'}</span>
                        </p>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-stone-800 flex items-center justify-between gap-2">
                      <button
                        onClick={() => setSelectedTaskDetails(task)}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-stone-800 hover:bg-stone-700 text-stone-300 transition-colors"
                      >
                        View Details
                      </button>

                      <button
                        onClick={() => handleResolveBlocker(task)}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600/30 text-emerald-300 hover:bg-emerald-600/50 border border-emerald-500/40 transition-colors flex items-center gap-1.5"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Resolve & Resume</span>
                      </button>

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
        </div>
      )}

      {/* ========================================================================= */}
      {/* 4. DAILY ACTIVITY & LOGS VIEW (Connected to daily_logs database table)    */}
      {/* ========================================================================= */}
      {activeSubTab === 'daily_activity' && (
        <div className="space-y-4">
          <div
            className="p-4 rounded-[18px] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}
          >
            <div>
              <h3 className="text-xs font-bold text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-purple-400" />
                <span>Daily Logs & Standup</span>
              </h3>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {isManagerOrLead && (
                <div className="w-48">
                  <SearchableMultiSelect
                    options={teamMembers.map((m) => ({ id: m.id, label: m.name, sublabel: m.team || m.role }))}
                    selectedIds={[selectedEmployeeId, ...extraLogEmployeeIds.filter((id) => id !== selectedEmployeeId)]}
                    onChange={(ids) => setExtraLogEmployeeIds(ids.filter((id) => id !== selectedEmployeeId))}
                    lockedIds={[selectedEmployeeId]}
                    placeholder="Active Employee"
                    searchPlaceholder="Search employees…"
                    emptyMessage="No team members available."
                  />
                </div>
              )}
              <select
                value={logClientFilter}
                onChange={(e) => setLogClientFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl text-xs bg-stone-900 border border-stone-800 text-white focus:outline-none focus:border-purple-500"
              >
                <option value="all" className="bg-stone-900 text-white">All Clients</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id} className="bg-stone-900 text-white">
                    {c.name}
                  </option>
                ))}
              </select>
              <div className="w-56">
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
                    title="Select a date or date range to view daily reports and Extra Effort notes"
                    className="w-full px-2.5 py-1.5 rounded-xl text-xs bg-stone-900 border border-stone-800 text-left text-stone-400 hover:text-white hover:border-purple-500 focus:outline-none focus:border-purple-500"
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
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-white transition-all shadow-md hover:opacity-90 shrink-0"
                style={{ background: 'var(--gradient-badge)', border: '1px solid var(--border-strong)' }}
              >
                <PlusCircle className="w-3.5 h-3.5 text-purple-200" />
                <span>Add New Daily Report</span>
              </button>
            </div>
          </div>

          {/* Logs Feed */}
          {!logDateRangeFilter ? (
            <div
              className="p-10 text-center rounded-[18px] border border-stone-800"
              style={{ background: 'var(--gradient-card)' }}
            >
              <FileText className="w-8 h-8 text-stone-600 mx-auto mb-2" />
              <h4 className="text-xs font-bold text-white">Select a date or date range above to view daily activity reports.</h4>
              <p className="text-xs text-stone-400 mt-1">Nothing is shown until a date is picked.</p>
            </div>
          ) : relevantDailyLogs.length === 0 ? (
            <div
              className="p-10 text-center rounded-[18px] border border-stone-800"
              style={{ background: 'var(--gradient-card)' }}
            >
              <FileText className="w-8 h-8 text-stone-600 mx-auto mb-2" />
              <h4 className="text-xs font-bold text-white">No daily activity reports recorded for the selected employee(s) on this date.</h4>
              <p className="text-xs text-stone-400 mt-1">Use the button above to add one.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {relevantDailyLogs.map((log) => {
                const logUser = users.find((u) => u.id === log.user_id);
                const linkedTasksList = tasks.filter((t) => log.linked_task_ids?.includes(t.id));
                const logClient = log.client_id ? clients.find((c) => c.id === log.client_id) : null;
                const isFutureLog = log.date > todayStr;
                const canEditThisLog = canEditOwnDailyLog(log, currentUser.id);

                return (
                  <div
                    key={log.id}
                    className="p-4 rounded-[16px] border border-stone-800 hover:border-purple-500/40 bg-stone-900/60 transition-all space-y-3 shadow-md"
                  >
                    <div className="flex items-center flex-wrap gap-y-1.5 justify-between pb-2 border-b border-stone-800 text-xs">
                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                        <div
                          className="w-6 h-6 rounded-full flex items-center justify-center font-bold text-[10px] shrink-0"
                          style={{ background: 'var(--gradient-badge)', color: 'white' }}
                        >
                          {logUser?.name.charAt(0) || 'U'}
                        </div>
                        <span className="font-bold text-white">{logUser?.name || 'Employee'}</span>
                        <span className="text-stone-400 text-[11px]">({logUser?.team || logUser?.role})</span>
                        {logClient && (
                          <span className="text-[10px] font-bold text-purple-300 bg-purple-950/50 px-2 py-0.5 rounded-full border border-purple-800/60">
                            {logClient.name}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap">
                        {isFutureLog && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded-full font-bold uppercase bg-sky-900/60 text-sky-300 border border-sky-700/50">
                            Future
                          </span>
                        )}
                        <span className="text-[11px] font-mono text-purple-300 bg-purple-950/60 px-2.5 py-0.5 rounded-full border border-purple-800">
                          Date: {log.date}
                        </span>
                        {canEditThisLog && (
                          <>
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
                          </>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-stone-200 leading-relaxed whitespace-pre-wrap break-words">
                      {log.summary_text}
                    </p>

                    <DailyLogAttachmentsList
                      dailyLogId={log.id}
                      attachments={dailyLogAttachments}
                      users={users}
                      canDelete={canEditThisLog}
                      onDelete={onDeleteDailyLogAttachment}
                    />

                    {linkedTasksList.length > 0 && (
                      <div className="pt-2 border-t border-stone-800/80 space-y-2">
                        <p className="text-[11px] text-stone-400 font-semibold mb-1.5 flex items-center gap-1.5">
                          <CheckSquare className="w-3.5 h-3.5 text-purple-400" />
                          <span>Tasks linked to this report:</span>
                        </p>
                        {/* Owner's 2026-12-09 request: each task's Done Link(s) and its own
                            attachments must read as belonging to THAT task, not as a separate,
                            unattributed block below every task in the log — so both are nested
                            directly under that one task's own row instead of the old flat
                            "all tasks' attachments in one pile" layout. */}
                        {linkedTasksList.map((lt) => {
                          const doneLinks = parseDoneLinks(lt.done_link);
                          return (
                            <div key={lt.id} className="space-y-1.5">
                              <button
                                onClick={() => setSelectedTaskDetails(lt)}
                                className="px-2.5 py-1 rounded-lg text-[11px] bg-stone-800 hover:bg-purple-900/50 text-stone-200 transition-colors flex items-center gap-1 border border-stone-700"
                              >
                                <span>{lt.title}</span>
                                <ExternalLink className="w-2.5 h-2.5 text-purple-300" />
                              </button>
                              {doneLinks.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pl-1">
                                  {doneLinks.map((link, i) => (
                                    <a
                                      key={`${lt.id}-done-${i}`}
                                      href={link}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] bg-purple-950/40 hover:bg-purple-900/50 text-purple-300 border border-purple-800/50 transition-colors max-w-[14rem] truncate"
                                    >
                                      <Link2 className="w-2.5 h-2.5 shrink-0" />
                                      <span className="truncate">{doneLinks.length > 1 ? `Done Link ${i + 1}` : 'Done Link'}</span>
                                    </a>
                                  ))}
                                </div>
                              )}
                              <DailyLogAttachmentsPreview taskIds={[lt.id]} taskAttachments={taskAttachments} />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Extra Effort Feed — shares the same logDateRangeFilter picked above, so it never
              needs its own date control; hidden/empty states mirror the Daily Logs feed above. */}
          <div className="pt-2">
            <h4 className="text-xs font-bold text-white flex items-center gap-2 mb-3">
              <Star className="w-4 h-4 text-amber-300" />
              <span>Extra Effort</span>
            </h4>
            {!logDateRangeFilter ? (
              <div
                className="p-10 text-center rounded-[18px] border border-stone-800"
                style={{ background: 'var(--gradient-card)' }}
              >
                <Star className="w-8 h-8 text-stone-600 mx-auto mb-2" />
                <h4 className="text-xs font-bold text-white">Select a date or date range above to view Extra Effort notes.</h4>
                <p className="text-xs text-stone-400 mt-1">Nothing is shown until a date is picked.</p>
              </div>
            ) : relevantExtraNotes.length === 0 ? (
              <div
                className="p-10 text-center rounded-[18px] border border-stone-800"
                style={{ background: 'var(--gradient-card)' }}
              >
                <Star className="w-8 h-8 text-stone-600 mx-auto mb-2" />
                <h4 className="text-xs font-bold text-white">No Extra Effort notes recorded for the selected employee(s) in this range.</h4>
              </div>
            ) : (
              <div className="space-y-3">
                {relevantExtraNotes.map((note) => {
                  const noteUser = users.find((u) => u.id === note.user_id);
                  return (
                    <div
                      key={note.id}
                      className="p-4 rounded-[16px] border border-amber-900/40 hover:border-amber-500/40 bg-stone-900/60 transition-all space-y-2 shadow-md"
                    >
                      <div className="flex items-center flex-wrap gap-y-1.5 justify-between pb-2 border-b border-stone-800 text-xs">
                        <div className="flex items-center gap-2 flex-wrap min-w-0">
                          <div
                            className="w-6 h-6 rounded-full flex items-center justify-center font-bold text-[10px] shrink-0 bg-amber-900/60 text-amber-200"
                          >
                            {noteUser?.name.charAt(0) || 'U'}
                          </div>
                          <span className="font-bold text-white">{noteUser?.name || 'Employee'}</span>
                          <span className="text-stone-400 text-[11px]">({noteUser?.team || noteUser?.role})</span>
                        </div>
                        <span className="text-[11px] font-mono text-amber-300 bg-amber-950/60 px-2.5 py-0.5 rounded-full border border-amber-800">
                          Date: {note.date}
                        </span>
                      </div>
                      <p className="text-xs text-stone-200 leading-relaxed whitespace-pre-wrap break-words">
                        {note.note_text}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 5. MANAGER / TEAM LEAD VIEW                                               */}
      {/* ========================================================================= */}
      {activeSubTab === 'manager_view' && isManagerOrLead && (
        <div className="space-y-5">
          <div
            className="p-4 rounded-[18px] flex items-center justify-between"
            style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}
          >
            <div>
              <h3 className="text-xs font-bold text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-purple-400" />
                <span>Team Lead / Manager Overview</span>
              </h3>
            </div>
            <span className="text-xs text-stone-400 bg-stone-900 px-3 py-1 rounded-xl border border-stone-800">
              Current Role: <strong className="text-purple-300">{currentUser.role}</strong>
            </span>
          </div>

          {/* Team Workload Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {teamWorkloadSummary.map((item) => {
              const isOver = !item.isUntracked && item.rate >= 100;
              const isNear = !item.isUntracked && item.rate >= 75 && item.rate < 100;

              return (
                <div
                  key={item.member.id}
                  className="p-4 rounded-[18px] border border-stone-800 hover:border-purple-500/50 transition-all bg-stone-900/70 flex flex-col justify-between gap-3.5 shadow-md"
                >
                  <div className="space-y-3">
                    {/* Header */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div
                          className="w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs"
                          style={{ background: 'var(--gradient-badge)', color: 'white' }}
                        >
                          {item.member.name.charAt(0)}
                        </div>
                        <div>
                          <h4 className="text-xs font-bold text-white">{item.member.name}</h4>
                          <p className="text-[11px] text-stone-400">{item.member.team || item.member.role}</p>
                        </div>
                      </div>

                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono ${
                          item.isUntracked
                            ? 'bg-stone-800 text-stone-400 border border-stone-700'
                            : isOver
                            ? 'bg-red-950 text-red-400 border border-red-500/40'
                            : isNear
                            ? 'bg-amber-950 text-amber-400 border border-amber-500/40'
                            : 'bg-emerald-950 text-emerald-300 border border-emerald-500/40'
                        }`}
                      >
                        {item.isUntracked ? 'N/A' : `${item.rate}% load`}
                      </span>
                    </div>

                    {/* Progress Bar */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px] text-stone-400">
                        <span>Active tasks: {item.activeCount} / {item.limit}</span>
                        <span>
                          Delivered: {item.deliveredToday}{item.dailyTarget !== null ? ` / ${item.dailyTarget}` : ''}
                          {item.dailyTarget !== null && item.deliveredToday > item.dailyTarget && (
                            <span className="text-emerald-400"> (+{item.deliveredToday - item.dailyTarget})</span>
                          )}
                          {isCreativeCapacityRole(item.member.role) && (
                            <span className="text-purple-300"> · {item.pointsToday} pts</span>
                          )}
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-stone-950 overflow-hidden border border-stone-800">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: item.isUntracked ? '0%' : `${Math.min(100, item.rate)}%`,
                            background: isOver
                              ? 'var(--roas-bad)'
                              : isNear
                              ? 'var(--roas-mid)'
                              : 'var(--roas-good)',
                          }}
                        />
                      </div>
                    </div>

                    {/* Metric Badges Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs pt-1">
                      <div className="p-2 rounded-xl bg-stone-900 border border-stone-800">
                        <p className="text-[10px] text-stone-400">Completed</p>
                        <p className="text-sm font-bold text-emerald-400 mt-0.5">{item.completedCount}</p>
                      </div>

                      <div className={`p-2 rounded-xl border ${item.overdueCount > 0 ? 'bg-red-950/40 border-red-500/40' : 'bg-stone-900 border-stone-800'}`}>
                        <p className="text-[10px] text-stone-400">Overdue</p>
                        <p className={`text-sm font-bold mt-0.5 ${item.overdueCount > 0 ? 'text-red-400' : 'text-stone-300'}`}>
                          {item.overdueCount}
                        </p>
                      </div>

                      <div className={`p-2 rounded-xl border ${item.blockedCount > 0 ? 'bg-amber-950/40 border-amber-500/40' : 'bg-stone-900 border-stone-800'}`}>
                        <p className="text-[10px] text-stone-400">Blocked</p>
                        <p className={`text-sm font-bold mt-0.5 ${item.blockedCount > 0 ? 'text-amber-400' : 'text-stone-300'}`}>
                          {item.blockedCount}
                        </p>
                      </div>

                      {/* Edit-column duplicates for this member — counted as active workload
                          (isTaskWorkloadOpen includes 'edit'), surfaced here so a manager can see
                          how much of someone's load is revision/edit work versus first-time work. */}
                      <div
                        className="p-2 rounded-xl border bg-stone-900 border-stone-800"
                        style={item.editingCount > 0 ? { background: 'var(--indigo-tint)', borderColor: 'var(--border-indigo)' } : undefined}
                      >
                        <p className="text-[10px] text-stone-400">Edit</p>
                        <p
                          className="text-sm font-bold mt-0.5 text-stone-300"
                          style={item.editingCount > 0 ? { color: 'var(--indigo-ink)' } : undefined}
                        >
                          {item.editingCount}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Manager Actions */}
                  <div className="pt-2 border-t border-stone-800 flex items-center justify-between gap-2">
                    <button
                      onClick={() => {
                        setSelectedEmployeeId(item.member.id);
                        setActiveSubTab('my_tasks');
                      }}
                      className="w-full py-1.5 rounded-lg text-xs font-semibold bg-stone-800 hover:bg-stone-700 text-purple-300 transition-colors flex items-center justify-center gap-1"
                    >
                      <span>View Employee Tasks</span>
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 1: TASK DETAILS (Client, Service, Linked Brief, Notes, Dates)       */}
      {/* ========================================================================= */}
      {selectedTaskDetails && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm overflow-y-auto">
          <div
            className="w-full max-w-2xl rounded-[20px] p-6 space-y-5 border shadow-2xl my-8 relative"
            style={{
              background: 'var(--surface-dark)',
              borderColor: 'var(--border-strong)',
            }}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between pb-3 border-b border-stone-800">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span
                    className="px-2 py-0.5 rounded text-[10px] font-bold"
                    style={{
                      background: getPriorityBadge(selectedTaskDetails.priority).bg,
                      color: getPriorityBadge(selectedTaskDetails.priority).text,
                    }}
                  >
                    {getPriorityBadge(selectedTaskDetails.priority).label}
                  </span>
                  <span
                    className="px-2.5 py-0.5 rounded-full text-[10px] font-bold"
                    style={{
                      background: getStatusBadge(selectedTaskDetails.status).bg,
                      color: getStatusBadge(selectedTaskDetails.status).text,
                    }}
                  >
                    {getStatusLabel(selectedTaskDetails.status)}
                  </span>
                </div>
                <h3 className="text-base font-bold text-white mt-1">
                  {selectedTaskDetails.task_number != null && (
                    <span className="text-stone-500 font-mono font-normal">#{selectedTaskDetails.task_number} </span>
                  )}
                  {selectedTaskDetails.title}
                </h3>
              </div>

              <button
                onClick={() => setSelectedTaskDetails(null)}
                className="p-1 rounded-lg text-stone-400 hover:text-white hover:bg-stone-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Content */}
            <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
              {/* Task Description */}
              {selectedTaskDetails.description && (
                <div className="p-3.5 rounded-xl bg-stone-900/80 border border-stone-800 text-xs text-stone-300 leading-relaxed">
                  <span className="font-bold text-stone-400 block mb-1">Task description and required deliverables:</span>
                  <p className="whitespace-pre-wrap">{selectedTaskDetails.description}</p>
                </div>
              )}

              {/* Done Link — the one general-purpose task link field (owner decision: Drive Link
                  has been removed everywhere). Optional on every task; shown from 'in_progress'
                  onward OR whenever a value is already set regardless of status (see
                  canShowDoneLink()); never required to close a task (canSubmitTaskForClosing()).
                  Same pattern as CrossTeamTaskBoard.tsx's own field. */}
              {canShowDoneLink(selectedTaskDetails) && (
                <div className="p-3.5 rounded-xl bg-stone-900/80 border border-stone-800">
                  <label className="text-[11px] font-semibold text-stone-400 mb-1.5 flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Done Link:</span>
                  </label>
                  <div className="flex items-start gap-2">
                    {/* One link per line, not a single-line input — see parseDoneLinks in
                        lib/taskLifecycle.ts and the matching comment in CrossTeamTaskBoard.tsx. */}
                    <textarea
                      value={doneLinkDraft}
                      onChange={(e) => setDoneLinkDraft(e.target.value)}
                      placeholder="Link(s) to the finished work (Drive, Figma, ...) — one per line"
                      disabled={selectedTaskDetails.status === 'closed'}
                      rows={3}
                      className="flex-1 px-3 py-2 rounded-xl text-xs bg-stone-950/80 border border-stone-800 text-white placeholder-stone-500 focus:outline-none focus:border-purple-400 disabled:opacity-60 resize-y"
                    />
                    {selectedTaskDetails.status !== 'closed' && doneLinkDraft !== (selectedTaskDetails.done_link || '') && (
                      <button
                        onClick={handleSaveDoneLink}
                        disabled={isSavingDoneLink}
                        className="px-3 py-2 rounded-xl text-xs font-bold text-white bg-purple-600 hover:bg-purple-500 disabled:opacity-50 shrink-0"
                      >
                        {isSavingDoneLink ? 'Saving...' : 'Save'}
                      </button>
                    )}
                  </div>
                  {parseDoneLinks(selectedTaskDetails.done_link).length > 0 && (
                    <div className="mt-1.5 flex flex-col gap-1">
                      {parseDoneLinks(selectedTaskDetails.done_link).map((link, i) => (
                        <a
                          key={`${link}-${i}`}
                          href={link}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-1.5 text-[11px] text-purple-300 hover:text-white truncate"
                          title={link}
                        >
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span className="truncate">{link}</span>
                        </a>
                      ))}
                    </div>
                  )}
                  {selectedTaskDetails.status === 'completed' && canCloseTask(selectedTaskDetails, currentUser, taskAssignees) && (
                    <button
                      onClick={() => handleCloseTask(selectedTaskDetails)}
                      disabled={!canSubmitTaskForClosing(selectedTaskDetails)}
                      title={!canSubmitTaskForClosing(selectedTaskDetails) ? 'This task must reach Completed before it can be closed.' : undefined}
                      className="mt-2 px-3 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      Close Task
                    </button>
                  )}
                </div>
              )}

              {/* Client & Service Info */}
              {(() => {
                const client = clients.find((c) => c.id === selectedTaskDetails.client_id);
                const assignee = taskDirectoryUsers.find((u) => u.id === selectedTaskDetails.assigned_to);

                return (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 rounded-xl bg-stone-900/60 border border-stone-800 text-xs space-y-1">
                      <span className="text-stone-400 text-[11px] block">Linked Client:</span>
                      <p className="font-bold text-white text-sm flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-purple-400" />
                        <span>{client ? client.name : 'Not set'}</span>
                      </p>
                      <p className="text-[11px] text-stone-400">Industry: {client?.industry || '—'}</p>
                    </div>

                    <div className="p-3 rounded-xl bg-stone-900/60 border border-stone-800 text-xs space-y-1">
                      <span className="text-stone-400 text-[11px] block">Assigned Employee:</span>
                      <p className="font-bold text-white text-sm flex items-center gap-1.5">
                        <User className="w-3.5 h-3.5 text-purple-400" />
                        <span>
                          {assignee
                            ? assignee.name
                            : selectedTaskDetails.assigned_to
                              ? 'Unknown employee'
                              : 'Unassigned'}
                        </span>
                      </p>
                      <p className="text-[11px] text-stone-400">Team: {selectedTaskDetails.team || '—'}</p>
                    </div>
                  </div>
                );
              })()}

              {/* Dates & Hours Tracker. Actual Hours is auto-computed (started_at -> completed_at,
                  see computeActualHours in lib/taskLifecycle.ts) — no manual entry anymore. Done
                  Date is the real completion date+time (completed_at), shown alongside Due Date. */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                <div className="p-2.5 rounded-xl bg-stone-900/60 border border-stone-800">
                  <span className="text-[10px] text-stone-400 block">Due Date</span>
                  <span className="font-bold text-white font-mono">{selectedTaskDetails.due_date || '—'}</span>
                </div>

                <div className="p-2.5 rounded-xl bg-stone-900/60 border border-stone-800">
                  <span className="text-[10px] text-stone-400 block">Done Date (actual)</span>
                  <span className="font-bold text-stone-300 font-mono text-[10px]">
                    {selectedTaskDetails.completed_at ? new Date(selectedTaskDetails.completed_at).toLocaleString() : 'Not completed yet'}
                  </span>
                </div>

                <div className="p-2.5 rounded-xl bg-stone-900/60 border border-stone-800">
                  <span className="text-[10px] text-stone-400 block">Est. Hours</span>
                  <span className="font-bold text-purple-300 font-mono">{selectedTaskDetails.estimated_hours || 0}h</span>
                </div>

                <div className="p-2.5 rounded-xl bg-stone-900/60 border border-stone-800">
                  <span className="text-[10px] text-stone-400 block">Actual Hours (auto)</span>
                  <span className="font-bold text-emerald-400 font-mono">
                    {selectedTaskDetails.actual_hours != null ? `${selectedTaskDetails.actual_hours}h` : '—'}
                  </span>
                </div>

                <div className="p-2.5 rounded-xl bg-stone-900/60 border border-stone-800">
                  <span className="text-[10px] text-stone-400 block">Created On</span>
                  <span className="font-bold text-stone-300 font-mono text-[10px]">
                    {selectedTaskDetails.created_at ? selectedTaskDetails.created_at.split('T')[0] : '—'}
                  </span>
                </div>
              </div>

              {/* Linked Brief Information (From database briefs table) */}
              {(() => {
                const linkedBrief = briefs.find((b) => b.client_id === selectedTaskDetails.client_id);

                return (
                  <div className="p-3.5 rounded-xl bg-stone-900/80 border border-stone-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-purple-400" />
                        <span>Linked Brief</span>
                      </span>
                      {linkedBrief && (
                        <span className="text-[10px] text-stone-400 font-mono">
                          Version {linkedBrief.version} • {linkedBrief.service_type}
                        </span>
                      )}
                    </div>

                    {linkedBrief ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[11px]">
                        {Object.entries(linkedBrief.fields).map(([key, val]) => (
                          <div key={key} className="p-2 rounded bg-stone-950/60 border border-stone-800/80">
                            <span className="text-stone-400 block font-mono text-[10px]">{key}:</span>
                            <span className="text-stone-200 font-medium whitespace-pre-wrap line-clamp-3">
                              {Array.isArray(val) ? val.join(', ') : String(val)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-stone-500 py-1">
                        No detailed brief recorded for this client yet.
                      </p>
                    )}
                  </div>
                );
              })()}

              {/* Status Update & Blocker Actions */}
              <div className="p-3.5 rounded-xl bg-stone-900/80 border border-stone-800 space-y-2">
                <span className="text-xs font-bold text-white block">Update task stage:</span>
                <div className="flex flex-wrap gap-2">
                  {(['todo', 'in_progress', 'completed'] as TaskStatus[]).map((st) => (
                    <button
                      key={st}
                      onClick={async () => {
                        try {
                          await onUpdateTaskStatus(selectedTaskDetails.id, st);
                          setSelectedTaskDetails({ ...selectedTaskDetails, status: st });
                          showNotification(`Status changed to "${getStatusLabel(st)}".`);
                        } catch (err) {
                          showNotification('Unable to update task status.', 'error');
                        }
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                        selectedTaskDetails.status === st
                          ? 'bg-purple-600 text-white shadow-md'
                          : 'bg-stone-800 text-stone-400 hover:text-white'
                      }`}
                    >
                      {getStatusLabel(st)}
                    </button>
                  ))}

                  <button
                    onClick={() => {
                      setBlockerModalTask(selectedTaskDetails);
                      setSelectedTaskDetails(null);
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold bg-red-950/80 text-red-400 hover:bg-red-900 transition-colors border border-red-500/40 mr-auto"
                  >
                    Mark Task as Blocked
                  </button>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="pt-3 border-t border-stone-800 flex justify-end">
              <button
                onClick={() => setSelectedTaskDetails(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-stone-800 hover:bg-stone-700 text-white transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: REPORT / RECORD A BLOCKER                                        */}
      {/* ========================================================================= */}
      {blockerModalTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div
            className="w-full max-w-lg rounded-[20px] p-6 space-y-4 border shadow-2xl relative"
            style={{ background: 'var(--surface-dark)', borderColor: 'rgba(245, 163, 163, 0.4)' }}
          >
            <div className="flex items-start justify-between pb-3 border-b border-stone-800">
              <div className="flex items-center gap-2 text-red-400">
                <ShieldAlert className="w-5 h-5" />
                <h3 className="text-sm font-bold text-white">Report Blocker</h3>
              </div>
              <button
                onClick={() => setBlockerModalTask(null)}
                className="p-1 rounded-lg text-stone-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmBlocker} className="space-y-4">
              <div className="p-3 rounded-xl bg-stone-900 border border-stone-800 text-xs">
                <p className="text-stone-400 text-[11px]">Task to document as blocked:</p>
                <p className="font-bold text-white text-sm mt-0.5">{blockerModalTask.title}</p>
              </div>

              <div>
                <label className="text-xs font-semibold text-stone-300 block mb-1.5">
                  Blocker reason in detail (what's preventing progress?):
                </label>
                <textarea
                  rows={4}
                  required
                  value={blockerReason}
                  onChange={(e) => setBlockerReason(e.target.value)}
                  placeholder="Example: Waiting on client to provide ad account access / missing content..."
                  className="w-full p-3 rounded-xl text-xs bg-stone-900 border border-stone-800 text-white placeholder-stone-500 focus:outline-none focus:border-red-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-800">
                <button
                  type="button"
                  onClick={() => setBlockerModalTask(null)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-stone-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-700 text-white shadow-lg transition-all"
                >
                  Confirm — Mark as Blocked
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 3: LOG DAILY ACTIVITY (Saved to daily_logs table)                    */}
      {/* ========================================================================= */}
      {isLoggingDailyActivity && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div
            className="w-full max-w-xl rounded-[20px] p-6 space-y-4 border shadow-2xl relative max-h-[90vh] overflow-y-auto"
            style={{ background: 'var(--surface-dark)', borderColor: 'var(--border-strong)' }}
          >
            <div className="flex items-start justify-between pb-3 border-b border-stone-800">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-purple-400" />
                <h3 className="text-sm font-bold text-white">Daily Activity Log</h3>
              </div>
              <button
                onClick={() => {
                  setIsLoggingDailyActivity(false);
                  setCreateLogError(null);
                }}
                className="p-1 rounded-lg text-stone-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createLogError && (
              <div className="p-3 rounded-xl text-xs flex items-center justify-between gap-3 bg-[rgba(245,163,163,0.15)] border border-[var(--roas-bad)] text-[var(--roas-bad)]">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span className="font-semibold">{createLogError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setCreateLogError(null)}
                  className="text-xs opacity-70 hover:opacity-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            <form onSubmit={handleSubmitDailyLog} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-semibold text-stone-400 block mb-1">Employee:</label>
                  <input
                    type="text"
                    disabled
                    value={effectiveEmployee.name}
                    className="w-full p-2.5 rounded-xl text-xs bg-stone-900 border border-stone-800 text-stone-300"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-stone-400 block mb-1">Report Date:</label>
                  <input
                    type="date"
                    required
                    value={logDate}
                    onChange={(e) => setLogDate(e.target.value)}
                    className="w-full p-2.5 rounded-xl text-xs bg-stone-900 border border-stone-800 text-white focus:outline-none focus:border-purple-500"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-semibold text-stone-400 block mb-1">Client(s) (optional):</label>
                <DailyLogClientPicker
                  clients={clients}
                  selectedClientIds={selectedLogClientIds}
                  onChange={setSelectedLogClientIds}
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-stone-300 block mb-1.5">
                  Summary of today's work and next steps:
                </label>
                <textarea
                  rows={4}
                  required
                  value={dailySummary}
                  onChange={(e) => setDailySummary(e.target.value)}
                  placeholder="Write a summary of the tasks you worked on today, deliverables, and challenges..."
                  className="w-full p-3 rounded-xl text-xs bg-stone-900 border border-stone-800 text-white placeholder-stone-500 focus:outline-none focus:border-purple-500"
                />
              </div>

              {/* Linked Tasks Checkboxes */}
              <div>
                <label className="text-xs font-semibold text-stone-300 block mb-1.5">
                  Link tasks you worked on:
                </label>
                <div className="max-h-36 overflow-y-auto p-2.5 rounded-xl bg-stone-900/90 border border-stone-800 space-y-1.5">
                  {dailyLogChecklistTasks.length === 0 ? (
                    <p className="text-xs text-stone-500">No tasks assigned to this employee.</p>
                  ) : (
                    dailyLogChecklistTasks.map((t) => {
                      const isChecked = selectedLinkedTasks.includes(t.id);
                      const completedOnLogDate = t.completed_at?.split('T')[0] === logDate;

                      return (
                        <label
                          key={t.id}
                          className={`flex items-center gap-2 p-1.5 rounded hover:bg-stone-800 cursor-pointer text-xs text-stone-300 ${
                            completedOnLogDate ? 'bg-emerald-950/30 border border-emerald-800/40' : ''
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedLinkedTasks([...selectedLinkedTasks, t.id]);
                              } else {
                                setSelectedLinkedTasks(selectedLinkedTasks.filter((id) => id !== t.id));
                              }
                            }}
                            className="rounded border-stone-700 text-purple-600 focus:ring-0"
                          />
                          <span className="font-semibold text-white">{t.title}</span>
                          <span className="text-[10px] text-stone-500 mr-auto">({getStatusLabel(t.status)})</span>
                          {completedOnLogDate && (
                            <span className="text-[9px] px-1.5 py-0.2 rounded-full font-bold uppercase bg-emerald-900/60 text-emerald-300 shrink-0">
                              Completed this day
                            </span>
                          )}
                        </label>
                      );
                    })
                  )}
                </div>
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

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-800">
                <button
                  type="button"
                  onClick={() => {
                    setIsLoggingDailyActivity(false);
                    setCreateLogError(null);
                    setDailyLogStagedAttachments([]);
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-stone-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingLog}
                  className="px-5 py-2 rounded-xl text-xs font-bold text-white transition-all shadow-lg hover:opacity-90 disabled:opacity-50"
                  style={{ background: 'var(--gradient-badge)', border: '1px solid var(--border-strong)' }}
                >
                  {isSubmittingLog ? 'Saving...' : 'Save Daily Report'}
                </button>
              </div>
            </form>
          </div>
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

      {/* Extra Effort Log Modal — the genuine "document initiative" entry
          point, distinct from the incidental 'blocker' auto-log below. */}
      {isLoggingExtraEffort && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div
            className="w-full max-w-lg rounded-[20px] p-6 space-y-4 border shadow-2xl relative"
            style={{ background: 'var(--surface-dark)', borderColor: 'var(--border-strong)' }}
          >
            <div className="flex items-start justify-between pb-3 border-b border-stone-800">
              <div className="flex items-center gap-2">
                <Star className="w-5 h-5 text-amber-300" />
                <h3 className="text-sm font-bold text-white">Log Extra Effort</h3>
              </div>
              <button
                onClick={() => setIsLoggingExtraEffort(false)}
                className="p-1 rounded-lg text-stone-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-[11px] text-stone-400">
              Document initiative beyond your normal task scope (e.g. mentoring, process improvements). Tracked
              separately from task performance.
            </p>

            <form onSubmit={handleSubmitExtraEffort} className="space-y-4">
              <div>
                <label className="text-[11px] font-semibold text-stone-400 block mb-1">Date:</label>
                <input
                  type="date"
                  required
                  value={extraEffortDate}
                  onChange={(e) => setExtraEffortDate(e.target.value)}
                  className="w-full p-2.5 rounded-xl text-xs bg-stone-900 border border-stone-800 text-white focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-stone-300 block mb-1.5">What did you do?</label>
                <textarea
                  rows={4}
                  required
                  value={extraEffortText}
                  onChange={(e) => setExtraEffortText(e.target.value)}
                  placeholder="Describe the extra effort or initiative..."
                  className="w-full p-3 rounded-xl text-xs bg-stone-900 border border-stone-800 text-white placeholder-stone-500 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-800">
                <button
                  type="button"
                  onClick={() => setIsLoggingExtraEffort(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-stone-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingExtraEffort}
                  className="px-5 py-2 rounded-xl text-xs font-bold text-white transition-all shadow-lg hover:opacity-90 disabled:opacity-50"
                  style={{ background: 'linear-gradient(135deg, #f59e0b, #d97706)', border: '1px solid rgba(245, 158, 11, 0.4)' }}
                >
                  {isSubmittingExtraEffort ? 'Saving...' : 'Save Note'}
                </button>
              </div>
            </form>
          </div>
        </div>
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
