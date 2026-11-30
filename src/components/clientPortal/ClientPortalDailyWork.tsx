import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronDown, ChevronUp, FileImage, ImageOff, MessageSquare, Sparkles, Star, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';

// One row per (daily_log, resolved department) — see portal_get_daily_work() /
// portal_get_daily_work_by_slug() in 20270215000000_client_portal_daily_work_curated.sql for
// exactly how department_id/department_label are resolved (linked task's team, falling back to
// the logging employee's own team, both mapped through the same admin-managed
// departments/department_member_teams tables the rest of the app uses — never a hardcoded list
// here) and for the client_visible_note fallback/omission logic: the server already picks
// client_visible_note -> linked task's title -> omits the row entirely, and it never returns the
// internal summary_text to this screen at all. It also never returns an Account Management row —
// that department is excluded server-side, not filtered here.
interface PortalDailyWorkRow {
  log_id: string;
  work_date: string;
  client_visible_note: string;
  department_id: string | null;
  department_label: string | null;
  task_id: string | null;
  task_title: string | null;
  rating: number | null;
  rating_comment: string | null;
}

// A "Graphic Design" tab doesn't come from daily_logs at all — it's every attachment logged under
// the Creative & Design / Video Production department, served as a short-lived signed URL by the
// client-portal-design-files Edge Function (the slug/anon path has no direct grant on the private
// 'daily-log-attachments' Storage bucket, so there's no RPC that could return these on its own).
interface PortalDesignFile {
  id: string;
  filename: string;
  mimeType: string | null;
  uploadedAt: string;
  workDate: string | null;
  signedUrl: string;
}

export interface DailyWorkFocusRange {
  from: string;
  to: string;
  label: string;
}

interface ClientPortalDailyWorkProps {
  focusRange: DailyWorkFocusRange | null;
  onClearFocusRange: () => void;
  // Set only in the no-login link path (20270214000000_client_portal_slug_access.sql) — selects
  // the *_by_slug RPC variants (and the design-files function's slug mode) instead of the
  // authenticated ones.
  slug?: string;
}

const GRAPHIC_DESIGN_TAB_KEY = '__graphic_design__';
const RECENT_DATES_EXPANDED = 5;

function draftKey(date: string, departmentKey: string): string {
  return `${date}__${departmentKey}`;
}

function isImageMime(mimeType: string | null): boolean {
  return !!mimeType && mimeType.startsWith('image/');
}

const StarRating: React.FC<{ value: number; onChange: (value: number) => void; disabled?: boolean }> = ({
  value,
  onChange,
  disabled,
}) => (
  <div className="flex items-center gap-0.5">
    {[1, 2, 3, 4, 5].map((n) => (
      <button
        key={n}
        type="button"
        disabled={disabled}
        onClick={() => onChange(n)}
        className="p-0.5 disabled:cursor-not-allowed"
        aria-label={`Rate ${n} star${n > 1 ? 's' : ''}`}
      >
        <Star
          className={`w-4 h-4 transition-colors ${
            n <= value ? 'text-amber-400 fill-amber-400' : 'text-stone-700'
          }`}
        />
      </button>
    ))}
  </div>
);

// Section inside the client portal showing the client's own work, one tab per department (so the
// client picks what they want to see instead of scrolling through everything mixed together),
// plus a dedicated "Graphic Design" tab of the actual design/video files. Within a department tab,
// work is still grouped by day — reuses public.daily_logs (the same source Reports are built
// from) rather than a separate feed, so there is exactly one place staff log "what we did" and the
// client always sees the same underlying record. Each department/day group carries its own star
// rating + optional comment, submitted via portal_submit_work_rating() (upsert, one rating per
// department per day).
export const ClientPortalDailyWork: React.FC<ClientPortalDailyWorkProps> = ({ focusRange, onClearFocusRange, slug }) => {
  const [rows, setRows] = useState<PortalDailyWorkRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedDates, setExpandedDates] = useState<Set<string>>(new Set());
  const [drafts, setDrafts] = useState<Record<string, { rating: number; comment: string }>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string | null>(null);

  const [designFiles, setDesignFiles] = useState<PortalDesignFile[] | null>(null);
  const [designFilesLoading, setDesignFilesLoading] = useState(false);
  const [designFilesError, setDesignFilesError] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const { data } = slug
      ? await supabase.rpc('portal_get_daily_work_by_slug', {
          p_slug: slug,
          p_from: focusRange?.from ?? null,
          p_to: focusRange?.to ?? null,
        })
      : await supabase.rpc('portal_get_daily_work', {
          p_from: focusRange?.from ?? null,
          p_to: focusRange?.to ?? null,
        });
    setRows((data as PortalDailyWorkRow[]) || []);
    setLoading(false);
  }, [focusRange, slug]);

  useEffect(() => {
    load();
  }, [load]);

  const loadDesignFiles = useCallback(async () => {
    setDesignFilesLoading(true);
    setDesignFilesError(false);
    const { data, error } = await supabase.functions.invoke('client-portal-design-files', {
      body: slug ? { slug } : {},
    });
    if (error) {
      setDesignFilesError(true);
    } else {
      setDesignFiles((data?.files as PortalDesignFile[]) || []);
    }
    setDesignFilesLoading(false);
  }, [slug]);

  // Departments are derived from whatever the server actually returned, never a hardcoded list —
  // Account Management will simply never appear here since it's excluded server-side.
  const departmentTabs = useMemo(() => {
    const byKey = new Map<string, { key: string; label: string; departmentId: string | null }>();
    for (const row of rows) {
      const key = row.department_id || '__other__';
      if (!byKey.has(key)) {
        byKey.set(key, { key, label: row.department_label || 'Other Work', departmentId: row.department_id });
      }
    }
    return [...byKey.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [rows]);

  useEffect(() => {
    if (activeTab && (activeTab === GRAPHIC_DESIGN_TAB_KEY || departmentTabs.some((t) => t.key === activeTab))) return;
    setActiveTab(departmentTabs[0]?.key ?? GRAPHIC_DESIGN_TAB_KEY);
    // Only re-pick a default once the available tabs actually change shape.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [departmentTabs]);

  useEffect(() => {
    if (activeTab === GRAPHIC_DESIGN_TAB_KEY && designFiles === null && !designFilesLoading) {
      loadDesignFiles();
    }
  }, [activeTab, designFiles, designFilesLoading, loadDesignFiles]);

  const activeDepartmentRows = useMemo(
    () => (activeTab && activeTab !== GRAPHIC_DESIGN_TAB_KEY ? rows.filter((r) => (r.department_id || '__other__') === activeTab) : []),
    [rows, activeTab]
  );

  const groupedByDate = useMemo(() => {
    const byDate = new Map<string, PortalDailyWorkRow[]>();
    for (const row of activeDepartmentRows) {
      if (!byDate.has(row.work_date)) byDate.set(row.work_date, []);
      byDate.get(row.work_date)!.push(row);
    }
    return [...byDate.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([date, items]) => ({ date, items }));
  }, [activeDepartmentRows]);

  useEffect(() => {
    if (focusRange) {
      setExpandedDates(new Set(groupedByDate.map((g) => g.date)));
    } else {
      setExpandedDates(new Set(groupedByDate.slice(0, RECENT_DATES_EXPANDED).map((g) => g.date)));
    }
    // Only re-run when the set of dates actually changes shape, not on every rating edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupedByDate.length, activeTab, focusRange]);

  const toggleDate = (date: string) => {
    setExpandedDates((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  };

  const submitRating = async (date: string, departmentId: string, deptKey: string) => {
    const key = draftKey(date, deptKey);
    const draft = drafts[key];
    if (!draft || !draft.rating) return;
    setSavingKey(key);
    const { error } = slug
      ? await supabase.rpc('portal_submit_work_rating_by_slug', {
          p_slug: slug,
          p_department_id: departmentId,
          p_work_date: date,
          p_rating: draft.rating,
          p_comment: draft.comment.trim() || null,
        })
      : await supabase.rpc('portal_submit_work_rating', {
          p_department_id: departmentId,
          p_work_date: date,
          p_rating: draft.rating,
          p_comment: draft.comment.trim() || null,
        });
    setSavingKey(null);
    if (!error) {
      setRows((prev) =>
        prev.map((r) =>
          r.work_date === date && r.department_id === departmentId
            ? { ...r, rating: draft.rating, rating_comment: draft.comment.trim() || null }
            : r
        )
      );
      setSavedKey(key);
      setTimeout(() => setSavedKey((current) => (current === key ? null : current)), 2500);
    }
  };

  if (loading) {
    return <div className="p-8 text-center text-xs text-stone-500">Loading your daily work...</div>;
  }

  if (departmentTabs.length === 0 && activeTab !== GRAPHIC_DESIGN_TAB_KEY) {
    return (
      <div className="p-6 text-center rounded-xl border border-dashed border-stone-800 bg-stone-900/30">
        <p className="text-xs text-stone-500">
          {focusRange ? 'No logged work found for this report\'s period yet.' : 'No work has been logged for you yet — check back soon.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {focusRange && (
        <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-purple-950/40 border border-purple-900/40">
          <p className="text-[11px] text-purple-200">
            Showing work logged during <span className="font-bold">{focusRange.label}</span>
          </p>
          <button
            type="button"
            onClick={onClearFocusRange}
            className="flex items-center gap-1 text-[11px] text-stone-400 hover:text-white shrink-0"
          >
            <X className="w-3 h-3" /> Show everything
          </button>
        </div>
      )}

      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
        {departmentTabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition-colors shrink-0 ${
              activeTab === tab.key ? 'bg-purple-600 text-white' : 'bg-stone-900/60 text-stone-400 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setActiveTab(GRAPHIC_DESIGN_TAB_KEY)}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition-colors shrink-0 ${
            activeTab === GRAPHIC_DESIGN_TAB_KEY ? 'bg-purple-600 text-white' : 'bg-stone-900/60 text-stone-400 hover:text-white'
          }`}
        >
          <FileImage className="w-3.5 h-3.5" /> Graphic Design
        </button>
      </div>

      {activeTab === GRAPHIC_DESIGN_TAB_KEY ? (
        <GraphicDesignTab files={designFiles} loading={designFilesLoading} error={designFilesError} onRetry={loadDesignFiles} />
      ) : groupedByDate.length === 0 ? (
        <div className="p-6 text-center rounded-xl border border-dashed border-stone-800 bg-stone-900/30">
          <p className="text-xs text-stone-500">
            {focusRange ? 'No logged work found for this report\'s period yet.' : 'No work has been logged for you yet — check back soon.'}
          </p>
        </div>
      ) : (
        groupedByDate.map(({ date, items }) => {
          const expanded = expandedDates.has(date);
          const activeTabInfo = departmentTabs.find((t) => t.key === activeTab);
          const key = draftKey(date, activeTab || '');
          const existingRating = items[0]?.rating ?? 0;
          const existingComment = items[0]?.rating_comment ?? '';
          const draft = drafts[key] ?? { rating: existingRating, comment: existingComment };
          const canRate = !!activeTabInfo?.departmentId;
          const hasSavedRating = existingRating > 0;

          return (
            <div key={date} className="rounded-xl border border-stone-800 bg-stone-900/40 overflow-hidden">
              <button
                type="button"
                onClick={() => toggleDate(date)}
                className="w-full flex items-center justify-between gap-2 px-4 py-3 hover:bg-stone-900/70 transition-colors"
              >
                <span className="flex items-center gap-2 text-xs font-bold text-white">
                  <CalendarDays className="w-3.5 h-3.5 text-purple-400" />
                  {new Date(date).toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' })}
                </span>
                <span className="flex items-center gap-2 text-[10px] text-stone-500">
                  {items.length} {items.length === 1 ? 'update' : 'updates'}
                  {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </span>
              </button>

              {expanded && (
                <div className="px-4 py-3 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <h4 className="text-xs font-bold text-white">{activeTabInfo?.label}</h4>
                  </div>

                  <ul className="space-y-1.5 pl-5">
                    {items.map((item) => (
                      <li key={item.log_id} className="text-[11px] text-stone-300 list-disc">
                        {item.client_visible_note}
                        {item.task_title && item.task_title !== item.client_visible_note && (
                          <span className="text-stone-500"> — {item.task_title}</span>
                        )}
                      </li>
                    ))}
                  </ul>

                  {canRate && (
                    <div className="flex flex-wrap items-center gap-3 pl-5 pt-1">
                      <StarRating
                        value={draft.rating}
                        onChange={(value) => setDrafts((prev) => ({ ...prev, [key]: { ...draft, rating: value } }))}
                      />
                      <div className="flex items-center gap-1.5 flex-1 min-w-[180px]">
                        <MessageSquare className="w-3 h-3 text-stone-600 shrink-0" />
                        <input
                          type="text"
                          value={draft.comment}
                          onChange={(e) => setDrafts((prev) => ({ ...prev, [key]: { ...draft, comment: e.target.value } }))}
                          placeholder="Add a comment (optional)"
                          className="flex-1 bg-transparent border-b border-stone-800 text-[11px] text-stone-200 focus:outline-none focus:border-purple-500 py-0.5"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={!draft.rating || savingKey === key}
                        onClick={() => submitRating(date, activeTabInfo!.departmentId!, activeTab!)}
                        className="px-2.5 py-1 rounded-lg text-[10px] font-bold text-white bg-purple-600 hover:bg-purple-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0"
                      >
                        {savingKey === key ? 'Saving...' : savedKey === key ? 'Saved ✓' : hasSavedRating ? 'Update Rating' : 'Rate This'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
};

const GraphicDesignTab: React.FC<{
  files: PortalDesignFile[] | null;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
}> = ({ files, loading, error, onRetry }) => {
  if (loading) {
    return <div className="p-8 text-center text-xs text-stone-500">Loading your design files...</div>;
  }

  if (error) {
    return (
      <div className="p-6 text-center rounded-xl border border-dashed border-stone-800 bg-stone-900/30 space-y-2">
        <p className="text-xs text-stone-500">Couldn't load design files right now.</p>
        <button type="button" onClick={onRetry} className="text-[11px] font-bold text-purple-400 hover:text-purple-300">
          Try again
        </button>
      </div>
    );
  }

  if (!files || files.length === 0) {
    return (
      <div className="p-6 text-center rounded-xl border border-dashed border-stone-800 bg-stone-900/30">
        <p className="text-xs text-stone-500">No design or video files have been shared yet — check back soon.</p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
      {files.map((file) => (
        <a
          key={file.id}
          href={file.signedUrl}
          target="_blank"
          rel="noreferrer"
          className="group rounded-xl border border-stone-800 bg-stone-900/40 overflow-hidden hover:border-purple-700 transition-colors"
        >
          <div className="aspect-square bg-stone-950 flex items-center justify-center overflow-hidden">
            {isImageMime(file.mimeType) ? (
              <img src={file.signedUrl} alt={file.filename} className="w-full h-full object-cover" loading="lazy" />
            ) : (
              <ImageOff className="w-6 h-6 text-stone-700" />
            )}
          </div>
          <div className="px-2 py-1.5">
            <p className="text-[10px] font-medium text-stone-300 truncate">{file.filename}</p>
            {file.workDate && (
              <p className="text-[9px] text-stone-600">
                {new Date(file.workDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
              </p>
            )}
          </div>
        </a>
      ))}
    </div>
  );
};
