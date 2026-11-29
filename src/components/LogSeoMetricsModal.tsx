import React from 'react';
import { Search } from 'lucide-react';
import { WeeklyMetricsEntryModal } from './WeeklyMetricsEntryModal';

interface LogSeoMetricsModalProps {
  clientName: string;
  onClose: () => void;
  onSubmit: (
    weekStartDate: string,
    metrics: { organic_traffic: number | null; keywords_top10_count: number | null; backlinks_acquired: number | null }
  ) => Promise<void>;
}

// Weekly manual-entry form for seo_insights (organic_traffic / keywords_top10_count /
// backlinks_acquired) — the write path this table exists for (see
// 20261028000000_seo_insights.sql). Additive alongside the existing task-derived delivery proxy
// (completed_tasks/on_time_rate): this is what gives SEO a real performance signal, not just a
// delivery one. No platform selector, unlike LogSocialMetricsModal.tsx — SEO isn't multi-platform
// the way paid media/social are, so one row per client+week is enough. Mirrors it exactly
// otherwise: always upserts (onConflict: client_id, week_start_date) rather than plain-inserting,
// since re-entering an already-logged week should overwrite it, not create a duplicate row.
//
// This is now a thin wrapper around the shared WeeklyMetricsEntryModal shell (consolidated with
// LogSocialMetricsModal.tsx via a full-codebase duplication audit — see that shared component's
// own header comment). This component's own exported name and props are unchanged, so every
// existing caller (ClientDashboard.tsx) needs no changes.
export const LogSeoMetricsModal: React.FC<LogSeoMetricsModalProps> = ({ clientName, onClose, onSubmit }) => (
  <WeeklyMetricsEntryModal
    clientName={clientName}
    title="Log This Week's SEO Metrics"
    icon={<Search className="w-4 h-4 text-emerald-400" />}
    fields={[
      { key: 'organic_traffic', label: 'Organic Traffic', placeholder: 'e.g. 4200', min: '0', step: '1' },
      { key: 'keywords_top10_count', label: 'Keywords in Top 10', placeholder: 'e.g. 18', min: '0', step: '1' },
      { key: 'backlinks_acquired', label: 'Backlinks Acquired', placeholder: 'e.g. 5', min: '0', step: '1' },
    ]}
    footerNote="Leave any field blank if not known yet. Submitting again for the same week overwrites that week's numbers rather than creating a duplicate entry."
    onClose={onClose}
    onSubmit={(weekStartDate, metrics) =>
      onSubmit(weekStartDate, {
        organic_traffic: metrics.organic_traffic,
        keywords_top10_count: metrics.keywords_top10_count,
        backlinks_acquired: metrics.backlinks_acquired,
      })
    }
  />
);
