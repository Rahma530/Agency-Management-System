import React, { useState } from 'react';
import { Share2 } from 'lucide-react';
import { WeeklyMetricsEntryModal } from './WeeklyMetricsEntryModal';

type SocialPlatform = 'facebook' | 'instagram' | 'tiktok' | 'x' | 'linkedin';

const PLATFORM_OPTIONS: { value: SocialPlatform; label: string }[] = [
  { value: 'instagram', label: 'Instagram' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'tiktok', label: 'TikTok' },
  { value: 'x', label: 'X (Twitter)' },
  { value: 'linkedin', label: 'LinkedIn' },
];

interface LogSocialMetricsModalProps {
  clientName: string;
  onClose: () => void;
  onSubmit: (
    platform: SocialPlatform,
    weekStartDate: string,
    metrics: { reach: number | null; engagement_rate: number | null; follower_growth: number | null }
  ) => Promise<void>;
}

// Weekly manual-entry form for social_insights (reach / engagement_rate / follower_growth) — the
// write path this table never had (see 20261025000000_social_insights_weekly_manual_entry.sql).
// Mirrors CapacityManagement.tsx's "Log New Capacity Reading" modal shape, but always upserts
// (onConflict: client_id, platform, week_start_date) rather than plain-inserting, since an agent
// editing an already-entered week's numbers should overwrite them, not create a duplicate row.
//
// This is now a thin wrapper around the shared WeeklyMetricsEntryModal shell (consolidated with
// LogSeoMetricsModal.tsx via a full-codebase duplication audit — see that shared component's own
// header comment). This component's own exported name and props are unchanged, so every existing
// caller (ClientDashboard.tsx) needs no changes. The platform picker (the one piece of UI this form
// has that LogSeoMetricsModal doesn't) is passed down as the shared shell's generic extraSelector.
export const LogSocialMetricsModal: React.FC<LogSocialMetricsModalProps> = ({ clientName, onClose, onSubmit }) => {
  const [platform, setPlatform] = useState<SocialPlatform>('instagram');

  return (
    <WeeklyMetricsEntryModal
      clientName={clientName}
      title="Log This Week's Social Metrics"
      icon={<Share2 className="w-4 h-4 text-pink-400" />}
      extraSelector={{
        label: 'Platform',
        value: platform,
        options: PLATFORM_OPTIONS,
        onChange: (value) => setPlatform(value as SocialPlatform),
      }}
      fields={[
        { key: 'reach', label: 'Reach', placeholder: 'e.g. 42000', min: '0' },
        { key: 'engagement_rate', label: 'Engagement Rate (%)', placeholder: 'e.g. 3.4', min: '0', step: '0.01' },
        {
          key: 'follower_growth',
          label: 'Follower Growth',
          placeholder: 'e.g. 150 (or -20)',
          step: '1',
          helperText: 'Net new followers this week — negative values are allowed.',
        },
      ]}
      footerNote="Submitting again for the same platform and week overwrites that week's numbers rather than creating a duplicate entry."
      onClose={onClose}
      onSubmit={(weekStartDate, metrics) =>
        onSubmit(platform, weekStartDate, {
          reach: metrics.reach,
          engagement_rate: metrics.engagement_rate,
          follower_growth: metrics.follower_growth,
        })
      }
    />
  );
};
