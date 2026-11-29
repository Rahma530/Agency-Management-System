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
interface Props {
  value: DateRangeFilterState;
  onChange: (next: DateRangeFilterState) => void;
  className?: string;
}

export const DateRangeFilterControl: React.FC<Props> = ({ value, onChange, className }) => {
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
    <div className={`flex flex-wrap items-center gap-2 ${className || ''}`}>
      <select
        value={value.preset}
        onChange={(e) => handlePresetChange(e.target.value as DateRangePresetKey)}
        className="bg-stone-950 border border-stone-800 rounded px-2 py-1 text-[11px] text-stone-200"
      >
        {DATE_RANGE_PRESET_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {value.preset === 'custom' && (
        <div className="flex items-center gap-1">
          <input
            type="date"
            value={value.customStart}
            max={value.customEnd}
            onChange={(e) => e.target.value && onChange({ ...value, customStart: e.target.value })}
            className="bg-stone-950 border border-stone-800 rounded px-2 py-1 text-[11px] text-stone-200"
          />
          <span className="text-stone-600 text-[10px]">to</span>
          <input
            type="date"
            value={value.customEnd}
            min={value.customStart}
            onChange={(e) => e.target.value && onChange({ ...value, customEnd: e.target.value })}
            className="bg-stone-950 border border-stone-800 rounded px-2 py-1 text-[11px] text-stone-200"
          />
        </div>
      )}
    </div>
  );
};
