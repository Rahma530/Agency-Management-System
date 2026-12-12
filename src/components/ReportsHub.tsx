import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, TrendingUp, FileText, AlertTriangle, ClipboardList, Search, Edit2, Trash2, X } from 'lucide-react';
import {
  ClientRecord,
  UserRecord,
  AssignmentRecord,
  ReportRecord,
  ClientComparisonRecord,
  DailyLogRecord,
  ExtraNoteRecord,
  ServiceType,
  TaskRecord,
  TaskAssigneeRecord,
  PlatformConnectionRecord,
} from '../types/database';
import {
  ComparisonGranularity,
  DateRange,
  ReportMode,
  ReportScope,
  resolveClientsForSubject,
  resolveComparisonPeriods,
  detectClientAnomalies,
  ClientAnomalyResult,
} from '../lib/reportingEngine';
import { matchesClientQuery } from '../lib/clientSearch';
import { canEditOwnDailyLog } from '../lib/dailyLogs';
import { parseDoneLinks } from '../lib/taskLifecycle';
import { getTodayStr } from '../lib/employeeWork';
import { TEAM_LEAD_TO_AGENT_ROLE } from '../data/roles';
import { canSelectAnyReportAgent, getReportClientServiceLock, isSelectableReportAgent } from '../lib/reportAgentEligibility';
import { EmployeeClientScopeMode } from '../lib/reportDraftSources';
import {
  ALL_SERVICES_TOKENS,
  AllServicesToken,
  CREATIVE_TOKEN,
  DEFAULT_ALL_SERVICES_SELECTION,
  REPORT_BUCKET_LABELS,
  allServicesFilterValue,
} from '../lib/reportServiceFilter';
import {
  ComparisonCard,
  FiledReportsList,
  describeComparisonScope,
  formatPeriodLabel,
  buildCampaignSummaryPayload,
  runWorkItemBatches,
  CampaignSummaryPayload,
  CampaignSummaryGenerationResult,
  CampaignSummaryWorkItem,
  WorkItemGroupGenerationResult,
  StructuredClientReportGenerationResult,
} from './reporting/ComparisonDisplay';
import { DailyLogEditModal } from './DailyLogEditModal';
import { ReportDraftWorkspace, ReportScopeKind } from './reporting/ReportDraftWorkspace';

function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
function daysBetweenIso(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

interface ReportsHubProps {
  currentUser: UserRecord;
  users: UserRecord[];
  clients: ClientRecord[];
  assignments: AssignmentRecord[];
  reports: ReportRecord[];
  clientComparisons: ClientComparisonRecord[];
  dailyLogs?: DailyLogRecord[];
  extraNotes?: ExtraNoteRecord[];
  // Only needed for the Daily Activity Log feed's Edit modal (a log's own linked-tasks checklist)
  // — never used for scoping/filtering anything else in this hub.
  tasks?: TaskRecord[];
  taskAssignees?: TaskAssigneeRecord[];
  // Comparison section's media_buying/social_media gating — see unconnectedServices below.
  platformConnections?: PlatformConnectionRecord[];
  // On-demand backfill for dailyLogs/extraNotes beyond App.tsx's default recent window — see the
  // useEffect calling these below. Optional so a caller that hasn't wired windowed loading still
  // renders (it would just never see rows older than whatever it already passed in dailyLogs).
  onEnsureDailyLogsSince?: (sinceIso: string) => void;
  onEnsureAllDailyLogsLoaded?: () => void;
  onEnsureExtraNotesSince?: (sinceIso: string) => void;
  // Same backfill contract, for reports/client_comparisons — see App.tsx's ensureReportsSince/
  // ensureClientComparisonsSince (2026-12-12, replacing their earlier flat row cap).
  onEnsureReportsSince?: (sinceIso: string) => void;
  onEnsureClientComparisonsSince?: (sinceIso: string) => void;
  onGenerateComparison: (
    scope: ReportScope,
    mode: ReportMode,
    granularity: ComparisonGranularity | 'custom',
    custom?: { currentRange: DateRange; previousRange?: DateRange }
  ) => Promise<ClientComparisonRecord | null>;
  onGenerateReport: (comparisonId: string, period: string) => Promise<void>;
  // Phase 4 (AI Orchestrator): reuses this hub's existing nav-level access gate. The single AI
  // action on this page is bound to the selected scope/period controls below, both for the
  // Comparison section's own button and for "AI Summary" inside the Draft section.
  onGenerateAiSummary?: (payload: CampaignSummaryPayload) => Promise<CampaignSummaryGenerationResult>;
  // Report Workspace's "Group similar entries" action (WORK_ITEM_GROUP) — a separate, narrower AI
  // call from AI Summary above: it only ever decides which same-employee work-log items repeat
  // the same activity and merges them with a server-verified count, never rewrites prose. Optional
  // for the same reason onGenerateAiSummary is (a caller that hasn't wired AI yet still renders).
  onGroupWorkItems?: (
    items: { id: string; employee?: string; text: string }[]
  ) => Promise<WorkItemGroupGenerationResult>;
  // Backs Report Workspace's "AI Summary" button (STRUCTURED_CLIENT_REPORT) as of 2026-11-07 — see
  // ReportDraftWorkspace.tsx's own prop comment. Optional for the same reason onGenerateAiSummary/
  // onGroupWorkItems above are (a caller that hasn't wired AI yet still renders).
  onGenerateStructuredReport?: (payload: {
    client_name: string;
    period_label: string;
    sections: { heading: string; body: string }[];
  }) => Promise<StructuredClientReportGenerationResult>;
  onUpdateDailyLog: (
    logId: string,
    updates: { date: string; summary_text: string; linked_task_ids: string[]; client_id: string | null }
  ) => Promise<void>;
  onDeleteDailyLog: (logId: string) => Promise<void>;
  onReportChanged: (report: ReportRecord) => void;
  onReportDeleted: (reportId: string) => void;
}

// Role-agnostic reporting entry point: unlike ClientDashboard's per-client "Reports &
// Comparisons" tab (which requires already being inside one client's dashboard), this covers
// the two cases that don't fit that model — "all of my clients pooled together" and, for team
// leads, "a specific direct report's clients pooled together" — alongside the same single-client
// generation ClientDashboard already offers, so a client-scoped report can be started from
// either surface. Available to every team lead and agent role plus Executive/Head of Technical;
// gated at the nav level via the 'reports' AppModuleId in data/roles.ts.
//
// Single unified page (no Create/Workspace/Saved/Archived tabs): Setup (scope+period+Pull
// sources) -> Sources (work logs + merged daily-activity feed) -> Comparison (same scope, its own
// two editable periods A/B) -> Draft (edit + AI Summary) -> Save/Approve/PDF/Archive -> Saved +
// Archived reports list, in that order, all on one scroll.
export const ReportsHub: React.FC<ReportsHubProps> = ({
  currentUser,
  users,
  clients,
  assignments,
  reports,
  clientComparisons,
  dailyLogs = [],
  extraNotes = [],
  tasks = [],
  taskAssignees = [],
  platformConnections = [],
  onEnsureDailyLogsSince,
  onEnsureAllDailyLogsLoaded,
  onEnsureExtraNotesSince,
  onEnsureReportsSince,
  onEnsureClientComparisonsSince,
  onGenerateComparison,
  onGenerateReport,
  onGenerateAiSummary,
  onGroupWorkItems,
  onGenerateStructuredReport,
  onUpdateDailyLog,
  onDeleteDailyLog,
  onReportChanged,
  onReportDeleted,
}) => {
  const agentRoleForLead = TEAM_LEAD_TO_AGENT_ROLE[currentUser.role];
  const isTeamLead = !!agentRoleForLead;
  const canSelectAnyActiveAgent = canSelectAnyReportAgent(currentUser.role);
  const canSelectSpecificAgent = isTeamLead || canSelectAnyActiveAgent;

  // Combined-scope item C (extended here to close the same gap ClientDashboard.tsx just closed):
  // which service(s) this viewer may see on a comparison row's ComparisonCard. Unlike
  // ClientDashboard.tsx's version, this needs no per-client check — visibleComparisons below
  // already restricts which ROWS this viewer sees at all (via resolveClientsForSubject/myClientIds,
  // the same client-scoping mechanism), so every row that gets this far is already one this viewer
  // is allowed to know exists; this only narrows which SERVICE(S) within that row they see, exactly
  // the same DISPLAY-level narrowing ClientDashboard.tsx's viewerServiceFilter does, since RLS/the
  // client-scoping above operates per-row, never per-key inside metrics_current's JSON blob. An
  // am_agent here is unconditionally "sees everything" (not scoped to one specific client's
  // am_agent_id the way ClientDashboard.tsx's hasReportsAccess is) because myClientIds already only
  // ever contains clients THIS am_agent owns (resolveClientsForSubject's am_agent branch) — any row
  // visible here is already their own client's row.
  const seesAllServices =
    currentUser.role === 'executive' ||
    currentUser.role === 'head_of_technical' ||
    currentUser.role === 'am_team_lead' ||
    currentUser.role === 'am_agent';
  const viewerServiceFilter: ServiceType[] | undefined = seesAllServices
    ? undefined
    : currentUser.role === 'media_buying_team_lead' || currentUser.role === 'media_buying_agent'
    ? ['media_buying']
    : currentUser.role === 'seo_team_lead' || currentUser.role === 'seo_agent' || currentUser.role === 'store_manager'
    ? ['seo']
    : currentUser.role === 'social_media_team_lead' || currentUser.role === 'social_media_agent'
    ? ['social_media']
    : undefined;

  // Point 9's aggregate daily-activity report — manager/leadership audience only. Note this
  // never widens visibility: dailyLogs here is whatever direct_report_visible() already let
  // through (a team lead's own reports' logs; executive/head_of_technical see everyone's), the
  // same scope MyWorkHub/DailyOperationsModule already operate under. This is a client filter
  // over already-visible rows, not a new access grant.
  const canSeeDailyActivityReport =
    currentUser.role === 'executive' || currentUser.role === 'head_of_technical' || isTeamLead;
  const [dailyLogClientFilter, setDailyLogClientFilter] = useState('all');
  const [dailyLogEmployeeFilter, setDailyLogEmployeeFilter] = useState('all');
  const [dailyLogSearch, setDailyLogSearch] = useState('');
  // Off by default: the Activity tab follows the top bar's own period (periodStart/periodEnd) so
  // switching it never means re-picking a date range — "all dates" is an explicit opt-out.
  const [dailyLogAllDates, setDailyLogAllDates] = useState(false);
  // Hidden-by-default, matching the same convention already applied to Daily Log/Extra Effort in
  // DailyOperationsModule.tsx/MyWorkHub.tsx: this tab must show nothing until a date/range has
  // actually been picked, not periodStart/periodEnd's own current-month default (which exists
  // only to give report generation *some* starting value, never meant as "show this by
  // default" for the activity feed sitting on the same top bar). Flips true the moment the user
  // touches periodStart/periodEnd themselves (manually or via a Weekly/Monthly/Quarterly/Yearly
  // shortcut) — see applyPeriodShortcut and the two date inputs' onChange below.
  const [hasPickedActivityRange, setHasPickedActivityRange] = useState(false);
  const [dailyLogVisibleCount, setDailyLogVisibleCount] = useState(50);
  // Point 3: "التقرير"/"سجل النشاط" — both stay mounted (display:none, never unmounted) so
  // switching tabs can never lose an unsaved draft in ReportDraftWorkspace or this tab's own
  // search/filter state below.
  const [activeTab, setActiveTab] = useState<'report' | 'activity'>('report');
  const employeesWithLogs = useMemo(() => {
    const ids = new Set(dailyLogs.map((l) => l.user_id));
    return users.filter((u) => ids.has(u.id)).sort((a, b) => a.name.localeCompare(b.name));
  }, [dailyLogs, users]);
  const todayStr = useMemo(() => getTodayStr(), []);
  const [editingDailyLog, setEditingDailyLog] = useState<DailyLogRecord | null>(null);
  const [selectedDailyLog, setSelectedDailyLog] = useState<DailyLogRecord | null>(null);
  const [dailyLogActionError, setDailyLogActionError] = useState<string | null>(null);
  const [workspaceReportId, setWorkspaceReportId] = useState<string | null>(null);
  const [selectedLegacyReport, setSelectedLegacyReport] = useState<ReportRecord | null>(null);
  const [reportListFilter, setReportListFilter] = useState<'all' | 'active' | 'archived'>('all');
  const [reportSearch, setReportSearch] = useState('');
  const [reportStatusFilter, setReportStatusFilter] = useState<'all' | 'draft' | 'final'>('all');
  const [selectedComparisonId, setSelectedComparisonId] = useState('');
  const [workspaceClearToken, setWorkspaceClearToken] = useState(0);

  const handleSaveEditedDailyLog = async (updates: {
    date: string;
    summary_text: string;
    linked_task_ids: string[];
    client_id: string | null;
  }) => {
    if (!editingDailyLog) return;
    await onUpdateDailyLog(editingDailyLog.id, updates);
    setEditingDailyLog(null);
  };

  const handleDeleteDailyLogClick = async (log: DailyLogRecord) => {
    if (!window.confirm('Delete this daily log? This cannot be undone.')) return;
    setDailyLogActionError(null);
    try {
      await onDeleteDailyLog(log.id);
    } catch (err: any) {
      setDailyLogActionError(err?.message || 'Unable to delete this log.');
    }
  };
  const clientsWithLogs = useMemo(
    () => clients.filter((c) => dailyLogs.some((l) => l.client_id === c.id)),
    [clients, dailyLogs]
  );

  const openFiledReport = (report: ReportRecord) => {
    if (report.scope_type === 'client' || report.scope_type === 'employee') {
      if (report.scope_type === 'client') {
        setScopeKind('client');
        setClientId(report.client_id || '');
      } else {
        setScopeKind(report.subject_user_id === currentUser.id ? 'own' : 'employee');
        setSubjectUserId(report.subject_user_id || '');
      }
      const [periodFrom, periodTo] = (report.period || '').split('_');
      if (periodFrom && periodTo) {
        setPeriodStart(periodFrom);
        setPeriodEnd(periodTo);
      }
    }
    setWorkspaceReportId(report.id);
    setSelectedLegacyReport(report.scope_type === 'client' || report.scope_type === 'employee' ? null : report);
  };

  const handleWorkspaceReportChanged = (report: ReportRecord) => {
    onReportChanged(report);
    setWorkspaceReportId(report.id);
  };

  const handleWorkspaceReportDeleted = (reportId: string) => {
    onReportDeleted(reportId);
    setWorkspaceReportId(null);
  };

  const myClients = useMemo(
    () => resolveClientsForSubject(currentUser, clients, assignments),
    [currentUser, clients, assignments]
  );

  const selectableAgents = useMemo(
    () =>
      users
        .filter((user) => isSelectableReportAgent(currentUser, user))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [users, currentUser]
  );

  // ======================================================================
  // Setup — one scope, one from-to period, shared by Sources/Draft (ReportDraftWorkspace) AND
  // Comparison below (resolvedScope). No second scope/period picker anywhere else on this page.
  // ======================================================================
  const [scopeKind, setScopeKind] = useState<ReportScopeKind>('client');
  const [clientId, setClientId] = useState('');
  const [subjectUserId, setSubjectUserId] = useState('');
  const [employeeScopeMode, setEmployeeScopeMode] = useState<EmployeeClientScopeMode | ''>('');
  const [selectedClientIds, setSelectedClientIds] = useState<string[]>([]);
  // CLIENT-scope bucket filter (see lib/reportServiceFilter.ts). "All Services" is a multi-select
  // over every bucket except creative (creative is excluded by default); the "Creative" view sends
  // the creative bucket alone. Only Choice roles get this picker; the server is the actual enforcer
  // either way (a Locked role's forced filter always wins), see getReportClientServiceLock().
  const [clientServiceView, setClientServiceView] = useState<'all' | 'creative'>('all');
  const [allServicesSelection, setAllServicesSelection] = useState<AllServicesToken[]>([...DEFAULT_ALL_SERVICES_SELECTION]);
  const reportClientServiceLock = useMemo(() => getReportClientServiceLock(currentUser.role), [currentUser.role]);
  const clientServiceFilter = useMemo<string>(
    () => (clientServiceView === 'creative'
      ? CREATIVE_TOKEN
      : allServicesFilterValue(allServicesSelection) ?? allServicesFilterValue([...DEFAULT_ALL_SERVICES_SELECTION]) ?? ''),
    [clientServiceView, allServicesSelection]
  );
  // What gets sent to the server and matched against saved reports. Locked roles keep sending
  // null, exactly as before: the server forces their filter regardless of what they send.
  const serviceFilterForRequests = reportClientServiceLock === 'choice' ? clientServiceFilter : null;
  // Reset the view whenever the client or scope changes, so a stale selection never silently
  // carries over onto a different client/scope.
  useEffect(() => {
    setClientServiceView('all');
    setAllServicesSelection([...DEFAULT_ALL_SERVICES_SELECTION]);
  }, [clientId, scopeKind]);
  const toggleAllServicesToken = (token: AllServicesToken) => {
    setAllServicesSelection((previous) => {
      if (previous.includes(token)) return previous.length === 1 ? previous : previous.filter((t) => t !== token);
      return [...previous, token];
    });
  };
  const serviceChipClass = (active: boolean) =>
    `px-2.5 py-1 rounded-lg text-[11px] border transition ${
      active
        ? 'bg-purple-600 text-white border-purple-500 shadow'
        : 'bg-stone-900/60 text-stone-400 border-stone-800 hover:text-white'
    }`;
  const todayIso = useMemo(() => getTodayStr(), []);
  const [periodStart, setPeriodStart] = useState(`${todayIso.slice(0, 8)}01`);
  const [periodEnd, setPeriodEnd] = useState(todayIso);
  // Any manual date edit (top bar A, or Comparison's own A/B below) flips this to 'custom' — see
  // the onChange handlers on those date inputs and applyPeriodShortcut below.
  const [periodShortcut, setPeriodShortcut] = useState<ComparisonGranularity | 'custom'>('custom');
  // Client combobox (Report scope: client): one field that both searches AND shows the current
  // selection, replacing the old two-control layout (a search box filtering a SEPARATE <select>
  // the user had to open to see/pick a result) — requested as smoother: type, see matches drop
  // down right under the field, click one, done. clientSearchQuery is still the single source of
  // truth for the input's text; it doubles as the search filter while typing and as the selected
  // client's displayed name once something is picked.
  const [clientSearchQuery, setClientSearchQuery] = useState('');
  const [clientComboboxOpen, setClientComboboxOpen] = useState(false);
  const clientComboboxRef = useRef<HTMLDivElement | null>(null);
  // Only re-syncs the input's text to the selected client's name when clientId itself actually
  // changes (a fresh pick, or a report opened programmatically via openFiledReport) — never on an
  // unrelated `myClients` reference change (a background refetch elsewhere), which would otherwise
  // silently overwrite whatever the user is mid-typing for a NEW search while a client is already
  // selected. Same reference-churn pitfall as the reports-list reset bug fixed separately.
  const lastSyncedClientIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (clientId && clientId !== lastSyncedClientIdRef.current) {
      const client = myClients.find((c) => c.id === clientId);
      if (client) setClientSearchQuery(client.name);
      lastSyncedClientIdRef.current = clientId;
    } else if (!clientId) {
      lastSyncedClientIdRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);
  useEffect(() => {
    if (!clientComboboxOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (clientComboboxRef.current && !clientComboboxRef.current.contains(event.target as Node)) {
        setClientComboboxOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [clientComboboxOpen]);

  // Activity tab's own filters — sorted by the log's own `date` (newest first), then by
  // `created_at` as a tiebreaker for logs sharing the same date, so a backdated or future-dated
  // entry sits where its date says. Period-filtered against the SAME top-bar periodStart/
  // periodEnd used by Sources/Draft/Comparison, unless "all dates" is on.
  const dailyLogsForClientsWithUsers = useMemo(() => {
    // Hidden by default (see hasPickedActivityRange above) — "all dates" is its own explicit
    // opt-out, so it bypasses this gate the same way it already bypasses the date-range filter
    // below.
    if (!dailyLogAllDates && !hasPickedActivityRange) return [];
    return dailyLogs
      .filter((l) => dailyLogClientFilter === 'all' || l.client_id === dailyLogClientFilter)
      .filter((l) => dailyLogEmployeeFilter === 'all' || l.user_id === dailyLogEmployeeFilter)
      .filter((l) => dailyLogAllDates || !periodStart || !periodEnd || (l.date >= periodStart && l.date <= periodEnd))
      .sort((a, b) => b.date.localeCompare(a.date) || (b.created_at || '').localeCompare(a.created_at || ''));
  }, [dailyLogs, dailyLogClientFilter, dailyLogEmployeeFilter, dailyLogAllDates, hasPickedActivityRange, periodStart, periodEnd]);
  const filteredDailyLogs = useMemo(() => {
    const query = dailyLogSearch.trim().toLowerCase();
    if (!query) return dailyLogsForClientsWithUsers;
    return dailyLogsForClientsWithUsers.filter((log) => {
      const logUser = users.find((user) => user.id === log.user_id);
      const logClient = log.client_id ? clients.find((client) => client.id === log.client_id) : null;
      return [logUser?.name || '', logClient?.name || '', log.summary_text || '']
        .some((value) => value.toLowerCase().includes(query));
    });
  }, [dailyLogsForClientsWithUsers, dailyLogSearch, users, clients]);
  const visibleDailyLogs = useMemo(
    () => filteredDailyLogs.slice(0, dailyLogVisibleCount),
    [filteredDailyLogs, dailyLogVisibleCount]
  );
  useEffect(() => {
    setDailyLogVisibleCount(50);
  }, [dailyLogClientFilter, dailyLogEmployeeFilter, dailyLogSearch, dailyLogAllDates, periodStart, periodEnd]);

  const searchedClients = useMemo(
    () => myClients.filter((c) => matchesClientQuery(c, clientSearchQuery)),
    [myClients, clientSearchQuery]
  );

  const resolvedScope: ReportScope | null =
    scopeKind === 'client'
      ? (clientId ? { type: 'client', clientId } : null)
      : scopeKind === 'own'
      ? { type: 'agent', agentId: currentUser.id }
      : (subjectUserId ? { type: 'agent', agentId: subjectUserId } : null);

  // Top bar is the sole scope/period reference: changing it here looks for a matching draft
  // (same scope + period) and opens it automatically, or clears the workspace to its empty state.
  const topBarEffectiveScopeType: 'client' | 'employee' = scopeKind === 'client' ? 'client' : 'employee';
  const topBarEffectiveSubjectUserId = scopeKind === 'own' ? currentUser.id : subjectUserId;
  const matchingWorkspaceReportId = useMemo(() => {
    if (topBarEffectiveScopeType === 'client' ? !clientId : !topBarEffectiveSubjectUserId) return null;
    const periodKey = `${periodStart}_${periodEnd}`;
    const candidates = reports
      .filter(
        (r) =>
          (r.scope_type === 'client' || r.scope_type === 'employee') &&
          !r.archived_at &&
          r.period === periodKey &&
          (topBarEffectiveScopeType === 'client'
            ? r.client_id === clientId && (r.client_service_filter || null) === serviceFilterForRequests
            : r.subject_user_id === topBarEffectiveSubjectUserId)
      )
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    return candidates[0]?.id || null;
  }, [reports, topBarEffectiveScopeType, clientId, serviceFilterForRequests, topBarEffectiveSubjectUserId, periodStart, periodEnd]);

  const lastSyncedScopeKey = useRef('');
  useEffect(() => {
    const scopeKey = `${topBarEffectiveScopeType}:${clientId}:${serviceFilterForRequests || ''}:${topBarEffectiveSubjectUserId}:${periodStart}:${periodEnd}`;
    if (lastSyncedScopeKey.current === scopeKey) return;
    lastSyncedScopeKey.current = scopeKey;
    if (matchingWorkspaceReportId) {
      setWorkspaceReportId(matchingWorkspaceReportId);
    } else {
      setWorkspaceClearToken((n) => n + 1);
    }
  }, [matchingWorkspaceReportId, topBarEffectiveScopeType, clientId, serviceFilterForRequests, topBarEffectiveSubjectUserId, periodStart, periodEnd]);

  // ======================================================================
  // Comparison — same resolvedScope as Setup, its own two independently editable periods (A =
  // current, B = previous). Defaults: A mirrors Setup's period, B is the same-length period right
  // before A — recomputed only until the viewer actually edits either Comparison date field.
  // ======================================================================
  const [reportMode, setReportMode] = useState<ReportMode>('period_summary');
  const [customCurrentRange, setCustomCurrentRange] = useState<DateRange>({ start: '', end: '' });
  const [customPreviousRange, setCustomPreviousRange] = useState<DateRange>({ start: '', end: '' });
  const comparisonPeriodTouched = useRef(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatingReportForComparisonId, setGeneratingReportForComparisonId] = useState<string | null>(null);

  useEffect(() => {
    // A named shortcut (weekly/monthly/quarterly/yearly) already set an exact calendar-aware B
    // via applyPeriodShortcut below — this generic day-count-based fallback only applies while
    // periodShortcut is 'custom' (the initial default, or after a manual date edit), so it never
    // overwrites a shortcut's own precise previous period.
    if (periodShortcut !== 'custom') return;
    if (comparisonPeriodTouched.current) return;
    if (!periodStart || !periodEnd || periodStart > periodEnd) return;
    setCustomCurrentRange({ start: periodStart, end: periodEnd });
    const lengthDays = daysBetweenIso(periodStart, periodEnd) + 1;
    const prevEnd = addDaysIso(periodStart, -1);
    const prevStart = addDaysIso(prevEnd, -(lengthDays - 1));
    setCustomPreviousRange({ start: prevStart, end: prevEnd });
  }, [periodStart, periodEnd, periodShortcut]);

  // App.tsx only keeps a recent rolling window of dailyLogs/extraNotes in memory by default (see
  // RECENT_DATA_WINDOW_DAYS in App.tsx) to cut the Egress/Log Ingestion that fetching these
  // ever-growing tables in full, on every load, was driving up. This hub is the one place that can
  // legitimately need older rows — a custom report period starting before the window, or the
  // Activity tab's "all dates" toggle — so it backfills exactly that gap on demand instead of
  // assuming everything is already loaded. A no-op once the relevant range/table is already covered
  // (checked inside the ensure* callbacks themselves against App.tsx's own bookkeeping), so this is
  // safe to fire on every periodStart/dailyLogAllDates change rather than only the first time.
  useEffect(() => {
    onEnsureDailyLogsSince?.(periodStart);
    onEnsureExtraNotesSince?.(periodStart);
    // reports/client_comparisons got the same windowed-load treatment on 2026-12-12 (see
    // App.tsx's refreshReports/refreshClientComparisons) — same trigger, same reasoning: this
    // hub is the one place a custom period can legitimately reach outside the loaded window.
    onEnsureReportsSince?.(periodStart);
    onEnsureClientComparisonsSince?.(periodStart);
  }, [periodStart, onEnsureDailyLogsSince, onEnsureExtraNotesSince, onEnsureReportsSince, onEnsureClientComparisonsSince]);

  useEffect(() => {
    if (dailyLogAllDates) {
      onEnsureAllDailyLogsLoaded?.();
    }
  }, [dailyLogAllDates, onEnsureAllDailyLogsLoaded]);

  // Weekly/Monthly/Quarterly/Yearly shortcut (point 4): fills top-bar period A from
  // resolveComparisonPeriods (same reportingEngine.ts logic PeriodSelector.tsx already uses), and
  // — if comparison mode is on — B from its calendar-aware previous period, in one shot, no
  // duplicated picking. A manual edit on any of the four date fields below flips periodShortcut
  // back to 'custom' (see those fields' onChange) and this shortcut no longer drives them.
  const applyPeriodShortcut = (granularity: ComparisonGranularity) => {
    const { current, previous } = resolveComparisonPeriods(granularity);
    setPeriodShortcut(granularity);
    comparisonPeriodTouched.current = false;
    setPeriodStart(current.range.start);
    setPeriodEnd(current.range.end);
    setCustomCurrentRange(current.range);
    setCustomPreviousRange(previous.range);
    setHasPickedActivityRange(true);
  };

  const isSinglePeriod = reportMode === 'period_summary';

  const handleGenerate = async () => {
    if (!resolvedScope) return;
    const missingCurrent = !customCurrentRange.start || !customCurrentRange.end;
    const missingPrevious = !isSinglePeriod && (!customPreviousRange.start || !customPreviousRange.end);
    if (missingCurrent || missingPrevious) return;
    setIsGenerating(true);
    try {
      const generated = await onGenerateComparison(
        resolvedScope,
        reportMode,
        'custom',
        { currentRange: customCurrentRange, previousRange: isSinglePeriod ? undefined : customPreviousRange }
      );
      if (generated) setSelectedComparisonId(generated.id);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleGenerateReport = async (comparison: ClientComparisonRecord) => {
    setGeneratingReportForComparisonId(comparison.id);
    try {
      await onGenerateReport(comparison.id, comparison.period_current);
    } finally {
      setGeneratingReportForComparisonId(null);
    }
  };

  // What's visible in this hub: my own client-scoped comparisons, my own aggregate, and — for
  // team leads — any direct report's aggregate; leadership sees any selectable active agent's
  // aggregate. Purely a display filter; the RLS policies behind
  // onGenerateComparison/the reports and client_comparisons fetches are the actual access
  // control, this just keeps the list relevant instead of showing every row the fetch returned.
  const myClientIds = useMemo(() => new Set(myClients.map((c) => c.id)), [myClients]);
  const selectableAgentIds = useMemo(() => new Set(selectableAgents.map((u) => u.id)), [selectableAgents]);

  const visibleComparisons = useMemo(
    () =>
      clientComparisons
        .filter(
          (c) =>
            (c.client_id && myClientIds.has(c.client_id)) ||
            (c.agent_id && (c.agent_id === currentUser.id || selectableAgentIds.has(c.agent_id)))
        )
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')),
    [clientComparisons, myClientIds, selectableAgentIds, currentUser.id]
  );

  // AI Summary is intentionally a fresh generation, not an "ensure" lookup: its source data is
  // selected anew by ReportDraftWorkspace, and its metrics must be recomputed from the current
  // in-scope records rather than borrowing a same-period comparison saved by an earlier request.
  // handleGenerateComparison keeps its normal upsert behavior for the comparison display; this
  // bypasses only the client-side reuse shortcut used by the comparison UI.
  const generateComparisonForSummary = async (mode: ReportMode): Promise<ClientComparisonRecord | null> => {
    if (!resolvedScope) return null;
    if (!customCurrentRange.start || !customCurrentRange.end) return null;
    if (mode === 'comparison' && (!customPreviousRange.start || !customPreviousRange.end)) return null;
    const comparison = await onGenerateComparison(
      resolvedScope,
      mode,
      'custom',
      { currentRange: customCurrentRange, previousRange: mode === 'comparison' ? customPreviousRange : undefined }
    );
    if (comparison) setSelectedComparisonId(comparison.id);
    return comparison;
  };

  // Draft section's sole AI action — always recomputes the comparison for this request, then
  // formats the result into plain draft text.
  // workItems (optional): the draft's own work-log lines, one call per ~25-item batch, strictly
  // sequential — see runWorkItemBatches/buildWorkItemBatches in ComparisonDisplay.tsx for why (a
  // single request can't safely rephrase 80+ lines, and a flat cap would silently drop the rest
  // of a long period instead). Every batch call reuses this request's freshly-computed
  // comparison/metrics payload — only its work_items slice differs.
  const requestDraftAiSummary = async (
    creatorNote?: string,
    workItems?: CampaignSummaryWorkItem[]
  ): Promise<
    | {
        ok: true;
        text: string;
        partial?: boolean;
        items?: { id: string; text: string }[];
        // The metrics-comparison prose only (summaryResult.summary + its by-service breakdown) —
        // kept separate from `text`'s flat, structure-less join of every rephrased work item so
        // ReportDraftWorkspace.tsx's requestAiSummary can prepend just this part onto a FULL
        // re-render of the work-logs section (headings, service buckets, trailing "بتاريخ D/M"
        // clauses all restored — see that function's own comment for why `text` itself can't be
        // used as the new draft content when work items were involved).
        summaryOverview?: string;
      }
    | { ok: false; message: string }
  > => {
    if (!onGenerateAiSummary) return { ok: false, message: 'AI Summary is not available.' };
    const comparison = await generateComparisonForSummary(reportMode);
    // onGenerateComparison (handleGenerateComparison in App.tsx) returns null for several distinct
    // reasons and already shows its own specific toast notification for each one (e.g. "No clients
    // found for this scope — nothing to report on." when the subject's role has no client-facing
    // service to compute metrics for — true by design for every internal/non-client role such as
    // ai_engineer or am_team_lead's own department-admin work; also shown on a data-fetch error or
    // a save failure). This inline message can't know which of those happened, so instead of a
    // bare dead-end it points back at that notification rather than repeating a guess.
    if (!comparison) {
      return {
        ok: false,
        message:
          'Could not generate an AI summary for this scope/period — see the notification above for the specific reason (a common one: this role has no client-tracked work to compare for this period).',
      };
    }

    if (!workItems || workItems.length === 0) {
      const result = await onGenerateAiSummary(buildCampaignSummaryPayload(comparison, viewerServiceFilter, creatorNote));
      if (!result.ok) return { ok: false, message: result.message };
      const sections = [result.result.summary, ...result.result.by_service.map((entry) => entry.text)];
      return { ok: true, text: sections.join('\n\n') };
    }

    const { items, anyBatchFellBack, summaryResult } = await runWorkItemBatches(workItems, (batch) =>
      onGenerateAiSummary(buildCampaignSummaryPayload(comparison, viewerServiceFilter, creatorNote, batch))
    );
    const summaryOverview = summaryResult
      ? [summaryResult.summary, ...summaryResult.by_service.map((entry) => entry.text)].join('\n\n')
      : undefined;
    const sections = [...(summaryOverview ? [summaryOverview] : []), ...items.map((item) => item.text)];
    if (sections.length === 0) return { ok: false, message: 'The AI Summary could not be generated for any batch.' };
    // items: the same {id, text} pairs used to build `sections` above, kept structured (not just
    // flattened into the joined string) so the Draft workspace can carry each rephrased line's
    // wording forward onto whatever work-log grouping was active — see
    // ReportDraftWorkspace.tsx's requestAiSummary/activeWorkLogGroups for why. `text` (the flat
    // join) is kept too as the fallback for the no-work-items (pure campaign metrics) branch above,
    // and as a last resort if a caller ever gets `items` but not the manifest needed to properly
    // re-render — but ReportDraftWorkspace.tsx's own requestAiSummary now prefers
    // summaryOverview + a full composeManifestContent re-render over `text` whenever items exist.
    return { ok: true, text: sections.join('\n\n'), partial: anyBatchFellBack, items, summaryOverview };
  };

  const visibleReports = useMemo(
    () =>
      reports
        .filter((r) => r.generated_by === currentUser.id || visibleComparisons.some((c) => c.id === r.comparison_id))
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')),
    [reports, visibleComparisons, currentUser.id]
  );

  const filteredReports = useMemo(() => {
    const query = reportSearch.trim().toLowerCase();
    return visibleReports.filter((report) => {
      if (reportListFilter === 'active' && report.archived_at) return false;
      if (reportListFilter === 'archived' && !report.archived_at) return false;
      if (reportStatusFilter !== 'all' && report.status !== reportStatusFilter) return false;
      if (!query) return true;
      const author = users.find((user) => user.id === report.generated_by)?.name || '';
      const client = clients.find((item) => item.id === report.client_id)?.name || '';
      const subject = users.find((user) => user.id === report.subject_user_id)?.name || '';
      return [report.period, report.type, report.status || '', report.scope_type || '', author, client, subject]
        .some((value) => value.toLowerCase().includes(query));
    });
  }, [visibleReports, reportSearch, reportStatusFilter, reportListFilter, users, clients]);
  const selectedComparison = visibleComparisons.find((comparison) => comparison.id === selectedComparisonId)
    || null;

  // Platform-connections gating (plan item 3): media_buying/social_media only — seo is computed
  // from internal tasks, never gated. Looked up only when the resolved scope is a single client
  // (an agent/all-my-clients aggregate pools many clients, so there's no single connection status
  // to check — those rows show their numbers unchanged, same as before this change).
  const unconnectedServices = useMemo(() => {
    if (!selectedComparison?.client_id) return [];
    const statusFor = (platformName: string) =>
      platformConnections.find((row) => row.client_id === selectedComparison.client_id && row.platform_name === platformName)?.status;
    const result: Array<'media_buying' | 'social_media'> = [];
    if (statusFor('media_buying') !== 'connected') result.push('media_buying');
    if (statusFor('social_media') !== 'connected') result.push('social_media');
    return result;
  }, [selectedComparison, platformConnections]);

  // Anomaly detection (Module 9): a client's own rolling baseline, not the single-period delta
  // ComparisonCard's narrative already shows — computed here (not in App.tsx) since it's pure
  // derived display, same as the narrative itself. Keyed by client_id so both the panel below and
  // each ComparisonCard's badge (only on that client's latest row) can look it up directly.
  const anomaliesByClientId = useMemo(() => {
    const map = new Map<string, ClientAnomalyResult>();
    myClients.forEach((client) => {
      const result = detectClientAnomalies(client.id, clientComparisons);
      if (result && result.flags.length > 0) map.set(client.id, result);
    });
    return map;
  }, [myClients, clientComparisons]);

  const flaggedClients = useMemo(
    () => myClients.filter((c) => anomaliesByClientId.has(c.id)),
    [myClients, anomaliesByClientId]
  );

  return (
    <div className="reports-hub space-y-6">
      <div
        className="p-5 rounded-2xl border relative overflow-hidden backdrop-blur-md"
        style={{ background: 'var(--gradient-card)', borderColor: 'var(--border-medium)' }}
      >
        <div className="flex items-center gap-3.5">
          <div
            className="w-12 h-12 rounded-xl flex items-center justify-center shadow-lg shrink-0"
            style={{ background: 'var(--gradient-badge)', border: '1px solid var(--border-medium)' }}
          >
            <BarChart3 className="w-6 h-6 text-purple-300" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">Reports & Comparisons</h2>
          </div>
        </div>
      </div>

      {/* Point 3: both tabs stay mounted always (display:none only, never unmount) — this is
          what keeps an unsaved ReportDraftWorkspace draft AND this page's own search/filter state
          (periodShortcut, reportSearch, dailyLogSearch/filters below) intact across a tab switch,
          with no confirmDiscard prompt needed since nothing is actually discarded. */}
      <div className="flex items-center gap-2 flex-wrap">
        <button
          onClick={() => setActiveTab('report')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
            activeTab === 'report' ? 'reports-filled-action filled-purple-action bg-purple-600 text-white shadow' : 'bg-stone-900/60 text-stone-400 hover:text-white border border-stone-800'
          }`}
        >
          Report
        </button>
        {canSeeDailyActivityReport && (
          <button
            onClick={() => setActiveTab('activity')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeTab === 'activity' ? 'reports-filled-action filled-purple-action bg-purple-600 text-white shadow' : 'bg-stone-900/60 text-stone-400 hover:text-white border border-stone-800'
            }`}
          >
            Activity Log ({dailyLogs.length})
          </button>
        )}
      </div>

      <div style={activeTab === 'report' ? undefined : { display: 'none' }} className="space-y-6">

      {flaggedClients.length > 0 && (
        <div className="p-4 rounded-xl border border-red-800/40 bg-red-950/20 space-y-3">
          <h3 className="text-sm font-bold text-red-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" />
            <span>Anomalies — {flaggedClients.length} client{flaggedClients.length === 1 ? '' : 's'} below baseline</span>
          </h3>
          <div className="space-y-2">
            {flaggedClients.map((client) => {
              const result = anomaliesByClientId.get(client.id)!;
              return (
                <div key={client.id} className="p-3 rounded-lg bg-stone-900/60 border border-red-900/30">
                  <p className="text-xs font-bold text-white mb-1">{client.name}</p>
                  {result.flags.map((flag, i) => (
                    <p key={i} className="text-[11px] text-stone-300">
                      <span className="text-red-300 font-semibold">
                        {flag.service.replace('_', ' ')} — {flag.metricLabel}:
                      </span>{' '}
                      {flag.pctBelowBaseline}% below baseline
                      {flag.confidence === 'low' ? ' (low confidence)' : ''}
                    </p>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Single top bar: the sole scope + period reference for the whole page (Sources/Draft,
          Comparison, and the matching/auto-open behavior above all key off these controls). */}
      <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80 space-y-3">
        {/* Point 2: one single row — scope buttons, Compare toggle, and the period shortcuts all
            adjacent (flex-wrap only kicks in on narrow screens; no separate second row on wide
            screens). Point 1 (Compare toggle): ON = reportMode 'comparison' (period B shown
            below), OFF = 'period_summary'. Point 4: Weekly/Monthly/Quarterly/Yearly shortcuts +
            Custom Range marker fill period A (and, with Compare on, B) from
            reportingEngine.ts's resolveComparisonPeriods, same logic PeriodSelector.tsx already
            uses for ClientDashboard. */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setScopeKind('own')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              scopeKind === 'own' ? 'reports-filled-action filled-purple-action bg-purple-600 text-white shadow' : 'bg-stone-900/60 text-stone-400 hover:text-white border border-stone-800'
            }`}
          >
            All My Clients ({myClients.length})
          </button>
          <button
            onClick={() => setScopeKind('client')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              scopeKind === 'client' ? 'reports-filled-action filled-purple-action bg-purple-600 text-white shadow' : 'bg-stone-900/60 text-stone-400 hover:text-white border border-stone-800'
            }`}
          >
            Specific Client
          </button>
          {canSelectSpecificAgent && (
            <button
              onClick={() => setScopeKind('employee')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                scopeKind === 'employee' ? 'reports-filled-action filled-purple-action bg-purple-600 text-white shadow' : 'bg-stone-900/60 text-stone-400 hover:text-white border border-stone-800'
              }`}
            >
              Specific Agent
            </button>
          )}
          <span className="w-px h-5 bg-stone-800 mx-1" />
          <button
            onClick={() => setReportMode(reportMode === 'comparison' ? 'period_summary' : 'comparison')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              reportMode === 'comparison' ? 'reports-filled-action filled-purple-action bg-purple-600 text-white shadow' : 'bg-stone-900/60 text-stone-400 hover:text-white border border-stone-800'
            }`}
          >
            Compare
          </button>
          <span className="w-px h-5 bg-stone-800 mx-1" />
          {([
            ['weekly', 'Weekly'],
            ['monthly', 'Monthly'],
            ['quarterly', 'Quarterly'],
            ['yearly', 'Yearly'],
          ] as Array<[ComparisonGranularity, string]>).map(([g, label]) => (
            <button
              key={g}
              onClick={() => applyPeriodShortcut(g)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                periodShortcut === g ? 'bg-purple-700 text-white' : 'bg-stone-900/60 text-stone-400 hover:text-white border border-stone-800'
              }`}
            >
              {label}
            </button>
          ))}
          <button
            onClick={() => setPeriodShortcut('custom')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
              periodShortcut === 'custom' ? 'bg-purple-700 text-white' : 'bg-stone-900/60 text-stone-400 hover:text-white border border-stone-800'
            }`}
          >
            Custom Range
          </button>
        </div>

        {scopeKind === 'client' && (
          <div className="space-y-2">
            <div className="relative" ref={clientComboboxRef}>
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={clientSearchQuery}
                onChange={(e) => {
                  setClientSearchQuery(e.target.value);
                  setClientComboboxOpen(true);
                  if (clientId) setClientId('');
                }}
                onFocus={(e) => {
                  setClientComboboxOpen(true);
                  e.target.select();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setClientComboboxOpen(false);
                }}
                placeholder="Search name or phone..."
                className="w-full pl-9 pr-8 py-2 rounded-xl text-xs bg-[#100c1c] border border-purple-900/50 text-white placeholder-stone-500 focus:outline-none focus:border-purple-400"
              />
              {clientSearchQuery && (
                <button
                  type="button"
                  onClick={() => { setClientSearchQuery(''); setClientId(''); setClientComboboxOpen(true); }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-500 hover:text-white"
                  aria-label="Clear client"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              {clientComboboxOpen && (
                <div className="absolute z-20 mt-1 w-full max-h-56 overflow-y-auto rounded-xl bg-[#100c1c] border border-purple-900/50 shadow-xl">
                  {searchedClients.length === 0 ? (
                    <div className="px-3 py-2 text-xs text-stone-500">No matching clients.</div>
                  ) : (
                    searchedClients.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        // onMouseDown (not onClick) fires before the input's onBlur/the outside-click
                        // listener can close the dropdown out from under this click.
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setClientId(c.id);
                          setClientSearchQuery(c.name);
                          setClientComboboxOpen(false);
                        }}
                        className={`w-full text-left px-3 py-2 text-xs hover:bg-purple-900/40 ${
                          c.id === clientId ? 'bg-purple-900/30 text-white' : 'text-stone-300'
                        }`}
                      >
                        {c.name}
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
            {/* Per-service choice: only "Choice" roles (AM, team leads, executive, head_of_technical)
                get this picker. Locked agent roles (seo_agent/media_buying_agent/social_media_agent
                and the rest) are silently restricted server-side to their own service/entries
                regardless of UI, so no picker is shown to them — nothing here would change what
                they actually get. */}
            {clientId && reportClientServiceLock === 'choice' && (
              <div className="space-y-1.5 pt-1">
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" onClick={() => setClientServiceView('all')} className={serviceChipClass(clientServiceView === 'all')}>
                    All Services
                  </button>
                  <button type="button" onClick={() => setClientServiceView('creative')} className={serviceChipClass(clientServiceView === 'creative')}>
                    Creative
                  </button>
                </div>
                {clientServiceView === 'all' && (
                  <div className="flex flex-wrap gap-1.5">
                    {ALL_SERVICES_TOKENS.map((token) => {
                      const active = allServicesSelection.includes(token);
                      return (
                        <button
                          key={token}
                          type="button"
                          onClick={() => toggleAllServicesToken(token)}
                          aria-pressed={active}
                          title={active && allServicesSelection.length === 1 ? 'At least one bucket must stay selected' : undefined}
                          className={serviceChipClass(active)}
                        >
                          {REPORT_BUCKET_LABELS[token]}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {scopeKind === 'employee' && (
          <select
            value={subjectUserId}
            onChange={(e) => setSubjectUserId(e.target.value)}
            className="w-full px-3 py-2 rounded-xl text-xs bg-[#100c1c] border border-purple-900/50 text-white focus:outline-none focus:border-purple-400"
          >
            <option value="">-- Select an agent --</option>
            {selectableAgents.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.email})
              </option>
            ))}
          </select>
        )}

        {/* Point 1: period B (previous, for مقارنة) appears next to A in the same date row — no
            separate Comparison section/title anymore. Point 4: any manual edit here flips
            periodShortcut to 'custom', same as the Comparison A/B fields further below. */}
        <div className={`grid grid-cols-1 ${reportMode === 'comparison' ? 'sm:grid-cols-2' : 'sm:grid-cols-2 sm:max-w-md'} gap-3`}>
          <div className="space-y-1.5">
            {reportMode === 'comparison' && <p className="text-[11px] text-stone-400">A (Current)</p>}
            {/* Point 3: dir="ltr" + min-w-[9.5rem] so the date shows its full year (was cropped
                to e.g. "10/01/202"). */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input type="date" dir="ltr" value={periodStart} onChange={(event) => { setPeriodShortcut('custom'); setPeriodStart(event.target.value); setHasPickedActivityRange(true); }} className="min-w-[9.5rem] px-3 py-2 rounded-lg text-xs bg-[#100c1c] border border-purple-900/50 text-white" />
              <input type="date" dir="ltr" value={periodEnd} onChange={(event) => { setPeriodShortcut('custom'); setPeriodEnd(event.target.value); setHasPickedActivityRange(true); }} className="min-w-[9.5rem] px-3 py-2 rounded-lg text-xs bg-[#100c1c] border border-purple-900/50 text-white" />
            </div>
          </div>
          {reportMode === 'comparison' && (
            <div className="space-y-1.5">
              <p className="text-[11px] text-stone-400">B (Previous)</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input type="date" dir="ltr" value={customPreviousRange.start} onChange={(event) => { setPeriodShortcut('custom'); comparisonPeriodTouched.current = true; setCustomPreviousRange((current) => ({ ...current, start: event.target.value })); }} className="min-w-[9.5rem] px-3 py-2 rounded-lg text-xs bg-[#100c1c] border border-purple-900/50 text-white" />
                <input type="date" dir="ltr" value={customPreviousRange.end} onChange={(event) => { setPeriodShortcut('custom'); comparisonPeriodTouched.current = true; setCustomPreviousRange((current) => ({ ...current, end: event.target.value })); }} className="min-w-[9.5rem] px-3 py-2 rounded-lg text-xs bg-[#100c1c] border border-purple-900/50 text-white" />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 2) Sources + Draft + Save/Approve/PDF/Archive + Version history/Source ledger — all
          already one cohesive block inside ReportDraftWorkspace. */}
      <ReportDraftWorkspace
        currentUser={currentUser} users={users} clients={myClients} employees={selectableAgents} assignments={assignments} reports={reports}
        dailyLogs={dailyLogs} extraNotes={extraNotes} tasks={tasks} taskAssignees={taskAssignees}
        scopeKind={scopeKind} onScopeKindChange={setScopeKind}
        clientId={clientId} onClientIdChange={setClientId}
        subjectUserId={subjectUserId} onSubjectUserIdChange={setSubjectUserId}
        employeeScopeMode={employeeScopeMode} onEmployeeScopeModeChange={setEmployeeScopeMode}
        selectedClientIds={selectedClientIds} onSelectedClientIdsChange={setSelectedClientIds}
        clientServiceFilter={serviceFilterForRequests}
        periodStart={periodStart} onPeriodStartChange={setPeriodStart}
        periodEnd={periodEnd} onPeriodEndChange={setPeriodEnd}
        reportGranularity={periodShortcut}
        openReportId={workspaceReportId} onOpenReportHandled={() => setWorkspaceReportId(null)}
        clearSignal={workspaceClearToken}
        onReportChanged={handleWorkspaceReportChanged} onReportDeleted={handleWorkspaceReportDeleted}
        onRequestAiSummary={onGenerateAiSummary ? requestDraftAiSummary : undefined}
        onGroupWorkItems={onGroupWorkItems}
        onGenerateStructuredReport={onGenerateStructuredReport}
      />

      {/* Point 1: "نتائج المقارنة" — Calculate/Save-as-report/the saved-comparisons list, moved
          here from the old separate Comparison section/title. reportMode/platformConnections/SEO
          gating logic above (handleGenerate, unconnectedServices, isSinglePeriod) is unchanged —
          only the JSX location moved, right under the draft. */}
      <div className="space-y-3">
        <button
          type="button"
          disabled={!resolvedScope || isGenerating}
          onClick={handleGenerate}
          className="filled-purple-action px-3 py-2 rounded-xl text-xs font-bold text-white disabled:opacity-50"
        >
          {isGenerating ? 'Calculating…' : 'Calculate comparison'}
        </button>

        {visibleComparisons.length === 0 ? (
          <p className="text-xs text-stone-500 py-4 text-center">No comparisons generated yet.</p>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
              <select value={selectedComparison?.id || ''} onChange={(event) => setSelectedComparisonId(event.target.value)} className="flex-1 px-3 py-2 rounded-xl text-xs bg-[#100c1c] border border-purple-900/50 text-white">
                <option value="" disabled>Select a comparison to save...</option>
                {visibleComparisons.map((comparison) => (
                  <option key={comparison.id} value={comparison.id} dir="auto">
                    {describeComparisonScope(comparison, clients, users)} — {formatPeriodLabel(comparison.period_current)}
                    {comparison.period_previous ? ` ← ${formatPeriodLabel(comparison.period_previous)}` : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!selectedComparison || generatingReportForComparisonId === selectedComparison.id}
                onClick={() => selectedComparison && void handleGenerateReport(selectedComparison)}
                className="filled-purple-action px-3 py-2 rounded-xl text-xs font-bold text-white disabled:opacity-50"
              >
                {selectedComparison && generatingReportForComparisonId === selectedComparison.id ? 'Saving report…' : 'Save selected as report'}
              </button>
            </div>
            {selectedComparison && (() => {
              const anomalyResult = selectedComparison.client_id ? anomaliesByClientId.get(selectedComparison.client_id) : undefined;
              const anomalyFlags = anomalyResult?.latestComparisonId === selectedComparison.id ? anomalyResult.flags : undefined;
              return (
              <ComparisonCard
                comparison={selectedComparison}
                subtitle={describeComparisonScope(selectedComparison, clients, users)}
                viewerServiceFilter={viewerServiceFilter}
                anomalyFlags={anomalyFlags}
                unconnectedServices={unconnectedServices}
                onGenerateAiSummary={onGenerateAiSummary}
              />
              );
            })()}
          </div>
        )}
      </div>

      {/* 7) Saved + Archived reports list. */}
      <div className="space-y-4">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <FileText className="w-4 h-4 text-purple-400" />
          <span>Reports ({filteredReports.length})</span>
        </h3>
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={reportSearch} onChange={(event) => setReportSearch(event.target.value)} placeholder="Search period, scope, author, client, or employee…" className="w-full pl-9 pr-3 py-2 rounded-xl text-xs bg-[#100c1c] border border-purple-900/50 text-white placeholder-stone-500" />
          </div>
          <select value={reportListFilter} onChange={(event) => setReportListFilter(event.target.value as 'all' | 'active' | 'archived')} className="px-3 py-2 rounded-xl text-xs bg-[#100c1c] border border-purple-900/50 text-white">
            <option value="all">All (saved + archived)</option><option value="active">Saved only</option><option value="archived">Archived only</option>
          </select>
          <select value={reportStatusFilter} onChange={(event) => setReportStatusFilter(event.target.value as 'all' | 'draft' | 'final')} className="px-3 py-2 rounded-xl text-xs bg-[#100c1c] border border-purple-900/50 text-white">
            <option value="all">All statuses</option><option value="draft">Draft</option><option value="final">Final</option>
          </select>
        </div>
        <FiledReportsList reports={filteredReports} comparisons={clientComparisons} clients={clients} users={users} showScope archiveMode="all" onSelectReport={openFiledReport} />
      </div>

      </div>

      {/* Point 3: Activity tab — the Daily Activity Log feed, now with its own search/employee/
          client/period filters, result counter, and 50-per-page pagination instead of rendering
          all ~480 rows at once. Stays mounted (display:none when inactive) so its own search text
          and filters survive a tab switch. */}
      {canSeeDailyActivityReport && (
        <div style={activeTab === 'activity' ? undefined : { display: 'none' }} className="space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-amber-400" />
              <span>Activity Log ({filteredDailyLogs.length})</span>
            </h3>
            <label className="flex items-center gap-1.5 text-[11px] text-stone-400">
              <input type="checkbox" checked={dailyLogAllDates} onChange={(e) => setDailyLogAllDates(e.target.checked)} />
              All dates
            </label>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={dailyLogSearch}
                onChange={(e) => setDailyLogSearch(e.target.value)}
                placeholder="Search by employee name, client, or text..."
                className="w-full pl-9 pr-3 py-2 rounded-xl text-xs bg-[#100c1c] border border-purple-900/50 text-white placeholder-stone-500"
              />
            </div>
            {employeesWithLogs.length > 0 && (
              <select
                value={dailyLogEmployeeFilter}
                onChange={(e) => setDailyLogEmployeeFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg text-[11px] bg-stone-900 border border-stone-800 text-white outline-none focus:border-purple-400"
              >
                <option value="all" className="bg-stone-900">All employees</option>
                {employeesWithLogs.map((u) => (
                  <option key={u.id} value={u.id} className="bg-stone-900">{u.name}</option>
                ))}
              </select>
            )}
            {clientsWithLogs.length > 0 && (
              <select
                value={dailyLogClientFilter}
                onChange={(e) => setDailyLogClientFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg text-[11px] bg-stone-900 border border-stone-800 text-white outline-none focus:border-purple-400"
              >
                <option value="all" className="bg-stone-900">All Clients</option>
                {clientsWithLogs.map((c) => (
                  <option key={c.id} value={c.id} className="bg-stone-900">
                    {c.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {dailyLogActionError && (
            <p className="text-xs text-[var(--roas-bad)] font-semibold">{dailyLogActionError}</p>
          )}

          {filteredDailyLogs.length === 0 ? (
            <p className="text-xs text-stone-500 py-4 text-center">
              {dailyLogAllDates || hasPickedActivityRange
                ? 'No daily activity logged yet for this scope.'
                : 'Pick a date or period above (or turn on "All dates") to see activity logs.'}
            </p>
          ) : (
            <>
              <div className="space-y-2">
                {visibleDailyLogs.map((log) => {
                  const logUser = users.find((u) => u.id === log.user_id);
                  const logClient = log.client_id ? clients.find((c) => c.id === log.client_id) : null;
                  const isFutureLog = log.date > todayStr;
                  const canEditThisLog = canEditOwnDailyLog(log, currentUser.id);
                  return (
                    <div
                      key={log.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedDailyLog(log)}
                      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedDailyLog(log); } }}
                      className="p-3 rounded-xl border border-purple-900/30 bg-[#161224]/80 text-xs cursor-pointer hover:border-purple-500/50 transition-colors focus:outline-none focus:ring-1 focus:ring-purple-400"
                      aria-label={`Open activity details for ${logUser?.name || 'employee'} on ${log.date}`}
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-white">{logUser?.name || 'Employee'}</span>
                          <span className="text-stone-500 text-[11px]">({logUser?.team || logUser?.role})</span>
                          {logClient && (
                            <span className="text-[10px] font-bold text-purple-300 bg-purple-950/50 px-2 py-0.5 rounded-full border border-purple-800/60">
                              {logClient.name}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {isFutureLog && (
                            <span className="text-[9px] px-1.5 py-0.5 rounded-full font-bold uppercase bg-sky-900/60 text-sky-300 border border-sky-700/50">
                              Future
                            </span>
                          )}
                          <span className="text-[11px] font-mono text-stone-500">{log.date}</span>
                          {canEditThisLog && (
                            <>
                              <button
                                onClick={(event) => { event.stopPropagation(); setEditingDailyLog(log); }}
                                className="p-1 rounded bg-stone-900 text-stone-400 hover:text-white"
                                title="Edit this log"
                              >
                                <Edit2 className="w-3 h-3" />
                              </button>
                              <button
                                onClick={(event) => { event.stopPropagation(); void handleDeleteDailyLogClick(log); }}
                                className="p-1 rounded bg-stone-900 text-stone-400 hover:text-red-400"
                                title="Delete this log"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      <p className="text-stone-300 mt-1.5 whitespace-pre-wrap break-words">{log.summary_text}</p>
                    </div>
                  );
                })}
              </div>
              {visibleDailyLogs.length < filteredDailyLogs.length && (
                <div className="flex items-center justify-center pt-2">
                  <button
                    type="button"
                    onClick={() => setDailyLogVisibleCount((n) => n + 50)}
                    className="px-3 py-2 rounded-lg text-xs font-bold bg-stone-800 text-white hover:bg-stone-700"
                  >
                    Show more ({visibleDailyLogs.length} / {filteredDailyLogs.length})
                  </button>
                </div>
              )}
            </>
          )}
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

      {selectedDailyLog && (() => {
        const logUser = users.find((user) => user.id === selectedDailyLog.user_id);
        const logClient = selectedDailyLog.client_id ? clients.find((client) => client.id === selectedDailyLog.client_id) : null;
        const linkedIds = new Set(selectedDailyLog.linked_task_ids || []);
        const linkedTasks = tasks.filter((task) => linkedIds.has(task.id));
        const missingTaskCount = linkedIds.size - linkedTasks.length;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm" onClick={() => setSelectedDailyLog(null)}>
            <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-purple-900/50 bg-[#161224] p-5 space-y-4 shadow-2xl" onClick={(event) => event.stopPropagation()}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-white">Daily activity details</h3>
                  <p className="text-[11px] text-stone-400">Saved daily_logs record · {selectedDailyLog.date}</p>
                </div>
                <button type="button" onClick={() => setSelectedDailyLog(null)} className="p-1.5 rounded-lg text-stone-400 hover:text-white" aria-label="Close activity details"><X className="w-4 h-4" /></button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                <div className="rounded-lg bg-stone-950/50 p-2"><span className="text-stone-500 block">Employee</span><span className="text-white">{logUser?.name || 'Unknown employee'}</span></div>
                <div className="rounded-lg bg-stone-950/50 p-2"><span className="text-stone-500 block">Client</span><span className="text-white">{logClient?.name || 'No client linked'}</span></div>
                <div className="rounded-lg bg-stone-950/50 p-2"><span className="text-stone-500 block">Created</span><span className="text-white">{selectedDailyLog.created_at ? new Date(selectedDailyLog.created_at).toLocaleString() : 'Not available'}</span></div>
              </div>
              <div className="rounded-xl border border-stone-800 p-3">
                <p className="text-[11px] font-bold text-stone-400 uppercase mb-2">Activity summary</p>
                <p className="text-sm text-stone-200 whitespace-pre-wrap break-words">{selectedDailyLog.summary_text}</p>
              </div>
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-white">Explicitly linked tasks ({linkedIds.size})</h4>
                {linkedIds.size === 0 ? <p className="text-[11px] text-stone-500">This activity did not save any task links. No relationship is inferred from matching text or dates.</p> : linkedTasks.length === 0 ? <p className="text-[11px] text-amber-300">The saved task references are not available in your current authorized task data.</p> : linkedTasks.map((task) => (
                  <div key={task.id} className="rounded-xl border border-stone-800 bg-stone-950/30 p-3 text-[11px]">
                    <div className="flex items-center justify-between gap-2"><span className="font-bold text-white">{task.title}</span><span className="uppercase text-purple-300">{task.status.replace('_', ' ')}</span></div>
                    <p className="text-stone-400 mt-1">Due {task.due_date || 'not set'} · {task.priority} priority{task.completed_at ? ` · completed ${new Date(task.completed_at).toLocaleString()}` : ''}</p>
                    {parseDoneLinks(task.done_link).map((link, i) => (
                      <a key={`${link}-${i}`} href={link} target="_blank" rel="noreferrer" className="text-purple-300 hover:text-purple-200 mt-1 block truncate">
                        {parseDoneLinks(task.done_link).length > 1 ? `Open submitted work (${i + 1})` : 'Open submitted work'}
                      </a>
                    ))}
                  </div>
                ))}
                {missingTaskCount > 0 && linkedTasks.length > 0 && <p className="text-[11px] text-amber-300">{missingTaskCount} saved task reference(s) are outside the currently visible task set.</p>}
              </div>
            </div>
          </div>
        );
      })()}

      {selectedLegacyReport && (() => {
        const comparison = clientComparisons.find((item) => item.id === selectedLegacyReport.comparison_id) || null;
        const author = users.find((user) => user.id === selectedLegacyReport.generated_by);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm" onClick={() => setSelectedLegacyReport(null)}>
            <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-2xl border border-purple-900/50 bg-[#161224] p-5 space-y-4 shadow-2xl" onClick={(event) => event.stopPropagation()}>
              <div className="flex items-start justify-between gap-3">
                <div><h3 className="text-sm font-bold text-white">Filed legacy report</h3><p className="text-[11px] text-stone-400">{selectedLegacyReport.period} · {selectedLegacyReport.type} · {selectedLegacyReport.status || 'legacy'} · filed by {author?.name || 'Unknown'}</p></div>
                <button type="button" onClick={() => setSelectedLegacyReport(null)} className="p-1.5 rounded-lg text-stone-400 hover:text-white" aria-label="Close report"><X className="w-4 h-4" /></button>
              </div>
              {comparison ? <ComparisonCard comparison={comparison} subtitle={describeComparisonScope(comparison, clients, users)} viewerServiceFilter={viewerServiceFilter} /> : <div className="rounded-xl border border-amber-900/50 bg-amber-950/20 p-4 text-xs text-amber-200">This legacy report has no accessible saved comparison/content reference. The record is preserved, but no content is fabricated from current mutable data.</div>}
              <p className="text-[11px] text-stone-500">Legacy reports predate immutable report versions and source ledgers. They remain read-only and are not auto-classified as test data.</p>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
