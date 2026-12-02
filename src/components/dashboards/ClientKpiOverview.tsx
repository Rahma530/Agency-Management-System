import React, { useMemo, useState } from 'react';
import { Ban, Building2, DollarSign, HelpCircle, PauseCircle, TrendingDown, UserPlus, Users } from 'lucide-react';
import { ClientRecord } from '../../types/database';
import { isCurrentlyActiveClient, isPausedClient } from '../../lib/clientStatus';
import { ComparisonGranularity, resolveComparisonPeriods } from '../../lib/reportingEngine';
import { getTodayStr } from '../../lib/employeeWork';

const CHURN_GRANULARITY_OPTIONS: { value: ComparisonGranularity; label: string }[] = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'yearly', label: 'Yearly' },
];

type OnboardingPeriodMode = 'month' | 'range';

const getCurrentMonthStr = (): string => getTodayStr().slice(0, 7); // YYYY-MM, browser-local

// day 0 of "next month" rolls back to the last day of the target month -- avoids a per-month
// days-in-month lookup table.
const monthBounds = (monthStr: string): { start: string; end: string } => {
  const [yearStr, monthNumStr] = monthStr.split('-');
  const year = Number(yearStr);
  const month = Number(monthNumStr);
  const lastDay = new Date(year, month, 0).getDate();
  return { start: `${monthStr}-01`, end: `${monthStr}-${String(lastDay).padStart(2, '0')}` };
};

const StatTile: React.FC<{
  label: string;
  value: string | number;
  icon: React.ComponentType<{ className?: string }>;
  caption?: string;
  accent?: string;
}> = ({ label, value, icon: Icon, caption, accent }) => (
  <div className="p-4 rounded-xl bg-stone-900/60 border border-stone-800">
    <div className="flex items-center justify-between text-stone-400 mb-1.5">
      <span className="text-[11px] font-semibold">{label}</span>
      <Icon className="w-4 h-4" style={accent ? { color: accent } : undefined} />
    </div>
    <p className="text-2xl font-bold" style={{ color: accent || 'var(--text-hi)' }}>
      {value}
    </p>
    {caption && <p className="text-[10px] text-stone-500 mt-1">{caption}</p>}
  </div>
);

export const ClientKpiOverview: React.FC<{ clients: ClientRecord[] }> = ({ clients }) => {
  const [churnGranularity, setChurnGranularity] = useState<ComparisonGranularity>('monthly');

  // Revenue and client counts are current-snapshot figures, not period-comparable — there's no
  // invoice/payment history in this schema, only each client's present contract_value/status.
  const statusCounts = useMemo(() => {
    const counts: Record<ClientRecord['status'], number> = { onboarding: 0, active: 0, paused: 0, renewal: 0, closed: 0 };
    clients.forEach((client) => {
      counts[client.status] = (counts[client.status] || 0) + 1;
    });
    return counts;
  }, [clients]);

  // Decision (Module 13): paused clients still count toward MRR — they're intentionally halted,
  // not de-billed — so this stays broader than isCurrentlyActiveClient (which excludes paused).
  const mrr = useMemo(
    () =>
      clients
        .filter((client) => client.status === 'active' || client.status === 'renewal' || client.status === 'paused')
        .reduce((sum, client) => sum + (client.contract_value || 0), 0),
    [clients]
  );

  // Preserve the Executive dashboard's existing churn semantics: current snapshot status,
  // churned_at in the selected period, and created_at as the period-start denominator proxy.
  const churnStats = useMemo(() => {
    const period = resolveComparisonPeriods(churnGranularity).current;
    const existedAtStart = clients.filter((client) => (client.created_at || '') < period.range.start);
    const churnedInPeriod = clients.filter(
      (client) =>
        client.status === 'closed' &&
        client.churned_at &&
        client.churned_at >= period.range.start &&
        client.churned_at <= period.range.end
    );
    const legacyChurned = clients.filter((client) => client.status === 'closed' && !client.churned_at);
    const rate = existedAtStart.length > 0
      ? Math.round((churnedInPeriod.length / existedAtStart.length) * 1000) / 10
      : null;
    return {
      periodLabel: period.label,
      rate,
      churnedInPeriod: churnedInPeriod.length,
      base: existedAtStart.length,
      legacyChurned: legacyChurned.length,
    };
  }, [clients, churnGranularity]);

  const [onboardingMode, setOnboardingMode] = useState<OnboardingPeriodMode>('month');
  const [onboardingMonth, setOnboardingMonth] = useState<string>(getCurrentMonthStr());
  const [onboardingRangeStart, setOnboardingRangeStart] = useState<string>(
    () => monthBounds(getCurrentMonthStr()).start
  );
  const [onboardingRangeEnd, setOnboardingRangeEnd] = useState<string>(
    () => monthBounds(getCurrentMonthStr()).end
  );

  const onboardingPeriod = useMemo(
    () => (onboardingMode === 'month' ? monthBounds(onboardingMonth) : { start: onboardingRangeStart, end: onboardingRangeEnd }),
    [onboardingMode, onboardingMonth, onboardingRangeStart, onboardingRangeEnd]
  );

  // "New Clients" = onboarded (start_date) inside the selected period. "Total/Active/Hold" are
  // the client base as of the period's end date (every client onboarded on or before that date),
  // so the 4 numbers read as one coherent snapshot: "this is where the client base stood by the
  // end of <period>, and this many of them joined during it."
  // Caveat (deliberate, not an oversight): Active/Hold reflect each client's CURRENT status, not
  // their status AS OF that past date -- this schema has no client-status-history table, so an
  // exact historical status breakdown isn't derivable from the data available.
  //
  // start_date is nullable in the schema, and BulkClientUploadModal deliberately stores a blank
  // upload cell as null ("unknown join date") rather than guessing a date nobody entered (see its
  // own comment on that choice). Such clients can't be placed into -- or excluded from -- any
  // date-bound bucket above without fabricating a date, so they're counted separately below
  // (unknownJoinDate) instead of being silently dropped from "Total Clients" as if they didn't
  // exist. unknownJoinDate is NOT period-bound (there's no date to filter it by) -- it's a
  // standing data-quality count, same regardless of which period is selected.
  const onboardingStats = useMemo(() => {
    const { start, end } = onboardingPeriod;
    const asOfPeriodEnd = clients.filter((client) => !!client.start_date && client.start_date <= end);
    const newInPeriod = asOfPeriodEnd.filter((client) => (client.start_date as string) >= start);
    const unknownJoinDate = clients.filter((client) => !client.start_date);
    // Mirrors "New Clients" (onboarded inside the period) but for the other end of the lifecycle:
    // clients actually closed (churned_at set) inside the selected period -- same churned_at field
    // churnStats already uses above, so this stays consistent with the Churn Rate card's semantics.
    const closedInPeriod = clients.filter(
      (client) => client.status === 'closed' && !!client.churned_at && client.churned_at >= start && client.churned_at <= end
    );
    return {
      totalAsOfEnd: asOfPeriodEnd.length,
      activeAsOfEnd: asOfPeriodEnd.filter(isCurrentlyActiveClient).length,
      holdAsOfEnd: asOfPeriodEnd.filter(isPausedClient).length,
      newInPeriod: newInPeriod.length,
      closedInPeriod: closedInPeriod.length,
      unknownJoinDate: unknownJoinDate.length,
    };
  }, [clients, onboardingPeriod]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
      <StatTile
        label="Monthly Recurring Revenue"
        value={`${mrr.toLocaleString()} SAR`}
        icon={DollarSign}
        accent="var(--roas-good)"
        caption="Active + Renewal + Paused contract value, current snapshot"
      />
      <StatTile
        label="Active Clients"
        value={clients.filter(isCurrentlyActiveClient).length}
        icon={Building2}
        caption={`${statusCounts.onboarding} onboarding, ${statusCounts.paused} paused`}
      />
      <StatTile
        label="Total Clients"
        value={clients.length}
        icon={Users}
        caption="All statuses, current snapshot"
      />
      {/* Owner's 2026-12-02 request: Closed used to only be a caption line inside Total Clients —
          now its own card, same tile grid, visible to every role this component already renders
          for (executive/head_of_technical, am_team_lead, am_agent — see DashboardHub.tsx/
          TeamLeadDashboard.tsx, unchanged by this). */}
      <StatTile
        label="Closed Clients"
        value={statusCounts.closed}
        icon={Ban}
        accent="var(--roas-bad)"
        caption={`${clients.length > 0 ? Math.round((statusCounts.closed / clients.length) * 100) : 0}% of total, all-time`}
      />
      <div className="p-4 rounded-xl bg-stone-900/60 border border-stone-800">
        <div className="flex items-center justify-between text-stone-400 mb-1.5">
          <span className="text-[11px] font-semibold">Churn Rate</span>
          <TrendingDown className="w-4 h-4" style={{ color: 'var(--roas-bad)' }} />
        </div>
        <p className="text-2xl font-bold" style={{ color: 'var(--roas-bad)' }}>
          {churnStats.rate !== null ? `${churnStats.rate}%` : 'N/A'}
        </p>
        <p className="text-[10px] text-stone-500 mt-1">
          {churnStats.churnedInPeriod} of {churnStats.base} clients, {churnStats.periodLabel}
        </p>
        <div className="flex items-center gap-1 mt-2">
          {CHURN_GRANULARITY_OPTIONS.map((option) => (
            <button
              key={option.value}
              onClick={() => setChurnGranularity(option.value)}
              className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all ${
                churnGranularity === option.value ? 'bg-purple-600/40 text-white' : 'text-stone-500 hover:text-white'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
    </div>

      <div className="p-4 rounded-xl bg-stone-900/60 border border-stone-800">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <span className="text-[11px] font-semibold text-stone-400">Client Onboarding</span>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <button
                onClick={() => setOnboardingMode('month')}
                className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all ${
                  onboardingMode === 'month' ? 'bg-purple-600/40 text-white' : 'text-stone-500 hover:text-white'
                }`}
              >
                Month
              </button>
              <button
                onClick={() => setOnboardingMode('range')}
                className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all ${
                  onboardingMode === 'range' ? 'bg-purple-600/40 text-white' : 'text-stone-500 hover:text-white'
                }`}
              >
                Custom Range
              </button>
            </div>
            {onboardingMode === 'month' ? (
              <input
                type="month"
                value={onboardingMonth}
                onChange={(e) => e.target.value && setOnboardingMonth(e.target.value)}
                className="bg-stone-950 border border-stone-800 rounded px-2 py-1 text-[11px] text-stone-200"
              />
            ) : (
              <div className="flex items-center gap-1">
                <input
                  type="date"
                  value={onboardingRangeStart}
                  max={onboardingRangeEnd}
                  onChange={(e) => e.target.value && setOnboardingRangeStart(e.target.value)}
                  className="bg-stone-950 border border-stone-800 rounded px-2 py-1 text-[11px] text-stone-200"
                />
                <span className="text-stone-600 text-[10px]">to</span>
                <input
                  type="date"
                  value={onboardingRangeEnd}
                  min={onboardingRangeStart}
                  onChange={(e) => e.target.value && setOnboardingRangeEnd(e.target.value)}
                  className="bg-stone-950 border border-stone-800 rounded px-2 py-1 text-[11px] text-stone-200"
                />
              </div>
            )}
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
          <StatTile
            label="Total Clients"
            value={onboardingStats.totalAsOfEnd}
            icon={Users}
            caption={`Onboarded on/before ${onboardingPeriod.end}`}
          />
          <StatTile
            label="Active"
            value={onboardingStats.activeAsOfEnd}
            icon={Building2}
            accent="var(--roas-good)"
            caption="Current status, of the above"
          />
          <StatTile
            label="Hold"
            value={onboardingStats.holdAsOfEnd}
            icon={PauseCircle}
            accent="var(--lilac)"
            caption="Paused, current status"
          />
          <StatTile
            label="New Clients"
            value={onboardingStats.newInPeriod}
            icon={UserPlus}
            accent="var(--purple-light)"
            caption={`Onboarded ${onboardingPeriod.start} → ${onboardingPeriod.end}`}
          />
          {/* Owner's 2026-12-02 follow-up: wants the Closed Clients card inside this date-range
              section too, not just the snapshot grid above -- scoped to churned_at within the
              selected period, same field/semantics the Churn Rate card above already uses. */}
          <StatTile
            label="Closed"
            value={onboardingStats.closedInPeriod}
            icon={Ban}
            accent="var(--roas-bad)"
            caption={`Closed ${onboardingPeriod.start} → ${onboardingPeriod.end}`}
          />
          <StatTile
            label="Unknown Join Date"
            value={onboardingStats.unknownJoinDate}
            icon={HelpCircle}
            caption="No start_date on record -- excluded from the counts above"
          />
        </div>
      </div>
    </div>
  );
};
