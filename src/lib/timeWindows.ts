import type { TimeWindowLimits, User } from '../types';

export function getUserTimeWindow(
  user: User | null | undefined,
  resource: 'stock' | 'accounts'
): TimeWindowLimits {
  // Match API: admin bypasses all windows (UX must not grey-out editable docs).
  if (
    user?.isAdmin === true ||
    user?.role === 'admin' ||
    user?.permissions?.includes('admin:all')
  ) {
    return {
      resource,
      createBackdateDays: null,
      updateMaxAgeDays: null,
      viewHistoryDays: null,
    };
  }
  const hit = user?.timeWindows?.find((w) => w.resource === resource);
  return (
    hit || {
      resource,
      createBackdateDays: null,
      updateMaxAgeDays: null,
      viewHistoryDays: null,
    }
  );
}

function startOfDay(d = new Date()): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Earliest selectable date for create (inclusive), or null if unlimited. */
export function earliestCreateDate(days: number | null | undefined): Date | null {
  if (days == null) return null;
  const d = startOfDay();
  d.setDate(d.getDate() - Math.max(0, days));
  return d;
}

/** True when an existing entry date is still within update_max_age_days. */
export function canUpdateEntryDate(
  entryDate: Date | string | null | undefined,
  days: number | null | undefined
): boolean {
  if (days == null) return true;
  if (entryDate == null || entryDate === '') return true;
  const d =
    entryDate instanceof Date
      ? startOfDay(entryDate)
      : startOfDay(new Date(String(entryDate).slice(0, 10)));
  if (Number.isNaN(d.getTime())) return true;
  const earliest = earliestCreateDate(days);
  if (!earliest) return true;
  return d.getTime() >= earliest.getTime();
}

export function formatTimeWindowLabel(days: number | null | undefined): string {
  if (days == null) return 'Unlimited';
  if (days === 0) return 'Today only';
  if (days === 1) return '1 day';
  return `${days} days`;
}
