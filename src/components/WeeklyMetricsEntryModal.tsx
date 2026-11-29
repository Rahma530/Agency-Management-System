import React, { useState } from 'react';
import { X } from 'lucide-react';
import { localWeekMonday } from '../lib/reportPeriods';

// Shared shell for LogSeoMetricsModal.tsx and LogSocialMetricsModal.tsx (confirmed, via a
// full-codebase duplication audit, to be identical in every part except: the icon/title, an
// optional extra selector (social's platform dropdown — SEO has none), the set of numeric fields,
// and the footer note's exact wording). Both wrapper components keep their own existing exported
// name, props interface, and onSubmit signature unchanged — only the shared visual/state/validation
// shell moved here. No database table names, column mappings, or upsert/validation behavior were
// touched: both wrappers still build the exact same metrics object shape they always did and hand
// it to their own unchanged onSubmit prop.
export interface WeeklyMetricsFieldDef {
  key: string;
  label: string;
  placeholder?: string;
  min?: string;
  step?: string;
  helperText?: string;
}

export interface WeeklyMetricsExtraSelector {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}

export interface WeeklyMetricsEntryModalProps {
  clientName: string;
  title: string;
  icon: React.ReactNode;
  fields: WeeklyMetricsFieldDef[];
  footerNote: string;
  extraSelector?: WeeklyMetricsExtraSelector;
  onClose: () => void;
  // Metrics values are always number | null (same toNumberOrNull coercion both original forms used)
  // keyed by each field's own `key` — the caller (LogSeoMetricsModal/LogSocialMetricsModal) maps
  // this generic record back into its own specific, typed metrics object before calling its own
  // onSubmit prop, so neither original prop signature changes.
  onSubmit: (weekStartDate: string, metrics: Record<string, number | null>) => Promise<void>;
}

const toNumberOrNull = (val: string): number | null => {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
};

export const WeeklyMetricsEntryModal: React.FC<WeeklyMetricsEntryModalProps> = ({
  clientName,
  title,
  icon,
  fields,
  footerNote,
  extraSelector,
  onClose,
  onSubmit,
}) => {
  const [weekStartDate, setWeekStartDate] = useState(localWeekMonday());
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, '']))
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!weekStartDate) {
      setErrorMessage('Please choose the week this reading is for.');
      return;
    }
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const metrics: Record<string, number | null> = {};
      for (const f of fields) metrics[f.key] = toNumberOrNull(values[f.key] ?? '');
      await onSubmit(weekStartDate, metrics);
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to save this week\'s metrics. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fadeIn">
      <div
        className="w-full max-w-md rounded-2xl p-6 shadow-2xl border"
        style={{ background: 'rgba(21, 16, 32, 0.96)', borderColor: 'var(--border-strong)' }}
      >
        <div className="flex items-center justify-between pb-3 border-b border-purple-900/40 mb-4">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              {icon}
              {title}
            </h3>
            <p className="text-[11px] text-stone-400 mt-0.5">For {clientName}</p>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg text-stone-400 hover:text-white hover:bg-purple-900/30 transition-colors">
            <X className="w-4 h-4" />
          </button>
        </div>

        {errorMessage && (
          <div
            className="mb-4 p-3 rounded-xl text-xs"
            style={{ background: 'rgba(245, 163, 163, 0.12)', color: 'var(--roas-bad)', border: '1px solid var(--roas-bad)' }}
          >
            {errorMessage}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {extraSelector ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-300 mb-1.5">{extraSelector.label}</label>
                <select
                  value={extraSelector.value}
                  onChange={(e) => extraSelector.onChange(e.target.value)}
                  disabled={isSubmitting}
                  className="w-full bg-[#110d1c] border border-purple-900/50 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-purple-400 disabled:opacity-50"
                >
                  {extraSelector.options.map((opt) => (
                    <option key={opt.value} value={opt.value} className="bg-stone-900 text-white">
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-300 mb-1.5">Week Starting (Mon)</label>
                <input
                  type="date"
                  value={weekStartDate}
                  onChange={(e) => setWeekStartDate(e.target.value)}
                  disabled={isSubmitting}
                  required
                  className="w-full bg-[#110d1c] border border-purple-900/50 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-purple-400 disabled:opacity-50"
                />
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold text-stone-300 mb-1.5">Week Starting (Mon)</label>
              <input
                type="date"
                value={weekStartDate}
                onChange={(e) => setWeekStartDate(e.target.value)}
                disabled={isSubmitting}
                required
                className="w-full bg-[#110d1c] border border-purple-900/50 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-purple-400 disabled:opacity-50"
              />
            </div>
          )}

          {fields.map((f) => (
            <div key={f.key}>
              <label className="block text-xs font-semibold text-stone-300 mb-1.5">{f.label}</label>
              <input
                type="number"
                {...(f.min !== undefined ? { min: f.min } : {})}
                {...(f.step !== undefined ? { step: f.step } : {})}
                value={values[f.key] ?? ''}
                onChange={(e) => setValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
                disabled={isSubmitting}
                placeholder={f.placeholder}
                className="w-full bg-[#110d1c] border border-purple-900/50 rounded-xl px-4 py-2.5 text-sm text-white placeholder-stone-500 focus:outline-none focus:border-purple-400 disabled:opacity-50"
              />
              {f.helperText && <p className="text-[10px] text-stone-500 mt-1.5">{f.helperText}</p>}
            </div>
          ))}

          <p className="text-[10px] text-stone-500">{footerNote}</p>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs text-stone-400 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 rounded-xl text-xs font-bold text-white shadow-lg transition-all disabled:opacity-50"
              style={{ background: 'var(--gradient-badge)' }}
            >
              {isSubmitting ? 'Saving...' : 'Save This Week\'s Metrics'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
