import React from 'react';
import {
  DATE_RANGE_PRESET_OPTIONS,
  DateRangeFilterState,
  DateRangePresetKey,
  resolveDateRangeFilter,
} from '../lib/dateRangePresets';

// Shared Date Range Filter control -- one preset dropdown (Today/Yesterday/Last 7 Days/Last 30
// Days/This Week/Last Week/This Month/Last Month/Custom Range) plus, only for Custom Range, two
// date inputs. Each screen that adopts this owns its own DateRangeFilterState (useState) and
// passes it down here -- this is a per-screen filter, not a single global one (see
// dateRangePresets.ts's header comment for why).
//
// Layout note (fixed 2026-11-29, found via screenshot in a cramped Task Board filter column):
// every row is `w-full` with `min-w-0` on its flex children, and the Custom Range date inputs
// stack on their OWN row below the preset select rather than sitting inline next to it. Native
// <select>/<input type="date"> elements have a sizeable browser-default minimum width that does
// not shrink inside a narrow flex/grid cell -- putting 3 of them inline (preset + 2 dates) was
// wider than any of this app's filter-row grid columns, so the control overflowed into whichever
// column sat next to it. Stacking avoids that regardless of how narrow the host column is.
interface Props {
  value: DateRangeFilterState;
  onChange: (next: DateRangeFilterState) => void;
  className?: string;
  // Optional trailing control rendered beside the preset select itself (e.g. a "clear filter"
  // button) -- NOT beside the whole stacked block, so it never gets pushed wide when the Custom
  // Range date row appears underneath.
  trailing?: React.ReactNode;
}

export const DateRangeFilterControl: React.FC<Props> = ({ value, onChange, className, trailing }) => {
  const handlePresetChange = (preset: DateRangePresetKey) => {
    if (preset === 'custom' && value.preset !== 'custom') {
      // Seed the custom inputs with whatever the previously-selected preset currently resolves
      // to, rather than leaving them blank -- switching to Custom Range should start from where
      // the person already was, not an empty/invalid range.
      const resolved = resolveDateRangeFilter(value);
      onChange({ preset, customStart: resolved.start, customEnd: resolved.end });
      return;
    }
    onChange({ ...value, preset });
  };

  return (
    <div className={`flex flex-col gap-1 w-full min-w-0 ${className || ''}`}>
      <div className="flex items-center gap-1 w-full min-w-0">
        <select
          value={value.preset}
          onChange={(e) => handlePresetChange(e.target.value as DateRangePresetKey)}
          className="flex-1 min-w-0 w-full bg-stone-950 border border-stone-800 rounded px-2 py-1 text-[11px] text-stone-200"
        >
          {DATE_RANGE_PRESET_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {trailing && <div className="shrink-0">{trailing}</div>}
      </div>
      {value.preset === 'custom' && (
        <div className="flex items-center gap-1 w-full min-w-0">
          <input
            type="date"
            value={value.customStart}
            max={value.customEnd}
            onChange={(e) => e.target.value && onChange({ ...value, customStart: e.target.value })}
            className="flex-1 min-w-0 w-full bg-stone-950 border border-stone-800 rounded px-1.5 py-1 text-[11px] text-stone-200"
          />
          <span className="text-stone-600 text-[10px] shrink-0">to</span>
          <input
            type="date"
            value={value.customEnd}
            min={value.customStart}
            onChange={(e) => e.target.value && onChange({ ...value, customEnd: e.target.value })}
            className="flex-1 min-w-0 w-full bg-stone-950 border border-stone-800 rounded px-1.5 py-1 text-[11px] text-stone-200"
          />
        </div>
      )}
    </div>
  );
};
