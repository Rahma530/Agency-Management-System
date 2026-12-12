import React, { useMemo } from 'react';
import {
  UserRecord,
  ClientRecord,
  CampaignRecord,
  TaskRecord,
  TaskAssigneeRecord,
  SocialInsightRecord,
  SeoInsightRecord,
  AssignmentRecord,
  BriefRecord,
} from '../types/database';
import { AppModuleId } from '../data/roles';
import { ExecutiveDashboard } from './dashboards/ExecutiveDashboard';
import { HeadOfTechnicalDashboard } from './dashboards/HeadOfTechnicalDashboard';
import { TeamLeadDashboard } from './dashboards/TeamLeadDashboard';
import { ClientKpiOverview } from './dashboards/ClientKpiOverview';
import { resolveClientsForSubject } from '../lib/reportingEngine';

// Role router for Module 5's dashboards. Executive, AM Team Lead, and AM Agent receive the shared
// client KPI overview over their resolver-scoped client set; existing department comparison and
// team-lead operational content remains role-specific. AI Engineer was de-privileged out of its
// former head_of_technical-equivalent dashboard landing at the owner's explicit request (see
// permissions.ts's header comment) — it no longer has 'dashboard' in its allowedModules at all
// (data/roles.ts), so this component is unreachable for it in practice.
interface DashboardHubProps {
  currentUser: UserRecord;
  users: UserRecord[];
  clients: ClientRecord[];
  campaigns: CampaignRecord[];
  tasks: TaskRecord[];
  // Needed by getUserCapacityData's own UNION formula — see src/lib/capacity.ts.
  taskAssignees: TaskAssigneeRecord[];
  socialInsights: SocialInsightRecord[];
  seoInsights: SeoInsightRecord[];
  assignments: AssignmentRecord[];
  briefs: BriefRecord[];
  onNavigateToModule?: (module: AppModuleId, prefillAssigneeName?: string) => void;
  // On-demand backfill for social_insights/seo_insights beyond App.tsx's default rolling window
  // (TREND_INSIGHTS_WINDOW_DAYS) — see App.tsx's ensureSocialInsightsSince/ensureSeoInsightsSince
  // and DepartmentComparisonPanel's own effect that calls these with its granularity picker's
  // resolved period start. Optional so a caller that hasn't wired this still renders.
  onEnsureSocialInsightsSince?: (sinceIso: string) => void;
  onEnsureSeoInsightsSince?: (sinceIso: string) => void;
}

export const DashboardHub: React.FC<DashboardHubProps> = ({
  currentUser,
  users,
  clients,
  campaigns,
  tasks,
  taskAssignees,
  socialInsights,
  seoInsights,
  assignments,
  briefs,
  onNavigateToModule,
  onEnsureSocialInsightsSince,
  onEnsureSeoInsightsSince,
}) => {
  const scopedClients = useMemo(
    () => resolveClientsForSubject(currentUser, clients, assignments),
    [currentUser, clients, assignments]
  );

  if (currentUser.role === 'executive') {
    return (
      <ExecutiveDashboard
        clients={scopedClients}
        campaigns={campaigns}
        tasks={tasks}
        taskAssignees={taskAssignees}
        assignments={assignments}
        socialInsights={socialInsights}
        seoInsights={seoInsights}
        users={users}
        onEnsureSocialInsightsSince={onEnsureSocialInsightsSince}
        onEnsureSeoInsightsSince={onEnsureSeoInsightsSince}
      />
    );
  }

  if (currentUser.role === 'head_of_technical') {
    return (
      <HeadOfTechnicalDashboard
        clients={scopedClients}
        campaigns={campaigns}
        tasks={tasks}
        taskAssignees={taskAssignees}
        assignments={assignments}
        socialInsights={socialInsights}
        seoInsights={seoInsights}
        users={users}
        onEnsureSocialInsightsSince={onEnsureSocialInsightsSince}
        onEnsureSeoInsightsSince={onEnsureSeoInsightsSince}
      />
    );
  }

  if (currentUser.role === 'am_team_lead') {
    return (
      <TeamLeadDashboard
        currentUser={currentUser}
        users={users}
        clients={clients}
        scopedClients={scopedClients}
        assignments={assignments}
        tasks={tasks}
        taskAssignees={taskAssignees}
        briefs={briefs}
        onNavigateToModule={onNavigateToModule}
      />
    );
  }

  if (currentUser.role === 'am_agent') {
    return <ClientKpiOverview clients={scopedClients} />;
  }

  if (
    currentUser.role === 'media_buying_team_lead' ||
    currentUser.role === 'seo_team_lead' ||
    currentUser.role === 'social_media_team_lead'
  ) {
    return (
      <TeamLeadDashboard
        currentUser={currentUser}
        users={users}
        clients={clients}
        assignments={assignments}
        tasks={tasks}
        taskAssignees={taskAssignees}
        briefs={briefs}
        onNavigateToModule={onNavigateToModule}
      />
    );
  }

  return (
    <div className="p-8 text-center rounded-2xl border" style={{ background: 'var(--gradient-card)', borderColor: 'var(--border-medium)' }}>
      <p className="text-xs text-stone-400">No dashboard is configured for your role.</p>
    </div>
  );
};
