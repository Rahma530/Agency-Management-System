import React, { useState, useMemo, useEffect } from 'react';
import {
  Target,
  TrendingUp,
  DollarSign,
  Calendar,
  User,
  Users,
  CheckCircle2,
  PauseCircle,
  Clock,
  AlertTriangle,
  Plus,
  Edit3,
  Filter,
  Search,
  X,
  ExternalLink,
  BarChart3,
  Layers,
  Eye,
  MousePointer,
  RefreshCw,
  SlidersHorizontal,
  Building2,
  Info,
  Zap,
} from 'lucide-react';
import {
  CampaignRecord,
  CampaignStatus,
  ClientRecord,
  ClientLifecyclePeriodRecord,
  ClientRenewalEventRecord,
  ClientAccessFields,
  UserRecord,
  BriefRecord,
  BriefRevisionRecord,
  TaskRecord,
  DailyLogRecord,
  ExtraNoteRecord,
  AssignmentRecord,
  ReportRecord,
  ClientComparisonRecord,
  SocialInsightRecord,
  SeoInsightRecord,
  ClientPortalUserRecord,
  PlatformConnectionRecord,
  PlatformConnectionStatus,
  PlatformCategory,
  ServiceType,
  BriefFieldDef,
  BriefFieldSchemaRow,
} from '../types/database';
import { isActiveEmployee } from '../lib/permissions';
import { fetchAssignableEmployees } from '../lib/departmentStaffing';
import type { AssignableEmployee } from '../lib/departmentStaffing';
import { CLIENT_STATUS_META } from '../lib/clientStatus';
import { matchesClientQuery } from '../lib/clientSearch';
import { getRoleInfo, isBuiltInRole } from '../data/roles';
import { ClientDashboard } from './ClientDashboard';
import { ComparisonGranularity, DateRange, ReportMode, ReportScope } from '../lib/reportingEngine';
import { CampaignSummaryPayload, CampaignSummaryGenerationResult, UnifiedReportGenerationResult } from './reporting/ComparisonDisplay';

interface CampaignManagementModuleProps {
  campaigns: CampaignRecord[];
  clients: ClientRecord[];
  clientLifecyclePeriodsByClientId: Record<string, ClientLifecyclePeriodRecord[]>;
  clientRenewalEventsByClientId: Record<string, ClientRenewalEventRecord[]>;
  users: UserRecord[];
  currentUser: UserRecord;
  briefs: BriefRecord[];
  briefRevisions?: BriefRevisionRecord[];
  // Forwarded straight through to the embedded ClientDashboard below.
  onEnsureBriefThreadLoaded?: (briefId: string) => void;
  tasks: TaskRecord[];
  dailyLogs: DailyLogRecord[];
  extraNotes: ExtraNoteRecord[];
  assignments: AssignmentRecord[];
  onRefreshAssignments: () => Promise<void>;
  reports?: ReportRecord[];
  clientComparisons?: ClientComparisonRecord[];
  socialInsights?: SocialInsightRecord[];
  seoInsights?: SeoInsightRecord[];
  clientPortalUsers?: ClientPortalUserRecord[];
  onCreateCampaign: (campaignData: Partial<CampaignRecord>) => Promise<void> | void;
  onUpdateCampaign: (id: string, updates: Partial<CampaignRecord>) => Promise<void> | void;
  onAssignServiceAgent: (
    clientId: string,
    serviceType: ServiceType,
    agentId: string,
    reasonNotes?: string
  ) => Promise<void>;
  // Owner's 2026-12-08 request: clear a specialist's assignment without picking a replacement at
  // the same time. Forwarded straight through to the embedded ClientDashboard below. Optional only
  // so existing callers that don't pass it still compile.
  onUnassignServiceAgent?: (clientId: string, serviceType: ServiceType) => Promise<void>;
  onGenerateComparison?: (
    scope: ReportScope,
    mode: ReportMode,
    granularity: ComparisonGranularity | 'custom',
    custom?: { currentRange: DateRange; previousRange?: DateRange }
  ) => Promise<ClientComparisonRecord | null>;
  onGenerateReport?: (comparisonId: string, period: string) => Promise<void>;
  onGenerateAiSummary?: (payload: CampaignSummaryPayload) => Promise<CampaignSummaryGenerationResult>;
  onGenerateUnifiedReport?: (payload: CampaignSummaryPayload) => Promise<UnifiedReportGenerationResult>;
  onLogSocialMetrics?: (
    clientId: string,
    platform: string,
    weekStartDate: string,
    metrics: { reach: number | null; engagement_rate: number | null; follower_growth: number | null }
  ) => Promise<void>;
  onLogSeoMetrics?: (
    clientId: string,
    weekStartDate: string,
    metrics: { organic_traffic: number | null; keywords_top10_count: number | null; backlinks_acquired: number | null }
  ) => Promise<void>;
  onGenerateMonthlyReportDraft?: (clientId: string) => Promise<void>;
  onApproveReport?: (reportId: string) => Promise<void>;
  onCreatePortalLogin?: (clientId: string, email: string) => Promise<void>;
  platformConnections?: PlatformConnectionRecord[];
  onSetPlatformConnectionStatus?: (
    clientId: string,
    platformName: string,
    platformCategory: PlatformCategory,
    status: PlatformConnectionStatus,
    notes: string
  ) => Promise<void>;
  isLoading?: boolean;
  briefFieldSchemas: Record<ServiceType, BriefFieldDef[]>;
  briefFieldSchemaRows: BriefFieldSchemaRow[];
  onDeleteClient?: (clientId: string) => Promise<void>;
  onForceDeleteClient?: (clientId: string) => Promise<void>;
  onUpdatePaymentTracking?: (
    clientId: string,
    updates: { due_value?: number | null; remaining_value?: number | null; contract_duration_months?: number | null }
  ) => Promise<void>;
  onUpdateClientDates: (
    clientId: string,
    updates: { start_date: string | null; renewal_date: string | null }
  ) => Promise<void>;
  onUpdateClientDetails: (clientId: string, patch: Record<string, unknown>) => Promise<void>;
  onUpdateClientAccess?: (clientId: string, updates: Partial<ClientAccessFields>) => Promise<void>;
  onFetchClientAccess?: (clientId: string) => Promise<ClientAccessFields | null>;
}

// Helpers to extract campaign attributes safely whether stored at top-level or in results JSON
export const getCampaignName = (c: CampaignRecord): string =>
  c.name || c.results?.name || c.campaign_id_external || 'Sponsored Ad Campaign';

export const getCampaignStatus = (c: CampaignRecord): CampaignStatus =>
  c.status || c.results?.status || 'active';

export const getCampaignObjective = (c: CampaignRecord): string =>
  c.objective || c.results?.objective || 'Conversions & Sales';

export const getCampaignBudget = (c: CampaignRecord): number =>
  c.budget !== undefined && c.budget !== null ? c.budget : (c.results?.budget ?? c.spend ?? 0);

export const getCampaignStartDate = (c: CampaignRecord): string =>
  c.start_date || c.results?.start_date || c.date || '';

export const getCampaignEndDate = (c: CampaignRecord): string | null =>
  c.end_date || c.results?.end_date || null;

export const getCampaignOwnerId = (c: CampaignRecord): string | null =>
  c.owner_id || c.results?.owner_id || null;

export const getCampaignTeam = (c: CampaignRecord): string =>
  c.team || c.results?.team || 'Media Buying';

// Platform metadata styling
const PLATFORM_CONFIG: Record<
  string,
  { label: string; enLabel: string; bg: string; text: string; border: string; iconLabel: string }
> = {
  meta: {
    label: 'Meta (Facebook & Instagram)',
    enLabel: 'Meta Ads',
    bg: 'var(--platform-meta-tint)',
    text: 'var(--platform-meta-ink)',
    border: 'var(--platform-meta-border)',
    iconLabel: 'Meta',
  },
  google: {
    label: 'Google (Ads & Search)',
    enLabel: 'Google Ads',
    bg: 'var(--platform-google-tint)',
    text: 'var(--platform-google-ink)',
    border: 'var(--platform-google-border)',
    iconLabel: 'Google',
  },
  tiktok: {
    label: 'TikTok Ads',
    enLabel: 'TikTok Ads',
    bg: 'var(--platform-tiktok-tint)',
    text: 'var(--platform-tiktok-ink)',
    border: 'var(--platform-tiktok-border)',
    iconLabel: 'TikTok',
  },
  linkedin: {
    label: 'LinkedIn Ads',
    enLabel: 'LinkedIn Ads',
    bg: 'var(--platform-linkedin-tint)',
    text: 'var(--platform-linkedin-ink)',
    border: 'var(--platform-linkedin-border)',
    iconLabel: 'LinkedIn',
  },
  snapchat: {
    label: 'Snapchat Ads',
    enLabel: 'Snapchat Ads',
    bg: 'var(--platform-snapchat-tint)',
    text: 'var(--platform-snapchat-ink)',
    border: 'var(--platform-snapchat-border)',
    iconLabel: 'Snapchat',
  },
  x: {
    label: 'X / Twitter Ads',
    enLabel: 'X Ads',
    bg: 'var(--platform-x-tint)',
    text: 'var(--platform-x-ink)',
    border: 'var(--platform-x-border)',
    iconLabel: 'X',
  },
};

const STATUS_CONFIG: Record<
  string,
  { label: string; bg: string; text: string; border: string; icon: React.ReactNode }
> = {
  active: {
    label: 'Active',
    bg: 'var(--campaign-status-active-tint)',
    text: 'var(--roas-good)',
    border: 'var(--border-success)',
    icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />,
  },
  paused: {
    label: 'Paused',
    bg: 'var(--campaign-status-paused-tint)',
    text: 'var(--roas-mid)',
    border: 'var(--border-warning)',
    icon: <PauseCircle className="w-3.5 h-3.5 text-amber-400" />,
  },
  completed: {
    label: 'Completed',
    bg: 'var(--campaign-status-completed-tint)',
    text: 'var(--lilac)',
    border: 'var(--campaign-status-completed-border)',
    icon: <Clock className="w-3.5 h-3.5 text-purple-300" />,
  },
  draft: {
    label: 'Draft',
    bg: 'var(--campaign-status-draft-tint)',
    text: 'var(--campaign-status-draft-ink)',
    border: 'var(--campaign-status-draft-border)',
    icon: <Layers className="w-3.5 h-3.5 text-stone-400" />,
  },
  archived: {
    label: 'Archived',
    bg: 'var(--campaign-status-archived-tint)',
    text: 'var(--campaign-status-archived-ink)',
    border: 'var(--campaign-status-archived-border)',
    icon: <AlertTriangle className="w-3.5 h-3.5 text-slate-400" />,
  },
};

export const CampaignManagementModule: React.FC<CampaignManagementModuleProps> = ({
  campaigns,
  clients,
  clientLifecyclePeriodsByClientId,
  clientRenewalEventsByClientId,
  users,
  currentUser,
  briefs,
  briefRevisions = [],
  onEnsureBriefThreadLoaded,
  tasks,
  dailyLogs,
  extraNotes,
  assignments,
  onRefreshAssignments,
  reports = [],
  clientComparisons = [],
  socialInsights = [],
  seoInsights = [],
  clientPortalUsers = [],
  onCreateCampaign,
  onUpdateCampaign,
  onAssignServiceAgent,
  onUnassignServiceAgent,
  onGenerateComparison,
  onGenerateReport,
  onGenerateAiSummary,
  onGenerateUnifiedReport,
  onLogSocialMetrics,
  onLogSeoMetrics,
  onGenerateMonthlyReportDraft,
  onApproveReport,
  onCreatePortalLogin,
  platformConnections = [],
  onSetPlatformConnectionStatus,
  isLoading = false,
  briefFieldSchemas,
  briefFieldSchemaRows,
  onDeleteClient,
  onForceDeleteClient,
  onUpdatePaymentTracking,
  onUpdateClientDates,
  onUpdateClientDetails,
  onUpdateClientAccess,
  onFetchClientAccess,
}) => {
  const roleInfo = getRoleInfo(currentUser.role);

  // Filter States
  const [selectedClientId, setSelectedClientId] = useState<string>('all');
  const [selectedPlatform, setSelectedPlatform] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [selectedTeam, setSelectedTeam] = useState<string>('all');
  const [selectedOwnerId, setSelectedOwnerId] = useState<string>('all');
  // Fetched via assignable_employees() RPC rather than filtering the local `users` prop — that
  // array is scoped by users_select_rls to the CURRENT viewer's own visibility, which for most
  // roles doesn't extend into every other department. See lib/departmentStaffing.ts. Only used
  // for a specific team (not 'all' — that branch still uses the local list, since it's a browse
  // filter, not an assignment, and this RPC only accepts one department at a time).
  const [selectedTeamOwners, setSelectedTeamOwners] = useState<AssignableEmployee[]>([]);
  useEffect(() => {
    let cancelled = false;
    if (selectedTeam === 'all') {
      setSelectedTeamOwners([]);
      return;
    }
    fetchAssignableEmployees(selectedTeam).then((rows) => {
      if (cancelled) return;
      setSelectedTeamOwners(rows);
      setSelectedOwnerId((current) => (current !== 'all' && !rows.some((u) => u.id === current) ? 'all' : current));
    });
    return () => {
      cancelled = true;
    };
  }, [selectedTeam]);
  const [selectedDateRange, setSelectedDateRange] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // UI Modal States
  const [dashboardClientId, setDashboardClientId] = useState<string | null>(null);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState<boolean>(false);
  const [campaignToEdit, setCampaignToEdit] = useState<CampaignRecord | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Form State for Create / Edit
  const [formData, setFormData] = useState({
    clientId: '',
    name: '',
    platform: 'meta',
    objective: 'Conversions / Purchases',
    status: 'active' as CampaignStatus,
    budget: 5000,
    spend: 0,
    startDate: new Date().toISOString().split('T')[0],
    endDate: '',
    ownerId: currentUser.id,
    team: 'Media Buying',
    externalId: '',
    // Metrics in results
    impressions: '',
    clicks: '',
    conversions: '',
    roas: '',
    ctr: '',
    cpc: '',
    cpa: '',
  });

  // Same as selectedTeamOwners above, but for the Create/Edit Campaign form's Responsible
  // Employee dropdown — re-fetched whenever formData.team changes AND whenever the modal opens
  // (isCreateModalOpen included below so reopening with the same default team, e.g. Media Buying
  // twice in a row, still re-validates ownerId against a fresh fetch rather than reusing a stale
  // cached list from the previous time the modal was open), and corrects a now-invalid ownerId
  // once the real roster for that team is in.
  const [formTeamOwners, setFormTeamOwners] = useState<AssignableEmployee[]>([]);
  useEffect(() => {
    if (!isCreateModalOpen) return;
    let cancelled = false;
    fetchAssignableEmployees(formData.team).then((rows) => {
      if (cancelled) return;
      setFormTeamOwners(rows);
      setFormData((prev) =>
        prev.ownerId && !rows.some((u) => u.id === prev.ownerId) ? { ...prev, ownerId: rows[0]?.id || '' } : prev
      );
    });
    return () => {
      cancelled = true;
    };
  }, [formData.team, isCreateModalOpen]);

  // -------------------------------------------------------------
  // 1. RLS ACCESS & VISIBILITY ENFORCEMENT
  // -------------------------------------------------------------
  const canCreate = useMemo(() => {
    return !!roleInfo.canCreateCampaign;
  }, [roleInfo]);

  const canEdit = (campaign: CampaignRecord): boolean => {
    // Executive and Head of Technical are view-only
    if (currentUser.role === 'executive' || currentUser.role === 'head_of_technical') {
      return false;
    }
    // Media Buying Team Lead has full management permissions across all campaigns
    if (currentUser.role === 'media_buying_team_lead') {
      return true;
    }
    // Media Buying Agent: edit access is based on client assignment, not who created/owns
    // the campaign — an assigned agent can edit every campaign for their client, even ones
    // their team lead created.
    if (currentUser.role === 'media_buying_agent') {
      return assignments.some(
        (a) =>
          a.client_id === campaign.client_id &&
          a.service_type === 'media_buying' &&
          a.agent_id === currentUser.id
      );
    }
    // AM Agent: same client-assignment rule (client.am_agent_id), not ownership/creator —
    // can edit any campaign for a client formally assigned to them.
    if (currentUser.role === 'am_agent') {
      const client = clients.find((c) => c.id === campaign.client_id);
      return client?.am_agent_id === currentUser.id;
    }
    // AM Team Lead remains view-only
    return false;
  };

  // Visible Campaigns according to Supabase RLS
  const visibleCampaigns = useMemo(() => {
    // 1. Sales Team: Strictly NO access to campaign data
    if (currentUser.role === 'sales') {
      return [];
    }
    // 2. Executive & Head of Technical: see all campaigns (view-only)
    if (currentUser.role === 'executive' || currentUser.role === 'head_of_technical') {
      return campaigns;
    }
    // 3. Media Buying Lead: see all campaigns
    if (currentUser.role === 'media_buying_team_lead') {
      return campaigns;
    }
    // 4. Media Buying Agent: ONLY campaigns for clients they're personally assigned to —
    //    strict client-based exclusivity, not campaign ownership.
    if (currentUser.role === 'media_buying_agent') {
      const myClientIds = new Set(
        assignments
          .filter((a) => a.service_type === 'media_buying' && a.agent_id === currentUser.id)
          .map((a) => a.client_id)
      );
      return campaigns.filter((c) => myClientIds.has(c.client_id));
    }
    // 5. AM Team Lead: all campaigns for clients in agency
    if (currentUser.role === 'am_team_lead') {
      return campaigns;
    }
    // 6. AM Agent: campaigns of assigned clients
    if (currentUser.role === 'am_agent') {
      const myClientIds = new Set(
        clients.filter((c) => c.am_agent_id === currentUser.id).map((c) => c.id)
      );
      return campaigns.filter((c) => myClientIds.has(c.client_id));
    }
    return [];
  }, [campaigns, clients, currentUser, assignments]);

  // Clients accessible to current user for campaign linking
  const accessibleClients = useMemo(() => {
    if (currentUser.role === 'executive' || currentUser.role === 'head_of_technical' || currentUser.role === 'media_buying_team_lead') {
      return clients;
    }
    if (currentUser.role === 'media_buying_agent') {
      const myClientIds = new Set(
        assignments
          .filter((a) => a.service_type === 'media_buying' && a.agent_id === currentUser.id)
          .map((a) => a.client_id)
      );
      return clients.filter((c) => myClientIds.has(c.id));
    }
    if (currentUser.role === 'am_agent') {
      return clients.filter((c) => c.am_agent_id === currentUser.id);
    }
    if (currentUser.role === 'sales') {
      return clients.filter((c) => c.sales_owner_id === currentUser.id);
    }
    // A custom role is never one of the branches above (none of their literal checks can match
    // it) — explicit check so it fails closed here rather than falling into the line below, which
    // exists only to preserve today's result for the 19 built-in roles unchanged.
    if (!isBuiltInRole(currentUser.role)) {
      return [];
    }
    return clients;
  }, [clients, currentUser, assignments]);

  // -------------------------------------------------------------
  // 2. DASHBOARD KPI SUMMARY COMPUTATION
  // (Derived exclusively from available data without inventing artificial metrics)
  // -------------------------------------------------------------
  const dashboardStats = useMemo(() => {
    const total = visibleCampaigns.length;
    const active = visibleCampaigns.filter((c) => getCampaignStatus(c) === 'active').length;
    const paused = visibleCampaigns.filter((c) => getCampaignStatus(c) === 'paused').length;
    const completed = visibleCampaigns.filter((c) => getCampaignStatus(c) === 'completed').length;

    const totalSpend = visibleCampaigns.reduce((sum, c) => sum + (c.spend || 0), 0);
    const totalBudget = visibleCampaigns.reduce((sum, c) => sum + getCampaignBudget(c), 0);
    const budgetUtilization = totalBudget > 0 ? (totalSpend / totalBudget) * 100 : 0;

    // Only compute ROAS if roas is recorded in campaign results
    const campaignsWithRoas = visibleCampaigns.filter(
      (c) => c.results?.roas !== undefined && typeof c.results.roas === 'number'
    );
    const avgRoas =
      campaignsWithRoas.length > 0
        ? campaignsWithRoas.reduce((sum, c) => sum + c.results.roas, 0) / campaignsWithRoas.length
        : null;

    // Total conversions strictly from existing results
    const campaignsWithConversions = visibleCampaigns.filter(
      (c) => c.results?.conversions !== undefined && typeof c.results.conversions === 'number'
    );
    const totalConversions =
      campaignsWithConversions.length > 0
        ? campaignsWithConversions.reduce((sum, c) => sum + c.results.conversions, 0)
        : null;

    // Platform breakdown
    const platformsMap: Record<string, { count: number; spend: number }> = {};
    visibleCampaigns.forEach((c) => {
      const plat = c.platform || 'other';
      if (!platformsMap[plat]) {
        platformsMap[plat] = { count: 0, spend: 0 };
      }
      platformsMap[plat].count += 1;
      platformsMap[plat].spend += c.spend || 0;
    });

    return {
      total,
      active,
      paused,
      completed,
      totalSpend,
      totalBudget,
      budgetUtilization,
      avgRoas,
      totalConversions,
      platformsMap,
    };
  }, [visibleCampaigns]);

  // -------------------------------------------------------------
  // 3. FILTERING LOGIC
  // -------------------------------------------------------------
  const filteredCampaigns = useMemo(() => {
    return visibleCampaigns.filter((c) => {
      // 1. Client filter
      if (selectedClientId !== 'all' && c.client_id !== selectedClientId) {
        return false;
      }
      // 2. Platform filter
      if (selectedPlatform !== 'all' && c.platform !== selectedPlatform) {
        return false;
      }
      // 3. Status filter
      if (selectedStatus !== 'all' && getCampaignStatus(c) !== selectedStatus) {
        return false;
      }
      // 4. Team filter
      if (selectedTeam !== 'all' && getCampaignTeam(c) !== selectedTeam) {
        return false;
      }
      // 5. Employee / Owner filter
      if (selectedOwnerId !== 'all' && getCampaignOwnerId(c) !== selectedOwnerId) {
        return false;
      }
      // 6. Search query
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase().trim();
        const name = getCampaignName(c).toLowerCase();
        const extId = (c.campaign_id_external || '').toLowerCase();
        const client = clients.find((cl) => cl.id === c.client_id);
        // Module 14: client half of the match (name or phone) via the shared predicate.
        const clientMatches = !!client && matchesClientQuery(client, searchQuery);
        if (!name.includes(query) && !extId.includes(query) && !clientMatches) {
          return false;
        }
      }
      // 7. Date filter
      if (selectedDateRange !== 'all') {
        const cDate = getCampaignStartDate(c);
        if (!cDate) return true;
        const now = new Date();
        const campaignDate = new Date(cDate);
        const diffDays = (now.getTime() - campaignDate.getTime()) / (1000 * 3600 * 24);

        if (selectedDateRange === 'today' && diffDays > 1) return false;
        if (selectedDateRange === '7d' && diffDays > 7) return false;
        if (selectedDateRange === '30d' && diffDays > 30) return false;
      }

      return true;
    });
  }, [
    visibleCampaigns,
    selectedClientId,
    selectedPlatform,
    selectedStatus,
    selectedTeam,
    selectedOwnerId,
    selectedDateRange,
    searchQuery,
    clients,
  ]);

  // Handle open create modal
  const handleOpenCreateModal = () => {
    setActionError(null);
    // ownerId defaults to currentUser.id here without checking department membership — the
    // formTeamOwners effect above re-fetches the real roster the moment `team` is set below
    // (this counts as a change) and corrects ownerId then if currentUser isn't actually on it.
    setFormData({
      clientId: accessibleClients[0]?.id || '',
      name: '',
      platform: 'meta',
      objective: 'Conversions / Purchases',
      status: 'active',
      budget: 5000,
      spend: 0,
      startDate: new Date().toISOString().split('T')[0],
      endDate: '',
      ownerId: currentUser.id,
      team: 'Media Buying',
      externalId: '',
      impressions: '',
      clicks: '',
      conversions: '',
      roas: '',
      ctr: '',
      cpc: '',
      cpa: '',
    });
    setCampaignToEdit(null);
    setIsCreateModalOpen(true);
  };

  // Handle open edit modal
  const handleOpenEditModal = (campaign: CampaignRecord) => {
    if (!canEdit(campaign)) {
      setActionError('You do not have permission to edit this campaign under RLS security rules');
      return;
    }
    setActionError(null);
    setCampaignToEdit(campaign);
    // ownerId defaults to the stored owner without checking department membership here — same
    // reasoning as handleOpenCreateModal above: the formTeamOwners effect re-fetches and
    // corrects it once the real roster for this campaign's team is in, in case the stored owner
    // was reassigned/deactivated since.
    setFormData({
      clientId: campaign.client_id,
      name: getCampaignName(campaign),
      platform: campaign.platform,
      objective: getCampaignObjective(campaign),
      status: getCampaignStatus(campaign),
      budget: getCampaignBudget(campaign),
      spend: campaign.spend || 0,
      startDate: getCampaignStartDate(campaign),
      endDate: getCampaignEndDate(campaign) || '',
      ownerId: getCampaignOwnerId(campaign) || currentUser.id,
      team: getCampaignTeam(campaign),
      externalId: campaign.campaign_id_external || '',
      impressions: campaign.results?.impressions !== undefined ? String(campaign.results.impressions) : '',
      clicks: campaign.results?.clicks !== undefined ? String(campaign.results.clicks) : '',
      conversions: campaign.results?.conversions !== undefined ? String(campaign.results.conversions) : '',
      roas: campaign.results?.roas !== undefined ? String(campaign.results.roas) : '',
      ctr: campaign.results?.ctr !== undefined ? String(campaign.results.ctr) : '',
      cpc: campaign.results?.cpc !== undefined ? String(campaign.results.cpc) : '',
      cpa: campaign.results?.cpa !== undefined ? String(campaign.results.cpa) : '',
    });
    setIsCreateModalOpen(true);
  };

  // Submit Create or Edit
  const handleSubmitCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.clientId) {
      setActionError('Please select the client linked to this campaign');
      return;
    }
    if (!formData.name.trim()) {
      setActionError('Please enter the campaign name');
      return;
    }

    setIsSubmitting(true);
    setActionError(null);

    try {
      // Build results object strictly with values that the user provided
      const existingResults = campaignToEdit?.results || {};
      const newResults: Record<string, any> = {
        ...existingResults,
        name: formData.name.trim(),
        objective: formData.objective,
        status: formData.status,
        budget: Number(formData.budget),
        start_date: formData.startDate,
        end_date: formData.endDate || null,
        owner_id: formData.ownerId,
        team: formData.team,
      };

      if (formData.impressions) newResults.impressions = Number(formData.impressions);
      if (formData.clicks) newResults.clicks = Number(formData.clicks);
      if (formData.conversions) newResults.conversions = Number(formData.conversions);
      if (formData.roas) newResults.roas = Number(formData.roas);
      if (formData.ctr) newResults.ctr = Number(formData.ctr);
      if (formData.cpc) newResults.cpc = Number(formData.cpc);
      if (formData.cpa) newResults.cpa = Number(formData.cpa);

      const payload: Partial<CampaignRecord> = {
        client_id: formData.clientId,
        name: formData.name.trim(),
        platform: formData.platform,
        objective: formData.objective,
        status: formData.status,
        campaign_id_external: formData.externalId.trim() || null,
        spend: Number(formData.spend) || 0,
        budget: Number(formData.budget) || null,
        start_date: formData.startDate || null,
        end_date: formData.endDate || null,
        owner_id: formData.ownerId || null,
        team: formData.team || 'Media Buying',
        date: formData.startDate || new Date().toISOString().split('T')[0],
        results: newResults,
      };

      if (campaignToEdit) {
        await onUpdateCampaign(campaignToEdit.id, payload);
      } else {
        await onCreateCampaign(payload);
      }

      setIsCreateModalOpen(false);
      setCampaignToEdit(null);
    } catch (err: any) {
      setActionError(err?.message || 'An error occurred while saving the campaign data');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Quick Toggle Status (Active <-> Paused)
  const handleQuickToggleStatus = async (campaign: CampaignRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!canEdit(campaign)) return;
    const currentSt = getCampaignStatus(campaign);
    const newSt: CampaignStatus = currentSt === 'active' ? 'paused' : 'active';
    try {
      await onUpdateCampaign(campaign.id, {
        status: newSt,
        results: {
          ...(campaign.results || {}),
          status: newSt,
        },
      });
    } catch (err: any) {
      console.error(err);
    }
  };

  // Reset filters
  const handleResetFilters = () => {
    setSelectedClientId('all');
    setSelectedPlatform('all');
    setSelectedStatus('all');
    setSelectedTeam('all');
    setSelectedOwnerId('all');
    setSelectedDateRange('all');
    setSearchQuery('');
  };

  const isFiltered =
    selectedClientId !== 'all' ||
    selectedPlatform !== 'all' ||
    selectedStatus !== 'all' ||
    selectedTeam !== 'all' ||
    selectedOwnerId !== 'all' ||
    selectedDateRange !== 'all' ||
    searchQuery.trim() !== '';

  const activeDashboardClient = clients.find((c) => c.id === dashboardClientId) || null;

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* ------------------------------------------------------------- */}
      {/* MODULE HEADER & RLS SCOPE BANNER */}
      {/* ------------------------------------------------------------- */}
      <div
        className="rounded-[20px] p-5 shadow-xl relative overflow-hidden"
        style={{
          background: 'var(--gradient-hero)',
          border: '1px solid var(--border-medium)',
        }}
      >
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-xl font-bold" style={{ color: 'var(--white)' }}>
              Paid Advertising Hub
            </h2>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {canCreate ? (
              <button
                id="btn-create-campaign-main"
                onClick={handleOpenCreateModal}
                className="px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shadow-lg active:scale-98"
                style={{
                  background: 'var(--gradient-badge)',
                  color: 'var(--white)',
                  border: '1px solid var(--border-strong)',
                }}
              >
                <Plus className="w-4 h-4 text-white" />
                <span>Create New Campaign</span>
              </button>
            ) : (
              <div
                className="px-3 py-1.5 rounded-xl text-[11px] flex items-center gap-1.5"
                style={{
                  background: 'rgba(255, 255, 255, 0.05)',
                  color: 'var(--lilac)',
                  border: '1px solid var(--border-subtle)',
                }}
                title="Campaign creation is reserved for Media Buying, Technical leadership, and Account Management"
              >
                <Info className="w-3.5 h-3.5 text-stone-400" />
                <span>View & Analysis Only (Read-Only)</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* DASHBOARD SUMMARY CARDS */}
      {/* ------------------------------------------------------------- */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {/* Card 1: Total Visible Campaigns */}
        <div
          className="p-4 rounded-2xl transition-all"
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between text-xs mb-2" style={{ color: 'var(--lilac)' }}>
            <span>Total Campaigns</span>
            <Target className="w-4 h-4 text-purple-400" />
          </div>
          <div className="text-xl font-bold font-mono" style={{ color: 'var(--white)' }}>
            {dashboardStats.total}
          </div>
          <div className="text-[10px] mt-1 text-stone-400">
            {dashboardStats.active} active • {dashboardStats.paused} paused
          </div>
        </div>

        {/* Card 2: Total Spend */}
        <div
          className="p-4 rounded-2xl transition-all"
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between text-xs mb-2" style={{ color: 'var(--lilac)' }}>
            <span>Actual Spend</span>
            <DollarSign className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-xl font-bold font-mono" style={{ color: 'var(--roas-good)' }}>
            ${dashboardStats.totalSpend.toLocaleString()}
          </div>
          <div className="text-[10px] mt-1 text-stone-400">
            of ${dashboardStats.totalBudget.toLocaleString()} total
          </div>
        </div>

        {/* Card 3: Budget Utilization */}
        <div
          className="p-4 rounded-2xl transition-all"
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between text-xs mb-2" style={{ color: 'var(--lilac)' }}>
            <span>Budget Utilization</span>
            <BarChart3 className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-xl font-bold font-mono" style={{ color: 'var(--roas-mid)' }}>
            {dashboardStats.budgetUtilization.toFixed(1)}%
          </div>
          <div className="w-full bg-stone-800 rounded-full h-1.5 mt-1.5 overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${Math.min(dashboardStats.budgetUtilization, 100)}%`,
                background:
                  dashboardStats.budgetUtilization > 90
                    ? 'var(--roas-bad)'
                    : dashboardStats.budgetUtilization > 60
                    ? 'var(--roas-mid)'
                    : 'var(--roas-good)',
              }}
            />
          </div>
        </div>

        {/* Card 4: Average ROAS */}
        <div
          className="p-4 rounded-2xl transition-all"
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between text-xs mb-2" style={{ color: 'var(--lilac)' }}>
            <span>Average ROAS</span>
            <TrendingUp className="w-4 h-4 text-purple-300" />
          </div>
          <div className="text-xl font-bold font-mono" style={{ color: 'var(--white)' }}>
            {dashboardStats.avgRoas !== null ? `${dashboardStats.avgRoas.toFixed(2)}x` : '—'}
          </div>
        </div>

        {/* Card 5: Total Conversions */}
        <div
          className="p-4 rounded-2xl transition-all"
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between text-xs mb-2" style={{ color: 'var(--lilac)' }}>
            <span>Total Conversions</span>
            <Zap className="w-4 h-4 text-cyan-400" />
          </div>
          <div className="text-xl font-bold font-mono text-cyan-300">
            {dashboardStats.totalConversions !== null ? dashboardStats.totalConversions.toLocaleString() : '—'}
          </div>
        </div>

        {/* Card 6: Active Platforms */}
        <div
          className="p-4 rounded-2xl transition-all"
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between text-xs mb-2" style={{ color: 'var(--lilac)' }}>
            <span>Platforms Used</span>
            <Layers className="w-4 h-4 text-purple-400" />
          </div>
          <div className="text-xl font-bold font-mono" style={{ color: 'var(--white)' }}>
            {Object.keys(dashboardStats.platformsMap).length}
          </div>
          <div className="text-[10px] mt-1 text-stone-400 truncate">
            {Object.keys(dashboardStats.platformsMap).join(', ') || 'None'}
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* PLATFORMS BREAKDOWN STRIP */}
      {/* ------------------------------------------------------------- */}
      {Object.keys(dashboardStats.platformsMap).length > 0 && (
        <div
          className="p-4 rounded-2xl flex flex-wrap items-center gap-3"
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <span className="text-xs font-bold text-stone-300 flex items-center gap-1.5 ml-2">
            <Layers className="w-3.5 h-3.5 text-purple-400" />
            <span>Platform Breakdown:</span>
          </span>

          {Object.entries(dashboardStats.platformsMap).map(([plat, rawData]) => {
            const data = rawData as { count: number; spend: number };
            const cfg = PLATFORM_CONFIG[plat] || {
              label: plat,
              enLabel: plat,
              bg: 'rgba(255, 255, 255, 0.1)',
              text: '#ffffff',
              border: 'rgba(255, 255, 255, 0.2)',
            };
            return (
              <button
                key={plat}
                onClick={() => setSelectedPlatform(selectedPlatform === plat ? 'all' : plat)}
                data-platform={plat}
                className={`campaign-platform-control px-3 py-1.5 rounded-xl text-xs flex items-center gap-2 transition-all ${
                  selectedPlatform === plat ? 'ring-2 ring-purple-400 shadow-md' : 'hover:opacity-90'
                }`}
                style={{
                  background: cfg.bg,
                  color: cfg.text,
                  border: `1px solid ${cfg.border}`,
                }}
              >
                <span className="font-bold">{cfg.enLabel}</span>
                <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-black/30 font-mono">
                  {data.count} campaigns • ${data.spend.toLocaleString()}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* FILTERS TOOLBAR */}
      {/* ------------------------------------------------------------- */}
      <div
        className="p-4 rounded-2xl space-y-3"
        style={{
          background: 'var(--surface)',
          border: '1px solid var(--border-subtle)',
        }}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Search Input */}
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-stone-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by campaign name, platform ID, client name, or phone..."
              className="w-full pl-4 pr-9 py-2 rounded-xl text-xs outline-none transition-all"
              style={{
                background: 'rgba(255, 255, 255, 0.05)',
                color: 'var(--white)',
                border: '1px solid var(--border-medium)',
              }}
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Quick Clear Filters */}
          {isFiltered && (
            <button
              onClick={handleResetFilters}
              className="px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shrink-0"
              style={{
                background: 'var(--filter-reset-tint)',
                color: 'var(--filter-reset-ink)',
                border: '1px solid var(--filter-reset-border)',
              }}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Reset Filters</span>
            </button>
          )}
        </div>

        {/* Filter Dropdowns Grid */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-1 border-t border-white/5">
          {/* 1. Client Filter */}
          <div className="space-y-1">
            <label className="text-[10px] text-stone-400 font-bold flex items-center gap-1">
              <Building2 className="w-3 h-3 text-purple-400" />
              <span>Client:</span>
            </label>
            <select
              value={selectedClientId}
              onChange={(e) => setSelectedClientId(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-xl text-xs outline-none cursor-pointer"
              style={{
                background: 'rgba(255, 255, 255, 0.05)',
                color: 'var(--white)',
                border: '1px solid var(--border-medium)',
              }}
            >
              <option value="all" className="bg-stone-900 text-white">
                All Clients ({accessibleClients.length})
              </option>
              {accessibleClients.map((c) => (
                <option key={c.id} value={c.id} className="bg-stone-900 text-white">
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {/* 2. Platform Filter */}
          <div className="space-y-1">
            <label className="text-[10px] text-stone-400 font-bold flex items-center gap-1">
              <Layers className="w-3 h-3 text-purple-400" />
              <span>Platform:</span>
            </label>
            <select
              value={selectedPlatform}
              onChange={(e) => setSelectedPlatform(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-xl text-xs outline-none cursor-pointer"
              style={{
                background: 'rgba(255, 255, 255, 0.05)',
                color: 'var(--white)',
                border: '1px solid var(--border-medium)',
              }}
            >
              <option value="all" className="bg-stone-900 text-white">
                All Platforms
              </option>
              <option value="meta" className="bg-stone-900 text-white">
                Meta Ads (FB/Insta)
              </option>
              <option value="google" className="bg-stone-900 text-white">
                Google Ads
              </option>
              <option value="tiktok" className="bg-stone-900 text-white">
                TikTok Ads
              </option>
              <option value="linkedin" className="bg-stone-900 text-white">
                LinkedIn Ads
              </option>
              <option value="snapchat" className="bg-stone-900 text-white">
                Snapchat Ads
              </option>
              <option value="x" className="bg-stone-900 text-white">
                X Ads
              </option>
            </select>
          </div>

          {/* 3. Status Filter */}
          <div className="space-y-1">
            <label className="text-[10px] text-stone-400 font-bold flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3 text-purple-400" />
              <span>Status:</span>
            </label>
            <select
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-xl text-xs outline-none cursor-pointer"
              style={{
                background: 'rgba(255, 255, 255, 0.05)',
                color: 'var(--white)',
                border: '1px solid var(--border-medium)',
              }}
            >
              <option value="all" className="bg-stone-900 text-white">
                All Statuses
              </option>
              <option value="active" className="bg-stone-900 text-white">
                Active
              </option>
              <option value="paused" className="bg-stone-900 text-white">
                Paused
              </option>
              <option value="completed" className="bg-stone-900 text-white">
                Completed
              </option>
              <option value="draft" className="bg-stone-900 text-white">
                Draft
              </option>
              <option value="archived" className="bg-stone-900 text-white">
                Archived
              </option>
            </select>
          </div>

          {/* 4. Date Range Filter */}
          <div className="space-y-1">
            <label className="text-[10px] text-stone-400 font-bold flex items-center gap-1">
              <Calendar className="w-3 h-3 text-purple-400" />
              <span>Date / Period:</span>
            </label>
            <select
              value={selectedDateRange}
              onChange={(e) => setSelectedDateRange(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-xl text-xs outline-none cursor-pointer"
              style={{
                background: 'rgba(255, 255, 255, 0.05)',
                color: 'var(--white)',
                border: '1px solid var(--border-medium)',
              }}
            >
              <option value="all" className="bg-stone-900 text-white">
                All Periods
              </option>
              <option value="today" className="bg-stone-900 text-white">
                Today
              </option>
              <option value="7d" className="bg-stone-900 text-white">
                Last 7 Days
              </option>
              <option value="30d" className="bg-stone-900 text-white">
                Last 30 Days
              </option>
            </select>
          </div>

          {/* 5. Team Filter */}
          <div className="space-y-1">
            <label className="text-[10px] text-stone-400 font-bold flex items-center gap-1">
              <Users className="w-3 h-3 text-purple-400" />
              <span>Responsible Team:</span>
            </label>
            <select
              value={selectedTeam}
              onChange={(e) => setSelectedTeam(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-xl text-xs outline-none cursor-pointer"
              style={{
                background: 'rgba(255, 255, 255, 0.05)',
                color: 'var(--white)',
                border: '1px solid var(--border-medium)',
              }}
            >
              <option value="all" className="bg-stone-900 text-white">
                All Teams
              </option>
              <option value="Media Buying" className="bg-stone-900 text-white">
                Media Buying
              </option>
              <option value="Account Management" className="bg-stone-900 text-white">
                Account Management
              </option>
              <option value="Creative & Design" className="bg-stone-900 text-white">
                Creative & Design
              </option>
            </select>
          </div>

          {/* 6. Employee / Owner Filter */}
          <div className="space-y-1">
            <label className="text-[10px] text-stone-400 font-bold flex items-center gap-1">
              <User className="w-3 h-3 text-purple-400" />
              <span>Responsible Employee:</span>
            </label>
            <select
              value={selectedOwnerId}
              onChange={(e) => setSelectedOwnerId(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-xl text-xs outline-none cursor-pointer"
              style={{
                background: 'rgba(255, 255, 255, 0.05)',
                color: 'var(--white)',
                border: '1px solid var(--border-medium)',
              }}
            >
              <option value="all" className="bg-stone-900 text-white">
                All Owners
              </option>
              {(selectedTeam === 'all' ? users.filter(isActiveEmployee) : selectedTeamOwners)
                .map((u) => (
                  <option key={u.id} value={u.id} className="bg-stone-900 text-white">
                    {u.name} ({u.team || u.role})
                  </option>
                ))}
            </select>
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* CAMPAIGNS LIST & CARDS */}
      {/* ------------------------------------------------------------- */}
      {isLoading ? (
        <div className="p-12 text-center rounded-2xl bg-black/20 border border-white/5 space-y-3">
          <div className="w-8 h-8 border-2 border-purple-500 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs text-stone-400">Loading campaign data and applying RLS policies...</p>
        </div>
      ) : filteredCampaigns.length === 0 ? (
        <div
          className="p-12 text-center rounded-2xl space-y-3"
          style={{
            background: 'var(--surface)',
            border: '1px dashed var(--border-medium)',
          }}
        >
          <Target className="w-10 h-10 text-stone-500 mx-auto" />
          <h3 className="text-sm font-bold" style={{ color: 'var(--white)' }}>
            No campaigns match your search or permissions
          </h3>
          <p className="text-xs text-stone-400 max-w-md mx-auto">
            {isFiltered
              ? 'Try resetting the filters.'
              : 'No campaigns recorded yet.'}
          </p>
          {isFiltered && (
            <button
              onClick={handleResetFilters}
              className="px-4 py-2 rounded-xl text-xs font-bold transition-all inline-flex items-center gap-1.5"
              style={{
                background: 'rgba(255, 255, 255, 0.1)',
                color: 'var(--white)',
                border: '1px solid var(--border-medium)',
              }}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Reset All Filters</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-stone-400 px-1">
            <span>
              Showing <strong className="text-white font-mono">{filteredCampaigns.length}</strong> of{' '}
              <strong className="text-white font-mono">{visibleCampaigns.length}</strong> visible campaigns
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3">
            {filteredCampaigns.map((campaign) => {
              const client = clients.find((c) => c.id === campaign.client_id);
              const name = getCampaignName(campaign);
              const status = getCampaignStatus(campaign);

              const platformCfg = PLATFORM_CONFIG[campaign.platform] || {
                label: campaign.platform,
                enLabel: campaign.platform,
                bg: 'rgba(255, 255, 255, 0.1)',
                text: '#ffffff',
                border: 'rgba(255, 255, 255, 0.2)',
              };

              const statusCfg = STATUS_CONFIG[status] || STATUS_CONFIG.active;
              const userCanEdit = canEdit(campaign);

              return (
                <div
                  key={campaign.id}
                  id={`campaign-card-${campaign.id}`}
                  className="rounded-2xl p-4 transition-all duration-200 hover:border-purple-500/40 hover:shadow-lg group"
                  style={{
                    background: 'var(--surface)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    {/* Left: Identity, Platform, Client */}
                    <div className="space-y-2 flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {/* Platform Badge */}
                        <span
                          data-platform={campaign.platform}
                          className="campaign-platform-label px-2.5 py-0.5 rounded-full text-[11px] font-bold flex items-center gap-1"
                          style={{
                            background: platformCfg.bg,
                            color: platformCfg.text,
                            border: `1px solid ${platformCfg.border}`,
                          }}
                        >
                          {platformCfg.enLabel}
                        </span>

                        {/* Status Badge */}
                        <span
                          className="px-2.5 py-0.5 rounded-full text-[11px] font-bold flex items-center gap-1"
                          style={{
                            background: statusCfg.bg,
                            color: statusCfg.text,
                            border: `1px solid ${statusCfg.border}`,
                          }}
                        >
                          {statusCfg.icon}
                          <span>{statusCfg.label}</span>
                        </span>

                        {/* Client Relation Badge */}
                        <span
                          onClick={() => {
                            if (client) setDashboardClientId(client.id);
                          }}
                          title={client ? `View ${client.name}'s dashboard` : undefined}
                          className="px-2.5 py-0.5 rounded-full text-[11px] font-medium flex items-center gap-1 cursor-pointer hover:bg-purple-900/40 hover:text-purple-200"
                          style={{
                            background: 'rgba(255, 255, 255, 0.05)',
                            color: 'var(--white)',
                            border: '1px solid var(--border-medium)',
                          }}
                        >
                          <Building2 className="w-3 h-3 text-purple-400" />
                          <span>{client?.name || 'Unassigned client'}</span>
                        </span>

                        {/* Client Status Badge */}
                        {client && (
                          <span
                            className="px-2.5 py-0.5 rounded-full text-[11px] font-bold"
                            style={{
                              background: CLIENT_STATUS_META[client.status].bg,
                              color: CLIENT_STATUS_META[client.status].color,
                              border: `1px solid ${CLIENT_STATUS_META[client.status].border}`,
                            }}
                          >
                            {CLIENT_STATUS_META[client.status].label}
                          </span>
                        )}

                        {campaign.campaign_id_external && (
                          <span className="text-[10px] font-mono text-stone-400">
                            ID: {campaign.campaign_id_external}
                          </span>
                        )}
                      </div>

                      {/* Campaign Name */}
                      <h4
                        className="text-sm md:text-base font-bold transition-colors group-hover:text-purple-300"
                        style={{ color: 'var(--white)' }}
                      >
                        {name}
                      </h4>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-2 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-white/5">
                      {userCanEdit && (
                        <>
                          <button
                            title={status === 'active' ? 'Pause campaign' : 'Activate campaign'}
                            onClick={(e) => handleQuickToggleStatus(campaign, e)}
                            className="p-2 rounded-xl text-xs transition-all hover:scale-105"
                            style={{
                              background: status === 'active' ? 'rgba(245, 226, 154, 0.15)' : 'rgba(169, 245, 193, 0.15)',
                              color: status === 'active' ? 'var(--roas-mid)' : 'var(--roas-good)',
                              border: '1px solid var(--border-medium)',
                            }}
                          >
                            {status === 'active' ? <PauseCircle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
                          </button>

                          <button
                            title="Edit campaign data"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenEditModal(campaign);
                            }}
                            className="p-2 rounded-xl text-xs transition-all hover:scale-105"
                            style={{
                              background: 'rgba(255, 255, 255, 0.05)',
                              color: 'var(--white)',
                              border: '1px solid var(--border-medium)',
                            }}
                          >
                            <Edit3 className="w-4 h-4 text-purple-300" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL: CAMPAIGN CREATION & EDITING */}
      {/* ------------------------------------------------------------- */}
      {isCreateModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm overflow-y-auto animate-fadeIn"
          onClick={() => !isSubmitting && setIsCreateModalOpen(false)}
        >
          <div
            className="w-full max-w-2xl rounded-3xl p-6 shadow-2xl relative space-y-5 max-h-[90vh] overflow-y-auto"
            style={{
              background: 'var(--surface-modal)',
              border: '1px solid var(--border-strong)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div className="flex items-center gap-2">
                <div
                  className="w-8 h-8 rounded-xl flex items-center justify-center"
                  style={{ background: 'rgba(123, 47, 247, 0.25)' }}
                >
                  <Target className="w-4 h-4 text-purple-300" />
                </div>
                <div>
                  <h3 className="text-base font-bold" style={{ color: 'var(--white)' }}>
                    {campaignToEdit ? 'Edit Campaign Data' : 'Create New Ad Campaign'}
                  </h3>
                </div>
              </div>

              <button
                disabled={isSubmitting}
                onClick={() => setIsCreateModalOpen(false)}
                className="p-2 rounded-xl text-stone-400 hover:text-white transition-all"
                style={{ background: 'rgba(255, 255, 255, 0.05)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {actionError && (
              <div className="p-3 rounded-xl bg-red-950/50 border border-red-500/40 text-red-200 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" />
                <span>{actionError}</span>
              </div>
            )}

            <form onSubmit={handleSubmitCampaign} className="space-y-4">
              {/* Client Selection */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-stone-300 flex items-center gap-1">
                  <Building2 className="w-3.5 h-3.5 text-purple-400" />
                  <span>Client Linked to Campaign (required):</span>
                </label>
                <select
                  required
                  value={formData.clientId}
                  onChange={(e) => setFormData({ ...formData, clientId: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl text-xs outline-none cursor-pointer"
                  style={{
                    background: 'rgba(255, 255, 255, 0.05)',
                    color: 'var(--white)',
                    border: '1px solid var(--border-medium)',
                  }}
                >
                  <option value="" disabled className="bg-stone-900 text-white">
                    Select client...
                  </option>
                  {accessibleClients.map((c) => (
                    <option key={c.id} value={c.id} className="bg-stone-900 text-white">
                      {c.name} ({c.industry || 'Uncategorized'})
                    </option>
                  ))}
                </select>
              </div>

              {/* Campaign Name */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-stone-300">Campaign Name (required):</label>
                <input
                  type="text"
                  required
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="Example: National Day Offers Campaign — Online Store Sales"
                  className="w-full px-3 py-2 rounded-xl text-xs outline-none"
                  style={{
                    background: 'rgba(255, 255, 255, 0.05)',
                    color: 'var(--white)',
                    border: '1px solid var(--border-medium)',
                  }}
                />
              </div>

              {/* Platform & Objective */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-stone-300">Ad Platform:</label>
                  <select
                    value={formData.platform}
                    onChange={(e) => setFormData({ ...formData, platform: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl text-xs outline-none cursor-pointer"
                    style={{
                      background: 'rgba(255, 255, 255, 0.05)',
                      color: 'var(--white)',
                      border: '1px solid var(--border-medium)',
                    }}
                  >
                    <option value="meta" className="bg-stone-900 text-white">
                      Meta Ads (Facebook & Instagram)
                    </option>
                    <option value="google" className="bg-stone-900 text-white">
                      Google Ads (Search, Display, Performance Max)
                    </option>
                    <option value="tiktok" className="bg-stone-900 text-white">
                      TikTok Ads
                    </option>
                    <option value="linkedin" className="bg-stone-900 text-white">
                      LinkedIn Ads
                    </option>
                    <option value="snapchat" className="bg-stone-900 text-white">
                      Snapchat Ads
                    </option>
                    <option value="x" className="bg-stone-900 text-white">
                      X (Twitter) Ads
                    </option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-stone-300">Objective:</label>
                  <input
                    type="text"
                    value={formData.objective}
                    onChange={(e) => setFormData({ ...formData, objective: e.target.value })}
                    placeholder="Example: Conversions & sales, or lead generation"
                    className="w-full px-3 py-2 rounded-xl text-xs outline-none"
                    style={{
                      background: 'rgba(255, 255, 255, 0.05)',
                      color: 'var(--white)',
                      border: '1px solid var(--border-medium)',
                    }}
                  />
                </div>
              </div>

              {/* Status & External ID */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-stone-300">Campaign Status:</label>
                  <select
                    value={formData.status}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value as CampaignStatus })}
                    className="w-full px-3 py-2 rounded-xl text-xs outline-none cursor-pointer"
                    style={{
                      background: 'rgba(255, 255, 255, 0.05)',
                      color: 'var(--white)',
                      border: '1px solid var(--border-medium)',
                    }}
                  >
                    <option value="active" className="bg-stone-900 text-white">
                      Active
                    </option>
                    <option value="paused" className="bg-stone-900 text-white">
                      Paused
                    </option>
                    <option value="completed" className="bg-stone-900 text-white">
                      Completed
                    </option>
                    <option value="draft" className="bg-stone-900 text-white">
                      Draft
                    </option>
                    <option value="archived" className="bg-stone-900 text-white">
                      Archived
                    </option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-stone-300">Platform Campaign ID (optional):</label>
                  <input
                    type="text"
                    value={formData.externalId}
                    onChange={(e) => setFormData({ ...formData, externalId: e.target.value })}
                    placeholder="Example: act_682940284_cmp01"
                    className="w-full px-3 py-2 rounded-xl text-xs font-mono outline-none"
                    style={{
                      background: 'rgba(255, 255, 255, 0.05)',
                      color: 'var(--white)',
                      border: '1px solid var(--border-medium)',
                    }}
                  />
                </div>
              </div>

              {/* Budget & Spend */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-stone-300">Allocated Budget ($ USD):</label>
                  <input
                    type="number"
                    min="0"
                    step="50"
                    value={formData.budget}
                    onChange={(e) => setFormData({ ...formData, budget: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl text-xs font-mono outline-none"
                    style={{
                      background: 'rgba(255, 255, 255, 0.05)',
                      color: 'var(--white)',
                      border: '1px solid var(--border-medium)',
                    }}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-stone-300">Current Actual Spend ($ USD):</label>
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={formData.spend}
                    onChange={(e) => setFormData({ ...formData, spend: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl text-xs font-mono outline-none"
                    style={{
                      background: 'rgba(255, 255, 255, 0.05)',
                      color: 'var(--white)',
                      border: '1px solid var(--border-medium)',
                    }}
                  />
                </div>
              </div>

              {/* Dates */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-stone-300">Campaign Start Date:</label>
                  <input
                    type="date"
                    required
                    value={formData.startDate}
                    onChange={(e) => setFormData({ ...formData, startDate: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl text-xs font-mono outline-none"
                    style={{
                      background: 'rgba(255, 255, 255, 0.05)',
                      color: 'var(--white)',
                      border: '1px solid var(--border-medium)',
                    }}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-stone-300">End Date (optional):</label>
                  <input
                    type="date"
                    value={formData.endDate}
                    onChange={(e) => setFormData({ ...formData, endDate: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl text-xs font-mono outline-none"
                    style={{
                      background: 'rgba(255, 255, 255, 0.05)',
                      color: 'var(--white)',
                      border: '1px solid var(--border-medium)',
                    }}
                  />
                </div>
              </div>

              {/* Owner & Team */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-stone-300">Responsible Employee:</label>
                  <select
                    value={formData.ownerId}
                    onChange={(e) => setFormData({ ...formData, ownerId: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl text-xs outline-none cursor-pointer"
                    style={{
                      background: 'rgba(255, 255, 255, 0.05)',
                      color: 'var(--white)',
                      border: '1px solid var(--border-medium)',
                    }}
                  >
                    {formTeamOwners.map((u) => (
                      <option key={u.id} value={u.id} className="bg-stone-900 text-white">
                        {u.name} ({u.team || u.role})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-stone-300">Responsible Team:</label>
                  <select
                    value={formData.team}
                    onChange={(e) => setFormData({ ...formData, team: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl text-xs outline-none cursor-pointer"
                    style={{
                      background: 'rgba(255, 255, 255, 0.05)',
                      color: 'var(--white)',
                      border: '1px solid var(--border-medium)',
                    }}
                  >
                    <option value="Media Buying" className="bg-stone-900 text-white">
                      Media Buying
                    </option>
                    <option value="Account Management" className="bg-stone-900 text-white">
                      Account Management
                    </option>
                    <option value="Creative & Design" className="bg-stone-900 text-white">
                      Creative & Design
                    </option>
                  </select>
                </div>
              </div>

              {/* Existing Performance Metrics Inputs (Only existing metrics) */}
              <div className="p-3 rounded-2xl bg-white/[0.02] border border-white/5 space-y-2.5">
                <div className="text-xs font-bold text-stone-300 flex items-center justify-between">
                  <span>Campaign Performance Metrics (optional — stored in campaign results):</span>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
                  <div>
                    <label className="text-[10px] text-stone-400 block mb-0.5">ROAS:</label>
                    <input
                      type="number"
                      step="0.01"
                      value={formData.roas}
                      onChange={(e) => setFormData({ ...formData, roas: e.target.value })}
                      placeholder="Example: 3.25"
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono outline-none"
                      style={{ background: 'rgba(255, 255, 255, 0.05)', color: 'white' }}
                    />
                  </div>

                  <div>
                    <label className="text-[10px] text-stone-400 block mb-0.5">Conversions:</label>
                    <input
                      type="number"
                      step="1"
                      value={formData.conversions}
                      onChange={(e) => setFormData({ ...formData, conversions: e.target.value })}
                      placeholder="Example: 120"
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono outline-none"
                      style={{ background: 'rgba(255, 255, 255, 0.05)', color: 'white' }}
                    />
                  </div>

                  <div>
                    <label className="text-[10px] text-stone-400 block mb-0.5">Clicks:</label>
                    <input
                      type="number"
                      step="1"
                      value={formData.clicks}
                      onChange={(e) => setFormData({ ...formData, clicks: e.target.value })}
                      placeholder="Example: 3500"
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono outline-none"
                      style={{ background: 'rgba(255, 255, 255, 0.05)', color: 'white' }}
                    />
                  </div>

                  <div>
                    <label className="text-[10px] text-stone-400 block mb-0.5">Impressions:</label>
                    <input
                      type="number"
                      step="100"
                      value={formData.impressions}
                      onChange={(e) => setFormData({ ...formData, impressions: e.target.value })}
                      placeholder="Example: 85000"
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono outline-none"
                      style={{ background: 'rgba(255, 255, 255, 0.05)', color: 'white' }}
                    />
                  </div>
                </div>
              </div>

              {/* Form Actions */}
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-white/10">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold transition-all"
                  style={{
                    background: 'rgba(255, 255, 255, 0.05)',
                    color: 'var(--white)',
                    border: '1px solid var(--border-medium)',
                  }}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shadow-lg"
                  style={{
                    background: 'var(--gradient-badge)',
                    color: 'var(--white)',
                    border: '1px solid var(--border-strong)',
                  }}
                >
                  {isSubmitting ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Saving to database...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-white" />
                      <span>{campaignToEdit ? 'Save Changes' : 'Create & Activate Campaign'}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {activeDashboardClient && (
        <ClientDashboard
          onEnsureBriefThreadLoaded={onEnsureBriefThreadLoaded}
          client={activeDashboardClient}
          allClients={clients}
          lifecyclePeriods={clientLifecyclePeriodsByClientId[activeDashboardClient.id] || []}
          renewalEvents={clientRenewalEventsByClientId[activeDashboardClient.id] || []}
          users={users}
          currentUser={currentUser}
          briefs={briefs}
          briefRevisions={briefRevisions}
          campaigns={campaigns}
          tasks={tasks}
          dailyLogs={dailyLogs}
          extraNotes={extraNotes}
          assignments={assignments}
          onRefreshAssignments={onRefreshAssignments}
          reports={reports}
          clientComparisons={clientComparisons}
          socialInsights={socialInsights}
          seoInsights={seoInsights}
          clientPortalUser={clientPortalUsers.find((cpu) => cpu.client_id === activeDashboardClient.id) || null}
          initialTab="campaigns"
          onClose={() => setDashboardClientId(null)}
          briefFieldSchemas={briefFieldSchemas}
          briefFieldSchemaRows={briefFieldSchemaRows}
          onDeleteClient={onDeleteClient}
          onForceDeleteClient={onForceDeleteClient}
          onGenerateComparison={onGenerateComparison}
          onGenerateReport={onGenerateReport}
          onGenerateAiSummary={onGenerateAiSummary}
          onGenerateUnifiedReport={onGenerateUnifiedReport}
          onLogSocialMetrics={onLogSocialMetrics}
          onLogSeoMetrics={onLogSeoMetrics}
          onGenerateMonthlyReportDraft={onGenerateMonthlyReportDraft}
          onApproveReport={onApproveReport}
          onCreatePortalLogin={onCreatePortalLogin}
          platformConnections={platformConnections}
          onSetPlatformConnectionStatus={onSetPlatformConnectionStatus}
          onUpdatePaymentTracking={onUpdatePaymentTracking}
          onAssignServiceAgent={onAssignServiceAgent}
          onUnassignServiceAgent={onUnassignServiceAgent}
          onUpdateClientDates={onUpdateClientDates}
          onUpdateClientDetails={onUpdateClientDetails}
          onUpdateClientAccess={onUpdateClientAccess}
          onFetchClientAccess={onFetchClientAccess}
        />
      )}
    </div>
  );
};
