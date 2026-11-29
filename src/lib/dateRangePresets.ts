import { DateRange } from './reportingEngine';
import { formatLocalCalendarDate } from './reportPeriods';

// Shared preset resolver for the app-wide Date Range Filter (Task Board / Reports / Daily Logs /
// summary KPI cards). Dates are the browser's own local calendar day (formatLocalCalendarDate),
// matching every other date-picker default already in the app (ClientKpiOverview's Client
// Onboarding picker, ClientRegistrationModal's start_date field, employeeWork.ts's getTodayStr) --
// deliberately NOT reportPeriods.ts's UTC-based ReportPeriod helpers, which exist for a different
// purpose (server-side report period math, half-open intervals).
//
// Architecture decision (confirmed by the owner, 2026-11-29): this is a per-screen filter, not one
// single global filter cascading across unrelated screens -- Task Board's date range affects only
// Task Board (its list AND its own KPI cards), Daily Logs' only Daily Logs, etc. Each screen holds
// its own DateRangeFilterState; use useDateRangeFilter (below) once per screen that adopts this.
//
// Friday-exclusion (isReportWorkDate, reportPeriods.ts) is NOT applied here, by design (confirmed
// by the owner): this filter deals in plain calendar days everywhere. That exclusion stays scoped
// to Reports' own "work days" calculation, so the two concepts ("which days does the filter cover"
// vs "how many of those are work days") stay independently reasoned about, not silently merged.
export type DateRangePresetKey =
  | 'today'
  | 'yesterday'
  | 'last7'
  | 'last30'
  | 'thisWeek'
  | 'lastWeek'
  | 'thisMonth'
  | 'lastMonth'
  | 'custom';

export const DATE_RANGE_PRESET_OPTIONS: { value: DateRangePresetKey; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'last7', label: 'Last 7 Days' },
  { value: 'last30', label: 'Last 30 Days' },
  { value: 'thisWeek', label: 'This Week' },
  { value: 'lastWeek', label: 'Last Week' },
  { value: 'thisMonth', label: 'This Month' },
  { value: 'lastMonth', label: 'Last Month' },
  { value: 'custom', label: 'Custom Range' },
];

const iso = (d: Date): string => formatLocalCalendarDate(d);

const addDays = (d: Date, days: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

// Full calendar month, regardless of today's date within it (day 1 -> last day) -- same convention
// ClientKpiOverview's monthBounds already uses for the Client Onboarding picker.
const monthRange = (year: number, month0: number): DateRange => {
  const start = new Date(year, month0, 1);
  const end = new Date(year, month0 + 1, 0); // day 0 of next month = last day of this one
  return { start: iso(start), end: iso(end) };
};

// A reporting week here is [Saturday, next Friday] -- the same Saturday-start business week
// reportPeriods.ts's resolveReportWorkWeek() already uses for this agency's KSA/Egypt weekend
// (Friday-Saturday), so "This Week" means the same calendar week an AM would expect from any
// other screen in the app. Unlike resolveReportWorkWeek, Friday is INCLUDED here (see the
// Friday-exclusion note above) -- this returns the full 7-day span, not a work-day-filtered one.
const weekRange = (referenceDate: Date): DateRange => {
  const daysSinceSaturday = (referenceDate.getDay() + 1) % 7; // getDay(): Sun=0..Sat=6
  const start = addDays(referenceDate, -daysSinceSaturday);
  const end = addDays(start, 6);
  return { start: iso(start), end: iso(end) };
};

export interface DateRangeFilterState {
  preset: DateRangePresetKey;
  customStart: string; // only meaningful when preset === 'custom', but always kept in sync
  customEnd: string;
}

export const defaultDateRangeFilterState = (referenceDate: Date = new Date()): DateRangeFilterState => {
  const today = iso(referenceDate);
  return { preset: 'thisMonth', customStart: today, customEnd: today };
};

// Resolves a filter state to the concrete DateRange it represents. For 'custom', the caller's own
// customStart/customEnd are used as-is (validated/clamped by the UI control, not here).
export function resolveDateRangeFilter(
  state: DateRangeFilterState,
  referenceDate: Date = new Date()
): DateRange {
  const today = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());

  switch (state.preset) {
    case 'today':
      return { start: iso(today), end: iso(today) };
    case 'yesterday': {
      const y = addDays(today, -1);
      return { start: iso(y), end: iso(y) };
    }
    case 'last7':
      return { start: iso(addDays(today, -6)), end: iso(today) };
    case 'last30':
      return { start: iso(addDays(today, -29)), end: iso(today) };
    case 'thisWeek':
      return weekRange(today);
    case 'lastWeek':
      return weekRange(addDays(today, -7));
    case 'thisMonth':
      return monthRange(today.getFullYear(), today.getMonth());
    case 'lastMonth': {
      const prevMonth0 = today.getMonth() === 0 ? 11 : today.getMonth() - 1;
      const prevYear = today.getMonth() === 0 ? today.getFullYear() - 1 : today.getFullYear();
      return monthRange(prevYear, prevMonth0);
    }
    case 'custom':
    default:
      return { start: state.customStart, end: state.customEnd };
  }
}
