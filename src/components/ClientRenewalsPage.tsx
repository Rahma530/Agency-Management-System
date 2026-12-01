// AM Renewal page (reworked 2026-11-19 — see PR #327 and this follow-up).
//
// Purpose (owner's own words): track which clients each AM personally brought in and renewed —
// NOT clients Sales registered, even if assigned to the same AM. A client only counts here when
// it carries am_renewal_registered_by (set exclusively by this page's own "New Client" event,
// never inferred from role/sales_owner_id — see 20270115000000_am_renewal_scope.sql).
//
// Visibility: an am_agent sees only clients they personally registered here. An am_team_lead sees
// their own plus every client registered here by an agent who reports to them (users.manager_id).
// executive/head_of_technical see everyone, with an "Agent" filter to narrow by one AM.
//
// Structure: a single "Register Event" button opens one of three flows (owner's own naming):
//   Event 1 — Renewal: search ANY of the AM's own clients (not just what's currently listed —
//     a renewal can be early or late) and log a payment against the client's current cycle.
//   Event 2 — New Client: the ordinary, full client-registration form, tagged so the result shows
//     up here from now on.
//   Event 3 — Upsell: search a client and add a service to their package, optionally raising
//     renewal_value — not a payment, so it never touches client_renewal_payments.
//
// Tabs (2026-11-19 rework): "Achievements" comes first — every client with a payment logged for
// the open cycle, full or partial, the completed side of the page. "Due" comes second — clients
// not yet renewed this cycle, filtered by a manually-picked date range rather than a hardcoded
// "this calendar month" window, since the AM (not a fixed rule) decides the period they're
// working. "Team Performance" is its own third tab.
//
// Light/dark theme: this file intentionally uses only the Tailwind classes the app's light-mode
// compatibility layer (src/index.css, the `[data-theme='light']` block) already knows how to
// re-theme — bg-stone-900/800 family, border-stone-700/800 family, text-stone-200..500, and solid
// bg-purple-600/700 + text-white for buttons/badges — rather than one-off hex literals, so this
// page needs no page-specific CSS to look right in both themes.

import React, { useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, Clock, Search, Upload, Users as UsersIcon } from 'lucide-react';
import {
  ClientRecord,
  ClientRenewalEventRecord,
  ClientRenewalPaymentRecord,
  ClientUpsellRecord,
  RenewalEmployeeTargetRecord,
  RenewalPaymentChannel,
  ServiceType,
  UserRecord,
} from '../types/database';
import { getClientServices, getClientCustomServices, SERVICE_LABELS, CLIENT_SERVICE_OPTIONS } from '../lib/clientServices';
import { splitClientServices } from '../lib/clientServices';

const PAYMENT_CHANNEL_LABELS: Record<RenewalPaymentChannel, string> = {
  mahdy: 'Mahdy',
  masry: 'Masry',
  tabby: 'Tabby',
  tamara: 'Tamara',
  kesra: 'Kesra',
};

const DURATION_OPTIONS: { value: 1 | 3 | 6 | 12; label: string }[] = [
  { value: 1, label: '1 month' },
  { value: 3, label: '3 months' },
  { value: 6, label: '6 months' },
  { value: 12, label: '1 year' },
];

const CORE_SERVICE_FILTERS: ServiceType[] = ['seo', 'social_media', 'media_buying', 'interface', 'creation'];

interface ClientRenewalsPageProps {
  clients: ClientRecord[];
  clientRenewalPayments: ClientRenewalPaymentRecord[];
  // Every past confirmed renewal (confirm_client_renewal RPC), keyed by client_id — same map
  // App.tsx already builds and passes to ServiceBriefsRoutingView/ClientDashboard. Each client's
  // own array arrives pre-sorted renewal_sequence ascending (see App.tsx's
  // refreshClientRenewalEvents, which orders it server-side).
  clientRenewalEventsByClientId: Record<string, ClientRenewalEventRecord[]>;
  renewalEmployeeTargets: RenewalEmployeeTargetRecord[];
  users: UserRecord[];
  currentUser: UserRecord;
  canManageTargets: boolean;
  onRecordRenewalPayment: (
    clientId: string,
    input: {
      renewalValue: number;
      amountPaid: number;
      paymentChannel: RenewalPaymentChannel;
      renewalDurationMonths: 1 | 3 | 6 | 12;
      transferScreenshot: File;
      nextRenewalDate: string;
      newContract?: File | null;
    }
  ) => Promise<void>;
  onSetEmployeeTarget: (employeeId: string, month: string, targetValue: number) => Promise<void>;
  onRecordUpsell: (
    clientId: string,
    patch: { services: ServiceType[]; other_services: string[]; renewal_value?: number }
  ) => Promise<void>;
  onOpenNewClientEvent?: () => void;
  // Edit/delete for every row type this page itself creates — Renewal, Payment, and Upsell alike
  // (2026-12-01: delete behaves as a normal feature on every row, not a latest-only special case
  // for Renewal events).
  onUpdateRenewalEvent: (eventId: string, patch: { completed_target_date: string; actual_renewal_date: string }) => Promise<void>;
  onDeleteRenewalEvent: (eventId: string) => Promise<void>;
  onUpdateRenewalPayment: (
    paymentId: string,
    patch: {
      renewalValue: number;
      amountPaid: number;
      paymentChannel: RenewalPaymentChannel;
      renewalDurationMonths: 1 | 3 | 6 | 12;
    }
  ) => Promise<void>;
  onDeleteRenewalPayment: (paymentId: string) => Promise<void>;
  // client_upsells (2026-12-01) — history of Upsell events; see 20270214000000_client_upsells_history.sql.
  clientUpsells: ClientUpsellRecord[];
  onUpdateUpsell: (upsellId: string, patch: { newRenewalValue: number | null; note: string }) => Promise<void>;
  onDeleteUpsell: (upsellId: string) => Promise<void>;
}

const currentMonthKey = () => new Date().toISOString().slice(0, 7); // "2026-11"
const cycleSequence = (client: ClientRecord) => (client.renewal_history_count ?? 0) + 1;

// First/last day of the current month, in the same yyyy-mm-dd shape as client.renewal_date — only
// the STARTING values for the manual date-range pickers below, never recomputed after that; the
// AM can move them to any period they're actually working.
const firstDayOfThisMonth = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10);
};
const lastDayOfThisMonth = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).toISOString().slice(0, 10);
};

export const ClientRenewalsPage: React.FC<ClientRenewalsPageProps> = ({
  clients,
  clientRenewalPayments,
  clientRenewalEventsByClientId,
  renewalEmployeeTargets,
  users,
  currentUser,
  canManageTargets,
  onRecordRenewalPayment,
  onSetEmployeeTarget,
  onRecordUpsell,
  onOpenNewClientEvent,
  onUpdateRenewalEvent,
  onDeleteRenewalEvent,
  onUpdateRenewalPayment,
  onDeleteRenewalPayment,
  clientUpsells,
  onUpdateUpsell,
  onDeleteUpsell,
}) => {
  const isManagement = currentUser.role === 'executive' || currentUser.role === 'head_of_technical';
  const isTeamLead = currentUser.role === 'am_team_lead';

  const [agentFilter, setAgentFilter] = useState<string>('');
  const [serviceFilter, setServiceFilter] = useState<ServiceType | ''>('');
  const [durationFilter, setDurationFilter] = useState<1 | 3 | 6 | 12 | ''>('');
  // "Due" no longer means "this calendar month" — the AM picks the period by hand (owner's
  // 2026-11-19 request: "we're the ones who decide the period"). Starts pre-filled to the current
  // month purely as a convenient default, never re-derived after that.
  const [dueDateFrom, setDueDateFrom] = useState(firstDayOfThisMonth());
  const [dueDateTo, setDueDateTo] = useState(lastDayOfThisMonth());
  const [activeSubTab, setActiveSubTab] = useState<'achievements' | 'due' | 'performance'>('due');
  const [isEventMenuOpen, setIsEventMenuOpen] = useState(false);
  const [renewalSearchOpen, setRenewalSearchOpen] = useState(false);
  const [upsellSearchOpen, setUpsellSearchOpen] = useState(false);
  const [paymentClientId, setPaymentClientId] = useState<string | null>(null);
  const [upsellClientId, setUpsellClientId] = useState<string | null>(null);
  const [historyClientId, setHistoryClientId] = useState<string | null>(null);
  const [paymentHistoryClientId, setPaymentHistoryClientId] = useState<string | null>(null);
  const [upsellHistoryClientId, setUpsellHistoryClientId] = useState<string | null>(null);
  // Anchor point for the Record Payment / Upsell popovers — set to the triggering button's
  // position so the popover opens right where the AM clicked, in place of a centered modal
  // (owner's 2026-11-19 request: "no need for a form in the middle of the screen, let me record
  // it right where the cell is"). Falls back to a fixed point for the search-first Renewal/Upsell
  // Events, which have no specific row to anchor to.
  const [popoverAnchor, setPopoverAnchor] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Agents this viewer may act on behalf of / see: themselves, or (team lead) their direct
  // reports, or (management) everyone.
  const visibleAgentIds = useMemo(() => {
    if (isManagement) return null; // null = no restriction
    if (isTeamLead) {
      const reportIds = users.filter((u) => u.role === 'am_agent' && u.manager_id === currentUser.id).map((u) => u.id);
      return new Set([currentUser.id, ...reportIds]);
    }
    return new Set([currentUser.id]);
  }, [isManagement, isTeamLead, users, currentUser.id]);

  const agentOptions = useMemo(() => {
    if (isManagement) return users.filter((u) => u.role === 'am_agent' || u.role === 'am_team_lead');
    if (isTeamLead) return users.filter((u) => u.role === 'am_agent' && u.manager_id === currentUser.id);
    return [];
  }, [isManagement, isTeamLead, users, currentUser.id]);

  // The AM Renewal client pool: every client this AM is responsible for right now (am_agent_id —
  // same scoping used everywhere else in the app, e.g. AMQueue/MyWorkHub), not only the ones they
  // personally registered through this page's own "New Client" event. am_renewal_registered_by
  // still tags which of those were self-added (shown as a badge below) rather than restricting
  // the list — owner's 2026-11-19 clarification: renewal tracking covers everyone assigned to the
  // AM, including clients Sales originally registered and simply assigned to them.
  const amRenewalClients = useMemo(() => {
    return clients.filter((c) => {
      if (!c.am_agent_id) return false;
      if (visibleAgentIds && !visibleAgentIds.has(c.am_agent_id)) return false;
      if (agentFilter && c.am_agent_id !== agentFilter) return false;
      return true;
    });
  }, [clients, visibleAgentIds, agentFilter]);

  const paidForCycle = (client: ClientRecord) => {
    const seq = cycleSequence(client);
    return clientRenewalPayments
      .filter((p) => p.client_id === client.id && p.renewal_sequence === seq)
      .reduce((sum, p) => sum + p.amount_paid, 0);
  };

  const hasCyclePayment = (client: ClientRecord) => {
    const seq = cycleSequence(client);
    return clientRenewalPayments.some((p) => p.client_id === client.id && p.renewal_sequence === seq);
  };

  const latestDuration = (client: ClientRecord): 1 | 3 | 6 | 12 | null => {
    const payments = clientRenewalPayments
      .filter((p) => p.client_id === client.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return payments[0]?.renewal_duration_months ?? null;
  };

  // Most clients have no client_renewal_payments row yet (renewal_value/duration only get set
  // once a payment is logged through this page), so fall back to the client's existing contract
  // fields — the real figures already on record for them — instead of showing a blank dash for
  // every client who hasn't been through a Renewal event here yet.
  const effectiveRenewalValue = (client: ClientRecord): number | null =>
    client.renewal_value ?? client.contract_value ?? null;

  const effectiveDurationMonths = (client: ClientRecord): number | null =>
    latestDuration(client) ?? client.contract_duration_months ?? null;

  const formatDuration = (months: number | null): string => {
    if (months == null) return '—';
    const standard = DURATION_OPTIONS.find((d) => d.value === months);
    if (standard) return standard.label;
    return months === 1 ? '1 month' : `${months} months`;
  };

  const remainingForCycle = (client: ClientRecord) => {
    const value = effectiveRenewalValue(client);
    if (value == null) return null;
    return Math.max(0, value - paidForCycle(client));
  };

  const matchesServiceFilter = (client: ClientRecord) =>
    !serviceFilter || getClientServices(client).includes(serviceFilter);

  const matchesDurationFilter = (client: ClientRecord) =>
    !durationFilter || effectiveDurationMonths(client) === durationFilter;

  // "Due": not yet renewed this cycle, and (when the AM has set one) within the manually-picked
  // date range — an empty bound means that side is unrestricted.
  const dueClients = useMemo(() => {
    return amRenewalClients.filter((c) => {
      if (hasCyclePayment(c)) return false;
      if (!c.renewal_date) return false;
      if (dueDateFrom && c.renewal_date < dueDateFrom) return false;
      if (dueDateTo && c.renewal_date > dueDateTo) return false;
      return matchesServiceFilter(c) && matchesDurationFilter(c);
    });
  }, [amRenewalClients, clientRenewalPayments, serviceFilter, durationFilter, dueDateFrom, dueDateTo]);

  // "Achievements": everything already renewed this cycle — full or partial payment, owner's own
  // rule — with no date restriction, since this tab is the completed record, not a working queue.
  const achievedClients = useMemo(() => {
    return amRenewalClients.filter((c) => hasCyclePayment(c) && matchesServiceFilter(c) && matchesDurationFilter(c));
  }, [amRenewalClients, clientRenewalPayments, serviceFilter, durationFilter]);

  const rows = activeSubTab === 'due' ? dueClients : activeSubTab === 'achievements' ? achievedClients : [];

  // Service filter stats: of every AM-Renewal client this viewer can see, how many currently
  // carry the selected service (whether they started with it or an Upsell event added it) —
  // getClientServices already reflects any Upsell merge, so this needs no separate tracking.
  const serviceStats = useMemo(() => {
    if (!serviceFilter) return null;
    const total = amRenewalClients.length;
    const count = amRenewalClients.filter((c) => getClientServices(c).includes(serviceFilter)).length;
    return { count, total, pct: total === 0 ? 0 : Math.round((count / total) * 100) };
  }, [amRenewalClients, serviceFilter]);

  const month = currentMonthKey();
  const employeeStats = useMemo(() => {
    const scopedIds = visibleAgentIds ? Array.from(visibleAgentIds) : agentOptions.map((u) => u.id);
    const achievedByEmployee = new Map<string, number>();
    clientRenewalPayments
      .filter((p) => p.payment_date.slice(0, 7) === month && (!visibleAgentIds || visibleAgentIds.has(p.recorded_by)))
      .forEach((p) => {
        achievedByEmployee.set(p.recorded_by, (achievedByEmployee.get(p.recorded_by) || 0) + p.amount_paid);
      });

    // When an Agent filter is set, show ONLY that agent — not that agent plus every other
    // employee who happens to have a target set for this month (the earlier bug: Farah kept
    // showing up alongside Malak because the target-holder list was merged in unconditionally,
    // regardless of the filter).
    const ids = agentFilter
      ? new Set([agentFilter])
      : new Set([
          ...scopedIds,
          ...renewalEmployeeTargets
            .filter((t) => t.month.slice(0, 7) === month && (!visibleAgentIds || visibleAgentIds.has(t.employee_id)))
            .map((t) => t.employee_id),
        ]);

    const rows = Array.from(ids).map((employeeId) => {
      const user = users.find((u) => u.id === employeeId);
      const target = renewalEmployeeTargets.find((t) => t.employee_id === employeeId && t.month.slice(0, 7) === month);
      return {
        employeeId,
        name: user?.name || employeeId,
        isTeamLead: user?.role === 'am_team_lead',
        achieved: achievedByEmployee.get(employeeId) || 0,
        target: target?.target_value ?? null,
      };
    });

    // Team Leads listed first (owner's request — e.g. Shahd, as team lead, should appear at the
    // top with a "(TL)" tag), everyone else keeps their existing relative order after that.
    return rows.sort((a, b) => Number(b.isTeamLead) - Number(a.isTeamLead));
  }, [clientRenewalPayments, renewalEmployeeTargets, users, month, visibleAgentIds, agentOptions, agentFilter]);

  // Quick Target/Achieved summary shown on the Due and Achievements tabs (not just buried inside
  // the separate Team Performance tab) — owner's 2026-11-19 request. Sums every employee this
  // viewer can currently see (a single row when an Agent filter is set, the viewer's own row plus
  // reports for a Team Lead, everyone for management).
  const targetAchievedSummary = useMemo(() => {
    const totalAchieved = employeeStats.reduce((sum, row) => sum + row.achieved, 0);
    const totalTarget = employeeStats.reduce((sum, row) => sum + (row.target ?? 0), 0);
    return { totalAchieved, totalTarget };
  }, [employeeStats]);

  const paymentClient = paymentClientId ? clients.find((c) => c.id === paymentClientId) : null;
  const upsellClient = upsellClientId ? clients.find((c) => c.id === upsellClientId) : null;
  const historyClient = historyClientId ? clients.find((c) => c.id === historyClientId) : null;
  const paymentHistoryClient = paymentHistoryClientId ? clients.find((c) => c.id === paymentHistoryClientId) : null;
  const upsellHistoryClient = upsellHistoryClientId ? clients.find((c) => c.id === upsellHistoryClientId) : null;

  // Default anchor for popovers triggered from the search-first flows (Renewal/Upsell Events),
  // which have no specific row to anchor to — placed just under the top bar, roughly centered.
  const defaultPopoverAnchor = () => ({
    x: typeof window !== 'undefined' ? Math.max(16, window.innerWidth / 2 - 170) : 0,
    y: 180,
  });

  return (
    <div className="space-y-6">
      {/* Top bar: filters + Register Event */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl border border-stone-800/60 bg-stone-900/60 shadow-lg">
        <div className="flex flex-wrap items-end gap-2.5">
          {(isManagement || isTeamLead) && (
            <select
              value={agentFilter}
              onChange={(e) => setAgentFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg text-xs bg-stone-900/50 border border-stone-700/50 text-stone-200 focus:outline-none focus:ring-1 focus:ring-purple-500/50"
            >
              <option value="">All Agents</option>
              {agentOptions.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          )}
          <select
            value={serviceFilter}
            onChange={(e) => setServiceFilter(e.target.value as ServiceType | '')}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-stone-900/50 border border-stone-700/50 text-stone-200 focus:outline-none focus:ring-1 focus:ring-purple-500/50"
          >
            <option value="">All Services</option>
            {CORE_SERVICE_FILTERS.map((s) => (
              <option key={s} value={s}>
                {SERVICE_LABELS[s]}
              </option>
            ))}
          </select>
          <select
            value={durationFilter}
            onChange={(e) => setDurationFilter((e.target.value ? Number(e.target.value) : '') as 1 | 3 | 6 | 12 | '')}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-stone-900/50 border border-stone-700/50 text-stone-200 focus:outline-none focus:ring-1 focus:ring-purple-500/50"
          >
            <option value="">All Durations</option>
            {DURATION_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          {activeSubTab === 'due' && (
            <>
              <label className="flex flex-col text-[10px] text-stone-500">
                Due from
                <input
                  type="date"
                  value={dueDateFrom}
                  onChange={(e) => setDueDateFrom(e.target.value)}
                  className="mt-0.5 px-2 py-1.5 rounded-lg text-xs bg-stone-900/50 border border-stone-700/50 text-stone-200"
                />
              </label>
              <label className="flex flex-col text-[10px] text-stone-500">
                Due to
                <input
                  type="date"
                  value={dueDateTo}
                  onChange={(e) => setDueDateTo(e.target.value)}
                  className="mt-0.5 px-2 py-1.5 rounded-lg text-xs bg-stone-900/50 border border-stone-700/50 text-stone-200"
                />
              </label>
            </>
          )}
          {serviceStats && (
            <span className="text-[11px] px-2 py-1.5 rounded-full bg-purple-700 text-white">
              {SERVICE_LABELS[serviceFilter as ServiceType]}: {serviceStats.count}/{serviceStats.total} ({serviceStats.pct}%)
            </span>
          )}
        </div>

        <div className="relative">
          <button
            onClick={() => setIsEventMenuOpen((v) => !v)}
            className="px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-purple-700 hover:bg-purple-600 shadow-sm hover:shadow-md transition-all flex items-center gap-1.5"
          >
            Register Event <ChevronDown className="w-3.5 h-3.5" />
          </button>
          {isEventMenuOpen && (
            // Anchored to the right edge of the button (not the left) and capped to the viewport
            // width, so it never runs off-screen when the button sits near the right edge of a
            // narrow or zoomed-in layout — the earlier left-0/w-56 version did exactly that.
            <div className="absolute right-0 mt-1.5 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-stone-700/50 bg-stone-900 shadow-2xl z-20 overflow-hidden">
              <button
                onClick={() => {
                  setIsEventMenuOpen(false);
                  setRenewalSearchOpen(true);
                }}
                className="w-full text-left px-3.5 py-2.5 hover:bg-purple-900/20 transition-colors"
              >
                <span className="block text-xs font-bold text-stone-100">Renewal</span>
                <span className="block text-[11px] text-stone-400">Log a payment for an existing client</span>
              </button>
              <button
                onClick={() => {
                  setIsEventMenuOpen(false);
                  onOpenNewClientEvent?.();
                }}
                className="w-full text-left px-3.5 py-2.5 hover:bg-purple-900/20 transition-colors"
              >
                <span className="block text-xs font-bold text-stone-100">New Client</span>
                <span className="block text-[11px] text-stone-400">Register a client you brought in</span>
              </button>
              <button
                onClick={() => {
                  setIsEventMenuOpen(false);
                  setUpsellSearchOpen(true);
                }}
                className="w-full text-left px-3.5 py-2.5 hover:bg-purple-900/20 transition-colors"
              >
                <span className="block text-xs font-bold text-stone-100">Upsell</span>
                <span className="block text-[11px] text-stone-400">Add a service to a client's package</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Sub-tabs — segmented control. Achievements first, then Due, then Team Performance
          (owner's 2026-11-19 ordering request). */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-stone-900/40 border border-stone-800/60">
          <button
            onClick={() => setActiveSubTab('achievements')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              activeSubTab === 'achievements' ? 'bg-purple-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            Achievements ({achievedClients.length})
          </button>
          <button
            onClick={() => setActiveSubTab('due')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              activeSubTab === 'due' ? 'bg-purple-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            Due ({dueClients.length})
          </button>
          {(isManagement || isTeamLead) && (
            <button
              onClick={() => setActiveSubTab('performance')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                activeSubTab === 'performance' ? 'bg-purple-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              Team Performance
            </button>
          )}
        </div>

        {activeSubTab !== 'performance' && (
          <div className="flex items-center gap-2 text-[11px]">
            <span className="px-2.5 py-1 rounded-full bg-stone-900/50 border border-stone-700/50 text-stone-300">
              Target: <span className="font-bold text-stone-100">{targetAchievedSummary.totalTarget.toLocaleString()}</span>
            </span>
            <span className="px-2.5 py-1 rounded-full bg-stone-900/50 border border-stone-700/50 text-emerald-400">
              Achieved: <span className="font-bold">{targetAchievedSummary.totalAchieved.toLocaleString()}</span>
            </span>
          </div>
        )}
      </div>

      {/* Client list — Due / Achievements */}
      {activeSubTab !== 'performance' && (
        <div className="rounded-2xl border border-stone-800/60 bg-stone-900/60 shadow-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-stone-400 border-b border-stone-800/60 bg-stone-900/40">
                <th className="p-3.5">Client</th>
                <th className="p-3.5">Renewal Date</th>
                <th className="p-3.5">Renewal History</th>
                <th className="p-3.5">Duration</th>
                <th className="p-3.5">Renewal Value</th>
                <th className="p-3.5">Upsells</th>
                <th className="p-3.5">Paid</th>
                <th className="p-3.5">Remaining</th>
                <th className="p-3.5">Team Size</th>
                <th className="p-3.5">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((client) => {
                const remaining = remainingForCycle(client);
                const hasRemaining = remaining != null && remaining > 0;
                const renewalValue = effectiveRenewalValue(client);
                return (
                  <tr
                    key={client.id}
                    className={`border-b border-stone-800/40 hover:bg-stone-800/20 transition-colors ${
                      hasRemaining ? 'bg-amber-500/[0.08]' : ''
                    }`}
                  >
                    <td className="p-3.5 font-bold text-stone-200">
                      {client.name}
                      {hasRemaining && <AlertTriangle className="inline-block w-3.5 h-3.5 text-amber-400 ml-1.5" />}
                      {client.am_renewal_registered_by && (
                        <span className="ml-1.5 align-middle px-1.5 py-0.5 rounded-full text-[10px] font-normal bg-purple-700 text-white">
                          Self-added
                        </span>
                      )}
                    </td>
                    <td className="p-3.5 text-stone-300 font-mono text-xs">{client.renewal_date || '—'}</td>
                    <td className="p-3.5 text-stone-300 text-xs">
                      {(() => {
                        const events = clientRenewalEventsByClientId[client.id] || [];
                        if (events.length === 0) {
                          return <span className="text-stone-500">—</span>;
                        }
                        const last = events[events.length - 1];
                        return (
                          <button
                            onClick={(e) => {
                              const rect = e.currentTarget.getBoundingClientRect();
                              setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
                              setHistoryClientId(client.id);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-stone-800/50 hover:bg-stone-700/60 border border-stone-700/40 transition-colors"
                            title="View this client's full renewal history"
                          >
                            <Clock className="w-3 h-3 text-stone-400" />
                            <span className="font-mono">#{last.renewal_sequence}</span>
                            <span className="text-stone-400">· {last.actual_renewal_date}</span>
                          </button>
                        );
                      })()}
                    </td>
                    <td className="p-3.5 text-stone-300 text-xs">{formatDuration(effectiveDurationMonths(client))}</td>
                    <td className="p-3.5 text-stone-200 font-mono">
                      {renewalValue != null ? renewalValue.toLocaleString() : '—'}
                    </td>
                    <td className="p-3.5 text-stone-300 text-xs">
                      {(() => {
                        const count = clientUpsells.filter((u) => u.client_id === client.id).length;
                        if (count === 0) {
                          return <span className="text-stone-500">—</span>;
                        }
                        return (
                          <button
                            onClick={(e) => {
                              const rect = e.currentTarget.getBoundingClientRect();
                              setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
                              setUpsellHistoryClientId(client.id);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-stone-800/50 hover:bg-stone-700/60 border border-stone-700/40 transition-colors"
                            title="View, edit or delete this client's logged upsells"
                          >
                            <span className="font-mono">{count}</span>
                          </button>
                        );
                      })()}
                    </td>
                    <td className="p-3.5 text-emerald-400 font-mono">
                      {clientRenewalPayments.some((p) => p.client_id === client.id) ? (
                        <button
                          onClick={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
                            setPaymentHistoryClientId(client.id);
                          }}
                          className="underline decoration-dotted underline-offset-2 hover:text-emerald-300"
                          title="View, edit or delete this client's logged payments"
                        >
                          {paidForCycle(client).toLocaleString()}
                        </button>
                      ) : (
                        paidForCycle(client).toLocaleString()
                      )}
                    </td>
                    <td className={`p-3.5 font-mono ${hasRemaining ? 'text-amber-400 font-bold' : 'text-stone-400'}`}>
                      {remaining != null ? remaining.toLocaleString() : '—'}
                    </td>
                    <td className="p-3.5 text-stone-300">
                      {(() => {
                        const size = getRenewalTeamSizeSafe(client);
                        return size != null ? (
                          <span className="inline-flex items-center gap-1 text-xs">
                            <UsersIcon className="w-3 h-3" /> {size}
                          </span>
                        ) : (
                          '—'
                        );
                      })()}
                    </td>
                    <td className="p-3.5">
                      <button
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
                          setPaymentClientId(client.id);
                        }}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-white bg-purple-600 hover:bg-purple-500 transition-colors whitespace-nowrap"
                      >
                        Record Payment
                      </button>
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={9} className="p-6 text-center text-stone-500 text-xs">
                    No clients in this view.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Team Performance — its own tab, not shown alongside the client list, and visible only to
          management/Team Lead (an am_agent never sees or can land on this tab). */}
      {activeSubTab === 'performance' && (isManagement || isTeamLead) && (
        <div className="rounded-2xl border border-stone-800/60 bg-stone-900/60 shadow-lg p-4">
          <h3 className="text-sm font-bold text-stone-200 mb-3">Team Performance This Month</h3>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-stone-400 border-b border-stone-800/60">
                <th className="p-2.5">Employee</th>
                <th className="p-2.5">Achieved</th>
                <th className="p-2.5">Target</th>
                {canManageTargets && <th className="p-2.5">Edit Target</th>}
              </tr>
            </thead>
            <tbody>
              {employeeStats.map((row) => (
                <EmployeeTargetRow
                  key={row.employeeId}
                  row={row}
                  month={month}
                  canManageTargets={canManageTargets}
                  onSetEmployeeTarget={onSetEmployeeTarget}
                />
              ))}
              {employeeStats.length === 0 && (
                <tr>
                  <td colSpan={canManageTargets ? 4 : 3} className="p-4 text-center text-stone-500 text-xs">
                    No data for this month yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {renewalSearchOpen && (
        <ClientSearchModal
          title="Select a client to log a renewal for"
          clients={amRenewalClients}
          onClose={() => setRenewalSearchOpen(false)}
          onSelect={(id) => {
            setRenewalSearchOpen(false);
            setPopoverAnchor(defaultPopoverAnchor());
            setPaymentClientId(id);
          }}
        />
      )}

      {upsellSearchOpen && (
        <ClientSearchModal
          title="Select a client to upsell"
          clients={amRenewalClients}
          onClose={() => setUpsellSearchOpen(false)}
          onSelect={(id) => {
            setUpsellSearchOpen(false);
            setPopoverAnchor(defaultPopoverAnchor());
            setUpsellClientId(id);
          }}
        />
      )}

      {paymentClient && (
        <RecordPaymentPopover
          client={paymentClient}
          anchor={popoverAnchor}
          onClose={() => setPaymentClientId(null)}
          onSubmit={async (input) => {
            await onRecordRenewalPayment(paymentClient.id, input);
            setPaymentClientId(null);
          }}
        />
      )}

      {historyClient && (
        <RenewalHistoryPopover
          client={historyClient}
          events={clientRenewalEventsByClientId[historyClient.id] || []}
          anchor={popoverAnchor}
          onClose={() => setHistoryClientId(null)}
          onUpdate={onUpdateRenewalEvent}
          onDelete={onDeleteRenewalEvent}
        />
      )}

      {paymentHistoryClient && (
        <PaymentHistoryPopover
          client={paymentHistoryClient}
          payments={clientRenewalPayments.filter((p) => p.client_id === paymentHistoryClient.id)}
          anchor={popoverAnchor}
          onClose={() => setPaymentHistoryClientId(null)}
          onUpdate={onUpdateRenewalPayment}
          onDelete={onDeleteRenewalPayment}
        />
      )}

      {upsellHistoryClient && (
        <UpsellHistoryPopover
          client={upsellHistoryClient}
          upsells={clientUpsells.filter((u) => u.client_id === upsellHistoryClient.id)}
          anchor={popoverAnchor}
          onClose={() => setUpsellHistoryClientId(null)}
          onUpdate={onUpdateUpsell}
          onDelete={onDeleteUpsell}
        />
      )}

      {upsellClient && (
        <UpsellPopover
          client={upsellClient}
          anchor={popoverAnchor}
          onClose={() => setUpsellClientId(null)}
          onSubmit={async (patch) => {
            await onRecordUpsell(upsellClient.id, patch);
            setUpsellClientId(null);
          }}
        />
      )}
    </div>
  );
};

// getRenewalTeamSize lives in its own module (renewalTeamSizes.ts); imported lazily here via a
// thin wrapper purely to keep this file's top import list shorter — no behavior difference.
import { getRenewalTeamSize as getRenewalTeamSizeSafe } from '../lib/renewalTeamSizes';

const ClientSearchModal: React.FC<{
  title: string;
  clients: ClientRecord[];
  onClose: () => void;
  onSelect: (clientId: string) => void;
}> = ({ title, clients, onClose, onSelect }) => {
  const [query, setQuery] = useState('');
  const filtered = clients.filter((c) => c.name.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md rounded-2xl border border-stone-700/50 bg-stone-900 shadow-2xl p-5 space-y-3">
        <h3 className="text-sm font-bold text-stone-200">{title}</h3>
        <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-stone-900/50 border border-stone-700/50">
          <Search className="w-3.5 h-3.5 text-stone-500" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search your clients..."
            className="flex-1 bg-transparent text-sm text-stone-200 outline-none"
          />
        </div>
        <div className="max-h-64 overflow-y-auto divide-y divide-stone-800/60">
          {filtered.map((c) => (
            <button
              key={c.id}
              onClick={() => onSelect(c.id)}
              className="w-full text-left px-2 py-2 text-sm text-stone-200 hover:bg-purple-900/20 rounded-lg"
            >
              {c.name}
            </button>
          ))}
          {filtered.length === 0 && <p className="text-xs text-stone-500 py-3 text-center">No clients found.</p>}
        </div>
        <div className="flex justify-end">
          <button onClick={onClose} className="px-3 py-1.5 rounded-lg text-xs text-stone-300 bg-stone-800/60">
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

const EmployeeTargetRow: React.FC<{
  row: { employeeId: string; name: string; isTeamLead: boolean; achieved: number; target: number | null };
  month: string;
  canManageTargets: boolean;
  onSetEmployeeTarget: (employeeId: string, month: string, targetValue: number) => Promise<void>;
}> = ({ row, month, canManageTargets, onSetEmployeeTarget }) => {
  const [draft, setDraft] = useState(row.target != null ? String(row.target) : '');
  const [isSaving, setIsSaving] = useState(false);

  const handleSave = async () => {
    const value = Number(draft);
    if (!draft || Number.isNaN(value) || value < 0) return;
    setIsSaving(true);
    try {
      await onSetEmployeeTarget(row.employeeId, `${month}-01`, value);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <tr className="border-b border-stone-800/40">
      <td className="p-2 text-stone-200">
        {row.name}
        {row.isTeamLead && <span className="ml-1.5 text-[10px] font-bold text-purple-400">(TL)</span>}
      </td>
      <td className="p-2 text-emerald-400 font-mono">{row.achieved.toLocaleString()}</td>
      <td className="p-2 text-stone-300 font-mono">{row.target != null ? row.target.toLocaleString() : '—'}</td>
      {canManageTargets && (
        <td className="p-2 flex items-center gap-2">
          <input
            type="number"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="w-24 px-2 py-1 rounded-lg text-xs bg-stone-900/60 border border-stone-700/50 text-stone-200"
          />
          <button
            onClick={handleSave}
            disabled={isSaving}
            className="px-2 py-1 rounded-lg text-[11px] font-bold text-emerald-200 bg-emerald-900/40 hover:bg-emerald-800/60 disabled:opacity-50"
          >
            {isSaving ? '...' : 'Save'}
          </button>
        </td>
      )}
    </tr>
  );
};

// Small floating panel anchored near wherever it was triggered from (a row's button, or a fixed
// point for the search-first flows) instead of a centered modal with a dark full-screen overlay —
// owner's 2026-11-19 request: record it right in place, not in a form in the middle of the
// screen. The backdrop stays transparent so the rest of the table is still visible and clicking
// outside the panel closes it.
// Centered modal, NOT anchored to the triggering button — the old anchor-near-click-position
// version clipped off-screen on short/low browser windows (the popover's own height was never
// accounted for, only a fixed -120px fudge), forcing the AM to zoom out just to reach the submit
// button. anchor is kept as a prop only so call sites don't all need touching, but it's unused for
// placement now: every popover opens centered, capped to the viewport, with its OWN scrollbar —
// the outer flex wrapper never scrolls, so the header/title stays pinned and only the body/fields
// scroll underneath it.
const AnchoredPopover: React.FC<{
  anchor: { x: number; y: number };
  width?: number;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ width = 340, title, onClose, children }) => {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="rounded-2xl border border-stone-700/50 bg-stone-900 shadow-2xl flex flex-col max-h-[90vh] w-full"
        style={{ maxWidth: width }}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-sm font-bold text-stone-200 px-4 pt-4 pb-2 shrink-0">{title}</h3>
        <div className="px-4 pb-4 space-y-3 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
};

// Read-only — every row here is written only by confirm_client_renewal (Client Dashboard's
// "Confirm Renewal" form); there is nothing to edit or delete from this view. Mirrors the
// "Renewal History" list already shown on the Client Dashboard (Client Dates card), just
// surfaced here too so the AM doesn't have to leave this screen to see past renewal dates.
const RenewalHistoryPopover: React.FC<{
  client: ClientRecord;
  events: ClientRenewalEventRecord[];
  anchor: { x: number; y: number };
  onClose: () => void;
  onUpdate: (eventId: string, patch: { completed_target_date: string; actual_renewal_date: string }) => Promise<void>;
  onDelete: (eventId: string) => Promise<void>;
}> = ({ client, events, anchor, onClose, onUpdate, onDelete }) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [targetInput, setTargetInput] = useState('');
  const [confirmedInput, setConfirmedInput] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  return (
    <AnchoredPopover anchor={anchor} width={380} title={`Renewal History — ${client.name}`} onClose={onClose}>
      {events.length === 0 ? (
        <p className="text-xs text-stone-500">No renewals confirmed yet for this client.</p>
      ) : (
        <div className="space-y-1.5">
          {events.map((event) =>
            editingId === event.id ? (
              <div key={event.id} className="bg-black/30 rounded-lg px-2.5 py-2 space-y-2 text-xs">
                <span className="text-stone-300 font-semibold block">Renewal #{event.renewal_sequence}</span>
                <label className="block text-stone-400">
                  Target date
                  <input
                    type="date"
                    value={targetInput}
                    onChange={(e) => setTargetInput(e.target.value)}
                    className="w-full mt-1 px-2 py-1 rounded-lg bg-stone-900/60 border border-stone-700/50 text-stone-200"
                  />
                </label>
                <label className="block text-stone-400">
                  Confirmed date
                  <input
                    type="date"
                    value={confirmedInput}
                    onChange={(e) => setConfirmedInput(e.target.value)}
                    className="w-full mt-1 px-2 py-1 rounded-lg bg-stone-900/60 border border-stone-700/50 text-stone-200"
                  />
                </label>
                <div className="flex items-center justify-end gap-2">
                  <button onClick={() => setEditingId(null)} className="px-2.5 py-1 rounded-lg text-stone-300 bg-stone-800/60">
                    Cancel
                  </button>
                  <button
                    disabled={busyId === event.id}
                    onClick={async () => {
                      if (!targetInput || !confirmedInput) {
                        setError('Both dates are required.');
                        return;
                      }
                      setError('');
                      setBusyId(event.id);
                      try {
                        await onUpdate(event.id, { completed_target_date: targetInput, actual_renewal_date: confirmedInput });
                        setEditingId(null);
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Could not save this renewal record.');
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg font-bold text-white bg-purple-700 hover:bg-purple-600 disabled:opacity-50"
                  >
                    Save
                  </button>
                </div>
              </div>
            ) : (
              <div
                key={event.id}
                className="flex items-center justify-between gap-2 text-xs bg-black/20 rounded-lg px-2.5 py-1.5"
              >
                <div>
                  <span className="text-stone-300 font-semibold block">Renewal #{event.renewal_sequence}</span>
                  <span className="text-stone-400 font-mono">
                    Target {event.completed_target_date} · Confirmed {event.actual_renewal_date}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => {
                      setEditingId(event.id);
                      setTargetInput(event.completed_target_date);
                      setConfirmedInput(event.actual_renewal_date);
                      setError('');
                    }}
                    className="px-2 py-1 rounded-lg text-stone-300 bg-stone-800/60 hover:bg-stone-700/60"
                  >
                    Edit
                  </button>
                  <button
                    disabled={busyId === event.id}
                    title="Delete this renewal record"
                    onClick={async () => {
                      if (!window.confirm(`Delete Renewal #${event.renewal_sequence} for "${client.name}"? This cannot be undone.`)) return;
                      setBusyId(event.id);
                      setError('');
                      try {
                        await onDelete(event.id);
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Could not delete this renewal record.');
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="px-2 py-1 rounded-lg text-rose-300 bg-rose-950/40 hover:bg-rose-900/50 disabled:opacity-30"
                  >
                    Delete
                  </button>
                </div>
              </div>
            )
          )}
        </div>
      )}
      {error && <p className="text-xs text-rose-400">{error}</p>}
    </AnchoredPopover>
  );
};

// Edit only touches an upsell record's own stored new_renewal_value/note — services_added/
// other_services_added are never editable here (they're a computed diff of what actually
// happened to the client row at the time, not a free-text field — see record_client_upsell in
// 20270214000000_client_upsells_history.sql). Delete removes only this historical row; it never
// re-touches the client's live services/renewal_value (the service, once added, stays part of
// the client's package — undoing that is a separate, explicit action).
const UpsellHistoryPopover: React.FC<{
  client: ClientRecord;
  upsells: ClientUpsellRecord[];
  anchor: { x: number; y: number };
  onClose: () => void;
  onUpdate: (upsellId: string, patch: { newRenewalValue: number | null; note: string }) => Promise<void>;
  onDelete: (upsellId: string) => Promise<void>;
}> = ({ client, upsells, anchor, onClose, onUpdate, onDelete }) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [valueInput, setValueInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const sorted = upsells.slice().sort((a, b) => b.created_at.localeCompare(a.created_at));

  const describeAdditions = (u: ClientUpsellRecord) => {
    const parts: string[] = [];
    if (u.services_added.length > 0) {
      parts.push(u.services_added.map((s) => SERVICE_LABELS[s] || s).join(', '));
    }
    if (u.other_services_added.length > 0) {
      parts.push(u.other_services_added.join(', '));
    }
    return parts.length > 0 ? parts.join(' + ') : 'Renewal value change only';
  };

  return (
    <AnchoredPopover anchor={anchor} width={380} title={`Upsell History — ${client.name}`} onClose={onClose}>
      {sorted.length === 0 ? (
        <p className="text-xs text-stone-500">No upsells recorded yet for this client.</p>
      ) : (
        <div className="space-y-1.5">
          {sorted.map((upsell) =>
            editingId === upsell.id ? (
              <div key={upsell.id} className="bg-black/30 rounded-lg px-2.5 py-2 space-y-2 text-xs">
                <span className="text-stone-300 font-semibold block">{upsell.upsell_date} · {describeAdditions(upsell)}</span>
                <label className="block text-stone-400">
                  New renewal value
                  <input
                    type="number"
                    value={valueInput}
                    onChange={(e) => setValueInput(e.target.value)}
                    className="w-full mt-1 px-2 py-1 rounded-lg bg-stone-900/60 border border-stone-700/50 text-stone-200"
                  />
                </label>
                <label className="block text-stone-400">
                  Note
                  <input
                    type="text"
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    className="w-full mt-1 px-2 py-1 rounded-lg bg-stone-900/60 border border-stone-700/50 text-stone-200"
                  />
                </label>
                <div className="flex items-center justify-end gap-2">
                  <button onClick={() => setEditingId(null)} className="px-2.5 py-1 rounded-lg text-stone-300 bg-stone-800/60">
                    Cancel
                  </button>
                  <button
                    disabled={busyId === upsell.id}
                    onClick={async () => {
                      setError('');
                      setBusyId(upsell.id);
                      try {
                        await onUpdate(upsell.id, {
                          newRenewalValue: valueInput ? Number(valueInput) : null,
                          note: noteInput,
                        });
                        setEditingId(null);
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Could not save this upsell record.');
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg font-bold text-white bg-purple-700 hover:bg-purple-600 disabled:opacity-50"
                  >
                    Save
                  </button>
                </div>
              </div>
            ) : (
              <div
                key={upsell.id}
                className="flex items-center justify-between gap-2 text-xs bg-black/20 rounded-lg px-2.5 py-1.5"
              >
                <div>
                  <span className="text-stone-300 font-semibold block">{upsell.upsell_date} · {describeAdditions(upsell)}</span>
                  <span className="text-stone-400 font-mono">
                    {upsell.previous_renewal_value != null ? upsell.previous_renewal_value.toLocaleString() : '—'} →{' '}
                    {upsell.new_renewal_value != null ? upsell.new_renewal_value.toLocaleString() : '—'}
                    {upsell.note ? ` · ${upsell.note}` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => {
                      setEditingId(upsell.id);
                      setValueInput(upsell.new_renewal_value != null ? String(upsell.new_renewal_value) : '');
                      setNoteInput(upsell.note || '');
                      setError('');
                    }}
                    className="px-2 py-1 rounded-lg text-stone-300 bg-stone-800/60 hover:bg-stone-700/60"
                  >
                    Edit
                  </button>
                  <button
                    disabled={busyId === upsell.id}
                    title="Delete this upsell record"
                    onClick={async () => {
                      if (!window.confirm(`Delete this upsell record for "${client.name}"? This only removes the log entry — the service added stays part of the client's package. This cannot be undone.`)) return;
                      setBusyId(upsell.id);
                      setError('');
                      try {
                        await onDelete(upsell.id);
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Could not delete this upsell record.');
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="px-2 py-1 rounded-lg text-rose-300 bg-rose-950/40 hover:bg-rose-900/50 disabled:opacity-30"
                  >
                    Delete
                  </button>
                </div>
              </div>
            )
          )}
        </div>
      )}
      {error && <p className="text-xs text-rose-400">{error}</p>}
    </AnchoredPopover>
  );
};

// Edits the ledger fields only — never the uploaded screenshot/contract, client_id, recorded_by
// or created_at (see update_client_renewal_payment in 20270213000000_am_renewal_crud.sql, which
// whitelists exactly these four columns). Deleting a payment removes its Storage files first
// (same order as the existing contract-delete flow), then the metadata row — if the Storage
// removal fails, the row is deliberately left in place rather than deleting a row whose files
// are now orphaned.
const PaymentHistoryPopover: React.FC<{
  client: ClientRecord;
  payments: ClientRenewalPaymentRecord[];
  anchor: { x: number; y: number };
  onClose: () => void;
  onUpdate: (
    paymentId: string,
    patch: {
      renewalValue: number;
      amountPaid: number;
      paymentChannel: RenewalPaymentChannel;
      renewalDurationMonths: 1 | 3 | 6 | 12;
    }
  ) => Promise<void>;
  onDelete: (paymentId: string) => Promise<void>;
}> = ({ client, payments, anchor, onClose, onUpdate, onDelete }) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [valueInput, setValueInput] = useState('');
  const [paidInput, setPaidInput] = useState('');
  const [channelInput, setChannelInput] = useState<RenewalPaymentChannel>('kesra');
  const [durationInput, setDurationInput] = useState<1 | 3 | 6 | 12>(1);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const sorted = payments.slice().sort((a, b) => b.created_at.localeCompare(a.created_at));

  return (
    <AnchoredPopover anchor={anchor} width={380} title={`Payment History — ${client.name}`} onClose={onClose}>
      {sorted.length === 0 ? (
        <p className="text-xs text-stone-500">No payments logged yet for this client.</p>
      ) : (
        <div className="space-y-1.5">
          {sorted.map((payment) =>
            editingId === payment.id ? (
              <div key={payment.id} className="bg-black/30 rounded-lg px-2.5 py-2 space-y-2 text-xs">
                <span className="text-stone-300 font-semibold block">Renewal #{payment.renewal_sequence} · {payment.payment_date}</span>
                <label className="block text-stone-400">
                  Renewal value
                  <input
                    type="number"
                    value={valueInput}
                    onChange={(e) => setValueInput(e.target.value)}
                    className="w-full mt-1 px-2 py-1 rounded-lg bg-stone-900/60 border border-stone-700/50 text-stone-200"
                  />
                </label>
                <label className="block text-stone-400">
                  Amount paid
                  <input
                    type="number"
                    value={paidInput}
                    onChange={(e) => setPaidInput(e.target.value)}
                    className="w-full mt-1 px-2 py-1 rounded-lg bg-stone-900/60 border border-stone-700/50 text-stone-200"
                  />
                </label>
                <label className="block text-stone-400">
                  Paid to
                  <select
                    value={channelInput}
                    onChange={(e) => setChannelInput(e.target.value as RenewalPaymentChannel)}
                    className="w-full mt-1 px-2 py-1 rounded-lg bg-stone-900/60 border border-stone-700/50 text-stone-200"
                  >
                    {(Object.keys(PAYMENT_CHANNEL_LABELS) as RenewalPaymentChannel[]).map((c) => (
                      <option key={c} value={c}>
                        {PAYMENT_CHANNEL_LABELS[c]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-stone-400">
                  Renewal duration
                  <select
                    value={durationInput}
                    onChange={(e) => setDurationInput(Number(e.target.value) as 1 | 3 | 6 | 12)}
                    className="w-full mt-1 px-2 py-1 rounded-lg bg-stone-900/60 border border-stone-700/50 text-stone-200"
                  >
                    {DURATION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex items-center justify-end gap-2">
                  <button onClick={() => setEditingId(null)} className="px-2.5 py-1 rounded-lg text-stone-300 bg-stone-800/60">
                    Cancel
                  </button>
                  <button
                    disabled={busyId === payment.id}
                    onClick={async () => {
                      const valueNum = Number(valueInput);
                      const paidNum = Number(paidInput);
                      if (!valueInput || Number.isNaN(valueNum) || valueNum <= 0) {
                        setError('Renewal value must be a positive amount.');
                        return;
                      }
                      if (!paidInput || Number.isNaN(paidNum) || paidNum <= 0) {
                        setError('Amount paid must be a positive amount.');
                        return;
                      }
                      setError('');
                      setBusyId(payment.id);
                      try {
                        await onUpdate(payment.id, {
                          renewalValue: valueNum,
                          amountPaid: paidNum,
                          paymentChannel: channelInput,
                          renewalDurationMonths: durationInput,
                        });
                        setEditingId(null);
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Could not save this payment record.');
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg font-bold text-white bg-purple-700 hover:bg-purple-600 disabled:opacity-50"
                  >
                    Save
                  </button>
                </div>
              </div>
            ) : (
              <div
                key={payment.id}
                className="flex items-center justify-between gap-2 text-xs bg-black/20 rounded-lg px-2.5 py-1.5"
              >
                <div>
                  <span className="text-stone-300 font-semibold block">
                    Renewal #{payment.renewal_sequence} · {payment.payment_date}
                  </span>
                  <span className="text-stone-400 font-mono">
                    {payment.amount_paid.toLocaleString()} / {payment.renewal_value.toLocaleString()} ·{' '}
                    {PAYMENT_CHANNEL_LABELS[payment.payment_channel]}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => {
                      setEditingId(payment.id);
                      setValueInput(String(payment.renewal_value));
                      setPaidInput(String(payment.amount_paid));
                      setChannelInput(payment.payment_channel);
                      setDurationInput(payment.renewal_duration_months);
                      setError('');
                    }}
                    className="px-2 py-1 rounded-lg text-stone-300 bg-stone-800/60 hover:bg-stone-700/60"
                  >
                    Edit
                  </button>
                  <button
                    disabled={busyId === payment.id}
                    onClick={async () => {
                      if (!window.confirm(`Delete this payment (${payment.amount_paid.toLocaleString()}) for "${client.name}"? This also removes its uploaded files. This cannot be undone.`)) return;
                      setBusyId(payment.id);
                      setError('');
                      try {
                        await onDelete(payment.id);
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Could not delete this payment.');
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="px-2 py-1 rounded-lg text-rose-300 bg-rose-950/40 hover:bg-rose-900/50 disabled:opacity-30"
                  >
                    Delete
                  </button>
                </div>
              </div>
            )
          )}
        </div>
      )}
      {error && <p className="text-xs text-rose-400">{error}</p>}
    </AnchoredPopover>
  );
};

const RecordPaymentPopover: React.FC<{
  client: ClientRecord;
  anchor: { x: number; y: number };
  onClose: () => void;
  onSubmit: (input: {
    renewalValue: number;
    amountPaid: number;
    paymentChannel: RenewalPaymentChannel;
    renewalDurationMonths: 1 | 3 | 6 | 12;
    transferScreenshot: File;
    nextRenewalDate: string;
    newContract?: File | null;
  }) => Promise<void>;
}> = ({ client, anchor, onClose, onSubmit }) => {
  const [renewalValue, setRenewalValue] = useState(
    client.renewal_value != null ? String(client.renewal_value) : client.contract_value != null ? String(client.contract_value) : ''
  );
  const [amountPaid, setAmountPaid] = useState('');
  const [paymentChannel, setPaymentChannel] = useState<RenewalPaymentChannel>('kesra');
  const [duration, setDuration] = useState<1 | 3 | 6 | 12>(1);
  // Next renewal date is deliberately left blank — never pre-filled/auto-calculated (owner's
  // explicit decision: the real date can slip from what duration-math would predict).
  const [nextRenewalDate, setNextRenewalDate] = useState('');
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [contractChoice, setContractChoice] = useState<'keep' | 'new'>('keep');
  const [newContract, setNewContract] = useState<File | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async () => {
    const valueNum = Number(renewalValue);
    const paidNum = Number(amountPaid);
    if (!renewalValue || Number.isNaN(valueNum) || valueNum <= 0) {
      setError('Renewal value is required.');
      return;
    }
    if (!amountPaid || Number.isNaN(paidNum) || paidNum <= 0) {
      setError('Amount paid is required.');
      return;
    }
    if (!screenshot) {
      setError('A transfer screenshot is required.');
      return;
    }
    if (!nextRenewalDate) {
      setError('The next renewal date is required.');
      return;
    }
    if (contractChoice === 'new' && !newContract) {
      setError('Please choose a new contract file, or switch back to "Keep existing contract".');
      return;
    }
    setError('');
    setIsSaving(true);
    try {
      await onSubmit({
        renewalValue: valueNum,
        amountPaid: paidNum,
        paymentChannel,
        renewalDurationMonths: duration,
        transferScreenshot: screenshot,
        nextRenewalDate,
        newContract: contractChoice === 'new' ? newContract : null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong while recording this payment.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AnchoredPopover anchor={anchor} width={360} title={`Record Payment — ${client.name}`} onClose={onClose}>
        <label className="block text-xs text-stone-400">
          Renewal Value
          <input
            type="number"
            value={renewalValue}
            onChange={(e) => setRenewalValue(e.target.value)}
            className="w-full mt-1 px-2 py-1.5 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
          />
        </label>

        <label className="block text-xs text-stone-400">
          Amount Paid Now
          <input
            type="number"
            value={amountPaid}
            onChange={(e) => setAmountPaid(e.target.value)}
            className="w-full mt-1 px-2 py-1.5 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
          />
        </label>

        <label className="block text-xs text-stone-400">
          Paid To
          <select
            value={paymentChannel}
            onChange={(e) => setPaymentChannel(e.target.value as RenewalPaymentChannel)}
            className="w-full mt-1 px-2 py-1.5 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
          >
            {(Object.keys(PAYMENT_CHANNEL_LABELS) as RenewalPaymentChannel[]).map((c) => (
              <option key={c} value={c}>
                {PAYMENT_CHANNEL_LABELS[c]}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs text-stone-400">
          Renewal Duration
          <select
            value={duration}
            onChange={(e) => setDuration(Number(e.target.value) as 1 | 3 | 6 | 12)}
            className="w-full mt-1 px-2 py-1.5 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
          >
            {DURATION_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs text-stone-400">
          Next Renewal Date (type the actual date — never auto-filled)
          <input
            type="date"
            value={nextRenewalDate}
            onChange={(e) => setNextRenewalDate(e.target.value)}
            className="w-full mt-1 px-2 py-1.5 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
          />
        </label>

        <label className="block text-xs text-stone-400">
          Transfer Screenshot (required)
          <input
            type="file"
            accept="image/*,application/pdf"
            onChange={(e) => setScreenshot(e.target.files?.[0] || null)}
            className="w-full mt-1 text-xs text-stone-300"
          />
        </label>

        <div>
          <p className="text-xs text-stone-400 mb-1">Contract</p>
          <div className="flex items-center gap-4 text-xs text-stone-300">
            <label className="flex items-center gap-1.5">
              <input
                type="radio"
                checked={contractChoice === 'keep'}
                onChange={() => setContractChoice('keep')}
              />
              Keep existing contract
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="radio"
                checked={contractChoice === 'new'}
                onChange={() => setContractChoice('new')}
              />
              Upload a new contract
            </label>
          </div>
          {contractChoice === 'new' && (
            <input
              type="file"
              accept="image/*,application/pdf,.doc,.docx"
              onChange={(e) => setNewContract(e.target.files?.[0] || null)}
              className="w-full mt-2 text-xs text-stone-300"
            />
          )}
        </div>

        {error && <p className="text-xs text-rose-400">{error}</p>}

        <div className="flex items-center justify-end gap-2 pt-2">
          <button onClick={onClose} className="px-3 py-1.5 rounded-lg text-xs text-stone-300 bg-stone-800/60">
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={isSaving}
            className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-purple-700 hover:bg-purple-600 disabled:opacity-50 flex items-center gap-1.5"
          >
            {isSaving ? '...' : <><Upload className="w-3.5 h-3.5" /> Record Payment</>}
          </button>
        </div>
    </AnchoredPopover>
  );
};

const UpsellPopover: React.FC<{
  client: ClientRecord;
  anchor: { x: number; y: number };
  onClose: () => void;
  onSubmit: (patch: { services: ServiceType[]; other_services: string[]; renewal_value?: number }) => Promise<void>;
}> = ({ client, anchor, onClose, onSubmit }) => {
  const existingServices = getClientServices(client);
  const existingCustom = getClientCustomServices(client);
  const [serviceToAdd, setServiceToAdd] = useState<ServiceType | ''>('');
  const [newRenewalValue, setNewRenewalValue] = useState(
    client.renewal_value != null ? String(client.renewal_value) : client.contract_value != null ? String(client.contract_value) : ''
  );
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async () => {
    if (!serviceToAdd) {
      setError('Select a service to add.');
      return;
    }
    setError('');
    setIsSaving(true);
    try {
      const { services, other_services } = splitClientServices([
        ...existingServices,
        ...existingCustom,
        serviceToAdd,
      ]);
      await onSubmit({
        services,
        other_services,
        renewal_value: newRenewalValue ? Number(newRenewalValue) : undefined,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong while recording this upsell.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AnchoredPopover anchor={anchor} width={340} title={`Upsell — ${client.name}`} onClose={onClose}>
        <label className="block text-xs text-stone-400">
          Add Service
          <select
            value={serviceToAdd}
            onChange={(e) => setServiceToAdd(e.target.value as ServiceType | '')}
            className="w-full mt-1 px-2 py-1.5 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
          >
            <option value="">Select a service...</option>
            {CLIENT_SERVICE_OPTIONS.filter(
              (opt) => opt.value !== 'comprehensive' && !existingServices.includes(opt.value as ServiceType)
            ).map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs text-stone-400">
          New Renewal Value (optional — updates what this renewal is worth)
          <input
            type="number"
            value={newRenewalValue}
            onChange={(e) => setNewRenewalValue(e.target.value)}
            className="w-full mt-1 px-2 py-1.5 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
          />
        </label>

        {error && <p className="text-xs text-rose-400">{error}</p>}

        <div className="flex items-center justify-end gap-2 pt-2">
          <button onClick={onClose} className="px-3 py-1.5 rounded-lg text-xs text-stone-300 bg-stone-800/60">
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={isSaving}
            className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-purple-700 hover:bg-purple-600 disabled:opacity-50"
          >
            {isSaving ? '...' : 'Add Upsell'}
          </button>
        </div>
    </AnchoredPopover>
  );
};
