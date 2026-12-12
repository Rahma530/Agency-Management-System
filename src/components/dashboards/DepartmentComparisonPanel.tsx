import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, Gauge } from 'lucide-react';
import {
  ClientRecord,
  CampaignRecord,
  TaskRecord,
  TaskAssigneeRecord,
  AssignmentRecord,
  SocialInsightRecord,
  SeoInsightRecord,
  UserRecord,
  ServiceType,
} from '../../types/database';
import {
  ComparisonGranularity,
  resolveComparisonPeriods,
  resolveDepartmentClients,
  aggregateMediaBuyingMetrics,
  aggregateSeoMetrics,
  aggregateSocialMetrics,
} from '../../lib/reportingEngine';
import { getUserCapacityData } from '../../lib/capacity';
import { isActiveEmployee } from '../../lib/permissions';

const GRANULARITY_OPTIONS: { value: ComparisonGranularity; label: string }[] = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'yearly', label: 'Yearly' },
];

const DEPARTMENTS: { service: ServiceType; team: string; label: string; accent: string }[] = [
  { service: 'media_buying', team: 'Media Buying', label: 'Media Buying', accent: '#38bdf8' },
  { service: 'seo', team: 'SEO', label: 'SEO', accent: '#34d399' },
  { service: 'social_media', team: 'Social Media', label: 'Social Media', accent: '#f472b6' },
];

const avg = (values: number[]): number | null =>
  values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;

// Every metric a single department's client-facing service produces (spend/ROAS, delivery rate,
// engagement) uses a different unit, so none of them are directly comparable to another
// department's — that's what the "headline" card is for (context, not comparison). The actual
// cross-department comparison uses capacity utilization, normalized to 0-100 and computed
// per-employee elsewhere in the app (capacity.ts), then averaged here across each department's
// own employees.
interface DepartmentRow {
  service: ServiceType;
  label: string;
  accent: string;
  clientCount: number;
  headline: { label: string; value: string }[];
  avgCapacityUtilization: number | null;
}

export const DepartmentComparisonPanel: React.FC<{
  clients: ClientRecord[];
  campaigns: CampaignRecord[];
  tasks: TaskRecord[];
  // Needed by getUserCapacityData's own UNION formula — see src/lib/capacity.ts.
  taskAssignees: TaskAssigneeRecord[];
  assignments: AssignmentRecord[];
  socialInsights: SocialInsightRecord[];
  seoInsights: SeoInsightRecord[];
  users: UserRecord[];
  services?: ServiceType[]; // omit to show all 3 technical departments
  // On-demand backfill for social_insights/seo_insights beyond App.tsx's default rolling window
  // (TREND_INSIGHTS_WINDOW_DAYS) — see the effect below. Optional so a caller that hasn't wired
  // this still renders (it would just never see insight rows older than the default window).
  onEnsureSocialInsightsSince?: (sinceIso: string) => void;
  onEnsureSeoInsightsSince?: (sinceIso: string) => void;
}> = ({
  clients, campaigns, tasks, taskAssignees, assignments, socialInsights, seoInsights, users, services,
  onEnsureSocialInsightsSince, onEnsureSeoInsightsSince,
}) => {
  const [granularity, setGranularity] = useState<ComparisonGranularity>('monthly');
  const period = useMemo(() => resolveComparisonPeriods(granularity).current, [granularity]);

  // App.tsx only keeps a rolling window of social_insights/seo_insights in memory by default (see
  // TREND_INSIGHTS_WINDOW_DAYS in App.tsx) — sized from this panel's own worst case ('yearly' =
  // the current calendar year to date, at most ~366 days), so today this is mostly a no-op. It's
  // still the right general fix (matching ReportsHub's identical pattern for reports/
  // client_comparisons): whichever period this picker resolves to loads exactly that period's own
  // data on demand, instead of depending on a fixed margin to keep covering every future case
  // (e.g. if 'yearly' here is ever changed to also need the prior year for a real trend line).
  // A no-op once the relevant range is already covered (checked inside the ensure* callbacks
  // themselves against App.tsx's own bookkeeping), so safe to fire on every granularity change.
  useEffect(() => {
    onEnsureSocialInsightsSince?.(period.range.start);
    onEnsureSeoInsightsSince?.(period.range.start);
  }, [period.range.start, onEnsureSocialInsightsSince, onEnsureSeoInsightsSince]);

  const departments = services ? DEPARTMENTS.filter((d) => services.includes(d.service)) : DEPARTMENTS;

  const rows: DepartmentRow[] = useMemo(() => {
    return departments.map(({ service, team, label, accent }) => {
      const deptClients = resolveDepartmentClients(service, clients);
      const clientIds = deptClients.map((c) => c.id);

      let headline: { label: string; value: string }[];
      if (service === 'media_buying') {
        const m = aggregateMediaBuyingMetrics(campaigns, clientIds, period.range);
        headline = [
          { label: 'ROAS', value: m.roas !== null ? `${m.roas}x` : 'N/A' },
          { label: 'Spend', value: `${m.spend.toLocaleString()} SAR` },
          { label: 'Conversions', value: `${m.conversions}` },
        ];
      } else if (service === 'seo') {
        const m = aggregateSeoMetrics(tasks, seoInsights, clientIds, period.range);
        headline = [
          { label: 'Completed Tasks', value: `${m.completed_tasks}` },
          { label: 'On-Time Rate (delivery)', value: m.on_time_rate !== null ? `${m.on_time_rate}%` : 'N/A' },
        ];
      } else {
        const m = aggregateSocialMetrics(socialInsights, clientIds, period.range);
        headline = [
          { label: 'Engagement Rate', value: m.engagement_rate !== null ? `${Math.round(m.engagement_rate * 100) / 100}%` : 'N/A' },
          { label: 'Reach', value: m.reach !== null ? `${Math.round(m.reach).toLocaleString()}` : 'N/A' },
        ];
      }

      const deptUsers = users.filter((u) => u.team === team && isActiveEmployee(u));
      const capacityRates = deptUsers
        .map((u) => getUserCapacityData(u, clients, tasks, taskAssignees, assignments))
        .filter((d) => !d.isUntracked)
        .map((d) => d.utilizationRate);

      return {
        service,
        label,
        accent,
        clientCount: deptClients.length,
        headline,
        avgCapacityUtilization: avg(capacityRates),
      };
    });
  }, [departments, clients, campaigns, tasks, taskAssignees, assignments, socialInsights, seoInsights, users, period, granularity]);

  return (
    <div className="department-comparison p-4 rounded-2xl border space-y-4" style={{ background: 'var(--gradient-card)', borderColor: 'var(--border-soft)' }}>
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-purple-400" />
          <h3 className="text-sm font-bold text-white">Department Performance Comparison</h3>
        </div>
        <div className="flex items-center gap-1 p-1 rounded-lg bg-stone-900 border border-stone-800">
          {GRANULARITY_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => setGranularity(opt.value)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all ${
                granularity === opt.value ? 'bg-purple-600/40 text-white' : 'text-stone-400 hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
      <p className="text-[10px] text-stone-500 -mt-2">{period.label}</p>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {rows.map((row) => (
          <div key={row.service} className="p-3.5 rounded-xl border border-stone-800 bg-stone-900/60 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wide" style={{ color: row.accent }}>
                {row.label}
              </h4>
              <span className="text-[10px] text-stone-400 font-mono">{row.clientCount} clients</span>
            </div>

            <div className="space-y-1">
              {row.headline.map((h) => (
                <div key={h.label} className="flex items-center justify-between text-[11px]">
                  <span className="text-stone-400">{h.label}</span>
                  <span className="font-mono font-bold text-stone-200">{h.value}</span>
                </div>
              ))}
            </div>

            <div className="pt-2 border-t border-stone-800 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-stone-400 flex items-center gap-1">
                  <Gauge className="w-3 h-3" /> Capacity Utilization
                </span>
                <span className="font-mono font-bold text-white">
                  {row.avgCapacityUtilization !== null ? `${row.avgCapacityUtilization}%` : 'N/A'}
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
