import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  Building2,
  Calendar,
  DollarSign,
  UserCheck,
  FileText,
  Target,
  CheckSquare,
  Activity,
  Layers,
  ChevronRight,
  TrendingUp,
  AlertCircle,
  Clock,
  Sparkles,
  ExternalLink,
  Shield,
  Plus,
  Edit2,
  CheckCircle2,
  Lock,
  BarChart3,
  KeyRound,
  Video,
  Plug,
  ClipboardCheck,
  Trash2,
  Merge,
  StickyNote,
  Share2,
  Search,
  Eye,
  EyeOff,
} from 'lucide-react';
import {
  ClientRecord,
  ClientLifecyclePeriodRecord,
  ClientRenewalEventRecord,
  ClientAccessFields,
  ClientStatus,
  UserRecord,
  BriefRecord,
  BriefRevisionRecord,
  CampaignRecord,
  TaskRecord,
  DailyLogRecord,
  ExtraNoteRecord,
  AssignmentRecord,
  ServiceType,
  TaskStatus,
  ReportRecord,
  ClientComparisonRecord,
  SocialInsightRecord,
  SeoInsightRecord,
  ClientPortalUserRecord,
  MeetingRecord,
  PlatformConnectionRecord,
  PlatformConnectionStatus,
  PlatformCategory,
  ClientContractRecord,
  BriefFieldDef,
  BriefFieldSchemaRow,
  BriefAttachmentRecord,
  ClientAccessAttachmentRecord,
} from '../types/database';
import { DynamicBriefForm } from './DynamicBriefForm';
import {
  getCampaignName,
  getCampaignStatus,
  getCampaignBudget,
  getCampaignObjective,
  getCampaignStartDate,
  getCampaignEndDate,
  getCampaignOwnerId,
} from './CampaignManagementModule';
import {
  ComparisonGranularity,
  DateRange,
  ReportMode,
  ReportScope,
  detectClientAnomalies,
  clientHasService,
} from '../lib/reportingEngine';
import { PeriodSelector } from './reporting/PeriodSelector';
import {
  ComparisonCard,
  FiledReportsList,
  UnifiedReportPanel,
  DirectAiSummaryPanel,
  CampaignSummaryPayload,
  CampaignSummaryGenerationResult,
  UnifiedReportGenerationResult,
} from './reporting/ComparisonDisplay';
import { CreateClientPortalLoginModal } from './clientPortal/CreateClientPortalLoginModal';
import { LogSocialMetricsModal } from './LogSocialMetricsModal';
import { LogSeoMetricsModal } from './LogSeoMetricsModal';
import { MonthlyReportDraftView } from './reporting/MonthlyReportDraftView';
import { ClientMeetingsPanel } from './ClientMeetingsPanel';
import { ClientContractsPanel } from './ClientContractsPanel';
import { BriefAttachmentsPanel } from './BriefAttachmentsPanel';
import { ClientAccessAttachmentsPanel } from './ClientAccessAttachmentsPanel';
import { ClientIntegrationsPanel } from './ClientIntegrationsPanel';
import { EditClientModal } from './EditClientModal';
import { canSeeContractValue, isActiveEmployee, canManageEmployeesOrClients, canEditBriefFieldSchema, canAccessClientSensitiveInfo, canEditServiceBrief, canViewBriefContent, canEditClient, canMergeClients, canHardDeleteClients } from '../lib/permissions';
import { MergeClientsModal } from './MergeClientsModal';
import { CLIENT_STATUS_META, formatClientLifecycleDuration, isPausedClient } from '../lib/clientStatus';
import { reviewBrief, briefCompletenessScore } from '../lib/briefReview';
import { getClientActivitySummary, ClientActivitySummaryRow } from '../lib/clientDeletion';
import {
  getClientServices,
  getDisplayableClientServices,
  getClientCustomServices,
  SERVICE_LABELS,
  SERVICE_BADGE_COLORS,
  CLIENT_SERVICE_OPTIONS,
  splitClientServices,
} from '../lib/clientServices';
import {
  AssignableServiceType,
  getEligibleServiceAssignees,
  SERVICE_ASSIGNMENT_CONFIG,
  canAssignGraphicDesignSpecialist,
} from '../lib/serviceAssignment';
import { isTaskDone } from '../lib/taskLifecycle';
import { getTodayStr } from '../lib/employeeWork';
import { BriefFieldSchemaEditor } from './BriefFieldSchemaEditor';

const UNASSIGN_SELECTION = '__unassigned__';

const getLocalCalendarDate = (): string => {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const day = String(today.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

interface ClientDashboardProps {
  client: ClientRecord;
  lifecyclePeriods: ClientLifecyclePeriodRecord[];
  renewalEvents: ClientRenewalEventRecord[];
  users: UserRecord[];
  currentUser: UserRecord;
  briefs: BriefRecord[];
  briefRevisions?: BriefRevisionRecord[];
  campaigns: CampaignRecord[];
  tasks: TaskRecord[];
  dailyLogs: DailyLogRecord[];
  extraNotes: ExtraNoteRecord[];
  assignments: AssignmentRecord[];
  onRefreshAssignments: () => Promise<void>;
  reports?: ReportRecord[];
  clientComparisons?: ClientComparisonRecord[];
  socialInsights?: SocialInsightRecord[];
  seoInsights?: SeoInsightRecord[];
  initialTab?: DashboardTab;
  onClose: () => void;
  onSaveBrief?: (briefData: {
    client_id: string;
    service_type: ServiceType;
    fields: Record<string, any>;
    version: number;
    submitted_by: string;
    custom_field_defs: BriefFieldDef[];
  }) => Promise<void>;
  onSubmitBrief?: (briefId: string) => Promise<void>;
  briefFieldSchemas: Record<ServiceType, BriefFieldDef[]>;
  briefFieldSchemaRows: BriefFieldSchemaRow[];
  onCreateBriefFieldSchema?: (row: Omit<BriefFieldSchemaRow, 'id' | 'created_at' | 'updated_at'>) => Promise<void>;
  onUpdateBriefFieldSchema?: (id: string, updates: Partial<BriefFieldSchemaRow>) => Promise<void>;
  onDeleteBriefFieldSchema?: (id: string) => Promise<void>;
  onDeleteClient?: (clientId: string) => Promise<void>;
  // Full/force client delete (delete_clients() RPC) — gated below via canHardDeleteClients
  // (lib/permissions.ts, executive/head_of_technical only). Separate, deliberately narrower
  // capability from onDeleteClient above: that one only ever succeeds when the client already has
  // zero activity in every referencing table; this one cascades through and erases everything —
  // tasks, reports, briefs, daily logs, contracts, insights, and more — permanently. Shown as a
  // second option inside the same delete-confirmation modal, only once onDeleteClient's own
  // pre-check (getClientActivitySummary) has found real activity blocking the safe delete.
  onForceDeleteClient?: (clientId: string) => Promise<void>;
  // Client merge (merge_clients()/merge_clients_preview() RPCs) — executive/head_of_technical
  // only, gated below via canMergeClients(currentUser.role). allClients is the full
  // roster (not just this one `client`) — needed so the shared MergeClientsModal can search for
  // a "keep" client across everyone. Optional: whichever of the 4 parents that render
  // ClientDashboard don't pass these, this button simply never renders.
  allClients?: ClientRecord[];
  onPreviewMergeClients?: (keepId: string, duplicateId: string) => Promise<Record<string, { moved?: number; deleted_duplicates?: number; count?: number }>>;
  onMergeClients?: (
    keepId: string,
    duplicateIds: string[]
  ) => Promise<{ succeeded: string[]; failed: { id: string; error: string } | null }>;
  onAssignAMAgent?: (clientId: string, agentId: string) => Promise<void>;
  onAssignAMTeamLead?: (clientId: string, leadId: string) => Promise<void>;
  onAssignServiceAgent?: (
    clientId: string,
    serviceType: ServiceType,
    agentId: string,
    reasonNotes?: string
  ) => Promise<void>;
  // Owner's 2026-12-08 request: clear a specialist's assignment without picking a replacement at
  // the same time (e.g. to free their capacity first, review everyone's load, then assign someone
  // new separately). Optional only so existing call sites that don't pass it still compile — the
  // "Unassign" button simply doesn't render without it.
  onUnassignServiceAgent?: (clientId: string, serviceType: ServiceType) => Promise<void>;
  onUpdateTaskStatus?: (taskId: string, newStatus: TaskStatus) => Promise<void>;
  onCreateCampaign?: (campaignData: Partial<CampaignRecord>) => Promise<void> | void;
  onUpdateClientStatus?: (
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
  ) => Promise<void>;
  // newRenewalDate: required 'YYYY-MM-DD' — there is no implicit default anymore. See
  // handleConfirmRenewal below, which collects it inline before calling this.
  onConfirmClientRenewal?: (clientId: string, newRenewalDate: string) => Promise<void>;
  onReopenClient?: (clientId: string, reopenDate: string) => Promise<void>;
  onMarkClientViewed?: (clientId: string) => Promise<void> | void;
  onMarkAssignmentViewed?: (assignmentId: string) => Promise<void> | void;
  // Returns the saved row (or null) so the "Generate AI Summary" entry points below can
  // compute-and-write on demand when no row exists yet, then use the fresh result immediately —
  // see ReportsAndComparisonsTab's onEnsureComparisonForSummary. Existing callers that just await
  // and ignore the result are unaffected by this widening from Promise<void>.
  onGenerateComparison?: (
    scope: ReportScope,
    mode: ReportMode,
    granularity: ComparisonGranularity | 'custom',
    custom?: { currentRange: DateRange; previousRange?: DateRange }
  ) => Promise<ClientComparisonRecord | null>;
  onGenerateReport?: (comparisonId: string, period: string) => Promise<void>;
  // Phase 4 (AI Orchestrator): threaded straight to ComparisonCard, same optional-prop convention
  // as onGenerateReport above — omitted by every caller that shouldn't offer it (see App.tsx).
  onGenerateAiSummary?: (payload: CampaignSummaryPayload) => Promise<CampaignSummaryGenerationResult>;
  // Combined-scope item D: threaded to the new UnifiedReportPanel. Never gated by hasComparisonAccess
  // — only ever shown when this client's own am_agent is viewing (checked locally below), so the
  // prop's mere presence isn't what controls visibility the way onGenerateAiSummary's is.
  onGenerateUnifiedReport?: (payload: CampaignSummaryPayload) => Promise<UnifiedReportGenerationResult>;
  onGenerateMonthlyReportDraft?: (clientId: string) => Promise<void>;
  onApproveReport?: (reportId: string) => Promise<void>;
  clientPortalUser?: ClientPortalUserRecord | null;
  onCreatePortalLogin?: (clientId: string, email: string) => Promise<void>;
  onRemovePortalLogin?: (clientId: string) => Promise<void>;
  onGeneratePortalLink?: (clientId: string) => Promise<string>;
  onRevokePortalLink?: (clientId: string) => Promise<void>;
  meetings?: MeetingRecord[];
  onUploadMeetingRecording?: (clientId: string, meetingDate: string, file: File) => Promise<void>;
  onSaveMeetingNotes?: (
    meetingId: string,
    updates: { transcript_text?: string; ai_summary_text?: string }
  ) => Promise<void>;
  platformConnections?: PlatformConnectionRecord[];
  onSetPlatformConnectionStatus?: (
    clientId: string,
    platformName: string,
    platformCategory: PlatformCategory,
    status: PlatformConnectionStatus,
    notes: string
  ) => Promise<void>;
  clientContracts?: ClientContractRecord[];
  onUploadClientContract?: (clientId: string, file: File) => Promise<void>;
  onDeleteClientContract?: (contractId: string) => Promise<void>;
  onUpdatePaymentTracking?: (
    clientId: string,
    updates: { due_value?: number | null; remaining_value?: number | null; contract_duration_months?: number | null }
  ) => Promise<void>;
  // Unlike every other onUpdate* handler here, this one is expected to REJECT on failure (it
  // doesn't swallow its own error into a generic toast) — the inline editor below needs the real
  // error message to tell "RLS silently blocked this" apart from a genuine failure. See
  // canEditClient (lib/permissions.ts) for who gets the editor at all.
  onUpdateClientDates: (
    clientId: string,
    updates: { start_date: string | null; renewal_date: string | null }
  ) => Promise<void>;
  // "Edit Client" modal (EditClientModal.tsx) — same reject-on-failure contract as
  // onUpdateClientDates above, for the same reason (update_client_details's own role gate, or its
  // key allow-list/validation, can reject a patch this modal's own client-side checks let through).
  onUpdateClientDetails: (clientId: string, patch: Record<string, unknown>) => Promise<void>;
  onUpdateClientAccess?: (clientId: string, updates: Partial<ClientAccessFields>) => Promise<void>;
  // Fetches the 10 Client Access columns via the get_client_access() RPC — called only when the
  // Client Access section is opened (not eagerly with the rest of the client), since
  // public.clients no longer grants authenticated SELECT on these columns at all; they only ever
  // reach the browser through this narrow, audit-logged RPC. Returns null on any failure
  // (permission denied, network error) — same non-throwing convention as onGenerateAiSummary.
  onFetchClientAccess?: (clientId: string) => Promise<ClientAccessFields | null>;
  briefAttachments?: BriefAttachmentRecord[];
  onUploadBriefAttachment?: (briefId: string, file: File) => Promise<void>;
  onDeleteBriefAttachment?: (attachmentId: string) => Promise<void>;
  // Forwarded straight through to the embedded DynamicBriefForm's own effect — see its comment.
  onEnsureBriefThreadLoaded?: (briefId: string) => void;
  onFetchClientAccessAttachments?: (clientId: string) => Promise<ClientAccessAttachmentRecord[]>;
  onUploadClientAccessAttachment?: (
    clientId: string,
    file: File,
    label: string | null
  ) => Promise<ClientAccessAttachmentRecord>;
  onDeleteClientAccessAttachment?: (clientId: string, attachmentId: string, storagePath: string) => Promise<void>;
  // Weekly manual-entry write path for social_insights (see
  // 20261025000000_social_insights_weekly_manual_entry.sql) — omitted entirely means "this viewer
  // can't log social metrics for this client", same optional-prop convention as onGenerateAiSummary.
  onLogSocialMetrics?: (
    clientId: string,
    platform: string,
    weekStartDate: string,
    metrics: { reach: number | null; engagement_rate: number | null; follower_growth: number | null }
  ) => Promise<void>;
  // Weekly manual-entry write path for seo_insights (see 20261028000000_seo_insights.sql) — same
  // optional-prop convention as onLogSocialMetrics above: omitted entirely means "this viewer can't
  // log SEO metrics for this client".
  onLogSeoMetrics?: (
    clientId: string,
    weekStartDate: string,
    metrics: { organic_traffic: number | null; keywords_top10_count: number | null; backlinks_acquired: number | null }
  ) => Promise<void>;
}

export type DashboardTab = 'overview' | 'team' | 'briefs' | 'campaigns' | 'tasks' | 'logs' | 'reports' | 'meetings' | 'integrations' | 'team_activity';

export const ClientDashboard: React.FC<ClientDashboardProps> = ({
  client,
  lifecyclePeriods,
  renewalEvents,
  users,
  currentUser,
  briefs,
  briefRevisions = [],
  campaigns,
  tasks,
  dailyLogs,
  extraNotes,
  assignments,
  onRefreshAssignments,
  reports = [],
  clientComparisons = [],
  socialInsights = [],
  seoInsights = [],
  initialTab,
  onClose,
  onSaveBrief,
  onSubmitBrief,
  briefFieldSchemas,
  briefFieldSchemaRows,
  onCreateBriefFieldSchema,
  onUpdateBriefFieldSchema,
  onDeleteBriefFieldSchema,
  onDeleteClient,
  onForceDeleteClient,
  allClients,
  onPreviewMergeClients,
  onMergeClients,
  onAssignAMAgent,
  onAssignAMTeamLead,
  onAssignServiceAgent,
  onUnassignServiceAgent,
  onUpdateTaskStatus,
  onCreateCampaign,
  onUpdateClientStatus,
  onConfirmClientRenewal,
  onReopenClient,
  onMarkClientViewed,
  onMarkAssignmentViewed,
  onGenerateComparison,
  onGenerateReport,
  onGenerateAiSummary,
  onGenerateUnifiedReport,
  onGenerateMonthlyReportDraft,
  onApproveReport,
  clientPortalUser,
  onCreatePortalLogin,
  onRemovePortalLogin,
  onGeneratePortalLink,
  onRevokePortalLink,
  meetings = [],
  onUploadMeetingRecording,
  onSaveMeetingNotes,
  platformConnections = [],
  onSetPlatformConnectionStatus,
  clientContracts = [],
  onUploadClientContract,
  onDeleteClientContract,
  onUpdatePaymentTracking,
  onUpdateClientDates,
  onUpdateClientDetails,
  onUpdateClientAccess,
  onFetchClientAccess,
  briefAttachments = [],
  onUploadBriefAttachment,
  onDeleteBriefAttachment,
  onEnsureBriefThreadLoaded,
  onFetchClientAccessAttachments,
  onUploadClientAccessAttachment,
  onDeleteClientAccessAttachment,
  onLogSocialMetrics,
  onLogSeoMetrics,
}) => {
  const [activeTab, setActiveTab] = useState<DashboardTab>(initialTab || 'overview');
  const [isDeletingClient, setIsDeletingClient] = useState(false);
  const [deleteBlockers, setDeleteBlockers] = useState<ClientActivitySummaryRow[] | null>(null);
  const [isCheckingDeleteBlockers, setIsCheckingDeleteBlockers] = useState(false);
  // Force-delete (delete_clients() RPC) — separate state from the safe-delete flow above since it
  // needs its own "type the client's name to confirm" guard, given it erases real activity.
  const [isForceDeletingClient, setIsForceDeletingClient] = useState(false);
  const [forceDeleteConfirmText, setForceDeleteConfirmText] = useState('');
  const canShowMergeClients = !!allClients && !!onPreviewMergeClients && !!onMergeClients && canMergeClients(currentUser.role);
  const [isMergeModalOpen, setIsMergeModalOpen] = useState(false);
  const [isSchemaEditorOpen, setIsSchemaEditorOpen] = useState(false);
  const [selectedBriefService, setSelectedBriefService] = useState<ServiceType | null>(null);
  const [isAssigningAM, setIsAssigningAM] = useState(false);
  const [selectedAMId, setSelectedAMId] = useState('');
  const [selectedLeadId, setSelectedLeadId] = useState('');
  const [isAssigningLead, setIsAssigningLead] = useState(false);
  const [selectedServiceAgentIds, setSelectedServiceAgentIds] = useState<
    Partial<Record<AssignableServiceType, string>>
  >({});
  const [assigningServiceType, setAssigningServiceType] = useState<AssignableServiceType | null>(null);
  const [unassigningServiceType, setUnassigningServiceType] = useState<AssignableServiceType | null>(null);
  const [assignmentError, setAssignmentError] = useState('');
  const [showDesignerWorkloadModal, setShowDesignerWorkloadModal] = useState(false);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [showChurnConfirm, setShowChurnConfirm] = useState(false);
  const [isGeneratingDraft, setIsGeneratingDraft] = useState(false);
  const [churnReasonInput, setChurnReasonInput] = useState('');
  const [churnDateInput, setChurnDateInput] = useState(getLocalCalendarDate);
  const [churnValidationError, setChurnValidationError] = useState('');
  // Owner's 2026-12-02 request: a lot of clients were closed before Closure Reason became a
  // required field, so plenty of them have none recorded, with no way to go back and add it — this
  // read-only display used to be the end of the story. Lets the reason be added/edited after the
  // fact, separate from the Mark as Closed confirm form above (which still only runs once, at the
  // moment of closing).
  const [isEditingChurnReason, setIsEditingChurnReason] = useState(false);
  const [churnReasonEditDraft, setChurnReasonEditDraft] = useState('');
  const [isSavingChurnReason, setIsSavingChurnReason] = useState(false);
  const [churnReasonEditError, setChurnReasonEditError] = useState('');
  // Hold (display label only — stored status value stays 'paused') duration mini-form, mirroring
  // the Closure form's shape exactly. See 20270212000000_client_hold_status_fields.sql.
  const [showHoldConfirm, setShowHoldConfirm] = useState(false);
  const [holdStartInput, setHoldStartInput] = useState(getLocalCalendarDate);
  const [holdEndInput, setHoldEndInput] = useState('');
  const [holdNoteInput, setHoldNoteInput] = useState('');
  const [holdValidationError, setHoldValidationError] = useState('');
  const [showReopenConfirm, setShowReopenConfirm] = useState(false);
  const [reopenDateInput, setReopenDateInput] = useState(getLocalCalendarDate);
  const [reopenValidationError, setReopenValidationError] = useState('');
  const [isCreatePortalLoginOpen, setIsCreatePortalLoginOpen] = useState(false);
  const [isRemovingPortalLogin, setIsRemovingPortalLogin] = useState(false);
  const [isGeneratingPortalLink, setIsGeneratingPortalLink] = useState(false);
  const [isRevokingPortalLink, setIsRevokingPortalLink] = useState(false);
  const [portalLinkCopied, setPortalLinkCopied] = useState(false);
  const [reportMode, setReportMode] = useState<ReportMode>('comparison');
  const [reportGranularity, setReportGranularity] = useState<ComparisonGranularity | 'custom'>('monthly');
  const [customCurrentRange, setCustomCurrentRange] = useState<DateRange>({ start: '', end: '' });
  const [customPreviousRange, setCustomPreviousRange] = useState<DateRange>({ start: '', end: '' });
  const [isGeneratingComparison, setIsGeneratingComparison] = useState(false);
  const [generatingReportForComparisonId, setGeneratingReportForComparisonId] = useState<string | null>(null);
  const [isEditingPaymentTracking, setIsEditingPaymentTracking] = useState(false);

  React.useEffect(() => {
    void onRefreshAssignments().catch((error) => {
      console.error('Failed to refresh assignments for ClientDashboard:', error);
    });
  }, [client.id, onRefreshAssignments]);
  const [paymentTrackingDraft, setPaymentTrackingDraft] = useState({
    due_value: client.due_value != null ? String(client.due_value) : '',
    remaining_value: client.remaining_value != null ? String(client.remaining_value) : '',
    contract_duration_months: client.contract_duration_months != null ? String(client.contract_duration_months) : '',
  });
  const [isSavingPaymentTracking, setIsSavingPaymentTracking] = useState(false);
  const [isEditingDates, setIsEditingDates] = useState(false);
  const [datesDraft, setDatesDraft] = useState({
    start_date: client.start_date || '',
    renewal_date: client.renewal_date || '',
  });
  const [isSavingDates, setIsSavingDates] = useState(false);
  const [datesSaveError, setDatesSaveError] = useState('');
  const [showRenewalDateMissingMessage, setShowRenewalDateMissingMessage] = useState(false);
  // 2026-11-16: confirm_client_renewal used to always set the new renewal_date to exactly
  // (old renewal_date + 1 year) with no way to say otherwise. isConfirmingRenewal switches the
  // "Confirm Renewal" button into an inline mini-form (see the renewal panel further down) that
  // requires the actual agreed-on new renewal date to be entered — no default is pre-filled, and
  // there is no implicit +1-year assumption anymore (a 6-month renewal, 2 years, etc. are all
  // entered the same way).
  const [isConfirmingRenewal, setIsConfirmingRenewal] = useState(false);
  const [newRenewalDateDraft, setNewRenewalDateDraft] = useState('');
  const [renewalConfirmError, setRenewalConfirmError] = useState('');
  const [isEditClientModalOpen, setIsEditClientModalOpen] = useState(false);
  // Upsell (Client Renewals, 2026-11-18): a quick way to add ONE extra service to this client
  // mid-cycle, without opening the full Edit Client modal. Submitting merges the picked service
  // into the client's existing services/other_services via the same onUpdateClientDetails patch
  // path EditClientModal already uses — no new RPC, no separate "upsell" storage: once added, it
  // IS just a normal part of the client's package from then on (owner's explicit request).
  const [upsellSelection, setUpsellSelection] = useState<ServiceType | ''>('');
  const [isSavingUpsell, setIsSavingUpsell] = useState(false);
  const [upsellError, setUpsellError] = useState('');
  const [isEditingClientAccess, setIsEditingClientAccess] = useState(false);
  const [isClientAccessSelected, setIsClientAccessSelected] = useState(false);
  // public.clients no longer carries these 10 columns in `client` (the app's shared select no
  // longer grants them) — clientAccessData is fetched separately, on demand, via
  // get_client_access() below, and is this screen's own source of truth for them (never merged
  // into the shared `clients` app state).
  const [clientAccessData, setClientAccessData] = useState<ClientAccessFields | null>(null);
  const [isLoadingClientAccess, setIsLoadingClientAccess] = useState(false);
  const [clientAccessLoadError, setClientAccessLoadError] = useState('');
  const [clientAccessDraft, setClientAccessDraft] = useState({
    general_email: '',
    general_email_password: '',
    store_platform_username: '',
    store_platform_password: '',
    social_media_username: '',
    social_media_password: '',
    ad_account_username: '',
    ad_account_password: '',
    ad_account_setup_type: '' as '' | 'existing' | 'new',
    payment_card_details: '',
  });
  const [isSavingClientAccess, setIsSavingClientAccess] = useState(false);
  // Show/hide toggles for the 4 password fields + payment_card_details, keyed by field name —
  // masked by default (screen-share safety); applies in both the edit draft and the read-only view.
  const [visibleAccessFields, setVisibleAccessFields] = useState<Record<string, boolean>>({});
  const toggleAccessFieldVisibility = (field: string) =>
    setVisibleAccessFields((prev) => ({ ...prev, [field]: !prev[field] }));
  const maskSecret = (value: string) => '•'.repeat(Math.min(Math.max(value.length, 8), 32));

  // Module 13 Phase 5: services lives directly on the client row — no more package lookup.
  // `services` drives real functional behavior below (brief sub-tabs, agent assignment, briefs
  // progress count) and must keep including Graphic Design, same as getClientServices() everywhere
  // else. `displayServices` is a separate, display-only view used ONLY by the read-only
  // "Contracted Services" badge row in the Overview tab — Graphic Design is baseline for every
  // client (2026-11-07 owner decision), so listing it there says nothing and was asked to be
  // dropped from that one purely decorative spot.
  const services: ServiceType[] = useMemo(() => getClientServices(client), [client]);
  const displayServices: ServiceType[] = useMemo(() => getDisplayableClientServices(client), [client]);
  const customServices: string[] = useMemo(() => getClientCustomServices(client), [client]);

  // Assignment dropdowns represent a new choice, never the persisted assignment. Reset all
  // temporary choices whenever the dashboard moves to a different client.
  React.useEffect(() => {
    setSelectedAMId('');
    setSelectedLeadId('');
    setSelectedServiceAgentIds({});
    setAssignmentError('');
  }, [client.id]);

  React.useEffect(() => {
    setShowChurnConfirm(false);
    setChurnReasonInput('');
    setChurnDateInput(getLocalCalendarDate());
    setChurnValidationError('');
    setShowReopenConfirm(false);
    setReopenDateInput(getLocalCalendarDate());
    setReopenValidationError('');
  }, [client.id]);

  // Initialize active brief service
  React.useEffect(() => {
    if (services.length > 0 && !selectedBriefService) {
      setSelectedBriefService(services[0]);
    }
  }, [services, selectedBriefService]);

  // Clear the "New" indicator once the assigned AM Team Lead opens this client
  React.useEffect(() => {
    if (
      onMarkClientViewed &&
      currentUser.role === 'am_team_lead' &&
      client.am_team_lead_id === currentUser.id &&
      !client.am_team_lead_viewed_at
    ) {
      onMarkClientViewed(client.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client.id]);

  // Module 12 Phase 5: same "New" indicator, for the service agent's own assignment on this
  // client (SEO/service agents) — mirrors the effect above.
  React.useEffect(() => {
    if (!onMarkAssignmentViewed) return;
    const service =
      currentUser.role === 'seo_agent' || currentUser.role === 'store_manager' || currentUser.role === 'seo_content_agent' || currentUser.role === 'seo_backlink_agent'
        ? 'seo'
        : currentUser.role === 'media_buying_agent'
        ? 'media_buying'
        : currentUser.role === 'social_media_agent'
        ? 'social_media'
        : null;
    if (!service) return;
    const myAssignment = assignments.find(
      (a) => a.client_id === client.id && a.service_type === service && a.agent_id === currentUser.id
    );
    if (myAssignment && !myAssignment.viewed_at) {
      onMarkAssignmentViewed(myAssignment.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client.id]);

  // Client Briefs
  const clientBriefs = useMemo(
    () => briefs.filter((b) => b.client_id === client.id),
    [briefs, client.id]
  );

  // Client Tasks
  const clientTasks = useMemo(
    () => tasks.filter((t) => t.client_id === client.id),
    [tasks, client.id]
  );

  // Client Campaigns
  const clientCampaigns = useMemo(
    () => campaigns.filter((c) => c.client_id === client.id),
    [campaigns, client.id]
  );

  // Client Logs & Notes — filtered directly by daily_logs.client_id. This tab has no department
  // filter of its own, so who actually sees which logs here is entirely down to RLS
  // (daily_logs_select_rls, 20261028100000_daily_logs_report_scope_visibility.sql): executive,
  // head_of_technical, ai_engineer, am_team_lead, and the client's own am_agent see every
  // department's logs for this client; every other (department) role only sees logs covered by
  // direct_report_visible — their own, or their direct reports'. Previously a fragile heuristic
  // (summary_text.includes(client.name), with a linked-task-id fallback) that both missed logs
  // whose text didn't happen to mention the client by name and could false-positive on a log for a
  // differently-named client whose summary happened to contain this one's name as a substring.
  const clientLogs = useMemo(() => {
    return dailyLogs.filter((log) => log.client_id === client.id);
  }, [dailyLogs, client.id]);

  // Assigned Specialists
  const assignedAM = users.find((u) => u.id === client.am_agent_id);
  const amLead = users.find((u) => u.id === client.am_team_lead_id);

  const clientAssignments = useMemo(
    () => assignments.filter((a) => a.client_id === client.id),
    [assignments, client.id]
  );

  const assignedMediaBuyer = useMemo(() => {
    const asg = clientAssignments.find((a) => a.service_type === 'media_buying');
    return asg ? users.find((u) => u.id === asg.agent_id) : null;
  }, [clientAssignments, users]);

  const assignedSEOSpecialist = useMemo(() => {
    const asg = clientAssignments.find((a) => a.service_type === 'seo');
    return asg ? users.find((u) => u.id === asg.agent_id) : null;
  }, [clientAssignments, users]);

  const assignedSocialSpecialist = useMemo(() => {
    const asg = clientAssignments.find((a) => a.service_type === 'social_media');
    return asg ? users.find((u) => u.id === asg.agent_id) : null;
  }, [clientAssignments, users]);

  // Graphic Design is its own standalone service_type (per explicit product decision — a client
  // can need design work without being subscribed to Social Media at all), so this is the exact
  // same one-row-per-(client, service_type) lookup as every other service below — no more
  // role-based disambiguation needed (that was only required by the earlier, superseded design
  // where the designer rode the social_media row).
  const assignedGraphicDesigner = useMemo(() => {
    const asg = clientAssignments.find((a) => a.service_type === 'graphic_design');
    return asg ? users.find((u) => u.id === asg.agent_id) : null;
  }, [clientAssignments, users]);

  // How many clients each designer currently holds — shown right in the picker below so whoever
  // is assigning (am_team_lead/executive/head_of_technical/am_agent) can see each designer's load
  // at the point of deciding who to hand a new client to, without opening every client one by one.
  // Counts across the full `assignments` array this viewer can see (not just this client) — for
  // am_agent that's scoped to their own clients under RLS, so their count is a signal within their
  // own portfolio, not a true agency-wide total.
  //
  // Owner's 2026-12-08 request: a Closed client should drop OUT of this count too, same as it
  // already does for the main Capacity screens (resolveActiveClientIds in lib/capacity.ts,
  // get_capacity_snapshot — neither of which this feature reuses, since it's a plain assignments
  // count, not a UserCapacityData consumer). Every render site actually passes `allClients` (App.tsx
  // x2, AMQueue, CampaignManagementModule — confirmed), so this can filter by clients.status just
  // like those do. Only when allClients is genuinely absent does it fall back to the old
  // closed-inclusive approximation, since there's then no client list to check status against.
  const graphicDesignerClientCounts = useMemo(() => {
    const counts = new Map<string, number>();
    assignments.forEach((a) => {
      if (a.service_type !== 'graphic_design') return;
      if (allClients) {
        const assignedClient = allClients.find((c) => c.id === a.client_id);
        if (assignedClient && assignedClient.status === 'closed') return;
      }
      counts.set(a.agent_id, (counts.get(a.agent_id) || 0) + 1);
    });
    return counts;
  }, [assignments, allClients]);

  // Full per-designer breakdown with client NAMES (not just a count) — kept out of the assignment
  // dropdown above on purpose (a long client list per option would break that menu's layout) and
  // shown instead in its own modal (see showDesignerWorkloadModal below), so whoever is assigning
  // can open "View all designers' workload" to actually see who's free before handing over a new
  // client. Needs allClients to resolve client_id -> name AND, per the owner's 2026-12-08 request
  // above, to exclude Closed clients from both the count and the name list; without allClients (a
  // render path that doesn't pass it) each designer still shows with the closed-inclusive
  // approximate count, just no names underneath.
  const graphicDesignerWorkload = useMemo(() => {
    return getEligibleServiceAssignees(users, 'graphic_design')
      .map((designer) => {
        const designerAssignments = assignments.filter((a) => {
          if (a.service_type !== 'graphic_design' || a.agent_id !== designer.id) return false;
          if (allClients) {
            const assignedClient = allClients.find((c) => c.id === a.client_id);
            if (assignedClient && assignedClient.status === 'closed') return false;
          }
          return true;
        });
        const clientNames = allClients
          ? designerAssignments
              .map((a) => allClients.find((c) => c.id === a.client_id)?.name)
              .filter((name): name is string => !!name)
          : [];
        return { designer, count: designerAssignments.length, clientNames };
      })
      .sort((a, b) => a.count - b.count);
  }, [users, assignments, allClients]);

  const assignedUiUxDesigner = useMemo(() => {
    const asg = clientAssignments.find((a) => a.service_type === 'interface');
    return asg ? users.find((u) => u.id === asg.agent_id) : null;
  }, [clientAssignments, users]);

  // Campaign Access Evaluation under RLS:
  // - Operational: Media Buying Team Lead, Media Buying Agent (assigned only)
  // - View-Only: Executive, Head of Technical, AM Team Lead, AM Agent (assigned only)
  // - Forbidden: SEO, Social Media, Design, Video, Sales
  const hasCampaignOperationalAccess =
    currentUser.role === 'media_buying_team_lead' ||
    (currentUser.role === 'media_buying_agent' &&
      (assignedMediaBuyer?.id === currentUser.id ||
        clientCampaigns.some((c) => c.owner_id === currentUser.id)));

  const hasCampaignViewAccess =
    hasCampaignOperationalAccess ||
    currentUser.role === 'executive' ||
    currentUser.role === 'head_of_technical' ||
    currentUser.role === 'am_team_lead' ||
    (currentUser.role === 'am_agent' && client.am_agent_id === currentUser.id);

  const canEditAM =
    currentUser.role === 'am_team_lead' ||
    currentUser.role === 'executive' ||
    currentUser.role === 'head_of_technical';

  const showContractValue = canSeeContractValue(currentUser.role, client.sales_owner_id === currentUser.id);

  // Module 12 Phase 7: AM Team Lead payment tracking — visible to AM/leadership only (unlike
  // contract_value, Sales never sees this: it tracks the post-handoff payment schedule, not
  // their concern). Edit rights mirror clients_update_am_assignment_rls's AM-side branch
  // exactly (executive/head_of_technical/am_team_lead) — am_agent is read-only here.
  const canSeePaymentTracking =
    currentUser.role === 'executive' ||
    currentUser.role === 'head_of_technical' ||
    currentUser.role === 'am_team_lead' ||
    (currentUser.role === 'am_agent' && client.am_agent_id === currentUser.id);
  const canEditPaymentTracking =
    currentUser.role === 'executive' || currentUser.role === 'head_of_technical' || currentUser.role === 'am_team_lead';

  // Shared gate for the Client Dates inline editor AND the "Edit Client" button/modal below.
  // Deliberately canEditClient (lib/permissions.ts), not canManageLifecycle above — none of this
  // is a status transition.
  const canEditThisClient = canEditClient(currentUser, client);

  // "Client Access" — general email, store platform login, social media login, ad account login
  // + setup type, and payment card details, collected during the Brief phase (rendered as a
  // selectable section alongside the per-service brief buttons in the Service Briefs tab below,
  // not a separate top-level dashboard tab). Both visibility (whether the selector even appears)
  // AND edit rights are the single shared canAccessClientSensitiveInfo() check — all four roles
  // (executive/head_of_technical/am_team_lead/am_agent) can both view and edit; every
  // field is independently optional and never blocks saving. Unlike Payment Tracking above,
  // am_agent's write path here goes through the update_client_access() RPC (App.tsx's
  // handleUpdateClientAccess), not a direct table update — that RPC scopes am_agent's write to
  // exactly these Client Access columns on their own assigned client, since
  // clients_update_am_assignment_rls (the only general UPDATE policy on clients) still excludes
  // am_agent entirely. Reading these columns goes through the separate get_client_access() RPC
  // (fetched on demand below, only once this section is opened) — public.clients itself no longer
  // grants authenticated SELECT on any of these 10 columns at all.
  const canSeeClientAccessTab = canAccessClientSensitiveInfo(currentUser.role);
  const canEditClientAccess = canAccessClientSensitiveInfo(currentUser.role);

  // Fetches Client Access only when the section is actually opened — never eagerly with the rest
  // of the client, since this is the one path allowed to see these columns at all. Re-fetches if
  // the viewer switches to a different client while the section stays selected.
  useEffect(() => {
    if (!isClientAccessSelected || !canSeeClientAccessTab || !onFetchClientAccess) return;
    let cancelled = false;
    setIsLoadingClientAccess(true);
    setClientAccessLoadError('');
    onFetchClientAccess(client.id)
      .then((result) => {
        if (cancelled) return;
        if (result) {
          setClientAccessData(result);
        } else {
          setClientAccessLoadError('Unable to load Client Access details.');
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingClientAccess(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isClientAccessSelected, client.id, canSeeClientAccessTab, onFetchClientAccess]);

  // Brief content editing is restricted to Account Management + leadership only — see
  // canEditServiceBrief's own comment in lib/permissions.ts for why department team leads/agents
  // (previously allowed here) are view-only now — never without a real save handler actually
  // wired through by the parent screen (never a silent no-op).
  const canEditBrief = typeof onSaveBrief === 'function' && canEditServiceBrief(currentUser.role, currentUser.id, client);

  // Submit/Publish is the same role gate as editing — it's the deliberate publish action that
  // flips a brief from AM-only draft to visible-to-department-roles (see canViewBriefContent).
  const canSubmitBrief = typeof onSubmitBrief === 'function' && canEditServiceBrief(currentUser.role, currentUser.id, client);

  // Brief content (answers gathered from the client meeting) is deliberately restricted to the
  // AM department (who capture it), the operational service teams it's written for, and
  // leadership oversight — mirrors hasCampaignViewAccess above. Sales' role ends at handoff to
  // AM, so they never see brief content, regardless of whether any brief data exists yet — this
  // must be an explicit allow-list, not a byproduct of a prop the caller forgot to pass.
  const hasBriefViewAccess =
    currentUser.role === 'am_agent' ||
    currentUser.role === 'am_team_lead' ||
    currentUser.role === 'executive' ||
    currentUser.role === 'head_of_technical' ||
    currentUser.role === 'seo_team_lead' ||
    currentUser.role === 'seo_agent' ||
    currentUser.role === 'store_manager' ||
    currentUser.role === 'seo_content_agent' ||
    currentUser.role === 'seo_backlink_agent' ||
    currentUser.role === 'media_buying_team_lead' ||
    currentUser.role === 'media_buying_agent' ||
    currentUser.role === 'social_media_team_lead' ||
    currentUser.role === 'social_media_agent' ||
    currentUser.role === 'ui_ux_designer' ||
    currentUser.role === 'graphic_designer' ||
    currentUser.role === 'video_editor' ||
    // Added 2026-11-09 (owner's explicit request, follow-up to head_of_sales's own original
    // scope — "تفضل الصلاحيات الحالية (Sales بدون Brief)" — now reversed for this role only;
    // `sales` itself is deliberately untouched): view-only, same as every other role in this
    // list — canEditServiceBrief (this role is not added there) still keeps authoring/publishing
    // AM-only.
    currentUser.role === 'head_of_sales';

  // Per spec, the brief feature only becomes available once an AM Agent has actually been
  // assigned to run the discovery meeting — before that there's nothing to document yet.
  const isAMAgentAssigned = !!client.am_agent_id;

  // head_of_sales is explicitly excluded from Tasks & Deliverables and Activity Logs (owner's
  // explicit request, 2026-11-09: "everything to do with employee work, Tasks, and Daily
  // Operations — no") — unlike every other tab on this dashboard, those two buttons/sections have
  // no existing role gate of their own (they're unconditionally rendered), so this is a dedicated
  // negative gate rather than reusing hasReportsAccess/hasCampaignViewAccess etc. (which already
  // exclude head_of_sales simply by never listing it).
  const canViewTasksAndLogs = currentUser.role !== 'head_of_sales';

  // Mirrors reports_select_rls / client_comparisons_select_rls in the migrations: Executive,
  // Head of Technical, AM Team Lead, or the client's own assigned AM Agent. Deliberately UNCHANGED
  // by the combined-scope widening below — this still gates Team Activity, Meetings, Integrations,
  // Monthly Draft generation, and Report approval, none of which were asked to widen.
  const hasReportsAccess =
    currentUser.role === 'executive' ||
    currentUser.role === 'head_of_technical' ||
    currentUser.role === 'am_team_lead' ||
    (currentUser.role === 'am_agent' && client.am_agent_id === currentUser.id);

  // Combined-scope item C: widens ONLY the Reports & Comparisons tab (viewing/generating a
  // comparison, filing a report, the AI summary button) to a department agent/team lead who is
  // actually working this client — reusing the exact same assignments-table + client.services
  // mechanism report_scope_accessible() already encodes at the RLS layer (public.agent_assigned /
  // public.client_has_service, latest definition in
  // 20261019000000_ai_engineer_full_application_authorization.sql), so this can never grant more
  // than what a real SELECT against client_comparisons/reports would already allow. A team lead
  // sees every client their department serves (clientHasService); an individual agent only sees a
  // client they hold a real assignments-table row for (mirrors reportingEngine.ts's own
  // resolveClientsForSubject/isAssigned logic) — never the whole department's client list.
  const isAssignedToService = (service: ServiceType) =>
    clientAssignments.some((a) => a.service_type === service && a.agent_id === currentUser.id);
  const hasComparisonAccess =
    hasReportsAccess ||
    (currentUser.role === 'media_buying_team_lead' && clientHasService(client, 'media_buying')) ||
    (currentUser.role === 'media_buying_agent' && isAssignedToService('media_buying')) ||
    (currentUser.role === 'seo_team_lead' && clientHasService(client, 'seo')) ||
    ((currentUser.role === 'seo_agent' || currentUser.role === 'store_manager') && isAssignedToService('seo')) ||
    (currentUser.role === 'social_media_team_lead' && clientHasService(client, 'social_media')) ||
    (currentUser.role === 'social_media_agent' && isAssignedToService('social_media'));

  // Weekly manual-entry write gate for social_insights — mirrors social_insights_write_rls /
  // social_insights_update_rls in 20261025000000_social_insights_weekly_manual_entry.sql exactly
  // (same roles, same client_has_service/agent_assigned checks), so the UI never offers an action
  // the database would reject. The head_of_technical branch is a TEMPORARY TRANSITION FEATURE —
  // see that migration and src/App.tsx's Employee Impersonation comments for the convention —
  // intended for removal once real social_media_agent/social_media_team_lead users are entering
  // their own weekly numbers. ai_engineer was dropped from this bridge at the owner's explicit
  // request (part of the broader ai_engineer de-privileging pass — see permissions.ts's header
  // comment): it is now an ordinary agent role with no special write access to client metrics.
  const canLogSocialMetrics =
    clientHasService(client, 'social_media') &&
    ((currentUser.role === 'social_media_agent' && isAssignedToService('social_media')) ||
      (currentUser.role === 'social_media_team_lead' && clientHasService(client, 'social_media')) ||
      currentUser.role === 'head_of_technical');

  // Weekly manual-entry write gate for seo_insights — mirrors seo_insights_write_rls/
  // seo_insights_update_rls in 20261028000000_seo_insights.sql exactly (same roles, same
  // client_has_service/agent_assigned/client_am_agent_is_caller checks), so the UI never offers an
  // action the database would reject. No head_of_technical/ai_engineer bridge here, unlike
  // canLogSocialMetrics: SEO team leads and agents are already real, actively-used roles, so there's
  // no "role doesn't exist yet" gap to bridge. am_agent is included (own client only), same
  // capability tier as canLogMediaBuyingMetrics.
  const canLogSeoMetrics =
    clientHasService(client, 'seo') &&
    (((currentUser.role === 'seo_agent' || currentUser.role === 'store_manager') && isAssignedToService('seo')) ||
      (currentUser.role === 'seo_team_lead' && clientHasService(client, 'seo')) ||
      (currentUser.role === 'am_agent' && client.am_agent_id === currentUser.id));

  // Which service(s) this viewer may see on this client's comparison rows. undefined means "show
  // everything" (every hasReportsAccess role) — a department agent/team lead only ever sees their
  // own department's service, even though the underlying row (now potentially merged from more
  // than one contributor — see App.tsx's handleGenerateComparison) can contain every subscribed
  // service together. This is a DISPLAY-level narrowing that RLS structurally cannot do itself,
  // since one row's metrics_current is a single JSON object spanning every service — RLS grants or
  // denies the whole row, never a key within it.
  const viewerServiceFilter: ServiceType[] | undefined = hasReportsAccess
    ? undefined
    : currentUser.role === 'media_buying_team_lead' || currentUser.role === 'media_buying_agent'
    ? ['media_buying']
    : currentUser.role === 'seo_team_lead' || currentUser.role === 'seo_agent' || currentUser.role === 'store_manager'
    ? ['seo']
    : currentUser.role === 'social_media_team_lead' || currentUser.role === 'social_media_agent'
    ? ['social_media']
    : undefined;

  // Combined-scope item D: the unified multi-service report is reachable ONLY by this exact
  // client's own assigned AM Agent — not other AM Agents, not leadership, not department roles.
  // The exact field/role pair the audit confirmed reusing (same one hasReportsAccess's own
  // am_agent branch already checks above).
  const isClientsOwnAmAgent = currentUser.role === 'am_agent' && client.am_agent_id === currentUser.id;

  const clientComparisonsForClient = useMemo(
    () =>
      clientComparisons
        .filter((c) => c.client_id === client.id)
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')),
    [clientComparisons, client.id]
  );

  const clientReportsForClient = useMemo(
    () =>
      reports
        .filter((r) => r.client_id === client.id && !r.archived_at)
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')),
    [reports, client.id]
  );

  const clientMeetingsForClient = useMemo(
    () => meetings.filter((m) => m.client_id === client.id),
    [meetings, client.id]
  );

  const clientPlatformConnectionsForClient = useMemo(
    () => platformConnections.filter((p) => p.client_id === client.id),
    [platformConnections, client.id]
  );

  // Module 12 Phase 4: Team Activity — a consolidated, per-team rollup of every task
  // in progress for this client, for AM/leadership roles who otherwise only see their
  // own department's slice of the picture. Task-status only (no daily-log text) — see
  // the migration comment on task_visible()'s am_agent branch for why.
  const clientTasksByTeam = useMemo(() => {
    const groups = new Map<string, TaskRecord[]>();
    clientTasks.forEach((t) => {
      const key = t.team || 'Unassigned';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(t);
    });
    return Array.from(groups.entries())
      .map(([team, teamTasks]) => ({
        team,
        tasks: teamTasks.slice().sort((a, b) => (a.due_date || '').localeCompare(b.due_date || '')),
        activeCount: teamTasks.filter((t) => !isTaskDone(t.status)).length,
        blockedCount: teamTasks.filter((t) => t.status === 'blocked').length,
        overdueCount: teamTasks.filter(
          (t) => !isTaskDone(t.status) && t.due_date && t.due_date < getTodayStr()
        ).length,
      }))
      .sort((a, b) => a.team.localeCompare(b.team));
  }, [clientTasks]);

  const isSinglePeriodReport = reportMode === 'period_summary';

  // Hard client delete (point 6): checked up front so the confirmation modal shows exactly which
  // tables have activity rather than surfacing a raw FK-violation error after the fact — the
  // actual delete itself still fails safely even if this check somehow misses something (every
  // referencing table defaults to ON DELETE NO ACTION).
  const handleOpenDeleteCheck = async () => {
    setIsCheckingDeleteBlockers(true);
    try {
      const summary = await getClientActivitySummary(client.id);
      setDeleteBlockers(summary);
    } finally {
      setIsCheckingDeleteBlockers(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!onDeleteClient) return;
    setIsDeletingClient(true);
    try {
      await onDeleteClient(client.id);
      setDeleteBlockers(null);
      onClose();
    } finally {
      setIsDeletingClient(false);
    }
  };

  // Force-delete confirmation requires typing the client's exact name — same "make it hard to do
  // by accident" bar as the task board's hard-delete flow, scaled up since this erases real,
  // already-confirmed-to-exist activity rather than an empty client.
  const canConfirmForceDelete = forceDeleteConfirmText.trim() === client.name;

  const handleConfirmForceDelete = async () => {
    if (!onForceDeleteClient || !canConfirmForceDelete) return;
    setIsForceDeletingClient(true);
    try {
      await onForceDeleteClient(client.id);
      setDeleteBlockers(null);
      setForceDeleteConfirmText('');
      onClose();
    } finally {
      setIsForceDeletingClient(false);
    }
  };

  const handleSavePaymentTracking = async () => {
    if (!onUpdatePaymentTracking) return;
    setIsSavingPaymentTracking(true);
    try {
      await onUpdatePaymentTracking(client.id, {
        due_value: paymentTrackingDraft.due_value === '' ? null : Number(paymentTrackingDraft.due_value),
        remaining_value: paymentTrackingDraft.remaining_value === '' ? null : Number(paymentTrackingDraft.remaining_value),
        contract_duration_months:
          paymentTrackingDraft.contract_duration_months === ''
            ? null
            : Number(paymentTrackingDraft.contract_duration_months),
      });
      setIsEditingPaymentTracking(false);
    } finally {
      setIsSavingPaymentTracking(false);
    }
  };

  const handleAddUpsellService = async () => {
    if (!onUpdateClientDetails || !upsellSelection) return;
    if (services.includes(upsellSelection)) {
      setUpsellError('This client already has this service.');
      return;
    }
    setUpsellError('');
    setIsSavingUpsell(true);
    try {
      const { services: nextServices, other_services: nextOtherServices } = splitClientServices([
        ...services,
        ...customServices,
        upsellSelection,
      ]);
      await onUpdateClientDetails(client.id, { services: nextServices, other_services: nextOtherServices });
      setUpsellSelection('');
    } catch (err) {
      setUpsellError(err instanceof Error ? err.message : 'Could not add this service. Please try again.');
    } finally {
      setIsSavingUpsell(false);
    }
  };

  const handleSaveClientAccess = async () => {
    if (!onUpdateClientAccess) return;
    setIsSavingClientAccess(true);
    try {
      const payload: ClientAccessFields = {
        general_email: clientAccessDraft.general_email || null,
        general_email_password: clientAccessDraft.general_email_password || null,
        store_platform_username: clientAccessDraft.store_platform_username || null,
        store_platform_password: clientAccessDraft.store_platform_password || null,
        social_media_username: clientAccessDraft.social_media_username || null,
        social_media_password: clientAccessDraft.social_media_password || null,
        ad_account_username: clientAccessDraft.ad_account_username || null,
        ad_account_password: clientAccessDraft.ad_account_password || null,
        ad_account_setup_type: clientAccessDraft.ad_account_setup_type || null,
        payment_card_details: clientAccessDraft.payment_card_details || null,
      };
      await onUpdateClientAccess(client.id, payload);
      // update_client_access() no longer returns the sensitive columns (so the shared `clients`
      // app state never carries them) — reflect the just-saved values in this screen's own
      // separately-fetched clientAccessData instead of re-fetching.
      setClientAccessData(payload);
      setIsEditingClientAccess(false);
    } finally {
      setIsSavingClientAccess(false);
    }
  };

  // start_date/renewal_date inline editor. Unlike handleSaveClientAccess/handleSavePaymentTracking
  // above, this does NOT swallow its own error: onUpdateClientDates (App.tsx) re-throws whatever
  // updatePersistedClient raises, including the real PGRST116 "0 rows returned" error an
  // RLS-blocked am_agent update produces (clients_update_am_assignment_rls has no am_agent clause
  // at all — see lib/permissions.ts's canEditClient) — that real message is what
  // datesSaveError shows, not a generic "something went wrong" toast, so a blocked am_agent sees
  // why, not a silent no-op that looks like it worked. Does not touch client.status.
  const handleSaveDates = async () => {
    if (!onUpdateClientDates) return;
    setDatesSaveError('');
    setIsSavingDates(true);
    try {
      await onUpdateClientDates(client.id, {
        start_date: datesDraft.start_date.trim() || null,
        renewal_date: datesDraft.renewal_date.trim() || null,
      });
      setIsEditingDates(false);
    } catch (err: any) {
      setDatesSaveError(err?.message || 'Unable to save these dates.');
    } finally {
      setIsSavingDates(false);
    }
  };

  // One-click shortcut to null both dates at once, rather than requiring the two inputs to be
  // hand-cleared first — same error handling as handleSaveDates above.
  const handleClearDates = async () => {
    if (!onUpdateClientDates) return;
    setDatesSaveError('');
    setIsSavingDates(true);
    try {
      await onUpdateClientDates(client.id, { start_date: null, renewal_date: null });
      setDatesDraft({ start_date: '', renewal_date: '' });
      setIsEditingDates(false);
    } catch (err: any) {
      setDatesSaveError(err?.message || 'Unable to clear these dates.');
    } finally {
      setIsSavingDates(false);
    }
  };

  const handleGenerateComparison = async () => {
    if (!onGenerateComparison) return;
    if (reportGranularity === 'custom') {
      const missingCurrent = !customCurrentRange.start || !customCurrentRange.end;
      const missingPrevious = !isSinglePeriodReport && (!customPreviousRange.start || !customPreviousRange.end);
      if (missingCurrent || missingPrevious) return;
    }
    setIsGeneratingComparison(true);
    try {
      await onGenerateComparison(
        { type: 'client', clientId: client.id },
        reportMode,
        reportGranularity,
        reportGranularity === 'custom'
          ? { currentRange: customCurrentRange, previousRange: isSinglePeriodReport ? undefined : customPreviousRange }
          : undefined
      );
    } finally {
      setIsGeneratingComparison(false);
    }
  };

  // AI Summary is intentionally a fresh generation, not an "ensure" lookup: its metrics must be
  // recomputed from the current in-scope records rather than borrowing a same-period comparison
  // saved by an earlier request — same reasoning as ReportsHub.tsx's own
  // generateComparisonForSummary, just bound to this dashboard's always-fixed client scope.
  // `mode` is a parameter rather than always reading reportMode state because the Unified Report
  // button always wants a 'comparison' row regardless of which toggle is currently selected above.
  const ensureComparisonForSummary = async (mode: ReportMode): Promise<ClientComparisonRecord | null> => {
    if (!onGenerateComparison) return null;
    if (reportGranularity === 'custom') {
      const missingCurrent = !customCurrentRange.start || !customCurrentRange.end;
      const missingPrevious = mode === 'comparison' && (!customPreviousRange.start || !customPreviousRange.end);
      if (missingCurrent || missingPrevious) return null;
    }
    return onGenerateComparison(
      { type: 'client', clientId: client.id },
      mode,
      reportGranularity,
      reportGranularity === 'custom'
        ? { currentRange: customCurrentRange, previousRange: mode === 'comparison' ? customPreviousRange : undefined }
        : undefined
    );
  };

  const handleGenerateReport = async (comparison: ClientComparisonRecord) => {
    if (!onGenerateReport) return;
    setGeneratingReportForComparisonId(comparison.id);
    try {
      await onGenerateReport(comparison.id, comparison.period_current);
    } finally {
      setGeneratingReportForComparisonId(null);
    }
  };

  const handleGenerateMonthlyDraft = async () => {
    if (!onGenerateMonthlyReportDraft) return;
    setIsGeneratingDraft(true);
    try {
      await onGenerateMonthlyReportDraft(client.id);
    } finally {
      setIsGeneratingDraft(false);
    }
  };

  const amAgents = users.filter((u) => u.role === 'am_agent' && isActiveEmployee(u));
  const amTeamLeaders = users.filter((u) => u.role === 'am_team_lead' && isActiveEmployee(u));

  const handleAssignAM = async () => {
    if (!onAssignAMAgent || !selectedAMId) return;
    setIsAssigningAM(true);
    try {
      setAssignmentError('');
      await onAssignAMAgent(
        client.id,
        selectedAMId === UNASSIGN_SELECTION ? '' : selectedAMId
      );
      setSelectedAMId('');
    } catch (err: any) {
      setAssignmentError(err?.message || 'Unable to update AM Agent assignment.');
    } finally {
      setIsAssigningAM(false);
    }
  };

  const handleAssignLead = async () => {
    if (!onAssignAMTeamLead || !selectedLeadId) return;
    setIsAssigningLead(true);
    try {
      setAssignmentError('');
      await onAssignAMTeamLead(
        client.id,
        selectedLeadId === UNASSIGN_SELECTION ? '' : selectedLeadId
      );
      setSelectedLeadId('');
    } catch (err: any) {
      setAssignmentError(err?.message || 'Unable to update AM Team Leader assignment.');
    } finally {
      setIsAssigningLead(false);
    }
  };

  const handleAssignServiceAgent = async (serviceType: AssignableServiceType) => {
    const agentId = selectedServiceAgentIds[serviceType];
    if (!onAssignServiceAgent || !agentId) return;

    setAssigningServiceType(serviceType);
    try {
      setAssignmentError('');
      await onAssignServiceAgent(client.id, serviceType, agentId);
      setSelectedServiceAgentIds((prev) => ({ ...prev, [serviceType]: '' }));
    } catch (err: any) {
      setAssignmentError(err?.message || 'Unable to update service specialist assignment.');
    } finally {
      setAssigningServiceType(null);
    }
  };

  // Owner's 2026-12-08 request: clear a specialist's assignment without picking a replacement at
  // the same time.
  const handleUnassignServiceAgent = async (serviceType: AssignableServiceType) => {
    if (!onUnassignServiceAgent) return;
    setUnassigningServiceType(serviceType);
    try {
      setAssignmentError('');
      await onUnassignServiceAgent(client.id, serviceType);
    } catch (err: any) {
      setAssignmentError(err?.message || 'Unable to unassign this specialist.');
    } finally {
      setUnassigningServiceType(null);
    }
  };

  const canManageServiceAssignments =
    currentUser.role === 'executive' ||
    currentUser.role === 'head_of_technical';

  // am_team_lead/executive/head_of_technical may assign a designer to any client; am_agent only
  // for the client they are themselves the AM agent for (matches the RLS in
  // 20261217300000_graphic_design_service.sql exactly). Wider than canManageServiceAssignments
  // above — this is specifically Graphic Design's own assignment gate, not a general widening.
  const canManageGraphicDesignerAssignment =
    canAssignGraphicDesignSpecialist(currentUser.role) &&
    (currentUser.role !== 'am_agent' || client.am_agent_id === currentUser.id);

  const renderServiceAssignmentCard = ({
    serviceType,
    title,
    assignedUser,
    emptyLabel,
    departmentLabel,
    accentTextClass,
    avatarClass,
    emptyInitial,
    canManage = canManageServiceAssignments,
    showClientCounts = false,
    headerAction,
  }: {
    serviceType: AssignableServiceType;
    title: string;
    assignedUser: UserRecord | null | undefined;
    emptyLabel: string;
    departmentLabel: string;
    accentTextClass: string;
    avatarClass: string;
    emptyInitial: string;
    // Per-service override: Graphic Design's assignment control is gated more widely than the
    // other 4 services (see canManageGraphicDesignerAssignment above), so this card needs its own
    // permission check instead of always using the shared canManageServiceAssignments.
    canManage?: boolean;
    // Graphic Design only: shows each candidate's current client count next to their name, so
    // whoever is assigning can see workload at the point of deciding (see
    // graphicDesignerClientCounts above). Not used by the other 4 services — they don't have this
    // "who's free" decision problem since each client only ever needs one of them at a time within
    // their own small department roster.
    showClientCounts?: boolean;
    // Graphic Design only: the "View all designers' workload" link in the card header.
    headerAction?: React.ReactNode;
  }) => {
    if (!services.includes(serviceType)) return null;

    const assignmentConfig = SERVICE_ASSIGNMENT_CONFIG[serviceType];
    const eligibleAssignees = getEligibleServiceAssignees(users, serviceType);
    const selectedAgentId = selectedServiceAgentIds[serviceType] || '';
    const currentAssignment = clientAssignments.find((a) => a.service_type === serviceType);
    const isAssigning = assigningServiceType === serviceType;
    const isUnassigning = unassigningServiceType === serviceType;

    return (
      <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80">
        <div className="flex items-center justify-between mb-3">
          <span className={`text-xs font-semibold uppercase tracking-wider ${accentTextClass}`}>{title}</span>
          {headerAction}
        </div>
        <div className="flex items-center gap-3">
          <div className={`w-9 h-9 rounded-lg border flex items-center justify-center font-bold text-sm ${avatarClass}`}>
            {assignedUser?.name?.charAt(0) || emptyInitial}
          </div>
          <div>
            <p className="text-sm font-bold text-white">
              {assignedUser?.name || emptyLabel}
              {assignedUser?.role === assignmentConfig.teamLeadRole && ' (Team Leader)'}
            </p>
            <p className="text-xs text-stone-400">{assignedUser?.email || departmentLabel}</p>
          </div>
        </div>

        {canManage && onAssignServiceAgent && (
          <div className="mt-3 pt-3 border-t border-stone-800 flex items-center gap-2">
            <select
              value={selectedAgentId}
              onChange={(event) =>
                setSelectedServiceAgentIds((prev) => ({
                  ...prev,
                  [serviceType]: event.target.value,
                }))
              }
              className="flex-1 min-w-0 px-3 py-2 rounded-xl text-xs bg-[#100c1c] border border-purple-900/50 text-white focus:outline-none focus:border-purple-400"
            >
              <option value="" disabled>Select a specialist...</option>
              {eligibleAssignees.map((assignee) => {
                const count = showClientCounts ? graphicDesignerClientCounts.get(assignee.id) || 0 : null;
                return (
                  <option key={assignee.id} value={assignee.id}>
                    {assignee.name} ({assignee.email})
                    {assignee.role === assignmentConfig.teamLeadRole ? ' (Team Leader)' : ''}
                    {count !== null ? ` — ${count} ${count === 1 ? 'client' : 'clients'}` : ''}
                  </option>
                );
              })}
            </select>
            <button
              onClick={() => handleAssignServiceAgent(serviceType)}
              disabled={
                isAssigning ||
                !selectedAgentId ||
                selectedAgentId === currentAssignment?.agent_id
              }
              className="text-xs px-2.5 py-2 rounded bg-purple-600 hover:bg-purple-500 text-white font-bold transition-all disabled:opacity-50"
            >
              {isAssigning ? 'Assigning...' : 'Assign'}
            </button>
            {/* Owner's 2026-12-08 request: clear this assignment without picking a replacement at
                the same time — e.g. to free up this specialist's capacity first, review everyone's
                load, then assign someone new separately. */}
            {currentAssignment && onUnassignServiceAgent && (
              <button
                onClick={() => handleUnassignServiceAgent(serviceType)}
                disabled={isUnassigning}
                className="text-xs px-2.5 py-2 rounded bg-rose-950/40 hover:bg-rose-900/50 text-rose-300 font-bold transition-all disabled:opacity-50 shrink-0"
              >
                {isUnassigning ? '...' : 'Unassign'}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  // Lifecycle transition permissions
  const canManageLifecycle =
    currentUser.role === 'am_team_lead' ||
    currentUser.role === 'executive' ||
    currentUser.role === 'head_of_technical' ||
    (currentUser.role === 'am_agent' && client.am_agent_id === currentUser.id);

  const handleTransition = async (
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
    if (!onUpdateClientStatus) return;
    setIsUpdatingStatus(true);
    try {
      await onUpdateClientStatus(client.id, newStatus, options);
      if (newStatus === 'closed') {
        setShowChurnConfirm(false);
        setChurnReasonInput('');
        setChurnDateInput(getLocalCalendarDate());
        setChurnValidationError('');
      }
      if (newStatus === 'paused') {
        setShowHoldConfirm(false);
        setHoldStartInput(getLocalCalendarDate());
        setHoldEndInput('');
        setHoldNoteInput('');
        setHoldValidationError('');
      }
    } catch (error) {
      console.error('Client lifecycle transition failed:', error);
      if (newStatus === 'closed') {
        setChurnValidationError('Unable to close this client. Please try again.');
      }
      if (newStatus === 'paused') {
        setHoldValidationError('Unable to place this client on Hold. Please try again.');
      }
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleConfirmClosure = async () => {
    const stopDate = churnDateInput.trim();
    const today = getLocalCalendarDate();
    const startDate = client.start_date?.slice(0, 10);

    if (!stopDate) {
      setChurnValidationError('Stop / Loss Date is required.');
      return;
    }
    if (stopDate > today) {
      setChurnValidationError('Stop / Loss Date cannot be in the future.');
      return;
    }
    if (startDate && stopDate < startDate) {
      setChurnValidationError('Stop / Loss Date cannot be earlier than the Start Date.');
      return;
    }

    setChurnValidationError('');
    await handleTransition('closed', {
      churn_reason: churnReasonInput.trim(),
      churned_at: stopDate,
    });
  };

  const handleConfirmHold = async () => {
    const startDate = holdStartInput.trim();
    const endDate = holdEndInput.trim();

    if (!startDate) {
      setHoldValidationError('Hold Start Date is required.');
      return;
    }
    if (!endDate) {
      setHoldValidationError('Expected Hold End Date is required.');
      return;
    }
    if (endDate < startDate) {
      setHoldValidationError('Expected Hold End Date cannot be earlier than the Hold Start Date.');
      return;
    }

    setHoldValidationError('');
    await handleTransition('paused', {
      hold_started_on: startDate,
      hold_expected_end_on: endDate,
      hold_note: holdNoteInput.trim(),
    });
  };

  const handleConfirmReopen = async () => {
    if (!onReopenClient) return;

    const reopenDate = reopenDateInput.trim();
    const today = getLocalCalendarDate();
    const closedOn = client.churned_at?.slice(0, 10);
    const originalStartDate = client.start_date?.slice(0, 10);

    if (!reopenDate) {
      setReopenValidationError('Reopen Date is required.');
      return;
    }
    if (reopenDate > today) {
      setReopenValidationError('Reopen Date cannot be in the future.');
      return;
    }
    if (closedOn && reopenDate < closedOn) {
      setReopenValidationError('Reopen Date cannot be earlier than the Stop Date.');
      return;
    }
    if (!closedOn && originalStartDate && reopenDate < originalStartDate) {
      setReopenValidationError('Reopen Date cannot be earlier than the original Start Date.');
      return;
    }

    setReopenValidationError('');
    setIsUpdatingStatus(true);
    try {
      await onReopenClient(client.id, reopenDate);
      setShowReopenConfirm(false);
      setReopenDateInput(getLocalCalendarDate());
    } catch (error) {
      console.error('Client reopen failed:', error);
      setReopenValidationError('Unable to reopen this client. Please try again.');
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  // Opens the inline date-collection mini-form (see isConfirmingRenewal above) instead of
  // confirming immediately. Deliberately opens blank — there is no +1-year (or any other)
  // default pre-filled, since the renewal period can genuinely differ each time and silently
  // assuming one year was the exact problem this flow replaced. The user must pick a date
  // themselves before Confirm becomes usable.
  const handleStartConfirmRenewal = () => {
    if (!onConfirmClientRenewal) return;
    if (!client.renewal_date) {
      setShowRenewalDateMissingMessage(true);
      return;
    }
    setShowRenewalDateMissingMessage(false);
    setNewRenewalDateDraft('');
    setIsConfirmingRenewal(true);
  };

  const handleConfirmRenewal = async () => {
    if (!onConfirmClientRenewal || !client.renewal_date) return;
    if (!newRenewalDateDraft) {
      setRenewalConfirmError('Enter the new renewal date before confirming.');
      return;
    }
    if (newRenewalDateDraft <= client.renewal_date) {
      setRenewalConfirmError('The new renewal date must be after the current renewal date.');
      return;
    }

    setRenewalConfirmError('');
    setIsUpdatingStatus(true);
    try {
      await onConfirmClientRenewal(client.id, newRenewalDateDraft);
      setIsConfirmingRenewal(false);
    } catch (error) {
      console.error('Client renewal confirmation failed:', error);
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const isRenewalApproaching =
    client.status === 'active' &&
    !!client.renewal_date &&
    (() => {
      const daysUntil = (new Date(client.renewal_date).getTime() - Date.now()) / (1000 * 60 * 60 * 24);
      return daysUntil <= 30 && daysUntil >= -365;
    })();

  const stopDate = client.churned_at?.slice(0, 10) || null;
  const relationshipDuration = formatClientLifecycleDuration(client, lifecyclePeriods, getLocalCalendarDate());

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-md animate-fadeIn">
      <div
        className="w-full max-w-6xl h-[92vh] max-h-[950px] rounded-2xl flex flex-col overflow-hidden shadow-2xl border relative"
        style={{
          background: 'var(--gradient-card)',
          borderColor: 'var(--border-strong)',
        }}
      >
        {/* TOP BAR */}
        <div className="p-5 border-b border-purple-900/40 bg-purple-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3.5">
            <div
              className="w-12 h-12 rounded-xl flex items-center justify-center font-bold text-lg text-white shadow-lg shrink-0"
              style={{ background: 'var(--gradient-badge)', border: '1px solid var(--border-medium)' }}
            >
              <Building2 className="w-6 h-6 text-purple-300" />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-xl font-bold text-white">{client.name}</h2>
                <span
                  className="px-2.5 py-0.5 rounded-full text-xs font-semibold uppercase tracking-wider"
                  style={{
                    background: (CLIENT_STATUS_META[client.status] || CLIENT_STATUS_META.onboarding).bg,
                    color: (CLIENT_STATUS_META[client.status] || CLIENT_STATUS_META.onboarding).color,
                    border: `1px solid ${(CLIENT_STATUS_META[client.status] || CLIENT_STATUS_META.onboarding).border}`,
                  }}
                >
                  {(CLIENT_STATUS_META[client.status] || CLIENT_STATUS_META.onboarding).label}
                </span>
                <span className="text-xs text-stone-400 font-mono">ID: {client.id}</span>
              </div>
              <div className="flex items-center gap-4 text-xs text-stone-300 mt-1 flex-wrap">
                <span>Industry: <strong className="text-white">{client.industry || 'General Business'}</strong></span>
                {client.phone_number && canAccessClientSensitiveInfo(currentUser.role) && (
                  <span>Phone: <strong className="text-white">{client.phone_number}</strong></span>
                )}
                {showContractValue && (
                  <span>Contract: <strong className="text-emerald-400 font-mono">{client.contract_value ? `${client.contract_value.toLocaleString()} SAR/mo` : 'Custom'}</strong></span>
                )}
                <span>Start Date: <strong className="text-stone-200">{client.start_date || 'Immediate'}</strong></span>
                <span>Renewal Date: <strong className="text-stone-200">{client.renewal_date || 'Not set'}</strong></span>
              </div>
            </div>
          </div>

          {canEditThisClient && onUpdateClientDetails && (
            <button
              onClick={() => setIsEditClientModalOpen(true)}
              className="p-2 rounded-xl bg-purple-900/30 hover:bg-purple-900/60 text-purple-300 hover:text-white transition-colors self-end sm:self-center"
              title="Edit Client"
            >
              <Edit2 className="w-5 h-5" />
            </button>
          )}
          {canManageEmployeesOrClients(currentUser.role) && onDeleteClient && (
            <button
              onClick={handleOpenDeleteCheck}
              disabled={isCheckingDeleteBlockers}
              className="p-2 rounded-xl bg-red-950/30 hover:bg-red-900/50 text-red-400 hover:text-red-300 transition-colors self-end sm:self-center disabled:opacity-50"
              title="Delete Client"
            >
              <Trash2 className="w-5 h-5" />
            </button>
          )}
          {canShowMergeClients && (
            <button
              onClick={() => setIsMergeModalOpen(true)}
              className="p-2 rounded-xl bg-purple-900/30 hover:bg-purple-900/60 text-purple-300 hover:text-white transition-colors self-end sm:self-center"
              title="Merge this client into another"
            >
              <Merge className="w-5 h-5" />
            </button>
          )}
          <button
            onClick={onClose}
            className="p-2 rounded-xl bg-purple-900/30 hover:bg-purple-900/60 text-stone-400 hover:text-white transition-colors self-end sm:self-center"
            title="Close Dashboard"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* NAVIGATION TABS */}
        <div className="px-6 border-b border-purple-900/30 bg-[#120d1f]/90 flex items-center gap-2 overflow-x-auto shrink-0 py-2">
          <button
            onClick={() => setActiveTab('overview')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'overview'
                ? 'bg-purple-600 text-white shadow'
                : 'text-stone-400 hover:text-stone-200 hover:bg-purple-950/30'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>Overview & Contract</span>
          </button>

          <button
            onClick={() => setActiveTab('team')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'team'
                ? 'bg-purple-600 text-white shadow'
                : 'text-stone-400 hover:text-stone-200 hover:bg-purple-950/30'
            }`}
          >
            <UserCheck className="w-3.5 h-3.5" />
            <span>Assigned Team</span>
          </button>

          <button
            onClick={() => setActiveTab('briefs')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'briefs'
                ? 'bg-purple-600 text-white shadow'
                : 'text-stone-400 hover:text-stone-200 hover:bg-purple-950/30'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Service Briefs{hasBriefViewAccess && isAMAgentAssigned ? ` (${clientBriefs.length})` : ''}</span>
          </button>

          {hasCampaignViewAccess && (
            <button
              onClick={() => setActiveTab('campaigns')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'campaigns'
                  ? 'bg-purple-600 text-white shadow'
                  : 'text-stone-400 hover:text-stone-200 hover:bg-purple-950/30'
              }`}
            >
              <Target className="w-3.5 h-3.5" />
              <span>Campaigns & Performance ({clientCampaigns.length})</span>
            </button>
          )}

          {canViewTasksAndLogs && (
          <button
            onClick={() => setActiveTab('tasks')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'tasks'
                ? 'bg-purple-600 text-white shadow'
                : 'text-stone-400 hover:text-stone-200 hover:bg-purple-950/30'
            }`}
          >
            <CheckSquare className="w-3.5 h-3.5" />
            <span>Tasks & Deliverables ({clientTasks.length})</span>
          </button>
          )}

          {canViewTasksAndLogs && (
          <button
            onClick={() => setActiveTab('logs')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'logs'
                ? 'bg-purple-600 text-white shadow'
                : 'text-stone-400 hover:text-stone-200 hover:bg-purple-950/30'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Activity Logs ({clientLogs.length})</span>
          </button>
          )}

          {hasReportsAccess && (
            <button
              onClick={() => setActiveTab('team_activity')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'team_activity'
                  ? 'bg-purple-600 text-white shadow'
                  : 'text-stone-400 hover:text-stone-200 hover:bg-purple-950/30'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Team Activity ({clientTasks.length})</span>
            </button>
          )}

          {hasComparisonAccess && (
            <button
              onClick={() => setActiveTab('reports')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'reports'
                  ? 'bg-purple-600 text-white shadow'
                  : 'text-stone-400 hover:text-stone-200 hover:bg-purple-950/30'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Reports & Comparisons ({clientComparisonsForClient.length})</span>
            </button>
          )}

          {hasReportsAccess && (
            <button
              onClick={() => setActiveTab('meetings')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'meetings'
                  ? 'bg-purple-600 text-white shadow'
                  : 'text-stone-400 hover:text-stone-200 hover:bg-purple-950/30'
              }`}
            >
              <Video className="w-3.5 h-3.5" />
              <span>Meetings ({clientMeetingsForClient.length})</span>
            </button>
          )}

          {hasReportsAccess && (
            <button
              onClick={() => setActiveTab('integrations')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'integrations'
                  ? 'bg-purple-600 text-white shadow'
                  : 'text-stone-400 hover:text-stone-200 hover:bg-purple-950/30'
              }`}
            >
              <Plug className="w-3.5 h-3.5" />
              <span>Integrations</span>
            </button>
          )}
        </div>

        {/* TAB CONTENTS */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6 custom-scrollbar">
          {/* 1. OVERVIEW & CONTRACT */}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              {/* Contract Card */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80">
                  <span className="text-xs text-stone-400 block mb-2">Contracted Services</span>
                  <div className="flex flex-wrap gap-1.5">
                    {displayServices.map((s) => (
                      <span
                        key={s}
                        className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider"
                        style={{
                          background: SERVICE_BADGE_COLORS[s]?.bg ?? 'rgba(236, 72, 153, 0.2)',
                          color: SERVICE_BADGE_COLORS[s]?.text ?? '#f472b6',
                        }}
                      >
                        {SERVICE_LABELS[s]}
                      </span>
                    ))}
                    {customServices.map((s) => (
                      <span
                        key={s}
                        className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider"
                        style={{ background: 'rgba(148, 163, 184, 0.2)', color: '#cbd5e1' }}
                        title="Custom service (free text)"
                      >
                        {s}
                      </span>
                    ))}
                  </div>

                  {/* Upsell (Client Renewals, 2026-11-18): add one extra service to this client's
                      package right now — once added it becomes a normal part of the package
                      above, not a separate tracked thing. */}
                  {canEditThisClient && onUpdateClientDetails && (
                    <div className="mt-3 pt-3 border-t border-purple-900/20 flex items-center gap-2">
                      <select
                        value={upsellSelection}
                        onChange={(e) => {
                          setUpsellSelection(e.target.value as ServiceType | '');
                          setUpsellError('');
                        }}
                        className="flex-1 px-2 py-1.5 rounded-lg text-xs bg-stone-900/60 border border-stone-700/50 text-stone-200"
                      >
                        <option value="">Upsell — add a service...</option>
                        {CLIENT_SERVICE_OPTIONS.filter(
                          (opt) => opt.value !== 'comprehensive' && !services.includes(opt.value as ServiceType)
                        ).map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <button
                        onClick={handleAddUpsellService}
                        disabled={!upsellSelection || isSavingUpsell}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold text-emerald-200 bg-emerald-900/40 hover:bg-emerald-800/60 disabled:opacity-50 transition-all"
                      >
                        {isSavingUpsell ? '...' : 'Add'}
                      </button>
                    </div>
                  )}
                  {upsellError && <p className="text-[11px] text-rose-400 mt-1.5">{upsellError}</p>}
                </div>

                {showContractValue && (
                  <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80">
                    <span className="text-xs text-stone-400 block mb-1">Monthly Investment</span>
                    <p className="text-2xl font-bold text-emerald-400 font-mono">
                      {client.contract_value ? `${client.contract_value.toLocaleString()} SAR` : 'N/A'}
                    </p>
                    <span className="text-[11px] text-stone-400 mt-1 block">Retainer service fee per cycle</span>
                  </div>
                )}

                <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80">
                  <span className="text-xs text-stone-400 block mb-1">Onboarding Progress</span>
                  <div className="flex items-center gap-2 mt-1">
                    <div className="flex-1 bg-stone-800 rounded-full h-2 overflow-hidden">
                      <div
                        className="bg-purple-500 h-full rounded-full transition-all"
                        style={{
                          width: `${
                            services.length > 0
                              ? Math.round(
                                  (services.filter((s) =>
                                    clientBriefs.some((b) => b.service_type === s)
                                  ).length /
                                    services.length) *
                                    100
                                )
                              : 100
                          }%`,
                        }}
                      />
                    </div>
                    <span className="text-xs font-bold text-purple-300 font-mono">
                      {services.filter((s) => clientBriefs.some((b) => b.service_type === s)).length}/
                      {services.length} Briefs
                    </span>
                  </div>
                  <span className="text-[11px] text-stone-400 mt-1 block">
                    {client.am_agent_id ? 'Account Manager Assigned' : 'Awaiting AM Assignment'}
                  </span>
                </div>
              </div>

              {/* Signed Contract (Module 12 Phase 6) — now optional at registration, so this is
                  the primary way it gets attached for most clients, not just a rare edit. Upload
                  AND delete rights both match view rights exactly (showContractValue) — not
                  limited to whoever originally registered/uploaded it: any currently-responsible
                  person (AM Team Lead, the specific AM Agent now assigned, leadership, or Sales
                  for their own client) can add, replace, or remove it. */}
              {showContractValue && onUploadClientContract && onDeleteClientContract && (
                <ClientContractsPanel
                  clientId={client.id}
                  contracts={clientContracts}
                  users={users}
                  canUpload={showContractValue}
                  onUpload={onUploadClientContract}
                  onDelete={onDeleteClientContract}
                />
              )}

              {/* Payment Tracking (Module 12 Phase 7) — AM/leadership only, never Sales */}
              {canSeePaymentTracking && (
                <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <DollarSign className="w-4 h-4 text-purple-400" />
                      <span>Payment Tracking</span>
                    </h3>
                    {canEditPaymentTracking && onUpdatePaymentTracking && !isEditingPaymentTracking && (
                      <button
                        onClick={() => setIsEditingPaymentTracking(true)}
                        className="text-[11px] font-bold text-purple-300 hover:text-white flex items-center gap-1"
                      >
                        <Edit2 className="w-3 h-3" />
                        <span>Edit</span>
                      </button>
                    )}
                  </div>

                  {isEditingPaymentTracking ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <label className="text-[11px] text-stone-400 space-y-1 block">
                          <span>Due Value (SAR)</span>
                          <input
                            type="number"
                            value={paymentTrackingDraft.due_value}
                            onChange={(e) =>
                              setPaymentTrackingDraft((prev) => ({ ...prev, due_value: e.target.value }))
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[#100c1c] border border-purple-900/40 text-white focus:outline-none"
                          />
                        </label>
                        <label className="text-[11px] text-stone-400 space-y-1 block">
                          <span>Remaining Value (SAR)</span>
                          <input
                            type="number"
                            value={paymentTrackingDraft.remaining_value}
                            onChange={(e) =>
                              setPaymentTrackingDraft((prev) => ({ ...prev, remaining_value: e.target.value }))
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[#100c1c] border border-purple-900/40 text-white focus:outline-none"
                          />
                        </label>
                        <label className="text-[11px] text-stone-400 space-y-1 block">
                          <span>Contract Duration (months)</span>
                          <input
                            type="number"
                            value={paymentTrackingDraft.contract_duration_months}
                            onChange={(e) =>
                              setPaymentTrackingDraft((prev) => ({
                                ...prev,
                                contract_duration_months: e.target.value,
                              }))
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[#100c1c] border border-purple-900/40 text-white focus:outline-none"
                          />
                        </label>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={handleSavePaymentTracking}
                          disabled={isSavingPaymentTracking}
                          className="px-3 py-1.5 rounded-lg text-[11px] font-bold text-white bg-purple-600 hover:bg-purple-500 disabled:opacity-50"
                        >
                          {isSavingPaymentTracking ? 'Saving...' : 'Save'}
                        </button>
                        <button
                          onClick={() => {
                            setIsEditingPaymentTracking(false);
                            setPaymentTrackingDraft({
                              due_value: client.due_value != null ? String(client.due_value) : '',
                              remaining_value: client.remaining_value != null ? String(client.remaining_value) : '',
                              contract_duration_months:
                                client.contract_duration_months != null ? String(client.contract_duration_months) : '',
                            });
                          }}
                          className="px-3 py-1.5 rounded-lg text-[11px] font-bold text-stone-300 bg-stone-800 hover:bg-stone-700"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <span className="text-[11px] text-stone-400 block">Due Value</span>
                        <p className="text-sm font-bold text-white font-mono">
                          {client.due_value != null ? `${client.due_value.toLocaleString()} SAR` : 'Not set'}
                        </p>
                      </div>
                      <div>
                        <span className="text-[11px] text-stone-400 block">Remaining Value</span>
                        <p className="text-sm font-bold text-white font-mono">
                          {client.remaining_value != null ? `${client.remaining_value.toLocaleString()} SAR` : 'Not set'}
                        </p>
                        <span
                          className="inline-block mt-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider"
                          style={
                            !client.remaining_value
                              ? { background: 'var(--payment-paid-tint)', color: 'var(--payment-paid-ink)' }
                              : { background: 'var(--payment-pending-tint)', color: 'var(--payment-pending-ink)' }
                          }
                        >
                          {!client.remaining_value ? 'Fully Paid' : 'Pending Payment'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-stone-400 block">Contract Duration</span>
                        <p className="text-sm font-bold text-white font-mono">
                          {client.contract_duration_months != null ? `${client.contract_duration_months} months` : 'Not set'}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Client Dates (start_date/renewal_date) — editable by canEditClient
                  (lib/permissions.ts), independent of canManageLifecycle/status transitions.
                  Visible to everyone who can see this screen at all (both columns are already in
                  NON_SENSITIVE_CLIENT_COLUMNS and shown in the top bar); only the Edit control and
                  inputs are gated. */}
              <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-purple-400" />
                    <span>Client Dates</span>
                    {(!client.start_date || !client.renewal_date) && (
                      <span
                        className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider"
                        style={{ background: 'rgba(245, 158, 11, 0.15)', color: '#fbbf24' }}
                      >
                        Missing Dates
                      </span>
                    )}
                  </h3>
                  {canEditThisClient && onUpdateClientDates && !isEditingDates && (
                    <button
                      onClick={() => {
                        setDatesDraft({ start_date: client.start_date || '', renewal_date: client.renewal_date || '' });
                        setDatesSaveError('');
                        setShowRenewalDateMissingMessage(false);
                        setIsEditingDates(true);
                      }}
                      className="text-[11px] font-bold text-purple-300 hover:text-white flex items-center gap-1"
                    >
                      <Edit2 className="w-3 h-3" />
                      <span>Edit</span>
                    </button>
                  )}
                </div>

                {isEditingDates ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="text-[11px] text-stone-400 space-y-1 block">
                        <span>Start Date</span>
                        <input
                          type="date"
                          value={datesDraft.start_date}
                          onChange={(e) => setDatesDraft((prev) => ({ ...prev, start_date: e.target.value }))}
                          className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[#100c1c] border border-purple-900/40 text-white focus:outline-none"
                        />
                      </label>
                      <label className="text-[11px] text-stone-400 space-y-1 block">
                        <span>Renewal Date</span>
                        <input
                          type="date"
                          value={datesDraft.renewal_date}
                          onChange={(e) => setDatesDraft((prev) => ({ ...prev, renewal_date: e.target.value }))}
                          className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[#100c1c] border border-purple-900/40 text-white focus:outline-none"
                        />
                      </label>
                    </div>
                    {datesSaveError && <p className="text-[11px] text-red-400">{datesSaveError}</p>}
                    <div className="flex items-center gap-2">
                      <button
                        onClick={handleSaveDates}
                        disabled={isSavingDates}
                        className="px-3 py-1.5 rounded-lg text-[11px] font-bold text-white bg-purple-600 hover:bg-purple-500 disabled:opacity-50"
                      >
                        {isSavingDates ? 'Saving...' : 'Save'}
                      </button>
                      <button
                        onClick={handleClearDates}
                        disabled={isSavingDates}
                        className="px-3 py-1.5 rounded-lg text-[11px] font-bold text-amber-200 bg-amber-900/30 hover:bg-amber-800/50 disabled:opacity-50"
                      >
                        Clear
                      </button>
                      <button
                        onClick={() => {
                          setIsEditingDates(false);
                          setDatesSaveError('');
                          setDatesDraft({ start_date: client.start_date || '', renewal_date: client.renewal_date || '' });
                        }}
                        className="px-3 py-1.5 rounded-lg text-[11px] font-bold text-stone-300 bg-stone-800 hover:bg-stone-700"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <span className="text-[11px] text-stone-400 block">Start Date</span>
                      <p className="text-sm font-bold text-white font-mono">{client.start_date || 'Not set'}</p>
                    </div>
                    <div>
                      <span className="text-[11px] text-stone-400 block">Renewal Date</span>
                      <p className="text-sm font-bold text-white font-mono">{client.renewal_date || 'Not set'}</p>
                    </div>
                  </div>
                )}

                {/* Renewal History (2026-11-16) — every renewal that was ever confirmed via
                    Confirm Renewal, in order, each with the target date that was reached and the
                    date it was actually confirmed. Onboarding (Start Date above) is the period
                    before Renewal #1; the client's current Renewal Date above is the period after
                    the last row here. Read-only — rows are written only by confirm_client_renewal
                    and are never edited or deleted from the UI. */}
                {renewalEvents.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-stone-700/40">
                    <span className="text-[11px] text-stone-400 block mb-2">Renewal History</span>
                    <div className="space-y-1.5">
                      {renewalEvents.map((event) => (
                        <div
                          key={event.id}
                          className="flex items-center justify-between gap-3 text-xs bg-black/20 rounded-lg px-2.5 py-1.5"
                        >
                          <span className="text-stone-300 font-semibold">Renewal #{event.renewal_sequence}</span>
                          <span className="text-stone-400 font-mono">
                            Target {event.completed_target_date} · Confirmed {event.actual_renewal_date}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Sales Brief (Module 16; named `sales_brief`, was `notes`) — collected at
                  registration. Reuses showContractValue exactly: the final rule is identical to
                  contract_value/the Signed Contract file — Executive/Head of Technical/AM Team
                  Lead/the specific responsible AM Agent, PLUS Sales for their own registered
                  clients only (sales_owner_id === them). */}
              {client.sales_brief && showContractValue && (
                <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80 space-y-2">
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <StickyNote className="w-4 h-4 text-purple-400" />
                    <span>Sales Brief</span>
                  </h3>
                  <p className="text-xs text-stone-200 whitespace-pre-wrap">{client.sales_brief}</p>
                </div>
              )}

              {/* Client Lifecycle */}
              <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <Layers className="w-4 h-4 text-purple-400" />
                    <span>Client Lifecycle</span>
                  </h3>
                  <span
                    className="px-2.5 py-0.5 rounded-full text-xs font-semibold uppercase tracking-wider"
                    style={{
                      background: (CLIENT_STATUS_META[client.status] || CLIENT_STATUS_META.onboarding).bg,
                      color: (CLIENT_STATUS_META[client.status] || CLIENT_STATUS_META.onboarding).color,
                      border: `1px solid ${(CLIENT_STATUS_META[client.status] || CLIENT_STATUS_META.onboarding).border}`,
                    }}
                  >
                    {(CLIENT_STATUS_META[client.status] || CLIENT_STATUS_META.onboarding).label}
                  </span>
                </div>

                {client.status === 'closed' && (
                  <div className="p-3 rounded-lg bg-red-950/30 border border-red-800/40 text-xs text-red-300 space-y-2">
                    <div>
                      <strong className="block mb-0.5">Stop Date</strong>
                      <span>{stopDate || 'Unknown'}</span>
                    </div>
                    <div>
                      <strong className="block mb-0.5">Closure Reason</strong>
                      {isEditingChurnReason ? (
                        <div className="space-y-1.5">
                          <textarea
                            value={churnReasonEditDraft}
                            onChange={(e) => setChurnReasonEditDraft(e.target.value)}
                            placeholder="e.g. Budget cuts, switched to in-house team..."
                            rows={2}
                            className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-black/30 border border-red-900/40 text-white outline-none focus:border-red-400"
                          />
                          {churnReasonEditError && <p className="text-xs text-red-300">{churnReasonEditError}</p>}
                          <div className="flex items-center justify-end gap-2">
                            <button
                              onClick={() => {
                                setIsEditingChurnReason(false);
                                setChurnReasonEditError('');
                              }}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-medium text-stone-300 bg-stone-800/40 hover:bg-stone-800/70 border border-stone-700/40"
                            >
                              Cancel
                            </button>
                            <button
                              onClick={async () => {
                                const trimmed = churnReasonEditDraft.trim();
                                if (!trimmed) {
                                  setChurnReasonEditError('Closure reason cannot be blank.');
                                  return;
                                }
                                setChurnReasonEditError('');
                                setIsSavingChurnReason(true);
                                try {
                                  await onUpdateClientDetails(client.id, { churn_reason: trimmed });
                                  setIsEditingChurnReason(false);
                                } catch (err) {
                                  setChurnReasonEditError(
                                    err instanceof Error ? err.message : 'Could not save this reason.'
                                  );
                                } finally {
                                  setIsSavingChurnReason(false);
                                }
                              }}
                              disabled={isSavingChurnReason}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-white bg-red-700 hover:bg-red-600 disabled:opacity-50"
                            >
                              {isSavingChurnReason ? '...' : 'Save'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-2">
                          <span>{client.churn_reason || 'No reason recorded.'}</span>
                          {canManageLifecycle && onUpdateClientDetails && (
                            <button
                              onClick={() => {
                                setChurnReasonEditDraft(client.churn_reason || '');
                                setChurnReasonEditError('');
                                setIsEditingChurnReason(true);
                              }}
                              title="Add or edit the closure reason"
                              className="shrink-0 text-stone-400 hover:text-red-300"
                            >
                              <Edit2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <div>
                      <strong className="block mb-0.5">Worked with KMS</strong>
                      <span>{relationshipDuration}</span>
                    </div>
                  </div>
                )}

                {client.status !== 'closed' && (
                  <div className="p-3 rounded-lg bg-emerald-950/20 border border-emerald-800/40 text-xs text-emerald-200">
                    <strong className="block mb-0.5">Worked with KMS</strong>
                    <span>{relationshipDuration}</span>
                  </div>
                )}

                {client.status === 'paused' && (
                  <div className="p-3 rounded-lg bg-stone-900/40 border border-stone-600/40 text-xs text-lilac space-y-1">
                    <strong className="block mb-0.5">On Hold</strong>
                    <span className="block">
                      {client.hold_started_on ? client.hold_started_on.slice(0, 10) : 'Start date not recorded'}
                      {' → '}
                      {client.hold_expected_end_on ? client.hold_expected_end_on.slice(0, 10) : 'expected end not recorded'}
                    </span>
                    {client.hold_note && <span className="block text-stone-300">{client.hold_note}</span>}
                  </div>
                )}

                {client.status === 'closed' && canManageLifecycle && onReopenClient && !showReopenConfirm && (
                  <button
                    onClick={() => {
                      setReopenDateInput(getLocalCalendarDate());
                      setReopenValidationError('');
                      setShowReopenConfirm(true);
                    }}
                    disabled={isUpdatingStatus}
                    className="w-fit px-3 py-1.5 rounded-lg text-xs font-bold text-emerald-200 bg-emerald-900/40 hover:bg-emerald-800/60 hover:text-white border border-emerald-700/40 transition-all disabled:opacity-50"
                  >
                    Reopen Client
                  </button>
                )}

                {client.status === 'closed' && canManageLifecycle && onReopenClient && showReopenConfirm && (
                  <div className="p-3 rounded-lg bg-emerald-950/20 border border-emerald-800/40 space-y-2">
                    <p className="text-xs text-emerald-200">
                      Reopening creates a new active lifecycle period and keeps the previous closure in history.
                    </p>
                    <label className="block text-xs font-semibold text-emerald-300">
                      Reopen Date <span className="text-emerald-400">*</span>
                    </label>
                    <input
                      type="date"
                      value={reopenDateInput}
                      min={stopDate || client.start_date?.slice(0, 10) || undefined}
                      max={getLocalCalendarDate()}
                      onChange={(event) => {
                        setReopenDateInput(event.target.value);
                        setReopenValidationError('');
                      }}
                      className="w-full px-3 py-2 rounded-lg text-xs bg-black/30 border border-emerald-900/40 text-white outline-none focus:border-emerald-400"
                    />
                    {reopenValidationError && (
                      <p className="text-xs text-red-300" role="alert">
                        {reopenValidationError}
                      </p>
                    )}
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => {
                          setShowReopenConfirm(false);
                          setReopenDateInput(getLocalCalendarDate());
                          setReopenValidationError('');
                        }}
                        disabled={isUpdatingStatus}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium text-stone-300 bg-stone-800/40 hover:bg-stone-800/70 border border-stone-700/40 transition-all disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={handleConfirmReopen}
                        disabled={isUpdatingStatus || !reopenDateInput.trim()}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 transition-all"
                      >
                        Confirm Reopen
                      </button>
                    </div>
                  </div>
                )}

                {isRenewalApproaching && (
                  <div className="p-3 rounded-lg bg-amber-950/30 border border-amber-800/40 text-xs text-amber-300 flex items-center gap-2">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Renewal date ({client.renewal_date}) is approaching. Confirm to move this client into the
                      Renewal stage.
                    </span>
                  </div>
                )}

                {client.status !== 'closed' && !showChurnConfirm && !showHoldConfirm && (
                  <div className="flex items-center gap-2 flex-wrap">
                    {client.status === 'onboarding' && canManageLifecycle && onUpdateClientStatus && (
                      <button
                        onClick={() => handleTransition('active')}
                        disabled={isUpdatingStatus}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold text-emerald-200 bg-emerald-900/40 hover:bg-emerald-800/60 hover:text-white border border-emerald-700/40 transition-all"
                      >
                        Mark as Active
                      </button>
                    )}

                    {client.status === 'active' && canManageLifecycle && onUpdateClientStatus && (
                      <button
                        onClick={() => handleTransition('renewal')}
                        disabled={isUpdatingStatus}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold text-amber-200 bg-amber-900/40 hover:bg-amber-800/60 hover:text-white border border-amber-700/40 transition-all"
                      >
                        Move to Renewal
                      </button>
                    )}

                    {client.status === 'active' && canManageLifecycle && onUpdateClientStatus && (
                      <button
                        onClick={() => {
                          setHoldStartInput(getLocalCalendarDate());
                          setHoldEndInput('');
                          setHoldNoteInput('');
                          setHoldValidationError('');
                          setShowHoldConfirm(true);
                        }}
                        disabled={isUpdatingStatus}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold text-lilac bg-stone-800/60 hover:bg-stone-700/60 hover:text-white border border-stone-600/40 transition-all"
                      >
                        Place on Hold…
                      </button>
                    )}

                    {client.status === 'paused' && canManageLifecycle && onUpdateClientStatus && (
                      <button
                        onClick={() => handleTransition('active')}
                        disabled={isUpdatingStatus}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold text-emerald-200 bg-emerald-900/40 hover:bg-emerald-800/60 hover:text-white border border-emerald-700/40 transition-all"
                      >
                        Resume Client
                      </button>
                    )}

                    {client.status === 'renewal' && canManageLifecycle && onConfirmClientRenewal && !isConfirmingRenewal && (
                      <button
                        onClick={handleStartConfirmRenewal}
                        disabled={isUpdatingStatus}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold text-emerald-200 bg-emerald-900/40 hover:bg-emerald-800/60 hover:text-white border border-emerald-700/40 transition-all"
                      >
                        Confirm Renewal
                      </button>
                    )}
                    {showRenewalDateMissingMessage && (
                      <p className="text-[11px] text-amber-400 w-full">
                        This client has no renewal date set. Set one in Client Dates above before confirming renewal.
                      </p>
                    )}

                    {/* Inline new-renewal-date mini-form (2026-11-16) — opens blank, no default
                        date pre-filled. The new renewal period must always be entered by hand;
                        there is no implicit +1-year assumption. */}
                    {client.status === 'renewal' && canManageLifecycle && onConfirmClientRenewal && isConfirmingRenewal && (
                      <div className="w-full p-3 rounded-xl border border-emerald-700/40 bg-emerald-950/20 space-y-2">
                        <label className="text-[11px] text-stone-300 space-y-1 block">
                          <span className="font-bold">New Renewal Date</span>
                          <input
                            type="date"
                            value={newRenewalDateDraft}
                            onChange={(e) => setNewRenewalDateDraft(e.target.value)}
                            min={client.renewal_date || undefined}
                            className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[#100c1c] border border-emerald-700/40 text-white focus:outline-none"
                          />
                        </label>
                        <p className="text-[10px] text-stone-500">
                          Enter the new agreed renewal date (the period can differ each time — e.g. 6 months or 2 years, not necessarily one year).
                        </p>
                        {renewalConfirmError && (
                          <p className="text-[11px] text-red-400">{renewalConfirmError}</p>
                        )}
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            onClick={handleConfirmRenewal}
                            disabled={isUpdatingStatus || !newRenewalDateDraft}
                            className="px-3 py-1.5 rounded-lg text-xs font-bold text-emerald-200 bg-emerald-900/40 hover:bg-emerald-800/60 hover:text-white border border-emerald-700/40 transition-all disabled:opacity-50"
                          >
                            Confirm
                          </button>
                          <button
                            onClick={() => {
                              setIsConfirmingRenewal(false);
                              setRenewalConfirmError('');
                            }}
                            disabled={isUpdatingStatus}
                            className="px-3 py-1.5 rounded-lg text-xs font-bold text-stone-300 bg-stone-800/60 hover:bg-stone-700/60 hover:text-white border border-stone-600/40 transition-all"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {(client.status === 'onboarding' ||
                      client.status === 'active' ||
                      client.status === 'renewal' ||
                      client.status === 'paused') &&
                      canManageLifecycle &&
                      onUpdateClientStatus && (
                        <button
                          onClick={() => {
                            setChurnDateInput(getLocalCalendarDate());
                            setChurnValidationError('');
                            setShowChurnConfirm(true);
                          }}
                          disabled={isUpdatingStatus}
                          className="px-3 py-1.5 rounded-lg text-xs font-bold text-red-300 bg-red-950/30 hover:bg-red-900/50 hover:text-white border border-red-800/40 transition-all"
                        >
                          Mark as Closed
                        </button>
                      )}
                  </div>
                )}

                {showChurnConfirm && (
                  <div className="p-3 rounded-lg bg-red-950/20 border border-red-800/40 space-y-2">
                    <label className="block text-xs font-semibold text-red-300">
                      Closure Reason <span className="text-red-400">*</span> (required)
                    </label>
                    <textarea
                      value={churnReasonInput}
                      onChange={(e) => setChurnReasonInput(e.target.value)}
                      placeholder="e.g. Budget cuts, switched to in-house team..."
                      rows={2}
                      className="w-full px-3 py-2 rounded-lg text-xs bg-black/30 border border-red-900/40 text-white outline-none focus:border-red-400"
                    />
                    <label className="block text-xs font-semibold text-red-300">
                      Stop / Loss Date <span className="text-red-400">*</span>
                    </label>
                    <input
                      type="date"
                      value={churnDateInput}
                      max={getLocalCalendarDate()}
                      onChange={(e) => {
                        setChurnDateInput(e.target.value);
                        setChurnValidationError('');
                      }}
                      className="w-full px-3 py-2 rounded-lg text-xs bg-black/30 border border-red-900/40 text-white outline-none focus:border-red-400"
                    />
                    {churnValidationError && (
                      <p className="text-xs text-red-300" role="alert">
                        {churnValidationError}
                      </p>
                    )}
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => {
                          setShowChurnConfirm(false);
                          setChurnReasonInput('');
                          setChurnDateInput(getLocalCalendarDate());
                          setChurnValidationError('');
                        }}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium text-stone-300 bg-stone-800/40 hover:bg-stone-800/70 border border-stone-700/40 transition-all"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={handleConfirmClosure}
                        disabled={isUpdatingStatus || !churnReasonInput.trim()}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-red-700 hover:bg-red-600 disabled:opacity-50 transition-all"
                      >
                        Confirm Closure
                      </button>
                    </div>
                  </div>
                )}

                {showHoldConfirm && (
                  <div className="p-3 rounded-lg bg-stone-900/40 border border-stone-600/40 space-y-2">
                    <label className="block text-xs font-semibold text-lilac">
                      Hold Start Date <span className="text-red-400">*</span>
                    </label>
                    <input
                      type="date"
                      value={holdStartInput}
                      onChange={(e) => {
                        setHoldStartInput(e.target.value);
                        setHoldValidationError('');
                      }}
                      className="w-full px-3 py-2 rounded-lg text-xs bg-black/30 border border-stone-600/40 text-white outline-none focus:border-lilac"
                    />
                    <label className="block text-xs font-semibold text-lilac">
                      Expected Hold End Date <span className="text-red-400">*</span>
                    </label>
                    <input
                      type="date"
                      value={holdEndInput}
                      min={holdStartInput || undefined}
                      onChange={(e) => {
                        setHoldEndInput(e.target.value);
                        setHoldValidationError('');
                      }}
                      className="w-full px-3 py-2 rounded-lg text-xs bg-black/30 border border-stone-600/40 text-white outline-none focus:border-lilac"
                    />
                    <label className="block text-xs font-semibold text-lilac">Note (optional)</label>
                    <textarea
                      value={holdNoteInput}
                      onChange={(e) => setHoldNoteInput(e.target.value)}
                      placeholder="Anything extra worth noting about this Hold..."
                      rows={2}
                      className="w-full px-3 py-2 rounded-lg text-xs bg-black/30 border border-stone-600/40 text-white outline-none focus:border-lilac"
                    />
                    {holdValidationError && (
                      <p className="text-xs text-red-300" role="alert">
                        {holdValidationError}
                      </p>
                    )}
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => {
                          setShowHoldConfirm(false);
                          setHoldStartInput(getLocalCalendarDate());
                          setHoldEndInput('');
                          setHoldNoteInput('');
                          setHoldValidationError('');
                        }}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium text-stone-300 bg-stone-800/40 hover:bg-stone-800/70 border border-stone-700/40 transition-all"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={handleConfirmHold}
                        disabled={isUpdatingStatus || !holdStartInput || !holdEndInput}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-purple-700 hover:bg-purple-600 disabled:opacity-50 transition-all"
                      >
                        Confirm Hold
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Quick Summary Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Active Deliverables */}
                <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <CheckSquare className="w-4 h-4 text-purple-400" />
                      <span>Pending Deliverables</span>
                    </h3>
                    <span className="text-xs text-purple-300">
                      {clientTasks.filter((t) => !isTaskDone(t.status)).length} Active Tasks
                    </span>
                  </div>
                  <div className="space-y-2">
                    {clientTasks.slice(0, 4).map((task) => (
                      <div
                        key={task.id}
                        className="p-2.5 rounded-lg border border-purple-900/20 bg-purple-950/20 flex items-center justify-between"
                      >
                        <div>
                          <p className="text-xs font-bold text-white">{task.title}</p>
                          <span className="text-[11px] text-stone-400">Team: {task.team}</span>
                        </div>
                        <span className="text-[10px] px-2 py-0.5 rounded font-semibold text-purple-200 bg-purple-900/50 uppercase">
                          {task.status.replace('_', ' ')}
                        </span>
                      </div>
                    ))}
                    {clientTasks.length === 0 && (
                      <p className="text-xs text-stone-500 py-3 text-center">No tasks scheduled for this client.</p>
                    )}
                  </div>
                </div>

                {/* Performance Snapshot */}
                <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-emerald-400" />
                      <span>Campaign Performance Snapshot</span>
                    </h3>
                    <span className="text-xs text-emerald-400">
                      {clientCampaigns.filter((c) => c.status === 'active').length} Active Campaigns
                    </span>
                  </div>

                  {hasCampaignViewAccess ? (
                    clientCampaigns.length > 0 ? (
                      <div className="space-y-2">
                        {clientCampaigns.slice(0, 3).map((cmp) => (
                          <div
                            key={cmp.id}
                            className="p-2.5 rounded-lg border border-purple-900/20 bg-purple-950/20 flex items-center justify-between"
                          >
                            <div>
                              <p className="text-xs font-bold text-white">{getCampaignName(cmp)}</p>
                              <span className="text-[11px] text-stone-400">Platform: {cmp.platform.toUpperCase()}</span>
                            </div>
                            <div className="text-right">
                              <span className="text-xs font-mono font-bold text-emerald-300">
                                {cmp.results?.roas ? `${cmp.results.roas}x ROAS` : 'Active'}
                              </span>
                              <span className="text-[10px] text-stone-400 block">
                                {cmp.spend ? `${cmp.spend.toLocaleString()} SAR spend` : ''}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-stone-500 py-3 text-center">No live campaigns linked to this client record.</p>
                    )
                  ) : (
                    <div className="p-4 rounded-lg bg-stone-900/40 text-center text-xs text-stone-400">
                      <Lock className="w-4 h-4 mx-auto mb-1 text-stone-500" />
                      <span>Campaign performance visibility is restricted for your role.</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 2. ASSIGNED TEAM */}
          {activeTab === 'team' && (
            <div className="space-y-6">
              {assignmentError && <p className="text-xs text-red-300">{assignmentError}</p>}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-semibold text-purple-300 uppercase tracking-wider">AM Team Leader</span>
                    {canEditAM && onAssignAMTeamLead && (
                      <button onClick={handleAssignLead} disabled={isAssigningLead || !selectedLeadId} className="text-xs px-2.5 py-1 rounded bg-purple-600 hover:bg-purple-500 text-white font-bold disabled:opacity-50">
                        {isAssigningLead ? 'Saving...' : 'Update Lead'}
                      </button>
                    )}
                  </div>
                  {canEditAM && onAssignAMTeamLead ? (
                    <div className="space-y-2">
                      <select value={selectedLeadId} onChange={(e) => setSelectedLeadId(e.target.value)} className="w-full px-3 py-2 rounded-xl text-xs bg-[#100c1c] border border-purple-900/50 text-white">
                        <option value="" disabled>Select an AM Team Leader...</option>
                        <option value={UNASSIGN_SELECTION}>-- Unassign --</option>
                        {amTeamLeaders.map((lead) => <option key={lead.id} value={lead.id}>{lead.name}</option>)}
                      </select>
                      <p className="text-xs text-stone-400">
                        Current Assigned Lead: <strong className="text-white">{amLead?.name || 'Unassigned'}</strong>
                      </p>
                    </div>
                  ) : <p className="text-sm text-white">{amLead?.name || 'Unassigned'}</p>}
                </div>
                {/* Account Manager Card */}
                <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-semibold text-purple-300 uppercase tracking-wider">
                      Account Manager (AM)
                    </span>
                    {canEditAM && (
                      <button
                        onClick={handleAssignAM}
                        disabled={isAssigningAM || !selectedAMId}
                        className="text-xs px-2.5 py-1 rounded bg-purple-600 hover:bg-purple-500 text-white font-bold transition-all disabled:opacity-50"
                      >
                        {isAssigningAM ? 'Assigning...' : 'Update AM'}
                      </button>
                    )}
                  </div>
                  {canEditAM ? (
                    <div className="space-y-2">
                      <select
                        value={selectedAMId}
                        onChange={(e) => setSelectedAMId(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl text-xs bg-[#100c1c] border border-purple-900/50 text-white focus:outline-none focus:border-purple-400"
                      >
                        <option value="" disabled>Select an Account Manager...</option>
                        <option value={UNASSIGN_SELECTION}>-- Unassign --</option>
                        {amTeamLeaders.map((lead) => (
                          <option key={lead.id} value={lead.id}>
                            {lead.name} (Team Leader)
                          </option>
                        ))}
                        {amAgents.map((agent) => (
                          <option key={agent.id} value={agent.id}>
                            {agent.name} ({agent.email})
                          </option>
                        ))}
                      </select>
                      <p className="text-xs text-stone-400 mt-1">
                        Current Assigned AM: <strong className="text-white">{assignedAM?.name || 'Unassigned'}</strong>
                      </p>
                    </div>
                  ) : (
                    <div className="flex items-center gap-3 mt-1">
                      <div className="w-9 h-9 rounded-lg bg-purple-900/40 border border-purple-700/40 flex items-center justify-center font-bold text-sm text-purple-300">
                        {assignedAM?.name?.charAt(0) || '?'}
                      </div>
                      <div>
                        <p className="text-sm font-bold text-white">{assignedAM?.name || 'Unassigned'}</p>
                        <p className="text-xs text-stone-400">{assignedAM?.email || 'Awaiting assignment'}</p>
                      </div>
                    </div>
                  )}
                </div>

                {renderServiceAssignmentCard({
                  serviceType: 'media_buying',
                  title: 'Media Buying Specialist',
                  assignedUser: assignedMediaBuyer,
                  emptyLabel: 'Assigned per Campaign',
                  departmentLabel: 'Paid Media Department',
                  accentTextClass: 'text-sky-400',
                  avatarClass: 'bg-sky-900/20 border-sky-700/30 text-sky-300',
                  emptyInitial: 'M',
                })}

                {renderServiceAssignmentCard({
                  serviceType: 'seo',
                  title: 'SEO Specialist',
                  assignedUser: assignedSEOSpecialist,
                  emptyLabel: 'Assigned per Brief',
                  departmentLabel: 'Organic Search Department',
                  accentTextClass: 'text-emerald-400',
                  avatarClass: 'bg-emerald-900/20 border-emerald-700/30 text-emerald-300',
                  emptyInitial: 'S',
                })}

                {renderServiceAssignmentCard({
                  serviceType: 'social_media',
                  title: 'Social Media Specialist',
                  assignedUser: assignedSocialSpecialist,
                  emptyLabel: 'Assigned per Calendar',
                  departmentLabel: 'Social Media Department',
                  accentTextClass: 'text-pink-400',
                  avatarClass: 'bg-pink-900/20 border-pink-700/30 text-pink-300',
                  emptyInitial: 'C',
                })}

                {renderServiceAssignmentCard({
                  serviceType: 'graphic_design',
                  title: 'Graphic Designer',
                  assignedUser: assignedGraphicDesigner,
                  emptyLabel: 'Assigned per Content Plan',
                  departmentLabel: 'Design (shared resource)',
                  accentTextClass: 'text-fuchsia-400',
                  avatarClass: 'bg-fuchsia-900/20 border-fuchsia-700/30 text-fuchsia-300',
                  emptyInitial: 'G',
                  canManage: canManageGraphicDesignerAssignment,
                  showClientCounts: true,
                  headerAction: canManageGraphicDesignerAssignment ? (
                    <button
                      onClick={() => setShowDesignerWorkloadModal(true)}
                      className="text-[10px] font-semibold text-fuchsia-300 hover:text-fuchsia-200 underline underline-offset-2"
                    >
                      View all designers' workload
                    </button>
                  ) : undefined,
                })}

                {renderServiceAssignmentCard({
                  serviceType: 'interface',
                  title: 'UI/UX Designer',
                  assignedUser: assignedUiUxDesigner,
                  emptyLabel: 'Awaiting UI/UX assignment',
                  departmentLabel: 'CREATIVE — Interface Design',
                  accentTextClass: 'text-violet-400',
                  avatarClass: 'bg-violet-900/20 border-violet-700/30 text-violet-300',
                  emptyInitial: 'U',
                })}

                {/* Client Portal Access */}
                <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-semibold text-indigo-300 uppercase tracking-wider">
                      Client Portal Access
                    </span>
                    {canEditAM && onCreatePortalLogin && !clientPortalUser && (
                      <button
                        onClick={() => setIsCreatePortalLoginOpen(true)}
                        className="text-xs px-2.5 py-1 rounded bg-purple-600 hover:bg-purple-500 text-white font-bold transition-all"
                      >
                        Create Portal Login
                      </button>
                    )}
                    {canEditAM && onRemovePortalLogin && clientPortalUser && (
                      <button
                        disabled={isRemovingPortalLogin}
                        onClick={async () => {
                          const confirmMessage = clientPortalUser.auth_id
                            ? `Remove the Active portal login for "${client.name}" (${clientPortalUser.email})? The client will immediately lose access and won't be able to sign back in with it. You can create a new login afterward.`
                            : `Remove the pending portal invite for "${client.name}" (${clientPortalUser.email})? You can create a new one afterward.`;
                          if (!window.confirm(confirmMessage)) return;
                          setIsRemovingPortalLogin(true);
                          try {
                            await onRemovePortalLogin(client.id);
                          } catch (err) {
                            window.alert(err instanceof Error ? err.message : 'Could not remove the portal login.');
                          } finally {
                            setIsRemovingPortalLogin(false);
                          }
                        }}
                        className="text-xs px-2.5 py-1 rounded bg-red-900/40 hover:bg-red-900/60 text-red-300 hover:text-red-200 font-bold transition-all disabled:opacity-50"
                      >
                        {isRemovingPortalLogin ? 'Removing...' : 'Remove Portal Login'}
                      </button>
                    )}
                  </div>
                  {!clientPortalUser ? (
                    <div className="flex items-center gap-3 mt-1">
                      <div className="w-9 h-9 rounded-lg bg-stone-900/60 border border-stone-800 flex items-center justify-center">
                        <KeyRound className="w-4 h-4 text-stone-500" />
                      </div>
                      <div>
                        <p className="text-sm font-bold text-white">Not Set Up</p>
                        <p className="text-xs text-stone-400">Client has no portal login yet</p>
                      </div>
                    </div>
                  ) : clientPortalUser.auth_id ? (
                    <div className="flex items-center gap-3 mt-1">
                      <div className="w-9 h-9 rounded-lg bg-emerald-900/20 border border-emerald-700/30 flex items-center justify-center">
                        <KeyRound className="w-4 h-4 text-emerald-400" />
                      </div>
                      <div>
                        <p className="text-sm font-bold text-white">Active</p>
                        <p className="text-xs text-stone-400">{clientPortalUser.email}</p>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-3 mt-1">
                      <div className="w-9 h-9 rounded-lg bg-amber-900/20 border border-amber-700/30 flex items-center justify-center">
                        <KeyRound className="w-4 h-4 text-amber-400" />
                      </div>
                      <div>
                        <p className="text-sm font-bold text-white">Pending Activation</p>
                        <p className="text-xs text-stone-400">Invited: {clientPortalUser.email}</p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Portal Link — the no-signup alternative to Client Portal Access above. One
                    link, no email/password, no Auth account at all: knowing the link IS the
                    access (clients.portal_slug). See 20270214000000_client_portal_slug_access.sql
                    for the full security trade-off this accepts (no per-viewer identity, no sign
                    out, rotating invalidates every existing copy at once). */}
                {(onGeneratePortalLink || onRevokePortalLink) && (
                  <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80">
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-xs font-semibold text-indigo-300 uppercase tracking-wider">
                        Portal Link (No Login Required)
                      </span>
                      {canEditAM && onGeneratePortalLink && (
                        <button
                          disabled={isGeneratingPortalLink}
                          onClick={async () => {
                            const confirmMessage = client.portal_slug
                              ? `Generate a new portal link for "${client.name}"? The current link will stop working immediately for anyone still holding it.`
                              : `Generate a portal link for "${client.name}"? Anyone with this link can view their reports, briefs, and daily work — no login needed.`;
                            if (!window.confirm(confirmMessage)) return;
                            setIsGeneratingPortalLink(true);
                            setPortalLinkCopied(false);
                            try {
                              await onGeneratePortalLink(client.id);
                            } catch (err) {
                              window.alert(err instanceof Error ? err.message : 'Could not generate the portal link.');
                            } finally {
                              setIsGeneratingPortalLink(false);
                            }
                          }}
                          className="text-xs px-2.5 py-1 rounded bg-purple-600 hover:bg-purple-500 text-white font-bold transition-all disabled:opacity-50"
                        >
                          {isGeneratingPortalLink ? 'Generating...' : client.portal_slug ? 'Rotate Link' : 'Generate Portal Link'}
                        </button>
                      )}
                    </div>
                    {client.portal_slug ? (
                      <div className="space-y-2.5">
                        <div className="flex items-center gap-2">
                          <input
                            readOnly
                            dir="ltr"
                            value={`${window.location.origin}/#/client-portal/${client.portal_slug}`}
                            onFocus={(e) => e.currentTarget.select()}
                            className="flex-1 bg-stone-900/60 border border-stone-800 rounded-lg px-3 py-2 text-xs text-white font-mono"
                          />
                          <button
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(`${window.location.origin}/#/client-portal/${client.portal_slug}`);
                                setPortalLinkCopied(true);
                                setTimeout(() => setPortalLinkCopied(false), 2000);
                              } catch { /* Clipboard API unavailable — the link is still selectable text above. */ }
                            }}
                            className="shrink-0 text-xs px-3 py-2 rounded-lg bg-stone-900/60 hover:bg-stone-900 border border-stone-800 text-stone-300 hover:text-white font-bold transition-all"
                          >
                            {portalLinkCopied ? 'Copied ✓' : 'Copy'}
                          </button>
                        </div>
                        {canEditAM && onRevokePortalLink && (
                          <button
                            disabled={isRevokingPortalLink}
                            onClick={async () => {
                              if (!window.confirm(`Revoke the portal link for "${client.name}"? It will stop working immediately for anyone holding it, and no replacement will be issued.`)) return;
                              setIsRevokingPortalLink(true);
                              try {
                                await onRevokePortalLink(client.id);
                              } catch (err) {
                                window.alert(err instanceof Error ? err.message : 'Could not revoke the portal link.');
                              } finally {
                                setIsRevokingPortalLink(false);
                              }
                            }}
                            className="text-xs px-2.5 py-1 rounded bg-red-900/40 hover:bg-red-900/60 text-red-300 hover:text-red-200 font-bold transition-all disabled:opacity-50"
                          >
                            {isRevokingPortalLink ? 'Revoking...' : 'Revoke Link'}
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center gap-3 mt-1">
                        <div className="w-9 h-9 rounded-lg bg-stone-900/60 border border-stone-800 flex items-center justify-center">
                          <KeyRound className="w-4 h-4 text-stone-500" />
                        </div>
                        <div>
                          <p className="text-sm font-bold text-white">Not Generated</p>
                          <p className="text-xs text-stone-400">No link-based access set up yet</p>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3. SERVICE BRIEFS */}
          {activeTab === 'briefs' && (
            <div className="space-y-4">
              {!hasBriefViewAccess ? (
                <div className="p-8 text-center rounded-xl bg-purple-950/20 border border-purple-900/30">
                  <Shield className="w-10 h-10 text-purple-400 mx-auto mb-2" />
                  <h3 className="text-sm font-bold text-white">Brief Access Restricted</h3>
                  <p className="text-xs text-stone-400 max-w-md mx-auto mt-1">
                    Service brief content is available only to the Account Management team, the
                    relevant operational service teams, and Executive/Head of Technical oversight.
                    It is not available for your role.
                  </p>
                </div>
              ) : !isAMAgentAssigned ? (
                <div className="p-8 text-center rounded-xl bg-amber-950/20 border border-amber-900/30">
                  <Clock className="w-10 h-10 text-amber-400 mx-auto mb-2" />
                  <h3 className="text-sm font-bold text-white">Awaiting AM Agent Assignment</h3>
                  <p className="text-xs text-stone-400 max-w-md mx-auto mt-1">
                    Service briefs can be documented once an Account Manager is assigned to this
                    client.
                  </p>
                  {currentUser.role === 'am_team_lead' && (
                    <button
                      onClick={() => setActiveTab('team')}
                      className="mt-4 px-4 py-2 rounded-xl text-xs font-bold text-purple-200 bg-purple-900/40 hover:bg-purple-800/60 hover:text-white border border-purple-700/40 transition-all inline-flex items-center gap-1.5 mx-auto"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Go to Assigned Team</span>
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {/* Service Sub-tabs, plus the Client Access section (Executive/Head of
                      Technical/AM Team Leader/AM Agent only) as an additional selectable item
                      alongside them — filled in during this same Brief phase. */}
                  <div className="flex items-center gap-2 border-b border-purple-900/30 pb-3 flex-wrap">
                    {services.map((srv) => {
                      const brief = clientBriefs.find((b) => b.service_type === srv);
                      const isSelected = !isClientAccessSelected && selectedBriefService === srv;
                      // A department viewer who can't see this specific brief's content yet
                      // (canViewBriefContent false — not yet submitted) gets a plain "Pending" dot,
                      // same as if no brief existed at all — no completeness/review detail is
                      // computed or leaked for a draft they're not allowed to see. AM/leadership
                      // always pass canViewBriefContent, so they still see their own draft's real
                      // progress (issue count / completeness) even before submitting it.
                      const canSeeThisBriefContent = canViewBriefContent(currentUser.role, brief);
                      const issueCount =
                        canSeeThisBriefContent && brief ? reviewBrief(brief, briefs, briefFieldSchemas[srv] || []).length : 0;
                      const dotColor =
                        !canSeeThisBriefContent || !brief
                          ? 'bg-amber-400'
                          : !brief.submitted_at
                          ? 'bg-amber-400'
                          : issueCount > 0
                          ? 'bg-amber-400'
                          : 'bg-emerald-400';
                      const dotTitle =
                        !canSeeThisBriefContent || !brief
                          ? 'Pending'
                          : !brief.submitted_at
                          ? 'Draft in progress (not yet submitted)'
                          : issueCount > 0
                          ? `Submitted — ${issueCount} review issue${issueCount === 1 ? '' : 's'} (${briefCompletenessScore(brief, briefFieldSchemas[srv] || [])}% complete)`
                          : 'Submitted — no review issues';
                      return (
                        <button
                          key={srv}
                          onClick={() => {
                            setIsClientAccessSelected(false);
                            setSelectedBriefService(srv);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                            isSelected
                              ? 'bg-purple-600 text-white shadow'
                              : 'bg-stone-900/60 text-stone-400 hover:text-white border border-stone-800'
                          }`}
                        >
                          <span>{SERVICE_LABELS[srv]} Brief</span>
                          <span className={`w-2 h-2 rounded-full ${dotColor}`} title={dotTitle} />
                        </button>
                      );
                    })}
                    {canSeeClientAccessTab && (
                      <button
                        onClick={() => setIsClientAccessSelected(true)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                          isClientAccessSelected
                            ? 'bg-purple-600 text-white shadow'
                            : 'bg-stone-900/60 text-stone-400 hover:text-white border border-stone-800'
                        }`}
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>Client Access</span>
                      </button>
                    )}
                  </div>

                  {isClientAccessSelected ? (
                    <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-bold text-white flex items-center gap-2">
                          <KeyRound className="w-4 h-4 text-purple-400" />
                          <span>Client Access</span>
                        </h3>
                        {canEditClientAccess && onUpdateClientAccess && !isEditingClientAccess && clientAccessData && (
                          <button
                            onClick={() => {
                              setClientAccessDraft({
                                general_email: clientAccessData.general_email || '',
                                general_email_password: clientAccessData.general_email_password || '',
                                store_platform_username: clientAccessData.store_platform_username || '',
                                store_platform_password: clientAccessData.store_platform_password || '',
                                social_media_username: clientAccessData.social_media_username || '',
                                social_media_password: clientAccessData.social_media_password || '',
                                ad_account_username: clientAccessData.ad_account_username || '',
                                ad_account_password: clientAccessData.ad_account_password || '',
                                ad_account_setup_type: clientAccessData.ad_account_setup_type || '',
                                payment_card_details: clientAccessData.payment_card_details || '',
                              });
                              setIsEditingClientAccess(true);
                            }}
                            className="text-[11px] font-bold text-purple-300 hover:text-white flex items-center gap-1"
                          >
                            <Edit2 className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] text-stone-500">
                        All fields below are optional — leaving any of them blank never blocks
                        saving. Fill in whatever the client has already shared; the rest can be
                        added later.
                      </p>

                      {isLoadingClientAccess && (
                        <p className="text-[11px] text-stone-500">Loading Client Access details...</p>
                      )}
                      {!isLoadingClientAccess && clientAccessLoadError && (
                        <p className="text-[11px] text-red-400">{clientAccessLoadError}</p>
                      )}

                      {!isLoadingClientAccess && (clientAccessData || isEditingClientAccess) && (isEditingClientAccess ? (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <label className="text-[11px] text-stone-400 space-y-1 block">
                              <span>General Email (Gmail)</span>
                              <input
                                type="text"
                                value={clientAccessDraft.general_email}
                                onChange={(e) =>
                                  setClientAccessDraft((prev) => ({ ...prev, general_email: e.target.value }))
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[#100c1c] border border-purple-900/40 text-white focus:outline-none"
                              />
                            </label>
                            <label className="text-[11px] text-stone-400 space-y-1 block">
                              <span>General Email Password</span>
                              <div className="relative">
                                <input
                                  type={visibleAccessFields.general_email_password ? 'text' : 'password'}
                                  value={clientAccessDraft.general_email_password}
                                  onChange={(e) =>
                                    setClientAccessDraft((prev) => ({ ...prev, general_email_password: e.target.value }))
                                  }
                                  className="w-full px-2.5 py-1.5 pr-8 rounded-lg text-xs bg-[#100c1c] border border-purple-900/40 text-white focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => toggleAccessFieldVisibility('general_email_password')}
                                  className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-white"
                                >
                                  {visibleAccessFields.general_email_password ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                </button>
                              </div>
                            </label>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <label className="text-[11px] text-stone-400 space-y-1 block">
                              <span>Store Platform Username (Salla, Zid, ...)</span>
                              <input
                                type="text"
                                value={clientAccessDraft.store_platform_username}
                                onChange={(e) =>
                                  setClientAccessDraft((prev) => ({ ...prev, store_platform_username: e.target.value }))
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[#100c1c] border border-purple-900/40 text-white focus:outline-none"
                              />
                            </label>
                            <label className="text-[11px] text-stone-400 space-y-1 block">
                              <span>Store Platform Password</span>
                              <div className="relative">
                                <input
                                  type={visibleAccessFields.store_platform_password ? 'text' : 'password'}
                                  value={clientAccessDraft.store_platform_password}
                                  onChange={(e) =>
                                    setClientAccessDraft((prev) => ({ ...prev, store_platform_password: e.target.value }))
                                  }
                                  className="w-full px-2.5 py-1.5 pr-8 rounded-lg text-xs bg-[#100c1c] border border-purple-900/40 text-white focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => toggleAccessFieldVisibility('store_platform_password')}
                                  className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-white"
                                >
                                  {visibleAccessFields.store_platform_password ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                </button>
                              </div>
                            </label>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <label className="text-[11px] text-stone-400 space-y-1 block">
                              <span>Social Media Account Username</span>
                              <input
                                type="text"
                                value={clientAccessDraft.social_media_username}
                                onChange={(e) =>
                                  setClientAccessDraft((prev) => ({ ...prev, social_media_username: e.target.value }))
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[#100c1c] border border-purple-900/40 text-white focus:outline-none"
                              />
                            </label>
                            <label className="text-[11px] text-stone-400 space-y-1 block">
                              <span>Social Media Account Password</span>
                              <div className="relative">
                                <input
                                  type={visibleAccessFields.social_media_password ? 'text' : 'password'}
                                  value={clientAccessDraft.social_media_password}
                                  onChange={(e) =>
                                    setClientAccessDraft((prev) => ({ ...prev, social_media_password: e.target.value }))
                                  }
                                  className="w-full px-2.5 py-1.5 pr-8 rounded-lg text-xs bg-[#100c1c] border border-purple-900/40 text-white focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => toggleAccessFieldVisibility('social_media_password')}
                                  className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-white"
                                >
                                  {visibleAccessFields.social_media_password ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                </button>
                              </div>
                            </label>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <label className="text-[11px] text-stone-400 space-y-1 block">
                              <span>Advertising Account Username (TikTok, Snapchat, ...)</span>
                              <input
                                type="text"
                                value={clientAccessDraft.ad_account_username}
                                onChange={(e) =>
                                  setClientAccessDraft((prev) => ({ ...prev, ad_account_username: e.target.value }))
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[#100c1c] border border-purple-900/40 text-white focus:outline-none"
                              />
                            </label>
                            <label className="text-[11px] text-stone-400 space-y-1 block">
                              <span>Advertising Account Password</span>
                              <div className="relative">
                                <input
                                  type={visibleAccessFields.ad_account_password ? 'text' : 'password'}
                                  value={clientAccessDraft.ad_account_password}
                                  onChange={(e) =>
                                    setClientAccessDraft((prev) => ({ ...prev, ad_account_password: e.target.value }))
                                  }
                                  className="w-full px-2.5 py-1.5 pr-8 rounded-lg text-xs bg-[#100c1c] border border-purple-900/40 text-white focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => toggleAccessFieldVisibility('ad_account_password')}
                                  className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-white"
                                >
                                  {visibleAccessFields.ad_account_password ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                </button>
                              </div>
                            </label>
                          </div>
                          <label className="text-[11px] text-stone-400 space-y-1 block">
                            <span>Ad Account Setup</span>
                            <select
                              value={clientAccessDraft.ad_account_setup_type}
                              onChange={(e) =>
                                setClientAccessDraft((prev) => ({
                                  ...prev,
                                  ad_account_setup_type: e.target.value as '' | 'existing' | 'new',
                                }))
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[#100c1c] border border-purple-900/40 text-white focus:outline-none"
                            >
                              <option value="">Not decided / unknown</option>
                              <option value="existing">Rent/use an existing ad account</option>
                              <option value="new">Create a new ad account</option>
                            </select>
                          </label>
                          <label className="text-[11px] text-stone-400 space-y-1 block">
                            <div className="flex items-center justify-between">
                              <span>Payment Method / Card (Visa) Details</span>
                              <button
                                type="button"
                                onClick={() => toggleAccessFieldVisibility('payment_card_details')}
                                className="text-purple-300 hover:text-white flex items-center gap-1 text-[10px] font-bold"
                              >
                                {visibleAccessFields.payment_card_details ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                                <span>{visibleAccessFields.payment_card_details ? 'Hide' : 'Show'}</span>
                              </button>
                            </div>
                            {visibleAccessFields.payment_card_details ? (
                              <textarea
                                rows={2}
                                value={clientAccessDraft.payment_card_details}
                                onChange={(e) =>
                                  setClientAccessDraft((prev) => ({ ...prev, payment_card_details: e.target.value }))
                                }
                                placeholder="Card to later link to ad campaigns..."
                                className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[#100c1c] border border-purple-900/40 text-white focus:outline-none resize-y"
                              />
                            ) : (
                              <div className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[#100c1c] border border-purple-900/40 text-stone-500 font-mono tracking-widest">
                                {clientAccessDraft.payment_card_details
                                  ? maskSecret(clientAccessDraft.payment_card_details)
                                  : 'Not set — click Show to enter'}
                              </div>
                            )}
                            <p className="text-[10px] text-amber-300/80">
                              Sensitive data. Don't display it during screen sharing.
                            </p>
                          </label>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={handleSaveClientAccess}
                              disabled={isSavingClientAccess}
                              className="px-3 py-1.5 rounded-lg text-[11px] font-bold text-white bg-purple-600 hover:bg-purple-500 disabled:opacity-50"
                            >
                              {isSavingClientAccess ? 'Saving...' : 'Save'}
                            </button>
                            <button
                              onClick={() => {
                                setIsEditingClientAccess(false);
                                setClientAccessDraft({
                                  general_email: clientAccessData?.general_email || '',
                                  general_email_password: clientAccessData?.general_email_password || '',
                                  store_platform_username: clientAccessData?.store_platform_username || '',
                                  store_platform_password: clientAccessData?.store_platform_password || '',
                                  social_media_username: clientAccessData?.social_media_username || '',
                                  social_media_password: clientAccessData?.social_media_password || '',
                                  ad_account_username: clientAccessData?.ad_account_username || '',
                                  ad_account_password: clientAccessData?.ad_account_password || '',
                                  ad_account_setup_type: clientAccessData?.ad_account_setup_type || '',
                                  payment_card_details: clientAccessData?.payment_card_details || '',
                                });
                              }}
                              className="px-3 py-1.5 rounded-lg text-[11px] font-bold text-stone-300 bg-stone-800 hover:bg-stone-700"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <span className="text-[11px] text-stone-400 block">General Email (Gmail)</span>
                              <p className="text-sm font-bold text-white font-mono">{clientAccessData?.general_email || 'Not set'}</p>
                            </div>
                            <div>
                              <span className="text-[11px] text-stone-400 flex items-center justify-between">
                                <span>General Email Password</span>
                                {clientAccessData?.general_email_password && (
                                  <button type="button" onClick={() => toggleAccessFieldVisibility('general_email_password')} className="text-stone-400 hover:text-white">
                                    {visibleAccessFields.general_email_password ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                                  </button>
                                )}
                              </span>
                              <p className="text-sm font-bold text-white font-mono">
                                {clientAccessData?.general_email_password
                                  ? (visibleAccessFields.general_email_password
                                      ? clientAccessData.general_email_password
                                      : maskSecret(clientAccessData.general_email_password))
                                  : 'Not set'}
                              </p>
                            </div>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <span className="text-[11px] text-stone-400 block">Store Platform Username</span>
                              <p className="text-sm font-bold text-white font-mono">
                                {clientAccessData?.store_platform_username || 'Not set'}
                              </p>
                            </div>
                            <div>
                              <span className="text-[11px] text-stone-400 flex items-center justify-between">
                                <span>Store Platform Password</span>
                                {clientAccessData?.store_platform_password && (
                                  <button type="button" onClick={() => toggleAccessFieldVisibility('store_platform_password')} className="text-stone-400 hover:text-white">
                                    {visibleAccessFields.store_platform_password ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                                  </button>
                                )}
                              </span>
                              <p className="text-sm font-bold text-white font-mono">
                                {clientAccessData?.store_platform_password
                                  ? (visibleAccessFields.store_platform_password
                                      ? clientAccessData.store_platform_password
                                      : maskSecret(clientAccessData.store_platform_password))
                                  : 'Not set'}
                              </p>
                            </div>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <span className="text-[11px] text-stone-400 block">Social Media Account Username</span>
                              <p className="text-sm font-bold text-white font-mono">
                                {clientAccessData?.social_media_username || 'Not set'}
                              </p>
                            </div>
                            <div>
                              <span className="text-[11px] text-stone-400 flex items-center justify-between">
                                <span>Social Media Account Password</span>
                                {clientAccessData?.social_media_password && (
                                  <button type="button" onClick={() => toggleAccessFieldVisibility('social_media_password')} className="text-stone-400 hover:text-white">
                                    {visibleAccessFields.social_media_password ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                                  </button>
                                )}
                              </span>
                              <p className="text-sm font-bold text-white font-mono">
                                {clientAccessData?.social_media_password
                                  ? (visibleAccessFields.social_media_password
                                      ? clientAccessData.social_media_password
                                      : maskSecret(clientAccessData.social_media_password))
                                  : 'Not set'}
                              </p>
                            </div>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <span className="text-[11px] text-stone-400 block">Advertising Account Username</span>
                              <p className="text-sm font-bold text-white font-mono">
                                {clientAccessData?.ad_account_username || 'Not set'}
                              </p>
                            </div>
                            <div>
                              <span className="text-[11px] text-stone-400 flex items-center justify-between">
                                <span>Advertising Account Password</span>
                                {clientAccessData?.ad_account_password && (
                                  <button type="button" onClick={() => toggleAccessFieldVisibility('ad_account_password')} className="text-stone-400 hover:text-white">
                                    {visibleAccessFields.ad_account_password ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                                  </button>
                                )}
                              </span>
                              <p className="text-sm font-bold text-white font-mono">
                                {clientAccessData?.ad_account_password
                                  ? (visibleAccessFields.ad_account_password
                                      ? clientAccessData.ad_account_password
                                      : maskSecret(clientAccessData.ad_account_password))
                                  : 'Not set'}
                              </p>
                            </div>
                          </div>
                          <div>
                            <span className="text-[11px] text-stone-400 block">Ad Account Setup</span>
                            <p className="text-sm font-bold text-white">
                              {clientAccessData?.ad_account_setup_type === 'existing'
                                ? 'Rent/use an existing ad account'
                                : clientAccessData?.ad_account_setup_type === 'new'
                                ? 'Create a new ad account'
                                : 'Not decided / unknown'}
                            </p>
                          </div>
                          <div>
                            <span className="text-[11px] text-stone-400 flex items-center justify-between">
                              <span>Payment Method / Card (Visa) Details</span>
                              {clientAccessData?.payment_card_details && (
                                <button
                                  type="button"
                                  onClick={() => toggleAccessFieldVisibility('payment_card_details')}
                                  className="text-purple-300 hover:text-white flex items-center gap-1 text-[10px] font-bold"
                                >
                                  {visibleAccessFields.payment_card_details ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                                  <span>{visibleAccessFields.payment_card_details ? 'Hide' : 'Show'}</span>
                                </button>
                              )}
                            </span>
                            <p className="text-xs text-stone-200 whitespace-pre-wrap font-mono">
                              {clientAccessData?.payment_card_details
                                ? (visibleAccessFields.payment_card_details
                                    ? clientAccessData.payment_card_details
                                    : maskSecret(clientAccessData.payment_card_details))
                                : 'Not set'}
                            </p>
                            <p className="text-[10px] text-amber-300/80 mt-1">
                              Sensitive data. Don't display it during screen sharing.
                            </p>
                          </div>
                        </div>
                      ))}
                      {onFetchClientAccessAttachments && onUploadClientAccessAttachment && onDeleteClientAccessAttachment && (
                        <ClientAccessAttachmentsPanel
                          clientId={client.id}
                          canUpload={canEditClientAccess}
                          onFetch={onFetchClientAccessAttachments}
                          onUpload={onUploadClientAccessAttachment}
                          onDelete={onDeleteClientAccessAttachment}
                        />
                      )}
                    </div>
                  ) : selectedBriefService ? (
                    (() => {
                      const selectedBrief = clientBriefs.find((b) => b.service_type === selectedBriefService);
                      // Department roles (hasBriefViewAccess allows them onto this tab) still
                      // cannot see this specific brief's content until the AM submits it — the
                      // tab/service-selector stays reachable (per point 4: broad cross-service
                      // eligibility is unchanged), only the content itself is gated per brief.
                      if (!canViewBriefContent(currentUser.role, selectedBrief)) {
                        return (
                          <div className="p-8 text-center rounded-xl bg-amber-950/20 border border-amber-900/30">
                            <Clock className="w-10 h-10 text-amber-400 mx-auto mb-2" />
                            <h3 className="text-sm font-bold text-white">Brief Not Yet Submitted</h3>
                            <p className="text-xs text-stone-400 max-w-md mx-auto mt-1">
                              The Account Manager is still preparing this brief. It will become
                              available here once they submit it.
                            </p>
                          </div>
                        );
                      }
                      return (
                        <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80 space-y-3">
                          {canEditBriefFieldSchema(currentUser.role, selectedBriefService) && (
                            <div className="flex justify-end">
                              <button
                                onClick={() => setIsSchemaEditorOpen(true)}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold text-purple-200 bg-purple-900/40 hover:bg-purple-800/60 hover:text-white border border-purple-700/40 transition-all"
                              >
                                <ClipboardCheck className="w-3.5 h-3.5" />
                                Manage Brief Questions ({selectedBriefService})
                              </button>
                            </div>
                          )}
                          <DynamicBriefForm
                            clientId={client.id}
                            clientName={client.name}
                            serviceType={selectedBriefService}
                            fieldDefs={briefFieldSchemas[selectedBriefService] || []}
                            existingBrief={selectedBrief}
                            revisions={briefRevisions.filter(
                              (r) =>
                                r.client_id === client.id && r.service_type === selectedBriefService
                            )}
                            onSaveBrief={onSaveBrief || (async () => {})}
                            onSubmitBrief={onSubmitBrief}
                            canSubmit={canSubmitBrief}
                            currentUserId={currentUser.id}
                            canEdit={canEditBrief}
                            onEnsureBriefThreadLoaded={onEnsureBriefThreadLoaded}
                          />
                          {selectedBrief && onUploadBriefAttachment && onDeleteBriefAttachment && (
                            <BriefAttachmentsPanel
                              briefId={selectedBrief.id}
                              attachments={briefAttachments}
                              users={users}
                              canUpload={canEditBrief}
                              onUpload={onUploadBriefAttachment}
                              onDelete={onDeleteBriefAttachment}
                            />
                          )}
                        </div>
                      );
                    })()
                  ) : (
                    <p className="text-xs text-stone-400">No service brief selected.</p>
                  )}
                </>
              )}
            </div>
          )}

          {/* 4. ACTIVE CAMPAIGNS & PERFORMANCE */}
          {activeTab === 'campaigns' && (
            <div className="space-y-4">
              {!hasCampaignViewAccess ? (
                <div className="p-8 text-center rounded-xl bg-purple-950/20 border border-purple-900/30">
                  <Shield className="w-10 h-10 text-purple-400 mx-auto mb-2" />
                  <h3 className="text-sm font-bold text-white">Campaign Access Restricted</h3>
                  <p className="text-xs text-stone-400 max-w-md mx-auto mt-1">
                    Campaign management and performance results are available only to authorized Media Buying and Executive/Account Management roles.
                  </p>
                </div>
              ) : clientCampaigns.length === 0 ? (
                <div className="p-8 text-center rounded-xl bg-purple-950/20 border border-purple-900/30">
                  <Target className="w-10 h-10 text-purple-400 mx-auto mb-2" />
                  <h3 className="text-sm font-bold text-white">No Active Campaigns</h3>
                  <p className="text-xs text-stone-400 max-w-md mx-auto mt-1">
                    There are no ad campaigns currently registered for {client.name}.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="text-xs text-stone-400 flex items-center justify-between">
                    <span>
                      Client Category: <strong className="text-white">{client.industry || 'Standard'}</strong> • All Advertising Platforms
                    </span>
                    <span className="text-emerald-400 font-bold">
                      {hasCampaignOperationalAccess ? 'Operational Access Enabled' : 'View-Only Access'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {clientCampaigns.map((cmp) => {
                      const res = cmp.results || {};
                      const owner = users.find((u) => u.id === getCampaignOwnerId(cmp));
                      const startDate = getCampaignStartDate(cmp);
                      const endDate = getCampaignEndDate(cmp);
                      return (
                        <div
                          key={cmp.id}
                          className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80 space-y-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-2 mb-1">
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-sky-950 text-sky-300 border border-sky-800/40">
                                  {cmp.platform}
                                </span>
                                <span
                                  className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider"
                                  style={{
                                    background: cmp.status === 'active' ? 'rgba(169, 245, 193, 0.2)' : 'rgba(245, 226, 154, 0.2)',
                                    color: cmp.status === 'active' ? 'var(--roas-good)' : 'var(--roas-mid)',
                                  }}
                                >
                                  {cmp.status}
                                </span>
                              </div>
                              <h4 className="text-sm font-bold text-white">{getCampaignName(cmp)}</h4>
                            </div>
                            <span className="text-xs font-mono font-bold text-emerald-400">
                              {res.roas ? `${res.roas}x ROAS` : ''}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-400">
                            <span>
                              Objective: <strong className="text-stone-200">{getCampaignObjective(cmp)}</strong>
                            </span>
                            <span className="text-stone-600">•</span>
                            <span>
                              {startDate || 'Not set'} {endDate ? `to ${endDate}` : '(ongoing)'}
                            </span>
                            <span className="text-stone-600">•</span>
                            <span>
                              Owner: <strong className="text-stone-200">{owner?.name || 'Not set'}</strong>
                            </span>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-purple-900/20 text-center">
                            <div>
                              <span className="text-[10px] text-stone-400 block">Spend</span>
                              <span className="text-xs font-mono font-bold text-white">
                                {cmp.spend ? `${cmp.spend.toLocaleString()} SAR` : '0'}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] text-stone-400 block">Clicks</span>
                              <span className="text-xs font-mono font-bold text-white">
                                {res.clicks ? res.clicks.toLocaleString() : '0'}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] text-stone-400 block">Conversions</span>
                              <span className="text-xs font-mono font-bold text-emerald-400">
                                {res.conversions || '0'}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] text-stone-400 block">CPA</span>
                              <span className="text-xs font-mono font-bold text-purple-300">
                                {res.cpa ? `${res.cpa} SAR` : 'N/A'}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 5. TASKS & DEADLINES */}
          {activeTab === 'tasks' && canViewTasksAndLogs && (
            <div className="space-y-3">
              <div className="flex items-center justify-end mb-2">
                <span className="text-xs text-purple-300 font-bold">{clientTasks.length} Total Tasks</span>
              </div>
              <div className="space-y-2">
                {clientTasks.map((t) => {
                  const assignee = users.find((u) => u.id === t.assigned_to);
                  return (
                    <div
                      key={t.id}
                      className="p-3 rounded-xl border border-purple-900/30 bg-[#161224]/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <span className="text-[10px] px-2 py-0.5 rounded font-bold uppercase tracking-wider bg-purple-950 text-purple-300 border border-purple-800/40">
                            {t.team}
                          </span>
                          <span
                            className="text-[10px] px-2 py-0.5 rounded font-bold uppercase tracking-wider"
                            style={{
                              background:
                                t.priority === 'urgent'
                                  ? 'rgba(239, 68, 68, 0.2)'
                                  : t.priority === 'high'
                                  ? 'rgba(249, 115, 22, 0.2)'
                                  : 'rgba(168, 155, 184, 0.15)',
                              color:
                                t.priority === 'urgent'
                                  ? '#f87171'
                                  : t.priority === 'high'
                                  ? '#fb923c'
                                  : 'var(--lilac)',
                            }}
                          >
                            {t.priority}
                          </span>
                        </div>
                        <h4 className="text-xs font-bold text-white">{t.title}</h4>
                        <p className="text-[11px] text-stone-400 mt-0.5">
                          Assigned to: <strong className="text-stone-200">{assignee?.name || 'Unassigned'}</strong> • Due: {t.due_date || 'No deadline'}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 self-end sm:self-center">
                        <select
                          value={t.status}
                          onChange={(e) => onUpdateTaskStatus && onUpdateTaskStatus(t.id, e.target.value as TaskStatus)}
                          className="px-2.5 py-1 rounded-lg text-xs bg-[#100c1c] border border-purple-900/40 text-white focus:outline-none"
                        >
                          <option value="todo">To Do</option>
                          <option value="in_progress">In Progress</option>
                          <option value="completed">Completed</option>
                          <option value="blocked">Blocked</option>
                        </select>
                      </div>
                    </div>
                  );
                })}
                {clientTasks.length === 0 && (
                  <p className="text-xs text-stone-500 py-6 text-center">No tasks currently assigned to this client.</p>
                )}
              </div>
            </div>
          )}

          {/* 6. LOGS & NOTES */}
          {activeTab === 'logs' && canViewTasksAndLogs && (
            <div className="space-y-3">
              <div className="space-y-2">
                {clientLogs.map((log) => {
                  const author = users.find((u) => u.id === log.user_id);
                  return (
                    <div
                      key={log.id}
                      className="p-3.5 rounded-xl border border-purple-900/30 bg-[#161224]/80 space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-purple-300">{author?.name || 'Specialist'}</span>
                        <span className="text-stone-500 font-mono">{log.date}</span>
                      </div>
                      <p className="text-xs text-stone-200 leading-relaxed">{log.summary_text}</p>
                    </div>
                  );
                })}
                {clientLogs.length === 0 && (
                  <p className="text-xs text-stone-500 py-6 text-center">No activity logs recorded yet for this client.</p>
                )}
              </div>
            </div>
          )}

          {/* 6b. TEAM ACTIVITY (Module 12 Phase 4) */}
          {activeTab === 'team_activity' && (
            <div className="space-y-4">
              {clientTasksByTeam.length === 0 && (
                <p className="text-xs text-stone-500 py-6 text-center">No task activity recorded for this client yet.</p>
              )}
              {clientTasksByTeam.map((group) => (
                <div key={group.team} className="rounded-xl border border-purple-900/30 bg-[#161224]/80 overflow-hidden">
                  <div className="px-4 py-2.5 bg-purple-950/40 border-b border-purple-900/30 flex items-center justify-between flex-wrap gap-2">
                    <span className="text-xs font-bold text-purple-200 uppercase tracking-wider">{group.team}</span>
                    <div className="flex items-center gap-2 text-[10px] font-bold">
                      <span className="px-2 py-0.5 rounded bg-purple-900/40 text-purple-300">{group.activeCount} Active</span>
                      {group.overdueCount > 0 && (
                        <span className="px-2 py-0.5 rounded bg-red-900/30 text-red-300">{group.overdueCount} Overdue</span>
                      )}
                      {group.blockedCount > 0 && (
                        <span className="px-2 py-0.5 rounded bg-orange-900/30 text-orange-300">{group.blockedCount} Blocked</span>
                      )}
                    </div>
                  </div>
                  <div className="divide-y divide-purple-900/20">
                    {group.tasks.map((t) => {
                      const assignee = users.find((u) => u.id === t.assigned_to);
                      const isOverdue = !isTaskDone(t.status) && t.due_date && t.due_date < getTodayStr();
                      return (
                        <div key={t.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-white truncate">{t.title}</p>
                            <p className="text-[11px] text-stone-400 mt-0.5">
                              {assignee?.name || 'Unassigned'} • Due: {t.due_date || 'No deadline'}
                              {isOverdue && <span className="text-red-400 font-bold"> • Overdue</span>}
                            </p>
                          </div>
                          <span
                            className="text-[10px] px-2 py-0.5 rounded font-bold uppercase tracking-wider whitespace-nowrap"
                            style={{
                              background:
                                isTaskDone(t.status)
                                  ? 'rgba(169, 245, 193, 0.15)'
                                  : t.status === 'blocked'
                                  ? 'rgba(245, 163, 163, 0.15)'
                                  : t.status === 'edit'
                                  ? 'var(--indigo-tint)'
                                  : 'rgba(168, 155, 184, 0.15)',
                              color:
                                isTaskDone(t.status)
                                  ? 'var(--roas-good)'
                                  : t.status === 'blocked'
                                  ? 'var(--roas-bad)'
                                  : t.status === 'edit'
                                  ? 'var(--indigo-ink)'
                                  : 'var(--lilac)',
                            }}
                          >
                            {t.status.replace('_', ' ')}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* 7. REPORTS & COMPARISONS */}
          {activeTab === 'reports' && (
            <ReportsAndComparisonsTab
              client={client}
              users={users}
              briefs={clientBriefs}
              tasks={clientTasks}
              briefFieldSchemas={briefFieldSchemas}
              comparisons={clientComparisonsForClient}
              reports={clientReportsForClient}
              reportMode={reportMode}
              onReportModeChange={setReportMode}
              granularity={reportGranularity}
              onGranularityChange={setReportGranularity}
              customCurrentRange={customCurrentRange}
              onCustomCurrentRangeChange={setCustomCurrentRange}
              customPreviousRange={customPreviousRange}
              onCustomPreviousRangeChange={setCustomPreviousRange}
              canGenerate={hasComparisonAccess && !!onGenerateComparison}
              isGeneratingComparison={isGeneratingComparison}
              onGenerateComparison={handleGenerateComparison}
              canGenerateReport={hasComparisonAccess && !!onGenerateReport}
              generatingReportForComparisonId={generatingReportForComparisonId}
              onGenerateReport={handleGenerateReport}
              onGenerateAiSummary={hasComparisonAccess ? onGenerateAiSummary : undefined}
              viewerServiceFilter={viewerServiceFilter}
              canGenerateUnifiedReport={isClientsOwnAmAgent}
              onGenerateUnifiedReport={onGenerateUnifiedReport}
              canGenerateMonthlyDraft={hasReportsAccess && !!onGenerateMonthlyReportDraft}
              isGeneratingDraft={isGeneratingDraft}
              onGenerateMonthlyDraft={handleGenerateMonthlyDraft}
              canApproveReport={hasReportsAccess && !!onApproveReport}
              onApproveReport={onApproveReport || (async () => {})}
              canLogSocialMetrics={canLogSocialMetrics && !!onLogSocialMetrics}
              onLogSocialMetrics={
                onLogSocialMetrics
                  ? (platform, weekStartDate, metrics) => onLogSocialMetrics(client.id, platform, weekStartDate, metrics)
                  : undefined
              }
              canLogSeoMetrics={canLogSeoMetrics && !!onLogSeoMetrics}
              onLogSeoMetrics={
                onLogSeoMetrics
                  ? (weekStartDate, metrics) => onLogSeoMetrics(client.id, weekStartDate, metrics)
                  : undefined
              }
              onEnsureComparisonForSummary={ensureComparisonForSummary}
            />
          )}

          {/* 8. MEETINGS (Module 9 scaffolding) */}
          {activeTab === 'meetings' && (
            <ClientMeetingsPanel
              client={client}
              meetings={clientMeetingsForClient}
              users={users}
              canUpload={hasReportsAccess && !!onUploadMeetingRecording}
              onUploadRecording={onUploadMeetingRecording || (async () => {})}
              onSaveMeetingNotes={onSaveMeetingNotes || (async () => {})}
            />
          )}

          {/* 9. INTEGRATIONS (Module 6 scaffolding) */}
          {activeTab === 'integrations' && (
            <ClientIntegrationsPanel
              client={client}
              connections={clientPlatformConnectionsForClient}
              users={users}
              canManage={hasReportsAccess && !!onSetPlatformConnectionStatus}
              onSetStatus={onSetPlatformConnectionStatus || (async () => {})}
            />
          )}
        </div>
      </div>

      {isCreatePortalLoginOpen && onCreatePortalLogin && (
        <CreateClientPortalLoginModal
          clientName={client.name}
          onClose={() => setIsCreatePortalLoginOpen(false)}
          onSubmit={(email) => onCreatePortalLogin(client.id, email)}
        />
      )}

      {isEditClientModalOpen && onUpdateClientDetails && (
        <EditClientModal
          isOpen={isEditClientModalOpen}
          onClose={() => setIsEditClientModalOpen(false)}
          client={client}
          onSave={onUpdateClientDetails}
        />
      )}

      {isMergeModalOpen && allClients && onPreviewMergeClients && onMergeClients && (
        <MergeClientsModal
          initialCandidateIds={[client.id]}
          clients={allClients}
          users={users}
          onPreviewMerge={onPreviewMergeClients}
          onMergeClients={onMergeClients}
          onClose={() => setIsMergeModalOpen(false)}
        />
      )}

      {showDesignerWorkloadModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div
            className="w-full max-w-lg rounded-2xl p-5 space-y-4 max-h-[80vh] overflow-y-auto"
            style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Graphic Designers — Current Workload</h3>
              <button
                onClick={() => setShowDesignerWorkloadModal(false)}
                className="text-stone-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-stone-400">
              Sorted by least busy first — use this to decide who to hand a new client to.
            </p>
            {graphicDesignerWorkload.length === 0 ? (
              <p className="text-xs text-stone-400">No active Graphic Designers found.</p>
            ) : (
              <div className="space-y-3">
                {graphicDesignerWorkload.map(({ designer, count, clientNames }) => (
                  <div key={designer.id} className="p-3 rounded-xl border border-purple-900/30 bg-[#161224]/80">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold text-white">{designer.name}</p>
                        <p className="text-xs text-stone-400">{designer.email}</p>
                      </div>
                      <span className="text-xs font-bold px-2 py-1 rounded-lg bg-fuchsia-900/30 text-fuchsia-300 border border-fuchsia-700/30 shrink-0">
                        {count} {count === 1 ? 'client' : 'clients'}
                      </span>
                    </div>
                    {clientNames.length > 0 && (
                      <ul className="mt-2 pt-2 border-t border-stone-800 text-xs text-stone-300 list-disc list-inside space-y-0.5">
                        {clientNames.map((name, idx) => (
                          <li key={idx}>{name}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {deleteBlockers && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div
            className="w-full max-w-md rounded-2xl p-5 space-y-4"
            style={{ background: 'var(--gradient-card)', border: '1px solid var(--border-medium)' }}
          >
            <div className="flex items-center gap-2">
              <Trash2 className="w-5 h-5 text-red-400" />
              <h3 className="text-sm font-bold text-white">Delete "{client.name}"?</h3>
            </div>
            {deleteBlockers.length === 0 ? (
              <>
                <p className="text-xs text-stone-300">
                  This client has no activity in any table — tasks, briefs, campaigns, reports, contracts, or anything
                  else. This action is permanent and cannot be undone.
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    onClick={() => setDeleteBlockers(null)}
                    className="px-3.5 py-2 rounded-xl text-xs font-bold text-stone-300 hover:text-white bg-stone-800/60 hover:bg-stone-800 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleConfirmDelete}
                    disabled={isDeletingClient}
                    className="px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-red-600 hover:bg-red-500 transition-colors disabled:opacity-50"
                  >
                    {isDeletingClient ? 'Deleting...' : 'Delete Permanently'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="text-xs text-stone-300">
                  This client cannot be deleted — it has real activity recorded:
                </p>
                <ul className="space-y-1">
                  {deleteBlockers.map((b) => (
                    <li key={b.table} className="text-xs text-amber-300 flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-amber-950/30 border border-amber-800/30">
                      <span>{b.label}</span>
                      <span className="font-mono font-bold">{b.count}</span>
                    </li>
                  ))}
                </ul>
                {onForceDeleteClient && canHardDeleteClients(currentUser.role) && (
                  <div className="pt-2 space-y-2 border-t border-red-900/40">
                    <p className="text-xs text-red-300 font-bold">
                      Force delete everything anyway — permanently erases all of the activity listed above. This
                      cannot be undone.
                    </p>
                    <p className="text-xs text-stone-400">
                      Type <span className="font-mono font-bold text-stone-200">{client.name}</span> to confirm.
                    </p>
                    <input
                      type="text"
                      value={forceDeleteConfirmText}
                      onChange={(e) => setForceDeleteConfirmText(e.target.value)}
                      placeholder={client.name}
                      className="w-full px-3 py-2 rounded-xl text-xs bg-stone-900/60 border border-red-800/40 text-white placeholder-stone-500 focus:outline-none focus:border-red-500"
                    />
                    <div className="flex justify-end">
                      <button
                        onClick={handleConfirmForceDelete}
                        disabled={!canConfirmForceDelete || isForceDeletingClient}
                        className="px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-red-700 hover:bg-red-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {isForceDeletingClient ? 'Deleting Everything...' : 'Force Delete Everything'}
                      </button>
                    </div>
                  </div>
                )}
                <div className="flex justify-end">
                  <button
                    onClick={() => {
                      setDeleteBlockers(null);
                      setForceDeleteConfirmText('');
                    }}
                    className="px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-purple-600 hover:bg-purple-500 transition-colors"
                  >
                    Close
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {isSchemaEditorOpen && selectedBriefService && (
        <BriefFieldSchemaEditor
          serviceType={selectedBriefService}
          rows={briefFieldSchemaRows.filter((r) => r.service_type === selectedBriefService)}
          onCreate={onCreateBriefFieldSchema}
          onUpdate={onUpdateBriefFieldSchema}
          onDelete={onDeleteBriefFieldSchema}
          onClose={() => setIsSchemaEditorOpen(false)}
        />
      )}
    </div>
  );
};

// ----------------------------------------------------------------------------
// Reports & Comparisons tab
// ----------------------------------------------------------------------------
// Period-over-period client performance, with a deterministic (no model call) summary +
// recommendation derived from threshold rules in src/lib/reportingEngine.ts. A "Generate
// Report" click on a comparison files it as an internal report (reports.comparison_id) — a
// monthly report's content IS a current-vs-previous comparison, so nothing further to enter.
// The period picker and comparison/report display are shared with ReportsHub.tsx (the
// role-agnostic entry point) via src/components/reporting/ — this tab only adds the
// single-client framing around them.
interface ReportsAndComparisonsTabProps {
  client: ClientRecord;
  users: UserRecord[];
  briefs: BriefRecord[];
  tasks: TaskRecord[];
  comparisons: ClientComparisonRecord[];
  reports: ReportRecord[];
  reportMode: ReportMode;
  onReportModeChange: (m: ReportMode) => void;
  granularity: ComparisonGranularity | 'custom';
  onGranularityChange: (g: ComparisonGranularity | 'custom') => void;
  customCurrentRange: DateRange;
  onCustomCurrentRangeChange: (r: DateRange) => void;
  customPreviousRange: DateRange;
  onCustomPreviousRangeChange: (r: DateRange) => void;
  canGenerate: boolean;
  isGeneratingComparison: boolean;
  onGenerateComparison: () => void;
  canGenerateReport: boolean;
  generatingReportForComparisonId: string | null;
  onGenerateReport: (comparison: ClientComparisonRecord) => void;
  onGenerateAiSummary?: (payload: CampaignSummaryPayload) => Promise<CampaignSummaryGenerationResult>;
  // Combined-scope item C: undefined = viewer sees every service (AM/leadership); an array = a
  // department agent/team lead, narrowed to their own service(s) only.
  viewerServiceFilter?: ServiceType[];
  // Combined-scope item D: true only when the viewer is this exact client's own assigned AM Agent.
  canGenerateUnifiedReport: boolean;
  onGenerateUnifiedReport?: (payload: CampaignSummaryPayload) => Promise<UnifiedReportGenerationResult>;
  canGenerateMonthlyDraft: boolean;
  isGeneratingDraft: boolean;
  onGenerateMonthlyDraft: () => void;
  canApproveReport: boolean;
  onApproveReport: (reportId: string) => Promise<void>;
  briefFieldSchemas: Record<ServiceType, BriefFieldDef[]>;
  canLogSocialMetrics: boolean;
  onLogSocialMetrics?: (
    platform: string,
    weekStartDate: string,
    metrics: { reach: number | null; engagement_rate: number | null; follower_growth: number | null }
  ) => Promise<void>;
  canLogSeoMetrics: boolean;
  onLogSeoMetrics?: (
    weekStartDate: string,
    metrics: { organic_traffic: number | null; keywords_top10_count: number | null; backlinks_acquired: number | null }
  ) => Promise<void>;
  // UX-flow change: backs both the per-service DirectAiSummaryPanel below and UnifiedReportPanel's
  // own on-demand generation — looks up an existing row for the current period/mode first, computes
  // and saves one via the same onGenerateComparison path otherwise. See ClientDashboard's own
  // ensureComparisonForSummary for the implementation this is bound to.
  onEnsureComparisonForSummary: (mode: ReportMode) => Promise<ClientComparisonRecord | null>;
}

const ReportsAndComparisonsTab: React.FC<ReportsAndComparisonsTabProps> = ({
  client,
  users,
  briefs,
  tasks,
  comparisons,
  reports,
  reportMode,
  onReportModeChange,
  granularity,
  onGranularityChange,
  customCurrentRange,
  onCustomCurrentRangeChange,
  customPreviousRange,
  onCustomPreviousRangeChange,
  canGenerate,
  isGeneratingComparison,
  onGenerateComparison,
  canGenerateReport,
  generatingReportForComparisonId,
  onGenerateReport,
  onGenerateAiSummary,
  viewerServiceFilter,
  canGenerateUnifiedReport,
  onGenerateUnifiedReport,
  canGenerateMonthlyDraft,
  isGeneratingDraft,
  onGenerateMonthlyDraft,
  canApproveReport,
  onApproveReport,
  briefFieldSchemas,
  canLogSocialMetrics,
  onLogSocialMetrics,
  canLogSeoMetrics,
  onLogSeoMetrics,
  onEnsureComparisonForSummary,
}) => {
  const [selectedDraftReport, setSelectedDraftReport] = useState<ReportRecord | null>(null);
  const [isLogSocialMetricsOpen, setIsLogSocialMetricsOpen] = useState(false);
  const [isLogSeoMetricsOpen, setIsLogSeoMetricsOpen] = useState(false);

  // Same rolling-baseline check ReportsHub.tsx runs — this tab is single-client, so there's only
  // ever one result to compute, applied only to that client's latest comparison row.
  const anomalyResult = useMemo(() => detectClientAnomalies(client.id, comparisons), [client.id, comparisons]);

  // Combined-scope item D: the client's own most recently generated real comparison row (never a
  // period_summary — no previous period to synthesize across) — the unified report always reuses
  // this, with no separate period picker for this phase.
  const latestFullComparison = useMemo(() => {
    const comparisonRows = comparisons.filter((c) => c.row_kind === 'comparison');
    if (comparisonRows.length === 0) return null;
    return comparisonRows.slice().sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))[0];
  }, [comparisons]);

  return (
    <div className="space-y-6">
      {canGenerateUnifiedReport && onGenerateUnifiedReport && (
        <UnifiedReportPanel
          latestComparison={latestFullComparison}
          onGenerateUnifiedReport={onGenerateUnifiedReport}
          onEnsureComparison={() => onEnsureComparisonForSummary('comparison')}
          clientCompany={client.company}
        />
      )}

      {canLogSocialMetrics && onLogSocialMetrics && (
        <div className="p-4 rounded-xl border border-pink-900/30 bg-[#161224]/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Share2 className="w-4 h-4 text-pink-400" />
            <span className="text-sm font-bold text-white">Weekly Social Metrics</span>
          </div>
          <button
            onClick={() => setIsLogSocialMetricsOpen(true)}
            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-pink-600 hover:bg-pink-500 text-white transition-all"
          >
            Log This Week's Social Metrics
          </button>
        </div>
      )}

      {isLogSocialMetricsOpen && onLogSocialMetrics && (
        <LogSocialMetricsModal
          clientName={client.name}
          onClose={() => setIsLogSocialMetricsOpen(false)}
          onSubmit={onLogSocialMetrics}
        />
      )}

      {canLogSeoMetrics && onLogSeoMetrics && (
        <div className="p-4 rounded-xl border border-emerald-900/30 bg-[#161224]/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Search className="w-4 h-4 text-emerald-400" />
            <span className="text-sm font-bold text-white">Weekly SEO Metrics</span>
          </div>
          <button
            onClick={() => setIsLogSeoMetricsOpen(true)}
            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white transition-all"
          >
            Log This Week's SEO Metrics
          </button>
        </div>
      )}

      {isLogSeoMetricsOpen && onLogSeoMetrics && (
        <LogSeoMetricsModal
          clientName={client.name}
          onClose={() => setIsLogSeoMetricsOpen(false)}
          onSubmit={onLogSeoMetrics}
        />
      )}

      <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80 space-y-3">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-purple-400" />
          <span>Report Type</span>
        </h3>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => onReportModeChange('comparison')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              reportMode === 'comparison' ? 'bg-purple-600 text-white shadow' : 'bg-stone-900/60 text-stone-400 hover:text-white border border-stone-800'
            }`}
          >
            Comparison Report
          </button>
          <button
            onClick={() => onReportModeChange('period_summary')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              reportMode === 'period_summary' ? 'bg-purple-600 text-white shadow' : 'bg-stone-900/60 text-stone-400 hover:text-white border border-stone-800'
            }`}
          >
            Period Report
          </button>
        </div>
        <p className="text-[11px] text-stone-400">
          {reportMode === 'period_summary'
            ? 'One period, totals only.'
            : 'Compare two periods with deltas.'}
        </p>
      </div>

      <PeriodSelector
        granularity={granularity}
        onGranularityChange={onGranularityChange}
        customCurrentRange={customCurrentRange}
        onCustomCurrentRangeChange={onCustomCurrentRangeChange}
        customPreviousRange={customPreviousRange}
        onCustomPreviousRangeChange={onCustomPreviousRangeChange}
        canGenerate={canGenerate}
        isGenerating={isGeneratingComparison}
        onGenerate={onGenerateComparison}
        singlePeriod={reportMode === 'period_summary'}
      />

      {canGenerate && onGenerateAiSummary && (
        <DirectAiSummaryPanel
          mode={reportMode}
          onEnsureComparison={() => onEnsureComparisonForSummary(reportMode)}
          onGenerateAiSummary={onGenerateAiSummary}
          viewerServiceFilter={viewerServiceFilter}
        />
      )}

      {/* Past comparisons */}
      <div className="space-y-3">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-emerald-400" />
          <span>Comparisons ({comparisons.length})</span>
        </h3>

        {comparisons.length === 0 ? (
          <p className="text-xs text-stone-500 py-4 text-center">No comparisons generated yet for this client.</p>
        ) : (
          comparisons.map((cmp) => (
            <ComparisonCard
              key={cmp.id}
              comparison={cmp}
              canGenerateReport={canGenerateReport}
              isGeneratingReport={generatingReportForComparisonId === cmp.id}
              onGenerateReport={() => onGenerateReport(cmp)}
              onGenerateAiSummary={onGenerateAiSummary}
              viewerServiceFilter={viewerServiceFilter}
              anomalyFlags={anomalyResult?.latestComparisonId === cmp.id ? anomalyResult.flags : undefined}
            />
          ))
        )}
      </div>

      {/* Monthly report draft (Module 9): auto-compiled from this client's period summary +
          briefs + task completion, requiring explicit approval before it counts as final. */}
      {canGenerateMonthlyDraft && (
        <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-purple-400" />
                <span>Monthly Report Draft</span>
              </h3>
              <p className="text-[11px] text-stone-400 mt-0.5">
                Auto-compiles this month's performance, briefs, and task delivery into one document. Requires
                approval before it's final.
              </p>
            </div>
            <button
              onClick={onGenerateMonthlyDraft}
              disabled={isGeneratingDraft}
              className="px-3.5 py-1.5 rounded-xl text-xs font-bold text-white shadow-md hover:opacity-90 disabled:opacity-50 transition-all shrink-0"
              style={{ background: 'var(--gradient-badge)', border: '1px solid var(--border-strong)' }}
            >
              {isGeneratingDraft ? 'Generating...' : 'Generate Monthly Draft'}
            </button>
          </div>
        </div>
      )}

      {/* Filed reports */}
      <div className="space-y-3">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <FileText className="w-4 h-4 text-purple-400" />
          <span>Filed Reports ({reports.length})</span>
        </h3>
        <FiledReportsList
          reports={reports}
          comparisons={comparisons}
          clients={[]}
          users={users}
          onSelectReport={(r) => (r.type === 'client' && r.comparison_id ? setSelectedDraftReport(r) : undefined)}
        />
      </div>

      {selectedDraftReport && (
        <MonthlyReportDraftView
          client={client}
          report={selectedDraftReport}
          comparison={comparisons.find((c) => c.id === selectedDraftReport.comparison_id) || null}
          briefs={briefs}
          tasks={tasks}
          briefFieldSchemas={briefFieldSchemas}
          canApprove={canApproveReport}
          onApprove={async () => {
            await onApproveReport(selectedDraftReport.id);
            setSelectedDraftReport(null);
          }}
          onClose={() => setSelectedDraftReport(null)}
          viewerServiceFilter={viewerServiceFilter}
        />
      )}
    </div>
  );
};
