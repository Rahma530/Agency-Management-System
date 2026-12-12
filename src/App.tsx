import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js';
import {
  Database,
  UserCheck,
  Layers,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  Users,
  Building2,
  RefreshCw,
  Shield,
  ArrowLeftRight,
  Gauge,
  Kanban,
  FileText,
  Clock,
  LogOut,
  Target,
  BarChart3,
  Briefcase,
  UserPlus,
  ClipboardList,
  Menu,
  X,
  Sun,
  Moon,
  TrendingUp,
} from 'lucide-react';
import {
  supabase,
  supabaseRaw,
  isSupabaseConfigured,
  setSupabaseSessionUser,
  buildMeetingRecordingStoragePath,
  buildClientContractStoragePath,
  buildClientRenewalPaymentStoragePath,
  buildBriefAttachmentStoragePath,
  buildClientAccessAttachmentStoragePath,
  buildDailyLogAttachmentStoragePath,
  fetchAllRows,
  fetchRowsSince,
  fetchRowsInRange,
  fetchTasksWindowed,
  fetchClosedTasksInRange,
} from './lib/supabase';
import { canRegisterClient, canUseEmployeeTestingMode, canImpersonateEmployees, isActiveEmployee, canAccessClientOnboarding } from './lib/permissions';
import { isInhouseClient, isInhouseTask } from './lib/clientStatus';
import { ClientCompanyId, CLIENT_COMPANY_OPTIONS, getClientCompanyLabel } from './lib/clientCompany';
import { isTeamLeadRole } from './lib/capacity';
import type { DeliveryEventRow } from './lib/employeeWork';
import { hasNewVersionDeployed } from './lib/versionCheck';
import { computeActualHours, isTaskDone, resolveTaskAssigneeIds } from './lib/taskLifecycle';
import { collectDescendantTaskIds } from './lib/bulkTaskActions';
import { groupBriefFieldSchemas } from './data/briefFieldSchemas';
import { normalizeClientServices, getClientServices, SERVICE_LABELS } from './lib/clientServices';
import {
  ComparisonGranularity,
  ComparisonPeriod,
  DateRange,
  ReportMode,
  ReportScope,
  resolveComparisonPeriods,
  customPeriod,
  generateClientComparison,
  generatePeriodSummary,
  generateComparisonNarrative,
  resolveClientsForSubject,
  comparisonLabelToRange,
  serviceFilterForRole,
} from './lib/reportingEngine';
import { addReportDays } from './lib/reportPeriods';
import {
  CampaignSummaryPayload,
  CampaignSummaryGenerationResult,
  UnifiedReportGenerationResult,
  WorkItemGroupGenerationResult,
  StructuredClientReportGenerationResult,
} from './components/reporting/ComparisonDisplay';
import { ReportsHub } from './components/ReportsHub';
import { EmployeeAdminHub, NewEmployeeInput, SendInvitationResult } from './components/EmployeeAdminHub';
import { BriefTemplatesModule } from './components/BriefTemplatesModule';
import { DashboardHub } from './components/DashboardHub';
import {
  ClientRecord,
  ClientSector,
  ClientStatus,
  UserRecord,
  BriefRecord,
  BriefRevisionRecord,
  TaskRecord,
  TaskTypeRecord,
  TaskCommentRecord,
  TaskAttachmentRecord,
  TaskAssigneeRecord,
  PlatformRecord,
  TaskPlatformLinkRecord,
  CapacityLogRecord,
  DailyLogRecord,
  ExtraNoteRecord,
  CampaignRecord,
  AssignmentRecord,
  ServiceType,
  UserRole,
  TaskStatus,
  TaskPriority,
  NotificationRecord,
  ActivityRecord,
  ChatMessageRecord,
  ChatConversationClearRecord,
  ChatDirectoryEntry,
  TaskDirectoryEntry,
  BriefFieldSchemaRow,
  SocialInsightRecord,
  SeoInsightRecord,
  ReportRecord,
  ClientComparisonRecord,
  ClientPortalUserRecord,
  MeetingRecord,
  ClientContractRecord,
  ClientRenewalPaymentRecord,
  UpsellServiceOption,
  ServiceTeamSizeRecord,
  RenewalEmployeeTargetRecord,
  RenewalOverallTargetRecord,
  RenewalPaymentChannel,
  BriefAttachmentRecord,
  DailyLogAttachmentRecord,
  ClientAccessAttachmentRecord,
  PlatformConnectionRecord,
  BriefFieldDef,
  PlatformCategory,
  PlatformConnectionStatus,
  ClientAccessFields,
  ClientLifecyclePeriodRecord,
  ClientRenewalEventRecord,
  ClientUpsellEventRecord,
  NON_SENSITIVE_CLIENT_COLUMNS,
  DepartmentRecord,
  CustomRoleRecord,
  CustomRoleModuleRecord,
  CustomRolePermissionRecord,
  DepartmentPermissionRecord,
  DepartmentMemberTeamRecord,
} from './types/database';
import {
  CreateTaskFormInput,
  StagedTaskAttachment,
  TaskAttachmentMetadataError,
  addTaskAttachmentForCopies,
  createTaskCopies,
  deleteTaskAttachmentReference,
  deleteTasks,
  fetchTaskAssignees,
  fetchTaskAssigneesForTasks,
  fetchTaskPlatformLinks,
  fetchTaskPlatformLinksForTasks,
  fetchTeamTaskActivityFeed,
  getCapacitySnapshot,
  getServerToday,
  getUserScheduleLoad,
  mapTeamTaskActivityFeedRowToActivityRecord,
  markTaskViewed,
  removeTaskAttachmentObject,
  setTaskAssignees as persistTaskAssignees,
  setTaskPlatforms as persistTaskPlatforms,
} from './lib/taskOperations';
import { withResultRetry } from './lib/retry';
import {
  clearTaskCreateRecovery,
  readTaskCreateRecovery,
  updateTaskCreateRecovery,
} from './lib/taskCreateRecovery';
// INITIAL_USERS is a permanent empty array now (owner's 2026-12-01 instruction, after a
// 2026-11-30 incident where its old fake/demo employee roster leaked into the live Employee
// filter) — kept only so `users` below still has a typed initial value before the real Supabase
// fetch resolves; it can never again supply fake rows. usersLoadedFromSupabase (see its own
// comments throughout this file) still distinguishes "not fetched yet" from "fetched and
// genuinely empty" for the write paths that must not act on a not-yet-loaded roster. The other
// INITIAL_* seed exports used to double as live state defaults for
// briefs/capacity_logs/daily_logs/extra_notes/campaigns/assignments; that was removed (now [] —
// see each state hook's own comment below) so a failed/slow fetch can no longer leave fake sample
// rows on screen looking like real data.
import { INITIAL_USERS } from './data/initialData';
import {
  getRoleInfo,
  isModuleAllowed,
  getPortalSlug,
  isBuiltInRole,
  AppModuleId,
} from './data/roles';
import { registerCustomRoleData } from './data/customRoles';
import { EmployeeLogin } from './components/EmployeeLogin';
import { EmployeeTestingMode, type GeneratedTestPassword, type TestAccountStatus } from './components/EmployeeTestingMode';
import { EmployeeImpersonation } from './components/EmployeeImpersonation';
import { TestIdentityLauncher } from './components/TestIdentityLauncher';
import { OpenTestSessionsPanel } from './components/OpenTestSessionsPanel';
import { SetPasswordScreen } from './components/SetPasswordScreen';
import { ClientRegistrationModal } from './components/ClientRegistrationModal';
import { BulkClientUploadModal } from './components/BulkClientUploadModal';
import { AMQueue } from './components/AMQueue';
import { ClientRenewalsPage } from './components/ClientRenewalsPage';
import { CapacityManagement } from './components/CapacityManagement';
import { CrossTeamTaskBoard } from './components/CrossTeamTaskBoard';
import { InhouseClientsPanel } from './components/InhouseClientsPanel';
import { DailyOperationsModule } from './components/DailyOperationsModule';
import { ImportDataModal } from './components/ImportDataModal';
import { CampaignManagementModule } from './components/CampaignManagementModule';
import { MentorshipTrackerModule } from './components/MentorshipTrackerModule';
import { ServiceBriefsRoutingView } from './components/ServiceBriefsRoutingView';
import { MyWorkHub } from './components/MyWorkHub';
import { HeadOfSalesPortalView } from './components/HeadOfSalesPortalView';
import { ClientDashboard, DashboardTab } from './components/ClientDashboard';
import { SalesPortalView } from './components/SalesPortalView';
import { AccessDenied } from './components/AccessDenied';
import { RolePortalHeader } from './components/RolePortalHeader';
import { OnlineUsersWidget } from './components/OnlineUsersWidget';
import { NotificationBell } from './components/NotificationBell';
import { GlobalSearch } from './components/GlobalSearch';
import { LiveActivityFeed } from './components/LiveActivityFeed';
import { MiniChat } from './components/MiniChat';
import { AIAssistantWidget } from './components/AIAssistantWidget';
import { getErrorMessage } from './lib/errorMessage';

export type AppModule = AppModuleId;

// DISABLED — superseded by the Impersonation tool below (EMPLOYEE_IMPERSONATION_ENABLED), which
// covers the same "access an employee's account without knowing their password" need without
// ever touching the employee's real password. Testing Mode's "Set Up Test Account" action
// generates and overwrites a real Supabase Auth password — a genuine risk of breaking an
// employee's actual login now that real per-employee passwords are being distributed
// (scripts/provisionAuthUsers.ts). Hardcoded off rather than left keyed to DEV/an env var, so no
// build mode can make this reachable again by accident. Kept unreachable, not deleted: this flag,
// the UI trigger below, EmployeeTestingMode.tsx, the employee-test-account Edge Function, and its
// migration history are all still in the repo for a dedicated future removal task, not this one.
// daily_logs/capacity_logs/extra_notes are fetched in full on every load — on a growing agency
// history that's a standing, ever-increasing drag on Supabase Egress/Log Ingestion (confirmed the
// direct cause of the 2026-11-14 free-plan-quota incident: both metrics were over 100% of the
// free tier, and the resulting throttling is what surfaced as "canceling statement due to
// statement timeout" on daily_logs specifically). Almost every screen that reads these three
// tables only ever shows recent/current activity (MyWorkHub, ClientDashboard,
// DailyOperationsModule, CampaignManagementModule, EmployeePerformancePage, CapacityManagement,
// etc. — confirmed none of these expose a date picker reaching further back), so the initial load
// below is capped to this rolling window instead of the whole table's history. The one place that
// legitimately needs older rows, ReportsHub (a free-form period picker plus an explicit "all
// dates" toggle for its Activity tab), backfills exactly the gap it needs on demand — see
// ensureDailyLogsSince/ensureAllDailyLogsLoaded and their extra_notes equivalents below — so
// nothing a report or the activity log depends on is silently missing, it's just not pulled until
// something actually asks for it.
const RECENT_DATA_WINDOW_DAYS = 60;

// Window for social_insights/seo_insights specifically (2026-12-12) — wider than
// RECENT_DATA_WINDOW_DAYS because their one real local-state consumer, DepartmentComparisonPanel,
// aggregates by resolveComparisonPeriods(granularity).current, whose widest case ('yearly') is the
// current calendar year to date — up to ~366 days if viewed on Dec 31. 400 covers that with margin
// and never needs on-demand backfill, since no screen reading from local state ever requests an
// older/custom range for these two tables (report/comparison GENERATION — handleGenerateComparison
// — re-fetches its own fresh, full-history, per-client data directly from Supabase instead of
// reading this windowed local state, so a generated report is never affected by this window).
const TREND_INSIGHTS_WINDOW_DAYS = 400;

// Default window for CLOSED tasks only (see fetchTasksWindowed in lib/supabase.ts) — every
// non-closed task is still loaded in full regardless of date, this only bounds the
// ever-accumulating Closed column. 10 days, not RECENT_DATA_WINDOW_DAYS's 60: the Closed column
// is a recent-activity view by nature (Task Board, not a report), and CrossTeamTaskBoard's own
// date range control lets anyone widen it on demand.
const CLOSED_TASKS_DEFAULT_WINDOW_DAYS = 10;

function isoDateDaysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Extracted from handleRegisterClient/handleBulkUploadClients (confirmed byte-identical role-check
// expressions in both, via a full-codebase duplication audit) -- both the single-client
// registration flow and the bulk-upload flow need to tell the same two things apart: "is this
// caller one of the two AM-side roles that register/own clients day-to-day?" and "is this caller
// management, who can additionally assign an AM Team Lead/Agent on someone else's behalf?". Scoped
// deliberately to client-registration's own business meaning -- "management" here specifically
// means "can register a client *and* assign its AM Team Lead", which includes am_team_lead itself
// (an AM Team Lead can assign AM Agents under them); it is not a general-purpose "is this an
// executive" check and should not be reused outside this client-registration context without
// re-checking that the same meaning applies.
function isAmRole(role: UserRole): boolean {
  return role === 'am_team_lead' || role === 'am_agent';
}

function isManagementRole(role: UserRole): boolean {
  return role === 'executive' || role === 'head_of_technical' || role === 'am_team_lead';
}

const EMPLOYEE_TESTING_MODE_ENABLED = false;
const TEST_SESSION_KEY = 'agency_employee_test_handoff';
type TestHandoff = { employeeId: string; authId: string; email: string };

function readTestHandoff(): TestHandoff | null {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(TEST_SESSION_KEY) || 'null');
    return parsed && typeof parsed.employeeId === 'string' && typeof parsed.authId === 'string'
      && typeof parsed.email === 'string' ? parsed as TestHandoff : null;
  } catch { return null; }
}

// TEMPORARY TRANSITION FEATURE — intended for removal once every employee has adopted their own
// real, self-set password. See supabase/functions/employee-impersonation/index.ts and
// src/components/EmployeeImpersonation.tsx for the full picture; this is just this file's slice
// of the same bridge tool, kept as isolated from the rest of App.tsx as Testing Mode's own
// handoff below, for the same reason: easy to delete outright later, not entangled with anything
// else.
const EMPLOYEE_IMPERSONATION_ENABLED = import.meta.env.DEV || import.meta.env.VITE_ENABLE_EMPLOYEE_IMPERSONATION === 'true';
// Testing Portal (simplified flow) — see supabase/functions/test-identity-service/index.ts.
// Same env-flag convention as EMPLOYEE_IMPERSONATION_ENABLED above: on in local dev, gated by a
// build-time secret in production. UI-visibility only — the Edge Function independently re-checks
// the caller's role server-side regardless of whether this button is shown.
const TEST_IDENTITY_SERVICE_ENABLED = import.meta.env.DEV || import.meta.env.VITE_ENABLE_TEST_IDENTITY_SERVICE === 'true';
const IMPERSONATION_SESSION_KEY = 'agency_employee_impersonation_handoff';
type ImpersonationHandoff = { employeeId: string; authId: string; email: string; sessionId: string };

function readImpersonationHandoff(): ImpersonationHandoff | null {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(IMPERSONATION_SESSION_KEY) || 'null');
    return parsed && typeof parsed.employeeId === 'string' && typeof parsed.authId === 'string'
      && typeof parsed.email === 'string' && typeof parsed.sessionId === 'string' ? parsed as ImpersonationHandoff : null;
  } catch { return null; }
}

// A table this client just wrote locally (its own handler already applied the optimistic
// setX update with the real persisted row) gets a short grace window during which this
// client's own realtime echo for that table is ignored — without this, every task
// create/edit/status-move was triggering an *extra*, redundant full RLS-scoped refetch of
// `tasks` (and often `task_assignees`/`task_platform_links` alongside it) milliseconds after
// the action, which is what was producing the long visible freeze after creating or editing a
// task before everything "came back". Other clients' changes to the same table still refetch
// immediately — this only quiets the acting client's own loopback notification.
const SELF_WRITE_SUPPRESS_MS = 4000;
const recentSelfWrites = new Map<string, number>();
function markSelfWrite(table: string): void {
  recentSelfWrites.set(table, Date.now());
}
function isRecentSelfWrite(table: string): boolean {
  const writtenAt = recentSelfWrites.get(table);
  return !!writtenAt && Date.now() - writtenAt < SELF_WRITE_SUPPRESS_MS;
}

// Shared sync hook — factored out once the Task Board pilot (tasks_global) proved the
// invalidate-then-coalesced-refetch approach out. Every table wired up after the pilot reuses
// this instead of a hand-copied useEffect, so adding sync coverage for one more table/screen is
// a single call instead of duplicated boilerplate.
//
// Realtime (postgres_changes over a WebSocket channel) was removed entirely from here — this
// used to open its own channel per table and fall back to a 9s poll only if that channel failed
// to subscribe. With ~29 tables wired through this hook, that meant up to ~29 WebSocket channel
// subscriptions all opening at once on every login, on top of the handful of bespoke realtime
// effects further down this file (chat/notifications/activities/users/assignments) — the actual
// cause of the reported login hangs/freezes and the long "stuck loading" stretch some sessions
// hit before anything (even stale-looking data) rendered. Plain interval polling has no such
// connection-count cost, so this now always polls on a fixed interval instead, with no channel
// ever created. Slightly less than instant (changes land within ~9s instead of immediately), but
// correctness is unchanged: every poll still re-runs the exact same RLS-scoped `refresh()`
// loadData() itself already uses, so Postgres RLS alone still decides what comes back.
// Base poll interval used as a FALLBACK only — by useConsolidatedRealtimeSync's single shared
// channel below when it isn't SUBSCRIBED, and by the handful of smaller bespoke feeds further
// down this file (chat, notifications, activities, users, assignments) which still poll
// unconditionally rather than sharing that one channel. Earlier history worth remembering here:
// this file went through one channel PER table (~29 WebSocket channels opening at once on every
// login — caused login hangs) and then, briefly, an unconditional poll per table with no channel
// at all (a constant REST request stream that overloaded Postgres — confirmed via the Supabase
// dashboard showing a 93% Postgres error rate right after that shipped). 20s plus
// startVisibilityAwarePoll's background-tab pause below keeps whatever still polls unconditionally
// cheap even on its own.
const POLL_INTERVAL_MS = 20000;
// 2026-12-12: the chat_messages poll's interval while the mini-chat panel is CLOSED — the
// feature is mounted (and was polling at full POLL_INTERVAL_MS) for every employee all day
// regardless of whether anyone ever opens it. This slower cadence only exists to keep the
// floating button's unread badge roughly fresh; see the isChatPanelOpen-gated poll effect.
//
// 2026-12-12: raised 3min -> 10min now that chat_messages also rides the shared Realtime
// channel (applyChatMessageRealtimeChange) for actual delivery — this poll is a safety net for
// the one confirmed past silent-delivery case, not the primary mechanism anymore, so it no
// longer needs to be fast. The badge can lag the Realtime-delivered unread count by up to this
// interval in the rare case Realtime itself missed the event; POLL_INTERVAL_MS (panel open)
// is unchanged.
const CHAT_CLOSED_POLL_INTERVAL_MS = 600000;

// Wraps setInterval with two changes that matter a lot at this request volume:
// 1. Skips every tick while the tab is in the background (document.hidden) — nobody is watching a
//    backgrounded tab update in real time, so polling it is pure wasted load. Catches up with one
//    immediate run the moment the tab becomes visible again, instead of waiting out the rest of
//    the interval.
// 2. Delays the FIRST interval start by a small random amount (0-4s) instead of starting it
//    exactly at mount, so the several independent pollers in this file (the consolidated
//    channel's own fallback, plus the bespoke chat/notifications/activities/users/assignments
//    feeds) don't all land on the exact same 20s cadence — a synchronized burst of requests at
//    once is worse for Postgres than the same total request volume spread out evenly. This delay
//    does NOT itself trigger a callback (callers that already fetched fresh data on mount, e.g.
//    right after loadData(), would otherwise get one redundant refetch right away) — it only
//    staggers when each poller's own recurring interval begins.
function startVisibilityAwarePoll(callback: () => void, intervalMs: number): () => void {
  let intervalId: ReturnType<typeof setInterval> | null = null;
  const tick = () => {
    if (!document.hidden) callback();
  };
  const jitterId = setTimeout(() => {
    intervalId = setInterval(tick, intervalMs);
  }, Math.random() * 4000);
  const onVisible = () => {
    if (!document.hidden) callback();
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    clearTimeout(jitterId);
    if (intervalId) clearInterval(intervalId);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

// Cap for startBackoffAwarePoll below — the longest this falls back to while the Realtime
// channel stays unsubscribed.
const MAX_FALLBACK_POLL_INTERVAL_MS = 5 * 60 * 1000;

// Same visibility-awareness/jitter as startVisibilityAwarePoll above, but the wait between ticks
// doubles after every tick (capped at MAX_FALLBACK_POLL_INTERVAL_MS) instead of staying fixed.
// Used ONLY for useConsolidatedRealtimeSync's own fallback below, which refetches every one of
// its ~38 entries on each tick — exactly the kind of poll that must not keep firing at a fixed
// 20s cadence through a prolonged outage. The real failure mode this guards against: the DB is
// already under CPU pressure -> the Realtime channel drops/can't (re)subscribe -> every open tab
// falls back to polling -> that polling itself adds more load -> the channel has even less
// chance of coming back. Backing off breaks that loop instead of feeding it. The caller resets
// this (by tearing it down and calling startBackoffAwarePoll fresh) once the channel reports
// SUBSCRIBED again, so a healthy connection always goes back to starting at the base interval.
function startBackoffAwarePoll(callback: () => void, baseIntervalMs: number): () => void {
  let cancelled = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let currentDelay = baseIntervalMs;

  const scheduleNext = () => {
    timeoutId = setTimeout(tick, currentDelay);
  };
  const tick = () => {
    if (cancelled) return;
    if (!document.hidden) callback();
    currentDelay = Math.min(currentDelay * 2, MAX_FALLBACK_POLL_INTERVAL_MS);
    scheduleNext();
  };
  const jitterId = setTimeout(() => {
    if (!cancelled) scheduleNext();
  }, Math.random() * 4000);
  const onVisible = () => {
    if (!document.hidden) callback();
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    cancelled = true;
    clearTimeout(jitterId);
    if (timeoutId) clearTimeout(timeoutId);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

interface RealtimeSyncEntry {
  table: string;
  refresh: () => Promise<void>;
  // Optional fast path (2026-11-03): when the live Realtime channel delivers a change for this
  // table, apply just the changed row to local state instead of calling `refresh` (which refetches
  // the ENTIRE table — see refreshTasks's own comment for the full story on why that got
  // expensive at this app's current scale). `refresh` stays required and is still what the
  // poll-only fallback below calls for every entry, onPayload included — a poll tick has no
  // row-level payload to work with, so a full refetch is the only option there; onPayload only
  // changes what happens on a genuine live postgres_changes event.
  onPayload?: (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => void | Promise<void>;
}

// Single consolidated Realtime channel for every table listed below, replacing two designs that
// each turned out to have their own cost: one channel PER table (~29 separate WebSocket channel
// subscriptions opening at once on every login — the confirmed cause of the original login-time
// slowdown/hangs) and, after that, no channel at all and an unconditional poll per table instead
// (a constant REST request stream that then overloaded Postgres — the Supabase dashboard showed a
// 93% Postgres error rate right after that went out). This gets back what real Realtime is
// supposed to give: the server pushes a change only when one actually happens, so in steady state
// this makes close to zero extra requests — while still only ever opening ONE channel per session,
// not 29. Falls back to the same visibility-aware poll (see startVisibilityAwarePoll), covering
// every table in one shared timer, only for as long as this one channel isn't SUBSCRIBED.
function useConsolidatedRealtimeSync(entries: RealtimeSyncEntry[], enabled: boolean): void {
  useEffect(() => {
    if (!enabled || entries.length === 0) return;

    let cancelled = false;
    const refreshInFlight = new Set<string>();
    const refreshQueued = new Set<string>();

    const runCoalescedRefresh = async (table: string, refresh: () => Promise<void>): Promise<void> => {
      if (cancelled) return;
      if (refreshInFlight.has(table)) {
        refreshQueued.add(table);
        return;
      }
      refreshInFlight.add(table);
      try {
        await refresh();
      } finally {
        refreshInFlight.delete(table);
        if (!cancelled && refreshQueued.has(table)) {
          refreshQueued.delete(table);
          void runCoalescedRefresh(table, refresh);
        }
      }
    };

    // Debounce window (2026-12-03): runCoalescedRefresh above only dedupes refreshes that land
    // WHILE one is already in flight — it does nothing for a burst of separate events that each
    // arrive after the previous refetch already finished. 'users' is the table that exposed this:
    // every employee's presence heartbeat (touch_last_seen RPC, every 3 min — see that effect's
    // own comment) fires an unfiltered company-wide postgres_changes UPDATE on 'users', so with N
    // employees online this client was doing up to N separate full `select('*')` refetches of the
    // entire users table, often a few seconds apart (so each completed before the next started,
    // never overlapping in-flight — the exact case runCoalescedRefresh can't catch). Confirmed via
    // a Network-tab capture showing 6-7 back-to-back `users?select=*` requests on a tab that reads
    // nothing from `users` itself. A short per-table debounce collapses any such burst into a
    // single refetch fired DEBOUNCE_MS after the last event in the burst, for every table here —
    // not just 'users' — since any table can see the same multi-user-editing pattern.
    const DEBOUNCE_MS = 1500;
    const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();

    const invalidate = (table: string, refresh: () => Promise<void>) => {
      if (isRecentSelfWrite(table)) return;
      const existing = debounceTimers.get(table);
      if (existing) clearTimeout(existing);
      debounceTimers.set(
        table,
        setTimeout(() => {
          debounceTimers.delete(table);
          void runCoalescedRefresh(table, refresh);
        }, DEBOUNCE_MS)
      );
    };

    // loadData() already fetched every one of these tables fresh right before this hook was
    // wired up, so a poll tick genuinely re-checking for changes (not an immediate refresh on
    // mount) is the right starting point — same reasoning the single-table version of this hook
    // used to document.
    let stopPolling: (() => void) | null = null;
    const startPolling = () => {
      if (stopPolling) return;
      stopPolling = startBackoffAwarePoll(() => {
        entries.forEach(({ table, refresh }) => invalidate(table, refresh));
      }, POLL_INTERVAL_MS);
    };
    const stopPollingNow = () => {
      if (stopPolling) {
        stopPolling();
        stopPolling = null;
      }
    };

    let channel: ReturnType<typeof supabaseRaw.channel> = supabaseRaw.channel('app_sync_all');
    entries.forEach(({ table, refresh, onPayload }) => {
      channel = channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        (payload) => {
          // Same self-write grace window either way — onPayload's own single-row fetch is cheap,
          // but the acting client already applied this exact change optimistically via its own
          // handler, so there's nothing for either path to usefully do with its own echo.
          if (isRecentSelfWrite(table)) return;
          if (onPayload) {
            void onPayload(payload);
          } else {
            void runCoalescedRefresh(table, refresh);
          }
        }
      );
    });
    channel.subscribe((status, err) => {
      if (cancelled) return;
      if (status === 'SUBSCRIBED') {
        stopPollingNow();
      } else {
        console.warn(`Consolidated realtime channel not subscribed (status: ${status}); polling as fallback.`, err);
        startPolling();
      }
    });

    return () => {
      cancelled = true;
      stopPollingNow();
      debounceTimers.forEach((timer) => clearTimeout(timer));
      debounceTimers.clear();
      supabaseRaw.removeChannel(channel);
    };
    // entries is intentionally excluded: it's a fresh array literal built at the single call site
    // below on every render, and its entries' own `refresh` functions are already stable
    // (useCallback) — re-subscribing the channel on every render over an array-identity change
    // that carries no real difference would itself reintroduce a form of channel churn. `enabled`
    // (flips once per login/logout) is the only thing that should tear this down and rebuild it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
}

// Resolves the public.users row linked to a Supabase Auth user id — used by every session
// rehydration path (hard refresh, tab restore, post-recovery completion). Retries a few times
// with a short backoff before giving up.
//
// Confirmed root cause of reports of being logged out entirely on every hard refresh: every
// caller of this lookup used to destructure only `data` and ignore `error` entirely, so a plain
// network blip or a transient 5xx on this ONE request was indistinguishable from "this auth
// session genuinely has no matching employee row" — both silently ended up calling
// setAuthenticatedUser(null), even though the real Supabase Auth session (the JWT already sitting
// in localStorage) was completely fine. Retrying first removes most of that — a one-off blip
// during a hard refresh (lots of requests firing at once) no longer costs the whole session.
//
// Distinguishes two outcomes so callers can react differently:
// - 'not_found': the lookup genuinely completed with no matching (or a deactivated) row — a real
//   reason to end the session.
// - 'error': the lookup itself failed (network/timeout/5xx) after every retry — NOT a reason to
//   log anyone out. Callers should leave the existing session state untouched and let the next
//   opportunity (the other listener, the next hard refresh) resolve it instead of guessing.
async function resolveEmployeeForAuthUser(
  authUserId: string,
  attempts = 3
): Promise<{ status: 'found'; user: UserRecord } | { status: 'not_found' } | { status: 'error' }> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
    }
    try {
      const { data, error } = await supabaseRaw
        .from('users')
        .select('*')
        .eq('auth_id', authUserId)
        .single();
      if (!error) {
        if (data && !(data as UserRecord).deactivated_at) {
          return { status: 'found', user: data as UserRecord };
        }
        return { status: 'not_found' };
      }
      // PGRST116 ("JSON object requested, multiple (or no) rows returned") is PostgREST's own
      // signal that .single() genuinely matched zero rows — a confirmed "no such employee", not
      // a transient failure, so there is nothing to gain from retrying it.
      if ((error as { code?: string }).code === 'PGRST116') {
        return { status: 'not_found' };
      }
      lastError = error;
    } catch (err) {
      lastError = err;
    }
  }
  console.warn('Employee lookup by auth_id failed after retries:', lastError);
  return { status: 'error' };
}

export default function App() {
  const [supabaseActive, setSupabaseActive] = useState(false);
  const [loading, setLoading] = useState(true);

  // Tracks whether the custom-roles/departments bootstrap (registerCustomRoleData()) has
  // finished — successfully or not. Only gates rendering for a user whose role is NOT one of
  // the 19 built-in roles: their getRoleInfo()/can() resolution never depends on this cache, so
  // they see zero change. A custom-role user sees a brief loading state instead of a flash of
  // "no access" while the cache is still in its fail-closed pre-load state.
  const [customRolesLoaded, setCustomRolesLoaded] = useState(false);

  // Active module tab
  const [activeTab, setActiveTab] = useState<AppModule>('onboarding');
  // Inhouse tab's own internal sub-view switch: the Task Board (existing CrossTeamTaskBoard,
  // inhouseOnly) vs. the Clients panel (services + per-service agent assignment, 2026-11-04).
  const [inhouseView, setInhouseView] = useState<'tasks' | 'clients'>('tasks');
  const [unauthorizedRoute, setUnauthorizedRoute] = useState<string | null>(null);
  // Off-canvas sidebar drawer, mobile only (md breakpoint and below)
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  // Light/dark theme — lazy-initialized from the <html data-theme> attribute the inline script
  // in index.html already set synchronously before this component ever mounts, so this never
  // causes its own flash; it's just mirroring what's already on the DOM into React state for
  // the toggle button's icon.
  const [theme, setTheme] = useState<'dark' | 'light'>(
    () => (document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark')
  );
  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    if (next === 'light') {
      document.documentElement.setAttribute('data-theme', 'light');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    try {
      localStorage.setItem('agency_theme', next);
    } catch {
      // localStorage unavailable — theme still applies for this session, just won't persist.
    }
  };

  // Online Users Mock State
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);

  // Data State
  const [users, setUsers] = useState<UserRecord[]>(INITIAL_USERS);
  const [usersLoadedFromSupabase, setUsersLoadedFromSupabase] = useState(false);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [clientLifecyclePeriods, setClientLifecyclePeriods] = useState<ClientLifecyclePeriodRecord[]>([]);
  const clientLifecyclePeriodsByClientId = useMemo(
    () =>
      clientLifecyclePeriods.reduce<Record<string, ClientLifecyclePeriodRecord[]>>((lookup, period) => {
        (lookup[period.client_id] ||= []).push(period);
        return lookup;
      }, {}),
    [clientLifecyclePeriods]
  );
  const [clientRenewalEvents, setClientRenewalEvents] = useState<ClientRenewalEventRecord[]>([]);
  const clientRenewalEventsByClientId = useMemo(
    () =>
      clientRenewalEvents.reduce<Record<string, ClientRenewalEventRecord[]>>((lookup, event) => {
        (lookup[event.client_id] ||= []).push(event);
        return lookup;
      }, {}),
    [clientRenewalEvents]
  );
  const [briefs, setBriefs] = useState<BriefRecord[]>([]);
  const [briefRevisions, setBriefRevisions] = useState<BriefRevisionRecord[]>([]);
  // Global per-service brief question list — moved here from a static import (data/briefFieldSchemas.ts)
  // so it can be edited from the app. briefFieldSchemas below is the grouped Record<ServiceType,
  // BriefFieldDef[]> shape every render call site needs; briefFieldSchemaRows is the raw rows (with
  // id) the schema editor needs for update/delete.
  const [briefFieldSchemaRows, setBriefFieldSchemaRows] = useState<BriefFieldSchemaRow[]>([]);
  const briefFieldSchemas = useMemo(() => groupBriefFieldSchemas(briefFieldSchemaRows), [briefFieldSchemaRows]);
  // Admin-editable task type list (task_types table) — includes inactive rows so an existing
  // task's type can still be resolved/displayed after it's deactivated. See
  // supabase/migrations/20261031900000_task_types.sql.
  const [taskTypes, setTaskTypes] = useState<TaskTypeRecord[]>([]);
  // Admin-editable platform tag list (platforms table) — includes inactive rows so an existing
  // task's platform can still be resolved/displayed after it's deactivated. See
  // supabase/migrations/20261108000000_task_platforms.sql.
  const [platforms, setPlatforms] = useState<PlatformRecord[]>([]);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [taskAssignees, setTaskAssignees] = useState<TaskAssigneeRecord[]>([]);
  // Recent transitions into completed, for the Delivered-today card (see
  // countDeliveredTodayByActor). A 36-hour window always covers the current Cairo day; the module
  // does the exact Cairo-day filter itself.
  const [taskDeliveryEvents, setTaskDeliveryEvents] = useState<DeliveryEventRow[]>([]);
  const [taskPlatformLinks, setTaskPlatformLinks] = useState<TaskPlatformLinkRecord[]>([]);
  const [taskComments, setTaskComments] = useState<TaskCommentRecord[]>([]);
  const [taskAttachments, setTaskAttachments] = useState<TaskAttachmentRecord[]>([]);
  // Deliberately NOT seeded from INITIAL_CAPACITY_LOGS/INITIAL_DAILY_LOGS/INITIAL_EXTRA_NOTES/
  // INITIAL_CAMPAIGNS/INITIAL_ASSIGNMENTS (unlike this file's much older demo-mode defaults) —
  // those are canned sample rows meant only for a true offline/unconfigured-Supabase preview.
  // Defaulting live state to them meant a slow or failed fetch in loadData() below (e.g. during a
  // Postgres overload) silently left the screen showing fake sample data with no error, since the
  // original fetch code only ever called setX(...) on SUCCESS and had no else branch — exactly the
  // "loads fake data" reports from production. Starting empty means a failed/slow fetch now shows
  // nothing (and, after the loadData fix below, a visible failure notice) instead of fake rows that
  // look real. Same fix already applied to clients/tasks/taskTypes/platforms above.
  const [capacityLogs, setCapacityLogs] = useState<CapacityLogRecord[]>([]);
  const [dailyLogs, setDailyLogs] = useState<DailyLogRecord[]>([]);
  const [extraNotes, setExtraNotes] = useState<ExtraNoteRecord[]>([]);
  // Bookkeeping for the windowed-load-plus-on-demand-backfill scheme above RECENT_DATA_WINDOW_DAYS
  // implements. *WindowStartRef holds the earliest 'YYYY-MM-DD' date currently covered in state
  // (extended backward, never forward, every time a backfill succeeds); *FullyLoadedRef flips once
  // every row the table has is in state, so a repeat "all dates" toggle is a no-op instead of
  // re-fetching the whole table again. Refs, not state: purely internal to the ensure*
  // callbacks below, never read during render, so they shouldn't trigger one.
  const capacityLogsWindowStartRef = useRef<string>('');
  const dailyLogsWindowStartRef = useRef<string>('');
  const dailyLogsFullyLoadedRef = useRef(false);
  const extraNotesWindowStartRef = useRef<string>('');
  const extraNotesFullyLoadedRef = useRef(false);
  // 2026-12-12: reports/client_comparisons replaced a flat row cap with this same windowed-load
  // pattern once real production data showed the cap alone wasn't enough — see refreshReports's
  // own comment.
  const reportsWindowStartRef = useRef<string>('');
  const reportsFullyLoadedRef = useRef(false);
  const clientComparisonsWindowStartRef = useRef<string>('');
  const clientComparisonsFullyLoadedRef = useRef(false);
  // social_insights/seo_insights started on a fixed wide margin (TREND_INSIGHTS_WINDOW_DAYS) sized
  // from their one consumer's provable worst case. Real per-period backfill (ensureSocialInsightsSince/
  // ensureSeoInsightsSince below, wired into DepartmentComparisonPanel's granularity picker) is the
  // actual fix — whatever period someone picks loads that period's own data, matching
  // reports/client_comparisons above, rather than relying on the margin covering every case forever.
  const socialInsightsWindowStartRef = useRef<string>('');
  const seoInsightsWindowStartRef = useRef<string>('');
  // Same *WindowStartRef scheme, for the Closed task-board column only (see
  // fetchTasksWindowed/fetchClosedTasksInRange in lib/supabase.ts and ensureClosedTasksInRange
  // below) — holds the earliest 'completed_at' date currently covered for CLOSED tasks in state.
  // Non-closed tasks have no window; they're always loaded in full.
  const closedTasksWindowStartRef = useRef<string>('');
  // Same scheme, keyed by task_id instead of a date (task_comments/task_attachments have no date
  // column to window by): holds every task_id whose comments/attachments are currently covered in
  // state — the still-open tasks loadData() bulk-loads at login, plus any task an ensure*Loaded
  // call below has since backfilled on demand. See loadData()'s own comment on why this exists:
  // task_comments/task_attachments' RLS select policy runs task_visible_v2() once per row, so an
  // unconditional full-table select here ran that check against every comment ever written, on
  // every login, by every employee — the confirmed driver of the recurring Thu-Sat CPU saturation.
  const loadedTaskThreadIdsRef = useRef<Set<string>>(new Set());
  // Same scheme as loadedTaskThreadIdsRef, for brief_revisions/brief_attachments — keyed by
  // brief_id. Unlike tasks, there's no "still open" subset worth bulk-loading at login: a brief's
  // revision history/attachments are only ever looked at for ONE brief at a time (BriefEditHistory
  // filters by brief_id, BriefAttachmentsPanel too — see ensureBriefThreadLoaded's own comment), so
  // this starts empty and is only ever populated on demand.
  const loadedBriefThreadIdsRef = useRef<Set<string>>(new Set());
  const [campaigns, setCampaigns] = useState<CampaignRecord[]>([]);
  const [assignments, setAssignments] = useState<AssignmentRecord[]>([]);
  const [socialInsights, setSocialInsights] = useState<SocialInsightRecord[]>([]);
  const [seoInsights, setSeoInsights] = useState<SeoInsightRecord[]>([]);
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [clientComparisons, setClientComparisons] = useState<ClientComparisonRecord[]>([]);
  const [clientPortalUsers, setClientPortalUsers] = useState<ClientPortalUserRecord[]>([]);
  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [clientContracts, setClientContracts] = useState<ClientContractRecord[]>([]);
  const [clientRenewalPayments, setClientRenewalPayments] = useState<ClientRenewalPaymentRecord[]>([]);
  // client_upsell_events (2026-12-03) — the Upsell tab's own history list in ClientRenewalsPage.tsx,
  // distinct from the renewal timeline; see 20270229000000_client_upsell_events.sql.
  const [clientUpsellEvents, setClientUpsellEvents] = useState<ClientUpsellEventRecord[]>([]);
  // upsell_service_options (2026-12-03) — admin-managed catalog of extra Upsell labels beyond
  // ServiceType (e.g. "Moderation"); see 20270217000000_upsell_service_catalog.sql.
  const [upsellServiceOptions, setUpsellServiceOptions] = useState<UpsellServiceOption[]>([]);
  // service_team_sizes (2026-12-03) — each ServiceType's Team Size weight, now editable from the
  // AM Renewal page's Team Performance tab instead of hardcoded in renewalTeamSizes.ts.
  const [serviceTeamSizes, setServiceTeamSizes] = useState<ServiceTeamSizeRecord[]>([]);
  const [renewalEmployeeTargets, setRenewalEmployeeTargets] = useState<RenewalEmployeeTargetRecord[]>([]);
  const [renewalOverallTargets, setRenewalOverallTargets] = useState<RenewalOverallTargetRecord[]>([]);
  const [briefAttachments, setBriefAttachments] = useState<BriefAttachmentRecord[]>([]);
  const [dailyLogAttachments, setDailyLogAttachments] = useState<DailyLogAttachmentRecord[]>([]);
  const [platformConnections, setPlatformConnections] = useState<PlatformConnectionRecord[]>([]);
  const [taskBoardAssigneePrefill, setTaskBoardAssigneePrefill] = useState<string | null>(null);
  // Set by handleNotificationClick when a task notification's link_url ('task:<id>') is clicked —
  // tells CrossTeamTaskBoard to open that task's Details modal on arrival (see its own
  // initialOpenTaskId prop/effect). Reset to null on every ordinary tab change the same way
  // taskBoardAssigneePrefill is, so a later visit to Tasks never reopens a stale notification's task.
  const [taskBoardOpenTaskId, setTaskBoardOpenTaskId] = useState<string | null>(null);
  // Which client's full ClientDashboard to show as a modal when opened from MyWorkHub's My
  // Clients cards — independent of AMQueue's own dashboardClientId (its own local state), since
  // My Work Hub has no client-queue table of its own to host that state in.
  const [myWorkHubDashboardClientId, setMyWorkHubDashboardClientId] = useState<string | null>(null);
  // Owner request (2026-11-17): a task card's client name opens straight into that client's Briefs
  // tab (brief + Design Drive link in one click), with Tasks & Deliverables one tab away — instead
  // of always landing on Overview. undefined (the My Clients cards' plain open) keeps the old
  // Overview default.
  const [myWorkHubDashboardInitialTab, setMyWorkHubDashboardInitialTab] = useState<DashboardTab | undefined>(undefined);
  const openMyWorkHubClientDashboard = useCallback((clientId: string, tab?: DashboardTab) => {
    setMyWorkHubDashboardClientId(clientId);
    setMyWorkHubDashboardInitialTab(tab);
  }, []);
  const myWorkHubDashboardClient = useMemo(
    () => (myWorkHubDashboardClientId ? clients.find((c) => c.id === myWorkHubDashboardClientId) || null : null),
    [myWorkHubDashboardClientId, clients]
  );
  // Same pattern, for head_of_sales's Client Status Overview screen (HeadOfSalesPortalView) —
  // its own independent state, same reasoning as myWorkHubDashboardClientId above.
  const [headOfSalesDashboardClientId, setHeadOfSalesDashboardClientId] = useState<string | null>(null);
  const headOfSalesDashboardClient = useMemo(
    () => (headOfSalesDashboardClientId ? clients.find((c) => c.id === headOfSalesDashboardClientId) || null : null),
    [headOfSalesDashboardClientId, clients]
  );
  const [notifications, setNotifications] = useState<NotificationRecord[]>([
    {
      id: 'notif-1',
      user_id: 'user-7', // طارق (Head of Tech)
      title: 'مهمة جديدة',
      message: 'تم تعيين مهمة لك: تحسين أداء الموقع - من قبل سلطان الشامسي',
      sender_id: 'user-1', // سلطان (Executive)
      is_read: false,
      type: 'task_assigned',
      created_at: new Date().toISOString(),
    },
    {
      id: 'notif-2',
      user_id: 'user-1', // سلطان
      title: 'مهمة مكتملة',
      message: 'قام طارق عبد الرحيم بإنهاء مهمة: إعداد سيرفرات الاستضافة',
      sender_id: 'user-7',
      is_read: false,
      type: 'task_updated',
      created_at: new Date(Date.now() - 3600000).toISOString(),
    },
    {
      id: 'notif-3',
      user_id: 'user-1', // سلطان (Executive)
      title: 'مهمة متأخرة ⚠️',
      message: 'تأخر كريم المنصور في تسليم مهمة: إعداد تقرير مبيعات الربع الأول',
      sender_id: 'user-3', // كريم
      is_read: false,
      type: 'task_overdue',
      created_at: new Date(Date.now() - 86400000).toISOString(),
    }
  ]);
  const [activities, setActivities] = useState<ActivityRecord[]>([
    {
      id: 'act-1',
      user_id: 'user-7',
      action_type: 'complete',
      target_type: 'task',
      target_id: 'task-1',
      target_name: 'إعداد سيرفرات الاستضافة',
      created_at: new Date(Date.now() - 3600000).toISOString(),
    },
    {
      id: 'act-2',
      user_id: 'user-2',
      action_type: 'create',
      target_type: 'client',
      target_id: 'client-new',
      target_name: 'شركة الأفق للتجارة',
      created_at: new Date().toISOString(),
    }
  ]);
  const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);
  const [chatConversationClears, setChatConversationClears] = useState<ChatConversationClearRecord[]>([]);
  // Org-wide, id/name/role-only employee directory for MiniChat — deliberately NOT the
  // employee_visible()-scoped `users` array. See chat_directory() RPC: messaging has no
  // role/team restriction by design, unlike every other consumer of `users`.
  const [chatDirectory, setChatDirectory] = useState<ChatDirectoryEntry[]>([]);
  // Org-wide, id/name/role/team employee directory for resolving a cross-team task's assignee to
  // a name — same reasoning as chatDirectory above, via the task_directory() RPC. See
  // taskDirectoryUsers below for the merged list actually passed to task views.
  const [taskDirectory, setTaskDirectory] = useState<TaskDirectoryEntry[]>([]);
  // `users` + any task_directory() entries missing from it — passed to task views (instead of
  // `users` alone) wherever a task's assigned_to id is resolved to a display name, so a
  // cross-team assignee outside the viewer's own RLS-scoped `users` still shows a real name.
  const taskDirectoryUsers: UserRecord[] = useMemo(() => {
    const extra = taskDirectory
      .filter((d) => !users.some((u) => u.id === d.id))
      .map((d) => ({ id: d.id, name: d.name, role: d.role, team: d.team, auth_id: null }));
    return [...users, ...extra];
  }, [users, taskDirectory]);
  // Set when a notification's link_url ('chat:<senderId>') is clicked — a fresh object each
  // time (not just the userId string) so MiniChat's effect refires even for a second click on
  // a notification from the same sender, since a plain string dependency wouldn't change.
  const [chatOpenRequest, setChatOpenRequest] = useState<{ userId: string } | null>(null);
  // 2026-12-12: lets the chat_messages poll below slow way down while the mini-chat panel is
  // closed (the common case — mounted for every employee all day, but actually opened only a
  // small fraction of that time) instead of polling at full speed unconditionally.
  const [isChatPanelOpen, setIsChatPanelOpen] = useState(false);
  const [isActivityFeedOpen, setIsActivityFeedOpen] = useState(false);
  // A Postgres UPDATE can reach this client before the corresponding INSERT/fetch payload.
  // Keep the local acknowledgement separate from the rendered list so a stale unread payload
  // cannot resurrect a notification the user has already cleared.
  const locallyReadNotificationIds = useRef(new Set<string>());

  // Import Data State
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importType, setImportType] = useState<'users' | 'clients'>('users');

  // Authenticated user state initialized from localStorage
  const [authenticatedUser, setAuthenticatedUser] = useState<UserRecord | null>(() => {
    if (isSupabaseConfigured()) return null;
    try {
      const savedUserId = localStorage.getItem('agency_auth_user_id');
      if (savedUserId) {
        const found = INITIAL_USERS.find((u) => u.id === savedUserId);
        if (found) return found;
      }
    } catch {
      // localStorage may fail in sandboxed contexts
    }
    return null;
  });

  // Mirrors authenticatedUser for the few useCallbacks below (notifications/activities polling,
  // folded into useConsolidatedRealtimeSync — see that hook's entries array further down) that
  // need the CURRENT id/role at call time but, like every other entry's refresh function, must
  // stay a stable (empty-deps) useCallback so the consolidated channel never tears down and
  // reopens over an identity change that carries no real difference (see that hook's own comment
  // on why `entries` itself is excluded from its effect's dependency array).
  const authenticatedUserRef = useRef<UserRecord | null>(authenticatedUser);
  useEffect(() => {
    authenticatedUserRef.current = authenticatedUser;
  }, [authenticatedUser]);

  // True while the current session is a Supabase PASSWORD_RECOVERY session
  // (a provisioning or password-reset link was just clicked) — gates
  // rendering to SetPasswordScreen instead of logging straight into the
  // app on a session that has no durable password behind it yet.
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);

  // Mirrors "a recovery session is pending/unconfirmed" for the onAuthStateChange closure below,
  // which subscribes once (effect has an empty dependency array) and must see live updates inside
  // an async callback that can fire at any later time — isPasswordRecovery state itself would be
  // stale there (captured at the render that defined the effect, not updated by a later
  // setIsPasswordRecovery call in the same synchronous effect body). Starts false so a normal,
  // non-recovery login is entirely unaffected.
  const isRecoveryPendingRef = useRef(false);

  // Set synchronously on mount (same pattern/rationale as isRecoveryRedirect below) when a
  // recovery/invitation link lands back here already consumed or expired — Supabase appends
  // error/error_code/error_description to the same redirect_to in that case instead of
  // type=recovery. Previously this was silently ignored and fell through to the plain logged-out
  // Sign In screen, indistinguishable from "this was never a recovery link at all" — this is what
  // made the Telegram-crawler-consumes-the-token bug look like a mystery instead of an obvious
  // "link already used" message.
  const [authLinkError, setAuthLinkError] = useState<string | null>(null);

  const [isRegisterModalOpen, setIsRegisterModalOpen] = useState(false);
  // Client Renewals page's "Add a new client with the same data" quick action (2026-11-18) —
  // opens the normal registration modal pre-filled from this client. null means a plain, empty
  // registration (the usual "Register Client" button).
  const [registerModalPrefillFrom, setRegisterModalPrefillFrom] = useState<ClientRecord | null>(null);
  // AM Renewal page's "Register Event" -> "New Client" event (2026-11-19): true only when the
  // registration modal was opened from that specific action, so the resulting client gets
  // am_renewal_registered_by set and shows up on that AM's AM Renewal page.
  const [isRegisterModalAmRenewalEvent, setIsRegisterModalAmRenewalEvent] = useState(false);
  const [isBulkClientUploadOpen, setIsBulkClientUploadOpen] = useState(false);
  const [verifiedTesterId, setVerifiedTesterId] = useState<string | null>(null);
  const [isTestingSelectorOpen, setIsTestingSelectorOpen] = useState(false);
  // Non-secret UI marker only. Auth and RLS always come from Supabase's actual session.
  const [testHandoff, setTestHandoff] = useState<TestHandoff | null>(readTestHandoff);
  const [verifiedTestAuthId, setVerifiedTestAuthId] = useState<string | null>(null);
  const [notification, setNotification] = useState<{ text: string; type: 'success' | 'info' } | null>(null);
  const [isNewVersionAvailable, setIsNewVersionAvailable] = useState(false);

  // TEMPORARY TRANSITION FEATURE — see the constants above and EmployeeImpersonation.tsx.
  const [verifiedImpersonatorId, setVerifiedImpersonatorId] = useState<string | null>(null);
  const [isImpersonationSelectorOpen, setIsImpersonationSelectorOpen] = useState(false);
  // Non-secret UI marker only, same as testHandoff above. Auth and RLS always come from
  // Supabase's actual session.
  const [impersonationHandoff, setImpersonationHandoff] = useState<ImpersonationHandoff | null>(readImpersonationHandoff);
  const [verifiedImpersonationAuthId, setVerifiedImpersonationAuthId] = useState<string | null>(null);

  // Testing Portal — same "verify against a fresh DB read, not cached/demo state" reasoning as
  // verifiedImpersonatorId above. Shown to ai_engineer only (the Edge Function itself also
  // accepts head_of_technical — this is a UI-visibility choice, not the real permission check).
  const [verifiedTestIdentityLauncherId, setVerifiedTestIdentityLauncherId] = useState<string | null>(null);
  const [isTestIdentityLauncherOpen, setIsTestIdentityLauncherOpen] = useState(false);

  // Current active user based on authenticated session
  const canAccessTestingMode = EMPLOYEE_TESTING_MODE_ENABLED && !testHandoff && !impersonationHandoff && !!authenticatedUser
    && verifiedTesterId === authenticatedUser.id && canUseEmployeeTestingMode(authenticatedUser.role);
  const canAccessImpersonation = EMPLOYEE_IMPERSONATION_ENABLED && !testHandoff && !impersonationHandoff && !!authenticatedUser
    && verifiedImpersonatorId === authenticatedUser.id && canImpersonateEmployees(authenticatedUser.role);
  const canAccessTestIdentityLauncher = TEST_IDENTITY_SERVICE_ENABLED && !testHandoff && !impersonationHandoff && !!authenticatedUser
    && verifiedTestIdentityLauncherId === authenticatedUser.id && authenticatedUser.role === 'ai_engineer';
  // Crash fix (2026-12-01 production incident): INITIAL_USERS is now a permanently empty array
  // (see its own comment at the top of this file), so INITIAL_USERS[0] here used to silently
  // evaluate to `undefined` on every single render where nobody is logged in yet AND `users`
  // hasn't loaded from Supabase yet (i.e. the very first paint of every fresh page load, before
  // the !authenticatedUser -> <EmployeeLogin/> return further down this function even runs).
  // currentUser.role is read unconditionally a few lines below (canRegisterClients), so that
  // `undefined` blew up the whole render with no error boundary to catch it -- the entire app
  // showed a permanently blank page, before ever reaching a single Supabase call or the login
  // screen. This placeholder is never actually shown to anyone: it only exists so pre-login reads
  // of currentUser.role/.id don't throw; the real EmployeeLogin screen renders a few lines later
  // regardless of this value, and every other read of `currentUser` after that point is already
  // guarded by `authenticatedUser` being set.
  const PRE_LOGIN_PLACEHOLDER_USER: UserRecord = { id: '', name: '', role: 'sales', auth_id: null };
  const currentUser: UserRecord = authenticatedUser || (users && users.length > 0 ? users[0] : PRE_LOGIN_PLACEHOLDER_USER);
  const isRealTestSession = !!testHandoff && !!authenticatedUser
    && verifiedTestAuthId === testHandoff.authId && authenticatedUser.auth_id === testHandoff.authId
    && authenticatedUser.id === testHandoff.employeeId;
  const isRealImpersonationSession = !!impersonationHandoff && !!authenticatedUser
    && verifiedImpersonationAuthId === impersonationHandoff.authId && authenticatedUser.auth_id === impersonationHandoff.authId
    && authenticatedUser.id === impersonationHandoff.employeeId;
  const canRegisterClients = canRegisterClient(currentUser.role);
  const userRoleInfo = getRoleInfo(currentUser?.role || 'sales');
  // Shared gate for ClientRegistrationModal/BulkClientUploadModal's user-roster props (confirmed
  // byte-identical in both places via a full-codebase duplication audit): sales/am_agent always see
  // the roster they need for these two forms regardless of load state, everyone else only once
  // usersLoadedFromSupabase confirms the full `users` table has actually finished loading (avoids
  // briefly showing an incomplete roster while it's still streaming in). Each modal still receives
  // a different shape built from this same gate (a filtered am_team_lead list vs. the raw users
  // array) -- only the gating condition itself was identical, so only it is shared here.
  const canSeeUserRosterForClientForms = currentUser.role === 'sales' || currentUser.role === 'am_agent' || usersLoadedFromSupabase;

  // Inhouse module (2026-11-02): the subset of `tasks` (itself already RLS-scoped to what the
  // signed-in user may see — task_visible_v2's new inhouse guard, migration 20261228000000, is
  // what actually keeps a team lead/am_agent from fetching someone else's Inhouse task in the
  // first place) that belongs to Kesraa/Fast Growth's own Creative & Design/Video Production/
  // Programming work. Passed as the `tasks` prop to the Inhouse tab's own CrossTeamTaskBoard
  // instance below instead of the full `tasks` array the main Tasks tab uses.
  //
  // Declared up here (not lower, by the Inhouse tab's other memos) specifically so
  // hasOwnInhouseWork below is available to the route/nav guards further down this same function
  // (the hashchange effect, handleTabChange, and the top-level isModuleAllowed render-gate) —
  // all of which are defined lexically before where this used to live.
  const inhouseTasks = useMemo(() => tasks.filter((t) => isInhouseTask(t, clients)), [tasks, clients]);

  // Fixed 2026-11-07 (owner report: Hasnaa, a Social Media Agent, created an Inhouse task and
  // assigned it to May, a Graphic Designer — neither role has the Inhouse tab per
  // allowedModules, so the task was invisible to both of them). Owner's correction: don't leak the
  // task into the main Tasks tab — instead open the Inhouse tab itself for anyone who is the
  // creator or an assignee of at least one Inhouse task, same as inhouseTasks above, so they see it
  // where it belongs. This is dynamic (data-driven), not a role/team check, since the motivating
  // case (a Social Media Agent) isn't on any Creative/Video/Programming team.
  //
  // Broadened same day (owner report: she assigned Hasnaa/May/Fatima to Kesraa/Fast Growth via the
  // Inhouse tab's own "Clients" sub-view — InhouseClientsPanel's per-service agent assignment,
  // public.assignments — and the tab disappeared for all three once their one qualifying task was
  // no longer current). A standing assignments row for an is_inhouse client is just as much
  // "associated with Kesraa/Fast" as being a task's creator/assignee — this is the admin's own,
  // deliberate way of marking that association, and must grant the same tab access on its own,
  // independent of whether any task happens to exist right now. assignments is already scoped by
  // assignments_select_rls to each agent's own rows (20261231000000), so no new data access opens
  // up here.
  const hasOwnInhouseWork = useMemo(
    () =>
      inhouseTasks.some(
        (t) => t.created_by === currentUser.id || resolveTaskAssigneeIds(t.id, taskAssignees, t.assigned_to).includes(currentUser.id)
      ) ||
      assignments.some(
        (a) => a.agent_id === currentUser.id && clients.some((c) => c.id === a.client_id && isInhouseClient(c))
      ),
    [inhouseTasks, taskAssignees, currentUser.id, assignments, clients]
  );

  // isModuleAllowed() (data/roles.ts) is a pure role-table lookup — it knows nothing about
  // hasOwnInhouseWork, and must stay that way (it's also used for checking OTHER employees'
  // access, e.g. reportAgentEligibility.ts, where this per-viewer override would be wrong). Every
  // guard below that decides whether the SIGNED-IN user may actually open a module (the hashchange
  // route effect, handleTabChange, and the top-level render-gate) needs the 'inhouse' exception
  // ORed in alongside it, so they all go through this wrapper instead of calling isModuleAllowed
  // directly.
  const canAccessModule = (role: UserRole, moduleId: AppModuleId): boolean =>
    isModuleAllowed(role, moduleId) || (moduleId === 'inhouse' && hasOwnInhouseWork);

  const showNotification = (text: string, type: 'success' | 'info' = 'success') => {
    setNotification({ text, type });
    setTimeout(() => setNotification(null), 4500);
  };

  const mergeNotificationsPreservingLocalReads = (
    previous: NotificationRecord[],
    incoming: NotificationRecord[]
  ): NotificationRecord[] => {
    const previousById = new Map(previous.map((notification) => [notification.id, notification]));
    const incomingIds = new Set(incoming.map((notification) => notification.id));
    return [
      ...incoming.map((notification) => {
        const existing = previousById.get(notification.id);
        return !notification.is_read && (existing?.is_read || locallyReadNotificationIds.current.has(notification.id))
          ? { ...notification, is_read: true }
          : notification;
      }),
      ...previous.filter((notification) => !incomingIds.has(notification.id)),
    ];
  };

  // Optimistic-first: update local state immediately, then fire the Postgres write in the
  // background (error logged, not gated on). is_read is low-stakes and self-healing (worst
  // case, a brief UI/DB mismatch corrected on the next fetch/poll) — unlike chat send, where
  // persist-then-sync matters because showing an unsent message would be actively misleading.
  // This also sidesteps a real-world bug: a benign non-null `error` from a bare
  // update()-with-no-select() response was silently returning before setNotifications ran,
  // even though the write itself had already committed — the badge never cleared for the rest
  // of that session despite the database being correct (confirmed by a fresh login showing the
  // right read state all along).
  const handleMarkNotificationAsRead = (id: string) => {
    locallyReadNotificationIds.current.add(id);
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, is_read: true } : n));
    if (supabaseActive) {
      supabaseRaw
        .from('notifications')
        .update({ is_read: true })
        .eq('id', id)
        .then(({ error }) => {
          if (error) console.error('Failed to persist notification read status:', error);
        });
    }
  };

  const handleMarkAllNotificationsAsRead = () => {
    setNotifications(prev => {
      prev.forEach((notification) => locallyReadNotificationIds.current.add(notification.id));
      return prev.map(n => ({ ...n, is_read: true }));
    });
    if (supabaseActive) {
      supabaseRaw
        .from('notifications')
        .update({ is_read: true })
        .eq('user_id', currentUser.id)
        .eq('is_read', false)
        .then(({ error }) => {
          if (error) console.error('Failed to persist all-notifications read status:', error);
        });
    }
  };

  // Notification click-through: link_url uses either a 'chat:<senderId>' scheme (set by the
  // notify_new_chat_message() trigger) — parsed below to hand the target user id to MiniChat via
  // chatOpenRequest — or a 'task:<taskId>' scheme (set by notify_key_task_status_changes()/
  // set_task_assignees(), see those migrations) — parsed here to jump straight to that task's
  // Details modal on the Tasks board, via taskBoardOpenTaskId/CrossTeamTaskBoard's own
  // initialOpenTaskId prop. A bare 'module:tasks' (an older notification, or one from a future
  // code path that hasn't been given a task id) still just lands on the Tasks module with nothing
  // pre-opened. Any other/missing link_url is a no-op.
  const handleNotificationClick = (notification: NotificationRecord) => {
    if (notification.link_url?.startsWith('task:')) {
      const taskId = notification.link_url.slice('task:'.length);
      if (taskId) {
        // Kesraa/Fast Growth's own Inhouse tasks (2026-11-03) no longer exist on the main Tasks
        // board at all (externalTasks below excludes them), so a notification pointing at one must
        // land on the Inhouse tab instead, or the Details modal would simply find nothing to open.
        const targetTask = tasks.find((t) => t.id === taskId);
        handleTabChange(targetTask && isInhouseTask(targetTask, clients) ? 'inhouse' : 'tasks');
        setTaskBoardOpenTaskId(taskId);
      }
      return;
    }
    // A bare 'module:<name>' link (several existing notification types already use this —
    // onboarding/service_briefs/tasks) previously went nowhere: this function only ever handled
    // 'chat:'. Now it actually navigates there too, same validModules allow-list the hash router
    // itself uses, so a stale/unrecognized module name is simply ignored rather than crashing.
    if (notification.link_url?.startsWith('module:')) {
      const moduleName = notification.link_url.slice('module:'.length) as AppModuleId;
      const validModules: AppModuleId[] = ['onboarding', 'service_briefs', 'capacity', 'tasks', 'inhouse', 'daily_operations', 'campaigns', 'reports', 'dashboard', 'my_work', 'employees', 'brief_templates'];
      if (validModules.includes(moduleName)) {
        handleTabChange(moduleName);
      }
      return;
    }
    if (notification.link_url?.startsWith('chat:')) {
      const otherUserId = notification.link_url.slice('chat:'.length);
      if (otherUserId) {
        const conversationLink = `chat:${otherUserId}`;
        setNotifications((prev) => {
          prev.forEach((item) => {
            if (item.user_id === currentUser.id && !item.is_read && item.link_url === conversationLink) {
              locallyReadNotificationIds.current.add(item.id);
            }
          });
          return prev.map((item) =>
            item.user_id === currentUser.id && !item.is_read && item.link_url === conversationLink
              ? { ...item, is_read: true }
              : item
          );
        });
        if (supabaseActive) {
          supabaseRaw
            .from('notifications')
            .update({ is_read: true })
            .eq('user_id', currentUser.id)
            .eq('is_read', false)
            .eq('link_url', conversationLink)
            .then(({ error }) => {
              if (error) console.error('Failed to persist chat notification read status:', error);
            });
        }
        setChatOpenRequest({ userId: otherUserId });
      }
    }
  };

  // Kept in sync below so the session-rehydration effect can read the latest
  // `users` without depending on it directly — that dependency previously
  // made the whole effect (including tearing down and re-subscribing the
  // auth listener) re-run on every users fetch, which is what caused the
  // repeated reload loop: each re-subscribe re-ran restoreSession(), which
  // set a freshly-fetched authenticatedUser object, whose new reference fed
  // straight back into loadData's own dependency, triggering another users
  // fetch, and so on indefinitely.
  const usersRef = useRef(users);
  useEffect(() => {
    usersRef.current = users;
  }, [users]);

  // 1. Session Rehydration from Supabase on mount
  useEffect(() => {
    // A provisioning/password-reset link lands back here with a recovery
    // marker in the URL before supabase-js has parsed it into a session.
    // restoreSession()'s plain getSession() call below can't distinguish a
    // recovery session from a normal one, so it must not auto-login here —
    // isPasswordRecovery is set synchronously from this check right below,
    // rather than waiting on the onAuthStateChange listener's PASSWORD_RECOVERY
    // event, since that's a one-shot event that can be lost if the listener
    // isn't attached yet when it fires. The event-based branch below stays as
    // a secondary, defensive path only.
    //
    // The primary signal here is index.html's inline script, NOT a fresh read of
    // window.location — confirmed root cause: @supabase/auth-js's _getSessionFromURL()
    // awaits a network round-trip (_getUser(access_token)) and only then clears
    // window.location.hash, as a background promise chain it starts on its own the moment the
    // Supabase client is constructed, with no synchronization with this effect. A plain read of
    // window.location here can lose the recovery marker if that clearing wins the race — this
    // sessionStorage flag was captured synchronously before any module JS (including the
    // Supabase client) could even begin loading, so it reflects the original URL unconditionally.
    // Read-and-clear: this page load consumes it at most once.
    let recoveryFlagConsumed = false;
    try {
      recoveryFlagConsumed = sessionStorage.getItem('agency_recovery_pending') === '1';
      sessionStorage.removeItem('agency_recovery_pending');
    } catch {
      // sessionStorage unavailable — fall through to the (racy) URL checks below only.
    }

    const isRecoveryRedirect =
      recoveryFlagConsumed ||
      window.location.hash.includes('type=recovery') ||
      window.location.search.includes('type=recovery');

    if (isRecoveryRedirect) {
      isRecoveryPendingRef.current = true;
      setIsPasswordRecovery(true);
    } else {
      // Supabase appends error/error_code/error_description (not type=recovery) to this same
      // redirect_to when a recovery/invitation link's token has already been used or has expired —
      // checked in both hash and query, same defensive duality as isRecoveryRedirect above, since
      // which one GoTrue actually uses for this isn't part of this app's contract either.
      const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const searchParams = new URLSearchParams(window.location.search);
      const errorDescription = hashParams.get('error_description') || searchParams.get('error_description');
      const errorCode = hashParams.get('error') || searchParams.get('error');
      if (errorDescription || errorCode) {
        setAuthLinkError(errorDescription || 'This link is invalid.');
      }
    }

    const restoreSession = async () => {
      if (isRecoveryRedirect) return;

      if (isSupabaseConfigured()) {
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (session?.user) {
            // supabaseRaw bypasses the legacy client-side users proxy — that proxy's .or()
            // lookup only matches the hardcoded demo seed array, never a real Postgres row.
            // Retries internally and distinguishes "no such employee" from "the lookup itself
            // failed" — see resolveEmployeeForAuthUser's own comment for why that distinction
            // matters here specifically (a hard refresh firing many requests at once used to
            // turn one transient failure on this single lookup into a full, wrongful logout).
            const result = await resolveEmployeeForAuthUser(session.user.id);
            if (result.status === 'found') {
              setAuthenticatedUser(result.user);
              return;
            }
            if (result.status === 'error') {
              // Couldn't confirm either way — leave the current state alone rather than
              // guessing a logout. The onAuthStateChange listener below gets its own chance to
              // resolve this moments later.
              return;
            }
            // status === 'not_found': confirmed, falls through to the real logout below.
          }
        } catch (err) {
          console.warn('Session check warning:', err);
          // getSession() itself failing is unusual and not clearly "no session" either — same
          // "don't guess a logout" reasoning as the 'error' branch above.
          return;
        }
        // No session at all, or a confirmed not-found/deactivated employee row.
        setAuthenticatedUser(null);
        return;
      }

      // Check localStorage cached user
      try {
        const savedUserId = localStorage.getItem('agency_auth_user_id');
        if (savedUserId) {
          const matched = usersRef.current.find((u) => u.id === savedUserId);
          if (matched) {
            setAuthenticatedUser(matched);
            return;
          }
        }
      } catch {}
    };

    restoreSession();

    if (isSupabaseConfigured()) {
      const { data: authListener } = supabase.auth.onAuthStateChange(async (event, session) => {
        if (event === 'PASSWORD_RECOVERY') {
          isRecoveryPendingRef.current = true;
          setIsPasswordRecovery(true);
          return;
        }
        // Confirmed root cause (auth-js source, GoTrueClient.js _emitInitialSession): a listener
        // that subscribes (as this one does, inside a React effect) AFTER GoTrue's own recovery
        // session processing has already finished receives 'INITIAL_SESSION' here instead of
        // 'PASSWORD_RECOVERY' — an event name the check above does not match. Without this guard,
        // that branch below would treat an unconfirmed recovery session (password never set) as a
        // normal completed login purely because of which event name happened to win that race.
        // isRecoveryPendingRef is cleared only by handlePasswordRecoveryComplete, i.e. only once
        // supabase.auth.updateUser({ password }) has genuinely already succeeded.
        if (isRecoveryPendingRef.current) {
          return;
        }
        if (session?.user) {
          // supabaseRaw bypasses the legacy client-side users proxy — that proxy's .or()
          // lookup only matches the hardcoded demo seed array, never a real Postgres row.
          const result = await resolveEmployeeForAuthUser(session.user.id);
          if (result.status === 'found') {
            setAuthenticatedUser(result.user);
          } else if (result.status === 'not_found') {
            setAuthenticatedUser(null);
          }
          // status === 'error': leave authenticatedUser exactly as it is. This event fires on
          // every hard refresh of an already-logged-in session — treating a transient lookup
          // failure here as a logout is the confirmed cause of reports of being signed out
          // entirely just from refreshing the page.
        } else if (event === 'SIGNED_OUT') {
          setAuthenticatedUser(null);
        }
      });
      return () => {
        authListener?.subscription?.unsubscribe();
      };
    }
  }, []);

  // Validate the real Supabase JWT and the linked public.users row before
  // exposing the temporary selector. Cached/demo employee state is insufficient.
  useEffect(() => {
    let cancelled = false;
    setVerifiedTesterId(null);
    setIsTestingSelectorOpen(false);
    if (!EMPLOYEE_TESTING_MODE_ENABLED || !authenticatedUser || !isSupabaseConfigured()
      || !canUseEmployeeTestingMode(authenticatedUser.role)) {
      return;
    }
    (async () => {
      const { data: { user }, error: authError } = await supabaseRaw.auth.getUser();
      if (cancelled || authError || !user) return;
      const { data: admin, error } = await supabaseRaw.from('users')
        .select('id, role, auth_id, deactivated_at')
        .eq('auth_id', user.id)
        .maybeSingle();
      if (!cancelled && !error && admin && admin.id === authenticatedUser.id
        && admin.role === authenticatedUser.role
        && !admin.deactivated_at && canUseEmployeeTestingMode(admin.role as UserRole)) {
        setVerifiedTesterId(admin.id);
      }
    })().catch((err) => console.warn('Testing Mode authorization check failed:', err));
    return () => { cancelled = true; };
  }, [authenticatedUser?.id, authenticatedUser?.role]);

  useEffect(() => {
    setVerifiedTestAuthId(null);
    if (!testHandoff || !authenticatedUser) return;
    let cancelled = false;
    supabaseRaw.auth.getUser().then(async ({ data: { user }, error }) => {
      if (cancelled) return;
      if (!error && user?.id === testHandoff.authId
        && authenticatedUser.auth_id === user.id && authenticatedUser.id === testHandoff.employeeId) {
        // app_user_id() resolves public.users through the server's auth.uid().
        const { data: rlsEmployeeId, error: rlsError } = await supabaseRaw.rpc('app_user_id');
        if (!cancelled && !rlsError && rlsEmployeeId === authenticatedUser.id) {
          setVerifiedTestAuthId(user.id);
        } else if (!cancelled) {
          setVerifiedTestAuthId(null);
        }
      } else {
        sessionStorage.removeItem(TEST_SESSION_KEY);
        setTestHandoff(null);
      }
    }).catch(() => {
      if (!cancelled) setVerifiedTestAuthId(null);
    });
    return () => { cancelled = true; };
  }, [testHandoff, authenticatedUser?.id, authenticatedUser?.auth_id]);

  // TEMPORARY TRANSITION FEATURE — validates the real Supabase JWT and the linked public.users
  // row before exposing the impersonation selector, same reasoning as the Testing Mode effect
  // above: cached/demo employee state is insufficient.
  useEffect(() => {
    let cancelled = false;
    setVerifiedImpersonatorId(null);
    setIsImpersonationSelectorOpen(false);
    if (!EMPLOYEE_IMPERSONATION_ENABLED || !authenticatedUser || !isSupabaseConfigured()
      || !canImpersonateEmployees(authenticatedUser.role)) {
      return;
    }
    (async () => {
      const { data: { user }, error: authError } = await supabaseRaw.auth.getUser();
      if (cancelled || authError || !user) return;
      const { data: admin, error } = await supabaseRaw.from('users')
        .select('id, role, auth_id, deactivated_at')
        .eq('auth_id', user.id)
        .maybeSingle();
      if (!cancelled && !error && admin && admin.id === authenticatedUser.id
        && admin.role === authenticatedUser.role
        && !admin.deactivated_at && canImpersonateEmployees(admin.role as UserRole)) {
        setVerifiedImpersonatorId(admin.id);
      }
    })().catch((err) => console.warn('Impersonation authorization check failed:', err));
    return () => { cancelled = true; };
  }, [authenticatedUser?.id, authenticatedUser?.role]);

  // Testing Portal — validates the real Supabase JWT and the linked public.users row before
  // exposing the launcher button, same reasoning as the impersonation effect above.
  useEffect(() => {
    let cancelled = false;
    setVerifiedTestIdentityLauncherId(null);
    setIsTestIdentityLauncherOpen(false);
    if (!TEST_IDENTITY_SERVICE_ENABLED || !authenticatedUser || !isSupabaseConfigured()
      || authenticatedUser.role !== 'ai_engineer') {
      return;
    }
    (async () => {
      const { data: { user }, error: authError } = await supabaseRaw.auth.getUser();
      if (cancelled || authError || !user) return;
      const { data: requester, error } = await supabaseRaw.from('users')
        .select('id, role, auth_id, deactivated_at')
        .eq('auth_id', user.id)
        .maybeSingle();
      if (!cancelled && !error && requester && requester.id === authenticatedUser.id
        && requester.role === 'ai_engineer' && !requester.deactivated_at) {
        setVerifiedTestIdentityLauncherId(requester.id);
      }
    })().catch((err) => console.warn('Test identity authorization check failed:', err));
    return () => { cancelled = true; };
  }, [authenticatedUser?.id, authenticatedUser?.role]);

  // TEMPORARY TRANSITION FEATURE — confirms a restored impersonationHandoff (e.g. after a page
  // refresh) still matches a real, live employee Auth session and RLS identity, same reasoning as
  // the Testing Mode effect above. A stale or tampered sessionStorage marker with no matching
  // session is cleared rather than trusted.
  useEffect(() => {
    setVerifiedImpersonationAuthId(null);
    if (!impersonationHandoff || !authenticatedUser) return;
    let cancelled = false;
    supabaseRaw.auth.getUser().then(async ({ data: { user }, error }) => {
      if (cancelled) return;
      if (!error && user?.id === impersonationHandoff.authId
        && authenticatedUser.auth_id === user.id && authenticatedUser.id === impersonationHandoff.employeeId) {
        const { data: rlsEmployeeId, error: rlsError } = await supabaseRaw.rpc('app_user_id');
        if (!cancelled && !rlsError && rlsEmployeeId === authenticatedUser.id) {
          setVerifiedImpersonationAuthId(user.id);
        } else if (!cancelled) {
          setVerifiedImpersonationAuthId(null);
        }
      } else {
        sessionStorage.removeItem(IMPERSONATION_SESSION_KEY);
        setImpersonationHandoff(null);
      }
    }).catch(() => {
      if (!cancelled) setVerifiedImpersonationAuthId(null);
    });
    return () => { cancelled = true; };
  }, [impersonationHandoff, authenticatedUser?.id, authenticatedUser?.auth_id]);

  // 2. Hash routing & unauthorized route protection
  useEffect(() => {
    if (!authenticatedUser) return;

    const handleHash = () => {
      const hash = window.location.hash.replace(/^#\/?/, '').trim();
      if (!hash || hash === 'login') {
        const roleMeta = getRoleInfo(authenticatedUser.role);
        setActiveTab(roleMeta.defaultModule);
        window.location.hash = `#/portal/${roleMeta.portalSlug}/${roleMeta.defaultModule}`;
        setUnauthorizedRoute(null);
        return;
      }

      const parts = hash.split('/');
      // Format: portal/:slug or portal/:slug/:module
      if (parts[0] === 'portal') {
        const requestedSlug = parts[1];
        const requestedModule = parts[2] as AppModuleId | undefined;
        const mySlug = getPortalSlug(authenticatedUser.role);

        // Disallow navigating to another employee's portal
        if (requestedSlug && requestedSlug !== mySlug) {
          setUnauthorizedRoute(`#/portal/${requestedSlug}`);
          return;
        }

        if (requestedModule) {
          if (!canAccessModule(authenticatedUser.role, requestedModule)) {
            setUnauthorizedRoute(`#/portal/${requestedSlug}/${requestedModule}`);
            return;
          }
          setActiveTab(requestedModule);
        } else {
          const meta = getRoleInfo(authenticatedUser.role);
          setActiveTab(meta.defaultModule);
        }
        setUnauthorizedRoute(null);
        return;
      }

      // Direct module hash format e.g. #onboarding or #capacity
      const validModules: AppModuleId[] = ['onboarding', 'service_briefs', 'capacity', 'tasks', 'daily_operations', 'campaigns'];
      if (validModules.includes(parts[0] as AppModuleId)) {
        const mod = parts[0] as AppModuleId;
        if (!isModuleAllowed(authenticatedUser.role, mod)) {
          setUnauthorizedRoute(`#/${mod}`);
          return;
        }
        setActiveTab(mod);
        setUnauthorizedRoute(null);
        return;
      }
    };

    window.addEventListener('hashchange', handleHash);
    handleHash();

    return () => window.removeEventListener('hashchange', handleHash);
    // authenticatedUser?.id — re-subscribing on every reference change (e.g. a same-person
    // SIGNED_IN re-notification on tab refocus) just re-ran handleHash() with the same hash,
    // producing a same-value setActiveTab no-op. Re-subscribing on an actual login/logout/
    // user-switch is enough; a role change for an already-logged-in user is picked up the next
    // time they navigate to a new hash anyway.
    // hasOwnInhouseWork IS included (2026-11-07): unlike a role change, this can legitimately flip
    // from false to true shortly after mount (tasks/taskAssignees load asynchronously), and the
    // 'hashchange' listener this effect attaches would otherwise keep using the closure captured
    // at mount — stale-false — for a direct #/portal/:slug/inhouse link until the next real
    // hashchange event. Re-subscribing when it changes is cheap and keeps that window closed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticatedUser?.id, hasOwnInhouseWork]);

  // Switch tab and keep URL hash synchronized
  const handleTabChange = (newTab: AppModule, prefillAssigneeName?: string) => {
    if (!authenticatedUser) return;
    if (!canAccessModule(authenticatedUser.role, newTab)) {
      setUnauthorizedRoute(`#/${newTab}`);
      return;
    }
    setActiveTab(newTab);
    setUnauthorizedRoute(null);
    // Clears any stale prefill from a previous Capacity-button visit on a
    // plain nav-bar click (no second argument), not just when setting a new one.
    setTaskBoardAssigneePrefill(prefillAssigneeName ?? null);
    // Same reset-by-default rule as the prefill above — a task notification's handleNotificationClick
    // sets this itself, right after calling handleTabChange, so its own setter wins the same batch.
    setTaskBoardOpenTaskId(null);
    const mySlug = getPortalSlug(authenticatedUser.role);
    window.location.hash = `#/portal/${mySlug}/${newTab}`;
    setActiveTab(newTab);
    setIsMobileSidebarOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleNavigateToModule = handleTabChange;

  const handleNavigateToHomePortal = () => {
    if (!authenticatedUser) return;
    setUnauthorizedRoute(null);
    const meta = getRoleInfo(authenticatedUser.role);
    setActiveTab(meta.defaultModule);
    window.location.hash = `#/portal/${meta.portalSlug}/${meta.defaultModule}`;
  };

  const invokeTestAccount = async (action: 'status' | 'setup' | 'generate_test_password', employeeId: string, password?: string): Promise<TestAccountStatus & { temporaryPassword?: string }> => {
    if (!canAccessTestingMode || !usersLoadedFromSupabase) {
      throw new Error('A verified leadership session and the live employee directory are required.');
    }
    const { data, error } = await supabaseRaw.functions.invoke('employee-test-account', {
      body: { action, employeeId, ...(password === undefined ? {} : { password }) },
    });
    if (error) {
      const context = error.context;
      const status = context instanceof Response ? context.status : undefined;
      let detail: string | undefined;
      if (context instanceof Response) {
        try {
          const body: unknown = await context.clone().json();
          if (body && typeof body === 'object') {
            const value = (body as Record<string, unknown>).error ?? (body as Record<string, unknown>).message;
            if (typeof value === 'string') detail = value;
          }
        } catch { /* A gateway error may not have a JSON body. */ }
      }
      console.error('Employee account setup request failed:', {
        action, status, detail, errorName: error.name, errorMessage: error.message,
      });
      throw new Error(status
        ? `Account setup request failed (HTTP ${status}): ${detail || error.message}`
        : `Account setup request failed before an HTTP response: ${error.message}`);
    }
    if (!data || (data.status !== 'ready' && data.status !== 'pending')) {
      throw new Error('Unexpected account setup response.');
    }
    return data as TestAccountStatus & { temporaryPassword?: string };
  };

  const generateTestPassword = async (employeeId: string): Promise<GeneratedTestPassword> => {
    const result = await invokeTestAccount('generate_test_password', employeeId);
    if (result.status !== 'ready' || !result.authId || !result.authEmail
      || typeof result.temporaryPassword !== 'string' || result.temporaryPassword.length < 12) {
      throw new Error('Unexpected temporary test password response. Check account status before retrying.');
    }
    return result as GeneratedTestPassword;
  };

  // TEMPORARY TRANSITION FEATURE — see the constants near the top of this file. Same
  // error-shaping pattern as invokeTestAccount above, against the separate
  // employee-impersonation function.
  const invokeImpersonation = async (
    employeeId: string
  ): Promise<{ sessionId: string; hashedToken: string; employeeAuthId: string; employeeEmail: string }> => {
    if (!canAccessImpersonation || !usersLoadedFromSupabase) {
      throw new Error('A verified leadership session and the live employee directory are required.');
    }
    const { data, error } = await supabaseRaw.functions.invoke('employee-impersonation', {
      body: { action: 'start', employeeId },
    });
    if (error) {
      const context = error.context;
      const status = context instanceof Response ? context.status : undefined;
      let detail: string | undefined;
      if (context instanceof Response) {
        try {
          const body: unknown = await context.clone().json();
          if (body && typeof body === 'object') {
            const value = (body as Record<string, unknown>).error ?? (body as Record<string, unknown>).message;
            if (typeof value === 'string') detail = value;
          }
        } catch { /* A gateway error may not have a JSON body. */ }
      }
      console.error('Employee impersonation request failed:', {
        status, detail, errorName: error.name, errorMessage: error.message,
      });
      throw new Error(status
        ? `Impersonation request failed (HTTP ${status}): ${detail || error.message}`
        : `Impersonation request failed before an HTTP response: ${error.message}`);
    }
    if (!data?.sessionId || !data?.hashedToken || !data?.employeeAuthId || !data?.employeeEmail) {
      throw new Error('Unexpected impersonation response.');
    }
    return data as { sessionId: string; hashedToken: string; employeeAuthId: string; employeeEmail: string };
  };

  // Testing Portal — same error-shaping pattern as invokeImpersonation above, against the
  // separate test-identity-service function. Unlike impersonation, this never touches the
  // caller's own session: it only returns a link for a brand-new synthetic identity.
  const invokeTestIdentityAction = async (
    body: Record<string, unknown>
  ): Promise<Record<string, unknown>> => {
    const { data, error } = await supabaseRaw.functions.invoke('test-identity-service', { body });
    if (error) {
      const context = error.context;
      const status = context instanceof Response ? context.status : undefined;
      let detail: string | undefined;
      if (context instanceof Response) {
        try {
          const responseBody: unknown = await context.clone().json();
          if (responseBody && typeof responseBody === 'object') {
            const value = (responseBody as Record<string, unknown>).error ?? (responseBody as Record<string, unknown>).message;
            if (typeof value === 'string') detail = value;
          }
        } catch { /* A gateway error may not have a JSON body. */ }
      }
      console.error('Test identity service request failed:', {
        status, detail, errorName: error.name, errorMessage: error.message,
      });
      throw new Error(status
        ? `Request failed (HTTP ${status}): ${detail || error.message}`
        : `Request failed before an HTTP response: ${error.message}`);
    }
    return (data || {}) as Record<string, unknown>;
  };

  const createTestIdentity = async (targetRole: string) => {
    const data = await invokeTestIdentityAction({ action: 'create', targetRole });
    if (!data.sessionId || !data.testLink || !data.expiresAt) {
      throw new Error('Unexpected response from the test identity service.');
    }
    return data as { sessionId: string; testLink: string; expiresAt: string };
  };

  const closeTestIdentitySession = async (sessionId: string): Promise<void> => {
    await invokeTestIdentityAction({ action: 'close', sessionId });
  };

  // Backs OpenTestSessionsPanel below — a direct, RLS-scoped read of still-open test_sessions
  // rows (test_sessions_select_rls already limits this to the caller's own role), independent of
  // TestIdentityLauncher's own local modal state. See that panel's own comment for why this exists.
  const fetchOpenTestSessions = async () => {
    const { data, error } = await supabaseRaw
      .from('test_sessions')
      .select('id, requested_by, target_role, created_at, expires_at')
      .is('closed_at', null)
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data || []) as { id: string; requested_by: string; target_role: string; created_at: string; expires_at: string }[];
  };

  // In-app replacement for manually running scripts/provisionAuthUsers.ts / resendRecoveryLink.ts.
  // Same error-shaping pattern as invokeImpersonation above, against the separate
  // employee-invitation function.
  const handleSendInvitation = async (employeeId: string): Promise<SendInvitationResult> => {
    const { data, error } = await supabaseRaw.functions.invoke('employee-invitation', {
      body: { employeeId },
    });
    if (error) {
      const context = error.context;
      const status = context instanceof Response ? context.status : undefined;
      let detail: string | undefined;
      if (context instanceof Response) {
        try {
          const body: unknown = await context.clone().json();
          if (body && typeof body === 'object') {
            const value = (body as Record<string, unknown>).error ?? (body as Record<string, unknown>).message;
            if (typeof value === 'string') detail = value;
          }
        } catch { /* A gateway error may not have a JSON body. */ }
      }
      console.error('Employee invitation request failed:', {
        status, detail, errorName: error.name, errorMessage: error.message,
      });
      throw new Error(status
        ? `Invitation request failed (HTTP ${status}): ${detail || error.message}`
        : `Invitation request failed before an HTTP response: ${error.message}`);
    }
    if (!data?.actionLink || !data?.authId || typeof data?.wasNewAccount !== 'boolean') {
      throw new Error('Unexpected invitation response.');
    }
    return data as SendInvitationResult;
  };

  const handleConfirmEmployeePortalEntry = async (employeeId: string) => {
    if (!supabaseActive) throw new Error('Supabase is not configured; portal entry was not confirmed.');
    if (testHandoff || impersonationHandoff) {
      throw new Error('Portal entry cannot be confirmed from a testing or impersonation session.');
    }

    const { error } = await supabaseRaw.rpc('confirm_employee_portal_entry', { employee_id: employeeId });
    if (error) throw error;

    const { data, error: refreshError } = await supabaseRaw
      .from('users')
      .select('*')
      .eq('id', employeeId)
      .single();
    if (refreshError) throw refreshError;
    if (!data) throw new Error('Employee refresh returned no persisted row.');

    setUsers((prev) => prev.map((user) => (user.id === employeeId ? data as UserRecord : user)));
    showNotification('Employee portal entry marked Done.');
  };

  // Phase 4 (AI Orchestrator): one row's AI call shouldn't be able to hang the button forever —
  // races the real request against a timeout, same pattern as EmployeeAdminHub.tsx's own
  // withTimeout/ROW_TIMEOUT_MS (used there for CSV-import row writes). Not imported from there
  // since that helper isn't exported and this is a different component — a small local copy is
  // simpler than exporting a component-internal utility. 25s (vs. that one's 15s) since
  // CAMPAIGN_SUMMARY's ANALYZE stage can chain up to three provider attempts on fallback, each its
  // own network round trip, before the Edge Function itself gives up.
  const AI_SUMMARY_TIMEOUT_MS = 25000;
  // STRUCTURED_CLIENT_REPORT gets its own, longer budget: since taskRunner.ts's runRegistryTask
  // started retrying the STRUCTURE stage with the next provider on a content-validation failure
  // (not just a provider error) on top of maxOutputTokens: 8000 for that stage (vs. 1500-4000 for
  // every other AI task here) — a worst case of three full provider attempts, each generating up
  // to 8000 tokens of JSON, routinely exceeded the shared 25s budget and surfaced as a timeout
  // instead of a real result. Observed in production after that change shipped.
  const STRUCTURED_REPORT_TIMEOUT_MS = 60000;
  function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(message)), ms);
      promise.then(
        (value) => { clearTimeout(timer); resolve(value); },
        (err) => { clearTimeout(timer); reject(err); }
      );
    });
  }

  const safeAiErrorMessage = (value: unknown, fallback: string): string => {
    if (typeof value !== 'string') return fallback;
    const normalized = value.trim().replace(/\s+/g, ' ');
    if (!normalized || /(?:authorization|bearer|api[_ -]?key|secret|token|stack trace)/i.test(normalized)) {
      return fallback;
    }
    return normalized.slice(0, 300);
  };

  // Optional, additive-only AI enhancement (Phase 4) for ComparisonCard's rule-based narrative —
  // never called unless the employee presses "Generate AI Summary". Unlike invokeImpersonation/
  // handleSendInvitation above, this never throws to its caller: any failure (timeout, ai-router
  // ok:false, a malformed response) is caught here and returned as a safe structured failure so
  // the relevant report panel can keep it visible after the toast disappears.
  const handleGenerateCampaignSummary = async (
    payload: CampaignSummaryPayload
  ): Promise<CampaignSummaryGenerationResult> => {
    try {
      const { data, error } = await withTimeout(
        supabaseRaw.functions.invoke('ai-router', {
          body: { task: 'CAMPAIGN_SUMMARY', language: 'ar', detail: 'detailed', payload },
        }),
        AI_SUMMARY_TIMEOUT_MS,
        `AI summary timed out after ${AI_SUMMARY_TIMEOUT_MS / 1000}s.`
      );
      if (error) {
        const context = error.context;
        const status = context instanceof Response ? context.status : undefined;
        let detail: string | undefined;
        if (context instanceof Response) {
          try {
            const body: unknown = await context.clone().json();
            if (body && typeof body === 'object') {
              const value = (body as Record<string, unknown>).error ?? (body as Record<string, unknown>).message;
              if (typeof value === 'string') detail = value;
            }
          } catch { /* A gateway error may not have a JSON body. */ }
        }
        console.error('AI summary request failed:', { status, detail, errorName: error.name, errorMessage: error.message });
        throw new Error(status
          ? `AI summary request failed (HTTP ${status}). Please try again.`
          : 'Could not reach the AI summary service. Please try again.');
      }
      if (!data?.ok) {
        // A rate-limit or provider failure is an anticipated ai-router outcome, not a broken
        // request — ai-router's own message is already a plain, displayable string.
        throw new Error(safeAiErrorMessage(data?.message, 'AI summary is currently unavailable.'));
      }
      const result = data.result;
      if (
        !result || typeof result !== 'object'
        || typeof result.summary !== 'string'
        || !Array.isArray(result.by_service)
        || !Array.isArray(result.recommendations)
      ) {
        throw new Error('Unexpected AI summary response.');
      }
      return { ok: true, result } as CampaignSummaryGenerationResult;
    } catch (err: unknown) {
      console.error('CAMPAIGN_SUMMARY request failed:', err);
      const message = safeAiErrorMessage(
        err instanceof Error ? err.message : undefined,
        'AI summary unavailable — try again later.'
      );
      showNotification(message, 'info');
      return { ok: false, message };
    }
  };

  // Combined-scope item D: the unified multi-service report, reachable only by a client's own
  // assigned AM Agent (checked in ClientDashboard.tsx, not here — this handler trusts its caller
  // the same way handleGenerateCampaignSummary does). Same error-shaping/never-throws convention as
  // handleGenerateCampaignSummary above; the only difference is the task name and the response
  // shape it validates ({narrative, recommendations} instead of CAMPAIGN_SUMMARY's detailed shape).
  const handleGenerateUnifiedReport = async (
    payload: CampaignSummaryPayload
  ): Promise<UnifiedReportGenerationResult> => {
    try {
      const { data, error } = await withTimeout(
        supabaseRaw.functions.invoke('ai-router', {
          body: { task: 'UNIFIED_CLIENT_REPORT', language: 'ar', payload },
        }),
        AI_SUMMARY_TIMEOUT_MS,
        `Unified report timed out after ${AI_SUMMARY_TIMEOUT_MS / 1000}s.`
      );
      if (error) {
        const context = error.context;
        const status = context instanceof Response ? context.status : undefined;
        let detail: string | undefined;
        if (context instanceof Response) {
          try {
            const body: unknown = await context.clone().json();
            if (body && typeof body === 'object') {
              const value = (body as Record<string, unknown>).error ?? (body as Record<string, unknown>).message;
              if (typeof value === 'string') detail = value;
            }
          } catch { /* A gateway error may not have a JSON body. */ }
        }
        console.error('Unified report request failed:', { status, detail, errorName: error.name, errorMessage: error.message });
        throw new Error(status
          ? `Unified report request failed (HTTP ${status}). Please try again.`
          : 'Could not reach the unified report service. Please try again.');
      }
      if (!data?.ok) {
        throw new Error(safeAiErrorMessage(data?.message, 'Unified report is currently unavailable.'));
      }
      const result = data.result;
      if (!result || typeof result !== 'object' || typeof result.narrative !== 'string' || !Array.isArray(result.recommendations)) {
        throw new Error('Unexpected unified report response.');
      }
      return { ok: true, result } as UnifiedReportGenerationResult;
    } catch (err: unknown) {
      console.error('UNIFIED_CLIENT_REPORT request failed:', err);
      const message = safeAiErrorMessage(
        err instanceof Error ? err.message : undefined,
        'Unified report unavailable — try again later.'
      );
      showNotification(message, 'info');
      return { ok: false, message };
    }
  };

  // Report Workspace's "Group similar entries" action (WORK_ITEM_GROUP). Same never-throws/
  // timeout/sanitized-error convention as handleGenerateCampaignSummary above. Unlike that one,
  // this task's result is never prose to trust at face value — it's a clustering decision whose
  // one piece of "new" text per merged group (the count-bearing sentence) is already validated
  // server-side (taskRegistry.ts's validateWorkItemGroupOutput) against an independently-counted
  // group size before this ever sees it, so no further grounding check is needed here.
  const handleGroupWorkItems = async (
    items: { id: string; employee?: string; employeeKey?: string; text: string }[]
  ): Promise<WorkItemGroupGenerationResult> => {
    try {
      const { data, error } = await withTimeout(
        supabaseRaw.functions.invoke('ai-router', {
          body: { task: 'WORK_ITEM_GROUP', language: 'ar', payload: { items } },
        }),
        AI_SUMMARY_TIMEOUT_MS,
        `Grouping timed out after ${AI_SUMMARY_TIMEOUT_MS / 1000}s.`
      );
      if (error) {
        const context = error.context;
        const status = context instanceof Response ? context.status : undefined;
        console.error('WORK_ITEM_GROUP request failed:', { status, errorName: error.name, errorMessage: error.message });
        throw new Error(status
          ? `Grouping request failed (HTTP ${status}). Please try again.`
          : 'Could not reach the grouping service. Please try again.');
      }
      if (!data?.ok) {
        throw new Error(safeAiErrorMessage(data?.message, 'Grouping is currently unavailable.'));
      }
      const result = data.result;
      if (!result || typeof result !== 'object' || !Array.isArray(result.groups)) {
        throw new Error('Unexpected grouping response.');
      }
      return { ok: true, result } as WorkItemGroupGenerationResult;
    } catch (err: unknown) {
      console.error('WORK_ITEM_GROUP request failed:', err);
      const message = safeAiErrorMessage(
        err instanceof Error ? err.message : undefined,
        'Grouping unavailable — try again later.'
      );
      showNotification(message, 'info');
      return { ok: false, message };
    }
  };

  // Backs Report Workspace's "AI Summary" button (STRUCTURED_CLIENT_REPORT) as of 2026-11-07 —
  // both improves wording and restructures the report (Executive Summary/KPIs, thematic
  // sub-blocks, work-by-date, upcoming work) in one pass; its result is serialized to plain draft
  // text and set as the new draft (ReportDraftWorkspace.tsx's requestAiSummary), never called at
  // export time. Same never-throws/timeout/sanitized-error convention as handleGroupWorkItems
  // above; the only difference is the task name and the response shape it validates.
  const handleGenerateStructuredReport = async (payload: {
    client_name: string;
    period_label: string;
    sections: { heading: string; body: string }[];
  }): Promise<StructuredClientReportGenerationResult> => {
    try {
      const { data, error } = await withTimeout(
        supabaseRaw.functions.invoke('ai-router', {
          body: { task: 'STRUCTURED_CLIENT_REPORT', language: 'ar', payload },
        }),
        STRUCTURED_REPORT_TIMEOUT_MS,
        `Structured report timed out after ${STRUCTURED_REPORT_TIMEOUT_MS / 1000}s.`
      );
      if (error) {
        const context = error.context;
        const status = context instanceof Response ? context.status : undefined;
        console.error('STRUCTURED_CLIENT_REPORT request failed:', { status, errorName: error.name, errorMessage: error.message });
        throw new Error(status
          ? `Structured report request failed (HTTP ${status}). Please try again.`
          : 'Could not reach the structured report service. Please try again.');
      }
      if (!data?.ok) {
        throw new Error(safeAiErrorMessage(data?.message, 'Structured report is currently unavailable.'));
      }
      const result = data.result;
      if (
        !result || typeof result !== 'object'
        || typeof result.subtitle !== 'string'
        || !result.executive_summary || typeof result.executive_summary !== 'object'
        || typeof result.executive_summary.paragraph !== 'string'
        || !Array.isArray(result.executive_summary.kpis)
        || !Array.isArray(result.sections)
        || !Array.isArray(result.work_by_date)
        || !Array.isArray(result.upcoming_work)
      ) {
        throw new Error('Unexpected structured report response.');
      }
      return { ok: true, result } as StructuredClientReportGenerationResult;
    } catch (err: unknown) {
      console.error('STRUCTURED_CLIENT_REPORT request failed:', err);
      const message = safeAiErrorMessage(
        err instanceof Error ? err.message : undefined,
        'Structured report unavailable — try again later.'
      );
      showNotification(message, 'info');
      return { ok: false, message };
    }
  };

  const handleStartEmployeeTest = async (employee: UserRecord, account: TestAccountStatus) => {
    if (!canAccessTestingMode || !account.authId || !account.authEmail) throw new Error('Account is not ready.');
    const fresh = await invokeTestAccount('status', employee.id);
    if (fresh.status !== 'ready' || fresh.authId !== account.authId || fresh.authEmail !== account.authEmail) {
      throw new Error('Account status changed. Check it again before continuing.');
    }
    // This marker only controls the test banner. It contains no token or password.
    const handoff: TestHandoff = { employeeId: employee.id, authId: fresh.authId, email: fresh.authEmail };
    sessionStorage.setItem(TEST_SESSION_KEY, JSON.stringify(handoff));
    const { error } = await supabase.auth.signOut();
    if (error) {
      sessionStorage.removeItem(TEST_SESSION_KEY);
      throw new Error('Could not sign out of the admin session. No employee session was started.');
    }
    localStorage.removeItem('agency_auth_user_id');
    setTestHandoff(handoff);
    setAuthenticatedUser(null);
    setSupabaseSessionUser(null);
    setVerifiedTesterId(null);
    setIsTestingSelectorOpen(false);
    setUnauthorizedRoute(null);
    window.location.hash = '#login';
  };

  const handleExitEmployeeTest = async () => {
    if (!testHandoff || !authenticatedUser) return;
    const { error } = await supabase.auth.signOut();
    if (error) {
      showNotification('Could not sign out of the employee session. Please retry.', 'info');
      return;
    }
    sessionStorage.removeItem(TEST_SESSION_KEY);
    localStorage.removeItem('agency_auth_user_id');
    setTestHandoff(null);
    setVerifiedTestAuthId(null);
    setAuthenticatedUser(null);
    setSupabaseSessionUser(null);
    setUnauthorizedRoute(null);
    window.location.hash = '#login';
  };

  // TEMPORARY TRANSITION FEATURE — see the constants near the top of this file. Unlike Testing
  // Mode's start (which requires the admin to sign out and manually re-authenticate as the
  // employee on the normal login screen with a real password), verifyOtp establishes the
  // employee's session directly: there is no password step at all, and no intermediate
  // "signed out of everything" state — if the magic link fails to verify, the admin's own session
  // is simply left untouched.
  const handleStartImpersonation = async (employee: UserRecord) => {
    if (!canAccessImpersonation) throw new Error('Not authorized to impersonate employees.');
    const { sessionId, hashedToken, employeeAuthId, employeeEmail } = await invokeImpersonation(employee.id);
    const { error: otpError } = await supabase.auth.verifyOtp({ token_hash: hashedToken, type: 'magiclink' });
    if (otpError) {
      throw new Error(`Could not start the impersonation session: ${otpError.message}`);
    }
    // This marker only controls the impersonation banner. It contains no token.
    const handoff: ImpersonationHandoff = { employeeId: employee.id, authId: employeeAuthId, email: employeeEmail, sessionId };
    sessionStorage.setItem(IMPERSONATION_SESSION_KEY, JSON.stringify(handoff));
    setImpersonationHandoff(handoff);
    setIsImpersonationSelectorOpen(false);
    setUnauthorizedRoute(null);
    // onAuthStateChange's SIGNED_IN handler resolves authenticatedUser to the employee's own row
    // once the new session lands; jump straight to their default portal rather than leaving the
    // admin's last-viewed tab showing (which the employee's role may not even have access to).
    const roleMeta = getRoleInfo(employee.role);
    setActiveTab(roleMeta.defaultModule);
    window.location.hash = `#/portal/${roleMeta.portalSlug}/${roleMeta.defaultModule}`;
  };

  // TEMPORARY TRANSITION FEATURE — closes the impersonation_sessions audit row while still
  // authenticated AS the employee (the one moment this app's single Auth session can satisfy
  // impersonation_sessions_close_rls's employee_auth_id branch — see that migration's comment),
  // then signs out and returns to the login screen for the admin to sign back in with their own
  // real password, exactly like Testing Mode's own exit.
  const handleExitImpersonation = async () => {
    if (!impersonationHandoff || !authenticatedUser) return;
    try {
      await supabaseRaw.from('impersonation_sessions')
        .update({ ended_at: new Date().toISOString(), ended_reason: 'manual_exit' })
        .eq('id', impersonationHandoff.sessionId)
        .is('ended_at', null);
    } catch (err) {
      // Best-effort: the admin's own next login self-heals any row left open (see
      // handleLoginSuccess below) via impersonation_sessions_close_rls's admin_auth_id branch.
      console.warn('Could not close impersonation audit record:', err);
    }
    const { error } = await supabase.auth.signOut();
    if (error) {
      showNotification('Could not sign out of the impersonation session. Please retry.', 'info');
      return;
    }
    sessionStorage.removeItem(IMPERSONATION_SESSION_KEY);
    localStorage.removeItem('agency_auth_user_id');
    setImpersonationHandoff(null);
    setVerifiedImpersonationAuthId(null);
    setAuthenticatedUser(null);
    setSupabaseSessionUser(null);
    setUnauthorizedRoute(null);
    window.location.hash = '#login';
  };

  const handleLoginSuccess = (user: UserRecord) => {
    setVerifiedTesterId(null);
    setVerifiedImpersonatorId(null);
    setAuthenticatedUser(user);
    setSupabaseSessionUser(user);
    setUnauthorizedRoute(null);
    const roleMeta = getRoleInfo(user.role);
    setActiveTab(roleMeta.defaultModule);
    window.location.hash = `#/portal/${roleMeta.portalSlug}/${roleMeta.defaultModule}`;
    showNotification(`Welcome, ${user.name} (${roleMeta.portalTitleEn})`);
    // TEMPORARY TRANSITION FEATURE self-heal: impersonation has no auto-expiry, so a session left
    // open by a closed tab (Exit never clicked) would otherwise stay open forever. This admin's
    // own next real login is the one other moment impersonation_sessions_close_rls's identity
    // check can be satisfied (its admin_auth_id branch) — best-effort, never blocks login.
    if (EMPLOYEE_IMPERSONATION_ENABLED && canImpersonateEmployees(user.role) && isSupabaseConfigured()) {
      supabaseRaw.from('impersonation_sessions')
        .update({ ended_at: new Date().toISOString(), ended_reason: 'admin_override' })
        .eq('admin_user_id', user.id)
        .is('ended_at', null)
        .then(({ error }) => {
          if (error) console.warn('Could not self-heal stale impersonation sessions:', error);
        });
    }
  };

  // SetPasswordScreen's onComplete: supabase.auth.updateUser({ password })
  // already succeeded, so this is now a normal session — resolve it to the
  // matching employee row and finish login exactly like a real sign-in,
  // same as restoreSession()/onAuthStateChange do elsewhere in this file.
  const handlePasswordRecoveryComplete = async () => {
    // supabase.auth.updateUser({ password }) has already succeeded by the time SetPasswordScreen
    // calls this (see comment above) — setup is now genuinely confirmed complete, so this is the
    // one place that clears isRecoveryPendingRef, closing the window the presence/heartbeat effect
    // and the onAuthStateChange listener above both check before treating this session as live.
    isRecoveryPendingRef.current = false;
    setIsPasswordRecovery(false);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user) {
        // This lookup happens before the employee-shaped client-side session
        // has been established. Use the raw client so the legacy users proxy
        // cannot fall back to INITIAL_USERS and miss a real production user.
        const result = await resolveEmployeeForAuthUser(session.user.id);
        if (result.status === 'found') {
          handleLoginSuccess(result.user);
          return;
        }
        if (result.status === 'error') {
          // Couldn't confirm the employee row (network/timeout) right after a successful
          // password set. Signing out here would strand them needing the one-time recovery
          // link again, which may already be consumed — surface a retry instead.
          showNotification(
            'Password was set, but your account could not be loaded right now. Please reload the page.',
            'info'
          );
          return;
        }
        // status === 'not_found': falls through to the real sign-out below.
      }
    } catch (err) {
      console.warn('Post-recovery session lookup warning:', err);
    }
    // Couldn't resolve the matching employee row — sign out rather than
    // leaving them stuck on a blank/broken screen.
    await supabase.auth.signOut();
  };

  const handleLogout = async () => {
    sessionStorage.removeItem(TEST_SESSION_KEY);
    setTestHandoff(null);
    setVerifiedTestAuthId(null);
    setVerifiedTesterId(null);
    setIsTestingSelectorOpen(false);
    sessionStorage.removeItem(IMPERSONATION_SESSION_KEY);
    setImpersonationHandoff(null);
    setVerifiedImpersonationAuthId(null);
    setVerifiedImpersonatorId(null);
    setIsImpersonationSelectorOpen(false);
    try {
      if (isSupabaseConfigured()) {
        await supabase.auth.signOut();
      }
    } catch (err) {
      console.warn('Supabase logout error:', err);
    }
    try {
      localStorage.removeItem('agency_auth_user_id');
    } catch {}
    setAuthenticatedUser(null);
    setSupabaseSessionUser(null);
    setUnauthorizedRoute(null);
    window.location.hash = '#login';
    showNotification('Signed out successfully.');
  };

  const refreshAssignments = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    const { data, error } = await supabase.from('assignments').select('*');
    if (error) {
      console.error('Failed to refresh assignments from Supabase:', error);
      return;
    }

    setAssignments((data as AssignmentRecord[]) || []);
  }, []);

  // Lifted out of their old standalone-polling useEffects (notifications/activities/users were
  // each their own `setInterval(..., 20000)` running unconditionally for every open tab, all day —
  // confirmed the dominant driver of the 2026-11-14 Log Ingestion overage, since the request COUNT
  // scales with employees x hours open regardless of whether anything actually changed) so they can
  // be registered as entries in useConsolidatedRealtimeSync below instead: event-driven refresh on
  // a real change, with the shared channel's own poll only as a true fallback. chat_messages is
  // deliberately NOT included here — see that polling effect's own comment on the confirmed silent
  // Realtime delivery failure that made polling the considered choice there, not an oversight.
  // 2026-12-12: bounded to the 200 most recent rows (was unbounded — every employee's ENTIRE
  // notification history, re-fetched on every single `notifications` change company-wide, since
  // this table's realtime subscription has no onPayload/row filter — see useConsolidatedRealtimeSync
  // below). Confirmed as a major, compounding contributor to sustained near-100% CPU: this query's
  // cost grows forever with each employee's tenure, and it re-runs for every connected tab on every
  // notification insert anywhere in the company, which spikes hard exactly when many employees are
  // active at once (e.g. the start of the workday) generating bursts of task-status notifications.
  // Safe to bound: mergeNotificationsPreservingLocalReads already keeps any previously-loaded
  // notification that isn't in the latest batch (see its own definition above), so older,
  // already-seen notifications/unread state are never dropped from local state by this limit —
  // only how much gets re-fetched on each sync shrinks. Matches the identical, already-safe
  // .limit(50) pattern refreshActivities (just below) already uses for the same reason.
  const refreshNotifications = useCallback(async (): Promise<void> => {
    const userId = authenticatedUserRef.current?.id;
    if (!userId || !isSupabaseConfigured()) return;
    const { data, error } = await supabaseRaw
      .from('notifications')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(200);
    if (!error) {
      setNotifications((prev) => mergeNotificationsPreservingLocalReads(prev, (data as NotificationRecord[]) || []));
    }
  }, []);

  // Admin-only (executive/head_of_technical) — mirrors the old effect's own role gate. Safe to
  // leave this unconditionally in the shared channel's entries for every role: a non-admin's call
  // just no-ops instead of the effect never having existed for them, same end result.
  const refreshActivities = useCallback(async (): Promise<void> => {
    const role = authenticatedUserRef.current?.role;
    if (!role || !['executive', 'head_of_technical'].includes(role) || !isSupabaseConfigured()) return;
    const { data, error } = await supabaseRaw
      .from('activities')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50);
    if (!error) {
      setActivities((data as ActivityRecord[]) || []);
    }
  }, []);

  // 2026-12-12: lifted out of the chat poll effect below so useConsolidatedRealtimeSync's
  // poll-only fallback (when the shared channel itself isn't SUBSCRIBED) can also call it —
  // every entry there needs a `refresh`, onPayload included; see RealtimeSyncEntry's own
  // comment on why. Bounded to the 500 most recent messages for the same reason refreshNotifications
  // is bounded to 200 (see that function's own comment).
  const refreshChatMessages = useCallback(async (): Promise<void> => {
    const userId = authenticatedUserRef.current?.id;
    if (!userId || !isSupabaseConfigured()) return;
    const { data, error } = await supabaseRaw
      .from('chat_messages')
      .select('*')
      .or(`sender_id.eq.${userId},receiver_id.eq.${userId}`)
      .order('created_at', { ascending: false })
      .limit(500);
    if (!error) {
      setChatMessages(((data as ChatMessageRecord[]) || []).slice().reverse());
    }
  }, []);

  // 2026-12-12: chat_messages now rides the SAME single shared Realtime channel every other
  // screen uses (useConsolidatedRealtimeSync below), instead of having no live channel at all
  // (see the chat poll effect's own comment on why a dedicated chat channel was removed
  // previously: too many separate channels opening at once on login caused the reported hangs).
  // Reusing the one already-open shared channel adds zero new channels, so it doesn't reintroduce
  // that problem. Re-fetches just the one changed row through the caller's own RLS-scoped client
  // (not the payload's `new`/`old` directly) so a message this user isn't sender/receiver of is
  // naturally filtered out here exactly like chat_messages_select_rls already filters it
  // everywhere else, regardless of what the broadcast itself included.
  //
  // This is additive, not a replacement for the poll: the one confirmed past failure (a message
  // that silently never arrived in an already-open session — see the poll effect's own comment)
  // means the poll stays as a safety net. In the common case this makes chat feel instant; if a
  // live event is ever missed again, the existing poll (fast while the panel's open, slow
  // otherwise) still catches it within, at most, one poll interval.
  const applyChatMessageRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;

      if (payload.eventType === 'DELETE') {
        setChatMessages((prev) => (prev.some((m) => m.id === deletedId) ? prev.filter((m) => m.id !== deletedId) : prev));
        return;
      }

      const { data, error } = await supabaseRaw.from('chat_messages').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed chat message; falling back to a full refresh:', error);
        void refreshChatMessages();
        return;
      }

      setChatMessages((prev) => {
        const idx = prev.findIndex((m) => m.id === changedId);
        if (!data) {
          return idx === -1 ? prev : prev.filter((m) => m.id !== changedId);
        }
        const row = data as ChatMessageRecord;
        if (idx === -1) {
          // New message — insert in created_at order rather than a bare push, since a rapid
          // burst of events (or the occasional out-of-order delivery) could otherwise land
          // messages out of sequence.
          const next = [...prev, row];
          next.sort((a, b) => a.created_at.localeCompare(b.created_at));
          return next;
        }
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshChatMessages]
  );

  const refreshUsersTable = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;
    const { data, error } = await supabaseRaw.from('users').select('*');
    if (!error) {
      setUsers((data as UserRecord[]) || []);
    }
  }, []);

  // Root fix (2026-12-03), not just the debounce added earlier the same day: 'users' was the one
  // heavily-trafficked table in useConsolidatedRealtimeSync's list still wired to a full-table
  // `refresh` only, with no `onPayload`. Every employee's presence heartbeat (touch_last_seen,
  // every 3 min, unfiltered company-wide) was therefore making every OTHER connected client
  // re-fetch all of `users` just to pick up one row's last_seen_at. The debounce only reduces how
  // often that full refetch fires during a burst; this removes the full refetch itself, mirroring
  // applyTaskRealtimeChange/applyClientRealtimeChange above exactly: fetch just the one changed
  // row by id (or drop it locally on DELETE) instead of the whole table. refreshUsersTable above
  // is kept only as the poll-tick fallback for while the realtime channel isn't SUBSCRIBED.
  const applyUserRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;

      if (payload.eventType === 'DELETE') {
        setUsers((prev) => (prev.some((u) => u.id === deletedId) ? prev.filter((u) => u.id !== deletedId) : prev));
        return;
      }

      const { data, error } = await supabaseRaw.from('users').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed user; falling back to a full refresh:', error);
        void refreshUsersTable();
        return;
      }

      setUsers((prev) => {
        const idx = prev.findIndex((u) => u.id === changedId);
        if (!data) {
          return idx === -1 ? prev : prev.filter((u) => u.id !== changedId);
        }
        const row = data as UserRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshUsersTable]
  );

  // Real-time pilot (Task Board) — invalidate-then-refetch, same shape as refreshAssignments
  // above: the realtime effect below only ever calls this to re-run the exact same RLS-scoped
  // select() loadData() already uses, rather than trying to reconstruct tasks_visible_v2's own
  // role/assignment/team-lead visibility logic from a bare postgres_changes payload. Silent by
  // design — no notification toast — since this fires on someone else's change, not the caller's
  // own action.
  //
  // Must use supabaseRaw, not supabase: 'tasks' is one of the 4 table names
  // (users/clients/campaigns/tasks) the legacy `supabase` client-side RLS-emulation proxy
  // (src/lib/supabase.ts, createTasksRLSQueryBuilder) specially intercepts — its select() reads
  // from a disconnected in-memory demo array (inMemoryTasks, seeded once from INITIAL_TASKS),
  // never the real database. Every other refresh*() above falls through that proxy harmlessly for
  // tables it doesn't special-case, but this one was silently serving stale/fake data on every
  // realtime 'tasks' event (any task created/updated/deleted by anyone, company-wide) and
  // clobbering the correctly-loaded real state loadData() had just set — explaining reports of a
  // task showing up in its "New Task Assigned" notification (a real insert, via supabaseRaw) but
  // never appearing on the Task Board even after a hard refresh (loadData()'s correct initial
  // fetch gets overwritten again within moments by the next 'tasks' realtime event anywhere in the
  // company).
  const refreshTasks = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    // Paginated: tasks has already grown past Supabase's 1000-row-per-request default (a bare
    // .select('*') here silently dropped every row past that cutoff — see fetchAllRows's own
    // comment in supabase.ts). Newer tasks, being the ones most likely to land past row 1000, were
    // the ones most likely to silently vanish from the board.
    //
    // Windowed the same way loadData() below loads initially (every open task, plus closed tasks
    // whose completed_at is on/after closedTasksWindowStartRef.current) rather than every closed
    // task ever — this is the realtime/poll-fallback refresh path, so it must not silently widen
    // back out to the full table (and re-trigger task_visible_v2 over every historical closed
    // task) on every tick. Falls back to the default window if loadData() hasn't set the ref yet.
    const sinceIso = closedTasksWindowStartRef.current || isoDateDaysAgo(CLOSED_TASKS_DEFAULT_WINDOW_DAYS);
    const { data, error } = await fetchTasksWindowed<TaskRecord>(supabaseRaw, sinceIso);
    if (error) {
      console.error('Failed to refresh tasks from Supabase:', error);
      return;
    }

    setTasks(data || []);
  }, []);

  // On-demand backfill for CLOSED tasks only (see fetchTasksWindowed's own comment above and
  // CrossTeamTaskBoard's Closed-column date range control) — fetches exactly the
  // [fromIso, toIso] range requested and merges it into state rather than replacing it, so an
  // already-loaded open task or a previously-backfilled closed task is never dropped. Moves
  // closedTasksWindowStartRef back to fromIso when it's earlier than what's already covered, so a
  // later refreshTasks()/realtime poll keeps covering this range too instead of narrowing back.
  const ensureClosedTasksInRange = useCallback(async (fromIso: string, toIso: string): Promise<void> => {
    if (!isSupabaseConfigured()) return;
    const { data, error } = await fetchClosedTasksInRange<TaskRecord>(supabaseRaw, fromIso, toIso);
    if (error) {
      console.error('Failed to load closed tasks for the selected range:', error);
      return;
    }
    const fetched = data || [];
    setTasks((current) => {
      const byId = new Map(current.map((t) => [t.id, t]));
      for (const task of fetched) byId.set(task.id, task);
      return Array.from(byId.values());
    });
    if (!closedTasksWindowStartRef.current || fromIso < closedTasksWindowStartRef.current) {
      closedTasksWindowStartRef.current = fromIso;
    }
  }, []);

  // Second on-demand backfill for CLOSED tasks, scoped by ASSIGNEE instead of date: a few views
  // (EmployeeProfileModal's/CapacityManagement's drilldown "Delivered/Completed tasks" count)
  // read isTaskDone() — completed OR closed — for one specific employee's lifetime history, not
  // a recent window. Bounding that by a user instead of a date is safe regardless of how far back
  // it goes, since it's inherently small (one person's own closed tasks), unlike the whole
  // company's Closed column. Merges into the same `tasks` state as ensureClosedTasksInRange above
  // (never replaces it), so neither view needs its own separate copy of task data.
  const ensureClosedTasksForUser = useCallback(async (userId: string): Promise<void> => {
    if (!isSupabaseConfigured() || !userId) return;
    try {
      const [assigneeRowsRes, directRes] = await Promise.all([
        supabaseRaw.from('task_assignees').select('task_id').eq('user_id', userId),
        supabaseRaw.from('tasks').select('*').eq('status', 'closed').eq('assigned_to', userId),
      ]);
      if (assigneeRowsRes.error) throw assigneeRowsRes.error;
      if (directRes.error) throw directRes.error;

      const viaAssigneeTaskIds = (assigneeRowsRes.data || []).map((r: { task_id: string }) => r.task_id);
      let viaAssignee: TaskRecord[] = [];
      if (viaAssigneeTaskIds.length > 0) {
        const { data: viaAssigneeData, error: viaAssigneeErr } = await supabaseRaw
          .from('tasks')
          .select('*')
          .eq('status', 'closed')
          .in('id', viaAssigneeTaskIds);
        if (viaAssigneeErr) throw viaAssigneeErr;
        viaAssignee = (viaAssigneeData as TaskRecord[]) || [];
      }

      const fetched = [...((directRes.data as TaskRecord[]) || []), ...viaAssignee];
      if (fetched.length === 0) return;
      setTasks((current) => {
        const byId = new Map(current.map((t) => [t.id, t]));
        for (const task of fetched) byId.set(task.id, task);
        return Array.from(byId.values());
      });
    } catch (err) {
      console.error('Failed to backfill this employee\'s closed tasks from Supabase:', err);
    }
  }, []);

  // On-demand backfill for daily_logs: called by ReportsHub whenever it needs a date older than
  // dailyLogsWindowStartRef.current (today - RECENT_DATA_WINDOW_DAYS by default) — a custom report
  // period starting before the window, for instance. Only fetches the gap between the requested
  // date and the currently-loaded window (fetchRowsInRange with an exclusive-feeling upper bound:
  // addDaysIso-style '< currentWindowStart' isn't available here, so this uses the day immediately
  // before the current window start as the inclusive upper bound), then merges it in and moves the
  // window start back — so asking for an even-older date later only fetches the new, smaller gap,
  // never the same rows twice. A no-op once the whole table is already loaded (dailyLogsFullyLoadedRef).
  const ensureDailyLogsSince = useCallback(async (sinceIso: string): Promise<void> => {
    if (!isSupabaseConfigured() || dailyLogsFullyLoadedRef.current) return;
    if (!sinceIso || sinceIso >= dailyLogsWindowStartRef.current) return; // already covered

    const gapEnd = new Date(dailyLogsWindowStartRef.current);
    gapEnd.setDate(gapEnd.getDate() - 1);
    const gapEndIso = gapEnd.toISOString().slice(0, 10);

    const { data, error } = await fetchRowsInRange<DailyLogRecord>(
      supabase, 'daily_logs', 'date', sinceIso, gapEndIso
    );
    if (error) {
      console.error('Failed to backfill older daily logs from Supabase:', error);
      return;
    }
    setDailyLogs((current) => [...(data || []), ...current]);
    dailyLogsWindowStartRef.current = sinceIso;
  }, []);

  // Loads the rest of daily_logs once (for the Activity tab's explicit "all dates" toggle), then
  // flags it so a second toggle never re-fetches.
  const ensureAllDailyLogsLoaded = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured() || dailyLogsFullyLoadedRef.current) return;
    const { data, error } = await fetchAllRows<DailyLogRecord>(supabase, 'daily_logs');
    if (error) {
      console.error('Failed to load full daily log history from Supabase:', error);
      return;
    }
    setDailyLogs(data || []);
    dailyLogsFullyLoadedRef.current = true;
  }, []);

  // Same two helpers, for extra_notes — ReportsHub's Draft section pulls both dailyLogs and
  // extraNotes for the selected period, so a custom-period backfill needs both.
  const ensureExtraNotesSince = useCallback(async (sinceIso: string): Promise<void> => {
    if (!isSupabaseConfigured() || extraNotesFullyLoadedRef.current) return;
    if (!sinceIso || sinceIso >= extraNotesWindowStartRef.current) return;

    const gapEnd = new Date(extraNotesWindowStartRef.current);
    gapEnd.setDate(gapEnd.getDate() - 1);
    const gapEndIso = gapEnd.toISOString().slice(0, 10);

    const { data, error } = await fetchRowsInRange<ExtraNoteRecord>(
      supabase, 'extra_notes', 'date', sinceIso, gapEndIso
    );
    if (error) {
      console.error('Failed to backfill older extra notes from Supabase:', error);
      return;
    }
    setExtraNotes((current) => [...(data || []), ...current]);
    extraNotesWindowStartRef.current = sinceIso;
  }, []);

  // Same two helpers for reports — ReportsHub's custom-period picker needs this exactly like it
  // needs dailyLogs/extraNotes backfilled: a report whose period predates the loaded window.
  const ensureReportsSince = useCallback(async (sinceIso: string): Promise<void> => {
    if (!isSupabaseConfigured() || reportsFullyLoadedRef.current) return;
    if (!sinceIso || sinceIso >= reportsWindowStartRef.current) return;

    const gapEnd = new Date(reportsWindowStartRef.current);
    gapEnd.setDate(gapEnd.getDate() - 1);
    const gapEndIso = gapEnd.toISOString().slice(0, 10);

    const { data, error } = await fetchRowsInRange<ReportRecord>(
      supabase, 'reports', 'created_at', sinceIso, gapEndIso
    );
    if (error) {
      console.error('Failed to backfill older reports from Supabase:', error);
      return;
    }
    setReports((current) => {
      const byId = new Map(current.map((r) => [r.id, r]));
      for (const r of data || []) byId.set(r.id, r);
      return Array.from(byId.values());
    });
    reportsWindowStartRef.current = sinceIso;
  }, []);

  // Same pattern for client_comparisons — a report's comparison_id can point outside the loaded
  // window exactly when the report itself just got backfilled by ensureReportsSince above, so
  // ReportsHub needs both widened together.
  const ensureClientComparisonsSince = useCallback(async (sinceIso: string): Promise<void> => {
    if (!isSupabaseConfigured() || clientComparisonsFullyLoadedRef.current) return;
    if (!sinceIso || sinceIso >= clientComparisonsWindowStartRef.current) return;

    const gapEnd = new Date(clientComparisonsWindowStartRef.current);
    gapEnd.setDate(gapEnd.getDate() - 1);
    const gapEndIso = gapEnd.toISOString().slice(0, 10);

    const { data, error } = await fetchRowsInRange<ClientComparisonRecord>(
      supabase, 'client_comparisons', 'created_at', sinceIso, gapEndIso
    );
    if (error) {
      console.error('Failed to backfill older client comparisons from Supabase:', error);
      return;
    }
    setClientComparisons((current) => {
      const byId = new Map(current.map((c) => [c.id, c]));
      for (const c of data || []) byId.set(c.id, c);
      return Array.from(byId.values());
    });
    clientComparisonsWindowStartRef.current = sinceIso;
  }, []);

  // On-demand backfill for ONE task's comments/attachments — the task_id-keyed counterpart to the
  // date-keyed ensure*Since helpers above. loadData() only bulk-loads threads for tasks still open
  // (see its own comment); this fills in a single closed/archived task's thread the moment its
  // details are actually opened, instead of never loading it at all. A `.eq('task_id', ...)` select
  // is exactly the "already narrowed to a known small, bounded set" case fetchAllRows's own comment
  // says doesn't need pagination. Marks the id as loaded BEFORE the request resolves, so a double
  // click while the fetch is in flight can't fire it twice; merges by id rather than replacing
  // state outright, so it never clobbers a comment/attachment a live Realtime event already applied.
  const ensureTaskThreadLoaded = useCallback(async (taskId: string): Promise<void> => {
    if (!taskId || !isSupabaseConfigured() || loadedTaskThreadIdsRef.current.has(taskId)) return;
    loadedTaskThreadIdsRef.current.add(taskId);

    const [commentsResult, attachmentsResult] = await Promise.all([
      supabase.from('task_comments').select('*').eq('task_id', taskId),
      supabase.from('task_attachments').select('*').eq('task_id', taskId),
    ]);

    if (commentsResult.error) {
      console.error('Failed to load comments for task', taskId, commentsResult.error);
    } else if (commentsResult.data) {
      setTaskComments((prev) => {
        const existingIds = new Set(prev.map((c) => c.id));
        const fresh = (commentsResult.data as TaskCommentRecord[]).filter((c) => !existingIds.has(c.id));
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });
    }

    if (attachmentsResult.error) {
      console.error('Failed to load attachments for task', taskId, attachmentsResult.error);
    } else if (attachmentsResult.data) {
      setTaskAttachments((prev) => {
        const existingIds = new Set(prev.map((a) => a.id));
        const fresh = (attachmentsResult.data as TaskAttachmentRecord[]).filter((a) => !existingIds.has(a.id));
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });
    }
  }, []);

  // Same idea, batched for a bulk-delete preview over several selected tasks at once
  // (computeTaskDeletionPreview needs every selected task's real comment/attachment counts) — only
  // fetches the ids not already covered, in one round trip each for comments/attachments rather than
  // one ensureTaskThreadLoaded call per task.
  const ensureTaskThreadsLoaded = useCallback(async (taskIds: string[]): Promise<void> => {
    if (!isSupabaseConfigured()) return;
    const missingIds = taskIds.filter((id) => id && !loadedTaskThreadIdsRef.current.has(id));
    if (missingIds.length === 0) return;
    missingIds.forEach((id) => loadedTaskThreadIdsRef.current.add(id));

    const [commentsResult, attachmentsResult] = await Promise.all([
      supabase.from('task_comments').select('*').in('task_id', missingIds),
      supabase.from('task_attachments').select('*').in('task_id', missingIds),
    ]);

    if (commentsResult.error) {
      console.error('Failed to load comments for selected tasks:', commentsResult.error);
    } else if (commentsResult.data) {
      setTaskComments((prev) => {
        const existingIds = new Set(prev.map((c) => c.id));
        const fresh = (commentsResult.data as TaskCommentRecord[]).filter((c) => !existingIds.has(c.id));
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });
    }

    if (attachmentsResult.error) {
      console.error('Failed to load attachments for selected tasks:', attachmentsResult.error);
    } else if (attachmentsResult.data) {
      setTaskAttachments((prev) => {
        const existingIds = new Set(prev.map((a) => a.id));
        const fresh = (attachmentsResult.data as TaskAttachmentRecord[]).filter((a) => !existingIds.has(a.id));
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });
    }
  }, []);

  // Targeted Realtime handler for 'tasks' (2026-11-03 — owner's report: at ~1000+ tasks and a
  // growing headcount, refreshTasks() above re-running for EVERY company-wide task change, on
  // EVERY other connected session, had become the main cause of the whole app feeling slow for a
  // simple action like creating one task — a single-row change was refetching the full table
  // (paginated, 1000+ rows) through task_visible_v2's RLS function for everyone else at once.
  // This replaces that for the live channel path only (useConsolidatedRealtimeSync's onPayload —
  // the poll-only fallback still has no choice but to call refreshTasks() in full, since a poll
  // tick carries no row-level payload).
  //
  // Still goes through a real, RLS-scoped select() for the single changed id rather than trusting
  // payload.new directly — deliberately, not an oversight: the raw Realtime payload carries no
  // visibility information at all (it bypasses RLS to reach the client), so there's no way to
  // tell from the payload alone whether the current viewer is actually allowed to see this task.
  // Letting Postgres answer that for just one row is a tiny fraction of the cost of letting it
  // answer for all 1000+, which is the entire point of this change.
  const applyTaskRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;

      if (payload.eventType === 'DELETE') {
        setTasks((prev) => (prev.some((t) => t.id === deletedId) ? prev.filter((t) => t.id !== deletedId) : prev));
        return;
      }

      // Same proxy caveat as refreshTasks above: must be supabaseRaw, not supabase.
      const { data, error } = await supabaseRaw.from('tasks').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed task; falling back to a full refresh:', error);
        void refreshTasks();
        return;
      }

      setTasks((prev) => {
        const idx = prev.findIndex((t) => t.id === changedId);
        if (!data) {
          // RLS returned nothing for this id — most often an UPDATE that moved the task outside
          // this viewer's visibility (e.g. reassigned away from them), since a genuine delete was
          // already handled above. Either way, it must not linger in local state.
          return idx === -1 ? prev : prev.filter((t) => t.id !== changedId);
        }
        const row = data as TaskRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshTasks]
  );

  // Real-time batch 2 — same invalidate-then-refetch shape as refreshTasks/refreshAssignments
  // above, one per table that loadData() already fetches. See useConsolidatedRealtimeSync for why
  // these re-run the real select() instead of merging the postgres_changes payload directly.
  const refreshClients = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    const { data, error } = await supabaseRaw.from('clients').select(NON_SENSITIVE_CLIENT_COLUMNS);
    if (error) {
      console.error('Failed to refresh clients from Supabase:', error);
      // 2026-12-05: this used to fail silently (console.error + return), which is exactly
      // how a missing/renamed column in NON_SENSITIVE_CLIENT_COLUMNS (e.g. a migration not
      // yet run after a merge) manifests: every client-dependent screen quietly goes blank
      // with no visible error anywhere. Surface it like the initial loadData() fetch does.
      showNotification(`Failed to refresh clients from the server: ${error.message}`, 'info');
      return;
    }

    setClients(((data as ClientRecord[]) || []).map((client) => ({
      ...client, services: getClientServices(client),
    })));
  }, []);

  // Targeted Realtime handler for 'clients' (2026-11-03), 3rd table in the same rollout as
  // 'tasks' (PR #276) and 'task_assignees' (PR #277) — clients is read by nearly every module
  // (AM Queue, Client Dashboard, Campaigns, Service Briefs...) and changes often (status moves,
  // onboarding fields, the AM-assignment work from earlier this session), so it was paying the
  // same full-refetch-on-any-change cost. Mirrors applyTaskRealtimeChange's shape exactly — single
  // `id` primary key, same RLS-correctness reasoning (clients_select_rls decides per row, this
  // just asks it about one id instead of the whole table) — with one addition: refreshClients
  // itself derives `services` via getClientServices() after the fetch, so the merged row has to
  // go through that same derivation, not just the raw columns, to stay consistent with every
  // other client in state.
  const applyClientRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;

      if (payload.eventType === 'DELETE') {
        setClients((prev) => (prev.some((c) => c.id === deletedId) ? prev.filter((c) => c.id !== deletedId) : prev));
        return;
      }

      const { data, error } = await supabaseRaw
        .from('clients')
        .select(NON_SENSITIVE_CLIENT_COLUMNS)
        .eq('id', changedId)
        .maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed client; falling back to a full refresh:', error);
        void refreshClients();
        return;
      }

      setClients((prev) => {
        const idx = prev.findIndex((c) => c.id === changedId);
        if (!data) {
          return idx === -1 ? prev : prev.filter((c) => c.id !== changedId);
        }
        const clientRow = data as ClientRecord;
        const row: ClientRecord = { ...clientRow, services: getClientServices(clientRow) };
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshClients]
  );

  const refreshBriefs = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    const { data, error } = await supabase.from('briefs').select('*');
    if (error) {
      console.error('Failed to refresh briefs from Supabase:', error);
      return;
    }

    setBriefs((data as BriefRecord[]) || []);
  }, []);

  // Targeted Realtime handlers (2026-11-03) — the remaining single-`id`-PK, no-derived-field
  // tables in this rollout (after tasks/#276, task_assignees/#277, clients/#278,
  // task_comments/#279, task_attachments/#280). Each one is a near-exact copy of
  // applyTaskCommentRealtimeChange's shape: fetch the single changed row with the SAME client
  // (supabase vs supabaseRaw) its own refresh function already uses, merge it into local state by
  // `id`, remove on DELETE or on a null/RLS-filtered result, fall back to the full refresh on error.
  const applyBriefRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setBriefs((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabase.from('briefs').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed brief; falling back to a full refresh:', error);
        void refreshBriefs();
        return;
      }
      setBriefs((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as BriefRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshBriefs]
  );

  const refreshCampaigns = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    const { data, error } = await supabaseRaw.from('campaigns').select('*');
    if (error) {
      console.error('Failed to refresh campaigns from Supabase:', error);
      return;
    }

    setCampaigns((data as CampaignRecord[]) || []);
  }, []);

  const applyCampaignRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setCampaigns((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabaseRaw.from('campaigns').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed campaign; falling back to a full refresh:', error);
        void refreshCampaigns();
        return;
      }
      setCampaigns((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as CampaignRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshCampaigns]
  );

  // Poll-fallback path only (the live channel uses applyCapacityLogRealtimeChange's single-row
  // fast path instead — see RealtimeSyncEntry's onPayload). Windowed, same as the initial bootstrap
  // load above: a bare select('*') here would silently re-inflate capacityLogs back to the full
  // table every time the consolidated channel drops to its poll fallback (reconnects happen
  // routinely — network blips, laptop sleep/wake, a backgrounded tab regaining focus — so this
  // path runs far more often than "rarely").
  const refreshCapacityLogs = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    const { data, error } = await fetchRowsSince<CapacityLogRecord>(
      supabase, 'capacity_logs', 'date', capacityLogsWindowStartRef.current || isoDateDaysAgo(RECENT_DATA_WINDOW_DAYS)
    );
    if (error) {
      console.error('Failed to refresh capacity logs from Supabase:', error);
      return;
    }

    setCapacityLogs(data || []);
  }, []);

  const applyCapacityLogRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setCapacityLogs((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabase.from('capacity_logs').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed capacity log; falling back to a full refresh:', error);
        void refreshCapacityLogs();
        return;
      }
      setCapacityLogs((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as CapacityLogRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshCapacityLogs]
  );

  // Poll-fallback path only — same windowing reasoning as refreshCapacityLogs above. Respects
  // whatever window ReportsHub's on-demand backfill (ensureDailyLogsSince/ensureAllDailyLogsLoaded)
  // has already widened dailyLogsWindowStartRef/dailyLogsFullyLoadedRef to, instead of resetting
  // back to the default 60-day window and silently dropping an older period someone just backfilled.
  const refreshDailyLogs = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    if (dailyLogsFullyLoadedRef.current) {
      const { data, error } = await fetchAllRows<DailyLogRecord>(supabase, 'daily_logs');
      if (error) {
        console.error('Failed to refresh daily logs from Supabase:', error);
        return;
      }
      setDailyLogs(data || []);
      return;
    }

    const { data, error } = await fetchRowsSince<DailyLogRecord>(
      supabase, 'daily_logs', 'date', dailyLogsWindowStartRef.current || isoDateDaysAgo(RECENT_DATA_WINDOW_DAYS)
    );
    if (error) {
      console.error('Failed to refresh daily logs from Supabase:', error);
      return;
    }

    setDailyLogs(data || []);
  }, []);

  const applyDailyLogRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setDailyLogs((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabase.from('daily_logs').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed daily log; falling back to a full refresh:', error);
        void refreshDailyLogs();
        return;
      }
      setDailyLogs((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as DailyLogRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshDailyLogs]
  );

  // Poll-fallback path only — same windowing reasoning as refreshCapacityLogs/refreshDailyLogs
  // above, respecting whatever window ReportsHub's ensureExtraNotesSince backfill has widened
  // extraNotesWindowStartRef to.
  const refreshExtraNotes = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    const { data, error } = await fetchRowsSince<ExtraNoteRecord>(
      supabase, 'extra_notes', 'date', extraNotesWindowStartRef.current || isoDateDaysAgo(RECENT_DATA_WINDOW_DAYS)
    );
    if (error) {
      console.error('Failed to refresh extra notes from Supabase:', error);
      return;
    }

    setExtraNotes(data || []);
  }, []);

  const applyExtraNoteRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setExtraNotes((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabase.from('extra_notes').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed extra note; falling back to a full refresh:', error);
        void refreshExtraNotes();
        return;
      }
      setExtraNotes((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as ExtraNoteRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshExtraNotes]
  );

  // 2026-12-12: windowed — this used to be a bare select('*') over the whole table (then briefly
  // a flat 5,000-row cap), loaded in full on every login for every employee. `reports` is the
  // table at the center of the create_report_draft_v2 CPU incident, and production data already
  // confirmed a flat cap wasn't a real fix here — still a large, expensive fetch on every login
  // once a table is genuinely big, cap or no cap. This now follows the exact same windowed-load
  // pattern already proven for daily_logs/extra_notes/capacity_logs (fetchRowsSince, a
  // reportsWindowStartRef, and on-demand backfill via ensureReportsSince below for a period
  // outside the window — wired into ReportsHub's custom-period picker, same as
  // onEnsureDailyLogsSince/onEnsureExtraNotesSince). This is the realtime/poll-fallback refresh
  // path, so it must stay inside whatever window is already loaded, not silently widen back out to
  // the full table on every tick — see fetchTasksWindowed's own comment on the same point.
  const refreshReports = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;
    const sinceIso = reportsWindowStartRef.current || isoDateDaysAgo(RECENT_DATA_WINDOW_DAYS);
    const { data, error } = await fetchRowsSince<ReportRecord>(supabase, 'reports', 'created_at', sinceIso);
    if (error) {
      console.error('Failed to refresh reports from Supabase:', error);
      return;
    }

    setReports(data || []);
  }, []);

  const applyReportRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setReports((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabase.from('reports').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed report; falling back to a full refresh:', error);
        void refreshReports();
        return;
      }
      setReports((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as ReportRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshReports]
  );

  const refreshMeetings = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    const { data, error } = await supabase.from('meetings').select('*');
    if (error) {
      console.error('Failed to refresh meetings from Supabase:', error);
      return;
    }

    setMeetings((data as MeetingRecord[]) || []);
  }, []);

  const applyMeetingRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setMeetings((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabase.from('meetings').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed meeting; falling back to a full refresh:', error);
        void refreshMeetings();
        return;
      }
      setMeetings((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as MeetingRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshMeetings]
  );

  const refreshClientContracts = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    const { data, error } = await supabase.from('client_contracts').select('*');
    if (error) {
      console.error('Failed to refresh client contracts from Supabase:', error);
      return;
    }

    setClientContracts((data as ClientContractRecord[]) || []);
  }, []);

  const applyClientContractRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setClientContracts((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabase.from('client_contracts').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed client contract; falling back to a full refresh:', error);
        void refreshClientContracts();
        return;
      }
      setClientContracts((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as ClientContractRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshClientContracts]
  );

  // Real-time batch 3 — the remaining tables loadData() fetches that batch 2 left out (admin/
  // lookup tables, Reporting Engine's insight feeds, and task sub-records). Same shape as
  // batches 1/2.
  const refreshTaskTypes = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    const { data, error } = await supabase.from('task_types').select('*');
    if (error) {
      console.error('Failed to refresh task types from Supabase:', error);
      return;
    }

    setTaskTypes((data as TaskTypeRecord[]) || []);
  }, []);

  const applyTaskTypeRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setTaskTypes((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabase.from('task_types').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed task type; falling back to a full refresh:', error);
        void refreshTaskTypes();
        return;
      }
      setTaskTypes((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as TaskTypeRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshTaskTypes]
  );

  const refreshPlatforms = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    const { data, error } = await supabaseRaw.from('platforms').select('*');
    if (error) {
      console.error('Failed to refresh platforms from Supabase:', error);
      return;
    }

    setPlatforms((data as PlatformRecord[]) || []);
  }, []);

  const applyPlatformRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setPlatforms((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabaseRaw.from('platforms').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed platform; falling back to a full refresh:', error);
        void refreshPlatforms();
        return;
      }
      setPlatforms((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as PlatformRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshPlatforms]
  );

  // Scoped to loadedTaskThreadIdsRef (the still-open tasks loadData() bulk-loaded, plus anything
  // ensureTaskThreadLoaded/ensureTaskThreadsLoaded has since backfilled on demand) rather than an
  // unconditional full-table select — this is the poll-only fallback path (used only while the
  // shared Realtime channel isn't SUBSCRIBED), and re-running task_comments' per-row
  // task_visible_v2() RLS check against every comment the agency has ever written, on a timer, for
  // every connected session, was the other half of the confirmed Thu-Sat CPU driver (the other half
  // being loadData()'s own now-fixed unconditional fetch). An empty ref means nothing is loaded yet
  // (before loadData() finishes) — skip the request rather than sending `.in('task_id', [])`.
  const refreshTaskComments = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;
    const ids = Array.from(loadedTaskThreadIdsRef.current);
    if (ids.length === 0) {
      setTaskComments([]);
      return;
    }

    const { data, error } = await supabase.from('task_comments').select('*').in('task_id', ids);
    if (error) {
      console.error('Failed to refresh task comments from Supabase:', error);
      return;
    }

    setTaskComments((data as TaskCommentRecord[]) || []);
  }, []);

  // Targeted Realtime handler for 'task_comments' (2026-11-03), 4th table in the same rollout as
  // 'tasks' (#276), 'task_assignees' (#277) and 'clients' (#278) — heavily read by the Task
  // Details modal's comment thread, and every comment posted/edited/deleted by anyone was
  // refetching every comment on every task company-wide. Simplest case so far: single `id`
  // primary key, no derived fields to recompute (unlike clients' `services`) — a near-exact copy
  // of applyTaskRealtimeChange's shape. Uses `supabase` (not supabaseRaw), matching
  // refreshTaskComments above — task_comments isn't one of the 4 tables
  // (users/clients/campaigns/tasks) the legacy client-side proxy special-cases, so this is safe.
  const applyTaskCommentRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;

      if (payload.eventType === 'DELETE') {
        setTaskComments((prev) => (prev.some((c) => c.id === deletedId) ? prev.filter((c) => c.id !== deletedId) : prev));
        return;
      }

      const { data, error } = await supabase.from('task_comments').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed task comment; falling back to a full refresh:', error);
        void refreshTaskComments();
        return;
      }

      setTaskComments((prev) => {
        const idx = prev.findIndex((c) => c.id === changedId);
        if (!data) {
          return idx === -1 ? prev : prev.filter((c) => c.id !== changedId);
        }
        const row = data as TaskCommentRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshTaskComments]
  );

  // Same scoping change and reasoning as refreshTaskComments above, for task_attachments.
  const refreshTaskAttachments = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;
    const ids = Array.from(loadedTaskThreadIdsRef.current);
    if (ids.length === 0) {
      setTaskAttachments([]);
      return;
    }

    const { data, error } = await supabase.from('task_attachments').select('*').in('task_id', ids);
    if (error) {
      console.error('Failed to refresh task attachments from Supabase:', error);
      return;
    }

    setTaskAttachments((data as TaskAttachmentRecord[]) || []);
  }, []);

  // Targeted Realtime handler for 'task_attachments' (2026-11-03), 5th table in the same rollout
  // as 'tasks' (#276), 'task_assignees' (#277), 'clients' (#278) and 'task_comments' (#279).
  // Same simple shape as task_comments: single `id` PK, no derived fields.
  const applyTaskAttachmentRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;

      if (payload.eventType === 'DELETE') {
        setTaskAttachments((prev) => (prev.some((a) => a.id === deletedId) ? prev.filter((a) => a.id !== deletedId) : prev));
        return;
      }

      const { data, error } = await supabase.from('task_attachments').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed task attachment; falling back to a full refresh:', error);
        void refreshTaskAttachments();
        return;
      }

      setTaskAttachments((prev) => {
        const idx = prev.findIndex((a) => a.id === changedId);
        if (!data) {
          return idx === -1 ? prev : prev.filter((a) => a.id !== changedId);
        }
        const row = data as TaskAttachmentRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshTaskAttachments]
  );

  // Delivered-today events (see taskDeliveryEvents above). Re-read whenever the task list changes,
  // i.e. after this client's own status moves and after realtime/table refreshes of tasks.
  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    let cancelled = false;
    const since = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString();
    (async () => {
      const { data, error } = await supabaseRaw
        .from('task_events')
        .select('task_id, actor_id, old_value, new_value, created_at')
        .eq('event_type', 'status_changed')
        .eq('new_value', 'completed')
        .gte('created_at', since);
      if (cancelled) return;
      if (error) {
        console.error('Failed to load delivery events from Supabase:', error);
        return;
      }
      setTaskDeliveryEvents((data as DeliveryEventRow[]) || []);
    })();
    return () => { cancelled = true; };
  }, [tasks]);

  const refreshTaskAssignees = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    try {
      setTaskAssignees(await fetchTaskAssignees());
    } catch (err) {
      console.error('Failed to refresh task assignees from Supabase:', err);
    }
  }, []);

  // Targeted Realtime handler for 'task_assignees' (2026-11-03), same applyTaskRealtimeChange
  // pattern/reasoning as 'tasks' above, rolled out table-by-table — this is the second table
  // (task_assignees had already grown past 1000 rows too, see fetchTaskAssignees's own comment),
  // picked next because assignment changes are as frequent as task changes themselves and were
  // paying the exact same full-refetch cost on every reassignment, add, or remove.
  //
  // One real difference from 'tasks': task_assignees has no single `id` column — its primary key
  // is the composite (task_id, user_id) — so matching/merging has to compare both fields instead
  // of one. task_assignees_select_rls itself is a plain `exists (select 1 from tasks ...)` check
  // (not a SECURITY DEFINER function like task_visible_v2), but that subquery still runs under the
  // caller's own RLS context, so it still only returns a row when the caller can see the
  // underlying task via tasks_select_rls — the single-row select() below is just as RLS-correct as
  // refreshTaskAssignees's full fetch was.
  const applyTaskAssigneeRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const old = payload.old as { task_id?: string; user_id?: string } | null;
      const row = payload.new as { task_id?: string; user_id?: string } | null;
      const taskId = row?.task_id ?? old?.task_id;
      const userId = row?.user_id ?? old?.user_id;
      if (!taskId || !userId) return;
      const matches = (a: TaskAssigneeRecord) => a.task_id === taskId && a.user_id === userId;

      if (payload.eventType === 'DELETE') {
        setTaskAssignees((prev) => (prev.some(matches) ? prev.filter((a) => !matches(a)) : prev));
        return;
      }

      const { data, error } = await supabaseRaw
        .from('task_assignees')
        .select('*')
        .eq('task_id', taskId)
        .eq('user_id', userId)
        .maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed task assignee; falling back to a full refresh:', error);
        void refreshTaskAssignees();
        return;
      }

      setTaskAssignees((prev) => {
        const idx = prev.findIndex(matches);
        if (!data) {
          return idx === -1 ? prev : prev.filter((a) => !matches(a));
        }
        const next = prev.slice();
        const updated = data as TaskAssigneeRecord;
        if (idx === -1) next.push(updated);
        else next[idx] = updated;
        return next;
      });
    },
    [refreshTaskAssignees]
  );

  const refreshTaskPlatformLinks = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    try {
      setTaskPlatformLinks(await fetchTaskPlatformLinks());
    } catch (err) {
      console.error('Failed to refresh task platform links from Supabase:', err);
    }
  }, []);

  // task_platform_links has no `id` column — composite PK (task_id, platform_id), same situation
  // as task_assignees (#277). supabaseRaw matches fetchTaskPlatformLinks's own client choice.
  const applyTaskPlatformLinkRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const rowKey = (payload.new ?? payload.old) as { task_id?: string; platform_id?: string } | null;
      const taskId = rowKey?.task_id;
      const platformId = rowKey?.platform_id;
      if (!taskId || !platformId) return;
      const matches = (r: TaskPlatformLinkRecord) => r.task_id === taskId && r.platform_id === platformId;

      if (payload.eventType === 'DELETE') {
        setTaskPlatformLinks((prev) => (prev.some(matches) ? prev.filter((r) => !matches(r)) : prev));
        return;
      }

      const { data, error } = await supabaseRaw
        .from('task_platform_links')
        .select('*')
        .eq('task_id', taskId)
        .eq('platform_id', platformId)
        .maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed task platform link; falling back to a full refresh:', error);
        void refreshTaskPlatformLinks();
        return;
      }
      setTaskPlatformLinks((prev) => {
        const idx = prev.findIndex(matches);
        if (!data) return idx === -1 ? prev : prev.filter((r) => !matches(r));
        const row = data as TaskPlatformLinkRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshTaskPlatformLinks]
  );

  // 2026-12-12: windowed (replaced an earlier flat 5,000-row cap, dropped for the same reason as
  // reports/client_comparisons — see refreshReports's own comment). TREND_INSIGHTS_WINDOW_DAYS is
  // only the starting default; ensureSocialInsightsSince below is the REAL fix, wired into
  // DepartmentComparisonPanel's granularity picker so whichever period someone actually selects
  // loads that period's own data on demand — matching reports/client_comparisons above — rather
  // than leaning on a fixed margin to cover every case.
  const refreshSocialInsights = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;
    const sinceIso = socialInsightsWindowStartRef.current || isoDateDaysAgo(TREND_INSIGHTS_WINDOW_DAYS);
    const { data, error } = await fetchRowsSince<SocialInsightRecord>(supabase, 'social_insights', 'date', sinceIso);
    if (error) {
      console.error('Failed to refresh social insights from Supabase:', error);
      return;
    }

    setSocialInsights(data || []);
    socialInsightsWindowStartRef.current = sinceIso;
  }, []);

  // On-demand backfill for social_insights — the period-keyed counterpart to
  // ensureReportsSince/ensureClientComparisonsSince. DepartmentComparisonPanel calls this with
  // whichever period.range.start its granularity picker resolves to, so a 'yearly' pick (or any
  // future range further back than today's margin covers) loads exactly what it needs instead of
  // depending on TREND_INSIGHTS_WINDOW_DAYS alone.
  const ensureSocialInsightsSince = useCallback(async (sinceIso: string): Promise<void> => {
    if (!isSupabaseConfigured()) return;
    if (!sinceIso || sinceIso >= socialInsightsWindowStartRef.current) return;

    const gapEnd = new Date(socialInsightsWindowStartRef.current);
    gapEnd.setDate(gapEnd.getDate() - 1);
    const gapEndIso = gapEnd.toISOString().slice(0, 10);

    const { data, error } = await fetchRowsInRange<SocialInsightRecord>(
      supabase, 'social_insights', 'date', sinceIso, gapEndIso
    );
    if (error) {
      console.error('Failed to backfill older social insights from Supabase:', error);
      return;
    }
    setSocialInsights((current) => [...(data || []), ...current]);
    socialInsightsWindowStartRef.current = sinceIso;
  }, []);

  const applySocialInsightRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setSocialInsights((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabase.from('social_insights').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed social insight; falling back to a full refresh:', error);
        void refreshSocialInsights();
        return;
      }
      setSocialInsights((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as SocialInsightRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshSocialInsights]
  );

  // 2026-12-12: windowed, same reasoning as refreshSocialInsights above (ensureSeoInsightsSince
  // below is the real per-period fix). Windowed by week_start_date specifically (not created_at)
  // — aggregateSeoMetrics in reportingEngine.ts filters periodicRows by week_start_date, so that's
  // the column that must stay inside the window for the dashboard's aggregation to see complete
  // data for its period.
  const refreshSeoInsights = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;
    const sinceIso = seoInsightsWindowStartRef.current || isoDateDaysAgo(TREND_INSIGHTS_WINDOW_DAYS);
    const { data, error } = await fetchRowsSince<SeoInsightRecord>(supabase, 'seo_insights', 'week_start_date', sinceIso);
    if (error) {
      console.error('Failed to refresh SEO insights from Supabase:', error);
      return;
    }

    setSeoInsights(data || []);
    seoInsightsWindowStartRef.current = sinceIso;
  }, []);

  // On-demand backfill for seo_insights — same role as ensureSocialInsightsSince above, keyed by
  // week_start_date to match refreshSeoInsights.
  const ensureSeoInsightsSince = useCallback(async (sinceIso: string): Promise<void> => {
    if (!isSupabaseConfigured()) return;
    if (!sinceIso || sinceIso >= seoInsightsWindowStartRef.current) return;

    const gapEnd = new Date(seoInsightsWindowStartRef.current);
    gapEnd.setDate(gapEnd.getDate() - 1);
    const gapEndIso = gapEnd.toISOString().slice(0, 10);

    const { data, error } = await fetchRowsInRange<SeoInsightRecord>(
      supabase, 'seo_insights', 'week_start_date', sinceIso, gapEndIso
    );
    if (error) {
      console.error('Failed to backfill older SEO insights from Supabase:', error);
      return;
    }
    setSeoInsights((current) => [...(data || []), ...current]);
    seoInsightsWindowStartRef.current = sinceIso;
  }, []);

  const applySeoInsightRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setSeoInsights((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabase.from('seo_insights').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed SEO insight; falling back to a full refresh:', error);
        void refreshSeoInsights();
        return;
      }
      setSeoInsights((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as SeoInsightRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshSeoInsights]
  );

  // 2026-12-12: windowed, same reasoning/pattern as refreshReports above — replaced the flat
  // 5,000-row cap once production data showed it wasn't enough. ensureClientComparisonsSince
  // backfills a period outside the window, wired into ReportsHub alongside ensureReportsSince.
  const refreshClientComparisons = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;
    const sinceIso = clientComparisonsWindowStartRef.current || isoDateDaysAgo(RECENT_DATA_WINDOW_DAYS);
    const { data, error } = await fetchRowsSince<ClientComparisonRecord>(
      supabase, 'client_comparisons', 'created_at', sinceIso
    );
    if (error) {
      console.error('Failed to refresh client comparisons from Supabase:', error);
      return;
    }

    setClientComparisons(data || []);
  }, []);

  const applyClientComparisonRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setClientComparisons((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabase.from('client_comparisons').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed client comparison; falling back to a full refresh:', error);
        void refreshClientComparisons();
        return;
      }
      setClientComparisons((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as ClientComparisonRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshClientComparisons]
  );

  const refreshClientPortalUsers = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    const { data, error } = await supabase.from('client_portal_users').select('*');
    if (error) {
      console.error('Failed to refresh client portal users from Supabase:', error);
      return;
    }

    setClientPortalUsers((data as ClientPortalUserRecord[]) || []);
  }, []);

  const applyClientPortalUserRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setClientPortalUsers((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabase.from('client_portal_users').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed client portal user; falling back to a full refresh:', error);
        void refreshClientPortalUsers();
        return;
      }
      setClientPortalUsers((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as ClientPortalUserRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshClientPortalUsers]
  );

  // 2026-12-12: replaced the flat 5,000-row cap with the real fix — scoped to
  // loadedBriefThreadIdsRef (see its own comment), the same task_id-keyed convention as
  // refreshTaskComments/refreshTaskAttachments above, just keyed by brief_id instead. Every actual
  // consumer (BriefEditHistory via BriefRepositoryView.tsx/ServiceBriefsRoutingView.tsx,
  // DynamicBriefForm via ClientDashboard.tsx) already filters by one brief_id/client_id+
  // service_type at a time, never by a date range, so a flat cap was the wrong kind of limit here
  // from the start — brief_revisions has no date column every consumer agrees on the way reports/
  // client_comparisons/social_insights/seo_insights do. This is the poll-only fallback path (used
  // only while the shared Realtime channel isn't SUBSCRIBED); an empty ref means nothing is loaded
  // yet, same as loadedTaskThreadIdsRef before loadData() finishes.
  const refreshBriefRevisions = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;
    const ids = Array.from(loadedBriefThreadIdsRef.current);
    if (ids.length === 0) {
      setBriefRevisions([]);
      return;
    }

    const { data, error } = await supabase.from('brief_revisions').select('*').in('brief_id', ids);
    if (error) {
      console.error('Failed to refresh brief revisions from Supabase:', error);
      return;
    }

    setBriefRevisions((data as BriefRevisionRecord[]) || []);
  }, []);

  const applyBriefRevisionRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setBriefRevisions((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabase.from('brief_revisions').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed brief revision; falling back to a full refresh:', error);
        void refreshBriefRevisions();
        return;
      }
      setBriefRevisions((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as BriefRevisionRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshBriefRevisions]
  );

  const refreshBriefFieldSchemas = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    const { data, error } = await supabase.from('brief_field_schemas').select('*');
    if (error) {
      console.error('Failed to refresh brief field schemas from Supabase:', error);
      return;
    }

    setBriefFieldSchemaRows((data as BriefFieldSchemaRow[]) || []);
  }, []);

  const applyBriefFieldSchemaRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setBriefFieldSchemaRows((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabase.from('brief_field_schemas').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed brief field schema; falling back to a full refresh:', error);
        void refreshBriefFieldSchemas();
        return;
      }
      setBriefFieldSchemaRows((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as BriefFieldSchemaRow;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshBriefFieldSchemas]
  );

  // 2026-12-12: replaced the flat 5,000-row cap with the real fix — scoped to
  // loadedBriefThreadIdsRef, same reasoning as refreshBriefRevisions above (BriefAttachmentsPanel
  // itself already filters by one brief_id at a time via its own `attachments.filter(a =>
  // a.brief_id === briefId)`, so there was never a date range to window by here either).
  const refreshBriefAttachments = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;
    const ids = Array.from(loadedBriefThreadIdsRef.current);
    if (ids.length === 0) {
      setBriefAttachments([]);
      return;
    }

    const { data, error } = await supabase.from('brief_attachments').select('*').in('brief_id', ids);
    if (error) {
      console.error('Failed to refresh brief attachments from Supabase:', error);
      return;
    }

    setBriefAttachments((data as BriefAttachmentRecord[]) || []);
  }, []);

  const applyBriefAttachmentRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setBriefAttachments((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabase.from('brief_attachments').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed brief attachment; falling back to a full refresh:', error);
        void refreshBriefAttachments();
        return;
      }
      setBriefAttachments((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as BriefAttachmentRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshBriefAttachments]
  );

  // On-demand backfill for ONE brief's revisions/attachments — the brief_id-keyed counterpart to
  // ensureTaskThreadLoaded above, same shape and same reasoning: loadData() no longer bulk-loads
  // any brief_revisions/brief_attachments at login (there's no "still open" subset to preload the
  // way there is for tasks — every real consumer only ever looks at one brief at a time), so this
  // is the only way either table's rows ever reach local state. Wired into DynamicBriefForm (fires
  // whenever its existingBrief prop changes) and into BriefRepositoryView's row-expand action.
  // Marks the id as loaded BEFORE the request resolves, same double-click protection as
  // ensureTaskThreadLoaded; merges by id so it never clobbers a row a live Realtime event already
  // applied.
  const ensureBriefThreadLoaded = useCallback(async (briefId: string): Promise<void> => {
    if (!briefId || !isSupabaseConfigured() || loadedBriefThreadIdsRef.current.has(briefId)) return;
    loadedBriefThreadIdsRef.current.add(briefId);

    const [revisionsResult, attachmentsResult] = await Promise.all([
      supabase.from('brief_revisions').select('*').eq('brief_id', briefId),
      supabase.from('brief_attachments').select('*').eq('brief_id', briefId),
    ]);

    if (revisionsResult.error) {
      console.error('Failed to load revisions for brief', briefId, revisionsResult.error);
    } else if (revisionsResult.data) {
      setBriefRevisions((prev) => {
        const existingIds = new Set(prev.map((r) => r.id));
        const fresh = (revisionsResult.data as BriefRevisionRecord[]).filter((r) => !existingIds.has(r.id));
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });
    }

    if (attachmentsResult.error) {
      console.error('Failed to load attachments for brief', briefId, attachmentsResult.error);
    } else if (attachmentsResult.data) {
      setBriefAttachments((prev) => {
        const existingIds = new Set(prev.map((a) => a.id));
        const fresh = (attachmentsResult.data as BriefAttachmentRecord[]).filter((a) => !existingIds.has(a.id));
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });
    }
  }, []);

  const refreshDailyLogAttachments = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    // Paginated — grows with headcount * days logged, same proportional-growth reasoning already
    // applied to daily_logs itself and its sibling tables (see fetchAllRows's own comment).
    const { data, error } = await fetchAllRows<DailyLogAttachmentRecord>(supabase, 'daily_log_attachments');
    if (error) {
      console.error('Failed to refresh daily log attachments from Supabase:', error);
      return;
    }

    setDailyLogAttachments(data || []);
  }, []);

  const applyDailyLogAttachmentRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setDailyLogAttachments((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabase.from('daily_log_attachments').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed daily log attachment; falling back to a full refresh:', error);
        void refreshDailyLogAttachments();
        return;
      }
      setDailyLogAttachments((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as DailyLogAttachmentRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshDailyLogAttachments]
  );

  const refreshPlatformConnections = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) return;

    const { data, error } = await supabase.from('platform_connections').select('*');
    if (error) {
      console.error('Failed to refresh platform connections from Supabase:', error);
      return;
    }

    setPlatformConnections((data as PlatformConnectionRecord[]) || []);
  }, []);

  const applyPlatformConnectionRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setPlatformConnections((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabase.from('platform_connections').select('*').eq('id', changedId).maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed platform connection; falling back to a full refresh:', error);
        void refreshPlatformConnections();
        return;
      }
      setPlatformConnections((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        if (!data) return idx === -1 ? prev : prev.filter((r) => r.id !== changedId);
        const row = data as PlatformConnectionRecord;
        if (idx === -1) return [...prev, row];
        const next = prev.slice();
        next[idx] = row;
        return next;
      });
    },
    [refreshPlatformConnections]
  );

  const refreshClientLifecyclePeriods = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) {
      setClientLifecyclePeriods([]);
      return;
    }

    // One read-only query for every lifecycle row the current user may see. The table's SELECT
    // policy reuses public.clients visibility, so RLS — not frontend filtering — remains the
    // security boundary and no service-role credentials are involved.
    const { data, error } = await supabaseRaw
      .from('client_lifecycle_periods')
      .select('*')
      .order('started_on', { ascending: true });
    if (error) {
      console.error('Failed to refresh client lifecycle periods from Supabase:', error);
      return;
    }

    setClientLifecyclePeriods((data as ClientLifecyclePeriodRecord[]) || []);
  }, []);

  // client_lifecycle_periods keeps its array sorted by started_on ascending (refreshClientLifecyclePeriods
  // orders it server-side) — an inserted row is spliced back in at the right position rather than
  // just appended, so a realtime insert can't silently scramble the display order.
  const applyClientLifecyclePeriodRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setClientLifecyclePeriods((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabaseRaw
        .from('client_lifecycle_periods')
        .select('*')
        .eq('id', changedId)
        .maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed client lifecycle period; falling back to a full refresh:', error);
        void refreshClientLifecyclePeriods();
        return;
      }
      setClientLifecyclePeriods((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        const withoutRow = idx === -1 ? prev : prev.slice(0, idx).concat(prev.slice(idx + 1));
        if (!data) return withoutRow;
        const row = data as ClientLifecyclePeriodRecord;
        const insertAt = withoutRow.findIndex((r) => r.started_on > row.started_on);
        const next = withoutRow.slice();
        if (insertAt === -1) next.push(row);
        else next.splice(insertAt, 0, row);
        return next;
      });
    },
    [refreshClientLifecyclePeriods]
  );

  const refreshClientRenewalEvents = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) {
      setClientRenewalEvents([]);
      return;
    }

    // Same visibility model as client_lifecycle_periods: the table's SELECT policy reuses
    // public.clients visibility, so RLS is the security boundary, not frontend filtering.
    const { data, error } = await supabaseRaw
      .from('client_renewal_events')
      .select('*')
      .order('renewal_sequence', { ascending: true });
    if (error) {
      console.error('Failed to refresh client renewal events from Supabase:', error);
      return;
    }

    setClientRenewalEvents((data as ClientRenewalEventRecord[]) || []);
  }, []);

  // client_renewal_events keeps its array sorted by renewal_sequence ascending
  // (refreshClientRenewalEvents orders it server-side) — an inserted row is spliced back in at
  // the right position rather than just appended, so a realtime insert can't silently scramble
  // the renewal history's display order. Rows are otherwise immutable once inserted (only
  // confirm_client_renewal ever writes this table, and never updates an existing row), so in
  // practice this only ever handles INSERT.
  const applyClientRenewalEventRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setClientRenewalEvents((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabaseRaw
        .from('client_renewal_events')
        .select('*')
        .eq('id', changedId)
        .maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed client renewal event; falling back to a full refresh:', error);
        void refreshClientRenewalEvents();
        return;
      }
      setClientRenewalEvents((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        const withoutRow = idx === -1 ? prev : prev.slice(0, idx).concat(prev.slice(idx + 1));
        if (!data) return withoutRow;
        const row = data as ClientRenewalEventRecord;
        const insertAt = withoutRow.findIndex((r) => r.renewal_sequence > row.renewal_sequence);
        const next = withoutRow.slice();
        if (insertAt === -1) next.push(row);
        else next.splice(insertAt, 0, row);
        return next;
      });
    },
    [refreshClientRenewalEvents]
  );

  // client_upsell_events (2026-12-03) — the Upsell tab's own history, same shape as
  // client_renewal_events above: rows are immutable once inserted (only record_client_upsell ever
  // writes this table), so in practice this only ever handles INSERT. Sorted by created_at rather
  // than a sequence number — upsells have no sequence, just a timeline.
  const refreshClientUpsellEvents = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured()) {
      setClientUpsellEvents([]);
      return;
    }
    const { data, error } = await supabaseRaw
      .from('client_upsell_events')
      .select('*')
      .order('created_at', { ascending: true });
    if (error) {
      console.error('Failed to refresh client upsell events from Supabase:', error);
      return;
    }
    setClientUpsellEvents((data as ClientUpsellEventRecord[]) || []);
  }, []);

  const applyClientUpsellEventRealtimeChange = useCallback(
    async (payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Promise<void> => {
      if (!isSupabaseConfigured()) return;
      const deletedId = (payload.old as { id?: string } | null)?.id;
      const changedId = (payload.new as { id?: string } | null)?.id ?? deletedId;
      if (!changedId) return;
      if (payload.eventType === 'DELETE') {
        setClientUpsellEvents((prev) => (prev.some((r) => r.id === deletedId) ? prev.filter((r) => r.id !== deletedId) : prev));
        return;
      }
      const { data, error } = await supabaseRaw
        .from('client_upsell_events')
        .select('*')
        .eq('id', changedId)
        .maybeSingle();
      if (error) {
        console.error('Failed to fetch the changed client upsell event; falling back to a full refresh:', error);
        void refreshClientUpsellEvents();
        return;
      }
      setClientUpsellEvents((prev) => {
        const idx = prev.findIndex((r) => r.id === changedId);
        const withoutRow = idx === -1 ? prev : prev.slice(0, idx).concat(prev.slice(idx + 1));
        if (!data) return withoutRow;
        const row = data as ClientUpsellEventRecord;
        const insertAt = withoutRow.findIndex((r) => r.created_at > row.created_at);
        const next = withoutRow.slice();
        if (insertAt === -1) next.push(row);
        else next.splice(insertAt, 0, row);
        return next;
      });
    },
    [refreshClientUpsellEvents]
  );

  // Fetch initial data directly from Supabase (or fallback to initial state)
  //
  // Does NOT clear `clients` to [] before refetching (it used to) — that premature wipe
  // made every ClientDashboard/DynamicBriefForm consumer that does `clients.find(id) || null`
  // (ServiceBriefsRoutingView, AMQueue, SalesPortalView, CampaignManagementModule) briefly see
  // no match and unmount, discarding any unsaved brief-form input. `clients` now simply keeps
  // its last-known-good value until setClients() below replaces it with fresh data — a plain
  // replace, not a clear-then-refill. No UI depends on clients.length === 0 as a loading signal.
  // Fetches the custom-roles/departments foundation tables and registers them in the synchronous
  // in-memory cache (data/customRoles.ts) that getRoleInfo()/can()/the employee-visibility
  // mirrors/getOperationalTeams() all read. Deliberately its OWN function with its OWN effect
  // below (keyed on [authenticatedUser?.id] only) rather than folded into loadData() — loadData()
  // is also called directly by the Global Refresh button, completely independent of whether the
  // user's actual session changed, and resetting customRolesLoaded on every one of those clicks
  // would flash the "Loading your access permissions…" gate on a routine, unrelated action. This
  // function and its effect only ever run once per genuine login, logout, or impersonation
  // session swap.
  //
  // Gated on `authenticatedUser`, not just `configured`: this can also run once on mount, before
  // supabase.auth's session restoration (restoreSession()/onAuthStateChange, a separate effect)
  // has necessarily resolved. A fetch sent before the client has an attached session hits RLS as
  // anon, which for these tables returns an EMPTY ARRAY WITH NO ERROR, not a rejection —
  // registerCustomRoleData() would then "successfully" register an empty cache, wrongly marking
  // every custom role as nonexistent. authenticatedUser is only ever set after a real session is
  // confirmed (restoreSession/onAuthStateChange/handleLoginSuccess all resolve a session or a
  // verified dbUser row first), and this callback's own dependency on authenticatedUser?.id
  // guarantees it runs again — with a real session already attached — the moment that happens.
  //
  // On any failure, registerCustomRoleData() is simply never called — the cache stays in its
  // pre-load fail-closed state (every custom-role lookup resolves to "not found") — while
  // customRolesLoaded still flips to true so the loading gate below resolves.
  const loadCustomRolesAndDepartments = useCallback(async () => {
    // Reset on every run (one per login, logout, or impersonation session swap — see the
    // authenticatedUser?.id dependency below) so a stale "loaded" from a previous session never
    // survives into a new one; the gate in the render below only re-resolves once this run's own
    // fetch attempt finishes.
    setCustomRolesLoaded(false);
    const configured = isSupabaseConfigured();

    if (configured && authenticatedUser) {
      try {
        const [deptRes, roleRes, moduleRes, permRes, deptPermRes, deptTeamRes] = await Promise.all([
          supabase.from('departments').select('*'),
          supabase.from('custom_roles').select('*'),
          supabase.from('custom_role_modules').select('*'),
          supabase.from('custom_role_permissions').select('*'),
          supabase.from('department_permissions').select('*'),
          supabase.from('department_member_teams').select('*'),
        ]);
        const firstError =
          deptRes.error || roleRes.error || moduleRes.error || permRes.error || deptPermRes.error || deptTeamRes.error;
        if (firstError) {
          console.error('Failed to load custom roles/departments from Supabase:', firstError);
        } else {
          registerCustomRoleData(
            (deptRes.data as DepartmentRecord[]) || [],
            (roleRes.data as CustomRoleRecord[]) || [],
            (moduleRes.data as CustomRoleModuleRecord[]) || [],
            (permRes.data as CustomRolePermissionRecord[]) || [],
            (deptPermRes.data as DepartmentPermissionRecord[]) || [],
            (deptTeamRes.data as DepartmentMemberTeamRecord[]) || []
          );
        }
      } catch (err) {
        console.error('Error fetching custom roles/departments from Supabase:', err);
      } finally {
        setCustomRolesLoaded(true);
      }
    } else if (!configured) {
      // No Supabase configured (offline/demo mode) — there is no cache to load, so the gate
      // resolves immediately; custom roles simply stay unresolvable, same as the pre-load state.
      setCustomRolesLoaded(true);
    }
    // else: configured but not yet authenticated — leave customRolesLoaded false. Nothing reads
    // it while authenticatedUser is null (App.tsx returns the EmployeeLogin screen first), and
    // the next run of this effect (fired by authenticatedUser?.id changing once login completes)
    // performs the real, authenticated fetch above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticatedUser?.id]);

  useEffect(() => {
    loadCustomRolesAndDepartments();
  }, [loadCustomRolesAndDepartments]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setUsersLoadedFromSupabase(false);
    const configured = isSupabaseConfigured();
    setSupabaseActive(configured);

    // 1. Fetch employees directly from Postgres (bypassing the legacy client-side
    // users proxy in lib/supabase.ts — real RLS on public.users is the actual
    // security boundary, and that proxy's own fallback path can mask a real
    // Supabase error as a false success backed by mock data).
    try {
      if (authenticatedUser) {
        const { data: userData, error: userErr } = await supabaseRaw.from('users').select('*');
        if (userErr) {
          console.error('Failed to load employees from Supabase:', userErr);
          showNotification(`Failed to load employees from the server: ${userErr.message}`, 'info');
        } else {
          setUsers((userData as UserRecord[]) || []);
          setUsersLoadedFromSupabase(true);
        }
      } else {
        setUsers(INITIAL_USERS);
      }
    } catch (err: any) {
      console.error('Error fetching employees from Supabase:', err);
      showNotification(`Failed to load employees from the server: ${err?.message || 'Unknown error'}`, 'info');
    }

    if (configured) {
      // Every fetch below reads into its own, independent state slice and never depends on
      // another fetch's result (task_comments/task_attachments are the one exception — they need
      // activeTaskIds, computed from the tasks fetch, so they're grouped into the batch AFTER it).
      // They used to run as one `await` after another — ~29 sequential network round trips before
      // the screen had anything real on it on every single login or hard refresh.
      //
      // Restructured into small batches (up to 6 fetches each), run with Promise.all within a
      // batch and batches awaited one after another. Deliberately NOT one single Promise.all of
      // all ~29 at once: that would throw a burst of ~29 simultaneous connections at Postgres on
      // every single page load — exactly the kind of spike that caused earlier incidents this
      // project has already lived through (see useConsolidatedRealtimeSync's and
      // startVisibilityAwarePoll's own comments above for that history). Batching keeps peak
      // concurrent load per session small and bounded while still cutting end-to-end load time
      // roughly by the number of batches instead of the number of queries.
      //
      // runTask() keeps one fetch throwing from aborting its batch-mates — matching the single
      // outer try/catch this replaces, which only ever logged a warning and moved on.
      const runTask = async (label: string, fn: () => Promise<void>): Promise<void> => {
        try {
          await fn();
        } catch (err) {
          console.warn(`Supabase query error (${label}), relying on local cached state:`, err);
        }
      };

      const recentWindowStart = isoDateDaysAgo(RECENT_DATA_WINDOW_DAYS);
      let activeTaskIds: string[] = [];

      // Batch 1 — clients + the two per-client history reads, and briefs + their two side tables.
      await Promise.all([
        runTask('clients', async () => {
          const { data: clientData, error: clientErr } = await supabaseRaw
            .from('clients')
            .select(NON_SENSITIVE_CLIENT_COLUMNS);
          if (clientErr) {
            console.error('Failed to load clients from Supabase:', clientErr);
            showNotification(`Failed to load clients from the server: ${clientErr.message}`, 'info');
          } else {
            setClients(((clientData as ClientRecord[]) || []).map((client) => ({
              ...client, services: getClientServices(client),
            })));
          }
        }),
        // A single RLS-scoped read supplies lifecycle history for every visible client; this
        // intentionally avoids a per-client query loop.
        runTask('client lifecycle periods', refreshClientLifecyclePeriods),
        // Same pattern for renewal history (Client Dashboard's "Renewal History" section).
        runTask('client renewal events', refreshClientRenewalEvents),
        runTask('briefs', async () => {
          const { data: briefData, error: briefErr } = await supabase.from('briefs').select('*');
          if (briefErr) {
            console.error('Failed to load briefs from Supabase:', briefErr);
            showNotification(`Failed to load briefs from the server: ${briefErr.message}`, 'info');
          } else {
            setBriefs((briefData as BriefRecord[]) || []);
          }
        }),
        // 2026-12-12: no longer bulk-loaded here at all — see ensureBriefThreadLoaded's own
        // comment. Every real consumer looks at one brief at a time, so (unlike tasks, which do
        // have a meaningful "still open" subset worth preloading) there's nothing useful to
        // prefetch before any brief has actually been opened. loadedBriefThreadIdsRef starts
        // empty; ensureBriefThreadLoaded fills both this and brief_attachments the moment a brief
        // is actually viewed.
        runTask('brief revisions', async () => {
          setBriefRevisions([]);
        }),
        runTask('brief field schemas', async () => {
          const { data: briefFieldSchemaData, error: briefFieldSchemaErr } = await supabase
            .from('brief_field_schemas')
            .select('*');
          if (!briefFieldSchemaErr && briefFieldSchemaData) {
            setBriefFieldSchemaRows(briefFieldSchemaData as BriefFieldSchemaRow[]);
          }
        }),
      ]);

      // Batch 2 — contracts/renewals core tables.
      //
      // 2026-12-05 perf note: moved up from running dead last (after every Task Board batch
      // below) to right after Batch 1. AM Renewal (ClientRenewalsPage.tsx) reads none of the
      // Task Board state (tasks/task_assignees/task_platform_links/task comments/daily logs/
      // chat) — confirmed by grepping its props — yet because loadData() awaits each batch
      // strictly in sequence, this batch previously couldn't even START until the Task Board's
      // batches (now Batch 4a/4b/5 below) had fully finished, including the isolated 'tasks'
      // fetch and the task_assignees/task_platform_links pagination, each independently taking
      // several seconds per page (task_visible_v2() runs once per row on all three, and all
      // three are now large enough to paginate). Owner report (2026-12-05): AM Renewal still
      // "very slow" even after the Dec 4 batch-size fix (ab67eb3) resplit this batch's own size —
      // because the real wait wasn't this batch's size, it was its position. No change to what
      // any fetch below does, its batch-mates, or its concurrency — only when it runs.
      await Promise.all([
        runTask('client contracts', async () => {
          const { data: contractData, error: contractErr } = await supabase.from('client_contracts').select('*');
          if (!contractErr && contractData) {
            setClientContracts(contractData as ClientContractRecord[]);
          }
        }),
        // client_renewal_payments + renewal_employee_targets (Client Renewals page, 2026-11-18).
        // RLS already scopes both to what the caller can see, same convention as client_contracts.
        runTask('client renewal payments', async () => {
          const { data: renewalPaymentData, error: renewalPaymentErr } = await supabase
            .from('client_renewal_payments')
            .select('*');
          if (!renewalPaymentErr && renewalPaymentData) {
            setClientRenewalPayments(renewalPaymentData as ClientRenewalPaymentRecord[]);
          }
        }),
        // client_upsell_events (2026-12-03) — same RLS-scoped convention as client_renewal_payments.
        runTask('client upsell events', async () => {
          const { data: upsellEventData, error: upsellEventErr } = await supabase
            .from('client_upsell_events')
            .select('*');
          if (!upsellEventErr && upsellEventData) {
            setClientUpsellEvents(upsellEventData as ClientUpsellEventRecord[]);
          }
        }),
        runTask('renewal employee targets', async () => {
          const { data: renewalTargetData, error: renewalTargetErr } = await supabase
            .from('renewal_employee_targets')
            .select('*');
          if (!renewalTargetErr && renewalTargetData) {
            setRenewalEmployeeTargets(renewalTargetData as RenewalEmployeeTargetRecord[]);
          }
        }),
        // upsell_service_options (2026-12-03) — tiny catalog, RLS-scoped the same way as the
        // rest of this feature (upsell_service_options_select_rls).
        runTask('upsell service options', async () => {
          const { data: upsellOptionData, error: upsellOptionErr } = await supabase
            .from('upsell_service_options')
            .select('*');
          if (!upsellOptionErr && upsellOptionData) {
            setUpsellServiceOptions(upsellOptionData as UpsellServiceOption[]);
          }
        }),
      ]);

      // Batch 3 — remaining renewal/attachment/connection tables (split out of Batch 2, see its
      // comment above; moved up alongside it on 2026-12-05 for the same reason).
      await Promise.all([
        // service_team_sizes (2026-12-03) — RLS-scoped the same way as the Team Size column
        // itself (service_team_sizes_select_rls).
        runTask('service team sizes', async () => {
          const { data: teamSizeData, error: teamSizeErr } = await supabase
            .from('service_team_sizes')
            .select('*');
          if (!teamSizeErr && teamSizeData) {
            setServiceTeamSizes(teamSizeData as ServiceTeamSizeRecord[]);
          }
        }),
        // renewal_overall_targets (owner's 2026-12-02 request): the single team-wide target shown
        // next to "Achieved" on the Due/Achievements header bar, separate from the per-employee
        // breakdown above.
        runTask('renewal overall targets', async () => {
          const { data: renewalOverallTargetData, error: renewalOverallTargetErr } = await supabase
            .from('renewal_overall_targets')
            .select('*');
          if (!renewalOverallTargetErr && renewalOverallTargetData) {
            setRenewalOverallTargets(renewalOverallTargetData as RenewalOverallTargetRecord[]);
          }
        }),
        // brief_attachments — same 2026-12-12 change as brief_revisions above: RLS already scopes
        // this to whatever briefs the caller can see, but WHICH rows was never the issue — a
        // caller who can see many briefs over many years could still be looking at thousands of
        // attachment rows on every login, for a panel that only ever shows one brief's attachments
        // at a time. No longer bulk-loaded here; ensureBriefThreadLoaded fills this on demand.
        runTask('brief attachments', async () => {
          setBriefAttachments([]);
        }),
        // daily_log_attachments — paginated (fetchAllRows), same proportional-growth reasoning as
        // daily_logs itself (grows with headcount * days logged).
        runTask('daily log attachments', async () => {
          const { data: dailyLogAttachmentData, error: dailyLogAttachmentErr } = await fetchAllRows<DailyLogAttachmentRecord>(
            supabase,
            'daily_log_attachments'
          );
          if (!dailyLogAttachmentErr && dailyLogAttachmentData) {
            setDailyLogAttachments(dailyLogAttachmentData);
          }
        }),
        // platform_connections (Module 6 scaffolding: manual integration status tracker)
        runTask('platform connections', async () => {
          const { data: platformConnectionData, error: platformConnectionErr } = await supabase
            .from('platform_connections')
            .select('*');
          if (!platformConnectionErr && platformConnectionData) {
            setPlatformConnections(platformConnectionData as PlatformConnectionRecord[]);
          }
        }),
      ]);

      // Batch 4a — tasks, isolated and run alone (not inside any Promise.all with sibling
      // queries). This query is an OR-filtered, per-row-RLS-evaluated query
      // (task_visible_v2/task_visible_level run once per row) that was already the historically
      // expensive query in this codebase (see the Nov 26 incident), so it sits right at the edge
      // of the Postgres statement_timeout even running alone on this project's constrained compute
      // tier. Running it concurrently with 4 sibling queries (as a prior version of this batching
      // did) reliably pushed it over that timeout under CPU contention — confirmed as a 100%
      // reproducible regression. It must never again share a Promise.all with another query here.
      await runTask('tasks', async () => {
        // Paginated (same 1000-row-per-page reasoning as fetchAllRows), and windowed: every
        // OPEN task regardless of age (the live working set, never bounded by date) plus CLOSED
        // tasks only from the last CLOSED_TASKS_DEFAULT_WINDOW_DAYS days. 'closed' is the one
        // status that only accumulates — a task never leaves it — so the Closed column on the
        // Task Board was the one part of this table growing unbounded with every day the
        // company operates, independent of headcount, and task_visible_v2 runs once per row
        // returned. Older closed tasks are fetched on demand via ensureClosedTasksInRange
        // (CrossTeamTaskBoard's Closed-column date range control), never silently dropped.
        const closedTasksSinceIso = isoDateDaysAgo(CLOSED_TASKS_DEFAULT_WINDOW_DAYS);
        const { data: taskData, error: taskErr } = await fetchTasksWindowed<TaskRecord>(supabaseRaw, closedTasksSinceIso);
        if (taskErr) {
          console.error('Failed to load tasks from Supabase:', taskErr);
          showNotification(`Failed to load tasks from the server: ${taskErr.message}`, 'info');
        } else {
          setTasks(taskData || []);
          closedTasksWindowStartRef.current = closedTasksSinceIso;
        }
        activeTaskIds = (taskData || [])
          .filter((t) => t.status !== 'completed' && t.status !== 'closed')
          .map((t) => t.id);
        loadedTaskThreadIdsRef.current = new Set(activeTaskIds);
      });

      // Batch 4b — tasks' independent sibling tables (no shared compute pressure concern; small,
      // cheap lookups), run together after tasks has already completed on its own.
      await Promise.all([
        // Multi-assignee membership is independent from tasks.assigned_to. The latter remains a
        // compatibility mirror only; Create/Edit Task reads this table as the source of truth.
        runTask('task assignees', async () => {
          try {
            setTaskAssignees(await fetchTaskAssignees());
          } catch (taskAssigneeError) {
            console.error('Failed to load task assignees from Supabase:', taskAssigneeError);
            setTaskAssignees([]);
          }
        }),
        // Task-platform links — same posture as task_assignees above: source of truth for the
        // Create/Edit Task forms and the board's chips/filter, independent of any other column.
        runTask('task platform links', async () => {
          try {
            setTaskPlatformLinks(await fetchTaskPlatformLinks());
          } catch (taskPlatformLinkError) {
            console.error('Failed to load task platform links from Supabase:', taskPlatformLinkError);
            setTaskPlatformLinks([]);
          }
        }),
        // Task types (all rows, including inactive — an existing task may still reference a
        // deactivated type and needs it resolvable for display/editing)
        runTask('task types', async () => {
          const { data: taskTypeData, error: taskTypeErr } = await supabase.from('task_types').select('*');
          if (!taskTypeErr && taskTypeData) {
            setTaskTypes(taskTypeData as TaskTypeRecord[]);
          }
        }),
        // Platforms (all rows, including inactive — same reasoning as task types above)
        runTask('platforms', async () => {
          const { data: platformData, error: platformErr } = await supabaseRaw.from('platforms').select('*');
          if (!platformErr && platformData) {
            setPlatforms(platformData as PlatformRecord[]);
          }
        }),
      ]);

      // Batch 5 — task comments/attachments (depend on batch 4a's activeTaskIds) + more
      // independent tables.
      await Promise.all([
        runTask('task comments/attachments', async () => {
          // Windowed-load-plus-on-demand-backfill (see loadedTaskThreadIdsRef's own comment),
          // keyed by task_id rather than a date column: only bulk-load threads for tasks still
          // open (not completed/closed), the overwhelming majority of real comment/attachment
          // activity. task_comments/task_attachments' RLS select policy runs task_visible_v2()
          // once per row (20261104100000_task_visibility_cutover.sql), so an unconditional
          // full-table select here ran that check against every comment/attachment the agency has
          // EVER written, on every single login, by every employee — confirmed (via the Supabase
          // Infrastructure page showing sustained 100% CPU on the Micro compute, recurring every
          // Thu-Sat peak-usage window) as the main driver of that saturation. A closed/archived
          // task's thread is backfilled on demand by ensureTaskThreadLoaded the moment its details
          // are actually opened, instead of being loaded here regardless of whether anyone looks.
          if (activeTaskIds.length > 0) {
            const { data: taskCommentData, error: taskCommentErr } = await supabase
              .from('task_comments')
              .select('*')
              .in('task_id', activeTaskIds);
            if (!taskCommentErr && taskCommentData) {
              setTaskComments(taskCommentData as TaskCommentRecord[]);
            }

            const { data: taskAttachmentData, error: taskAttachmentErr } = await supabase
              .from('task_attachments')
              .select('*')
              .in('task_id', activeTaskIds);
            if (!taskAttachmentErr && taskAttachmentData) {
              setTaskAttachments(taskAttachmentData as TaskAttachmentRecord[]);
            }
          } else {
            setTaskComments([]);
            setTaskAttachments([]);
          }
        }),
        // Capacity_logs — windowed to the last RECENT_DATA_WINDOW_DAYS (see that constant's
        // comment above): every current consumer (CapacityManagement, etc.) only ever shows
        // recent/current capacity, never a custom historical range.
        runTask('capacity logs', async () => {
          const { data: capData, error: capErr } = await fetchRowsSince<CapacityLogRecord>(
            supabase, 'capacity_logs', 'date', recentWindowStart
          );
          if (capErr) {
            console.error('Failed to load capacity logs from Supabase:', capErr);
            showNotification(`Failed to load capacity logs from the server: ${capErr.message}`, 'info');
          } else {
            setCapacityLogs(capData || []);
            capacityLogsWindowStartRef.current = recentWindowStart;
          }
        }),
        // Daily_logs — same windowed load. ReportsHub backfills whatever falls outside this
        // window on demand (ensureDailyLogsSince/ensureAllDailyLogsLoaded below) when a report's
        // period or the Activity tab's "all dates" toggle actually needs it.
        runTask('daily logs', async () => {
          const { data: logData, error: logErr } = await fetchRowsSince<DailyLogRecord>(
            supabase, 'daily_logs', 'date', recentWindowStart
          );
          if (logErr) {
            console.error('Failed to load daily logs from Supabase:', logErr);
            showNotification(`Failed to load daily logs from the server: ${logErr.message}`, 'info');
          } else {
            setDailyLogs(logData || []);
            dailyLogsWindowStartRef.current = recentWindowStart;
          }
        }),
        // Extra_notes — same windowed load, same ReportsHub backfill-on-demand treatment.
        runTask('extra notes', async () => {
          const { data: noteData, error: noteErr } = await fetchRowsSince<ExtraNoteRecord>(
            supabase, 'extra_notes', 'date', recentWindowStart
          );
          if (noteErr) {
            console.error('Failed to load extra notes from Supabase:', noteErr);
            showNotification(`Failed to load extra notes from the server: ${noteErr.message}`, 'info');
          } else {
            setExtraNotes(noteData || []);
            extraNotesWindowStartRef.current = recentWindowStart;
          }
        }),
        // Campaigns directly from Postgres (bypassing the legacy client-side campaigns proxy in
        // lib/supabase.ts, same reasoning as the users fetch above — that proxy's select path
        // reads from an in-memory array seeded once from INITIAL_CAMPAIGNS and never synced with
        // the real table, so it could never reflect a real, empty campaigns table).
        runTask('campaigns', async () => {
          const { data: campaignData, error: campaignErr } = await supabaseRaw.from('campaigns').select('*');
          if (campaignErr) {
            console.error('Failed to load campaigns from Supabase:', campaignErr);
            showNotification(`Failed to load campaigns from the server: ${campaignErr.message}`, 'info');
          } else {
            setCampaigns((campaignData as CampaignRecord[]) || []);
          }
        }),
        // Assignments (service specialist delegation records)
        runTask('assignments', refreshAssignments),
      ]);

      // Batch 6 — Reporting Engine feeds + portal/meeting tables.
      const trendInsightsWindowStart = isoDateDaysAgo(TREND_INSIGHTS_WINDOW_DAYS);
      await Promise.all([
        // 2026-12-12: windowed — see refreshSocialInsights's own comment (TREND_INSIGHTS_WINDOW_DAYS).
        // ensureSocialInsightsSince (wired into DepartmentComparisonPanel) backfills on demand.
        runTask('social insights', async () => {
          const { data: socialInsightData, error: socialInsightErr } = await fetchRowsSince<SocialInsightRecord>(
            supabase, 'social_insights', 'date', trendInsightsWindowStart
          );
          if (!socialInsightErr && socialInsightData) {
            setSocialInsights(socialInsightData);
            socialInsightsWindowStartRef.current = trendInsightsWindowStart;
          }
        }),
        // Windowed by week_start_date — see refreshSeoInsights's own comment. ensureSeoInsightsSince
        // backfills on demand.
        runTask('seo insights', async () => {
          const { data: seoInsightData, error: seoInsightErr } = await fetchRowsSince<SeoInsightRecord>(
            supabase, 'seo_insights', 'week_start_date', trendInsightsWindowStart
          );
          if (!seoInsightErr && seoInsightData) {
            setSeoInsights(seoInsightData);
            seoInsightsWindowStartRef.current = trendInsightsWindowStart;
          }
        }),
        // 2026-12-12: windowed (replaced the flat 5,000-row cap) — see refreshReports's own
        // comment. ReportsHub backfills older periods on demand via ensureReportsSince.
        runTask('reports', async () => {
          const { data: reportData, error: reportErr } = await fetchRowsSince<ReportRecord>(
            supabase, 'reports', 'created_at', recentWindowStart
          );
          if (!reportErr && reportData) {
            setReports(reportData);
            reportsWindowStartRef.current = recentWindowStart;
          }
        }),
        // Same windowed treatment for client_comparisons — see refreshClientComparisons's own
        // comment. ensureClientComparisonsSince backfills alongside ensureReportsSince.
        runTask('client comparisons', async () => {
          const { data: comparisonData, error: comparisonErr } = await fetchRowsSince<ClientComparisonRecord>(
            supabase, 'client_comparisons', 'created_at', recentWindowStart
          );
          if (!comparisonErr && comparisonData) {
            setClientComparisons(comparisonData);
            clientComparisonsWindowStartRef.current = recentWindowStart;
          }
        }),
        runTask('client portal users', async () => {
          const { data: portalUserData, error: portalUserErr } = await supabase
            .from('client_portal_users')
            .select('*');
          if (!portalUserErr && portalUserData) {
            setClientPortalUsers(portalUserData as ClientPortalUserRecord[]);
          }
        }),
        runTask('meetings', async () => {
          const { data: meetingData, error: meetingErr } = await supabase.from('meetings').select('*');
          if (!meetingErr && meetingData) {
            setMeetings(meetingData as MeetingRecord[]);
          }
        }),
      ]);
    }
    setLoading(false);
    // authenticatedUser?.id (not the whole object) — loadData's body only ever checks
    // `if (authenticatedUser)` truthy, so the only thing that should make it refetch is an
    // actual login/logout/user-switch. Depending on the full object made it refetch (and, via
    // the now-removed setClients([]) above, briefly unmount any open brief form) on every
    // SIGNED_IN/TOKEN_REFRESHED re-notification Supabase's own client fires on tab refocus,
    // even for the same already-logged-in person — see the effect below that calls loadData().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticatedUser?.id, refreshAssignments, refreshClientLifecyclePeriods]);

  // chat_messages, chat_directory, and notifications load independently of loadData's big
  // sequential fetch batch above — deliberately not awaited inside it. That batch runs ~20
  // fetches one after another in a single try block, so if any one of them hangs or throws at
  // the network layer (rather than resolving with a clean {error}), everything sequenced after
  // it never runs — chat/notification data would then silently depend on its position in an
  // entirely unrelated fetch list. Firing these as their own effect means they load — and the
  // poll/Realtime effects below have something to refresh — regardless of what happens in that
  // other batch. notifications was never wired to real Postgres before this (it had neither a
  // fetch nor real mark-as-read) — this is that missing piece, matching the pattern chat got.
  useEffect(() => {
    const userId = authenticatedUser?.id;
    if (!userId || !supabaseActive) return;
    let cancelled = false;

    (async () => {
      try {
        // supabaseRaw, not the wrapped client — chat_messages isn't one of the 4 tables the
        // legacy proxy wraps, but every real-data table access goes through the same explicit,
        // unambiguous client. Sets state even on an empty result (no ">0" guard, unlike most of
        // loadData's fetches) since chat has no demo seed data to protect — a real employee
        // with zero messages should see zero, not a stale local echo.
        //
        // 2026-12-12: bounded to the 500 most recent messages (was unbounded — a user's entire
        // all-time chat history across every conversation, on every mount AND on every poll tick
        // below, every 20s, for every logged-in employee all day — the same unbounded-growth
        // pattern found and fixed in refreshNotifications, but worse here since this one is an
        // unconditional poll, not event-gated). Descending + limit, then reversed in JS, since an
        // ascending-order LIMIT would keep the OLDEST messages instead of the most recent ones.
        const { data: chatData, error: chatErr } = await supabaseRaw
          .from('chat_messages')
          .select('*')
          .or(`sender_id.eq.${userId},receiver_id.eq.${userId}`)
          .order('created_at', { ascending: false })
          .limit(500);
        if (!cancelled && !chatErr && chatData) {
          setChatMessages((chatData as ChatMessageRecord[]).slice().reverse());
        }
      } catch (err) {
        console.warn('Failed to load chat_messages:', err);
      }
    })();

    (async () => {
      try {
        const { data: clearData, error: clearErr } = await supabaseRaw
          .from('chat_conversation_clears')
          .select('*')
          .eq('user_id', userId);
        if (!cancelled && !clearErr && clearData) {
          setChatConversationClears(clearData as ChatConversationClearRecord[]);
        }
      } catch (err) {
        console.warn('Failed to load chat conversation clears:', err);
      }
    })();

    (async () => {
      try {
        // Org-wide chat directory (id/name/role only) via the chat_directory() RPC —
        // deliberately bypasses users_select_rls's employee_visible() scoping, since messaging
        // has no role/team restriction. Real-world testing (Toqa/Shahd) confirmed MiniChat's
        // colleague list was silently narrowed to whatever `users` itself was scoped to; this
        // RPC is the fix, not a change to `users` or employee_visible().
        const { data: directoryData, error: directoryErr } = await supabaseRaw.rpc('chat_directory');
        if (!cancelled && !directoryErr && directoryData) {
          setChatDirectory(directoryData as ChatDirectoryEntry[]);
        }
      } catch (err) {
        console.warn('Failed to load chat_directory:', err);
      }
    })();

    (async () => {
      try {
        // Org-wide task-assignee directory (id/name/role/team) via the task_directory() RPC —
        // same reasoning as chat_directory above: a cross-team task's assigned_to id must
        // resolve to a real name even when the assignee falls outside the viewer's own
        // employee_visible()-scoped `users` array.
        const { data: taskDirectoryData, error: taskDirectoryErr } = await supabaseRaw.rpc('task_directory');
        if (!cancelled && !taskDirectoryErr && taskDirectoryData) {
          setTaskDirectory(taskDirectoryData as TaskDirectoryEntry[]);
        }
      } catch (err) {
        console.warn('Failed to load task_directory:', err);
      }
    })();

    (async () => {
      try {
        // supabaseRaw — notifications isn't one of the 4 tables the legacy proxy wraps either.
        // Newest-first, matching the order the demo seed data was already constructed in (and
        // what a notification dropdown should show). Sets state even on an empty result, same
        // reasoning as chat_messages above.
        const { data: notificationData, error: notificationErr } = await supabaseRaw
          .from('notifications')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false });
        if (!cancelled && !notificationErr && notificationData) {
          setNotifications((prev) =>
            mergeNotificationsPreservingLocalReads(prev, notificationData as NotificationRecord[])
          );
        }
      } catch (err) {
        console.warn('Failed to load notifications:', err);
      }
    })();

    (async () => {
      // Live Activity Feed is an admin-oriented, system-wide overview — gated to the same roles
      // the button itself is gated to (App.tsx's own Live Activity Feed buttons, desktop and
      // mobile). This fetch has always been role-unrestricted (RLS alone used to make it a no-op
      // for everyone else, since activities_select_rls was executive/head_of_technical only), but
      // activities_select_task_participants (20261117000000_activities_task_participants_select.sql)
      // now also lets a task participant see their OWN tasks' rows — which must never surface in
      // this system-wide feed for a non-admin, so the fetch itself is skipped for them too.
      //
      // The four team-lead roles get their own team-scoped equivalent instead, via
      // team_task_activity_feed() (20261118000000_key_task_notifications_team_feed.sql) — task
      // events only (no public.activities row at all), mapped onto the same ActivityRecord shape
      // so LiveActivityFeed.tsx can render either source unchanged. Any other role fetches
      // nothing, same as before.
      if (['executive', 'head_of_technical'].includes(currentUser.role)) {
        try {
          const { data: activityData, error: activityErr } = await supabaseRaw
            .from('activities')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(50);
          if (!cancelled && !activityErr && activityData) {
            setActivities(activityData as ActivityRecord[]);
          }
        } catch (err) {
          console.warn('Failed to load activities:', err);
        }
      } else if (['am_team_lead', 'media_buying_team_lead', 'seo_team_lead', 'social_media_team_lead'].includes(currentUser.role)) {
        try {
          const rows = await fetchTeamTaskActivityFeed(50, null);
          if (!cancelled) {
            setActivities(rows.map(mapTeamTaskActivityFeedRowToActivityRecord));
          }
        } catch (err) {
          console.warn('Failed to load team activity feed:', err);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // authenticatedUser?.id (not the whole object) — same reasoning as the realtime effect
    // below: this only needs to refire on an actual login/logout, not on every reference change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticatedUser?.id, supabaseActive]);

  // Split from the loadData-triggering effect below on purpose: this one keeps the module-level
  // session-user mirror (used outside the React tree) fresh on every authenticatedUser update,
  // including a same-person refresh that carries genuinely updated fields (role change,
  // deactivation, a rotated token) — nothing about Supabase's own re-notifications is ignored
  // here. Only loadData()'s re-run (next effect) is decoupled from harmless reference churn.
  useEffect(() => {
    setSupabaseSessionUser(authenticatedUser);
  }, [authenticatedUser]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Automated renewal alert (Module 15 Phase 1): fires through the SAME channel every other
  // in-app alert already uses — a persisted notifications row surfaced by NotificationBell — for
  // any client whose renewal_date falls within the next 7 days. Recipients are the roles that
  // actually own a renewal decision: leadership (executive/head_of_technical) plus this client's
  // own AM Team Leader/AM Agent plus the team lead of each service this client is actively
  // subscribed to. Design/Graphics (graphic_designer/video_editor) is explicitly excluded even
  // though the 'social_media' service bundles design/video work — a renewal alert is never
  // relevant to that department. The notification id is deterministic (client id + renewal_date +
  // recipient), so re-running this effect (e.g. after an unrelated client update) never creates a
  // duplicate for the same still-current renewal date — the unique-violation (23505) from a
  // second insert attempt is expected and silently ignored, same as the existing task-notification
  // insert above.
  const renewalAlertsCheckedRef = useRef(false);
  useEffect(() => {
    // usersLoadedFromSupabase (not just users.length > 0) guards against the INITIAL_USERS seed
    // fallback: `users` starts as INITIAL_USERS (src/App.tsx:270) and loadData's own error path
    // never replaces it on a failed/slow fetch, so a renewal check that fired before the real
    // fetch resolved could notify demo user ids that violate notifications_user_id_fkey on
    // production (23503) -- the same guard this file already uses for the same reason at
    // 921/968/6475/6483.
    if (!supabaseActive || !usersLoadedFromSupabase || renewalAlertsCheckedRef.current) return;
    if (clients.length === 0 || users.length === 0) return;
    renewalAlertsCheckedRef.current = true;

    const checkRenewalAlerts = async () => {
      const now = new Date();
      const in7Days = new Date(now);
      in7Days.setDate(in7Days.getDate() + 7);

      // Collect every (client, recipient) row across the whole scan first, then write it all in
      // ONE request instead of one sequential awaited insert per recipient per client. Previously
      // this ran up to clients.length * recipients.length one-row inserts back-to-back on every
      // single login, by every logged-in user, and — since the id is deterministic precisely so a
      // repeat run is a no-op — the overwhelming majority of those were guaranteed-duplicate
      // (23505) after the first successful run for that renewal date. Confirmed (via Postgres
      // Logs, 2026-11-21) as part of what was saturating the DB during the Thu-Sat peak: a flood
      // of `duplicate key value violates unique constraint "notifications_pkey"` entries,
      // milliseconds apart, exactly matching this loop's shape. upsert with ignoreDuplicates maps
      // to `ON CONFLICT (id) DO NOTHING` — Postgres never raises the constraint violation at all,
      // so this is not just fewer round-trips, it's zero wasted error-handling work per retry too.
      const rows: {
        id: string;
        user_id: string;
        sender_id: null;
        title: string;
        message: string;
        type: string;
        is_read: boolean;
        link_url: null;
        created_at: string;
      }[] = [];

      for (const client of clients) {
        if (!client.renewal_date || client.status === 'closed') continue;
        const renewal = new Date(client.renewal_date);
        if (Number.isNaN(renewal.getTime()) || renewal < now || renewal > in7Days) continue;

        const activeServiceLeadRoles = getClientServices(client)
          .map((service): UserRole | null => {
            if (service === 'seo') return 'seo_team_lead';
            if (service === 'media_buying') return 'media_buying_team_lead';
            if (service === 'social_media') return 'social_media_team_lead';
            return null;
          })
          .filter((role): role is UserRole => role !== null);

        const recipients = users.filter((u) => {
          if (!isActiveEmployee(u)) return false;
          if (u.role === 'graphic_designer' || u.role === 'video_editor') return false;
          return (
            u.role === 'executive' ||
            u.role === 'head_of_technical' ||
            u.id === client.am_team_lead_id ||
            u.id === client.am_agent_id ||
            activeServiceLeadRoles.includes(u.role)
          );
        });

        for (const recipient of recipients) {
          rows.push({
            id: `notif-renewal-${client.id}-${client.renewal_date}-${recipient.id}`,
            user_id: recipient.id,
            sender_id: null,
            title: 'Upcoming Client Renewal',
            message: `${client.name}'s contract is due for renewal on ${client.renewal_date} (within 7 days).`,
            type: 'general',
            is_read: false,
            link_url: null,
            created_at: new Date().toISOString(),
          });
        }
      }

      if (rows.length === 0) return;
      try {
        const { error } = await supabaseRaw
          .from('notifications')
          .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
        if (error) throw error;
      } catch (err) {
        console.error('Failed to create renewal alert notifications:', err);
      }
    };

    checkRenewalAlerts();
  }, [clients, users, supabaseActive, usersLoadedFromSupabase]);

  // "New version deployed" banner — distinct from the real-time data sync above: that keeps
  // *data* fresh in an already-open tab; this detects when the *code itself* (the deployed
  // JS/HTML) has moved on, which a browser never notices on its own in an already-open tab (see
  // src/lib/versionCheck.ts for how, with zero deploy.yml/CI changes). Checked once on mount, then
  // every 5 minutes, and immediately whenever the tab regains focus (covers "left it open
  // overnight/over a deploy" faster than waiting out the interval). Stops polling once an update
  // is found — no point checking again until the person reloads.
  useEffect(() => {
    if (isNewVersionAvailable) return;
    let cancelled = false;
    const check = async () => {
      const found = await hasNewVersionDeployed();
      if (!cancelled && found) setIsNewVersionAvailable(true);
    };
    void check();
    const intervalId = setInterval(check, 5 * 60 * 1000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [isNewVersionAvailable]);

  // Chat message delivery — polls (visibility-aware, see startVisibilityAwarePoll) PLUS, as of
  // 2026-12-12, a live entry on the shared Realtime channel (applyChatMessageRealtimeChange,
  // registered below). History: chat used to have its own dedicated WebSocket channel, which was
  // removed for two compounding reasons — (1) too many separate channels opening at once on
  // login was the actual cause of reported hangs, and (2) even when it worked, it wasn't fully
  // reliable: real-world testing (Toqa -> Shahd) once found a message that persisted correctly
  // but never arrived in Shahd's already-open session, a silent delivery failure. That combo led
  // to ripping Realtime out entirely here in favor of an unconditional poll. Root-caused now:
  // every other table's live updates go through ONE shared channel (useConsolidatedRealtimeSync),
  // not one channel per table — reason (1) doesn't apply to adding a 26th entry to an
  // already-open channel. This poll stays on as the safety net for reason (2), in case a live
  // event is ever missed again — fast while the panel's open, slow otherwise (see below).
  useEffect(() => {
    const userId = authenticatedUser?.id;
    if (!userId || !supabaseActive) return;

    // 2026-12-12: now a safety net alongside the chat_messages Realtime entry below (added to
    // the same shared channel as every other screen), not the only delivery mechanism — see
    // this effect's own comment above and applyChatMessageRealtimeChange's for the full story.
    //
    // fast (POLL_INTERVAL_MS) only while the panel is actually open, slow otherwise.
    // startVisibilityAwarePoll itself only calls back after a jittered delay or a visibility
    // event, never immediately on start, so opening the panel right after a slow tick could
    // otherwise show up to CHAT_CLOSED_POLL_INTERVAL_MS-stale messages for a moment — fire one
    // refetch directly here whenever isChatPanelOpen turns true, so it's current the instant
    // someone actually looks.
    if (isChatPanelOpen) void refreshChatMessages();
    const stopPolling = startVisibilityAwarePoll(
      () => void refreshChatMessages(),
      isChatPanelOpen ? POLL_INTERVAL_MS : CHAT_CLOSED_POLL_INTERVAL_MS
    );

    return () => {
      stopPolling();
    };
    // authenticatedUser?.id (not the whole object) — loadData's own refresh cycle produces a
    // new authenticatedUser reference on every reload even when the id is unchanged, and using
    // the full object here would tear this interval down and restart it on every one of those,
    // not just on an actual login/logout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticatedUser?.id, supabaseActive, isChatPanelOpen]);

  // Notification/Activities/Users/Assignments sync: 2026-11-14 — these four used to be their own
  // standalone `startVisibilityAwarePoll(..., POLL_INTERVAL_MS)` effects here, each polling
  // unconditionally (every 20s, for every open tab, all day, regardless of whether anything
  // changed). Folded into useConsolidatedRealtimeSync's entries array below instead — event-driven
  // on a real postgres_changes event, with that hook's own shared poll only as a fallback while its
  // one channel isn't SUBSCRIBED. See refreshNotifications/refreshActivities/refreshUsersTable
  // above (lifted out of these effects unchanged) and the 'assignments' entry below (reusing
  // refreshAssignments, already a stable useCallback). chat_messages is the one table deliberately
  // NOT folded in here — see that polling effect's own comment just above for why.

  // Table-by-table sync — the Task Board pilot (tasks) proved the invalidate-then-coalesced-
  // refetch approach out; this is that same approach rolled out to the rest of the day-to-day
  // screens, all sharing the single consolidated Realtime channel useConsolidatedRealtimeSync
  // opens below (see that hook's own comment for why one shared channel, not one per table).
  const realtimeEnabled = !!authenticatedUser?.id && supabaseActive;

  useConsolidatedRealtimeSync(
    [
      // Task Board — most heavily multi-user screen (several people editing/assigning/completing
      // the same board at once). 20261216000000_tasks_realtime.sql
      { table: 'tasks', refresh: refreshTasks, onPayload: applyTaskRealtimeChange },
      // Client Dashboard / AM Queue / Service Briefs Routing / Campaign Management — every screen
      // that reads the `clients` list. 20261217000000_screens_realtime_batch2.sql
      { table: 'clients', refresh: refreshClients, onPayload: applyClientRealtimeChange },
      // Service Briefs — brief status/content changes as AMs and specialists hand briefs back and
      // forth. 20261217000000_screens_realtime_batch2.sql
      { table: 'briefs', refresh: refreshBriefs, onPayload: applyBriefRealtimeChange },
      // Campaign Management. 20261217000000_screens_realtime_batch2.sql
      { table: 'campaigns', refresh: refreshCampaigns, onPayload: applyCampaignRealtimeChange },
      // Capacity planning view. 20261217000000_screens_realtime_batch2.sql
      { table: 'capacity_logs', refresh: refreshCapacityLogs, onPayload: applyCapacityLogRealtimeChange },
      // Daily Operations — "Log Today's Activity". 20261217000000_screens_realtime_batch2.sql
      { table: 'daily_logs', refresh: refreshDailyLogs, onPayload: applyDailyLogRealtimeChange },
      // My Work Hub — "Log Extra Effort" notes. 20261217000000_screens_realtime_batch2.sql
      { table: 'extra_notes', refresh: refreshExtraNotes, onPayload: applyExtraNoteRealtimeChange },
      // Reporting Engine. 20261217000000_screens_realtime_batch2.sql
      { table: 'reports', refresh: refreshReports, onPayload: applyReportRealtimeChange },
      // AM meeting notes/transcripts. 20261217000000_screens_realtime_batch2.sql
      { table: 'meetings', refresh: refreshMeetings, onPayload: applyMeetingRealtimeChange },
      // Sales's signed-contract uploads. 20261217000000_screens_realtime_batch2.sql
      { table: 'client_contracts', refresh: refreshClientContracts, onPayload: applyClientContractRealtimeChange },
      // Batch 3 — remaining lookup/admin tables and the Reporting Engine's insight feeds/task
      // sub-records. 20261218000000_screens_realtime_batch3.sql
      { table: 'task_types', refresh: refreshTaskTypes, onPayload: applyTaskTypeRealtimeChange },
      { table: 'platforms', refresh: refreshPlatforms, onPayload: applyPlatformRealtimeChange },
      { table: 'task_comments', refresh: refreshTaskComments, onPayload: applyTaskCommentRealtimeChange },
      { table: 'task_attachments', refresh: refreshTaskAttachments, onPayload: applyTaskAttachmentRealtimeChange },
      { table: 'task_assignees', refresh: refreshTaskAssignees, onPayload: applyTaskAssigneeRealtimeChange },
      { table: 'task_platform_links', refresh: refreshTaskPlatformLinks, onPayload: applyTaskPlatformLinkRealtimeChange },
      { table: 'social_insights', refresh: refreshSocialInsights, onPayload: applySocialInsightRealtimeChange },
      { table: 'seo_insights', refresh: refreshSeoInsights, onPayload: applySeoInsightRealtimeChange },
      { table: 'client_comparisons', refresh: refreshClientComparisons, onPayload: applyClientComparisonRealtimeChange },
      { table: 'client_portal_users', refresh: refreshClientPortalUsers, onPayload: applyClientPortalUserRealtimeChange },
      { table: 'brief_revisions', refresh: refreshBriefRevisions, onPayload: applyBriefRevisionRealtimeChange },
      { table: 'brief_field_schemas', refresh: refreshBriefFieldSchemas, onPayload: applyBriefFieldSchemaRealtimeChange },
      { table: 'brief_attachments', refresh: refreshBriefAttachments, onPayload: applyBriefAttachmentRealtimeChange },
      { table: 'daily_log_attachments', refresh: refreshDailyLogAttachments, onPayload: applyDailyLogAttachmentRealtimeChange },
      { table: 'platform_connections', refresh: refreshPlatformConnections, onPayload: applyPlatformConnectionRealtimeChange },
      { table: 'client_lifecycle_periods', refresh: refreshClientLifecyclePeriods, onPayload: applyClientLifecyclePeriodRealtimeChange },
      { table: 'client_renewal_events', refresh: refreshClientRenewalEvents, onPayload: applyClientRenewalEventRealtimeChange },
      { table: 'client_upsell_events', refresh: refreshClientUpsellEvents, onPayload: applyClientUpsellEventRealtimeChange },
      // Custom roles & departments — the five tables feeding registerCustomRoleData()'s in-memory
      // permissions cache. Any change to any of them re-runs the SAME combined fetch
      // loadCustomRolesAndDepartments() already does on login, rather than patching the cache
      // table-by-table.
      { table: 'departments', refresh: loadCustomRolesAndDepartments },
      { table: 'custom_roles', refresh: loadCustomRolesAndDepartments },
      { table: 'custom_role_modules', refresh: loadCustomRolesAndDepartments },
      { table: 'custom_role_permissions', refresh: loadCustomRolesAndDepartments },
      { table: 'department_permissions', refresh: loadCustomRolesAndDepartments },
      { table: 'department_member_teams', refresh: loadCustomRolesAndDepartments },
      // 2026-11-14 — migrated off their own unconditional 20s polls (see this hook's call-site
      // comment above and refreshNotifications/refreshActivities/refreshUsersTable's own comment).
      { table: 'notifications', refresh: refreshNotifications },
      // 2026-12-12 — see the dedicated chat poll effect's own comment for why this was ever
      // excluded and why it's safe to add now (one more entry on the already-open shared
      // channel, not a new channel). The poll effect above stays on as a safety net.
      { table: 'chat_messages', refresh: refreshChatMessages, onPayload: applyChatMessageRealtimeChange },
      { table: 'users', refresh: refreshUsersTable, onPayload: applyUserRealtimeChange },
      { table: 'assignments', refresh: refreshAssignments },
      // Admin-only table (executive/head_of_technical) — refreshActivities itself no-ops for every
      // other role, same effective behavior as the old effect simply never running for them.
      { table: 'activities', refresh: refreshActivities },
    ],
    realtimeEnabled
  );

  // Real-time online users (Presence) & heartbeat
  useEffect(() => {
    // isPasswordRecovery is checked here too, not just upstream in restoreSession/
    // onAuthStateChange — defense in depth: this effect must never mark someone "Online" (track()
    // + the last_seen_at write below) off a session that has not been confirmed as a genuinely
    // completed login (password actually set), regardless of which upstream detection path
    // caught — or missed — that this was a recovery session. isPasswordRecovery only goes false
    // via handlePasswordRecoveryComplete, i.e. only once supabase.auth.updateUser({ password })
    // has already succeeded; a normal, non-recovery login never sets it true in the first place,
    // so this adds no delay there.
    if (!authenticatedUser || !supabaseActive || isPasswordRecovery) return;

    // 1. Setup Presence Channel
    const channel = supabaseRaw.channel('online-users', {
      config: {
        presence: { key: authenticatedUser.id },
      },
    });

    channel
      .on('presence', { event: 'sync' }, () => {
        const newState = channel.presenceState();
        const onlineIds = Object.keys(newState);
        setOnlineUserIds(onlineIds);
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await channel.track({ online_at: new Date().toISOString() });
        }
      });

    // 2. Heartbeat to update last_seen_at in DB — via the touch_last_seen() RPC
    // (20261030200000_touch_last_seen_rpc.sql), not a direct .update(): a direct update is subject
    // to users_update_*'s row-level policies, which only permit the 7 privileged roles — a regular
    // agent-level caller's own heartbeat silently affected 0 rows under those policies. The RPC is
    // SECURITY DEFINER specifically to bypass that gap, and takes no parameters, so it can only
    // ever touch the caller's own row.
    const updateLastSeen = async () => {
      try {
        const { error } = await supabaseRaw.rpc('touch_last_seen');
        if (error) {
          console.warn('Failed to update last_seen_at heartbeat', error);
        }
      } catch (err) {
        console.warn('Failed to update last_seen_at heartbeat', err);
      }
    };

    // Update immediately on mount, then every 3 minutes
    updateLastSeen();
    const heartbeatInterval = setInterval(updateLastSeen, 3 * 60 * 1000);

    return () => {
      clearInterval(heartbeatInterval);
      supabaseRaw.removeChannel(channel);
    };
    // authenticatedUser?.id — this effect only ever reads .id, but depending on the full object
    // tore down and recreated the presence channel (and its heartbeat interval) on every
    // reference-only update, briefly flickering this user offline/online for everyone else on a
    // tab refocus. An actual login/logout/user-switch is the only thing that should do that.
    // isPasswordRecovery IS included below (unlike the object-identity case above, this is a
    // plain boolean the effect must actually react to): when it flips false in
    // handlePasswordRecoveryComplete, this effect needs to re-run and start tracking presence for
    // the now-genuinely-logged-in user, not wait for some unrelated id/supabaseActive change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticatedUser?.id, supabaseActive, isPasswordRecovery]);

  // allowedRoles is a list rather than a single role because the "Account Manager" slot accepts
  // either an am_agent OR an am_team_lead self-assigning as the responsible person — the
  // "Account Management Lead" slot still only ever passes ['am_team_lead'].
  const validateClientAssignment = async (
    id: string | null | undefined,
    allowedRoles: UserRole[],
    fieldLabel: string
  ) => {
    if (!id) return null;
    const { data, error } = await supabaseRaw.from('users').select('id, role, auth_id, deactivated_at').eq('id', id).single();
    if (error) throw error;
    if (!data || !allowedRoles.includes(data.role as UserRole) || !isActiveEmployee(data as UserRecord)) {
      throw new Error(`Selected ${fieldLabel} is not an active employee.`);
    }
    return data.id as string;
  };

  // Shared by both registration paths below (single + bulk): fires the two registration-time
  // notifications neither path had before. (1) the assigned AM Team Lead/Agent, if one was set at
  // registration — skipped when that person is the one who just registered/self-assigned the
  // client, since notifying someone about their own action is noise, not signal. (2) every active
  // Team Lead of each service this client subscribed to — since neither registration form collects
  // a service-specific (SEO/Media Buying/Social Media) assignment, every such service starts
  // unassigned every time, so this always fires for every active service. Reuses the exact
  // service_type -> team_lead role mapping the renewal-alert effect and the brief-submission
  // notification (handleSubmitBrief) already established, and the same deterministic-id +
  // swallowed-23505 idempotency pattern so a retried registration call can never double-notify.
  const notifyOnClientRegistration = async (client: ClientRecord) => {
    if (!supabaseActive) return;

    if (client.am_team_lead_id && client.am_team_lead_id !== currentUser.id) {
      try {
        const { error } = await supabaseRaw.from('notifications').insert({
          id: `notif-client-registered-am-lead-${client.id}-${client.am_team_lead_id}`,
          user_id: client.am_team_lead_id,
          sender_id: currentUser.id,
          title: 'New Client Assigned',
          message: `You have been assigned as AM Team Leader for the new client "${client.name}".`,
          type: 'general',
          is_read: false,
          link_url: 'module:onboarding',
          created_at: new Date().toISOString(),
        });
        if (error && error.code !== '23505') throw error;
      } catch (err) {
        console.error('Failed to create client-registration AM Team Lead notification:', err);
      }
    }

    if (client.am_agent_id && client.am_agent_id !== currentUser.id) {
      try {
        const { error } = await supabaseRaw.from('notifications').insert({
          id: `notif-client-registered-am-agent-${client.id}-${client.am_agent_id}`,
          user_id: client.am_agent_id,
          sender_id: currentUser.id,
          title: 'New Client Assigned',
          message: `You have been assigned as Account Manager for the new client "${client.name}".`,
          type: 'general',
          is_read: false,
          link_url: 'module:onboarding',
          created_at: new Date().toISOString(),
        });
        if (error && error.code !== '23505') throw error;
      } catch (err) {
        console.error('Failed to create client-registration AM Agent notification:', err);
      }
    }

    const activeServiceLeadRoles = getClientServices(client)
      .map((service): UserRole | null => {
        if (service === 'seo') return 'seo_team_lead';
        if (service === 'media_buying') return 'media_buying_team_lead';
        if (service === 'social_media') return 'social_media_team_lead';
        return null;
      })
      .filter((role): role is UserRole => role !== null);

    // usersLoadedFromSupabase guards against the same INITIAL_USERS-seed race the renewal-alert
    // effect fixes above: a role-filter over `users` run before the real Supabase fetch resolves
    // could notify demo user ids, which would violate notifications_user_id_fkey. Skips only the
    // notification step here (console.warn), never the registration itself -- the AM lead/agent
    // notifications above use client.am_team_lead_id/am_agent_id directly, not a role filter, so
    // they are unaffected and still fire.
    if (!usersLoadedFromSupabase) {
      console.warn('Skipping client-registration team-lead notifications: users not yet loaded from Supabase.');
      return;
    }
    // One batched write for every (service team-lead role x active recipient) pair, instead of
    // one awaited round-trip per recipient. Same deterministic ids as before, so
    // ignoreDuplicates (ON CONFLICT DO NOTHING) keeps the existing "already notified" semantics
    // without ever raising 23505.
    const createdAt = new Date().toISOString();
    const rows = activeServiceLeadRoles.flatMap((teamLeadRole) =>
      users
        .filter((u) => u.role === teamLeadRole && isActiveEmployee(u))
        .map((recipient) => ({
          id: `notif-client-registered-service-${client.id}-${teamLeadRole}-${recipient.id}`,
          user_id: recipient.id,
          sender_id: currentUser.id,
          title: 'New Client Needs a Specialist',
          message: `New client "${client.name}" subscribed to your department's service and has no specialist assigned yet.`,
          type: 'general',
          is_read: false,
          link_url: 'module:service_briefs',
          created_at: createdAt,
        }))
    );
    if (rows.length === 0) return;
    try {
      const { error } = await supabaseRaw
        .from('notifications')
        .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
      if (error) throw error;
    } catch (err) {
      console.error('Failed to create client-registration Team Lead notifications:', err);
    }
  };

  // 1. Single-client registration (ClientRegistrationModal.tsx) — shared by permitted roles.
  // Sales retains its onboarding handoff. Management may register an onboarding client
  // with either AM assignment, both, or neither. AM Agents retain their active-client path.
  const handleRegisterClient = async (clientData: {
    name: string;
    client_contact_name?: string;
    sector: ClientSector;
    company: ClientCompanyId;
    industry: string;
    services: ServiceType[];
    other_services: string[];
    phone_number?: string;
    website_or_social_link?: string;
    contract_value: number;
    due_value?: number;
    remaining_value?: number;
    start_date: string;
    contract_duration_months?: number;
    renewal_date: string;
    am_team_lead_id?: string;
    am_agent_id?: string;
    sales_brief?: string;
    payment_channel?: RenewalPaymentChannel;
  }, contractFile: File | null, amRenewalEvent?: boolean) => {
    if (!canRegisterClients) throw new Error('You do not have permission to register clients.');
    const isAmRegistration = isAmRole(currentUser.role);
    const isManagementRegistration = isManagementRole(currentUser.role);
    if (!supabaseActive) throw new Error('Supabase is not configured; the client was not created.');
    // Every role submits an auto-resolved id (or none) from ClientRegistrationModal's
    // soleActiveAmTeamLeadId logic now — no role picks an AM Team Lead manually anymore. Still
    // validated rather than trusted, same defensive reasoning as any other client-submitted id.
    const leadId = await validateClientAssignment(clientData.am_team_lead_id, ['am_team_lead'], 'AM Team Leader');
    const agentId = isManagementRegistration
      ? await validateClientAssignment(clientData.am_agent_id, ['am_team_lead', 'am_agent'], 'Account Manager')
      : currentUser.role === 'am_agent' ? currentUser.id : null;
    const newClientPayload: Partial<ClientRecord> = {
      id: `cl-${Date.now().toString().slice(-4)}`,
      name: clientData.name,
      client_contact_name: clientData.client_contact_name || null,
      sector: clientData.sector,
      company: clientData.company,
      industry: clientData.industry,
      services: normalizeClientServices(clientData.services),
      other_services: clientData.other_services || [],
      phone_number: clientData.phone_number || null,
      website_or_social_link: clientData.website_or_social_link || null,
      // Owner's 2026-12-05 request: a client registered via the AM Renewal page's own "New
      // Client" event (amRenewalEvent true) must go through Client Onboarding like everyone
      // else — not jump straight to 'active' and skip that queue entirely, which meant the AM
      // had to separately re-add the same client by hand there too. An AM's OTHER, direct
      // "active client" registration path (isAmRegistration true but amRenewalEvent false/undefined)
      // is unaffected and still starts 'active', same as before.
      status: isManagementRegistration ? 'onboarding' : isAmRegistration && !amRenewalEvent ? 'active' : 'onboarding',
      sales_owner_id: isAmRegistration || isManagementRegistration ? null : currentUser.id,
      am_agent_id: agentId,
      am_agent_assigned_at: agentId ? new Date().toISOString() : null,
      am_team_lead_id: leadId,
      contract_value: clientData.contract_value,
      due_value: clientData.due_value ?? null,
      remaining_value: clientData.remaining_value ?? null,
      // ClientRegistrationModal's date inputs default to today/+1-year but can be hand-cleared to
      // '' before submit; '' is not a valid `date` column value, so it's converted to null here
      // rather than reaching Supabase as an empty string.
      start_date: clientData.start_date || null,
      contract_duration_months: clientData.contract_duration_months ?? null,
      renewal_date: clientData.renewal_date || null,
      sales_brief: clientData.sales_brief || null,
      created_at: new Date().toISOString(),
      // Only ever set via the AM Renewal page's own "New Client" event (see
      // 20270115000000_am_renewal_scope.sql) — never inferred from role/sales_owner_id, which
      // can't tell "AM added this themselves" apart from "management registered it and assigned
      // this AM".
      am_renewal_registered_by: amRenewalEvent ? currentUser.id : null,
      // Owner's 2026-12-05 request: "جهة الدفع" (Paid To) for a New Client registration too —
      // only ever set for an actual New Client event (ClientRegistrationModal only asks for it
      // then); null for every ordinary Client Onboarding registration regardless of what's in
      // clientData, since that flow's form never shows/collects this field at all.
      am_renewal_registration_payment_channel: amRenewalEvent ? clientData.payment_channel ?? null : null,
    };

    let persistedClient: ClientRecord;
    try {
      const { data, error } = await supabaseRaw
        .from('clients')
        .insert([newClientPayload])
        .select(NON_SENSITIVE_CLIENT_COLUMNS);
      if (error) throw error;
      if (!data?.[0]) throw new Error('Client creation returned no persisted row.');
      persistedClient = data[0] as ClientRecord;
    } catch (err) {
      console.error('Supabase error inserting client:', err);
      throw err;
    }
    setClients((prev) => [persistedClient, ...prev]);
    await notifyOnClientRegistration(persistedClient);

    // Optional contract file — if the AM/Sales rep already has it in hand, this reuses the exact
    // same upload path (Storage bucket + client_contracts table insert) every post-registration
    // "Signed Contract" upload already goes through, so nothing is added or duplicated to add it
    // later instead. Left un-caught here on purpose when a file was provided: a failure must
    // surface to the modal's own error banner rather than being silently swallowed like the
    // notification side-effects above — the client row and notifications have already succeeded
    // either way, and the contract can still be added afterward from the client dashboard.
    if (contractFile) {
      await handleUploadClientContract(persistedClient.id, contractFile);
    }

    await logActivity('create', 'client', persistedClient.id, persistedClient.name, `Registered new client in ${persistedClient.industry}`);

    showNotification(
      isManagementRegistration
        ? `Client "${clientData.name}" registered for onboarding.`
        : isAmRegistration
          ? `Client "${clientData.name}" added as an active account under your management.`
          : `Client "${clientData.name}" registered and routed to Account Management.`
    );
  };

  // 1a2. Bulk-upload client insert (BulkClientUploadModal.tsx), one row at a time. Deliberately
  // separate from handleRegisterClient rather than reused by it: this re-throws a real Supabase
  // error instead of swallowing it and falling back to local state, the same re-throw-on-error
  // contract handleAddEmployee already gives EmployeeAdminHub's bulk uploader, so the modal can
  // catch and report per-row failures (e.g. a constraint violation) individually instead of every
  // row silently "succeeding" locally.
  //
  // Branches on the uploading user's role; the modal resolves optional assignment names to IDs.
  //   - sales: new-pipeline lead, sales_owner_id = self, status starts at 'onboarding' — matches
  //     clients_insert_sales_rls exactly.
  //   - am_agent: an already-active client of their own, am_agent_id = self (agents only manage
  //     their own book), sales_owner_id stays null, status starts at 'active', and
  //     am_agent_assigned_at is stamped now so it isn't invisible to MyWorkHub's gained/lost
  //     metrics from creation.
  //   - management: onboarding client, no sales owner, independent optional AM assignments.
  const handleBulkAddClient = async (clientData: {
    name: string;
    client_contact_name?: string;
    sector?: ClientSector;
    industry: string;
    services: ServiceType[];
    other_services: string[];
    phone_number?: string;
    website_or_social_link?: string;
    contract_value: number;
    due_value?: number;
    remaining_value?: number;
    start_date: string | null;
    renewal_date: string | null;
    am_team_lead_id?: string;
    am_agent_id?: string;
    sales_brief?: string;
  }) => {
    if (!canRegisterClients) throw new Error('You do not have permission to register clients.');
    const isAmUpload = isAmRole(currentUser.role);
    const isManagementUpload = isManagementRole(currentUser.role);
    if (!supabaseActive) throw new Error('Supabase is not configured; the client was not created.');
    const leadId = isManagementUpload
      ? await validateClientAssignment(clientData.am_team_lead_id, ['am_team_lead'], 'AM Team Leader')
      : clientData.am_team_lead_id;
    const agentId = isManagementUpload
      ? await validateClientAssignment(clientData.am_agent_id, ['am_team_lead', 'am_agent'], 'Account Manager')
      : currentUser.role === 'am_agent' ? currentUser.id : null;
    const newClientPayload: Partial<ClientRecord> = {
      id: `cl-${Date.now().toString().slice(-4)}-${Math.random().toString(36).slice(2, 6)}`,
      name: clientData.name,
      client_contact_name: clientData.client_contact_name || null,
      sector: clientData.sector || null,
      industry: clientData.industry,
      services: normalizeClientServices(clientData.services),
      other_services: clientData.other_services || [],
      phone_number: clientData.phone_number || null,
      website_or_social_link: clientData.website_or_social_link || null,
      status: isManagementUpload ? 'onboarding' : isAmUpload ? 'active' : 'onboarding',
      sales_owner_id: isAmUpload || isManagementUpload ? null : currentUser.id,
      am_agent_id: agentId,
      am_agent_assigned_at: agentId ? new Date().toISOString() : null,
      am_team_lead_id: leadId,
      contract_value: clientData.contract_value,
      due_value: clientData.due_value ?? null,
      remaining_value: clientData.remaining_value ?? null,
      // Passed straight through — BulkClientUploadModal already resolves a blank cell to null
      // (not a today/+1-year default), so there's nothing left to convert here.
      start_date: clientData.start_date,
      renewal_date: clientData.renewal_date,
      sales_brief: clientData.sales_brief || null,
      created_at: new Date().toISOString(),
    };

    try {
      const { data, error } = await supabaseRaw
        .from('clients')
        .insert([newClientPayload])
        .select(NON_SENSITIVE_CLIENT_COLUMNS);
      if (error) throw error;
      if (!data?.[0]) throw new Error('Client creation returned no persisted row.');
      const persistedClient = data[0] as ClientRecord;
      setClients((prev) => [persistedClient, ...prev]);
      await notifyOnClientRegistration(persistedClient);
    } catch (err) {
      console.error('Supabase bulk client insert error:', err);
      throw err;
    }
  };


  // Unified helper for logging real-time activities across all departments
  const logActivity = async (
    action_type: ActivityRecord['action_type'],
    target_type: ActivityRecord['target_type'],
    target_id: string,
    target_name: string,
    details?: string
  ) => {
    if (!authenticatedUser) return;
    
    const newActivity = {
      id: `act-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
      user_id: authenticatedUser.id,
      action_type,
      target_type,
      target_id,
      target_name,
      details: details || null,
      created_at: new Date().toISOString()
    };

    // Optimistic local update
    setActivities((prev) => [newActivity as ActivityRecord, ...prev].slice(0, 50));

    if (isSupabaseConfigured()) {
      try {
        await supabaseRaw.from('activities').insert(newActivity);
      } catch (err) {
        console.warn('Failed to insert activity to Supabase:', err);
      }
    }
  };

  // 1b. Add a new employee (Add Employee admin screen: single form or bulk CSV/Excel upload) —
  // creates a pending employee row (auth_id null). Real Supabase Auth account creation needs the
  // service-role key, which never touches the browser, so it happens separately via
  // scripts/provisionAuthUsers.ts. Unlike most local-fallback handlers in this file, a real
  // Supabase error here is re-thrown rather than swallowed: the bulk uploader in
  // EmployeeAdminHub.tsx depends on catching per-row failures (e.g. a duplicate email hitting
  // users_email_unique) to report them individually instead of silently "succeeding" locally.
  const handleAddEmployee = async (employee: NewEmployeeInput) => {
    const newUserPayload: UserRecord = {
      id: `usr-${Date.now().toString().slice(-4)}-${Math.random().toString(36).slice(2, 6)}`,
      name: employee.name,
      email: employee.email,
      role: employee.role,
      team: employee.team,
      manager_id: employee.manager_id || null,
      capacity_limit: employee.capacity_limit ?? null,
      auth_id: null,
      created_at: new Date().toISOString(),
    };

    if (supabaseActive) {
      // supabaseRaw bypasses the legacy client-side users proxy — that proxy's
      // fallback path can swallow a real Postgres error (e.g. an RLS rejection)
      // and report a false success backed by mock data instead. Real RLS on
      // public.users is what actually enforces this insert.
      const { data, error } = await supabaseRaw.from('users').insert([newUserPayload]).select();
      if (error) {
        throw error;
      }
      if (!data || data.length === 0) {
        throw new Error('Supabase did not return the inserted employee — the record may not have been saved.');
      }
      // Idempotent append — closes a race where a concurrent loadData() full refetch (e.g. the
      // manual header Refresh button) already fetched this same row from the DB before this
      // insert's own optimistic append runs, which would otherwise add it to `users` twice.
      setUsers((prev) => (prev.some((u) => u.id === data[0].id) ? prev : [...prev, data[0] as UserRecord]));
    } else {
      setUsers((prev) => [...prev, newUserPayload]);
    }
  };

  const updatePersistedClient = async (clientId: string, updates: Partial<ClientRecord>) => {
    if (!supabaseActive) throw new Error('Supabase is not configured; the client was not updated.');
    const { data, error } = await supabaseRaw
      .from('clients')
      .update(updates)
      .eq('id', clientId)
      .select(NON_SENSITIVE_CLIENT_COLUMNS)
      .single();
    if (error) throw error;
    if (!data) throw new Error('Client update returned no persisted row.');
    const persistedClient = data as ClientRecord;
    setClients((prev) => prev.map((client) => client.id === clientId ? persistedClient : client));
  };

  const refreshPersistedClient = async (clientId: string) => {
    const { data, error } = await supabaseRaw
      .from('clients')
      .select(NON_SENSITIVE_CLIENT_COLUMNS)
      .eq('id', clientId)
      .single();
    if (error) throw error;
    if (!data) throw new Error('Client refresh returned no persisted row.');
    const persistedClient = data as ClientRecord;
    setClients((prev) => prev.map((client) => client.id === clientId ? persistedClient : client));
  };

  // 2. Assign the client to an Account Manager (AM Agent)
  const handleAssignAMTeamLead = async (clientId: string, leadId: string) => {
    if (!['executive', 'head_of_technical', 'am_team_lead'].includes(currentUser.role)) {
      throw new Error('You do not have permission to assign an AM Team Leader.');
    }
    const validatedId = await validateClientAssignment(leadId, ['am_team_lead'], 'AM Team Leader');
    await updatePersistedClient(clientId, { am_team_lead_id: validatedId, am_team_lead_viewed_at: null });
    showNotification(validatedId ? 'AM Team Leader assignment updated.' : 'AM Team Leader assignment cleared.');
  };

  const handleAssignAMAgent = async (clientId: string, agentId: string) => {
    if (!['executive', 'head_of_technical', 'am_team_lead'].includes(currentUser.role)) {
      throw new Error('You do not have permission to assign an AM Agent.');
    }
    const validatedId = await validateClientAssignment(agentId, ['am_team_lead', 'am_agent'], 'Account Manager');
    // Module 13 Phase 4: only bump am_agent_assigned_at on an actual change of agent — a no-op
    // resubmission of the same agent shouldn't re-date the "gained" moment. Mirrors the
    // reassignment-clears-viewed_at convention from Module 12 Phase 5.
    const existing = clients.find((c) => c.id === clientId);
    const isReassignment = existing?.am_agent_id !== validatedId;
    const assignedAt = validatedId ? (isReassignment ? new Date().toISOString() : existing?.am_agent_assigned_at) : null;

    try {
      await updatePersistedClient(clientId, { am_agent_id: validatedId, am_agent_assigned_at: assignedAt });
    } catch (err) {
      console.error('Supabase assign error:', err);
      showNotification('Unable to assign this client.', 'info');
      throw err;
    }

    const agent = users.find((u) => u.id === validatedId);
    showNotification(validatedId ? `Client assigned to Account Manager: ${agent?.name || validatedId}` : 'Account Manager assignment cleared.');
  };

  // 2b. Transition a client's lifecycle status (Onboarding -> Active <-> Paused -> Renewal -> Closed)
  const handleUpdateClientStatus = async (
    clientId: string,
    newStatus: ClientStatus,
    options?: {
      churn_reason?: string;
      churned_at?: string;
      renewal_date?: string;
      hold_started_on?: string;
      hold_expected_end_on?: string;
      hold_note?: string;
    }
  ) => {
    // Field names kept as churn_reason/churned_at (Module 13 only renamed the status VALUE
    // 'churned' -> 'closed', not these columns — see types/database.ts).
    if (newStatus === 'paused') {
      if (!options?.hold_started_on || !options?.hold_expected_end_on) {
        throw new Error('A Hold start date and expected end date are required.');
      }
    }

    if (newStatus === 'closed') {
      if (!options?.churned_at) {
        throw new Error('Stop / Loss Date is required when closing a client.');
      }

      try {
        if (!supabaseActive) throw new Error('Supabase is not configured; the client was not closed.');
        const { error } = await supabaseRaw.rpc('close_client', {
          p_client_id: clientId,
          p_stop_date: options.churned_at.slice(0, 10),
          p_closure_reason: options.churn_reason || null,
        });
        if (error) throw error;
        await Promise.all([refreshPersistedClient(clientId), refreshClientLifecyclePeriods()]);
      } catch (err) {
        console.error('Supabase close client error:', err);
        showNotification('Unable to close this client.', 'info');
        throw err;
      }
    } else {
      // Goes through set_client_status (20270127000000_set_client_status_rpc.sql), not a direct
      // clients UPDATE: clients_update_am_assignment_rls doesn't admit am_agent, so the direct
      // UPDATE silently matched 0 rows for the assigned AM agent and the status never changed.
      // The RPC applies the same role scope as close_client/reopen_client and validates the
      // transition against the row's current DB status.
      try {
        if (!supabaseActive) throw new Error('Supabase is not configured; the client status was not updated.');
        const { error } = await supabaseRaw.rpc('set_client_status', {
          p_client_id: clientId,
          p_new_status: newStatus,
          p_hold_started_on: newStatus === 'paused' ? options?.hold_started_on : null,
          p_hold_expected_end_on: newStatus === 'paused' ? options?.hold_expected_end_on : null,
          p_hold_note: newStatus === 'paused' ? options?.hold_note || null : null,
        });
        if (error) throw error;
        await refreshPersistedClient(clientId);
        markSelfWrite('clients');
      } catch (err) {
        console.error('Supabase update client status error:', err);
        const detail = err instanceof Error ? err.message : (err as { message?: string })?.message;
        showNotification(detail ? `Unable to update this client status: ${detail}` : 'Unable to update this client status.', 'info');
        throw err;
      }
    }

    const client = clients.find((c) => c.id === clientId);
    await logActivity('status_change', 'client', clientId, client?.name || 'Client', `Status updated to ${newStatus}`);

    showNotification(`Client "${client?.name || clientId}" status updated to ${newStatus}.`);
  };

  // newRenewalDate ('YYYY-MM-DD') is required — confirm_client_renewal no longer has an implicit
  // +1 year default (see that RPC's migration, 20270109000000_client_renewal_custom_date.sql):
  // every caller (Client Dashboard's Confirm Renewal form; AMQueue's quick-action menu now opens
  // that same form instead of confirming directly) must collect the date from the user first.
  const handleConfirmClientRenewal = async (clientId: string, newRenewalDate: string) => {
    try {
      if (!supabaseActive) throw new Error('Supabase is not configured; the renewal was not confirmed.');
      const { error } = await supabaseRaw.rpc('confirm_client_renewal', {
        p_client_id: clientId,
        p_new_renewal_date: newRenewalDate,
      });
      if (error) throw error;
      await Promise.all([refreshPersistedClient(clientId), refreshClientRenewalEvents()]);
    } catch (err) {
      console.error('Supabase confirm client renewal error:', err);
      showNotification('Unable to confirm this client renewal.', 'info');
      throw err;
    }

    const client = clients.find((c) => c.id === clientId);
    await logActivity('status_change', 'client', clientId, client?.name || 'Client', 'Status updated to active');
    showNotification(`Client "${client?.name || clientId}" status updated to active.`);
  };

  const handleReopenClient = async (clientId: string, reopenDate: string) => {
    try {
      if (!supabaseActive) throw new Error('Supabase is not configured; the client was not reopened.');
      const { error } = await supabaseRaw.rpc('reopen_client', {
        p_client_id: clientId,
        p_reopen_date: reopenDate.slice(0, 10),
      });
      if (error) throw error;
      await Promise.all([refreshPersistedClient(clientId), refreshClientLifecyclePeriods()]);
    } catch (err) {
      console.error('Supabase reopen client error:', err);
      showNotification('Unable to reopen this client.', 'info');
      throw err;
    }

    const client = clients.find((c) => c.id === clientId);
    await logActivity('status_change', 'client', clientId, client?.name || 'Client', 'Status updated to active');
    showNotification(`Client "${client?.name || clientId}" reopened.`);
  };

  // Manual drag-and-drop reorder of the Client Portfolio table (AMQueue.tsx, 2026-11-02).
  // `updates` is only the rows whose sort_order actually changed after the drag (computed by
  // AMQueue's handleClientDragEnd), not the whole list — written in parallel since each is an
  // independent single-row update, same as every other per-client write in this file. Silent on
  // success (no toast) since a drag-and-drop reorder is its own visual feedback; a failure still
  // surfaces, same as every other client write here.
  const handleReorderClients = async (updates: { id: string; sort_order: number }[]) => {
    try {
      await Promise.all(
        updates.map(({ id, sort_order }) => updatePersistedClient(id, { sort_order }))
      );
    } catch (err) {
      console.error('Supabase reorder clients error:', err);
      showNotification('Unable to save the new client order.', 'info');
      throw err;
    }
  };

  // 2a-3. Hard delete a client (point 6/7) — real DELETE, not deactivation, since clients have no
  // login/auth identity concern the way employees do. clients_delete_rls scopes WHO can call this
  // (executive/head_of_technical + all 5 team leads); the actual block-if-any-activity-exists rule
  // is enforced by the DB itself (every one of the 13 referencing tables defaults to ON DELETE NO
  // ACTION) — ClientDashboard.tsx's getClientActivitySummary() pre-checks this so the UI shows
  // exactly what's blocking before ever calling this, but this still fails safely on its own if
  // that pre-check ever misses something.
  const handleDeleteClient = async (clientId: string) => {
    if (!supabaseActive) throw new Error('Supabase is not configured; the client was not deleted.');
    const { data, error } = await supabaseRaw.from('clients').delete().eq('id', clientId).select('id').single();
    if (error || !data) {
      const failure = error || new Error('Client deletion returned no persisted result.');
      console.error('Supabase delete client error:', failure);
      showNotification('Unable to delete this client — it may still have related records.', 'info');
      throw failure;
    }

    setClients((prev) => prev.filter((c) => c.id !== clientId));
    showNotification('Client deleted permanently.');
  };

  // 2a-3b. Full/force client delete (point 6/7 follow-up) — the owner's explicit "I generally want
  // a full-delete capability for clients, just like exists for tasks" request. Unlike
  // handleDeleteClient above (a plain DELETE that the DB itself blocks whenever any activity
  // exists), this calls delete_clients() (20261215000000_client_full_delete.sql), a
  // SECURITY DEFINER RPC that cascades through every table referencing this client — tasks (+
  // comments/attachments), reports (+ versions/source items/AI suggestions/audit events), briefs,
  // daily logs, assignments, contracts, insights, lifecycle/renewal history, access attachments —
  // and writes one deletion_log row before doing so. Gated client-side by canHardDeleteClients
  // (lib/permissions.ts, executive/head_of_technical only — deliberately narrower than
  // clients_delete_rls's team-lead-inclusive safe-delete policy) in ClientDashboard.tsx, and
  // gated again, for real, by the RPC's own role check — this still fails safely if that ever
  // misses. Reloads all data afterward rather than trying to prune a dozen local state arrays by
  // hand, since this one call can touch nearly every table in the app.
  const handleHardDeleteClient = async (clientId: string) => {
    if (!supabaseActive) throw new Error('Supabase is not configured; the client was not deleted.');
    const { error } = await supabaseRaw.rpc('delete_clients', { p_client_ids: [clientId] });
    if (error) {
      console.error('Supabase delete_clients error:', error);
      showNotification(error.message || 'Unable to permanently delete this client.', 'info');
      throw error;
    }
    await loadData();
    showNotification('Client and all related data deleted permanently.');
  };

  // 2a-2. AM Team Lead payment tracking (Module 12 Phase 7) — manually-editable, never
  // auto-computed from anything. Distinct handler from handleUpdateClientStatus since it edits
  // an unrelated field group and shouldn't carry that function's status-transition side effects.
  const handleUpdatePaymentTracking = async (
    clientId: string,
    updates: { due_value?: number | null; remaining_value?: number | null; contract_duration_months?: number | null }
  ) => {
    try {
      await updatePersistedClient(clientId, updates);
    } catch (err) {
      console.error('Supabase update payment tracking error:', err);
      showNotification('Unable to save payment tracking.', 'info');
      return;
    }
    showNotification('Payment tracking updated.');
  };

  // 2a-2b. start_date/renewal_date inline edit (ClientDashboard.tsx), gated by
  // canEditClient (lib/permissions.ts) — not canManageLifecycle, and never touches
  // client.status. Goes through the update_client_dates() RPC
  // (20261030800000_update_client_dates_rpc.sql) rather than a direct updatePersistedClient
  // update: clients_update_am_assignment_rls (the only UPDATE policy on public.clients) has no
  // am_agent clause at all, and a row-level policy can't be widened to add one without also
  // letting am_agent update every OTHER column on their own client's row (RLS has no column-level
  // equivalent of a column GRANT) — the RPC is SECURITY DEFINER and only ever touches these two
  // columns. Deliberately does NOT catch-and-swallow like handleUpdatePaymentTracking above: the
  // RPC's own role gate raises a real exception for a caller it rejects (e.g. am_agent on a client
  // they don't manage, or any role outside its gate entirely), and ClientDashboard's inline editor
  // needs that real error to reach it and display verbatim, not a generic toast that would look
  // like nothing happened.
  const handleUpdateClientDates = async (
    clientId: string,
    updates: { start_date: string | null; renewal_date: string | null }
  ) => {
    if (!supabaseActive) throw new Error('Supabase is not configured; the client was not updated.');
    const { error } = await supabaseRaw.rpc('update_client_dates', {
      p_client_id: clientId,
      p_start_date: updates.start_date,
      p_renewal_date: updates.renewal_date,
    });
    if (error) throw error;
    setClients((prev) =>
      prev.map((c) =>
        c.id === clientId ? { ...c, start_date: updates.start_date, renewal_date: updates.renewal_date } : c
      )
    );
    showNotification('Client dates updated.');
  };

  // 2a-2c. EditClientModal.tsx's broader "Edit Client" patch — name/contact/services/sales_brief/
  // contract figures, gated by the same canEditClient (lib/permissions.ts) as the dates editor.
  // Goes through the update_client_details() RPC (20261030900000_update_client_details_rpc.sql),
  // which has its own copy of this exact role gate plus the real field allow-list/validation
  // (unknown key, invalid sector/services, negative numbers, overlapping services/other_services
  // all raise there) — same reasoning as handleUpdateClientDates above for not using a direct
  // table update. Deliberately does NOT catch-and-swallow: EditClientModal needs the RPC's real
  // error message (a validation failure or a permission rejection look identical from here) to
  // display verbatim. On success, merges only the patch's own keys into local state — the RPC
  // returns void, so there's nothing else to merge, and this never touches a key the patch didn't
  // send (status, assignments, and the 10 Client Access columns are never in that patch at all —
  // EditClientModal never builds one that names them, and the RPC would reject it if it tried).
  const handleUpdateClientDetails = async (clientId: string, patch: Record<string, unknown>) => {
    if (!supabaseActive) throw new Error('Supabase is not configured; the client was not updated.');
    const { error } = await supabaseRaw.rpc('update_client_details', {
      p_client_id: clientId,
      p_patch: patch,
    });
    if (error) throw error;
    setClients((prev) => prev.map((c) => (c.id === clientId ? { ...c, ...patch } : c)));
    showNotification('Client updated.');
  };

  // 2a-3. "Client Access": general email, store platform login, social media login, ad account
  // login + setup type, and payment card details — collected during the Brief phase, rendered in
  // ClientDashboard.tsx's Service Briefs tab. All four roles gated by canAccessClientSensitiveInfo
  // (executive/head_of_technical/am_team_lead/am_agent) can edit — routed through the
  // update_client_access() RPC rather than a direct table update, since
  // clients_update_am_assignment_rls (the only general UPDATE policy on clients) doesn't cover
  // am_agent at all. The RPC re-checks the same role/own-client rule server-side and scopes the
  // write to exactly these columns. Every field is optional; leaving any/all blank is expected (the
  // client often hasn't shared them yet) and never blocks this save or anything downstream.
  //
  // update_client_access() now returns void (20261030500000_protect_client_access_columns.sql) —
  // it used to return the full persisted clients row and merge it into the shared `clients` app
  // state, which meant every one of these 10 sensitive columns briefly lived in state readable by
  // every component that consumes `clients`, for every viewer with edit rights. ClientDashboard
  // now keeps its own local copy of the just-saved values instead (see its handleSaveClientAccess);
  // this handler no longer touches `clients` state at all.
  const handleUpdateClientAccess = async (clientId: string, updates: Partial<ClientAccessFields>) => {
    if (!supabaseActive) {
      showNotification('Supabase is not configured; the client was not updated.', 'info');
      return;
    }
    try {
      const { error } = await supabaseRaw.rpc('update_client_access', {
        p_client_id: clientId,
        p_general_email: updates.general_email ?? null,
        p_general_email_password: updates.general_email_password ?? null,
        p_store_platform_username: updates.store_platform_username ?? null,
        p_store_platform_password: updates.store_platform_password ?? null,
        p_social_media_username: updates.social_media_username ?? null,
        p_social_media_password: updates.social_media_password ?? null,
        p_ad_account_username: updates.ad_account_username ?? null,
        p_ad_account_password: updates.ad_account_password ?? null,
        p_ad_account_setup_type: updates.ad_account_setup_type ?? null,
        p_payment_card_details: updates.payment_card_details ?? null,
      });
      if (error) throw error;
    } catch (err) {
      console.error('Supabase update client access error:', err);
      showNotification('Unable to save client access details.', 'info');
      return;
    }
    showNotification('Client access details updated.');
  };

  // Fetches the 10 Client Access columns via the get_client_access() RPC — the only way this app
  // ever reads them now that public.clients doesn't grant authenticated SELECT on them at all. The
  // RPC itself re-checks the role/own-client rule server-side and logs every successful call into
  // client_access_log (client_id, accessed_by, accessed_at) before returning. Never throws to its
  // caller — returns null on any failure (permission denied, network error), same non-throwing
  // convention as handleGenerateCampaignSummary; ClientDashboard treats null as "couldn't load."
  const handleFetchClientAccess = async (clientId: string): Promise<ClientAccessFields | null> => {
    if (!supabaseActive) return null;
    try {
      const { data, error } = await supabaseRaw.rpc('get_client_access', { p_client_id: clientId });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      if (!row) throw new Error('get_client_access returned no row.');
      return row as ClientAccessFields;
    } catch (err) {
      console.error('Supabase get_client_access error:', err);
      return null;
    }
  };

  // 2b-2. Invite a client to the Client Portal: creates the placeholder client_portal_users row
  // (auth_id null). The client finishes setup themselves via ClientPortalLogin.tsx's "First Time?"
  // path, which claims this row by matching its own session email — see
  // client_portal_users_claim_rls in the client_portal migration.
  const handleCreatePortalLogin = async (clientId: string, email: string) => {
    const newPortalUserPayload: ClientPortalUserRecord = {
      id: `cpu-${Date.now().toString().slice(-6)}`,
      client_id: clientId,
      auth_id: null,
      email,
      created_at: new Date().toISOString(),
    };

    if (supabaseActive) {
      const { data, error } = await supabase
        .from('client_portal_users')
        .insert([newPortalUserPayload])
        .select();
      if (error) throw error;
      setClientPortalUsers((prev) => [...prev, (data?.[0] as ClientPortalUserRecord) || newPortalUserPayload]);
    } else {
      setClientPortalUsers((prev) => [...prev, newPortalUserPayload]);
    }

    const client = clients.find((c) => c.id === clientId);
    showNotification(`Portal invite sent to ${email} for "${client?.name || clientId}".`);
  };

  // 2b-3. Remove a Client Portal login (Pending or Active): same error-shaping pattern as
  // invokeImpersonation/invokeTestIdentityAction above, against the separate
  // client-portal-login-remove function. Needed because an Active login's auth.users account
  // can only be deleted with the service-role key — see that function's own header comment for
  // why this isn't just a table delete from here.
  const handleRemovePortalLogin = async (clientId: string): Promise<void> => {
    const { data, error } = await supabaseRaw.functions.invoke('client-portal-login-remove', {
      body: { clientId },
    });
    if (error) {
      const context = error.context;
      const status = context instanceof Response ? context.status : undefined;
      let detail: string | undefined;
      if (context instanceof Response) {
        try {
          const body: unknown = await context.clone().json();
          if (body && typeof body === 'object') {
            const value = (body as Record<string, unknown>).error ?? (body as Record<string, unknown>).message;
            if (typeof value === 'string') detail = value;
          }
        } catch { /* A gateway error may not have a JSON body. */ }
      }
      console.error('Client portal login removal request failed:', {
        status, detail, errorName: error.name, errorMessage: error.message,
      });
      throw new Error(status
        ? `Request failed (HTTP ${status}): ${detail || error.message}`
        : `Request failed before an HTTP response: ${error.message}`);
    }

    setClientPortalUsers((prev) => prev.filter((pu) => pu.client_id !== clientId));
    const client = clients.find((c) => c.id === clientId);
    const removedCount = (data as { removed?: number } | null)?.removed ?? 0;
    showNotification(removedCount > 0
      ? `Portal login removed for "${client?.name || clientId}".`
      : `"${client?.name || clientId}" had no portal login to remove.`);
  };

  // 2b-4. Generate/rotate a client's no-login Portal Link (clients.portal_slug). Plain RPC, no
  // Edge Function needed — unlike Remove Portal Login above, there is no Auth account involved
  // on this path at all, so the service-role key is never required here. Rotating replaces any
  // existing slug outright: every copy of the old link stops working the moment this resolves.
  const handleGeneratePortalLink = async (clientId: string): Promise<string> => {
    if (!supabaseActive) throw new Error('Supabase is not configured; the portal link was not generated.');
    const { data, error } = await supabase.rpc('portal_rotate_slug', { p_client_id: clientId });
    if (error) throw new Error(error.message);
    const newSlug = data as string;
    setClients((prev) => prev.map((c) => (c.id === clientId ? { ...c, portal_slug: newSlug } : c)));
    return newSlug;
  };

  // 2b-5. Revoke a client's Portal Link immediately, without issuing a replacement.
  const handleRevokePortalLink = async (clientId: string): Promise<void> => {
    if (!supabaseActive) throw new Error('Supabase is not configured; the portal link was not revoked.');
    const { error } = await supabase.rpc('portal_clear_slug', { p_client_id: clientId });
    if (error) throw new Error(error.message);
    setClients((prev) => prev.map((c) => (c.id === clientId ? { ...c, portal_slug: null } : c)));
    const client = clients.find((c) => c.id === clientId);
    showNotification(`Portal link revoked for "${client?.name || clientId}".`);
  };

  // 2c. Mark a client as viewed by its assigned AM Team Lead (clears the "New" indicator)
  const handleMarkClientViewedByAMLead = async (clientId: string) => {
    const viewedAt = new Date().toISOString();

    try {
      await updatePersistedClient(clientId, { am_team_lead_viewed_at: viewedAt });
    } catch (err) {
      console.error('Supabase mark client viewed error:', err);
    }
  };

  // 2d. Mark an assignment as viewed by its assigned agent (Module 12 Phase 5 — clears the
  // "New" indicator for SEO, media buying, and social media agents)
  const handleMarkAssignmentViewed = async (assignmentId: string) => {
    const viewedAt = new Date().toISOString();

    if (supabaseActive) {
      try {
        const { error } = await supabase
          .from('assignments')
          .update({ viewed_at: viewedAt })
          .eq('id', assignmentId);
        if (error) throw error;
      } catch (err: any) {
        console.error('Supabase mark assignment viewed error:', err);
      }
    }

    setAssignments((prev) =>
      prev.map((a) => (a.id === assignmentId ? { ...a, viewed_at: viewedAt } : a))
    );
  };

  // 2e. Mark a task as viewed by its assignee (Module 12 Phase 5 — same notification concept as
  // handleMarkAssignmentViewed, for programming_agent, which has no assignments row to hang it on)
  const handleMarkTaskViewed = async (taskId: string) => {
    const viewedAt = new Date().toISOString();
    if (!supabaseActive) return;
    try {
      await markTaskViewed(taskId);
      setTaskAssignees((previous) => previous.map((row) =>
        row.task_id === taskId && row.user_id === currentUser.id && !row.viewed_at
          ? { ...row, viewed_at: viewedAt }
          : row
      ));
      markSelfWrite('task_assignees');
      setTasks((prev) => prev.map((task) =>
        task.id === taskId && task.assigned_to === currentUser.id
          ? { ...task, assignee_viewed_at: task.assignee_viewed_at || viewedAt }
          : task
      ));
      markSelfWrite('tasks');
    } catch (error) {
      console.error('Supabase mark task viewed error:', error);
    }
  };

  // Assign a service specialist (SEO / Social Media / Media Buying) to a client, by that team's lead
  const handleAssignServiceAgent = async (
    clientId: string,
    serviceType: ServiceType,
    agentId: string,
    reasonNotes?: string
  ) => {
    const existing = assignments.find((a) => a.client_id === clientId && a.service_type === serviceType);
    const assignedUser = users.find((u) => u.id === agentId);
    // A department's own Team Leader can self-assign as the responsible person (see
    // ServiceBriefsRoutingView's eligibleAgents) — in that case team_lead_id should point at
    // them, not their own manager, which manager_id would otherwise resolve to.
    const teamLeadId = isTeamLeadRole(assignedUser?.role) ? agentId : assignedUser?.manager_id || currentUser.id;

    if (existing) {
      // Reassigning to a different agent is a fresh "new client" for them — clears the
      // notification badge so it re-flags as unseen (Module 12 Phase 5).
      const viewedAt = existing.agent_id !== agentId ? null : existing.viewed_at;
      if (supabaseActive) {
        // ServiceBriefsRoutingView's handleAssignAgent only console.errors a caught rejection —
        // it never surfaces one to the user — so a real failure is handled here directly with
        // its own notification, rather than thrown to a caller that wouldn't display it.
        const { error } = await supabase
          .from('assignments')
          .update({ agent_id: agentId, reason_notes: reasonNotes || existing.reason_notes, viewed_at: viewedAt })
          .eq('id', existing.id);
        if (error) {
          console.error('Supabase assignment update error:', error);
          showNotification('Unable to assign this specialist.', 'info');
          return;
        }
      }
      setAssignments((prev) =>
        prev.map((a) =>
          a.id === existing.id
            ? { ...a, agent_id: agentId, reason_notes: reasonNotes || a.reason_notes, viewed_at: viewedAt }
            : a
        )
      );
    } else {
      const newAssignment: AssignmentRecord = {
        id: `asg-${Date.now().toString().slice(-4)}`,
        client_id: clientId,
        service_type: serviceType,
        team_lead_id: teamLeadId,
        agent_id: agentId,
        assigned_at: new Date().toISOString(),
        reason_notes: reasonNotes || null,
      };

      if (supabaseActive) {
        const { data, error } = await supabase.from('assignments').insert([newAssignment]).select();
        if (error) {
          console.error('Supabase assignment insert error:', error);
          showNotification('Unable to assign this specialist.', 'info');
          return;
        }
        setAssignments((prev) => [(data?.[0] as AssignmentRecord) || newAssignment, ...prev]);
      } else {
        setAssignments((prev) => [newAssignment, ...prev]);
      }
    }

    // Persistent notification to the newly-assigned agent — previously missing entirely (only the
    // ephemeral showNotification toast below existed). Fires only on an actual new assignment or a
    // reassignment to a different agent (not a no-op re-save of the same agent), and only once the
    // brief is already submitted — per the confirmed design, assigning before the AM has submitted
    // fires no notification yet, since there's nothing for the agent to view (canViewBriefContent
    // would still hide it from them regardless).
    const isNewOrReassignedAgent = !existing || existing.agent_id !== agentId;
    if (supabaseActive && isNewOrReassignedAgent && assignedUser && isActiveEmployee(assignedUser)) {
      const assignedBrief = briefs.find((b) => b.client_id === clientId && b.service_type === serviceType);
      if (assignedBrief?.submitted_at) {
        try {
          const { error } = await supabaseRaw.from('notifications').insert({
            id: `notif-brief-assigned-${clientId}-${serviceType}-${agentId}-${Date.now()}`,
            user_id: agentId,
            sender_id: currentUser.id,
            title: 'New Service Brief Assignment',
            message: `You have been assigned to handle the ${
              SERVICE_LABELS[serviceType] || serviceType
            } brief for a client. Check your Service Briefs queue.`,
            type: 'general',
            is_read: false,
            link_url: 'module:service_briefs',
            created_at: new Date().toISOString(),
          });
          if (error && error.code !== '23505') throw error;
        } catch (err) {
          console.error('Failed to create brief assignment notification:', err);
        }
      }
    }

    const agent = users.find((u) => u.id === agentId);
    showNotification(`Service brief assigned to specialist: ${agent?.name || agentId}`);
  };

  // Owner's 2026-12-08 request: Unassign a specialist from a client WITHOUT picking a replacement
  // at the same time — e.g. to free up their capacity first, review everyone's load, then assign
  // someone new separately. This genuinely never existed before (confirmed: no DELETE grant/RLS
  // ever existed on public.assignments — see 20270244000000_assignments_delete_unassign.sql,
  // which this relies on). Deletes the assignments row outright rather than setting agent_id to
  // null, since assignments has no "unassigned" placeholder row concept — resolveActiveClientIds
  // (src/lib/capacity.ts) and every other consumer already treat "no row" as "not assigned",
  // exactly the same as a row that was never created.
  const handleUnassignServiceAgent = async (clientId: string, serviceType: ServiceType) => {
    const existing = assignments.find((a) => a.client_id === clientId && a.service_type === serviceType);
    if (!existing) return;
    if (supabaseActive) {
      const { error } = await supabase.from('assignments').delete().eq('id', existing.id);
      if (error) {
        console.error('Supabase assignment delete error:', error);
        showNotification('Unable to unassign this specialist.', 'info');
        return;
      }
    }
    setAssignments((prev) => prev.filter((a) => a.id !== existing.id));
    showNotification('Specialist unassigned.');
  };

  // Graphic Design assignment: now a standalone service_type (per explicit product decision — a
  // client can need design work without being subscribed to Social Media at all), so it's handled
  // by the generic handleAssignServiceAgent above like any other service — no special-casing
  // needed anymore (the earlier design, where the designer rode the social_media row and needed a
  // dedicated handler to avoid colliding with the social_media_agent row, is superseded).

  // 3. Save the dynamic brief form (SEO, Social Media, Media Buying)
  const handleSaveBrief = async (briefData: {
    client_id: string;
    service_type: ServiceType;
    fields: Record<string, any>;
    version: number;
    submitted_by: string;
    custom_field_defs: BriefFieldDef[];
  }) => {
    const existingIndex = briefs.findIndex(
      (b) => b.client_id === briefData.client_id && b.service_type === briefData.service_type
    );

    let updatedBriefs: BriefRecord[] = [];
    let savedBrief: BriefRecord;

    if (existingIndex >= 0) {
      const existing = briefs[existingIndex];
      const updated: BriefRecord = {
        ...existing,
        fields: briefData.fields,
        version: existing.version + 1,
        submitted_by: briefData.submitted_by,
        custom_field_defs: briefData.custom_field_defs,
        // A materially edited brief should re-flag as unread for the relevant Team Lead, even
        // if they'd already seen an earlier version.
        team_lead_viewed_at: null,
        updated_at: new Date().toISOString(),
      };

      if (supabaseActive) {
        const { error } = await supabase
          .from('briefs')
          .update({
            fields: updated.fields,
            version: updated.version,
            submitted_by: updated.submitted_by,
            custom_field_defs: updated.custom_field_defs,
            team_lead_viewed_at: updated.team_lead_viewed_at,
            updated_at: updated.updated_at,
          })
          .eq('id', existing.id);
        if (error) {
          console.error('Supabase brief update error:', error);
          throw error;
        }
      }

      updatedBriefs = [...briefs];
      updatedBriefs[existingIndex] = updated;
      savedBrief = updated;
    } else {
      const newBrief: BriefRecord = {
        id: `brf-${Date.now().toString().slice(-4)}`,
        client_id: briefData.client_id,
        service_type: briefData.service_type,
        fields: briefData.fields,
        version: 1,
        submitted_by: briefData.submitted_by,
        custom_field_defs: briefData.custom_field_defs,
        team_lead_viewed_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      if (supabaseActive) {
        const { data, error } = await supabase.from('briefs').insert([newBrief]).select();
        if (error) {
          console.error('Supabase brief insert error:', error);
          throw error;
        }
        if (data && data[0]) {
          newBrief.id = data[0].id;
        }
      }

      updatedBriefs = [newBrief, ...briefs];
      savedBrief = newBrief;
    }

    setBriefs(updatedBriefs);

    // Append-only revision snapshot — one row per save, including this first one.
    const revision: BriefRevisionRecord = {
      id: `brfrev-${Date.now().toString().slice(-4)}`,
      brief_id: savedBrief.id,
      client_id: savedBrief.client_id,
      service_type: savedBrief.service_type,
      version: savedBrief.version,
      fields: savedBrief.fields,
      edited_by: savedBrief.submitted_by,
      edited_at: savedBrief.updated_at || new Date().toISOString(),
    };

    if (supabaseActive) {
      const { data, error } = await supabase.from('brief_revisions').insert([revision]).select();
      if (error) {
        console.error('Supabase brief revision insert error:', error);
        throw error;
      }
      if (data && data[0]) {
        revision.id = data[0].id;
      }
    }

    setBriefRevisions((prev) => [revision, ...prev]);
    showNotification('Brief documented and saved as an official version successfully.');
  };

  // 3a-1b. Explicit AM "Submit/Publish Brief" action — separate from handleSaveBrief above, which
  // only ever persists a draft. This is the one-way event that flips briefs.submitted_at, which is
  // what actually unlocks department Team Lead/Agent visibility (canViewBriefContent in
  // lib/permissions.ts, and briefs_select_rls's own "and submitted_at is not null" condition on
  // their branches — the real security boundary this UI action triggers). Left untouched by any
  // later edit to the brief (handleSaveBrief never clears it) — submitting is one-way.
  const handleSubmitBrief = async (briefId: string) => {
    const brief = briefs.find((b) => b.id === briefId);
    if (!brief) throw new Error('The brief is no longer available. Refresh and try again.');

    let submittedAt = new Date().toISOString();

    if (supabaseActive) {
      try {
        const { data, error } = await supabase
          .from('briefs')
          .update({ submitted_at: submittedAt })
          .eq('id', briefId)
          .select('id, submitted_at')
          .single();
        if (error) throw error;
        if (!data || data.id !== briefId || !data.submitted_at) {
          throw new Error('The brief submission was not persisted. Please retry or contact an administrator.');
        }
        submittedAt = data.submitted_at;
      } catch (err) {
        console.error('Supabase brief submit error:', err);
        throw err;
      }
    }

    setBriefs((prev) => prev.map((b) => (b.id === briefId ? { ...b, submitted_at: submittedAt } : b)));
    showNotification('Brief submitted — the relevant Team Leader has been notified.');

    // Notify the relevant department's Team Leader only — reuses the service_type -> team_lead
    // role mapping the renewal-alert effect already established, scoped to this one brief's
    // service_type. Never the agent — that only happens on assignment, see handleAssignServiceAgent.
    const teamLeadRole: UserRole | null =
      brief.service_type === 'seo'
        ? 'seo_team_lead'
        : brief.service_type === 'media_buying'
        ? 'media_buying_team_lead'
        : brief.service_type === 'social_media'
        ? 'social_media_team_lead'
        : null;

    if (teamLeadRole && supabaseActive && !usersLoadedFromSupabase) {
      console.warn('Skipping brief-submission team-lead notification: users not yet loaded from Supabase.');
    } else if (teamLeadRole && supabaseActive) {
      const client = clients.find((c) => c.id === brief.client_id);
      // One batched write for all of this department's active Team Leads (same ids/content as
      // before; ignoreDuplicates = ON CONFLICT DO NOTHING, so no 23505 on a re-submit).
      const rows = users
        .filter((u) => u.role === teamLeadRole && isActiveEmployee(u))
        .map((recipient) => ({
          id: `notif-brief-submitted-${briefId}-${recipient.id}`,
          user_id: recipient.id,
          sender_id: currentUser.id,
          title: 'Service Brief Submitted',
          message: `The ${SERVICE_LABELS[brief.service_type] || brief.service_type} brief for ${
            client?.name || 'a client'
          } has been submitted and is ready for review.`,
          type: 'general',
          is_read: false,
          link_url: 'module:service_briefs',
          created_at: submittedAt,
        }));
      if (rows.length > 0) {
        try {
          const { error } = await supabaseRaw
            .from('notifications')
            .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
          if (error) throw error;
        } catch (err) {
          console.error('Failed to create brief submission notifications:', err);
        }
      }
    }
  };

  // 3a-2. Global brief field schema CRUD (point 10) — brief_field_schemas_write_rls scopes who can
  // call these (exec/HoT/am_team_lead/am_agent unconditionally, department team leads scoped to
  // their own service_type). Editing here changes what every NEW brief for that service_type shows
  // going forward; existing submitted briefs' `fields` are untouched.
  const handleCreateBriefFieldSchema = async (
    row: Omit<BriefFieldSchemaRow, 'id' | 'created_at' | 'updated_at'>
  ) => {
    const newRow: BriefFieldSchemaRow = { ...row, id: `bfs-${Date.now().toString().slice(-6)}` };

    if (supabaseActive) {
      try {
        const { data, error } = await supabase.from('brief_field_schemas').insert([newRow]).select();
        if (error) throw error;
        if (data && data[0]) newRow.id = data[0].id;
      } catch (err: any) {
        console.error('Supabase error adding brief field schema:', err);
        showNotification('Unable to add this question.', 'info');
        throw err;
      }
    }

    setBriefFieldSchemaRows((prev) => [...prev, newRow]);
    showNotification('Question added to the global schema.');
  };

  const handleUpdateBriefFieldSchema = async (id: string, updates: Partial<BriefFieldSchemaRow>) => {
    if (supabaseActive) {
      try {
        const { error } = await supabase.from('brief_field_schemas').update(updates).eq('id', id);
        if (error) throw error;
      } catch (err: any) {
        console.error('Supabase error updating brief field schema:', err);
        showNotification('Unable to save this question.', 'info');
        throw err;
      }
    }

    setBriefFieldSchemaRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...updates } : r)));
    showNotification('Question updated.');
  };

  const handleDeleteBriefFieldSchema = async (id: string) => {
    if (supabaseActive) {
      try {
        const { error } = await supabase.from('brief_field_schemas').delete().eq('id', id);
        if (error) throw error;
      } catch (err: any) {
        console.error('Supabase error deleting brief field schema:', err);
        showNotification('Unable to remove this question.', 'info');
        throw err;
      }
    }

    setBriefFieldSchemaRows((prev) => prev.filter((r) => r.id !== id));
    showNotification('Question removed from the global schema.');
  };

  // 3a-3. Task type CRUD (admin screen, executive/head_of_technical only — enforced by
  // task_types_write_rls/task_types_update_rls). No delete handler: there is no DELETE policy on
  // task_types, so retiring a type is always handleUpdateTaskType(id, { is_active: false }).
  const handleCreateTaskType = async (
    row: Omit<TaskTypeRecord, 'id' | 'created_at' | 'updated_at'>
  ) => {
    const newRow: TaskTypeRecord = { ...row, id: `tt-${Date.now().toString().slice(-6)}` };

    if (supabaseActive) {
      try {
        const { data, error } = await supabase.from('task_types').insert([newRow]).select();
        if (error) throw error;
        if (data && data[0]) Object.assign(newRow, data[0]);
      } catch (err: any) {
        console.error('Supabase error adding task type:', err);
        showNotification('Unable to add this task type.', 'info');
        throw err;
      }
    }

    setTaskTypes((prev) => [...prev, newRow]);
    showNotification('Task type added.');
  };

  const handleUpdateTaskType = async (id: string, updates: Partial<TaskTypeRecord>) => {
    if (supabaseActive) {
      try {
        const { error } = await supabase.from('task_types').update(updates).eq('id', id);
        if (error) throw error;
      } catch (err: any) {
        console.error('Supabase error updating task type:', err);
        showNotification('Unable to save this task type.', 'info');
        throw err;
      }
    }

    setTaskTypes((prev) => prev.map((r) => (r.id === id ? { ...r, ...updates } : r)));
    showNotification('Task type updated.');
  };

  // 3a-4. Platform CRUD (admin screen, executive/head_of_technical only — enforced by
  // platforms_write_rls/platforms_update_rls). No delete handler: there is no DELETE policy on
  // platforms, so retiring one is always handleUpdatePlatform(id, { active: false }). Uses
  // supabaseRaw (not the mock proxy) for every write, unlike handleCreateTaskType/
  // handleUpdateTaskType above — platforms isn't one of that proxy's 4 special-cased tables, so
  // this is a deliberate consistency choice, not a functional necessity.
  const handleCreatePlatform = async (
    row: Omit<PlatformRecord, 'id' | 'created_at' | 'updated_at'>
  ) => {
    const newRow: PlatformRecord = { ...row, id: `plat-${Date.now().toString().slice(-6)}` };

    if (supabaseActive) {
      try {
        const { data, error } = await supabaseRaw.from('platforms').insert([newRow]).select();
        if (error) throw error;
        if (data && data[0]) Object.assign(newRow, data[0]);
      } catch (err: any) {
        console.error('Supabase error adding platform:', err);
        showNotification('Unable to add this platform.', 'info');
        throw err;
      }
    }

    setPlatforms((prev) => [...prev, newRow]);
    showNotification('Platform added.');
  };

  const handleUpdatePlatform = async (id: string, updates: Partial<PlatformRecord>) => {
    if (supabaseActive) {
      try {
        const { error } = await supabaseRaw.from('platforms').update(updates).eq('id', id);
        if (error) throw error;
      } catch (err: any) {
        console.error('Supabase error updating platform:', err);
        showNotification('Unable to save this platform.', 'info');
        throw err;
      }
    }

    setPlatforms((prev) => prev.map((r) => (r.id === id ? { ...r, ...updates } : r)));
    showNotification('Platform updated.');
  };

  // 3b. Mark a brief as viewed by the relevant service Team Lead (clears its "New" indicator).
  // Routed through the mark_brief_viewed() RPC rather than a direct table update — RLS is
  // row-level, not column-level, so a plain UPDATE policy scoped to "clear this timestamp" can't
  // stop the same caller from writing `fields` too. The RPC re-checks the same
  // role/service_type/client_has_service rule server-side and scopes the write to exactly this
  // one column.
  const handleMarkBriefViewedByTeamLead = async (briefId: string) => {
    if (!supabaseActive) return;
    try {
      const { data, error } = await supabaseRaw.rpc('mark_brief_viewed', { p_brief_id: briefId });
      if (error) throw error;
      const persistedBrief = data as BriefRecord;
      setBriefs((prev) => prev.map((b) => (b.id === briefId ? persistedBrief : b)));
    } catch (err) {
      console.error('Supabase mark brief viewed error:', err);
    }
  };

  // 4. Update the employee's capacity limit
  const handleUpdateUserCapacity = async (userId: string, newLimit: number) => {
    if (supabaseActive) {
      // supabaseRaw (not the legacy `supabase` proxy) + .select() — needed to actually detect an
      // RLS-filtered update: employee_manageable() (20261101700000_users_edit_scope_hardening.sql)
      // scopes a team lead's capacity-edit rights to their own department, and a row outside it
      // affects zero rows with no error at all.
      const { data, error } = await supabaseRaw
        .from('users')
        .update({ capacity_limit: newLimit })
        .eq('id', userId)
        .select();
      if (error) {
        console.error('Supabase error updating capacity_limit:', error);
        throw error;
      }
      if (!data || data.length === 0) {
        throw new Error('This employee is outside your department — you do not have permission to change their capacity limit.');
      }
    }

    setUsers((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, capacity_limit: newLimit } : u))
    );

    showNotification('Employee capacity limit updated successfully.');
  };

  // users.daily_task_target (20261115000000_daily_task_target.sql) — mirrors
  // handleUpdateUserCapacity above (same RLS-filtered-update detection pattern), but the real
  // self-edit block lives server-side in users_update_guard_trigger's new Rule 5, not just RLS
  // (see that migration's header for why RLS alone can't enforce it) — a 0-row result here can
  // mean either "outside your department" or "that's your own row," and the trigger's own raised
  // exception (surfaced via `error` instead, when it fires) gives the more specific message.
  const handleUpdateUserDailyTaskTarget = async (userId: string, target: number | null) => {
    if (supabaseActive) {
      const { data, error } = await supabaseRaw
        .from('users')
        .update({ daily_task_target: target })
        .eq('id', userId)
        .select();
      if (error) {
        console.error('Supabase error updating daily_task_target:', error);
        throw error;
      }
      if (!data || data.length === 0) {
        throw new Error('You do not have permission to change this employee\'s daily task target.');
      }
    }

    setUsers((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, daily_task_target: target } : u))
    );

    showNotification('Daily task target updated successfully.');
  };

  // Edit an existing employee's name/email/role/team — executive/head_of_technical + all 5 team
  // leads only (RLS's users_update_profile_rls enforces the same scope server-side; this is just
  // the client-side call). Email edits do NOT sync to auth.users automatically here — see the
  // confirmed design: email is only freely editable pre-provisioning; once auth_id is set,
  // changing it here updates the contact-info column only, not the login credential, and should
  // be paired with a separate service-role step if the login email must also change.
  const handleUpdateEmployee = async (
    userId: string,
    updates: { name?: string; email?: string; role?: UserRole; team?: string | null; capacity_limit?: number | null }
  ) => {
    if (supabaseActive) {
      try {
        // supabaseRaw bypasses the legacy client-side users proxy — that proxy's update
        // branch unconditionally mutates the in-memory demo array (or no-ops for a real
        // employee) and always returns error: null, never touching real Postgres.
        const { data, error } = await supabaseRaw.from('users').update(updates).eq('id', userId).select();
        if (error) throw error;
        // RLS silently filters out a row the caller isn't allowed to touch — employee_manageable()
        // (20261101700000_users_edit_scope_hardening.sql) scopes a team lead's edit rights to their
        // own department, and a row outside it affects zero rows with no error at all.
        if (!data || data.length === 0) {
          throw new Error('This employee is outside your department — you do not have permission to edit them.');
        }
      } catch (err: any) {
        // Re-thrown rather than swallowed into a generic notification — EmployeeAdminHub's own
        // edit-form catch block (handleSaveEdit) surfaces err.message directly in its error box,
        // and that needs to be the REAL error, in particular users_update_guard_trigger's specific
        // raise exception messages (self role-change blocked, out-of-department role change
        // blocked, team/manager_id restricted to exec/HoT/ai_engineer, etc.) rather than a generic
        // "Unable to save employee changes" that hides exactly why the save was rejected.
        console.error('Supabase error updating employee:', err);
        throw err;
      }
    }

    setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, ...updates } : u)));
    showNotification('Employee updated successfully.');
  };

  // Deactivate an employee (permanent, but not a hard delete — the row stays so their name still
  // displays correctly on every historical record). Two effects happen here in the app: their
  // open tasks are unassigned (point 2 — straight to the general unassigned pool, no forced
  // replacement pick) and deactivated_at is set (which every isActiveEmployee() check across the
  // app then excludes them by). The THIRD effect — banning their auth.users account so they can
  // never log in again — happens separately, out-of-band, via
  // `npm run deactivate-auth-users` (scripts/deactivateAuthUser.ts), the same service-role-only
  // pattern as provisioning. That script isn't triggered from here on purpose: it needs the
  // service-role key, which never touches the browser.
  const handleDeactivateEmployee = async (userId: string) => {
    const deactivatedAt = new Date().toISOString();

    if (supabaseActive) {
      // Deactivate the users row FIRST — if RLS rejects it (employee_manageable(),
      // 20261101700000_users_edit_scope_hardening.sql, scopes a team lead's deactivate rights to
      // their own department) this throws before the tasks unassign below ever runs, so an
      // out-of-department attempt never silently unassigns someone's open tasks while leaving
      // them active. supabaseRaw bypasses the legacy client-side tasks/users proxies — their
      // update branches unconditionally mutate in-memory demo data (or no-op for real rows) and
      // always return error: null, never touching real Postgres.
      const { data, error: userErr } = await supabaseRaw
        .from('users')
        .update({ deactivated_at: deactivatedAt })
        .eq('id', userId)
        .select();
      if (userErr) {
        console.error('Supabase error deactivating employee:', userErr);
        throw userErr;
      }
      // RLS silently filters out a row the caller isn't allowed to touch — a row outside the
      // caller's department affects zero rows with no error at all. Thrown (not swallowed into a
      // generic notification) so EmployeeAdminHub's handleDeactivate can surface the real reason
      // inline, same as handleUpdateEmployee/handleUpdateDailyLog.
      if (!data || data.length === 0) {
        throw new Error('This employee is outside your department — you do not have permission to deactivate them.');
      }

      const { error } = await supabaseRaw.from('tasks').update({ assigned_to: null }).eq('assigned_to', userId);
      if (error) {
        console.error('Supabase error unassigning tasks after deactivation:', error);
        throw error;
      }
    }

    setTasks((prev) => prev.map((t) => (t.assigned_to === userId ? { ...t, assigned_to: null } : t)));
    markSelfWrite('tasks');
    setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, deactivated_at: deactivatedAt } : u)));
    showNotification(
      'Employee deactivated. Run `npm run deactivate-auth-users` to fully lock out their login.'
    );
  };

  // Log a new capacity reading
  const handleLogCapacity = async (newLog: CapacityLogRecord) => {
    if (supabaseActive) {
      const { error } = await supabase.from('capacity_logs').insert([newLog]);
      if (error) {
        console.error('Supabase capacity_logs insert error:', error);
        throw error;
      }
    }
    setCapacityLogs((prev) => [newLog, ...prev]);
    showNotification('Capacity reading logged successfully.');
  };

  // Weekly manual-entry write path for social_insights (see
  // 20261025000000_social_insights_weekly_manual_entry.sql). Unlike handleLogCapacity above, this
  // is a genuine upsert keyed on (client_id, platform, week_start_date) — re-submitting the same
  // client/platform/week overwrites that week's numbers rather than creating a duplicate row. `id`
  // is deterministic from that same key so upserting the same week twice always targets the exact
  // same row, with no risk of colliding with another row's randomly-generated id. `date` is kept
  // equal to `week_start_date` so aggregateSocialMetrics() in reportingEngine.ts (untouched by this
  // feature) keeps matching these rows via its existing inRange(date, range) check.
  const handleLogSocialMetrics = async (
    clientId: string,
    platform: string,
    weekStartDate: string,
    metrics: { reach: number | null; engagement_rate: number | null; follower_growth: number | null }
  ) => {
    const row: SocialInsightRecord = {
      id: `si-${clientId}-${platform}-${weekStartDate}`,
      client_id: clientId,
      platform,
      date: weekStartDate,
      week_start_date: weekStartDate,
      metrics: {
        reach: metrics.reach,
        engagement_rate: metrics.engagement_rate,
        follower_growth: metrics.follower_growth,
      },
    };

    if (supabaseActive) {
      const { error } = await supabase
        .from('social_insights')
        .upsert([row], { onConflict: 'client_id,platform,week_start_date' });
      if (error) throw error;
    }

    setSocialInsights((prev) => {
      const idx = prev.findIndex(
        (i) => i.client_id === clientId && i.platform === platform && i.week_start_date === weekStartDate
      );
      if (idx === -1) return [row, ...prev];
      const next = prev.slice();
      next[idx] = row;
      return next;
    });
    showNotification("This week's social metrics were saved successfully.");
  };

  // Weekly manual-entry write path for seo_insights (see 20261028000000_seo_insights.sql) — same
  // upsert shape as handleLogSocialMetrics/handleLogMediaBuyingMetrics above, keyed on (client_id,
  // week_start_date) only: SEO has no platform dimension. `id` is deterministic from that same key
  // so upserting the same week twice always targets the exact same row.
  const handleLogSeoMetrics = async (
    clientId: string,
    weekStartDate: string,
    metrics: { organic_traffic: number | null; keywords_top10_count: number | null; backlinks_acquired: number | null }
  ) => {
    const row: SeoInsightRecord = {
      id: `sei-${clientId}-${weekStartDate}`,
      client_id: clientId,
      week_start_date: weekStartDate,
      organic_traffic: metrics.organic_traffic,
      keywords_top10_count: metrics.keywords_top10_count,
      backlinks_acquired: metrics.backlinks_acquired,
      source: 'manual',
      created_by: currentUser.id,
    };

    if (supabaseActive) {
      const { error } = await supabase
        .from('seo_insights')
        .upsert([row], { onConflict: 'client_id,week_start_date' });
      if (error) throw error;
    }

    setSeoInsights((prev) => {
      const idx = prev.findIndex((i) => i.client_id === clientId && i.week_start_date === weekStartDate);
      if (idx === -1) return [row, ...prev];
      const next = prev.slice();
      next[idx] = row;
      return next;
    });
    showNotification("This week's SEO metrics were saved successfully.");
  };

  // 5. Update task status on the shared board
  const handleUpdateTaskStatus = async (taskId: string, newStatus: TaskStatus) => {
    const existingTask = tasks.find((t) => t.id === taskId);
    // completed_at is the only reliable signal for "completed today" (the Daily Work Log's
    // auto-suggestion) and for every completion-rate/performance metric in reportingEngine.ts —
    // status alone carries no timing information. Set once when the task first becomes done
    // ('completed' or 'closed'), preserved across a later completed -> closed confirmation
    // (never overwritten or cleared by that transition), and cleared only by a real regression
    // back to a not-done status.
    const completedAt = isTaskDone(newStatus) ? existingTask?.completed_at || new Date().toISOString() : null;
    // started_at: same "set once, first time only" bookkeeping as completed_at above, triggered by
    // first entering 'in_progress' instead. Never cleared by a later status change (including a
    // regression back to 'todo'/'blocked') — actual_hours below needs the ORIGINAL start time, not
    // whenever work most recently resumed.
    const startedAt = newStatus === 'in_progress' ? existingTask?.started_at || new Date().toISOString() : existingTask?.started_at || null;
    // actual_hours is now fully auto-computed (replaces the old manual "Quick time logging" box) —
    // only (re)computed at the moment completed_at is first set; preserved as-is on every other
    // transition, including completed -> closed, so it's never silently recalculated/cleared by a
    // later, unrelated status change.
    const actualHours = completedAt && !existingTask?.completed_at
      ? computeActualHours(startedAt, completedAt)
      : existingTask?.actual_hours ?? null;
    const updates = { status: newStatus, completed_at: completedAt, started_at: startedAt, actual_hours: actualHours };

    // Was previously `supabase` (the client-side RLS-emulation proxy) — for the 'tasks' table
    // that proxy's update branch never forwards to the real database at all; it just mutates a
    // disconnected in-memory demo array and reports fabricated success. `supabaseRaw` is the
    // real, RLS-enforced client every other task mutation (handleCreateTask/handleUpdateTask)
    // already uses. On a real failure, this throws BEFORE any local state changes below, so the
    // card is never moved into the new column in the first place — callers (CrossTeamTaskBoard's
    // handleMoveStatus, DailyOperationsModule's/MyWorkHub's status handlers) already catch this
    // and show their own error toast.
    if (supabaseActive) {
      const { error } = await supabaseRaw.from('tasks').update(updates).eq('id', taskId);
      if (error) {
        console.error('Supabase task update error:', error);
        throw error;
      }
    }

    setTasks((prev) =>
      prev.map((t) => (t.id === taskId ? { ...t, ...updates } : t))
    );
    markSelfWrite('tasks');

    const taskTitle = existingTask?.title || 'Task';
    await logActivity('status_change', 'task', taskId, taskTitle, `Status updated to ${newStatus}`);

    showNotification('Task status moved and the shared board updated.');
  };

  const assertRealTaskClient = async (clientId: string) => {
    if (!clientId) throw new Error('Select a client before saving the task.');
    const { data, error } = await supabaseRaw
      .from('clients')
      .select('id')
      .eq('id', clientId)
      .maybeSingle();
    if (error) throw new Error(`Unable to verify the selected client: ${error.message}`);
    if (!data) throw new Error('The selected client no longer exists in Supabase. Choose an available client.');
  };

  // Update task details and hours
  const handleUpdateTask = async (
    taskId: string,
    updates: Partial<TaskRecord>,
    assigneeIds?: string[],
    stagedAttachments: StagedTaskAttachment[] = [],
    platformIds?: string[]
  ) => {
    const existingTask = tasks.find((t) => t.id === taskId);
    // Same completed_at/started_at/actual_hours bookkeeping as handleUpdateTaskStatus above, but
    // only when this edit actually touches status — editing title/description/done_link alone
    // shouldn't disturb any of it. actual_hours is never accepted from the caller here (it's fully
    // auto-computed now — see tasks.actual_hours's comment in types/database.ts); any actual_hours
    // the caller passed in `updates` is discarded in favor of the computed value below.
    const finalUpdates: Partial<TaskRecord> = { ...updates };
    delete finalUpdates.actual_hours;
    if ('status' in updates) {
      const newStatus = updates.status as TaskStatus;
      finalUpdates.completed_at = isTaskDone(newStatus)
        ? existingTask?.completed_at || new Date().toISOString()
        : null;
      finalUpdates.started_at = newStatus === 'in_progress'
        ? existingTask?.started_at || new Date().toISOString()
        : existingTask?.started_at || null;
      finalUpdates.actual_hours = finalUpdates.completed_at && !existingTask?.completed_at
        ? computeActualHours(finalUpdates.started_at, finalUpdates.completed_at)
        : existingTask?.actual_hours ?? null;
    }
    // Assignee membership is persisted only through set_task_assignees. Keep compatibility with
    // any older caller that still passes assigned_to, but never write that mirror column directly.
    const requestedAssigneeIds = assigneeIds ?? (
      'assigned_to' in updates ? (updates.assigned_to ? [updates.assigned_to] : []) : undefined
    );
    delete finalUpdates.assigned_to;
    delete finalUpdates.assignee_viewed_at;

    if (!supabaseActive) throw new Error('Supabase is not configured; the task was not updated.');
    if ('client_id' in finalUpdates) await assertRealTaskClient(finalUpdates.client_id || '');
    let persistedTask: TaskRecord;
    let persistedAnyChange = false;
    try {
      if (Object.keys(finalUpdates).length > 0) {
        const { data, error } = await supabaseRaw
          .from('tasks')
          .update(finalUpdates)
          .eq('id', taskId)
          .select('*')
          .single();
        if (error) throw error;
        if (!data) throw new Error('Task update returned no persisted row.');
        persistedTask = data as TaskRecord;
        persistedAnyChange = true;
      } else if (existingTask) {
        persistedTask = existingTask;
      } else {
        throw new Error('Task not found.');
      }

      if (requestedAssigneeIds) {
        await persistTaskAssignees(taskId, requestedAssigneeIds);
        persistedAnyChange = true;
        // Scoped to this one task (fetchTaskAssigneesForTasks), not a full-table refetch -- see
        // handleCreateTask's own comment on fetchTaskAssigneesForTasks above for why: editing a
        // single task's assignees never needs every other task's already-loaded rows re-fetched
        // and re-evaluated under RLS.
        const freshAssignees = await fetchTaskAssigneesForTasks([taskId]);
        setTaskAssignees((previous) => [
          ...freshAssignees,
          ...previous.filter((row) => row.task_id !== taskId),
        ]);
        markSelfWrite('task_assignees');
        const { data: refreshedTask, error: refreshError } = await supabaseRaw
          .from('tasks')
          .select('*')
          .eq('id', taskId)
          .single();
        if (refreshError) throw refreshError;
        persistedTask = refreshedTask as TaskRecord;
      }

      // Platform membership is persisted only through set_task_platforms. An explicit empty array
      // clears all platforms; undefined (the default) leaves them untouched — same convention as
      // requestedAssigneeIds above.
      if (platformIds !== undefined) {
        await persistTaskPlatforms(taskId, platformIds);
        persistedAnyChange = true;
        // Same scoping as the assignees branch just above.
        const freshPlatformLinks = await fetchTaskPlatformLinksForTasks([taskId]);
        setTaskPlatformLinks((previous) => [
          ...freshPlatformLinks,
          ...previous.filter((row) => row.task_id !== taskId),
        ]);
        markSelfWrite('task_platform_links');
      }

      setTasks((prev) => prev.map((t) => (t.id === taskId ? persistedTask : t)));
      markSelfWrite('tasks');

      const addedAttachments: TaskAttachmentRecord[] = [];
      for (const staged of stagedAttachments) {
        const rows = await addTaskAttachmentForCopies([taskId], staged);
        addedAttachments.push(...rows);
        if (rows.length > 0) persistedAnyChange = true;
      }
      if (addedAttachments.length > 0) {
        setTaskAttachments((previous) => {
          const byId = new Map(previous.map((row) => [row.id, row]));
          addedAttachments.forEach((row) => byId.set(row.id, row));
          return [...byId.values()];
        });
        markSelfWrite('task_attachments');
      }
    } catch (err) {
      console.error('Supabase task update error:', err);
      if (persistedAnyChange) {
        const detail = getErrorMessage(err, 'Unknown Supabase error.');
        throw new Error(`Some task changes were saved, but the full update did not finish: ${detail} You can retry safely.`);
      }
      throw err;
    }

    // Notify the task's creator once the assignee submits a Done Link while the task is at
    // 'completed' — the review-before-closing trigger. Fires only on the empty/null -> real
    // value transition (a stable, task-scoped id makes the insert a no-op on retry), never on a
    // later correction to an already-set link, so the creator isn't spammed.
    const submittedDoneLink =
      'done_link' in updates &&
      !existingTask?.done_link?.trim() &&
      !!persistedTask.done_link?.trim() &&
      persistedTask.status === 'completed';
    if (submittedDoneLink && persistedTask.created_by && persistedTask.created_by !== currentUser.id) {
      try {
        const { data: recipient, error: recipientError } = await supabaseRaw
          .from('users')
          .select('id, auth_id, deactivated_at')
          .eq('id', persistedTask.created_by)
          .maybeSingle();
        if (recipientError) throw recipientError;
        if (recipient && isActiveEmployee(recipient)) {
          const { error: notificationError } = await supabaseRaw.from('notifications').insert({
            id: `notif-donelink-${persistedTask.id}`,
            user_id: recipient.id,
            sender_id: currentUser.id,
            title: 'Done Link Submitted',
            message: `${currentUser.name} submitted a completion link for task "${persistedTask.title}" — ready for your review.`,
            type: 'task_updated',
            is_read: false,
            link_url: 'module:tasks',
            created_at: new Date().toISOString(),
          });
          if (notificationError && notificationError.code !== '23505') throw notificationError;
        }
      } catch (err) {
        console.error('Supabase done-link notification error:', err);
      }
    }

    const taskTitle = tasks.find(t => t.id === taskId)?.title || 'Task';
    await logActivity('update', 'task', taskId, taskTitle, 'Task details updated');

    showNotification('Task data updated successfully.');
  };

  // Manual drag-and-drop reorder within a Kanban column (CrossTeamTaskBoard.tsx, 2026-11-02) —
  // same shape as handleReorderClients. Deliberately a direct, minimal write (not routed through
  // handleUpdateTask) since reordering never touches status/completed_at/started_at/actual_hours
  // or assignees, and handleUpdateTask's bookkeeping for those would just be dead work here.
  const handleReorderTasks = async (updates: { id: string; sort_order: number }[]) => {
    if (!supabaseActive) throw new Error('Supabase is not configured; the task order was not saved.');
    try {
      await Promise.all(
        updates.map(async ({ id, sort_order }) => {
          const { error } = await supabaseRaw.from('tasks').update({ sort_order }).eq('id', id);
          if (error) throw error;
        })
      );
      setTasks((prev) =>
        prev.map((t) => {
          const match = updates.find((u) => u.id === t.id);
          return match ? { ...t, sort_order: match.sort_order } : t;
        })
      );
    } catch (err) {
      console.error('Supabase reorder tasks error:', err);
      showNotification('Unable to save the new task order.', 'info');
      throw err;
    }
  };

  // 6. Create one task copy per selected client. create_task_copy owns assignee notifications and
  // idempotency; the UI must not duplicate either behavior.
  const handleCreateTask = async (taskData: CreateTaskFormInput) => {
    if (!supabaseActive) {
      throw new Error('Supabase is not configured; the task was not created.');
    }
    for (const clientId of taskData.clientIds) await assertRealTaskClient(clientId);

    const batchId = taskData.batchId || '';
    const recovery = readTaskCreateRecovery(currentUser.id);
    if (!batchId || !recovery || recovery.batchId !== batchId) {
      throw new Error('The recoverable task batch could not be verified locally. Start a new Create operation instead of risking duplicate copies.');
    }
    const submittedInput = { ...taskData, attachments: undefined };
    if (JSON.stringify(submittedInput) !== JSON.stringify(recovery.input)) {
      throw new Error('This batch payload differs from the locked recovery record. Resume the original operation or explicitly discard it before starting a different task.');
    }

    const batchResult = await createTaskCopies(taskData);
    const persistedTasks = batchResult.tasks;
    if (persistedTasks.length > 0) {
      setTasks((previous) => [
        ...persistedTasks,
        ...previous.filter((task) => !persistedTasks.some((row) => row.id === task.id)),
      ]);
      markSelfWrite('tasks');
    }
    updateTaskCreateRecovery(currentUser.id, batchId, (current) => ({
      ...current,
      confirmedClientIds: [...new Set([...current.confirmedClientIds, ...batchResult.successfulClientIds])],
      failedClients: batchResult.failures.map((failure) => ({ clientId: failure.clientId, message: failure.message })),
    }));

    // Scoped to just the copies this call created (fetchTaskAssigneesForTasks/
    // fetchTaskPlatformLinksForTasks), not a full-table refetch -- handleCreateTask only ever
    // needs these new rows' own assignees/platforms, and re-evaluating RLS over the entire
    // task_assignees/task_platform_links tables on every single Create was confirmed (2026-12-10)
    // to be the dominant cost behind "assignees/platforms could not be refreshed: canceling
    // statement due to statement timeout" under concurrent load. The merge below keeps every
    // other task's already-loaded rows untouched and only replaces/adds rows for this batch's
    // task IDs.
    const persistedTaskIds = persistedTasks.map((task) => task.id);

    let assigneeRefreshError: string | null = null;
    try {
      const freshAssignees = await fetchTaskAssigneesForTasks(persistedTaskIds);
      setTaskAssignees((previous) => [
        ...freshAssignees,
        ...previous.filter((row) => !persistedTaskIds.includes(row.task_id)),
      ]);
      markSelfWrite('task_assignees');
    } catch (refreshError) {
      assigneeRefreshError = refreshError instanceof Error ? refreshError.message : 'Unknown Supabase error.';
    }

    // createTaskCopies already called set_task_platforms per copy (folding any failure into
    // batchResult.failures below); this only refreshes the local display state.
    let platformRefreshError: string | null = null;
    try {
      const freshPlatformLinks = await fetchTaskPlatformLinksForTasks(persistedTaskIds);
      setTaskPlatformLinks((previous) => [
        ...freshPlatformLinks,
        ...previous.filter((row) => !persistedTaskIds.includes(row.task_id)),
      ]);
      markSelfWrite('task_platform_links');
    } catch (refreshError) {
      platformRefreshError = refreshError instanceof Error ? refreshError.message : 'Unknown Supabase error.';
    }

    if (batchResult.failures.length > 0) {
      const clientLabel = (clientId: string) => clients.find((client) => client.id === clientId)?.name || clientId;
      const completedLabels = batchResult.successfulClientIds.map(clientLabel);
      const incompleteDetails = batchResult.failures
        .filter((failure) => failure.task)
        .map((failure) => `${clientLabel(failure.clientId)}: ${failure.message}`);
      const failedDetails = batchResult.failures
        .filter((failure) => !failure.task)
        .map((failure) => `${clientLabel(failure.clientId)}: ${failure.message}`);
      throw new Error([
        `Completed copies: ${completedLabels.length > 0 ? completedLabels.join(', ') : 'none'}.`,
        incompleteDetails.length > 0 ? `Saved copies needing attention: ${incompleteDetails.join(' | ')}.` : '',
        failedDetails.length > 0 ? `Copies not confirmed saved: ${failedDetails.join(' | ')}.` : '',
        assigneeRefreshError ? `Assignee display refresh also failed: ${assigneeRefreshError}.` : '',
        platformRefreshError ? `Platform display refresh also failed: ${platformRefreshError}.` : '',
        'Retry this open form without changing its task details to reuse the same batch ID without duplicating task copies.',
      ].filter(Boolean).join(' '));
    }

    if (assigneeRefreshError || platformRefreshError) {
      const detail = [assigneeRefreshError, platformRefreshError].filter(Boolean).join(' ');
      throw new Error(`${persistedTasks.length} task ${persistedTasks.length === 1 ? 'copy was' : 'copies were'} saved, but assignees/platforms could not be refreshed: ${detail} Keep this form open and refresh before retrying.`);
    }

    try {
      const addedAttachments: TaskAttachmentRecord[] = [];
      for (const staged of taskData.attachments) {
        const currentRecovery = readTaskCreateRecovery(currentUser.id);
        const descriptor = currentRecovery?.attachments.find((attachment) => attachment.id === staged.id);
        if (descriptor?.status === 'confirmed') continue;
        try {
          const rows = await addTaskAttachmentForCopies(persistedTasks.map((task) => task.id), staged);
          addedAttachments.push(...rows);
          updateTaskCreateRecovery(currentUser.id, batchId, (current) => ({
            ...current,
            attachments: current.attachments.map((attachment) => attachment.id === staged.id
              ? { ...attachment, status: 'confirmed', message: undefined }
              : attachment),
          }));
        } catch (attachmentError) {
          updateTaskCreateRecovery(currentUser.id, batchId, (current) => ({
            ...current,
            attachments: current.attachments.map((attachment) => attachment.id === staged.id
              ? {
                  ...attachment,
                  status: attachmentError instanceof TaskAttachmentMetadataError && attachmentError.metadataRetryAuthorized
                    ? 'metadata_retry'
                    : 'manual_review',
                  message: attachmentError instanceof Error ? attachmentError.message : 'Unknown attachment error.',
                }
              : attachment),
          }));
          throw attachmentError;
        }
      }
      setTaskAttachments((previous) => {
        const byId = new Map(previous.map((row) => [row.id, row]));
        addedAttachments.forEach((row) => byId.set(row.id, row));
        return [...byId.values()];
      });
      markSelfWrite('task_attachments');
    } catch (attachmentError) {
      const detail = attachmentError instanceof Error ? attachmentError.message : 'Unknown Supabase error.';
      throw new Error(`${persistedTasks.length} task ${persistedTasks.length === 1 ? 'copy was' : 'copies were'} saved, but attachment processing did not finish: ${detail}`);
    }

    const completedRecovery = readTaskCreateRecovery(currentUser.id);
    const clientsComplete = taskData.clientIds.every((clientId) => completedRecovery?.confirmedClientIds.includes(clientId));
    const attachmentsComplete = completedRecovery?.attachments.every((attachment) => attachment.status === 'confirmed') ?? false;
    if (!clientsComplete || !attachmentsComplete) {
      throw new Error('The task copies were saved, but the local recovery record is not fully confirmed. Refresh and resume this batch.');
    }
    clearTaskCreateRecovery(currentUser.id, batchId);

    await Promise.all(persistedTasks.map((task) =>
      logActivity('create', 'task', task.id, task.title, `Created task for team: ${task.team}`)
    ));
  };

  // 6b. Post a task comment or reply (parent_comment_id set for a reply,
  // capped at 3 levels total by a DB trigger)
  const handleAddTaskComment = async (
    taskId: string,
    body: string,
    parentCommentId?: string | null
  ) => {
    const newCommentPayload: TaskCommentRecord = {
      id: `cmt-${Date.now().toString().slice(-4)}`,
      task_id: taskId,
      parent_comment_id: parentCommentId || null,
      author_id: currentUser.id,
      body,
      created_at: new Date().toISOString(),
    };

    if (supabaseActive) {
      try {
        const { data, error } = await supabase
          .from('task_comments')
          .insert([newCommentPayload])
          .select();
        if (error) throw error;
        if (data && data[0]) {
          setTaskComments((prev) => [...prev, data[0] as TaskCommentRecord]);
        } else {
          setTaskComments((prev) => [...prev, newCommentPayload]);
        }
        markSelfWrite('task_comments');
      } catch (err) {
        console.error('Supabase task comment insert error:', err);
        setTaskComments((prev) => [...prev, newCommentPayload]);
      }
    } else {
      setTaskComments((prev) => [...prev, newCommentPayload]);
    }
  };

  // 6c. Edit your own comment's body (sets edited_at)
  // Neither TaskCommentThread caller awaits or catches these (both are fire-and-forget onClick
  // handlers) — a thrown error here would surface only as an unhandled promise rejection, never
  // to the user. Failures are therefore handled here directly: a real error shows its own
  // notification and returns before touching local state, rather than throwing to a caller that
  // can't display it.
  const handleEditTaskComment = async (commentId: string, body: string) => {
    const updates: Partial<TaskCommentRecord> = { body, edited_at: new Date().toISOString() };

    if (supabaseActive) {
      const { error } = await supabase.from('task_comments').update(updates).eq('id', commentId);
      if (error) {
        console.error('Supabase task comment update error:', error);
        showNotification('Unable to save the edited comment.', 'info');
        return;
      }
    }

    setTaskComments((prev) =>
      prev.map((c) => (c.id === commentId ? { ...c, ...updates } : c))
    );
    markSelfWrite('task_comments');
  };

  // 6d. Soft-delete your own comment (sets deleted_at — never a real DELETE,
  // so any replies stay attached to a real row instead of orphaning)
  const handleDeleteTaskComment = async (commentId: string) => {
    const updates: Partial<TaskCommentRecord> = { deleted_at: new Date().toISOString() };

    if (supabaseActive) {
      const { error } = await supabase.from('task_comments').update(updates).eq('id', commentId);
      if (error) {
        console.error('Supabase task comment delete error:', error);
        showNotification('Unable to delete the comment.', 'info');
        return;
      }
    }

    setTaskComments((prev) =>
      prev.map((c) => (c.id === commentId ? { ...c, ...updates } : c))
    );
    markSelfWrite('task_comments');
  };

  // 6e. Upload a file attachment to a task. Unlike every other entity in
  // this app, there is no local/demo-mode fallback for this — file bytes
  // can't be represented in the in-memory mock-data system, only a real
  // Supabase Storage bucket can hold them.
  const handleUploadTaskAttachment = async (taskId: string, file: File) => {
    if (!supabaseActive) {
      showNotification('File attachments require a connected Supabase backend.', 'info');
      return;
    }

    const rows = await addTaskAttachmentForCopies(
      [taskId],
      { id: crypto.randomUUID(), file }
    );
    setTaskAttachments((previous) => [...previous, ...rows]);
    markSelfWrite('task_attachments');
    showNotification(`"${file.name}" attached successfully.`);
  };

  // 6f. Delete your own attachment — removes both the Storage object and
  // its metadata row (a real delete, not soft: nothing references an
  // attachment as a parent, so there's no orphaning concern like comments
  // have).
  // TaskAttachmentList's onDelete is a fire-and-forget onClick, never awaited or caught by its
  // caller — a thrown error here would only ever surface as an unhandled promise rejection, so a
  // real failure is handled here directly instead, before any local state changes.
  const handleDeleteTaskAttachment = async (attachmentId: string) => {
    const attachment = taskAttachments.find((a) => a.id === attachmentId);
    if (!attachment) return;

    if (!supabaseActive) return;
    try {
      const finalStoragePath = await deleteTaskAttachmentReference(attachmentId);
      setTaskAttachments((prev) => prev.filter((a) => a.id !== attachmentId));
      markSelfWrite('task_attachments');
      if (finalStoragePath) await removeTaskAttachmentObject(finalStoragePath);
    } catch (error) {
      console.error('Supabase attachment delete error:', error);
      showNotification(error instanceof Error ? error.message : 'Unable to delete this attachment.', 'info');
    }
  };

  // Task hard delete (delete_tasks() RPC, 20261113000000_task_hard_delete.sql) — executive/
  // head_of_technical only, gated in CrossTeamTaskBoard.tsx via canHardDeleteTasks
  // (lib/permissions.ts); the RPC re-checks the same role gate server-side regardless. Deletes
  // the given task ids AND their full subtree (descendants via parent_task_id) — logActivity
  // fires once per id the caller actually requested (not per descendant pulled in), using each
  // one's title captured before the delete removes it.
  const handleHardDeleteTasks = async (taskIds: string[]) => {
    if (!supabaseActive) throw new Error('Supabase is not configured; no task was deleted.');
    const requestedTitles = new Map(taskIds.map((id) => [id, tasks.find((t) => t.id === id)?.title || id]));
    const result = await deleteTasks(taskIds);
    const deletedIds = new Set(result.deletedTaskIds);
    setTasks((prev) => prev.filter((t) => !deletedIds.has(t.id)));
    setTaskComments((prev) => prev.filter((c) => !deletedIds.has(c.task_id)));
    setTaskAttachments((prev) => prev.filter((a) => !deletedIds.has(a.task_id)));
    setTaskAssignees((prev) => prev.filter((ta) => !deletedIds.has(ta.task_id)));
    setTaskPlatformLinks((prev) => prev.filter((link) => !deletedIds.has(link.task_id)));
    markSelfWrite('tasks');
    markSelfWrite('task_comments');
    markSelfWrite('task_attachments');
    markSelfWrite('task_assignees');
    markSelfWrite('task_platform_links');
    for (const id of taskIds) {
      if (deletedIds.has(id)) await logActivity('delete', 'task', id, requestedTitles.get(id) || id);
    }
    showNotification(
      result.totalDeletedCount > 1
        ? `${result.totalDeletedCount} tasks deleted permanently.`
        : 'Task deleted permanently.'
    );
  };

  // Duplicate (CrossTeamTaskBoard.tsx's bulk-action toolbar; also usable for a single task).
  // Goes through createTaskCopies() -> create_task_copy() directly — the SAME RPC, SAME
  // tasks_insert_rls, and SAME set_task_assignees()/set_task_platforms() calls any other task
  // creation uses — not handleCreateTask()/onCreateTask, whose batchId + localStorage recovery
  // bookkeeping (taskCreateRecovery.ts) exists purely for the interactive multi-step Create Task
  // FORM's own crash-recovery, and has nothing to verify for a one-shot programmatic duplicate.
  // created_by is always the current caller (create_task_copy() sets it via app_user_id() itself);
  // status is always 'todo' (hardcoded in that same RPC); comments/attachments/done_link are
  // never copied because the new row starts with none of those by construction. estimated_hours,
  // task_type, and platform links ARE copied, beyond the literal "title/description/priority/
  // date/client/team/type/assignees" list — treated as the same kind of pre-work configuration
  // task_type already is, not accumulated-during-execution data like actual_hours/comments/
  // attachments/done_link (which are never copied).
  //
  // includeSubtasks duplicates the FULL subtree (any depth — same definition delete_tasks() and
  // computeTaskDeletionPreview() already use), each duplicated subtask's parent_task_id repointed
  // at its OWN duplicated parent (idMap), processed in collectDescendantTaskIds()'s own walk
  // order (parent before its children) so that mapping is always already known.
  // targetStatus defaults to 'todo' (the ordinary Duplicate action, Table view bulk toolbar).
  // Moving an existing task onto the Edit column never routes through here — see
  // handleCreateEditSubtask below, which makes the copy a SUBTASK of the original (owner's final
  // design, 2026-11-18) rather than a sibling duplicate. This function's own 'edit' targetStatus
  // option is unused for now but left in place since it's harmless and generic.
  const handleDuplicateTask = async (taskId: string, includeSubtasks: boolean, targetStatus: TaskStatus = 'todo'): Promise<void> => {
    if (!supabaseActive) throw new Error('Supabase is not configured; the task was not duplicated.');
    const sourceTask = tasks.find((t) => t.id === taskId);
    if (!sourceTask) throw new Error('Task not found.');

    const idsToDuplicate = includeSubtasks ? [taskId, ...collectDescendantTaskIds(taskId, tasks)] : [taskId];
    const idMap = new Map<string, string>();

    for (const sourceId of idsToDuplicate) {
      const source = tasks.find((t) => t.id === sourceId);
      if (!source) continue; // Shouldn't happen — defensive only.

      const assigneeIds = resolveTaskAssigneeIds(source.id, taskAssignees, source.assigned_to);
      const platformIds = taskPlatformLinks.filter((link) => link.task_id === source.id).map((link) => link.platform_id);
      const newParentId = source.parent_task_id ? idMap.get(source.parent_task_id) ?? null : null;

      const result = await createTaskCopies({
        clientIds: [source.client_id],
        assigneeIds,
        title: source.title,
        description: source.description,
        team: source.team || '',
        dueDate: source.due_date,
        priority: source.priority,
        estimatedHours: source.estimated_hours ?? undefined,
        taskType: source.task_type ?? undefined,
        taskTypeOther: source.task_type_other ?? undefined,
        parentTaskId: newParentId,
        platformIds,
        // Only the duplicated task itself starts in the target status — a duplicated SUBTASK
        // (includeSubtasks) always starts 'todo' like any other fresh subtask, since dragging a
        // parent into Edit doesn't mean every descendant is also "ready for editing."
        status: sourceId === taskId ? targetStatus : 'todo',
      });

      if (result.tasks.length === 0) {
        throw new Error(result.failures[0]?.message || `Unable to duplicate "${source.title}".`);
      }
      const newTask = result.tasks[0];
      idMap.set(sourceId, newTask.id);
      // Owner's 2026-12-02 report: Duplicate Task showed up TWICE in the board, but a page
      // refresh (a real fetch) showed only one — meaning only one row ever existed in the
      // database. This is the same race handleCreateTask already guards against just above:
      // createTaskCopies's INSERT can trigger this client's own Realtime echo (applyTaskRealtimeChange)
      // before markSelfWrite below has a chance to suppress it, so that echo can already have
      // added this exact row to `tasks` by the time this line runs. Without the id check here,
      // this would blindly prepend a SECOND entry with the same id instead of recognizing it's
      // already there.
      setTasks((prev) => (prev.some((t) => t.id === newTask.id) ? prev : [newTask, ...prev]));
      markSelfWrite('tasks');
    }

    // Scoped to just the copies this call created (idMap's values -- one per duplicated task,
    // several when includeSubtasks duplicates a whole subtree), not a full-table refetch -- same
    // reasoning as handleCreateTask's own fetchTaskAssigneesForTasks/fetchTaskPlatformLinksForTasks
    // comment above.
    const duplicatedTaskIds = Array.from(idMap.values());
    const freshAssignees = await fetchTaskAssigneesForTasks(duplicatedTaskIds);
    setTaskAssignees((previous) => [
      ...freshAssignees,
      ...previous.filter((row) => !duplicatedTaskIds.includes(row.task_id)),
    ]);
    markSelfWrite('task_assignees');
    const freshPlatformLinks = await fetchTaskPlatformLinksForTasks(duplicatedTaskIds);
    setTaskPlatformLinks((previous) => [
      ...freshPlatformLinks,
      ...previous.filter((row) => !duplicatedTaskIds.includes(row.task_id)),
    ]);
    markSelfWrite('task_platform_links');
    await logActivity('create', 'task', idMap.get(taskId) || taskId, `Duplicate of: ${sourceTask.title}`);
  };

  // Owner decision (2026-11-18, final design for Designer Tasks point 3): moving an EXISTING task
  // into the Edit column creates a new copy, status 'edit' — but unlike the first draft (shipped
  // 2026-11-16, reverted 2026-11-17 for being confusing: an independent, unrelated-looking row),
  // this copy is parented to the ORIGINAL task itself (parent_task_id = task.id), using the
  // already-existing Subtasks system (SubtaskList, up to 3 levels deep) rather than inventing a
  // new relationship. The original task's own row — status, KPI/workload history — is untouched;
  // only the new subtask gets created. This is deliberately NOT handleDuplicateTask (which copies
  // the SOURCE's own parent_task_id, i.e. makes a sibling) — here the source becomes the parent.
  // The existing "Subtasks: done/total" counter (already shown on every card and in Task Details)
  // is the intended visibility for a Head of Technical to judge, case by case, whether a given
  // task's edit history has piled up enough to warrant being counted as separate new work — no
  // separate automated threshold/metric is introduced for that judgment call.
  const handleCreateEditSubtask = async (task: TaskRecord): Promise<void> => {
    if (!supabaseActive) throw new Error('Supabase is not configured; the task was not duplicated.');
    const assigneeIds = resolveTaskAssigneeIds(task.id, taskAssignees, task.assigned_to);
    const platformIds = taskPlatformLinks.filter((link) => link.task_id === task.id).map((link) => link.platform_id);

    const result = await createTaskCopies({
      clientIds: [task.client_id],
      assigneeIds,
      title: task.title,
      description: task.description,
      team: task.team || '',
      dueDate: task.due_date,
      priority: task.priority,
      estimatedHours: task.estimated_hours ?? undefined,
      taskType: task.task_type ?? undefined,
      taskTypeOther: task.task_type_other ?? undefined,
      parentTaskId: task.id,
      platformIds,
      status: 'edit',
    });

    if (result.tasks.length === 0) {
      throw new Error(result.failures[0]?.message || `Unable to create an Edit subtask for "${task.title}".`);
    }
    const newTask = result.tasks[0];
    // Same same-row-twice race as handleDuplicateTask just above — see its own comment.
    setTasks((prev) => (prev.some((t) => t.id === newTask.id) ? prev : [newTask, ...prev]));
    markSelfWrite('tasks');
    // Scoped to just the new subtask (same reasoning as handleCreateTask/handleDuplicateTask
    // above), not a full-table refetch.
    const freshAssignees = await fetchTaskAssigneesForTasks([newTask.id]);
    setTaskAssignees((previous) => [
      ...freshAssignees,
      ...previous.filter((row) => row.task_id !== newTask.id),
    ]);
    markSelfWrite('task_assignees');
    const freshPlatformLinks = await fetchTaskPlatformLinksForTasks([newTask.id]);
    setTaskPlatformLinks((previous) => [
      ...freshPlatformLinks,
      ...previous.filter((row) => row.task_id !== newTask.id),
    ]);
    markSelfWrite('task_platform_links');
    await logActivity('create', 'task', newTask.id, `Edit subtask of: ${task.title}`);
  };

  // Client merge (merge_clients() RPC, 20261114000000_merge_clients.sql) — executive/
  // head_of_technical only, gated in CrossTeamTaskBoard.tsx via canMergeClients
  // (lib/permissions.ts); the RPC re-checks the same role gate server-side regardless. The RPC
  // discovers and repoints every table with a foreign key to clients at runtime — far more state
  // than this component tracks individually (tasks, assignments, contracts, insights, reports,
  // ...) — so rather than hand-patching each affected array, a full loadData() refetch keeps
  // every piece of local state honestly in sync with what the merge actually did server-side.
  // Sequential: each duplicate is its own merge_clients() call. Stops at the first failure —
  // whatever succeeded before that point stays merged (loadData() below picks it all up), and the
  // return value tells the modal exactly where it stopped so it can show "done" vs "not done".
  const handleMergeClients = async (
    keepId: string,
    duplicateIds: string[]
  ): Promise<{ succeeded: string[]; failed: { id: string; error: string } | null }> => {
    if (!supabaseActive) throw new Error('Supabase is not configured; no clients were merged.');
    const succeeded: string[] = [];
    let failed: { id: string; error: string } | null = null;
    for (const duplicateId of duplicateIds) {
      const { error } = await supabaseRaw.rpc('merge_clients', { p_keep_id: keepId, p_duplicate_id: duplicateId });
      if (error) {
        failed = { id: duplicateId, error: error.message || 'Unable to merge this client.' };
        break;
      }
      succeeded.push(duplicateId);
    }
    if (succeeded.length > 0) await loadData();
    showNotification(
      failed
        ? `${succeeded.length} client(s) merged; stopped before merging the rest.`
        : 'Clients merged permanently.',
      failed ? 'info' : undefined
    );
    return { succeeded, failed };
  };

  // Read-only dry run (merge_clients_preview() RPC) — called by MergeClientsModal once per
  // candidate duplicate before the actual merge, to show what will move/be deleted.
  const handlePreviewMergeClients = async (
    keepId: string,
    duplicateId: string
  ): Promise<Record<string, { moved?: number; deleted_duplicates?: number; count?: number }>> => {
    const { data, error } = await supabaseRaw.rpc('merge_clients_preview', { p_keep_id: keepId, p_duplicate_id: duplicateId });
    if (error) throw error;
    return (data || {}) as Record<string, { moved?: number; deleted_duplicates?: number; count?: number }>;
  };

  // 7. Document a daily activity report (Daily Log)
  // Returns the persisted row's id — needed by the caller (DailyOperationsModule.tsx/
  // MyWorkHub.tsx) to then attach any staged files to this specific row via
  // handleUploadDailyLogAttachment, which must happen AFTER the row exists (daily_log_attachments'
  // own FK + RLS both require it).
  const handleCreateDailyLog = async (logData: {
    user_id: string;
    date: string;
    summary_text: string;
    linked_task_ids: string[];
    client_id?: string | null;
  }): Promise<string> => {
    const newLogPayload: DailyLogRecord = {
      // Date.now() alone collides when the multi-client create form fires several inserts in the
      // same Promise.allSettled batch (DailyOperationsModule.tsx/MyWorkHub.tsx) — those calls
      // share the same millisecond since there's no await between them. Same fix as the cl-/usr-
      // id schemes elsewhere in this file (e.g. handleBulkAddClient/handleAddEmployee).
      id: `log-${Date.now().toString().slice(-4)}-${Math.random().toString(36).slice(2, 6)}`,
      user_id: logData.user_id,
      date: logData.date,
      summary_text: logData.summary_text,
      linked_task_ids: logData.linked_task_ids,
      client_id: logData.client_id ?? null,
      created_at: new Date().toISOString(),
    };

    if (supabaseActive) {
      const { data, error } = await supabaseRaw.from('daily_logs').insert([newLogPayload]).select();
      if (error) {
        console.error('Supabase daily_logs insert error:', error);
        throw error;
      }
      const persisted = (data?.[0] as DailyLogRecord) || newLogPayload;
      setDailyLogs((prev) => [persisted, ...prev]);
      showNotification('Daily activity report logged and saved successfully.');
      return persisted.id;
    }

    setDailyLogs((prev) => [newLogPayload, ...prev]);
    showNotification('Daily activity report logged and saved successfully.');
    return newLogPayload.id;
  };

  // Edit own daily_logs row — the column-level grant (20261101200000_daily_logs_edit_own.sql)
  // only allows date/summary_text/linked_task_ids/client_id, so this payload must never include
  // id/user_id/created_at or the UPDATE is rejected outright. RLS (daily_logs_update_own_rls)
  // separately enforces the author-only, 7-day-since-created_at window the UI already checks via
  // lib/dailyLogs.ts's canEditOwnDailyLog before ever offering the Edit button.
  const handleUpdateDailyLog = async (
    logId: string,
    updates: { date: string; summary_text: string; linked_task_ids: string[]; client_id: string | null }
  ) => {
    const payload = {
      date: updates.date,
      summary_text: updates.summary_text,
      linked_task_ids: updates.linked_task_ids,
      client_id: updates.client_id,
    };

    if (supabaseActive) {
      const { data, error } = await supabaseRaw.from('daily_logs').update(payload).eq('id', logId).select();
      if (error) {
        console.error('Supabase daily_logs update error:', error);
        throw error;
      }
      // RLS silently filters out a row the caller isn't allowed to touch — a stale or
      // someone-else's/past-the-window log UPDATE affects zero rows with no error at all. Only
      // ever reflect what the database actually changed, never an optimistic local guess.
      if (!data || data.length === 0) {
        throw new Error(
          'This log could not be updated. The 7-day edit window may have passed, or you are not its author.'
        );
      }
      const updated = data[0] as DailyLogRecord;
      setDailyLogs((prev) => prev.map((l) => (l.id === logId ? updated : l)));
    } else {
      setDailyLogs((prev) => prev.map((l) => (l.id === logId ? { ...l, ...payload } : l)));
    }
  };

  // Delete own daily_logs row — same author-only, 7-day window as the update above
  // (daily_logs_delete_own_rls).
  const handleDeleteDailyLog = async (logId: string) => {
    if (supabaseActive) {
      const { data, error } = await supabaseRaw.from('daily_logs').delete().eq('id', logId).select();
      if (error) {
        console.error('Supabase daily_logs delete error:', error);
        throw error;
      }
      // Same RLS-silently-filtered-zero-rows case as the update above — a DELETE outside the
      // window or by a non-author matches nothing, succeeds with no error, and returns no rows.
      if (!data || data.length === 0) {
        throw new Error(
          'This log could not be deleted. The 7-day window may have passed, or you are not its author.'
        );
      }
    }
    setDailyLogs((prev) => prev.filter((l) => l.id !== logId));
  };

  // 8. Document an extra note or blocker (Extra Notes)
  const handleCreateExtraNote = async (noteData: {
    user_id: string;
    date: string;
    note_text: string;
    category: string;
  }) => {
    const newNotePayload: ExtraNoteRecord = {
      id: `note-${Date.now().toString().slice(-4)}`,
      user_id: noteData.user_id,
      date: noteData.date,
      note_text: noteData.note_text,
      category: noteData.category,
      created_at: new Date().toISOString(),
    };

    if (supabaseActive) {
      const { data, error } = await supabase.from('extra_notes').insert([newNotePayload]).select();
      if (error) {
        console.error('Supabase extra_notes insert error:', error);
        throw error;
      }
      setExtraNotes((prev) => [(data?.[0] as ExtraNoteRecord) || newNotePayload, ...prev]);
    } else {
      setExtraNotes((prev) => [newNotePayload, ...prev]);
    }
  };

  // Edit own extra_notes row — same author-only, 7-day window as daily_logs
  // (extra_notes_update_own_rls, 20261215200000_extra_notes_edit_own.sql).
  const handleUpdateExtraNote = async (
    noteId: string,
    updates: { date: string; note_text: string; category: string }
  ) => {
    if (supabaseActive) {
      const { data, error } = await supabaseRaw.from('extra_notes').update(updates).eq('id', noteId).select();
      if (error) {
        console.error('Supabase extra_notes update error:', error);
        throw error;
      }
      // RLS silently filters out a row the caller isn't allowed to touch — a stale or
      // someone-else's/past-the-window note UPDATE affects zero rows with no error at all. Only
      // ever reflect what the database actually changed, never an optimistic local guess.
      if (!data || data.length === 0) {
        throw new Error(
          'This note could not be updated. The 7-day edit window may have passed, or you are not its author.'
        );
      }
      const updated = data[0] as ExtraNoteRecord;
      setExtraNotes((prev) => prev.map((n) => (n.id === noteId ? updated : n)));
    } else {
      setExtraNotes((prev) => prev.map((n) => (n.id === noteId ? { ...n, ...updates } : n)));
    }
  };

  // Delete own extra_notes row — same author-only, 7-day window as the update above.
  const handleDeleteExtraNote = async (noteId: string) => {
    if (supabaseActive) {
      const { data, error } = await supabaseRaw.from('extra_notes').delete().eq('id', noteId).select();
      if (error) {
        console.error('Supabase extra_notes delete error:', error);
        throw error;
      }
      // Same RLS-silently-filtered-zero-rows case as the update above — a DELETE outside the
      // window or by a non-author matches nothing, succeeds with no error, and returns no rows.
      if (!data || data.length === 0) {
        throw new Error(
          'This note could not be deleted. The 7-day window may have passed, or you are not its author.'
        );
      }
    }
    setExtraNotes((prev) => prev.filter((n) => n.id !== noteId));
  };

  // 8b. Generate a period-over-period comparison (Reporting Engine) — either a single client, or
  // an agent's pooled client set (that agent's own "all my clients" report, or a team lead
  // generating one for a specific direct report).
  // Returns the saved row (or null if nothing was generated/saved) so callers beyond the plain
  // "Generate Comparison"/"Generate Period Report" button — the new pre-row "Generate AI Summary"
  // entry points in ReportsAndComparisonsTab/UnifiedReportPanel — can compute-and-write on demand
  // and immediately use the fresh result for an ai-router payload, all as one click, without a
  // second copy of this metrics-computation/write logic anywhere. Every existing caller already
  // just awaits this and ignores the resolved value, so widening it from Promise<void> is additive.
  const handleGenerateComparison = async (
    scope: ReportScope,
    mode: ReportMode,
    granularity: ComparisonGranularity | 'custom',
    custom?: { currentRange: DateRange; previousRange?: DateRange }
  ): Promise<ClientComparisonRecord | null> => {
    let current: ComparisonPeriod;
    let previous: ComparisonPeriod | undefined;

    if (granularity === 'custom' && custom) {
      current = customPeriod(custom.currentRange);
      previous = custom.previousRange ? customPeriod(custom.previousRange) : undefined;
    } else {
      const resolved = resolveComparisonPeriods(granularity as ComparisonGranularity);
      current = resolved.current;
      previous = resolved.previous;
    }

    if (mode === 'comparison' && !previous) return null;

    let scopedClients: ClientRecord[];
    let serviceFilter: ServiceType[] | undefined;
    let scopeLabel: string;

    if (scope.type === 'client') {
      const client = clients.find((c) => c.id === scope.clientId);
      if (!client) return null;
      scopedClients = [client];
      // Combined-scope item C: a department agent/team lead generating for a single client must
      // only ever compute their own department's services — AM/leadership roles (undefined here,
      // per serviceFilterForRole) keep generating every subscribed service, exactly as before this
      // change. Previously this branch never set a filter at all, so ANY caller (including a
      // department role, once let into this UI) would compute and write every service's metrics —
      // see the merge logic below for why that alone still wasn't enough to make this safe.
      serviceFilter = serviceFilterForRole(currentUser.role);
      scopeLabel = client.name;
    } else {
      const subject = users.find((u) => u.id === scope.agentId);
      if (!subject) return null;
      scopedClients = resolveClientsForSubject(subject, clients, assignments);
      serviceFilter = serviceFilterForRole(subject.role);
      scopeLabel = subject.name;
    }

    if (scopedClients.length === 0) {
      showNotification('No clients found for this scope — nothing to report on.', 'info');
      return null;
    }

    // Every "Generate AI Summary"/"Generate Comparison" click must compute over data read fresh
    // from the database, not whatever's been sitting in this tab's React state since the last
    // loadData() run — otherwise a stale browser tab silently produces stale metrics even though
    // the click itself always triggers a real (re)generation now (see ReportsHub.tsx's/
    // ClientDashboard.tsx's own ensureComparisonForSummary — the reuse-shortcut was removed there,
    // but reused *input data* here would have reintroduced the same staleness one level down).
    // setClients/setCampaigns/etc. are intentionally NOT called here: React state updates are
    // async, so the freshly-fetched arrays below — not the state setters — are what this
    // generation actually uses; keeping them local avoids a half-applied global state update for a
    // scope narrower than the full client list.
    // KNOWN GAP, accepted for this phase: `assignments` (which resolveClientsForSubject above used
    // to decide which clients belong to an agent-scoped subject) is not refetched here — only the
    // five inputs this function's own metrics computation reads (clients, campaigns, tasks,
    // social_insights, seo_insights) are. Membership itself going live too is a separate change.
    //
    // 2026-12-12 fix (found during the reports/insights unbounded-fetch audit, PR #476's own
    // follow-up): social_insights/seo_insights here were still select('*').in('client_id', ...)
    // with NO date bound at all — every week of history ever logged for every scoped client, on
    // every single "Generate AI Summary"/"Generate Comparison" click. This predates #476 (added
    // 2026-10-20) and wasn't one of the call sites that PR touched. Still must stay a FRESH
    // from-the-database read, not state (see this function's own comment above on why the
    // reuse-shortcut was removed), but it only ever needs the exact period(s) being
    // compared/summarized — bounded below to current/previous's own combined date range, same
    // week_start_date column ensureSocialInsightsSince/ensureSeoInsightsSince already window on.
    const periodWindowStart = previous && previous.range.start < current.range.start
      ? previous.range.start
      : current.range.start;
    const periodWindowEnd = previous && previous.range.end > current.range.end
      ? previous.range.end
      : current.range.end;

    let freshClients = scopedClients;
    let freshCampaigns = campaigns;
    let freshTasks = tasks;
    let freshSocialInsights = socialInsights;
    let freshSeoInsights = seoInsights;

    if (supabaseActive) {
      const clientIds = scopedClients.map((c) => c.id);
      const [clientsRes, campaignsRes, tasksRes, socialRes, seoRes] = await Promise.all([
        supabaseRaw.from('clients').select(NON_SENSITIVE_CLIENT_COLUMNS).in('id', clientIds),
        supabaseRaw.from('campaigns').select('*').in('client_id', clientIds),
        supabaseRaw.from('tasks').select('*').in('client_id', clientIds),
        // 'date', not 'week_start_date', for social_insights — matches refreshSocialInsights's own
        // windowing column and aggregateSocialMetrics's own inRange(i.date, range) filter below.
        supabase.from('social_insights').select('*').in('client_id', clientIds)
          .gte('date', periodWindowStart).lte('date', periodWindowEnd),
        // seo_insights windows by week_start_date instead — matches refreshSeoInsights and
        // aggregateSeoMetrics's own inRange(i.week_start_date, range) filter below.
        supabase.from('seo_insights').select('*').in('client_id', clientIds)
          .gte('week_start_date', periodWindowStart).lte('week_start_date', periodWindowEnd),
      ]);
      const fetchError =
        clientsRes.error || campaignsRes.error || tasksRes.error || socialRes.error || seoRes.error;
      if (fetchError) {
        console.error('Fresh-data fetch for comparison/period-summary generation failed:', fetchError);
        showNotification('Unable to read fresh data for this report — nothing was generated.', 'info');
        return null;
      }
      freshClients = (clientsRes.data as ClientRecord[]) || [];
      freshCampaigns = (campaignsRes.data as CampaignRecord[]) || [];
      freshTasks = (tasksRes.data as TaskRecord[]) || [];
      freshSocialInsights = (socialRes.data as SocialInsightRecord[]) || [];
      freshSeoInsights = (seoRes.data as SeoInsightRecord[]) || [];
    }

    const result =
      mode === 'comparison'
        ? generateClientComparison(freshClients, current, previous!, freshCampaigns, freshTasks, freshSocialInsights, freshSeoInsights, serviceFilter)
        : generatePeriodSummary(freshClients, current, freshCampaigns, freshTasks, freshSocialInsights, freshSeoInsights, serviceFilter);

    // created_at is preserved from whatever's already in local state (cheap, synchronous) for
    // both write paths below; the network round trip only decides insert-vs-update targeting.
    const localExisting = clientComparisons.find(
      (c) =>
        (scope.type === 'client' ? c.client_id === scope.clientId : c.agent_id === scope.agentId) &&
        c.period_current === result.period_current &&
        c.period_previous === result.period_previous
    );

    // Combined-scope item C: when serviceFilter is set (a department agent/team lead generating
    // for a single client), this caller's fresh result only ever has ITS OWN service's key
    // populated — merging it into whatever already exists preserves every other department's
    // already-computed data instead of the blind overwrite this write path used before, which
    // would otherwise let a SEO agent's generation silently erase an AM's already-computed
    // media_buying/social_media blocks for the same client/period (same row, same unique key).
    // AM/leadership callers never set serviceFilter (they always compute every subscribed service
    // themselves), so `existing` is ignored and this is a no-op for them — identical behavior to
    // before this change.
    //
    // KNOWN GAP, accepted for this phase, not fixed here: `existing` comes from this client's own
    // in-memory clientComparisons state, not a fresh server read at write time — two different
    // roles writing to the very same client/period within moments of each other (before either
    // browser has re-fetched) could still race, and one write could lose the other's just-written
    // service block. Deliberately not building a server-side atomic merge (an RPC doing the
    // read-merge-write in one transaction) for this phase — revisit only if this is ever actually
    // observed causing real data loss in practice.
    function mergeServiceScopedMetrics<T extends object>(
      existing: T | undefined,
      fresh: T,
      filter: ServiceType[] | undefined
    ): T {
      if (!filter || !existing) return fresh;
      const merged: any = { ...existing };
      const freshAny: any = fresh;
      for (const service of filter) {
        if (service in freshAny) {
          merged[service] = freshAny[service];
        } else {
          // This caller's own fresh computation has nothing for a service the filter says is
          // theirs (e.g. the client no longer subscribes to it) — don't leave a stale block
          // behind under a key the filter is supposed to own.
          delete merged[service];
        }
      }
      return merged as T;
    }

    const mergedMetricsCurrent = mergeServiceScopedMetrics(localExisting?.metrics_current, result.metrics_current, serviceFilter);
    const mergedMetricsPrevious = mergeServiceScopedMetrics(localExisting?.metrics_previous, result.metrics_previous, serviceFilter);
    const mergedDelta = mergeServiceScopedMetrics(localExisting?.delta, result.delta, serviceFilter);
    // ai_recommendations_text (comparison mode only — always null for period_summary) is derived
    // from generateComparisonNarrative() over metrics_current/previous/delta. result's own value
    // was computed from this caller's FILTERED metrics alone, so once a merge actually combined
    // data from more than one contributor, it's recomputed here from the MERGED metrics instead —
    // otherwise a department agent's generation would overwrite the stored recommendation text
    // with one that only ever reflects their own service, discarding what a fuller previous
    // generation already said about other departments.
    const mergedAiRecommendationsText =
      mode === 'comparison' && serviceFilter && localExisting
        ? generateComparisonNarrative(mergedMetricsCurrent, mergedMetricsPrevious, mergedDelta).recommendations
        : result.ai_recommendations_text;

    const comparisonPayload: ClientComparisonRecord = {
      id: localExisting?.id || `cmp-${Date.now().toString().slice(-4)}`,
      ...result,
      metrics_current: mergedMetricsCurrent,
      metrics_previous: mergedMetricsPrevious,
      delta: mergedDelta,
      ai_recommendations_text: mergedAiRecommendationsText,
      client_id: scope.type === 'client' ? scope.clientId : null,
      agent_id: scope.type === 'agent' ? scope.agentId : null,
      covered_client_ids: scope.type === 'client' ? null : result.covered_client_ids,
      created_at: localExisting?.created_at || new Date().toISOString(),
    };

    // Only the client-scoped comparison case sits behind the original, non-partial unique
    // constraint (client_id, period_current, period_previous) — PostgREST's upsert(onConflict)
    // can target that in one round trip. Every other combination (agent-scoped, or any
    // period_summary row) sits behind a partial unique index instead (added across the last two
    // migrations), which Postgres's ON CONFLICT arbiter inference generally won't match via a
    // bare column list — those look up any existing row explicitly first, then update or insert.
    const canOneShotUpsert = scope.type === 'client' && mode === 'comparison';

    let saved: ClientComparisonRecord = comparisonPayload;

    if (supabaseActive) {
      try {
        let data: ClientComparisonRecord[] | null;
        let error: unknown;

        if (canOneShotUpsert) {
          ({ data, error } = await supabase
            .from('client_comparisons')
            .upsert([comparisonPayload], { onConflict: 'client_id,period_current,period_previous' })
            .select());
        } else {
          let lookup = supabase.from('client_comparisons').select('id').eq('period_current', result.period_current);
          lookup = scope.type === 'client' ? lookup.eq('client_id', scope.clientId) : lookup.eq('agent_id', scope.agentId);
          lookup = result.period_previous === null ? lookup.is('period_previous', null) : lookup.eq('period_previous', result.period_previous);
          const { data: existingRow, error: lookupError } = await lookup.maybeSingle();
          if (lookupError) throw lookupError;

          ({ data, error } = existingRow
            ? await supabase.from('client_comparisons').update(comparisonPayload).eq('id', existingRow.id).select()
            : await supabase.from('client_comparisons').insert([comparisonPayload]).select());
        }

        if (error) throw error;
        saved = data?.[0] || comparisonPayload;
        setClientComparisons((prev) => [...prev.filter((c) => c.id !== saved.id), saved]);
      } catch (err) {
        console.error('Supabase client_comparisons write error:', err);
        showNotification('Unable to save the report.', 'info');
        return null;
      }
    } else {
      setClientComparisons((prev) => [...prev.filter((c) => c.id !== comparisonPayload.id), comparisonPayload]);
    }

    const periodLabel = mode === 'comparison' ? `${result.period_current} vs ${result.period_previous}` : result.period_current;
    const kindLabel = mode === 'comparison' ? 'Comparison' : 'Period report';
    showNotification(`${kindLabel} generated for ${scopeLabel} (${periodLabel}).`);
    return saved;
  };

  const createVersionedComparisonDraft = async (comparison: ClientComparisonRecord): Promise<ReportRecord> => {
    const range = comparisonLabelToRange(comparison.period_current);
    if (!range) throw new Error('The comparison period cannot be converted to a report interval.');
    const scopeType = comparison.client_id ? 'client' : 'employee';
    const subjectUserId = scopeType === 'employee' ? comparison.agent_id : null;
    if (scopeType === 'employee' && !subjectUserId) throw new Error('The comparison has no employee subject.');
    const client = comparison.client_id ? clients.find((item) => item.id === comparison.client_id) : null;
    const rpcScope = {
      p_scope_type: scopeType,
      p_client_id: comparison.client_id || null,
      p_subject_user_id: subjectUserId,
      p_employee_scope_mode: scopeType === 'employee' ? 'employee_overall' : null,
      p_employee_client_ids: [],
      p_period_start: range.start,
      p_period_end_exclusive: addReportDays(range.end, 1),
    };
    const previewResult = await supabaseRaw.rpc('preview_report_sources_v2', rpcScope);
    if (previewResult.error) throw previewResult.error;
    const manifest = previewResult.data as unknown as { source_hash: string; source_count: number };
    const content = [
      `Period: ${comparison.period_current}`,
      `Authorized evidence sources: ${manifest.source_count}`,
      'Open this draft in Report Workspace to review the saved evidence and complete the report.',
    ].filter(Boolean).join('\n');
    const result = await supabaseRaw.rpc('create_report_draft_v2', {
      ...rpcScope,
      p_responsible_user_id: scopeType === 'client' ? client?.am_agent_id || null : subjectUserId,
      p_creator_note: '',
      p_content_text: content,
      p_expected_source_hash: manifest.source_hash,
      p_creation_key: `comparison:${comparison.id}`,
    });
    if (result.error) throw result.error;
    return result.data as unknown as ReportRecord;
  };

  // 8c. File a monthly/period report against an existing comparison (Reporting Engine). The
  // report's scope always follows its comparison via comparison_id — client_id here is purely a
  // display convenience, denormalized from the comparison at filing time.
  const handleGenerateReport = async (comparisonId: string, period: string) => {
    const comparison = clientComparisons.find((c) => c.id === comparisonId);
    if (!comparison || !supabaseActive) { showNotification('Versioned reports require the configured report workspace.', 'info'); return; }
    try {
      const saved = await createVersionedComparisonDraft(comparison);
      setReports((prev) => [...prev.filter((report) => report.id !== saved.id), saved]);
      showNotification(`Draft created for ${period}. Review it in Report Workspace before approval.`);
    } catch (err) {
      console.error('Versioned report creation error:', err);
      showNotification('Unable to create the versioned report draft.', 'info');
    }
  };

  // 8d. Generate (or regenerate) a client's monthly report draft (Module 9, point 4): a period
  // summary comparison plus a `reports` row in 'draft' status pointing at it. Deliberately not
  // routed through handleGenerateComparison — that function's upsert/agent-scope branching
  // doesn't apply here (this is always client-scoped, always a period_summary), so the always-
  // single-client case is simpler to write directly. type is 'client' (not 'internal', like every
  // other report filed today) since a monthly report draft is, by nature, meant to become a
  // client-facing document once approved.
  const handleGenerateMonthlyReportDraft = async (clientId: string) => {
    const client = clients.find((c) => c.id === clientId);
    if (!client) return;

    const period = resolveComparisonPeriods('monthly').current;
    const result = generatePeriodSummary([client], period, campaigns, tasks, socialInsights, seoInsights);

    const localExistingComparison = clientComparisons.find(
      (c) => c.client_id === clientId && c.row_kind === 'period_summary' && c.period_current === result.period_current
    );
    const comparisonPayload: ClientComparisonRecord = {
      id: localExistingComparison?.id || `cmp-${Date.now().toString().slice(-4)}`,
      ...result,
      client_id: clientId,
      agent_id: null,
      covered_client_ids: null,
      created_at: localExistingComparison?.created_at || new Date().toISOString(),
    };

    let savedComparison: ClientComparisonRecord = comparisonPayload;

    if (supabaseActive) {
      try {
        const { data, error } = localExistingComparison
          ? await supabase.from('client_comparisons').update(comparisonPayload).eq('id', localExistingComparison.id).select()
          : await supabase.from('client_comparisons').insert([comparisonPayload]).select();
        if (error) throw error;
        savedComparison = (data?.[0] as ClientComparisonRecord) || comparisonPayload;
        setClientComparisons((prev) => [...prev.filter((c) => c.id !== savedComparison.id), savedComparison]);
      } catch (err) {
        console.error('Supabase client_comparisons write error:', err);
        showNotification('Unable to generate the monthly report draft.', 'info');
        return;
      }
    } else {
      setClientComparisons((prev) => [...prev.filter((c) => c.id !== comparisonPayload.id), comparisonPayload]);
    }

    if (!supabaseActive) { showNotification('Versioned reports require the configured report workspace.', 'info'); return; }
    try {
      const saved = await createVersionedComparisonDraft(savedComparison);
      setReports((prev) => [...prev.filter((report) => report.id !== saved.id), saved]);
    } catch (err) {
      console.error('Versioned monthly report creation error:', err);
      showNotification('Unable to save the versioned monthly report draft.', 'info');
      return;
    }

    showNotification(`Monthly report draft generated for ${client.name} (${result.period_current}).`);
  };

  // 8e. Approve a draft report, marking it final and attributing the approval.
  const handleApproveReport = async (reportId: string) => {
    if (supabaseActive) {
      try {
        const report = reports.find((item) => item.id === reportId);
        if (!report?.current_version_id) throw new Error('Legacy reports without a saved version cannot be approved.');
        const rpcResult = await supabaseRaw.rpc('approve_report_v2', { p_report_id: reportId, p_expected_version_id: report.current_version_id });
        if (rpcResult.error) throw rpcResult.error;
        const saved = rpcResult.data as unknown as ReportRecord;
        setReports((prev) => prev.map((r) => (r.id === reportId ? saved : r)));
      } catch (err) {
        console.error('Supabase report approve error:', err);
        showNotification('Unable to approve the report.', 'info');
        return;
      }
    }

    if (!supabaseActive) { showNotification('Approval requires the configured report workspace.', 'info'); return; }
    showNotification('Report approved and marked final.');
  };

  // 8f. Upload a meeting recording (Module 9 scaffolding, point 5). Unlike every other entity in
  // this app, there is no local/demo-mode fallback for the file itself — same reasoning as
  // handleUploadTaskAttachment: file bytes can't be represented in the in-memory mock-data
  // system, only a real Supabase Storage bucket can hold them. transcript_text/ai_summary_text
  // start empty — there is no real transcription/summarization yet, they're filled in manually
  // afterward via handleSaveMeetingNotes.
  const handleUploadMeetingRecording = async (clientId: string, meetingDate: string, file: File) => {
    if (!supabaseActive) {
      showNotification('Meeting recordings require a connected Supabase backend.', 'info');
      return;
    }

    const client = clients.find((c) => c.id === clientId);
    const meetingId = `mtg-${Date.now().toString().slice(-4)}`;
    const storagePath = buildMeetingRecordingStoragePath(clientId, meetingId, file.name);

    const { error: uploadError } = await withResultRetry(() =>
      supabase.storage.from('meeting-recordings').upload(storagePath, file, { contentType: file.type })
    );
    if (uploadError) {
      console.error('Supabase meeting recording upload error:', uploadError);
      throw uploadError;
    }

    const newMeetingPayload: MeetingRecord = {
      id: meetingId,
      client_id: clientId,
      am_agent_id: client?.am_agent_id || currentUser.id,
      meeting_date: meetingDate,
      recording_url: storagePath,
      transcript_text: null,
      ai_summary_text: null,
      created_at: new Date().toISOString(),
    };

    const { data, error: insertError } = await supabase.from('meetings').insert([newMeetingPayload]).select();
    if (insertError) {
      console.error('Supabase meetings insert error:', insertError);
      // The file itself uploaded successfully — clean it up rather than leaving an orphaned
      // Storage object with no matching metadata row.
      await supabase.storage.from('meeting-recordings').remove([storagePath]);
      throw insertError;
    }

    setMeetings((prev) => [...prev, (data?.[0] as MeetingRecord) || newMeetingPayload]);
    showNotification('Meeting recording uploaded successfully.');
  };

  // 8g. Save manually-entered transcript/summary notes for a meeting (Module 9 scaffolding) —
  // plain text today, not a model call.
  const handleSaveMeetingNotes = async (
    meetingId: string,
    updates: { transcript_text?: string; ai_summary_text?: string }
  ) => {
    if (supabaseActive) {
      try {
        const { error } = await supabase.from('meetings').update(updates).eq('id', meetingId);
        if (error) throw error;
      } catch (err) {
        console.error('Supabase meeting notes update error:', err);
        showNotification('Unable to save meeting notes.', 'info');
        return;
      }
    }

    setMeetings((prev) => prev.map((m) => (m.id === meetingId ? { ...m, ...updates } : m)));
    showNotification('Meeting notes saved.');
  };

  // 8g. Upload a signed contract document for a client (Module 12 Phase 6) — same private-bucket
  // upload-then-insert-metadata pattern as handleUploadMeetingRecording/handleUploadTaskAttachment.
  const handleUploadClientContract = async (clientId: string, file: File) => {
    if (!supabaseActive) {
      showNotification('Contract uploads require a connected Supabase backend.', 'info');
      return;
    }

    const contractId = `ctr-${Date.now().toString().slice(-4)}`;
    const storagePath = buildClientContractStoragePath(clientId, contractId, file.name);

    const { error: uploadError } = await withResultRetry(() =>
      supabase.storage.from('client-contracts').upload(storagePath, file, { contentType: file.type })
    );
    if (uploadError) {
      console.error('Supabase contract upload error:', uploadError);
      throw uploadError;
    }

    const newContractPayload: ClientContractRecord = {
      id: contractId,
      client_id: clientId,
      storage_path: storagePath,
      filename: file.name,
      file_size: file.size,
      mime_type: file.type,
      uploaded_by: currentUser.id,
      uploaded_at: new Date().toISOString(),
    };

    const { data, error: insertError } = await supabase
      .from('client_contracts')
      .insert([newContractPayload])
      .select();
    if (insertError) {
      console.error('Supabase contract metadata insert error:', insertError);
      // The file itself uploaded successfully — clean it up rather than leaving an orphaned
      // Storage object with no matching metadata row.
      await supabase.storage.from('client-contracts').remove([storagePath]);
      throw insertError;
    }

    setClientContracts((prev) => [...prev, (data?.[0] as ClientContractRecord) || newContractPayload]);
    showNotification(`"${file.name}" uploaded successfully.`);
  };

  // Client Renewals page: uploads the required transfer screenshot (and optional new contract)
  // to the client-renewal-payments bucket, then calls record_client_renewal_payment, which writes
  // the payment row and keeps clients.renewal_value in sync in one transaction. The RPC — not a
  // direct table insert — is the only write path here (same reasoning as confirm_client_renewal):
  // renewal_sequence must be computed server-side from the client's current row under `for update`,
  // never trusted from the client.
  const handleRecordRenewalPayment = async (
    clientId: string,
    input: {
      renewalValue: number;
      amountPaid: number;
      paymentChannel: RenewalPaymentChannel;
      renewalDurationMonths: 1 | 3 | 6 | 12;
      transferScreenshot: File;
      // Next renewal date is always hand-typed by the AM (2026-11-19 rework) — never computed
      // from renewalDurationMonths, since the real-world renewal can slip from what the math
      // would predict.
      nextRenewalDate: string;
      newContract?: File | null;
    }
  ) => {
    if (!supabaseActive) {
      showNotification('Recording a renewal payment requires a connected Supabase backend.', 'info');
      return;
    }

    const paymentId = `rpay-${Date.now().toString().slice(-6)}`;
    const screenshotPath = buildClientRenewalPaymentStoragePath(
      clientId,
      paymentId,
      'screenshot',
      input.transferScreenshot.name
    );

    const { error: screenshotUploadError } = await withResultRetry(() =>
      supabase.storage.from('client-renewal-payments').upload(screenshotPath, input.transferScreenshot, { contentType: input.transferScreenshot.type })
    );
    if (screenshotUploadError) {
      console.error('Supabase renewal-payment screenshot upload error:', screenshotUploadError);
      throw screenshotUploadError;
    }

    let contractPath: string | null = null;
    const newContractFile = input.newContract;
    if (newContractFile) {
      contractPath = buildClientRenewalPaymentStoragePath(clientId, paymentId, 'contract', newContractFile.name);
      const uploadPath = contractPath;
      const { error: contractUploadError } = await withResultRetry(() =>
        supabase.storage.from('client-renewal-payments').upload(uploadPath, newContractFile, { contentType: newContractFile.type })
      );
      if (contractUploadError) {
        console.error('Supabase renewal-payment contract upload error:', contractUploadError);
        // Clean up the screenshot already uploaded above rather than leaving an orphaned object
        // with no payment row to reference it.
        await supabase.storage.from('client-renewal-payments').remove([screenshotPath]);
        throw contractUploadError;
      }
    }

    const { data: rpcResult, error: rpcError } = await supabase.rpc('record_client_renewal_payment', {
      p_client_id: clientId,
      p_renewal_value: input.renewalValue,
      p_amount_paid: input.amountPaid,
      p_payment_channel: input.paymentChannel,
      p_renewal_duration_months: input.renewalDurationMonths,
      p_transfer_screenshot_path: screenshotPath,
      p_next_renewal_date: input.nextRenewalDate,
      p_new_contract_path: contractPath,
    });
    if (rpcError) {
      console.error('record_client_renewal_payment error:', rpcError);
      const pathsToClean = contractPath ? [screenshotPath, contractPath] : [screenshotPath];
      await supabase.storage.from('client-renewal-payments').remove(pathsToClean);
      throw rpcError;
    }

    // record_client_renewal_payment returns jsonb (used to be a bare payment id text) —
    // {payment_id, renewal_sequence, confirmed, event_id}. Owner's 2026-12-02 call: "confirmed" is
    // now always true — every Record Payment call (installments included) immediately does what
    // confirm_client_renewal used to be the only thing doing: flips clients.status to 'active'
    // (clearing AMQueue's Renewal Queue, which reads status === 'renewal') and inserts a
    // client_renewal_events row, in the same DB transaction as the payment. This function is only
    // for STARTING/confirming a renewal — a second payment toward the SAME already-confirmed
    // cycle (an agreed installment plan) must go through handleAddRenewalInstallment below
    // instead, or it would wrongly register as a brand new renewal with its own sequence.
    const result = (rpcResult as { payment_id: string; renewal_sequence: number; confirmed: boolean; event_id: string | null } | null) ?? null;
    const renewalSequence = result?.renewal_sequence ?? (clients.find((c) => c.id === clientId)?.renewal_history_count ?? 0) + 1;
    const confirmed = result?.confirmed ?? false;

    const newPayment: ClientRenewalPaymentRecord = {
      id: result?.payment_id || paymentId,
      client_id: clientId,
      renewal_sequence: renewalSequence,
      renewal_value: input.renewalValue,
      amount_paid: input.amountPaid,
      payment_channel: input.paymentChannel,
      payment_date: new Date().toISOString().slice(0, 10),
      renewal_duration_months: input.renewalDurationMonths,
      transfer_screenshot_path: screenshotPath,
      new_contract_path: contractPath,
      recorded_by: currentUser.id,
      created_at: new Date().toISOString(),
    };
    setClientRenewalPayments((prev) => [...prev, newPayment]);

    const priorClient = clients.find((c) => c.id === clientId);
    setClients((prev) =>
      prev.map((c) =>
        c.id === clientId
          ? {
              ...c,
              renewal_value: input.renewalValue,
              renewal_date: input.nextRenewalDate,
              ...(confirmed ? { status: 'active', renewal_history_count: renewalSequence } : {}),
            }
          : c
      )
    );

    if (confirmed && result?.event_id) {
      const newEvent: ClientRenewalEventRecord = {
        id: result.event_id,
        client_id: clientId,
        completed_target_date: priorClient?.renewal_date || input.nextRenewalDate,
        actual_renewal_date: new Date().toISOString().slice(0, 10),
        renewal_sequence: renewalSequence,
        recorded_by: currentUser.id,
        created_at: new Date().toISOString(),
      };
      setClientRenewalEvents((prev) => [...prev, newEvent]);
      showNotification('Renewal payment recorded — cycle fully paid, renewal confirmed.');
    } else {
      showNotification('Renewal payment recorded.');
    }
  };

  // Owner's 2026-12-02 request: a client who agreed to pay their renewal in installments still
  // gets ONE confirmed renewal (handleRecordRenewalPayment above, called once for the first
  // installment) — every FURTHER installment toward that same deal must land as another payment
  // row under the SAME renewal_sequence (reducing "Remaining" in ClientRenewalsPage.tsx), not as
  // a second brand-new confirmed renewal. record_renewal_installment (20270222000000) enforces
  // this server-side: it only ever appends to the client's current renewal_history_count — no
  // status/history/events touched here, that already happened on the first payment.
  const handleAddRenewalInstallment = async (
    clientId: string,
    input: { amountPaid: number; paymentChannel: RenewalPaymentChannel; transferScreenshot: File }
  ) => {
    if (!supabaseActive) {
      showNotification('Recording a renewal payment requires a connected Supabase backend.', 'info');
      return;
    }

    const paymentId = `rpay-${Date.now().toString().slice(-6)}`;
    const screenshotPath = buildClientRenewalPaymentStoragePath(
      clientId,
      paymentId,
      'screenshot',
      input.transferScreenshot.name
    );

    const { error: screenshotUploadError } = await withResultRetry(() =>
      supabase.storage.from('client-renewal-payments').upload(screenshotPath, input.transferScreenshot, { contentType: input.transferScreenshot.type })
    );
    if (screenshotUploadError) {
      console.error('Supabase renewal-installment screenshot upload error:', screenshotUploadError);
      throw screenshotUploadError;
    }

    const { data: rpcResult, error: rpcError } = await supabase.rpc('record_renewal_installment', {
      p_client_id: clientId,
      p_amount_paid: input.amountPaid,
      p_payment_channel: input.paymentChannel,
      p_transfer_screenshot_path: screenshotPath,
    });
    if (rpcError) {
      console.error('record_renewal_installment error:', rpcError);
      await supabase.storage.from('client-renewal-payments').remove([screenshotPath]);
      throw rpcError;
    }

    const result = (rpcResult as { payment_id: string; renewal_sequence: number } | null) ?? null;
    const existingForCycle = clientRenewalPayments
      .filter((p) => p.client_id === clientId && p.renewal_sequence === result?.renewal_sequence)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];

    const newPayment: ClientRenewalPaymentRecord = {
      id: result?.payment_id || paymentId,
      client_id: clientId,
      renewal_sequence: result?.renewal_sequence ?? (clients.find((c) => c.id === clientId)?.renewal_history_count ?? 1),
      // Carries the same renewal_value/duration the cycle was confirmed with — this call never
      // changes either, it only adds to amount_paid for the cycle.
      renewal_value: existingForCycle?.renewal_value ?? 0,
      amount_paid: input.amountPaid,
      payment_channel: input.paymentChannel,
      payment_date: new Date().toISOString().slice(0, 10),
      renewal_duration_months: existingForCycle?.renewal_duration_months ?? 1,
      transfer_screenshot_path: screenshotPath,
      new_contract_path: null,
      recorded_by: currentUser.id,
      created_at: new Date().toISOString(),
    };
    setClientRenewalPayments((prev) => [...prev, newPayment]);
    showNotification('Installment payment added to this renewal.');
  };

  // Edit a confirmed renewal's two dates — delegates every permission/validation check to
  // update_client_renewal_event (20270213000000_am_renewal_crud.sql); on success just patches the
  // one row in local state.
  //
  // Owner's 2026-12-03 request: a renewal from before client_renewal_payments existed has no
  // payment row to carry a transfer screenshot — so this now ALSO accepts one, uploaded straight
  // onto the renewal record it's actually about (same bucket/path convention the payment ledger
  // already uses, just keyed by this event's own id). transferScreenshot is optional: passing
  // none leaves whatever's already attached untouched (update_client_renewal_event's own
  // coalesce), so editing just the dates can never wipe out a screenshot added earlier.
  const handleUpdateClientRenewalEvent = async (
    eventId: string,
    patch: {
      completed_target_date: string;
      actual_renewal_date: string;
      transferScreenshot?: File | null;
      newContract?: File | null;
    }
  ) => {
    if (!supabaseActive) {
      showNotification('Editing a renewal record requires a connected Supabase backend.', 'info');
      return;
    }

    let screenshotPath: string | null = null;
    const renewalEventScreenshotFile = patch.transferScreenshot;
    if (renewalEventScreenshotFile) {
      const existingEvent = clientRenewalEvents.find((e) => e.id === eventId);
      screenshotPath = buildClientRenewalPaymentStoragePath(
        existingEvent?.client_id || eventId,
        eventId,
        'screenshot',
        renewalEventScreenshotFile.name
      );
      const uploadPath = screenshotPath;
      const { error: uploadError } = await withResultRetry(() =>
        supabase.storage.from('client-renewal-payments').upload(uploadPath, renewalEventScreenshotFile, { contentType: renewalEventScreenshotFile.type, upsert: true })
      );
      if (uploadError) {
        console.error('Supabase renewal-event screenshot upload error:', uploadError);
        throw uploadError;
      }
    }

    const { error } = await supabase.rpc('update_client_renewal_event', {
      p_event_id: eventId,
      p_completed_target_date: patch.completed_target_date,
      p_actual_renewal_date: patch.actual_renewal_date,
      p_transfer_screenshot_path: screenshotPath,
    });
    if (error) {
      console.error('update_client_renewal_event error:', error);
      throw error;
    }

    setClientRenewalEvents((prev) =>
      prev.map((e) =>
        e.id === eventId
          ? {
              ...e,
              completed_target_date: patch.completed_target_date,
              actual_renewal_date: patch.actual_renewal_date,
              ...(screenshotPath ? { transfer_screenshot_path: screenshotPath } : {}),
            }
          : e
      )
    );
    showNotification('Renewal record updated.');
  };

  // Delete any confirmed renewal for a client — not just the latest (2026-12-01: delete now
  // behaves like a normal feature on every row). delete_client_renewal_event never renumbers the
  // rows left behind (that would silently reassign client_renewal_payments rows tied to a
  // specific renewal_sequence to the wrong cycle); it only recomputes
  // clients.renewal_history_count as the highest renewal_sequence still remaining. Mirror that
  // exact recomputation locally (never a blind decrement) so it stays correct whether the deleted
  // row was the latest one or a gap in the middle.
  // Reconciliation (2026-12-03, see 20270227000000_renewal_delete_reconciliation.sql): deleting a
  // confirmed renewal now also deletes every client_renewal_payments row sharing that exact
  // (client_id, renewal_sequence) on the server, in the same transaction — a renewal's event and
  // its payment ledger can no longer drift apart (the root cause of a client that was legitimately
  // achieved getting silently reclassified once ClientRenewalsPage.tsx's Achievements check was
  // fixed to actually read renewal_history_count correctly). The RPC can't reach Storage itself,
  // so it hands back the deleted payments' file paths for this call to clean up from Storage.
  const handleDeleteClientRenewalEvent = async (eventId: string) => {
    if (!supabaseActive) {
      showNotification('Deleting a renewal record requires a connected Supabase backend.', 'info');
      return;
    }

    const event = clientRenewalEvents.find((e) => e.id === eventId);

    const { data, error } = await supabase.rpc('delete_client_renewal_event', { p_event_id: eventId });
    if (error) {
      console.error('delete_client_renewal_event error:', error);
      throw error;
    }

    const removedPaymentPaths = ((data as { removed_payment_paths?: string[] } | null)?.removed_payment_paths) || [];
    if (removedPaymentPaths.length > 0) {
      const { error: storageError } = await supabase.storage.from('client-renewal-payments').remove(removedPaymentPaths);
      if (storageError) {
        // Non-fatal: the database rows are already gone (source of truth), a leftover Storage
        // object is just unreferenced disk space, not a data-correctness problem.
        console.warn('Could not remove Storage files for the deleted renewal payments:', storageError);
      }
    }

    const remainingForClient = event
      ? clientRenewalEvents.filter((e) => e.client_id === event.client_id && e.id !== eventId)
      : [];
    const newMaxSequence = remainingForClient.reduce((max, e) => Math.max(max, e.renewal_sequence), 0);

    setClientRenewalEvents((prev) => prev.filter((e) => e.id !== eventId));
    if (event) {
      setClients((prev) =>
        prev.map((c) => (c.id === event.client_id ? { ...c, renewal_history_count: newMaxSequence } : c))
      );
      setClientRenewalPayments((prev) =>
        prev.filter((p) => !(p.client_id === event.client_id && p.renewal_sequence === event.renewal_sequence))
      );
    }
    showNotification('Renewal record deleted.');
  };

  // Edit a logged payment's ledger fields, and — owner's 2026-12-03 request — optionally replace
  // its transfer screenshot and/or contract too (never client_id, recorded_by or created_at).
  // Both file fields are optional: omitting them (the common case, just fixing a number) leaves
  // whatever is already attached untouched, via update_client_renewal_payment's coalesce.
  const handleUpdateClientRenewalPayment = async (
    paymentId: string,
    patch: {
      renewalValue: number;
      amountPaid: number;
      paymentChannel: RenewalPaymentChannel;
      renewalDurationMonths: 1 | 3 | 6 | 12;
      transferScreenshot?: File | null;
      newContract?: File | null;
    }
  ) => {
    if (!supabaseActive) {
      showNotification('Editing a payment record requires a connected Supabase backend.', 'info');
      return;
    }

    let screenshotPath: string | null = null;
    const paymentScreenshotFile = patch.transferScreenshot;
    if (paymentScreenshotFile) {
      screenshotPath = buildClientRenewalPaymentStoragePath(
        clientRenewalPayments.find((p) => p.id === paymentId)?.client_id || paymentId,
        paymentId,
        'screenshot',
        paymentScreenshotFile.name
      );
      const uploadPath = screenshotPath;
      const { error: uploadError } = await withResultRetry(() =>
        supabase.storage.from('client-renewal-payments').upload(uploadPath, paymentScreenshotFile, { contentType: paymentScreenshotFile.type, upsert: true })
      );
      if (uploadError) {
        console.error('Supabase renewal-payment screenshot upload error:', uploadError);
        throw uploadError;
      }
    }

    let contractPath: string | null = null;
    const paymentContractFile = patch.newContract;
    if (paymentContractFile) {
      contractPath = buildClientRenewalPaymentStoragePath(
        clientRenewalPayments.find((p) => p.id === paymentId)?.client_id || paymentId,
        paymentId,
        'contract',
        paymentContractFile.name
      );
      const uploadPath = contractPath;
      const { error: uploadError } = await withResultRetry(() =>
        supabase.storage.from('client-renewal-payments').upload(uploadPath, paymentContractFile, { contentType: paymentContractFile.type, upsert: true })
      );
      if (uploadError) {
        console.error('Supabase renewal-payment contract upload error:', uploadError);
        throw uploadError;
      }
    }

    const { error } = await supabase.rpc('update_client_renewal_payment', {
      p_payment_id: paymentId,
      p_renewal_value: patch.renewalValue,
      p_amount_paid: patch.amountPaid,
      p_payment_channel: patch.paymentChannel,
      p_renewal_duration_months: patch.renewalDurationMonths,
      p_transfer_screenshot_path: screenshotPath,
      p_new_contract_path: contractPath,
    });
    if (error) {
      console.error('update_client_renewal_payment error:', error);
      throw error;
    }

    setClientRenewalPayments((prev) =>
      prev.map((p) =>
        p.id === paymentId
          ? {
              ...p,
              renewal_value: patch.renewalValue,
              amount_paid: patch.amountPaid,
              payment_channel: patch.paymentChannel,
              renewal_duration_months: patch.renewalDurationMonths,
              transfer_screenshot_path: screenshotPath || p.transfer_screenshot_path,
              new_contract_path: contractPath || p.new_contract_path,
            }
          : p
      )
    );
    showNotification('Payment record updated.');
  };

  // Delete a logged payment — removes the uploaded Storage files first (screenshot + optional
  // contract), then the metadata row via delete_client_renewal_payment (2026-12-03, replacing the
  // old direct delete through client_renewal_payments_delete_rls — see
  // 20270227000000_renewal_delete_reconciliation.sql for why: a direct table delete never touched
  // client_renewal_events/clients.renewal_history_count, so deleting a payment could leave a
  // cycle's confirmation standing with nothing behind it, or vice versa.
  //
  // The rule (2026-12-03 revision): the FIRST payment recorded for a cycle is what actually
  // confirmed the renewal — the client may be paying the renewal value in installments, with
  // services already active from that first payment on. So only deleting THAT one cancels the
  // whole cycle (cascading server-side to remove every other installment still under the same
  // renewal_sequence, and the confirmed event, and recomputing renewal_history_count). Deleting any
  // LATER installment leaves the confirmed cycle, its event, and renewal_history_count untouched —
  // it only reduces the amount on record for that cycle. If the Storage removal for this payment's
  // own files fails, the row is deliberately left in place rather than deleting a row whose files
  // are now orphaned.
  const handleDeleteClientRenewalPayment = async (paymentId: string) => {
    const payment = clientRenewalPayments.find((p) => p.id === paymentId);
    if (!payment) return;

    if (supabaseActive) {
      const pathsToRemove = payment.new_contract_path
        ? [payment.transfer_screenshot_path, payment.new_contract_path]
        : [payment.transfer_screenshot_path];
      const { error: storageError } = await supabase.storage.from('client-renewal-payments').remove(pathsToRemove);
      if (storageError) {
        console.error('Supabase renewal-payment storage delete error:', storageError);
        showNotification('Unable to remove this payment record.', 'info');
        return;
      }
      const { data, error } = await supabase.rpc('delete_client_renewal_payment', { p_payment_id: paymentId });
      if (error) {
        console.error('delete_client_renewal_payment error:', error);
        showNotification('Unable to remove this payment record.', 'info');
        return;
      }
      const result = data as {
        event_deleted?: boolean;
        new_renewal_history_count?: number;
        removed_payment_paths?: string[];
      } | null;

      // Deleting the FIRST (confirming) payment of a cycle cascades server-side: every other
      // installment under that same renewal_sequence is removed too (they were only ever "toward"
      // the confirmation that's now gone), so the RPC can hand back more Storage paths than just
      // this one payment's own files. Clean those up too — non-fatal if it fails, same as elsewhere.
      const removedPaymentPaths = result?.removed_payment_paths ?? [];
      if (removedPaymentPaths.length > 0) {
        const { error: cascadeStorageError } = await supabase.storage
          .from('client-renewal-payments')
          .remove(removedPaymentPaths);
        if (cascadeStorageError) {
          console.warn(
            'Could not remove Storage files for the other cascade-deleted installment payments:',
            cascadeStorageError
          );
        }
      }

      if (result?.event_deleted) {
        setClientRenewalEvents((prev) =>
          prev.filter((e) => !(e.client_id === payment.client_id && e.renewal_sequence === payment.renewal_sequence))
        );
        setClients((prev) =>
          prev.map((c) =>
            c.id === payment.client_id ? { ...c, renewal_history_count: result.new_renewal_history_count ?? 0 } : c
          )
        );
        // The deleted payment was the cycle's confirming (first) payment, so the RPC cascade-deleted
        // every other installment under this same renewal_sequence server-side too — clear all of
        // them from local state, not just the single paymentId passed in.
        setClientRenewalPayments((prev) =>
          prev.filter((p) => !(p.client_id === payment.client_id && p.renewal_sequence === payment.renewal_sequence))
        );
        showNotification('Payment deleted — this cancelled the renewal it confirmed.');
        return;
      }
    }

    setClientRenewalPayments((prev) => prev.filter((p) => p.id !== paymentId));
    showNotification('Payment record deleted.');
  };

  // AM Renewal page's "Upsell" event (reworked 2026-12-03, see 20270229000000_client_upsell_events.sql,
  // then decoupled from the client record entirely on 2026-12-05, see
  // 20270237000000_upsell_decoupled_from_client_record.sql): a purely historical, financial-credit
  // log entry — "this AM brought in this much extra, on this date" — for the Upsell tab and Team
  // Performance's added_value (the delta the Upsell added, never the client's whole new total).
  // Owner's 2026-12-05 decision: it NEVER automatically changes the client's actual services or
  // contract/renewal value, on record, edit or delete — only the AM or Management changes those,
  // deliberately, through Edit Client. record_client_upsell itself no longer writes to
  // public.clients at all, so neither does this optimistic update.
  const handleRecordRenewalUpsell = async (
    clientId: string,
    patch: {
      services: ServiceType[];
      other_services: string[];
      // 2026-12-12 owner decision: this is the amount being ADDED by this Upsell, never the
      // client's new total — record_client_upsell computes the running total (previous + this)
      // itself and hands it back, so the frontend never has to replicate that arithmetic. See
      // 20270251000000_upsell_added_value_not_total.sql.
      added_value: number;
      added_service: ServiceType | null;
      added_other_service: string | null;
      // Owner's 2026-12-05 request: "جهة الدفع" (Paid To) for an Upsell too, same as a renewal
      // payment already has — see 20270240000000_upsell_new_client_payment_channel.sql.
      payment_channel: RenewalPaymentChannel | null;
    }
  ) => {
    if (!supabaseActive) {
      showNotification('Recording an Upsell requires a connected Supabase backend.', 'info');
      return;
    }
    const { data, error } = await supabase.rpc('record_client_upsell', {
      p_client_id: clientId,
      p_services: patch.services,
      p_other_services: patch.other_services,
      p_added_service: patch.added_service,
      p_added_other_service: patch.added_other_service,
      p_added_value: patch.added_value,
      p_payment_channel: patch.payment_channel,
    });
    if (error) {
      console.error('record_client_upsell error:', error);
      throw error;
    }
    const result = data as {
      event_id?: string;
      added_value?: number;
      previous_value?: number | null;
      new_value?: number;
    } | null;
    if (result?.event_id) {
      const newEvent: ClientUpsellEventRecord = {
        id: result.event_id,
        client_id: clientId,
        services_added: patch.added_service ? [patch.added_service] : [],
        other_services_added: patch.added_other_service ? [patch.added_other_service] : [],
        // Owner's 2026-12-05 fix: this must be whatever the RPC itself chained off (the latest
        // still-in-cycle Upsell's own new_renewal_value, if one exists — never the client's live
        // value, which no longer moves with each Upsell) — using the RPC's own figure keeps this
        // correct even when an earlier, not-yet-applied Upsell already exists for this client.
        previous_renewal_value: result.previous_value ?? null,
        // 2026-12-12: the RPC's own computed total, not patch.added_value — the frontend doesn't
        // know the previous value reliably enough to add it itself (that's exactly the point).
        new_renewal_value: result.new_value ?? patch.added_value,
        added_value: result.added_value ?? patch.added_value,
        recorded_by: authenticatedUser?.id || '',
        created_at: new Date().toISOString(),
        payment_channel: patch.payment_channel,
      };
      setClientUpsellEvents((prev) => [...prev, newEvent]);
    }
    showNotification('Upsell recorded — remember to also update the contract/services via Edit Client if this is being applied now.');
  };

  // Owner's 2026-12-05 request: edit/undo an Upsell, open to anyone who can see this page (no
  // ownership check — see 20270232000000_upsell_edit_delete_and_new_client_undo.sql for why).
  // Owner's 2026-12-05 decision (the decisive one): an Upsell edit NEVER touches the client's
  // actual services or contract/renewal value any more — only the AM/Management changes those,
  // deliberately, through Edit Client (20270237000000 retired the whole "applied_to_client"
  // cycle-sync-to-clients mechanism from 20270235000000). Her immediate follow-up went further:
  // an edit must touch ONLY this Upsell's own row — never cascade onto any other Upsell recorded
  // before or after it either (20270238000000_upsell_edit_single_record_only.sql). If a later
  // Upsell's own numbers need correcting as a result, that's a second, separate, deliberate edit
  // a human makes on that record directly, not something this RPC does automatically. Available
  // on every Upsell, always — never "Locked". The patch's services/added_service fields are
  // still sent (kept for the RPC's existing signature) but are ignored server-side.
  const handleUpdateClientUpsellEvent = async (
    eventId: string,
    patch: {
      services: ServiceType[];
      other_services: string[];
      // 2026-12-12: the amount this Upsell adds — see handleRecordRenewalUpsell's comment above.
      added_value: number;
      added_service: ServiceType | null;
      added_other_service: string | null;
      payment_channel: RenewalPaymentChannel | null;
    }
  ) => {
    if (!supabaseActive) {
      showNotification('Editing an Upsell requires a connected Supabase backend.', 'info');
      return;
    }
    const { data, error } = await supabase.rpc('update_client_upsell_event', {
      p_event_id: eventId,
      p_services: patch.services,
      p_other_services: patch.other_services,
      p_added_service: patch.added_service,
      p_added_other_service: patch.added_other_service,
      p_added_value: patch.added_value,
      p_payment_channel: patch.payment_channel,
    });
    if (error) {
      console.error('update_client_upsell_event error:', error);
      throw error;
    }
    const result = data as { event_id?: string; added_value?: number; new_value?: number } | null;
    // Updates ONLY the edited event locally — the RPC itself touches only this one row too, no
    // other client_upsell_events row and no `clients` row is ever changed by this.
    setClientUpsellEvents((prev) =>
      prev.map((e) =>
        e.id === eventId
          ? {
              ...e,
              // 2026-12-12: use the RPC's own computed total/added_value (it alone knows this
              // event's stored previous_renewal_value) instead of recomputing from patch here.
              new_renewal_value: result?.new_value ?? (e.previous_renewal_value ?? 0) + patch.added_value,
              added_value: result?.added_value ?? patch.added_value,
              payment_channel: patch.payment_channel ?? e.payment_channel,
            }
          : e
      )
    );
    showNotification('Upsell updated.');
  };

  // Owner's 2026-12-05 decision: Delete never touches the client's actual services or contract/
  // renewal value either — same reasoning as Edit above (20270237000000_upsell_decoupled_from_client_record.sql).
  // The one restriction left is chain integrity, nothing to do with clients or renewals: it's
  // blocked only when a LATER Upsell within this same cycle exists (deleting this one out from
  // under it would orphan that later entry's previous_renewal_value).
  const handleDeleteClientUpsellEvent = async (eventId: string) => {
    if (!supabaseActive) {
      showNotification('Deleting an Upsell requires a connected Supabase backend.', 'info');
      return;
    }
    const { error } = await supabase.rpc('delete_client_upsell_event', { p_event_id: eventId });
    if (error) {
      console.error('delete_client_upsell_event error:', error);
      throw error;
    }
    // Nothing on `clients` is ever touched by this any more — only the historical row goes.
    setClientUpsellEvents((prev) => prev.filter((e) => e.id !== eventId));
    showNotification('Upsell deleted.');
  };

  // New Client tab "Undo" (owner's 2026-12-05 request) — clears am_renewal_registered_by only;
  // never deletes the client itself. See the migration's header comment for the full reasoning.
  const handleUndoClientRenewalRegistration = async (clientId: string) => {
    if (!supabaseActive) {
      showNotification('Undoing this requires a connected Supabase backend.', 'info');
      return;
    }
    const { error } = await supabase.rpc('undo_client_renewal_registration', { p_client_id: clientId });
    if (error) {
      console.error('undo_client_renewal_registration error:', error);
      throw error;
    }
    setClients((prev) => prev.map((c) => (c.id === clientId ? { ...c, am_renewal_registered_by: null } : c)));
    showNotification('Removed from the New Client log.');
  };

  // upsell_service_options (2026-12-03) — lets the Upsell "Add Service" dropdown offer labels
  // beyond ServiceType (e.g. "Moderation") without a code change: any renewal-tab role (incl.
  // am_agent) can add a catalog row from the UI itself, only executive/head_of_technical/
  // am_team_lead can remove one; RLS (upsell_service_options_select_rls) and the RPCs' own role
  // checks are the real gate, this is just the optimistic local update.
  const handleAddUpsellServiceOption = async (label: string) => {
    if (!supabaseActive) {
      showNotification('Adding a service option requires a connected Supabase backend.', 'info');
      return;
    }

    const { data: newId, error } = await supabase.rpc('add_upsell_service_option', { p_label: label });
    if (error) {
      console.error('add_upsell_service_option error:', error);
      throw error;
    }

    setUpsellServiceOptions((prev) =>
      prev.some((o) => o.label.trim().toLowerCase() === label.trim().toLowerCase())
        ? prev
        : [
            ...prev,
            {
              id: (newId as string) || `upsvc-${Date.now().toString().slice(-6)}`,
              label: label.trim(),
              created_by: currentUser.id,
              created_at: new Date().toISOString(),
            },
          ]
    );
    showNotification('Service option added.');
  };

  const handleDeleteUpsellServiceOption = async (optionId: string) => {
    if (!supabaseActive) {
      showNotification('Removing a service option requires a connected Supabase backend.', 'info');
      return;
    }

    const { error } = await supabase.rpc('delete_upsell_service_option', { p_id: optionId });
    if (error) {
      console.error('delete_upsell_service_option error:', error);
      throw error;
    }

    setUpsellServiceOptions((prev) => prev.filter((o) => o.id !== optionId));
    showNotification('Service option removed.');
  };

  // service_team_sizes (2026-12-03) — lets the AM Renewal page's Team Performance tab edit each
  // ServiceType's Team Size weight directly, instead of only through a code change to
  // renewalTeamSizes.ts. Restricted server-side (set_service_team_size's own role check) to
  // executive/head_of_technical/am_team_lead — same roles that already manage targets on this
  // tab — this is just the optimistic local update.
  const handleSetServiceTeamSize = async (serviceType: ServiceType, headcount: number) => {
    if (!supabaseActive) {
      showNotification('Editing Team Size requires a connected Supabase backend.', 'info');
      return;
    }

    const { error } = await supabase.rpc('set_service_team_size', {
      p_service_type: serviceType,
      p_headcount: headcount,
    });
    if (error) {
      console.error('set_service_team_size error:', error);
      throw error;
    }

    setServiceTeamSizes((prev) => {
      const existing = prev.find((row) => row.service_type === serviceType);
      if (existing) {
        return prev.map((row) =>
          row.service_type === serviceType
            ? { ...row, headcount, updated_by: currentUser.id, updated_at: new Date().toISOString() }
            : row
        );
      }
      return [
        ...prev,
        { service_type: serviceType, headcount, updated_by: currentUser.id, updated_at: new Date().toISOString() },
      ];
    });
    showNotification('Team Size updated.');
  };

  // Client Renewals page, employee panel: only a manager/team lead may call this (enforced
  // server-side too — upsert_renewal_employee_target checks users.manager_id itself). month is
  // passed as any date within the target month; the RPC normalizes it to the 1st.
  const handleSetRenewalEmployeeTarget = async (employeeId: string, month: string, targetValue: number) => {
    if (!supabaseActive) {
      showNotification('Setting a renewal target requires a connected Supabase backend.', 'info');
      return;
    }

    const { error } = await supabase.rpc('upsert_renewal_employee_target', {
      p_employee_id: employeeId,
      p_month: month,
      p_target_value: targetValue,
    });
    if (error) {
      console.error('upsert_renewal_employee_target error:', error);
      throw error;
    }

    const normalizedMonth = `${month.slice(0, 7)}-01`;
    setRenewalEmployeeTargets((prev) => {
      const idx = prev.findIndex((t) => t.employee_id === employeeId && t.month === normalizedMonth);
      const row: RenewalEmployeeTargetRecord = {
        id: idx === -1 ? `ret-${Date.now().toString().slice(-6)}` : prev[idx].id,
        employee_id: employeeId,
        month: normalizedMonth,
        target_value: targetValue,
        set_by: currentUser.id,
        created_at: idx === -1 ? new Date().toISOString() : prev[idx].created_at,
        updated_at: new Date().toISOString(),
      };
      if (idx === -1) return [...prev, row];
      const next = prev.slice();
      next[idx] = row;
      return next;
    });
  };

  // Owner's 2026-12-02 request: a single team-wide target shown/edited right next to "Achieved"
  // on the Due/Achievements header bar — separate from the per-employee targets above. Same
  // permission model (executive/head_of_technical/am_team_lead), enforced again server-side by
  // upsert_renewal_overall_target.
  const handleSetRenewalOverallTarget = async (month: string, targetValue: number) => {
    if (!supabaseActive) {
      showNotification('Setting a renewal target requires a connected Supabase backend.', 'info');
      return;
    }

    const { error } = await supabase.rpc('upsert_renewal_overall_target', {
      p_month: month,
      p_target_value: targetValue,
    });
    if (error) {
      console.error('upsert_renewal_overall_target error:', error);
      throw error;
    }

    const normalizedMonth = `${month.slice(0, 7)}-01`;
    setRenewalOverallTargets((prev) => {
      const idx = prev.findIndex((t) => t.month === normalizedMonth);
      const row: RenewalOverallTargetRecord = {
        id: idx === -1 ? `rot-${Date.now().toString().slice(-6)}` : prev[idx].id,
        month: normalizedMonth,
        target_value: targetValue,
        set_by: currentUser.id,
        created_at: idx === -1 ? new Date().toISOString() : prev[idx].created_at,
        updated_at: new Date().toISOString(),
      };
      if (idx === -1) return [...prev, row];
      const next = prev.slice();
      next[idx] = row;
      return next;
    });
  };

  // Delete your own contract upload — removes both the Storage object and its metadata row.
  // ClientContractsPanel's onDelete is a fire-and-forget onClick, never awaited or caught — a
  // thrown error here would only surface as an unhandled promise rejection, so a real failure is
  // handled here directly, before any local state changes.
  const handleDeleteClientContract = async (contractId: string) => {
    const contract = clientContracts.find((c) => c.id === contractId);
    if (!contract) return;

    if (supabaseActive) {
      const { error: storageError } = await supabase.storage.from('client-contracts').remove([contract.storage_path]);
      if (storageError) {
        console.error('Supabase contract storage delete error:', storageError);
        showNotification('Unable to remove this contract document.', 'info');
        return;
      }
      const { error } = await supabase.from('client_contracts').delete().eq('id', contractId);
      if (error) {
        console.error('Supabase contract delete error:', error);
        showNotification('Unable to remove this contract document.', 'info');
        return;
      }
    }

    setClientContracts((prev) => prev.filter((c) => c.id !== contractId));
    showNotification('Contract document removed.');
  };

  // 8g2. Upload an attachment on a service brief (brief_attachments) — same private-bucket
  // upload-then-insert-metadata pattern as handleUploadClientContract. brief_attachments_insert_rls
  // (20261130000000_brief_attachments.sql) mirrors briefs_update_rls, so this simply attempts the
  // insert and lets RLS be the real gate; the caller (BriefAttachmentsPanel) only ever shows the
  // Upload button when canEditServiceBrief() already agrees.
  const handleUploadBriefAttachment = async (briefId: string, file: File) => {
    if (!supabaseActive) {
      showNotification('File attachments require a connected Supabase backend.', 'info');
      return;
    }

    const attachmentId = `ba-${Date.now().toString().slice(-4)}-${Math.random().toString(36).slice(2, 6)}`;
    const storagePath = buildBriefAttachmentStoragePath(briefId, attachmentId, file.name);

    const { error: uploadError } = await withResultRetry(() =>
      supabase.storage.from('brief-attachments').upload(storagePath, file, { contentType: file.type })
    );
    if (uploadError) {
      console.error('Supabase brief attachment upload error:', uploadError);
      throw uploadError;
    }

    const newAttachmentPayload: BriefAttachmentRecord = {
      id: attachmentId,
      brief_id: briefId,
      storage_path: storagePath,
      filename: file.name,
      file_size: file.size,
      mime_type: file.type,
      uploaded_by: currentUser.id,
      uploaded_at: new Date().toISOString(),
    };

    const { data, error: insertError } = await supabase
      .from('brief_attachments')
      .insert([newAttachmentPayload])
      .select();
    if (insertError) {
      console.error('Supabase brief attachment metadata insert error:', insertError);
      await supabase.storage.from('brief-attachments').remove([storagePath]);
      throw insertError;
    }

    setBriefAttachments((prev) => [...prev, (data?.[0] as BriefAttachmentRecord) || newAttachmentPayload]);
    showNotification(`"${file.name}" attached to the brief.`);
  };

  // Delete a brief attachment — removes the Storage object FIRST, then the metadata row, matching
  // brief_attachments_objects_delete_rls's own documented ordering requirement (that policy is
  // keyed off the still-existing brief_attachments row).
  const handleDeleteBriefAttachment = async (attachmentId: string) => {
    const attachment = briefAttachments.find((a) => a.id === attachmentId);
    if (!attachment) return;

    if (supabaseActive) {
      const { error: storageError } = await supabase.storage.from('brief-attachments').remove([attachment.storage_path]);
      if (storageError) {
        console.error('Supabase brief attachment storage delete error:', storageError);
        showNotification('Unable to remove this attachment.', 'info');
        return;
      }
      const { error } = await supabase.from('brief_attachments').delete().eq('id', attachmentId);
      if (error) {
        console.error('Supabase brief attachment delete error:', error);
        showNotification('Unable to remove this attachment.', 'info');
        return;
      }
    }

    setBriefAttachments((prev) => prev.filter((a) => a.id !== attachmentId));
    showNotification('Attachment removed.');
  };

  // 8g2b. Upload an attachment on a daily work log (daily_log_attachments) — same private-bucket
  // upload-then-insert-metadata pattern as handleUploadBriefAttachment, one level down (daily log
  // instead of brief). daily_log_attachments_insert_rls (20261222100000_daily_log_attachments.sql)
  // requires the log's own author, so this is only ever offered to whoever is submitting/owns that
  // log entry (see DailyOperationsModule.tsx/MyWorkHub.tsx).
  const handleUploadDailyLogAttachment = async (dailyLogId: string, file: File) => {
    if (!supabaseActive) {
      showNotification('File attachments require a connected Supabase backend.', 'info');
      return;
    }

    const attachmentId = `dla-${Date.now().toString().slice(-4)}-${Math.random().toString(36).slice(2, 6)}`;
    const storagePath = buildDailyLogAttachmentStoragePath(dailyLogId, attachmentId, file.name);

    const { error: uploadError } = await withResultRetry(() =>
      supabase.storage.from('daily-log-attachments').upload(storagePath, file, { contentType: file.type })
    );
    if (uploadError) {
      console.error('Supabase daily log attachment upload error:', uploadError);
      throw uploadError;
    }

    const newAttachmentPayload: DailyLogAttachmentRecord = {
      id: attachmentId,
      daily_log_id: dailyLogId,
      storage_path: storagePath,
      filename: file.name,
      file_size: file.size,
      mime_type: file.type,
      uploaded_by: currentUser.id,
      uploaded_at: new Date().toISOString(),
    };

    const { data, error: insertError } = await supabase
      .from('daily_log_attachments')
      .insert([newAttachmentPayload])
      .select();
    if (insertError) {
      console.error('Supabase daily log attachment metadata insert error:', insertError);
      await supabase.storage.from('daily-log-attachments').remove([storagePath]);
      throw insertError;
    }

    setDailyLogAttachments((prev) => [...prev, (data?.[0] as DailyLogAttachmentRecord) || newAttachmentPayload]);
  };

  // Delete a daily log attachment — removes the Storage object FIRST, then the metadata row,
  // matching daily_log_attachments_objects_delete_rls's own documented ordering requirement (that
  // policy is keyed off the still-existing daily_log_attachments row).
  const handleDeleteDailyLogAttachment = async (attachmentId: string) => {
    const attachment = dailyLogAttachments.find((a) => a.id === attachmentId);
    if (!attachment) return;

    if (supabaseActive) {
      const { error: storageError } = await supabase.storage.from('daily-log-attachments').remove([attachment.storage_path]);
      if (storageError) {
        console.error('Supabase daily log attachment storage delete error:', storageError);
        showNotification('Unable to remove this attachment.', 'info');
        return;
      }
      const { error } = await supabase.from('daily_log_attachments').delete().eq('id', attachmentId);
      if (error) {
        console.error('Supabase daily log attachment delete error:', error);
        showNotification('Unable to remove this attachment.', 'info');
        return;
      }
    }

    setDailyLogAttachments((prev) => prev.filter((a) => a.id !== attachmentId));
    showNotification('Attachment removed.');
  };

  // 8g3. Client Access attachments (ID/visa images, etc.) — unlike brief_attachments, this table
  // has NO direct grant/RLS policy for `authenticated` at all (20261201000000_client_access_
  // attachments.sql): every read/write goes through a SECURITY DEFINER RPC, same lockdown posture
  // as the 10 ClientAccessFields columns (get_client_access/update_client_access). Never fetched
  // eagerly with the rest of app state — only when the Client Access section is actually opened,
  // same as onFetchClientAccess below.
  const handleFetchClientAccessAttachments = async (clientId: string): Promise<ClientAccessAttachmentRecord[]> => {
    if (!supabaseActive) return [];
    const { data, error } = await supabase.rpc('get_client_access_attachments', { p_client_id: clientId });
    if (error) {
      console.error('Supabase get_client_access_attachments error:', error);
      throw error;
    }
    return (data as ClientAccessAttachmentRecord[] | null) || [];
  };

  const handleUploadClientAccessAttachment = async (
    clientId: string,
    file: File,
    label: string | null
  ): Promise<ClientAccessAttachmentRecord> => {
    if (!supabaseActive) throw new Error('File attachments require a connected Supabase backend.');

    const attachmentId = `cxa-${Date.now().toString().slice(-4)}-${Math.random().toString(36).slice(2, 6)}`;
    const storagePath = buildClientAccessAttachmentStoragePath(clientId, attachmentId, file.name);

    const { error: uploadError } = await withResultRetry(() =>
      supabase.storage.from('client-access-attachments').upload(storagePath, file, { contentType: file.type })
    );
    if (uploadError) {
      console.error('Supabase client access attachment upload error:', uploadError);
      throw uploadError;
    }

    const { data: insertedId, error: insertError } = await supabase.rpc('insert_client_access_attachment', {
      p_client_id: clientId,
      p_storage_path: storagePath,
      p_filename: file.name,
      p_file_size: file.size,
      p_mime_type: file.type,
      p_label: label,
    });
    if (insertError) {
      console.error('Supabase insert_client_access_attachment error:', insertError);
      await supabase.storage.from('client-access-attachments').remove([storagePath]);
      throw insertError;
    }

    return {
      id: insertedId as string,
      storage_path: storagePath,
      filename: file.name,
      file_size: file.size,
      mime_type: file.type,
      label,
      uploaded_by: currentUser.id,
      uploaded_at: new Date().toISOString(),
    };
  };

  // Delete ordering is not load-bearing here the way it is for brief_attachments/task_attachments
  // (see 20261201000000_client_access_attachments.sql's header, point 5) — the storage.objects
  // delete policy depends only on role + client_id, not on the metadata row — but Storage is still
  // removed first for consistency with every other attachment feature and to avoid an orphaned
  // Storage object if the RPC call itself fails.
  const handleDeleteClientAccessAttachment = async (
    clientId: string,
    attachmentId: string,
    storagePath: string
  ): Promise<void> => {
    if (!supabaseActive) return;
    const { error: storageError } = await supabase.storage.from('client-access-attachments').remove([storagePath]);
    if (storageError) {
      console.error('Supabase client access attachment storage delete error:', storageError);
      throw storageError;
    }
    const { error } = await supabase.rpc('delete_client_access_attachment', { p_attachment_id: attachmentId });
    if (error) {
      console.error('Supabase delete_client_access_attachment error:', error);
      throw error;
    }
  };

  // 8h. Manually set a platform's connection status (Module 6 scaffolding, point 1). This is a
  // real tracker of the human process of getting API access from a client — never a live
  // connection, never a real OAuth flow, and no credentials are read or written here at all.
  const handleSetPlatformConnectionStatus = async (
    clientId: string,
    platformName: string,
    platformCategory: PlatformCategory,
    status: PlatformConnectionStatus,
    notes: string
  ) => {
    const existing = platformConnections.find((p) => p.client_id === clientId && p.platform_name === platformName);
    const now = new Date().toISOString();
    const payload: PlatformConnectionRecord = {
      id: existing?.id || `pc-${Date.now().toString().slice(-4)}`,
      client_id: clientId,
      platform_category: platformCategory,
      platform_name: platformName,
      status,
      connected_by: currentUser.id,
      connected_at: now,
      last_synced_at: existing?.last_synced_at || null,
      notes: notes || null,
      created_at: existing?.created_at || now,
      updated_at: now,
    };

    if (supabaseActive) {
      try {
        const { error } = await supabase.from('platform_connections').upsert([payload], { onConflict: 'client_id,platform_name' });
        if (error) throw error;
      } catch (err) {
        console.error('Supabase platform_connections upsert error:', err);
        showNotification('Unable to update the connection status.', 'info');
        return;
      }
    }

    setPlatformConnections((prev) => [...prev.filter((p) => p.id !== payload.id), payload]);
    showNotification(`${platformName.replace(/_/g, ' ')} marked as ${status.replace('_', ' ')}.`);
  };

  // 9. Create and update ad campaigns (Campaign Management)
  const handleCreateCampaign = async (campaignData: Partial<CampaignRecord>) => {
    const newId = `cmp-${Date.now().toString().slice(-4)}`;
    const newRecord: CampaignRecord = {
      id: newId,
      client_id: campaignData.client_id || '',
      name: campaignData.name || 'Sponsored Ad Campaign',
      platform: campaignData.platform || 'meta',
      campaign_id_external: campaignData.campaign_id_external || null,
      objective: campaignData.objective || 'Conversions & Sales',
      status: campaignData.status || 'active',
      budget: campaignData.budget || 0,
      spend: campaignData.spend || 0,
      start_date: campaignData.start_date || new Date().toISOString().split('T')[0],
      end_date: campaignData.end_date || null,
      owner_id: campaignData.owner_id || currentUser.id,
      team: campaignData.team || 'Media Buying',
      date: campaignData.date || new Date().toISOString().split('T')[0],
      results: campaignData.results || {},
      created_at: new Date().toISOString(),
    };

    if (supabaseActive) {
      // supabaseRaw, not the legacy `supabase` proxy — that proxy's insert handler only
      // mutates its own in-memory array and never reaches Postgres at all. Real RLS
      // (campaigns_insert_rls) enforces the exact same media_buying_team_lead/
      // media_buying_agent-only rule CampaignManagementModule.tsx's own canCreateCampaign
      // check already gates the "create campaign" UI with, so this never rejects a write
      // the UI let someone attempt in the first place.
      const { data, error } = await supabaseRaw.from('campaigns').insert([newRecord]).select();
      if (error) {
        console.error('Supabase campaign insert error:', error);
        throw error;
      }
      setCampaigns((prev) => [(data?.[0] as CampaignRecord) || newRecord, ...prev]);
    } else {
      setCampaigns((prev) => [newRecord, ...prev]);
    }

    showNotification(`Campaign "${newRecord.name}" created and activated successfully!`);
  };

  const handleUpdateCampaign = async (id: string, updates: Partial<CampaignRecord>) => {
    if (supabaseActive) {
      // supabaseRaw, not the legacy `supabase` proxy — same reasoning as handleCreateCampaign
      // above. Real RLS (campaigns_update_rls) is a verified exact match of the proxy's own
      // canEdit check it's replacing (team_lead any row, agent scoped to their assignment, own
      // am_agent scoped to their client) — the migration's own comment on that policy confirms
      // it was written to mirror this handler in the first place.
      const { error } = await supabaseRaw.from('campaigns').update(updates).eq('id', id);
      if (error) {
        console.error('Supabase campaign update error:', error);
        throw error;
      }
    }

    setCampaigns((prev) =>
      prev.map((c) => (c.id === id ? { ...c, ...updates, results: { ...(c.results || {}), ...(updates.results || {}) } } : c))
    );

    showNotification('Campaign data updated successfully.');
  };

  // Stats for badge counters
  // Matches the main Tasks tab's own task set below (externalTasks) now that Kesraa/Fast Growth's
  // Inhouse tasks are excluded from that board entirely — this badge would otherwise overcount.
  const activeTasksCount = tasks.filter((t) => !isTaskDone(t.status) && !isInhouseTask(t, clients)).length;
  const onboardingClientsCount = clients.filter((c) => c.status === 'onboarding').length;
  const blockedTasksCount = tasks.filter((t) => t.status === 'blocked').length;

  // inhouseTasks/hasOwnInhouseWork now declared near the top of this component (right after
  // userRoleInfo) — the route/nav guards further up need them too. See their definitions there.

  // Owner's explicit request (2026-11-03): Kesraa/Fast Growth's own Inhouse tasks must not show up
  // on the main, cross-team Tasks board at all — not in the list/Kanban, not in its client filter
  // (already handled inside CrossTeamTaskBoard.tsx via isExternalClient), and not selectable as the
  // Client when creating a task there (same isExternalClient filter covers that too, since the
  // Create Task form's Client select reuses sortedClientsForPicker). The one missing piece was the
  // `tasks` array itself — the main tab was still receiving every task, inhouse included, so the
  // exact complement of inhouseTasks above is passed to the main Tasks tab instead of the full list.
  // (The Inhouse-task-invisibility bug above is fixed via hasOwnInhouseWork opening the Inhouse tab
  // itself, not by changing this filter — an Inhouse task still never belongs on this board.)
  const externalTasks = useMemo(() => tasks.filter((t) => !isInhouseTask(t, clients)), [tasks, clients]);

  // Inhouse module (2026-11-04): the "treat Kesraa/Fast Growth like a full Client" half of the
  // owner's request — services + a standing responsible agent per service, same assignments-table
  // mechanism every normal client already uses. Passed to the Inhouse tab's "Clients" sub-view
  // (InhouseClientsPanel) below.
  const inhouseClients = useMemo(() => clients.filter(isInhouseClient), [clients]);

  // MiniChat send: insert a real row via supabaseRaw first, only append locally on success —
  // same "persist, then sync local state" pattern as handleUpdateEmployee/
  // MiniChat send: insert a real row via supabaseRaw first, only append locally on success —
  // same "persist, then sync local state" pattern as handleUpdateEmployee/
  // handleDeactivateEmployee. Not appending optimistically-then-rolling-back on failure avoids
  // ever showing a message that didn't actually reach the other person.
  const handleSendChatMessage = async (
    receiverId: string, 
    content: string, 
    replyToId?: string,
    attachmentUrl?: string,
    attachmentName?: string,
    attachmentType?: string
  ): Promise<boolean> => {
    const newMsg: any = {
      id: `msg-${Date.now()}`,
      sender_id: currentUser.id,
      receiver_id: receiverId,
      content,
      is_read: false,
      reply_to_id: replyToId,
      created_at: new Date().toISOString(),
    };
    
    if (attachmentUrl) newMsg.attachment_url = attachmentUrl;
    if (attachmentName) newMsg.attachment_name = attachmentName;
    if (attachmentType) newMsg.attachment_type = attachmentType;
    if (supabaseActive) {
      try {
        const { error } = await supabaseRaw.from('chat_messages').insert(newMsg);
        if (error) throw error;
      } catch (err: any) {
        console.error('Failed to send chat message:', err);
        window.alert(`DB Insert Error: ${err.message || JSON.stringify(err)}`);
        showNotification('Unable to send message.', 'info');
        return false;
      }
    }
    setChatMessages((prev) => [...prev, newMsg]);
    return true;
  };

  const handleUploadChatAttachment = async (file: File): Promise<{ url: string; name: string; type: string } | null> => {
    if (!supabaseActive) {
      showNotification('Chat attachments require a connected Supabase backend.', 'info');
      return null;
    }
    
    // Ensure the folder structure organizes by sender ID and date to avoid collisions
    const folderDate = new Date().toISOString().split('T')[0];
    const timestamp = Date.now();
    const safeName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
    const storagePath = `${currentUser.id}/${folderDate}/${timestamp}_${safeName}`;

    try {
      const { error: uploadError } = await withResultRetry(() =>
        supabaseRaw.storage.from('chat-attachments').upload(storagePath, file, { contentType: file.type })
      );

      if (uploadError) {
        console.error('Supabase chat attachment upload error:', uploadError);
        throw uploadError;
      }
      
      const { data } = supabaseRaw.storage.from('chat-attachments').getPublicUrl(storagePath);
      
      return {
        url: data.publicUrl,
        name: file.name,
        type: file.type.startsWith('image/') ? 'image' : 'file'
      };
    } catch (err: any) {
      console.error('Failed to upload chat attachment:', err);
      window.alert(`Upload Error: ${err.message || JSON.stringify(err)}`);
      showNotification('Failed to upload attachment.', 'info');
      return null;
    }
  };

  const handleEditChatMessage = async (messageId: string, content: string): Promise<boolean> => {
    const message = chatMessages.find((item) => item.id === messageId);
    const trimmedContent = content.trim();
    if (!message || message.sender_id !== currentUser.id || !trimmedContent) return false;
    if (message.content === trimmedContent) return true;

    if (supabaseActive) {
      try {
        const { error } = await supabaseRaw
          .from('chat_messages')
          .update({ content: trimmedContent })
          .eq('id', messageId);
        if (error) throw error;
      } catch (err) {
        console.error('Failed to edit chat message:', err);
        showNotification('Unable to edit message.', 'info');
        return false;
      }
    }

    setChatMessages((prev) =>
      prev.map((item) => (item.id === messageId ? { ...item, content: trimmedContent } : item))
    );
    return true;
  };

  const handleDeleteChatMessage = async (messageId: string): Promise<boolean> => {
    const message = chatMessages.find((item) => item.id === messageId);
    if (!message || message.sender_id !== currentUser.id) return false;

    if (supabaseActive) {
      try {
        const { error } = await supabaseRaw.from('chat_messages').delete().eq('id', messageId);
        if (error) throw error;
      } catch (err) {
        console.error('Failed to delete chat message:', err);
        showNotification('Unable to delete message.', 'info');
        return false;
      }
    }

    setChatMessages((prev) => prev.filter((item) => item.id !== messageId));
    return true;
  };

  const handleClearChatConversation = async (otherUserId: string): Promise<boolean> => {
    const clearRecord: ChatConversationClearRecord = {
      user_id: currentUser.id,
      other_user_id: otherUserId,
      cleared_at: new Date().toISOString(),
    };

    if (supabaseActive) {
      try {
        const { data, error } = await supabaseRaw
          .from('chat_conversation_clears')
          .upsert(clearRecord, { onConflict: 'user_id,other_user_id' })
          .select()
          .single();
        if (error) throw error;
        if (data) Object.assign(clearRecord, data as ChatConversationClearRecord);
      } catch (err) {
        console.error('Failed to clear chat conversation:', err);
        showNotification('Unable to clear conversation.', 'info');
        return false;
      }
    }

    setChatConversationClears((prev) => [
      ...prev.filter(
        (item) => item.user_id !== currentUser.id || item.other_user_id !== otherUserId
      ),
      clearRecord,
    ]);

    const conversationLink = `chat:${otherUserId}`;
    setNotifications((prev) => {
      prev.forEach((notification) => {
        if (
          notification.user_id === currentUser.id &&
          !notification.is_read &&
          notification.link_url === conversationLink
        ) {
          locallyReadNotificationIds.current.add(notification.id);
        }
      });
      return prev.map((notification) =>
        notification.user_id === currentUser.id &&
        !notification.is_read &&
        notification.link_url === conversationLink
          ? { ...notification, is_read: true }
          : notification
      );
    });
    if (supabaseActive) {
      supabaseRaw
        .from('notifications')
        .update({ is_read: true })
        .eq('user_id', currentUser.id)
        .eq('is_read', false)
        .eq('link_url', conversationLink)
        .then(({ error }) => {
          if (error) console.error('Failed to dismiss cleared-conversation notifications:', error);
        });
    }
    return true;
  };

  // MiniChat conversation open: mark that thread's unread messages (where I'm the receiver)
  // read — matches chat_messages_update_rls's receiver_id = app_user_id() exactly.
  const handleOpenChatConversation = async (otherUserId: string) => {
    const clearedAt = chatConversationClears.find(
      (item) => item.user_id === currentUser.id && item.other_user_id === otherUserId
    )?.cleared_at;
    const unreadIds = chatMessages
      .filter(
        (m) =>
          m.sender_id === otherUserId &&
          m.receiver_id === currentUser.id &&
          !m.is_read &&
          (!clearedAt || new Date(m.created_at).getTime() > new Date(clearedAt).getTime())
      )
      .map((m) => m.id);
    const conversationLink = `chat:${otherUserId}`;
    const hasUnreadChatNotifications = notifications.some(
      (notification) =>
        notification.user_id === currentUser.id &&
        !notification.is_read &&
        notification.link_url === conversationLink
      );

    // The notification trigger writes notif-chat-<message-id> atomically with the message.
    // Recording these IDs before its Realtime INSERT arrives preserves this acknowledgement even
    // if that INSERT payload is delivered after the notification UPDATE.
    unreadIds.forEach((messageId) => locallyReadNotificationIds.current.add(`notif-chat-${messageId}`));

    if (hasUnreadChatNotifications || unreadIds.length > 0) {
      setNotifications((prev) => {
        prev.forEach((notification) => {
          if (
            notification.user_id === currentUser.id &&
            !notification.is_read &&
            notification.link_url === conversationLink
          ) {
            locallyReadNotificationIds.current.add(notification.id);
          }
        });
        return prev.map((notification) =>
          notification.user_id === currentUser.id &&
          !notification.is_read &&
          notification.link_url === conversationLink
            ? { ...notification, is_read: true }
            : notification
        );
      });
      if (supabaseActive) {
        supabaseRaw
          .from('notifications')
          .update({ is_read: true })
          .eq('user_id', currentUser.id)
          .eq('is_read', false)
          .eq('link_url', conversationLink)
          .then(({ error }) => {
            if (error) console.error('Failed to persist chat notification read status:', error);
          });
      }
    }

    if (unreadIds.length === 0) return;

    if (supabaseActive) {
      try {
        const { error } = await supabaseRaw.from('chat_messages').update({ is_read: true }).in('id', unreadIds);
        if (error) throw error;
      } catch (err: any) {
        console.error('Failed to mark chat messages as read:', err);
        return;
      }
    }
    setChatMessages((prev) =>
      prev.map((m) => (unreadIds.includes(m.id) ? { ...m, is_read: true } : m))
    );
  };

  // A PASSWORD_RECOVERY session takes precedence over everything else below
  // — including an already-authenticatedUser, which shouldn't be possible
  // at the same time, but this ordering keeps that invariant explicit
  // rather than relied upon.
  if (isPasswordRecovery) {
    return <SetPasswordScreen onComplete={handlePasswordRecoveryComplete} />;
  }

  // Same precedence as isPasswordRecovery above — an already-consumed/expired recovery or
  // invitation link should never be silently indistinguishable from "no link at all" (the exact
  // symptom that made the Telegram-crawler-consumes-the-token bug look like a mystery).
  if (authLinkError) {
    return (
      <div
        className="min-h-screen flex flex-col justify-center items-center py-12 px-4 sm:px-6 lg:px-8 font-sans text-[#e9d9fb] relative"
        dir="ltr"
        style={{ background: 'var(--gradient-page)' }}
      >
        <div className="fixed inset-0 pointer-events-none overflow-hidden">
          <div className="absolute -top-32 right-1/3 w-96 h-96 rounded-full blur-[150px] opacity-25" style={{ background: 'var(--purple-dark)' }} />
          <div className="absolute -bottom-32 left-1/3 w-96 h-96 rounded-full blur-[150px] opacity-20" style={{ background: '#3b82f6' }} />
        </div>
        <div
          className="relative w-full max-w-md rounded-2xl p-6 sm:p-8 shadow-2xl backdrop-blur-xl border text-center"
          style={{ background: 'rgba(21, 16, 32, 0.88)', borderColor: 'var(--border-strong)' }}
        >
          <AlertCircle className="w-10 h-10 mx-auto mb-4" style={{ color: 'var(--roas-bad)' }} />
          <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white mb-2">
            This link has already been used or has expired
          </h1>
          <p className="text-xs sm:text-sm text-[#a89bb8] mb-4">Ask an admin to resend your invitation link.</p>
          <p className="text-[11px] text-stone-500">{authLinkError}</p>
        </div>
      </div>
    );
  }

  // If no authenticated employee, render the dedicated Employee Portal Login
  if (!authenticatedUser) {
    return (
      <>
        {testHandoff && (
          <div className="fixed inset-x-0 top-0 z-50 flex flex-wrap items-center justify-between gap-2 border-b border-amber-500 bg-amber-950 px-4 py-3 text-sm text-amber-100">
            <span>TESTING LOGIN — Sign in normally with the employee's Auth email: <strong>{testHandoff.email}</strong></span>
            <button onClick={() => { sessionStorage.removeItem(TEST_SESSION_KEY); setTestHandoff(null); }}
              className="rounded-lg border border-amber-400 px-3 py-1">Return to Admin Login</button>
          </div>
        )}
        <EmployeeLogin
          key={testHandoff?.authId || 'normal-login'}
          users={users}
          onLoginSuccess={handleLoginSuccess}
          supabaseActive={supabaseActive}
          realTestEmail={testHandoff?.email}
        />
      </>
    );
  }

  // A custom-role user's getRoleInfo()/allowedModules resolution depends on the custom-roles
  // cache (data/customRoles.ts) having finished loading — until then it fail-closes to "no
  // modules", which would otherwise flash the AccessDenied screen below on every login. Built-in
  // roles never depend on that cache, so this never changes what they see or when they see it.
  if (!isBuiltInRole(currentUser.role) && !customRolesLoaded) {
    return (
      <div
        className="min-h-screen flex items-center justify-center"
        style={{ background: 'var(--gradient-page)', color: 'var(--lilac)' }}
      >
        <div className="text-sm text-[#a89bb8]">Loading your access permissions…</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-16" dir="ltr" style={{ background: 'var(--gradient-page)', color: 'var(--lilac)' }}>
      {/* "New version deployed" banner — see the isNewVersionAvailable effect above. Rendered
          above the sticky header, in normal flow (not itself sticky, to avoid fighting the
          header's own `sticky top-0`) — visible immediately on load/reload from every
          tab/module. No dismiss button: the whole point is this tab is running stale code until
          it reloads, so the nag should stay until that happens rather than let someone click it
          away and forget. */}
      {isNewVersionAvailable && (
        <div
          className="flex flex-wrap items-center justify-center gap-3 px-4 py-2.5 text-xs font-semibold text-white"
          style={{ background: 'var(--gradient-badge)' }}
        >
          <span>A new version of the system is available — refresh to get the latest fixes and updates.</span>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-3 py-1 rounded-lg bg-white/20 hover:bg-white/30 transition-colors"
          >
            Refresh Now
          </button>
        </div>
      )}
      {/* Top Navigation Bar adhering to Kesra Brand Identity */}
      <header
        className="sticky top-0 z-40 backdrop-blur-md px-6 py-3.5 border-b"
        style={{
          background: 'var(--header-surface)',
          borderColor: 'var(--nav-border)',
        }}
      >
        <div className="max-w-screen-2xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setIsMobileSidebarOpen(true)}
              className="md:hidden p-2 -ml-1 rounded-lg transition-colors shrink-0"
              style={{ background: 'var(--control-surface)', border: '1px solid var(--border-soft)', color: 'var(--text-mid)' }}
              title="Open navigation menu"
              aria-label="Open navigation menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div
              className="w-10 h-10 rounded-[12px] flex items-center justify-center shadow-lg font-bold text-lg"
              style={{
                background: 'var(--gradient-badge)',
                border: '1px solid var(--border-strong)',
                color: 'var(--on-accent)',
              }}
            >
              K
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1
                  className="text-lg font-bold tracking-tight"
                  style={{
                    background: 'var(--gradient-title-text)',
                    WebkitBackgroundClip: 'text',
                    WebkitTextFillColor: 'transparent',
                  }}
                >
                  Kesra Management System
                </h1>
                <span
                  className="text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider"
                  style={{
                    background: 'var(--nav-badge-purple-tint)',
                    color: 'var(--purple-light)',
                    border: '1px solid var(--border-soft)',
                  }}
                >
                  Operational System
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3">
            {canAccessTestingMode && usersLoadedFromSupabase && (
              <button
                onClick={() => setIsTestingSelectorOpen(true)}
                className="employee-testing-action hidden md:block rounded-xl border border-amber-600/60 bg-amber-950/40 px-3 py-2 text-xs font-bold text-amber-200 hover:bg-amber-900/60"
              >
                Employee Testing Mode
              </button>
            )}
            {/* TEMPORARY TRANSITION FEATURE — see the constants near the top of this file. */}
            {canAccessImpersonation && usersLoadedFromSupabase && (
              <button
                onClick={() => setIsImpersonationSelectorOpen(true)}
                className="employee-impersonation-action hidden md:block rounded-xl border border-red-600/60 bg-red-950/40 px-3 py-2 text-xs font-bold text-red-200 hover:bg-red-900/60"
                title="Temporary transition tool — log in as an employee without their password"
              >
                Impersonate Employee
              </button>
            )}
            {canAccessTestIdentityLauncher && usersLoadedFromSupabase && (
              <button
                onClick={() => setIsTestIdentityLauncherOpen(true)}
                className="test-identity-launcher-action hidden md:block rounded-xl border border-purple-600/60 bg-purple-950/40 px-3 py-2 text-xs font-bold text-purple-200 hover:bg-purple-900/60"
                title="Create a synthetic test identity to safely try a change with any role, without touching real client/task data"
              >
                Test Identity
              </button>
            )}
            {canAccessTestIdentityLauncher && usersLoadedFromSupabase && (
              <div className="hidden md:block">
                <OpenTestSessionsPanel
                  fetchOpenSessions={fetchOpenTestSessions}
                  onCloseSession={closeTestIdentitySession}
                  resolveRequesterName={(userId) => users.find((u) => u.id === userId)?.name || userId}
                />
              </div>
            )}
            {/* زر النشاط الحي للمديرين — hidden below md: a desk-admin convenience, not essential mobile nav.
                Also shown to the four team-lead roles, who get their own team-scoped feed (task
                events only, via team_task_activity_feed()) instead of the admin activities read —
                see the activities/team-feed fetch effect above. */}
            {['executive', 'head_of_technical', 'am_team_lead', 'media_buying_team_lead', 'seo_team_lead', 'social_media_team_lead'].includes(currentUser.role) && (
              <button
                onClick={() => setIsActivityFeedOpen(!isActivityFeedOpen)}
                className="hidden md:flex text-xs px-4 py-2 rounded-xl font-bold items-center gap-2 transition-all shadow-lg hover:shadow-purple-500/20 hover:-translate-y-0.5 active:translate-y-0 text-white"
                style={{ background: 'var(--gradient-badge)', border: '1px solid var(--border-strong)' }}
              >
                <div className="w-2 h-2 rounded-full bg-emerald-300 animate-pulse border border-emerald-500" />
                Live Activity Feed ⚡
              </button>
            )}

            {/* Light/Dark Theme Toggle */}
            <button
              onClick={toggleTheme}
              className="p-1.5 rounded-lg transition-colors shrink-0"
              style={{ background: 'var(--control-surface)', border: '1px solid var(--border-soft)', color: 'var(--text-mid)' }}
              title={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
            >
              {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            </button>

            {/* Notification Bell */}
            <NotificationBell
              notifications={notifications.filter(n => n.user_id === currentUser.id)}
              users={users}
              onMarkAsRead={handleMarkNotificationAsRead}
              onMarkAllAsRead={handleMarkAllNotificationsAsRead}
              onNotificationClick={handleNotificationClick}
            />

            {/* Online Users Widget — hidden below md, not essential mobile nav */}
            <div className="hidden md:block">
              <OnlineUsersWidget
                users={users}
                tasks={tasks}
                taskAssignees={taskAssignees}
                clients={clients}
                onlineUserIds={onlineUserIds}
                onEnsureUserDeliveredTasksLoaded={ensureClosedTasksForUser}
              />
            </div>

            {/* Supabase Status Indicator — hidden below md, decorative connection info */}
            <div
              className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs"
              style={{
                background: 'var(--control-surface)',
                border: '1px solid var(--border-soft)',
              }}
              title={supabaseActive ? 'Connected to Supabase - RLS Active' : 'Supabase RLS Ready'}
            >
              <div
                className="w-2 h-2 rounded-full animate-pulse"
                style={{ background: supabaseActive ? 'var(--roas-good)' : 'var(--roas-mid)' }}
              />
              <span style={{ color: supabaseActive ? 'var(--roas-good)' : 'var(--roas-mid)' }}>
                {supabaseActive ? 'Supabase Connected (RLS Active)' : 'Supabase Configured'}
              </span>
            </div>


            {/* Global Refresh (moved here from the old nav bar — refreshes every module's data) */}
            <button
              onClick={loadData}
              className="p-1.5 rounded-lg transition-colors shrink-0"
              style={{ background: 'var(--control-surface)', border: '1px solid var(--border-soft)', color: 'var(--text-mid)' }}
              title="Refresh data"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>

            {/* Authenticated Employee Badge & Portal Indicator */}
            <div
              className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl border backdrop-blur-md shadow-sm"
              style={{
                background: 'var(--control-surface)',
                borderColor: 'var(--border-soft)',
              }}
            >
              <div
                className="w-7 h-7 rounded-lg flex items-center justify-center font-bold text-xs shadow-inner"
                style={{ background: userRoleInfo.badgeBg, color: userRoleInfo.badgeText }}
              >
                {currentUser.name.charAt(0)}
              </div>
              <div className="flex flex-col text-left">
                <div className="text-xs font-bold flex items-center gap-1.5" style={{ color: 'var(--text-hi)' }}>
                  <span>{currentUser.name}</span>
                  <span
                    className="hidden sm:inline-block px-1.5 py-0.2 rounded text-[10px] font-semibold"
                    style={{ background: userRoleInfo.badgeBg, color: userRoleInfo.badgeText }}
                  >
                    {userRoleInfo.englishTitle}
                  </span>
                </div>
                <div className="hidden sm:block text-[10px]" style={{ color: 'var(--header-muted)' }}>
                  {currentUser.team || 'Agency'}
                </div>
              </div>
            </div>

            {/* Logout Button */}
            <button
              onClick={handleLogout}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-stone-300 hover:text-red-300 hover:bg-red-950/40 border border-transparent hover:border-red-900/40 transition-all"
              title="Sign out from session"
            >
              <LogOut className="w-3.5 h-3.5 text-red-400" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
        {testHandoff && authenticatedUser && (
          <div className="mx-auto mt-3 flex max-w-screen-2xl flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500 bg-amber-950/80 px-4 py-2 text-xs text-amber-100" role="status">
            <span className="font-bold">
              {isRealTestSession
                ? `TESTING SESSION — Logged in as ${authenticatedUser.name} — ${getRoleInfo(authenticatedUser.role).englishTitle}`
                : 'TESTING SESSION — Verifying employee Auth identity and RLS; do not test until verified'}
              {isRealTestSession && <span className="ml-2 font-normal">(real employee Supabase Auth and RLS session)</span>}
            </span>
            <button onClick={handleExitEmployeeTest} className="rounded-lg bg-amber-300 px-3 py-1 font-bold text-black hover:bg-amber-200">
              Exit Testing Session
            </button>
          </div>
        )}
        {impersonationHandoff && authenticatedUser && (
          <div className="mx-auto mt-3 flex max-w-screen-2xl flex-wrap items-center justify-between gap-2 rounded-xl border border-red-500 bg-red-950/80 px-4 py-2 text-xs text-red-100" role="status">
            <span className="font-bold">
              {isRealImpersonationSession
                ? `IMPERSONATING — Logged in as ${authenticatedUser.name} — ${getRoleInfo(authenticatedUser.role).englishTitle} (temporary transition tool, not a permanent feature)`
                : 'IMPERSONATING — Verifying employee Auth identity and RLS; do not act until verified'}
            </span>
            <button onClick={() => void handleExitImpersonation()} className="rounded-lg bg-red-300 px-3 py-1 font-bold text-black hover:bg-red-200">
              Exit Impersonation
            </button>
          </div>
        )}
      </header>

      {/* Sidebar + Content shell */}
      <div className="flex">
        {/* Backdrop, mobile only — closes the drawer on outside tap. z-[95] sits above
            the header (z-40) and the floating chat/AI buttons (z-[90]) so both are
            actually dimmed and untappable while the drawer is open, instead of
            visibly "poking through" the overlay. */}
        {isMobileSidebarOpen && (
          <div
            className="fixed inset-0 z-[95] bg-black/60 md:hidden"
            onClick={() => setIsMobileSidebarOpen(false)}
            aria-hidden="true"
          />
        )}

        {/* Left Sidebar Navigation - Filtered strictly by Employee's Role Permissions.
            Fixed off-canvas drawer below md (toggled via isMobileSidebarOpen), sticky
            in-flow column at md and up — same positioning/sizing either way. z-[96]
            keeps it above its own backdrop; dvh (not vh) so the drawer's height
            tracks the real visible viewport on mobile browsers whose address bar
            shrinks/grows the usable area. */}
        <aside
          className={`fixed md:sticky left-0 z-[96] md:z-auto w-60 shrink-0 border-r overflow-y-auto backdrop-blur-md transition-transform duration-200 ease-in-out md:translate-x-0 ${
            isMobileSidebarOpen ? 'translate-x-0' : '-translate-x-full'
          } ${(testHandoff || impersonationHandoff) ? 'top-[110px] h-[calc(100dvh-110px)]' : 'top-[65px] h-[calc(100dvh-65px)]'}`}
          style={{
            background: 'var(--navigation-surface)',
            borderColor: 'var(--nav-border)',
          }}
        >
          <div className="flex items-center justify-between px-4 pt-4 md:hidden">
            <span className="text-[11px] font-bold text-stone-400 uppercase tracking-wider">Menu</span>
            <button
              onClick={() => setIsMobileSidebarOpen(false)}
              className="p-1.5 rounded-lg text-stone-400 hover:text-white transition-colors"
              aria-label="Close navigation menu"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <nav className="flex flex-col gap-1.5 p-4">
            {/* Tab -1: My Work (personal landing view — clients/tasks/deadlines/daily log/performance) */}
            {userRoleInfo.allowedModules.includes('my_work') && (
              <button
                onClick={() => handleTabChange('my_work')}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2.5 sidebar-nav-item ${
                  activeTab === 'my_work'
                  ? 'sidebar-nav-item--active ring-1 ring-purple-400 shadow-md'
                  : 'sidebar-nav-item--inactive'
                }`}
              >
                <Briefcase className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">My Work</span>
              </button>
            )}

            {/* head_of_sales's own module — a dedicated nav item rather than reusing Onboarding,
                since its screen (HeadOfSalesPortalView) is an agency-wide status overview, not
                the onboarding queue. See data/roles.ts's 'client_overview' AppModuleId comment. */}
            {userRoleInfo.allowedModules.includes('client_overview') && (
              <button
                onClick={() => handleTabChange('client_overview')}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2.5 sidebar-nav-item ${
                  activeTab === 'client_overview'
                  ? 'sidebar-nav-item--active ring-1 ring-purple-400 shadow-md'
                  : 'sidebar-nav-item--inactive'
                }`}
              >
                <Building2 className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">Clients Overview</span>
              </button>
            )}

            {/* Tab 0: Leadership Dashboard */}
            {userRoleInfo.allowedModules.includes('dashboard') && (
              <button
                onClick={() => handleTabChange('dashboard')}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2.5 sidebar-nav-item ${
                  activeTab === 'dashboard'
                  ? 'sidebar-nav-item--active ring-1 ring-purple-400 shadow-md'
                  : 'sidebar-nav-item--inactive'
                }`}
              >
                <Gauge className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">Dashboard</span>
              </button>
            )}

            {/* Tab 1: Onboarding & Briefs — gated by canAccessClientOnboarding (not
                allowedModules), the same check AMQueue.tsx enforces, so this item is never shown
                to a role that would land on "Access Restricted" after clicking it. */}
            {canAccessClientOnboarding(currentUser.role) && (
              <button
                onClick={() => handleTabChange('onboarding')}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2.5 sidebar-nav-item ${
                  activeTab === 'onboarding'
                  ? 'sidebar-nav-item--active ring-1 ring-purple-400 shadow-md'
                  : 'sidebar-nav-item--inactive'
                }`}
              >
                <FileText className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">Client Onboarding</span>
                <span
                  className="px-1.5 py-0.2 rounded-full text-[10px] shrink-0 nav-badge"
                  style={{
                  background: 'var(--nav-badge-purple-tint)',
                  color: 'var(--white)',
                  }}
                >
                  {onboardingClientsCount}
                </span>
              </button>
            )}

            {/* Tab: Service Briefs Routing (service teams + AM) */}
            {userRoleInfo.allowedModules.includes('service_briefs') && (
              <button
                onClick={() => handleTabChange('service_briefs')}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2.5 sidebar-nav-item ${
                  activeTab === 'service_briefs'
                  ? 'sidebar-nav-item--active ring-1 ring-purple-400 shadow-md'
                  : 'sidebar-nav-item--inactive'
                }`}
              >
                <Layers className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">Service Briefs</span>
                <span
                  className="px-1.5 py-0.2 rounded-full text-[10px] shrink-0 nav-badge"
                  style={{
                  background: 'var(--nav-badge-purple-tint)',
                  color: 'var(--white)',
                  }}
                >
                  {briefs.length}
                </span>
              </button>
            )}

            {/* Tab 2: Capacity Management */}
            {userRoleInfo.allowedModules.includes('capacity') && (
              <button
                onClick={() => handleTabChange('capacity')}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2.5 sidebar-nav-item ${
                  activeTab === 'capacity'
                  ? 'sidebar-nav-item--active ring-1 ring-purple-400 shadow-md'
                  : 'sidebar-nav-item--inactive'
                }`}
              >
                <Gauge className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">Capacity Management</span>
                <span
                  className="px-1.5 py-0.2 rounded-full text-[10px] shrink-0 nav-badge"
                  style={{
                  background: 'var(--nav-badge-green-tint)',
                  color: 'var(--roas-good)',
                  }}
                >
                  Live
                </span>
              </button>
            )}

            {/* Client Renewals (2026-11-18): a dedicated collections view, separate from
                AMQueue's status-based Renewal Queue — see ClientRenewalsPage.tsx. */}
            {userRoleInfo.allowedModules.includes('renewals') && (
              <button
                onClick={() => handleTabChange('renewals')}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2.5 sidebar-nav-item ${
                  activeTab === 'renewals'
                  ? 'sidebar-nav-item--active ring-1 ring-purple-400 shadow-md'
                  : 'sidebar-nav-item--inactive'
                }`}
              >
                <RefreshCw className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">AM Renewal</span>
              </button>
            )}

            {/* Tab 3: Cross-Team Tasks */}
            {userRoleInfo.allowedModules.includes('tasks') && (
              <button
                onClick={() => handleTabChange('tasks')}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2.5 sidebar-nav-item ${
                  activeTab === 'tasks'
                  ? 'sidebar-nav-item--active ring-1 ring-purple-400 shadow-md'
                  : 'sidebar-nav-item--inactive'
                }`}
              >
                <Kanban className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">Task Board</span>
                <span
                  className="px-1.5 py-0.2 rounded-full text-[10px] shrink-0 nav-badge"
                  style={{
                  background: 'var(--nav-badge-amber-tint)',
                  color: 'var(--roas-mid)',
                  }}
                >
                  {activeTasksCount} active
                </span>
              </button>
            )}

            {/* Inhouse module (2026-11-02) — executive/head_of_technical/marketing_manager always
                (allowedModules gates the tab; task_visible_v2's inhouse guard, migration
                20261228000000, gates the underlying data for everyone else regardless of this
                tab existing). Kesraa/Fast Growth's own Creative & Design/Video Production/
                Programming work — a second CrossTeamTaskBoard instance, not a new component.
                Also shown (2026-11-07) to any other agent who is the creator or an assignee of at
                least one Inhouse task (hasOwnInhouseWork) — see its definition above for why. */}
            {(userRoleInfo.allowedModules.includes('inhouse') || hasOwnInhouseWork) && (
              <button
                onClick={() => handleTabChange('inhouse')}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2.5 sidebar-nav-item ${
                  activeTab === 'inhouse'
                  ? 'sidebar-nav-item--active ring-1 ring-purple-400 shadow-md'
                  : 'sidebar-nav-item--inactive'
                }`}
              >
                <Building2 className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">Inhouse</span>
              </button>
            )}

            {/* Tab 4: Daily Operations & Task Execution */}
            {userRoleInfo.allowedModules.includes('daily_operations') && (
              <button
                onClick={() => handleTabChange('daily_operations')}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2.5 sidebar-nav-item ${
                  activeTab === 'daily_operations'
                  ? 'sidebar-nav-item--active ring-1 ring-purple-400 shadow-md'
                  : 'sidebar-nav-item--inactive'
                }`}
              >
                <Clock className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">Daily Operations</span>
                {blockedTasksCount > 0 ? (
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-red-950 text-red-300 border border-red-500/40 font-mono shrink-0">
                    {blockedTasksCount} blocked
                  </span>
                ) : (
                  <span
                    className="px-1.5 py-0.2 rounded-full text-[10px] shrink-0 nav-badge"
                    style={{
                    background: 'var(--nav-badge-green-tint)',
                    color: 'var(--roas-good)',
                    }}
                  >
                    Active
                  </span>
                )}
              </button>
            )}

            {/* Tab 5: Campaign Management (Media Buying & Ads Hub) */}
            {userRoleInfo.allowedModules.includes('campaigns') && (
              <button
                onClick={() => handleTabChange('campaigns')}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2.5 sidebar-nav-item ${
                  activeTab === 'campaigns'
                  ? 'sidebar-nav-item--active ring-1 ring-purple-400 shadow-md'
                  : 'sidebar-nav-item--inactive'
                }`}
              >
                <Target className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">Campaigns</span>
                <span
                  className="px-1.5 py-0.2 rounded-full text-[10px] shrink-0 nav-badge"
                  style={{
                    background: 'var(--nav-badge-blue-tint)',
                    color: 'var(--nav-badge-blue-ink)',
                  }}
                >
                  {campaigns.filter((c) => (c.status || c.results?.status) === 'active').length} active
                </span>
              </button>
            )}

            {/* Tab 5b: Media Buyers Mentorship Tracker */}
            {userRoleInfo.allowedModules.includes('mentorship') && (
              <button
                onClick={() => handleTabChange('mentorship')}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2.5 sidebar-nav-item ${
                  activeTab === 'mentorship'
                  ? 'sidebar-nav-item--active ring-1 ring-purple-400 shadow-md'
                  : 'sidebar-nav-item--inactive'
                }`}
              >
                <TrendingUp className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">Mentorship</span>
              </button>
            )}

            {/* Tab 6: Reports & Comparisons (Reporting Engine) */}
            {userRoleInfo.allowedModules.includes('reports') && (
              <button
                onClick={() => handleTabChange('reports')}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2.5 sidebar-nav-item ${
                  activeTab === 'reports'
                  ? 'sidebar-nav-item--active ring-1 ring-purple-400 shadow-md'
                  : 'sidebar-nav-item--inactive'
                }`}
              >
                <BarChart3 className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">Reports</span>
              </button>
            )}

            {userRoleInfo.allowedModules.includes('employees') && (
              <button
                onClick={() => handleTabChange('employees')}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2.5 sidebar-nav-item ${
                  activeTab === 'employees'
                  ? 'sidebar-nav-item--active ring-1 ring-purple-400 shadow-md'
                  : 'sidebar-nav-item--inactive'
                }`}
              >
                <UserPlus className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">Employees</span>
              </button>
            )}

            {userRoleInfo.allowedModules.includes('brief_templates') && (
              <button
                onClick={() => handleTabChange('brief_templates')}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2.5 sidebar-nav-item ${
                  activeTab === 'brief_templates'
                  ? 'sidebar-nav-item--active ring-1 ring-purple-400 shadow-md'
                  : 'sidebar-nav-item--inactive'
                }`}
              >
                <ClipboardList className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">Brief Templates</span>
              </button>
            )}

            {/* Live Activity Feed — mobile only; desktop keeps its own header button
                (hidden md:flex above) instead of duplicating it here. Same role set as the
                desktop button — see its own comment above. */}
            {['executive', 'head_of_technical', 'am_team_lead', 'media_buying_team_lead', 'seo_team_lead', 'social_media_team_lead'].includes(currentUser.role) && (
              <div className="md:hidden mt-2 pt-2 border-t" style={{ borderColor: 'var(--border-soft)' }}>
                <button
                  onClick={() => {
                    setIsActivityFeedOpen(true);
                    setIsMobileSidebarOpen(false);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2.5 text-white"
                  style={{ background: 'var(--gradient-badge)', border: '1px solid var(--border-strong)' }}
                >
                  <div className="w-2 h-2 rounded-full bg-emerald-300 animate-pulse border border-emerald-500 shrink-0" />
                  <span className="flex-1 text-left">Live Activity Feed ⚡</span>
                </button>
              </div>
            )}

            {/* Open Test Sessions safety net — mobile drawer. This is NOT a desk-admin convenience
                like the two buttons above (hidden md:block); it is how a leaked synthetic test
                session gets closed, so unlike them it must be reachable on every screen size, not
                just desktop. Desktop keeps its own header copy (wrapped in hidden md:block above). */}
            {canAccessTestIdentityLauncher && usersLoadedFromSupabase && (
              <div className="md:hidden mt-2 pt-2 border-t" style={{ borderColor: 'var(--border-soft)' }}>
                <OpenTestSessionsPanel
                  fetchOpenSessions={fetchOpenTestSessions}
                  onCloseSession={closeTestIdentitySession}
                  resolveRequesterName={(userId) => users.find((u) => u.id === userId)?.name || userId}
                />
              </div>
            )}
          </nav>
        </aside>
      {/* Main Workspace */}
      <main className="flex-1 min-w-0 max-w-screen-2xl mx-auto px-6 lg:px-10 pt-6 space-y-6">
        {/* Floating Notification */}
        {notification && (
          <div
            className="p-3.5 rounded-xl text-xs flex items-center justify-between gap-3 shadow-2xl transition-all"
            style={{
              background: 'var(--gradient-card)',
              border: '1px solid var(--purple)',
              color: 'var(--white)',
            }}
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4" style={{ color: 'var(--roas-good)' }} />
              <span>{notification.text}</span>
            </div>
            <button
              onClick={() => setNotification(null)}
              className="text-stone-400 hover:text-white text-xs px-2 py-0.5 rounded"
            >
              Close
            </button>
          </div>
        )}

        {/* Security & Access Protection: Unauthorized State Check */}
        {unauthorizedRoute ? (
          <AccessDenied
            currentUser={currentUser}
            attemptedModuleOrPortal={unauthorizedRoute}
            onNavigateToHomePortal={handleNavigateToHomePortal}
          />
        ) : !canAccessModule(currentUser.role, activeTab) ? (
          <AccessDenied
            currentUser={currentUser}
            attemptedModuleOrPortal={activeTab}
            onNavigateToHomePortal={handleNavigateToHomePortal}
          />
        ) : (
          <>
            {/* Dedicated Role-Based Portal Header (Dashboard tab only) */}
            {activeTab === 'dashboard' && (
              <RolePortalHeader
                currentUser={currentUser}
                tasks={tasks}
                clients={clients}
              />
            )}

            {/* Tab 0: Leadership Dashboard */}
            {activeTab === 'dashboard' && (
              <div className="space-y-6">
                <DashboardHub
                  currentUser={currentUser}
                  users={users}
                  clients={clients}
                  campaigns={campaigns}
                  tasks={tasks}
                  taskAssignees={taskAssignees}
                  socialInsights={socialInsights}
                  seoInsights={seoInsights}
                  assignments={assignments}
                  briefs={briefs}
                  onNavigateToModule={handleNavigateToModule}
                  onEnsureSocialInsightsSince={ensureSocialInsightsSince}
                  onEnsureSeoInsightsSince={ensureSeoInsightsSince}
                />
              </div>
            )}

            {/* Tab -1: My Work (personal landing view) */}
            {activeTab === 'my_work' && (
              <div className="space-y-6">
                <MyWorkHub
                  currentUser={currentUser}
                  clients={clients}
                  assignments={assignments}
                  tasks={tasks}
                  taskAssignees={taskAssignees}
                  taskComments={taskComments}
                  taskAttachments={taskAttachments}
                  onEnsureTaskThreadsLoaded={ensureTaskThreadsLoaded}
                  dailyLogs={dailyLogs}
                  dailyLogAttachments={dailyLogAttachments}
                  users={users}
                  extraNotes={extraNotes}
                  capacityLogs={capacityLogs}
                  taskTypes={taskTypes}
                  onUpdateTaskStatus={handleUpdateTaskStatus}
                  onCreateDailyLog={handleCreateDailyLog}
                  onUpdateDailyLog={handleUpdateDailyLog}
                  onDeleteDailyLog={handleDeleteDailyLog}
                  onUploadDailyLogAttachment={handleUploadDailyLogAttachment}
                  onDeleteDailyLogAttachment={handleDeleteDailyLogAttachment}
                  onCreateExtraNote={handleCreateExtraNote}
                  onUpdateExtraNote={handleUpdateExtraNote}
                  onDeleteExtraNote={handleDeleteExtraNote}
                  onNavigateToModule={handleNavigateToModule}
                  onMarkTaskViewed={handleMarkTaskViewed}
                  onHardDeleteTasks={handleHardDeleteTasks}
                  onOpenClientDashboard={openMyWorkHubClientDashboard}
                />
                {myWorkHubDashboardClient && (
                  <ClientDashboard
                    onEnsureBriefThreadLoaded={ensureBriefThreadLoaded}
                    client={myWorkHubDashboardClient}
                    initialTab={myWorkHubDashboardInitialTab}
                    lifecyclePeriods={clientLifecyclePeriodsByClientId[myWorkHubDashboardClient.id] || []}
                    renewalEvents={clientRenewalEventsByClientId[myWorkHubDashboardClient.id] || []}
                    users={users}
                    currentUser={currentUser}
                    briefs={briefs}
                    briefRevisions={briefRevisions}
                    campaigns={campaigns}
                    tasks={tasks}
                    dailyLogs={dailyLogs}
                    extraNotes={extraNotes}
                    assignments={assignments}
                    onRefreshAssignments={refreshAssignments}
                    reports={reports}
                    clientComparisons={clientComparisons}
                    socialInsights={socialInsights}
                    seoInsights={seoInsights}
                    clientPortalUser={clientPortalUsers.find((cpu) => cpu.client_id === myWorkHubDashboardClient.id) || null}
                    onClose={() => {
                      setMyWorkHubDashboardClientId(null);
                      setMyWorkHubDashboardInitialTab(undefined);
                    }}
                    onSaveBrief={handleSaveBrief}
                    onSubmitBrief={handleSubmitBrief}
                    briefFieldSchemas={briefFieldSchemas}
                    briefFieldSchemaRows={briefFieldSchemaRows}
                    onCreateBriefFieldSchema={handleCreateBriefFieldSchema}
                    onUpdateBriefFieldSchema={handleUpdateBriefFieldSchema}
                    onDeleteBriefFieldSchema={handleDeleteBriefFieldSchema}
                    onDeleteClient={handleDeleteClient}
                    onForceDeleteClient={handleHardDeleteClient}
                    onAssignAMAgent={handleAssignAMAgent}
                    onAssignAMTeamLead={handleAssignAMTeamLead}
                    onAssignServiceAgent={handleAssignServiceAgent}
                    onUnassignServiceAgent={handleUnassignServiceAgent}
                    onUpdateTaskStatus={handleUpdateTaskStatus}
                    onUpdateClientStatus={handleUpdateClientStatus}
                    onConfirmClientRenewal={handleConfirmClientRenewal}
                    onReopenClient={handleReopenClient}
                    onMarkClientViewed={handleMarkClientViewedByAMLead}
                    onGenerateComparison={handleGenerateComparison}
                    onGenerateReport={handleGenerateReport}
                    onGenerateAiSummary={handleGenerateCampaignSummary}
                    onGenerateUnifiedReport={handleGenerateUnifiedReport}
                    onGenerateMonthlyReportDraft={handleGenerateMonthlyReportDraft}
                    onApproveReport={handleApproveReport}
                    meetings={meetings}
                    onUploadMeetingRecording={handleUploadMeetingRecording}
                    onSaveMeetingNotes={handleSaveMeetingNotes}
                    platformConnections={platformConnections}
                    onSetPlatformConnectionStatus={handleSetPlatformConnectionStatus}
                    onCreatePortalLogin={handleCreatePortalLogin}
                    onRemovePortalLogin={handleRemovePortalLogin}
                    onGeneratePortalLink={handleGeneratePortalLink}
                    onRevokePortalLink={handleRevokePortalLink}
                    clientContracts={clientContracts}
                    onUploadClientContract={handleUploadClientContract}
                    onDeleteClientContract={handleDeleteClientContract}
                    onUpdatePaymentTracking={handleUpdatePaymentTracking}
                    onUpdateClientDates={handleUpdateClientDates}
                    onUpdateClientDetails={handleUpdateClientDetails}
                    onUpdateClientAccess={handleUpdateClientAccess}
                    onFetchClientAccess={handleFetchClientAccess}
                    briefAttachments={briefAttachments}
                    onUploadBriefAttachment={handleUploadBriefAttachment}
                    onDeleteBriefAttachment={handleDeleteBriefAttachment}
                    onFetchClientAccessAttachments={handleFetchClientAccessAttachments}
                    onUploadClientAccessAttachment={handleUploadClientAccessAttachment}
                    onDeleteClientAccessAttachment={handleDeleteClientAccessAttachment}
                    allClients={clients}
                    onPreviewMergeClients={handlePreviewMergeClients}
                    onMergeClients={handleMergeClients}
                  />
                )}
              </div>
            )}

            {/* head_of_sales's own module: agency-wide client status overview, no owner scoping
                (unlike SalesPortalView), click-through to the same full ClientDashboard, scoped
                down by ClientDashboard's own role gates (Overview & Contract / Assigned Team /
                Service Briefs, the latter view-only — owner's explicit request, 2026-11-09, scope
                widened the same day to include full Team/Brief viewing and Sales-style client
                registration). canRegisterClients below is the same CLIENT_REGISTRATION_ROLES check
                AMQueue.tsx's own Register/Bulk-Upload buttons already use. */}
            {activeTab === 'client_overview' && (
              <div className="space-y-6">
                <HeadOfSalesPortalView
                  clients={clients}
                  users={users}
                  onOpenClientDashboard={setHeadOfSalesDashboardClientId}
                  onOpenRegisterModal={canRegisterClients ? () => setIsRegisterModalOpen(true) : undefined}
                  onOpenBulkUploadModal={canRegisterClients ? () => setIsBulkClientUploadOpen(true) : undefined}
                />
                {headOfSalesDashboardClient && (
                  <ClientDashboard
                    onEnsureBriefThreadLoaded={ensureBriefThreadLoaded}
                    client={headOfSalesDashboardClient}
                    lifecyclePeriods={clientLifecyclePeriodsByClientId[headOfSalesDashboardClient.id] || []}
                    renewalEvents={clientRenewalEventsByClientId[headOfSalesDashboardClient.id] || []}
                    users={users}
                    currentUser={currentUser}
                    briefs={briefs}
                    briefRevisions={briefRevisions}
                    campaigns={campaigns}
                    tasks={tasks}
                    dailyLogs={dailyLogs}
                    extraNotes={extraNotes}
                    assignments={assignments}
                    onRefreshAssignments={refreshAssignments}
                    reports={reports}
                    clientComparisons={clientComparisons}
                    socialInsights={socialInsights}
                    seoInsights={seoInsights}
                    clientPortalUser={clientPortalUsers.find((cpu) => cpu.client_id === headOfSalesDashboardClient.id) || null}
                    onClose={() => setHeadOfSalesDashboardClientId(null)}
                    onSaveBrief={handleSaveBrief}
                    onSubmitBrief={handleSubmitBrief}
                    briefFieldSchemas={briefFieldSchemas}
                    briefFieldSchemaRows={briefFieldSchemaRows}
                    onCreateBriefFieldSchema={handleCreateBriefFieldSchema}
                    onUpdateBriefFieldSchema={handleUpdateBriefFieldSchema}
                    onDeleteBriefFieldSchema={handleDeleteBriefFieldSchema}
                    onDeleteClient={handleDeleteClient}
                    onForceDeleteClient={handleHardDeleteClient}
                    onAssignAMAgent={handleAssignAMAgent}
                    onAssignAMTeamLead={handleAssignAMTeamLead}
                    onAssignServiceAgent={handleAssignServiceAgent}
                    onUnassignServiceAgent={handleUnassignServiceAgent}
                    onUpdateTaskStatus={handleUpdateTaskStatus}
                    onUpdateClientStatus={handleUpdateClientStatus}
                    onConfirmClientRenewal={handleConfirmClientRenewal}
                    onReopenClient={handleReopenClient}
                    onMarkClientViewed={handleMarkClientViewedByAMLead}
                    onGenerateComparison={handleGenerateComparison}
                    onGenerateReport={handleGenerateReport}
                    onGenerateAiSummary={handleGenerateCampaignSummary}
                    onGenerateUnifiedReport={handleGenerateUnifiedReport}
                    onGenerateMonthlyReportDraft={handleGenerateMonthlyReportDraft}
                    onApproveReport={handleApproveReport}
                    meetings={meetings}
                    onUploadMeetingRecording={handleUploadMeetingRecording}
                    onSaveMeetingNotes={handleSaveMeetingNotes}
                    platformConnections={platformConnections}
                    onSetPlatformConnectionStatus={handleSetPlatformConnectionStatus}
                    onCreatePortalLogin={handleCreatePortalLogin}
                    onRemovePortalLogin={handleRemovePortalLogin}
                    onGeneratePortalLink={handleGeneratePortalLink}
                    onRevokePortalLink={handleRevokePortalLink}
                    clientContracts={clientContracts}
                    onUploadClientContract={handleUploadClientContract}
                    onDeleteClientContract={handleDeleteClientContract}
                    onUpdatePaymentTracking={handleUpdatePaymentTracking}
                    onUpdateClientDates={handleUpdateClientDates}
                    onUpdateClientDetails={handleUpdateClientDetails}
                    onUpdateClientAccess={handleUpdateClientAccess}
                    onFetchClientAccess={handleFetchClientAccess}
                    briefAttachments={briefAttachments}
                    onUploadBriefAttachment={handleUploadBriefAttachment}
                    onDeleteBriefAttachment={handleDeleteBriefAttachment}
                    onFetchClientAccessAttachments={handleFetchClientAccessAttachments}
                    onUploadClientAccessAttachment={handleUploadClientAccessAttachment}
                    onDeleteClientAccessAttachment={handleDeleteClientAccessAttachment}
                    allClients={clients}
                    onPreviewMergeClients={handlePreviewMergeClients}
                    onMergeClients={handleMergeClients}
                  />
                )}
              </div>
            )}

            {/* Tab 1: Onboarding & Briefs or Sales Portal */}
            {activeTab === 'onboarding' && (
              <div className="space-y-6">
                {currentUser.role === 'sales' ? (
                  <SalesPortalView
                    currentUser={currentUser}
                    clients={clients}
                    clientLifecyclePeriodsByClientId={clientLifecyclePeriodsByClientId}
                    clientRenewalEventsByClientId={clientRenewalEventsByClientId}
                    users={users}
                    assignments={assignments}
                    onRefreshAssignments={refreshAssignments}
                    onOpenRegisterModal={() => setIsRegisterModalOpen(true)}
                    onOpenBulkUploadModal={() => setIsBulkClientUploadOpen(true)}
                    onUpdateClientStatus={handleUpdateClientStatus}
                    onReopenClient={handleReopenClient}
                    clientContracts={clientContracts}
                    onUploadClientContract={handleUploadClientContract}
                    onDeleteClientContract={handleDeleteClientContract}
                    onUpdateClientDates={handleUpdateClientDates}
                    onUpdateClientDetails={handleUpdateClientDetails}
                    briefFieldSchemas={briefFieldSchemas}
                    briefFieldSchemaRows={briefFieldSchemaRows}
                  />
                ) : (
                  <AMQueue
                    onEnsureBriefThreadLoaded={ensureBriefThreadLoaded}
                    clients={clients}
                    clientLifecyclePeriodsByClientId={clientLifecyclePeriodsByClientId}
                    clientRenewalEventsByClientId={clientRenewalEventsByClientId}
                    users={users}
                    briefs={briefs}
                    briefRevisions={briefRevisions}
                    campaigns={campaigns}
                    tasks={tasks}
                    taskAssignees={taskAssignees}
                    reports={reports}
                    clientComparisons={clientComparisons}
                    socialInsights={socialInsights}
                    seoInsights={seoInsights}
                    clientPortalUsers={clientPortalUsers}
                    assignments={assignments}
                    onRefreshAssignments={refreshAssignments}
                    currentUser={currentUser}
                    currentUserId={currentUser.id}
                    onAssignAMAgent={handleAssignAMAgent}
                    onAssignAMTeamLead={handleAssignAMTeamLead}
                    onAssignServiceAgent={handleAssignServiceAgent}
                    onUnassignServiceAgent={handleUnassignServiceAgent}
                    onSaveBrief={handleSaveBrief}
                    onSubmitBrief={handleSubmitBrief}
                    briefFieldSchemas={briefFieldSchemas}
                    briefFieldSchemaRows={briefFieldSchemaRows}
                    onCreateBriefFieldSchema={handleCreateBriefFieldSchema}
                    onUpdateBriefFieldSchema={handleUpdateBriefFieldSchema}
                    onDeleteBriefFieldSchema={handleDeleteBriefFieldSchema}
                    onDeleteClient={handleDeleteClient}
                    onForceDeleteClient={handleHardDeleteClient}
                    onOpenRegisterModal={canRegisterClients ? () => setIsRegisterModalOpen(true) : undefined}
                    onOpenBulkUploadModal={canRegisterClients ? () => setIsBulkClientUploadOpen(true) : undefined}
                    onUpdateClientStatus={handleUpdateClientStatus}
                    onConfirmClientRenewal={handleConfirmClientRenewal}
                    onReorderClients={handleReorderClients}
                    onReopenClient={handleReopenClient}
                    onMarkClientViewed={handleMarkClientViewedByAMLead}
                    onNavigateToModule={handleNavigateToModule}
                    onGenerateComparison={handleGenerateComparison}
                    onGenerateReport={handleGenerateReport}
                    onGenerateAiSummary={handleGenerateCampaignSummary}
                    onGenerateUnifiedReport={handleGenerateUnifiedReport}
                    onGenerateMonthlyReportDraft={handleGenerateMonthlyReportDraft}
                    onApproveReport={handleApproveReport}
                    onCreatePortalLogin={handleCreatePortalLogin}
                    onRemovePortalLogin={handleRemovePortalLogin}
                    onGeneratePortalLink={handleGeneratePortalLink}
                    onRevokePortalLink={handleRevokePortalLink}
                    meetings={meetings}
                    onUploadMeetingRecording={handleUploadMeetingRecording}
                    onSaveMeetingNotes={handleSaveMeetingNotes}
                    platformConnections={platformConnections}
                    onSetPlatformConnectionStatus={handleSetPlatformConnectionStatus}
                    clientContracts={clientContracts}
                    onUploadClientContract={handleUploadClientContract}
                    onDeleteClientContract={handleDeleteClientContract}
                    onUpdatePaymentTracking={handleUpdatePaymentTracking}
                    onUpdateClientDates={handleUpdateClientDates}
                    onUpdateClientDetails={handleUpdateClientDetails}
                    onUpdateClientAccess={handleUpdateClientAccess}
                    onFetchClientAccess={handleFetchClientAccess}
                    briefAttachments={briefAttachments}
                    onUploadBriefAttachment={handleUploadBriefAttachment}
                    onDeleteBriefAttachment={handleDeleteBriefAttachment}
                    onFetchClientAccessAttachments={handleFetchClientAccessAttachments}
                    onUploadClientAccessAttachment={handleUploadClientAccessAttachment}
                    onDeleteClientAccessAttachment={handleDeleteClientAccessAttachment}
                    onPreviewMergeClients={handlePreviewMergeClients}
                    onMergeClients={handleMergeClients}
                  />
                )}
              </div>
            )}

            {/* AM Renewal page (reworked 2026-11-19, PR #327 follow-up) — see
                ClientRenewalsPage.tsx's own notes on how this differs from AMQueue's existing
                status-based Renewal Queue. */}
            {activeTab === 'renewals' && (
              <div className="space-y-6">
                <ClientRenewalsPage
                  clients={clients}
                  clientContracts={clientContracts}
                  onUploadClientContract={handleUploadClientContract}
                  clientRenewalPayments={clientRenewalPayments}
                  clientUpsellEvents={clientUpsellEvents}
                  clientRenewalEventsByClientId={clientRenewalEventsByClientId}
                  renewalEmployeeTargets={renewalEmployeeTargets}
                  renewalOverallTargets={renewalOverallTargets}
                  users={users}
                  currentUser={currentUser}
                  canManageTargets={['executive', 'head_of_technical', 'am_team_lead'].includes(currentUser.role)}
                  onRecordRenewalPayment={handleRecordRenewalPayment}
                  onAddRenewalInstallment={handleAddRenewalInstallment}
                  onSetEmployeeTarget={handleSetRenewalEmployeeTarget}
                  onSetOverallTarget={handleSetRenewalOverallTarget}
                  onRecordUpsell={handleRecordRenewalUpsell}
                  onUpdateUpsellEvent={handleUpdateClientUpsellEvent}
                  onDeleteUpsellEvent={handleDeleteClientUpsellEvent}
                  onUndoClientRenewalRegistration={handleUndoClientRenewalRegistration}
                  onUpdateRenewalEvent={handleUpdateClientRenewalEvent}
                  onDeleteRenewalEvent={handleDeleteClientRenewalEvent}
                  onUpdateRenewalPayment={handleUpdateClientRenewalPayment}
                  onDeleteRenewalPayment={handleDeleteClientRenewalPayment}
                  upsellServiceOptions={upsellServiceOptions}
                  onAddUpsellServiceOption={handleAddUpsellServiceOption}
                  onDeleteUpsellServiceOption={handleDeleteUpsellServiceOption}
                  serviceTeamSizes={serviceTeamSizes}
                  onSetServiceTeamSize={handleSetServiceTeamSize}
                  onUpdateClientDetails={handleUpdateClientDetails}
                  onOpenNewClientEvent={
                    canRegisterClients
                      ? () => {
                          setRegisterModalPrefillFrom(null);
                          setIsRegisterModalAmRenewalEvent(true);
                          setIsRegisterModalOpen(true);
                        }
                      : undefined
                  }
                />
              </div>
            )}

            {/* Tab: Service Briefs Routing (service teams review/assign; AM reviews across services) */}
            {activeTab === 'service_briefs' && (
              <div className="space-y-6">
                <ServiceBriefsRoutingView
                  onEnsureBriefThreadLoaded={ensureBriefThreadLoaded}
                  currentUser={currentUser}
                  clients={clients}
                  clientLifecyclePeriodsByClientId={clientLifecyclePeriodsByClientId}
                  clientRenewalEventsByClientId={clientRenewalEventsByClientId}
                  briefs={briefs}
                  briefRevisions={briefRevisions}
                  assignments={assignments}
                  onRefreshAssignments={refreshAssignments}
                  users={users}
                  campaigns={campaigns}
                  tasks={tasks}
                  taskAssignees={taskAssignees}
                  dailyLogs={dailyLogs}
                  extraNotes={extraNotes}
                  reports={reports}
                  clientComparisons={clientComparisons}
                  socialInsights={socialInsights}
                  seoInsights={seoInsights}
                  clientPortalUsers={clientPortalUsers}
                  onAssignServiceAgent={handleAssignServiceAgent}
                  onUnassignServiceAgent={handleUnassignServiceAgent}
                  onSaveBrief={handleSaveBrief}
                  onSubmitBrief={handleSubmitBrief}
                  briefFieldSchemas={briefFieldSchemas}
                  briefFieldSchemaRows={briefFieldSchemaRows}
                  onCreateBriefFieldSchema={handleCreateBriefFieldSchema}
                  onUpdateBriefFieldSchema={handleUpdateBriefFieldSchema}
                  onDeleteBriefFieldSchema={handleDeleteBriefFieldSchema}
                  onDeleteClient={handleDeleteClient}
                  onForceDeleteClient={handleHardDeleteClient}
                  onMarkBriefViewed={handleMarkBriefViewedByTeamLead}
                  onMarkAssignmentViewed={handleMarkAssignmentViewed}
                  onNavigateToModule={handleNavigateToModule}
                  onGenerateComparison={handleGenerateComparison}
                  onGenerateReport={handleGenerateReport}
                  onGenerateAiSummary={handleGenerateCampaignSummary}
                  onGenerateUnifiedReport={handleGenerateUnifiedReport}
                  onLogSocialMetrics={handleLogSocialMetrics}
                  onLogSeoMetrics={handleLogSeoMetrics}
                  onGenerateMonthlyReportDraft={handleGenerateMonthlyReportDraft}
                  onApproveReport={handleApproveReport}
                  onCreatePortalLogin={handleCreatePortalLogin}
                  onRemovePortalLogin={handleRemovePortalLogin}
                  onGeneratePortalLink={handleGeneratePortalLink}
                  onRevokePortalLink={handleRevokePortalLink}
                  platformConnections={platformConnections}
                  onSetPlatformConnectionStatus={handleSetPlatformConnectionStatus}
                  onUpdatePaymentTracking={handleUpdatePaymentTracking}
                  onUpdateClientDates={handleUpdateClientDates}
                  onUpdateClientDetails={handleUpdateClientDetails}
                  onUpdateClientAccess={handleUpdateClientAccess}
                  onFetchClientAccess={handleFetchClientAccess}
                  briefAttachments={briefAttachments}
                  onUploadBriefAttachment={handleUploadBriefAttachment}
                  onDeleteBriefAttachment={handleDeleteBriefAttachment}
                />
              </div>
            )}

            {/* Tab 2: Capacity Management Module */}
            {activeTab === 'capacity' && (
              <div className="space-y-6">
                <CapacityManagement
                  users={users}
                  clients={clients}
                  tasks={tasks}
                  taskAssignees={taskAssignees}
                  assignments={assignments}
                  capacityLogs={capacityLogs}
                  taskTypes={taskTypes}
                  currentUser={currentUser}
                  onUpdateUserCapacity={handleUpdateUserCapacity}
                  onLogCapacity={handleLogCapacity}
                  extraNotes={extraNotes}
                  onUpdateUserDailyTaskTarget={handleUpdateUserDailyTaskTarget}
                  onEnsureUserDeliveredTasksLoaded={ensureClosedTasksForUser}
                />
              </div>
            )}

            {/* Tab 3: Cross-Team Shared Task Board */}
            {activeTab === 'tasks' && (
              <div className="space-y-6">
                <CrossTeamTaskBoard
                  tasks={externalTasks}
                  taskAssignees={taskAssignees}
                  users={users}
                  taskDirectoryUsers={taskDirectoryUsers}
                  clients={clients}
                  currentUser={currentUser}
                  currentUserId={currentUser.id}
                  onUpdateTaskStatus={handleUpdateTaskStatus}
                  onReorderTasks={handleReorderTasks}
                  onCreateTask={handleCreateTask}
                  onUpdateTask={handleUpdateTask}
                  taskTypes={taskTypes}
                  onCreateTaskType={handleCreateTaskType}
                  onUpdateTaskType={handleUpdateTaskType}
                  platforms={platforms}
                  taskPlatformLinks={taskPlatformLinks}
                  onCreatePlatform={handleCreatePlatform}
                  onUpdatePlatform={handleUpdatePlatform}
                  initialAssigneeFilter={taskBoardAssigneePrefill}
                  initialOpenTaskId={taskBoardOpenTaskId}
                  taskComments={taskComments}
                  onAddTaskComment={handleAddTaskComment}
                  onEditTaskComment={handleEditTaskComment}
                  onDeleteTaskComment={handleDeleteTaskComment}
                  taskAttachments={taskAttachments}
                  onUploadTaskAttachment={handleUploadTaskAttachment}
                  onDeleteTaskAttachment={handleDeleteTaskAttachment}
                  onEnsureTaskThreadLoaded={ensureTaskThreadLoaded}
                  onEnsureTaskThreadsLoaded={ensureTaskThreadsLoaded}
                  onGetCapacitySnapshot={getCapacitySnapshot}
                  onGetUserScheduleLoad={getUserScheduleLoad}
                  onGetServerToday={getServerToday}
                  onMarkTaskViewed={handleMarkTaskViewed}
                  onHardDeleteTasks={handleHardDeleteTasks}
                  onDuplicateTask={handleDuplicateTask}
                  onCreateEditSubtask={handleCreateEditSubtask}
                  briefs={briefs}
                  briefFieldSchemas={briefFieldSchemas}
                  onLoadClosedTasksInRange={ensureClosedTasksInRange}
                  closedTasksDefaultWindowDays={CLOSED_TASKS_DEFAULT_WINDOW_DAYS}
                />
              </div>
            )}

            {/* Inhouse module (2026-11-02) — same CrossTeamTaskBoard component as the Tasks tab
                above, a second instance with inhouseOnly set and `tasks` pre-filtered to
                Kesraa/Fast Growth's Creative & Design/Video Production/Programming work only.
                Every other prop is identical — same handlers, same taskTypes/platforms, etc. —
                since the Inhouse board is otherwise an ordinary task board, just scoped. */}
            {activeTab === 'inhouse' && (
              <div className="space-y-6">
                {/* Sub-view switch (2026-11-04): Task Board vs. Clients (services + per-service
                    agent assignment) — the two halves of "treat Kesraa/Fast Growth like a full
                    Client" the owner asked for. Admin-only (2026-11-07): an agent who only has this
                    tab via hasOwnInhouseWork asked only to see "their own tasks" — the Clients
                    sub-view is an admin-level service/agent-assignment panel, out of scope for them,
                    so they go straight to the Task Board with no switch to show. */}
                {userRoleInfo.allowedModules.includes('inhouse') && (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setInhouseView('tasks')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                        inhouseView === 'tasks'
                          ? 'bg-purple-600 text-white shadow'
                          : 'bg-stone-900/60 text-stone-400 hover:text-white border border-stone-800'
                      }`}
                    >
                      Tasks
                    </button>
                    <button
                      onClick={() => setInhouseView('clients')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                        inhouseView === 'clients'
                          ? 'bg-purple-600 text-white shadow'
                          : 'bg-stone-900/60 text-stone-400 hover:text-white border border-stone-800'
                      }`}
                    >
                      Clients
                    </button>
                  </div>
                )}

                {!userRoleInfo.allowedModules.includes('inhouse') || inhouseView === 'tasks' ? (
                  <CrossTeamTaskBoard
                    inhouseOnly
                    tasks={inhouseTasks}
                    taskAssignees={taskAssignees}
                    users={users}
                    taskDirectoryUsers={taskDirectoryUsers}
                    clients={clients}
                    currentUser={currentUser}
                    currentUserId={currentUser.id}
                    onUpdateTaskStatus={handleUpdateTaskStatus}
                    onReorderTasks={handleReorderTasks}
                    onCreateTask={handleCreateTask}
                    onUpdateTask={handleUpdateTask}
                    taskTypes={taskTypes}
                    onCreateTaskType={handleCreateTaskType}
                    onUpdateTaskType={handleUpdateTaskType}
                    platforms={platforms}
                    taskPlatformLinks={taskPlatformLinks}
                    onCreatePlatform={handleCreatePlatform}
                    onUpdatePlatform={handleUpdatePlatform}
                    initialOpenTaskId={taskBoardOpenTaskId}
                    taskComments={taskComments}
                    onAddTaskComment={handleAddTaskComment}
                    onEditTaskComment={handleEditTaskComment}
                    onDeleteTaskComment={handleDeleteTaskComment}
                    taskAttachments={taskAttachments}
                    onUploadTaskAttachment={handleUploadTaskAttachment}
                    onDeleteTaskAttachment={handleDeleteTaskAttachment}
                    onEnsureTaskThreadLoaded={ensureTaskThreadLoaded}
                    onEnsureTaskThreadsLoaded={ensureTaskThreadsLoaded}
                    onGetCapacitySnapshot={getCapacitySnapshot}
                    onGetUserScheduleLoad={getUserScheduleLoad}
                    onGetServerToday={getServerToday}
                    onMarkTaskViewed={handleMarkTaskViewed}
                    onHardDeleteTasks={handleHardDeleteTasks}
                    onDuplicateTask={handleDuplicateTask}
                    onCreateEditSubtask={handleCreateEditSubtask}
                    briefs={briefs}
                    briefFieldSchemas={briefFieldSchemas}
                    onLoadClosedTasksInRange={ensureClosedTasksInRange}
                    closedTasksDefaultWindowDays={CLOSED_TASKS_DEFAULT_WINDOW_DAYS}
                  />
                ) : (
                  <InhouseClientsPanel
                    clients={inhouseClients}
                    users={users}
                    assignments={assignments}
                    currentUser={currentUser}
                    onAssignServiceAgent={handleAssignServiceAgent}
                    onUnassignServiceAgent={handleUnassignServiceAgent}
                    onUpdateClientDetails={handleUpdateClientDetails}
                  />
                )}
              </div>
            )}

            {/* Tab 4: Daily Operations & Task Execution */}
            {activeTab === 'daily_operations' && (
              <div className="space-y-6">
                <DailyOperationsModule
                  tasks={tasks}
                  taskAssignees={taskAssignees}
                  taskDeliveryEvents={taskDeliveryEvents}
                  taskAttachments={taskAttachments}
                  taskComments={taskComments}
                  taskTypes={taskTypes}
                  onEnsureTaskThreadLoaded={ensureTaskThreadLoaded}
                  onEnsureTaskThreadsLoaded={ensureTaskThreadsLoaded}
                  users={users}
                  taskDirectoryUsers={taskDirectoryUsers}
                  clients={clients}
                  briefs={briefs}
                  dailyLogs={dailyLogs}
                  dailyLogAttachments={dailyLogAttachments}
                  extraNotes={extraNotes}
                  currentUser={currentUser}
                  onUpdateTaskStatus={handleUpdateTaskStatus}
                  onUpdateTask={handleUpdateTask}
                  onCreateDailyLog={handleCreateDailyLog}
                  onUpdateDailyLog={handleUpdateDailyLog}
                  onDeleteDailyLog={handleDeleteDailyLog}
                  onUploadDailyLogAttachment={handleUploadDailyLogAttachment}
                  onDeleteDailyLogAttachment={handleDeleteDailyLogAttachment}
                  onCreateExtraNote={handleCreateExtraNote}
                  onUpdateExtraNote={handleUpdateExtraNote}
                  onDeleteExtraNote={handleDeleteExtraNote}
                  onGetServerToday={getServerToday}
                  onHardDeleteTasks={handleHardDeleteTasks}
                />
              </div>
            )}

            {/* Tab 5: Campaign Management (Media Buying & Advertising Hub) */}
            {activeTab === 'campaigns' && (
              <div className="space-y-6">
                <CampaignManagementModule
                  onEnsureBriefThreadLoaded={ensureBriefThreadLoaded}
                  campaigns={campaigns}
                  clients={clients}
                  clientLifecyclePeriodsByClientId={clientLifecyclePeriodsByClientId}
                  clientRenewalEventsByClientId={clientRenewalEventsByClientId}
                  users={users}
                  currentUser={currentUser}
                  briefs={briefs}
                  briefRevisions={briefRevisions}
                  tasks={tasks}
                  dailyLogs={dailyLogs}
                  extraNotes={extraNotes}
                  assignments={assignments}
                  onRefreshAssignments={refreshAssignments}
                  reports={reports}
                  clientComparisons={clientComparisons}
                  socialInsights={socialInsights}
                  seoInsights={seoInsights}
                  clientPortalUsers={clientPortalUsers}
                  onCreateCampaign={handleCreateCampaign}
                  onUpdateCampaign={handleUpdateCampaign}
                  onAssignServiceAgent={handleAssignServiceAgent}
                  onUnassignServiceAgent={handleUnassignServiceAgent}
                  onGenerateComparison={handleGenerateComparison}
                  onGenerateReport={handleGenerateReport}
                  onGenerateAiSummary={handleGenerateCampaignSummary}
                  onGenerateUnifiedReport={handleGenerateUnifiedReport}
                  onLogSocialMetrics={handleLogSocialMetrics}
                  onLogSeoMetrics={handleLogSeoMetrics}
                  onGenerateMonthlyReportDraft={handleGenerateMonthlyReportDraft}
                  onApproveReport={handleApproveReport}
                  onCreatePortalLogin={handleCreatePortalLogin}
                  onRemovePortalLogin={handleRemovePortalLogin}
                  onGeneratePortalLink={handleGeneratePortalLink}
                  onRevokePortalLink={handleRevokePortalLink}
                  platformConnections={platformConnections}
                  onSetPlatformConnectionStatus={handleSetPlatformConnectionStatus}
                  isLoading={loading}
                  briefFieldSchemas={briefFieldSchemas}
                  briefFieldSchemaRows={briefFieldSchemaRows}
                  onDeleteClient={handleDeleteClient}
                  onForceDeleteClient={handleHardDeleteClient}
                  onUpdatePaymentTracking={handleUpdatePaymentTracking}
                  onUpdateClientDates={handleUpdateClientDates}
                  onUpdateClientDetails={handleUpdateClientDetails}
                  onUpdateClientAccess={handleUpdateClientAccess}
                  onFetchClientAccess={handleFetchClientAccess}
                />
              </div>
            )}

            {/* Tab 5b: Media Buyers Mentorship Tracker */}
            {activeTab === 'mentorship' && (
              <div className="space-y-6">
                <MentorshipTrackerModule currentUser={currentUser} allUsers={users} />
              </div>
            )}

            {/* Tab 6: Reports & Comparisons (Reporting Engine) */}
            {activeTab === 'reports' && (
              <div className="space-y-6">
                <ReportsHub
                  currentUser={currentUser}
                  users={users}
                  clients={clients}
                  assignments={assignments}
                  reports={reports}
                  clientComparisons={clientComparisons}
                  dailyLogs={dailyLogs}
                  extraNotes={extraNotes}
                  tasks={tasks}
                  taskAssignees={taskAssignees}
                  platformConnections={platformConnections}
                  onEnsureDailyLogsSince={ensureDailyLogsSince}
                  onEnsureAllDailyLogsLoaded={ensureAllDailyLogsLoaded}
                  onEnsureExtraNotesSince={ensureExtraNotesSince}
                  onEnsureReportsSince={ensureReportsSince}
                  onEnsureClientComparisonsSince={ensureClientComparisonsSince}
                  onGenerateComparison={handleGenerateComparison}
                  onGenerateReport={handleGenerateReport}
                  onGenerateAiSummary={handleGenerateCampaignSummary}
                  onGroupWorkItems={handleGroupWorkItems}
                  onGenerateStructuredReport={handleGenerateStructuredReport}
                  onUpdateDailyLog={handleUpdateDailyLog}
                  onDeleteDailyLog={handleDeleteDailyLog}
                  onReportChanged={(report) =>
                    setReports((current) => [...current.filter((item) => item.id !== report.id), report])
                  }
                  onReportDeleted={(reportId) => setReports((current) => current.filter((item) => item.id !== reportId))}
                />
              </div>
            )}

            {/* Tab 7: Add Employee (admin) */}
            {activeTab === 'employees' && (
              <div className="space-y-6">
                <EmployeeAdminHub
                  currentUser={currentUser}
                  users={users}
                  clients={clients}
                  tasks={tasks}
                  onAddEmployee={handleAddEmployee}
                  onUpdateEmployee={handleUpdateEmployee}
                  onDeactivateEmployee={handleDeactivateEmployee}
                  onSendInvitation={handleSendInvitation}
                  onConfirmPortalEntry={handleConfirmEmployeePortalEntry}
                  onCustomRolesDataChanged={loadCustomRolesAndDepartments}
                />
              </div>
            )}

            {/* Tab 8: Brief Templates — standalone, client-independent entry point for
                brief_field_schemas, see BriefTemplatesModule.tsx's own header comment. */}
            {activeTab === 'brief_templates' && (
              <div className="space-y-6">
                <BriefTemplatesModule
                  currentUser={currentUser}
                  briefFieldSchemaRows={briefFieldSchemaRows}
                  onCreateBriefFieldSchema={handleCreateBriefFieldSchema}
                  onUpdateBriefFieldSchema={handleUpdateBriefFieldSchema}
                  onDeleteBriefFieldSchema={handleDeleteBriefFieldSchema}
                />
              </div>
            )}
          </>
        )}
        </main>
      </div>

      {/* Client registration */}
      {canAccessTestingMode && isTestingSelectorOpen && usersLoadedFromSupabase && (
        <EmployeeTestingMode
          employees={users}
          onClose={() => setIsTestingSelectorOpen(false)}
          onInspect={(employeeId) => invokeTestAccount('status', employeeId)}
          onSetup={(employeeId, password) => invokeTestAccount('setup', employeeId, password)}
          onGenerateTestPassword={generateTestPassword}
          onStart={handleStartEmployeeTest}
        />
      )}
      {/* TEMPORARY TRANSITION FEATURE — see the constants near the top of this file. */}
      {canAccessImpersonation && isImpersonationSelectorOpen && usersLoadedFromSupabase && (
        <EmployeeImpersonation
          employees={users}
          onClose={() => setIsImpersonationSelectorOpen(false)}
          onStart={handleStartImpersonation}
        />
      )}
      {canAccessTestIdentityLauncher && isTestIdentityLauncherOpen && (
        <TestIdentityLauncher
          onClose={() => setIsTestIdentityLauncherOpen(false)}
          onCreate={createTestIdentity}
          onCloseSession={closeTestIdentitySession}
        />
      )}
      <ClientRegistrationModal
        key={registerModalPrefillFrom?.id || 'new'}
        isOpen={canRegisterClients && isRegisterModalOpen}
        onClose={() => {
          setIsRegisterModalOpen(false);
          setRegisterModalPrefillFrom(null);
          setIsRegisterModalAmRenewalEvent(false);
        }}
        currentUser={currentUser}
        amTeamLeaders={canSeeUserRosterForClientForms
          ? users.filter((u) => u.role === 'am_team_lead' && isActiveEmployee(u)) : []}
        amAgents={usersLoadedFromSupabase ? users.filter((u) => u.role === 'am_agent' && isActiveEmployee(u)) : []}
        prefillFrom={registerModalPrefillFrom}
        isAmRenewalEvent={isRegisterModalAmRenewalEvent}
        // Bug found 2026-12-04 (owner report: a client an AM Team Lead registered via AM
        // Renewal's own "New Client" event never showed up in that tab — count stayed 0
        // regardless). Root cause: isRegisterModalAmRenewalEvent only ever reached the modal's
        // OWN isAmRenewalEvent prop (its UI/required-fields), never handleRegisterClient's
        // amRenewalEvent parameter — onSubmit called it directly with no wrapper, so that 3rd
        // argument was always undefined no matter which button opened the modal.
        // am_renewal_registered_by (ClientRenewalsPage.tsx's New Client tab) was therefore always
        // null for every client ever registered, through any path.
        onSubmit={(clientData, contractFile) => handleRegisterClient(clientData, contractFile, isRegisterModalAmRenewalEvent)}
      />

      <BulkClientUploadModal
        isOpen={canRegisterClients && isBulkClientUploadOpen}
        onClose={() => setIsBulkClientUploadOpen(false)}
        currentUser={currentUser}
        users={canSeeUserRosterForClientForms ? users : []}
        clients={clients}
        onAddClientRow={handleBulkAddClient}
      />

      <ImportDataModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        type={importType}
        onImport={(data, method) => {
          console.log(`Importing ${importType} via ${method}:`, data);
          alert('تم استيراد البيانات بنجاح (Simulation)');
        }}
      />

      {/* --- New Global Features --- */}
      <GlobalSearch users={users} tasks={tasks} clients={clients} />
      <AIAssistantWidget />
      
      <MiniChat
        currentUser={currentUser}
        users={chatDirectory}
        messages={chatMessages}
        conversationClears={chatConversationClears}
        onSendMessage={handleSendChatMessage}
        onUploadChatAttachment={handleUploadChatAttachment}
        onEditMessage={handleEditChatMessage}
        onDeleteMessage={handleDeleteChatMessage}
        onClearConversation={handleClearChatConversation}
        onOpenConversation={handleOpenChatConversation}
        openConversationRequest={chatOpenRequest}
        onlineUserIds={onlineUserIds}
        onOpenChange={setIsChatPanelOpen}
      />

      {/* Activity Feed Drawer */}
      {isActivityFeedOpen && (
        <div className="fixed inset-y-0 left-0 w-80 z-[80] animate-in slide-in-from-left shadow-2xl border-r border-white/10 p-4 pt-[80px]" style={{ background: 'var(--gradient-card)' }}>
          <LiveActivityFeed activities={activities} users={users} onClose={() => setIsActivityFeedOpen(false)} />
        </div>
      )}
    </div>
  );
}

