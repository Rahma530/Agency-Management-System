import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Building2, LogOut, UserCheck, TrendingUp, FileText, ClipboardList, ListChecks } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import {
  BriefFieldDef,
  BriefFieldSchemaRow,
  PortalClientRecord,
  BriefRecord,
  ClientComparisonRecord,
  ReportRecord,
  ServiceType,
} from '../../types/database';
import { ComparisonCard, FiledReportsList, formatPeriodLabel } from '../reporting/ComparisonDisplay';
import { BriefFieldsReadOnly } from '../BriefFieldsReadOnly';
import { groupBriefFieldSchemas } from '../../data/briefFieldSchemas';
import { getClientServices } from '../../lib/clientServices';
import { ClientPortalDailyWork, DailyWorkFocusRange } from './ClientPortalDailyWork';

// period_end_exclusive is, as the name says, exclusive — the daily work feed's p_to filter is
// inclusive (dl.date <= p_to), so the report's actual last logged day is one day before it.
function dayBefore(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

interface ClientPortalViewProps {
  client: PortalClientRecord;
  // Exactly one of these two is ever passed in practice — see ClientPortalApp.tsx:
  // onSignOut for the authenticated (email/password) path, slug for the no-login link path
  // (20270214000000_client_portal_slug_access.sql). slug has no session to sign out of, so the
  // Sign Out button simply doesn't render when it's set.
  onSignOut?: () => void;
  slug?: string;
}

const SERVICE_LABELS: Record<ServiceType, string> = {
  media_buying: 'Media Buying',
  seo: 'SEO',
  social_media: 'Social Media',
  interface: 'واجهة',
  creation: 'Creation',
  branding: 'Branding',
  graphic_design: 'Graphic Design',
  moderation: 'Moderation',
};

// Purely read-only: reuses ComparisonCard/FiledReportsList from reporting/ComparisonDisplay.tsx
// exactly as staff screens do (their report-generation affordances are already optional props,
// simply omitted here) and BriefFieldsReadOnly for the same read-only brief rendering the
// specialist queues already use — no client-portal-specific display logic needed for either.
export const ClientPortalView: React.FC<ClientPortalViewProps> = ({ client, onSignOut, slug }) => {
  const [amAgentName, setAmAgentName] = useState<string | null>(null);
  const [briefs, setBriefs] = useState<BriefRecord[]>([]);
  const [comparisons, setComparisons] = useState<ClientComparisonRecord[]>([]);
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [briefFieldSchemas, setBriefFieldSchemas] = useState<Record<ServiceType, BriefFieldDef[]>>({
    seo: [],
    social_media: [],
    media_buying: [],
    interface: [],
  });
  const [loading, setLoading] = useState(true);
  const [activeBriefService, setActiveBriefService] = useState<ServiceType | null>(null);
  const [dailyWorkFocusRange, setDailyWorkFocusRange] = useState<DailyWorkFocusRange | null>(null);
  const dailyWorkSectionRef = useRef<HTMLDivElement>(null);

  const viewWorkForReport = (report: ReportRecord) => {
    if (!report.period_start || !report.period_end_exclusive) return;
    setDailyWorkFocusRange({
      from: report.period_start,
      to: dayBefore(report.period_end_exclusive),
      label: formatPeriodLabel(report.period),
    });
    dailyWorkSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  useEffect(() => {
    let cancelled = false;

    // Two parallel read paths behind identical RPC/query shapes — see
    // 20270214000000_client_portal_slug_access.sql for why the slug path needs its own RPC for
    // every one of these (no session means no auth.uid(), so none of the authenticated path's
    // RLS policies ever apply; each *_by_slug function is its own SECURITY DEFINER boundary).
    const load = async () => {
      const [amNameRes, briefsRes, comparisonsRes, reportsRes, schemasRes] = slug
        ? await Promise.all([
            supabase.rpc('portal_get_am_agent_name_by_slug', { p_slug: slug }),
            supabase.rpc('portal_get_briefs_by_slug', { p_slug: slug }),
            supabase.rpc('portal_get_comparisons_by_slug', { p_slug: slug }),
            supabase.rpc('portal_get_reports_by_slug', { p_slug: slug }),
            supabase.rpc('portal_get_brief_field_schemas'),
          ])
        : await Promise.all([
            supabase.rpc('portal_am_agent_name'),
            supabase.from('briefs').select('*').eq('client_id', client.id),
            supabase.from('client_comparisons').select('*').eq('client_id', client.id).order('created_at', { ascending: false }),
            supabase.from('reports').select('*').eq('client_id', client.id).eq('type', 'client').eq('status', 'final').is('archived_at', null),
            supabase.from('brief_field_schemas').select('*'),
          ]);

      if (cancelled) return;
      setAmAgentName((amNameRes.data as string) || null);
      setBriefs((briefsRes.data as BriefRecord[]) || []);
      setComparisons((comparisonsRes.data as ClientComparisonRecord[]) || []);
      setReports((reportsRes.data as ReportRecord[]) || []);
      setBriefFieldSchemas(groupBriefFieldSchemas((schemasRes.data as BriefFieldSchemaRow[]) || []));
      setLoading(false);
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [client.id, slug]);

  // Module 13 Phase 5: services now lives directly on the client row the portal fetch already
  // returned — no more package lookup needed.
  const services = useMemo(() => getClientServices(client), [client]);
  // Graphic Design is baseline for every client (2026-11-07 owner decision) but has no brief of
  // its own to show here — design work is covered by the client's Social Media + Branding briefs
  // combined (shown to the assigned designer in Tasks instead). Excluded here so this tab list
  // never shows an always-empty "Graphic Design" tab. The plan-summary line above still lists it
  // via the unfiltered `services`, since it IS part of what the client is getting.
  const briefServices = useMemo(() => services.filter((s) => s !== 'graphic_design'), [services]);

  useEffect(() => {
    if (briefServices.length > 0 && !activeBriefService) setActiveBriefService(briefServices[0]);
  }, [briefServices, activeBriefService]);

  const activeBrief = briefs.find((b) => b.service_type === activeBriefService);

  return (
    <div className="min-h-screen" style={{ background: 'var(--gradient-page)' }} dir="ltr">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <div
              className="w-11 h-11 rounded-xl flex items-center justify-center shadow-lg shrink-0"
              style={{ background: 'var(--gradient-badge)', border: '1px solid var(--border-medium)' }}
            >
              <Building2 className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-white">{client.name}</h1>
              <p className="text-xs text-stone-400">
                {services.length > 0 ? services.map((s) => SERVICE_LABELS[s] || s).join(' + ') : 'Your Plan'}
                {amAgentName && (
                  <>
                    {' '}
                    • <UserCheck className="w-3 h-3 inline -mt-0.5" /> Account Manager: {amAgentName}
                  </>
                )}
              </p>
            </div>
          </div>
          {onSignOut && (
            <button
              onClick={onSignOut}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-stone-300 hover:text-white bg-stone-900/60 hover:bg-stone-900 border border-stone-800 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          )}
        </div>

        {loading ? (
          <div className="p-12 text-center text-xs text-stone-500">Loading your portal...</div>
        ) : (
          <>
            {/* Daily work, grouped by department — the client's day-by-day feed of everything
                logged for them, each department/day group ratable individually. */}
            <div className="space-y-3" ref={dailyWorkSectionRef}>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <ListChecks className="w-4 h-4 text-amber-400" />
                Your Daily Work
              </h2>
              <ClientPortalDailyWork
                focusRange={dailyWorkFocusRange}
                onClearFocusRange={() => setDailyWorkFocusRange(null)}
                slug={slug}
              />
            </div>

            {/* Comparisons */}
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-400" />
                Performance & Comparisons
              </h2>
              {comparisons.length === 0 ? (
                <div className="p-6 text-center rounded-xl border border-dashed border-stone-800 bg-stone-900/30">
                  <p className="text-xs text-stone-500">No performance reports have been published yet.</p>
                </div>
              ) : (
                comparisons.map((cmp) => <ComparisonCard key={cmp.id} comparison={cmp} />)
              )}
            </div>

            {/* Filed reports */}
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-purple-400" />
                Reports
              </h2>
              <FiledReportsList
                reports={reports}
                comparisons={comparisons}
                clients={[client]}
                users={[]}
                onSelectReport={viewWorkForReport}
              />
            </div>

            {/* Briefs */}
            {briefServices.length > 0 && (
              <div className="space-y-3">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <ClipboardList className="w-4 h-4 text-purple-400" />
                  What We Documented About Your Needs
                </h2>
                <div className="flex items-center gap-2 flex-wrap">
                  {briefServices.map((s) => (
                    <button
                      key={s}
                      onClick={() => setActiveBriefService(s)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                        activeBriefService === s ? 'bg-purple-600 text-white shadow' : 'bg-stone-900/60 text-stone-400 hover:text-white border border-stone-800'
                      }`}
                    >
                      {SERVICE_LABELS[s] || s}
                    </button>
                  ))}
                </div>
                {activeBriefService && (
                  <div className="p-4 rounded-xl border border-purple-900/30 bg-[#161224]/80">
                    {activeBrief ? (
                      <BriefFieldsReadOnly
                        fields={activeBrief.fields}
                        fieldDefs={briefFieldSchemas[activeBriefService] || []}
                        customFieldDefs={activeBrief.custom_field_defs}
                      />
                    ) : (
                      <p className="text-xs text-stone-500 text-center py-4">Nothing documented for this service yet.</p>
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
