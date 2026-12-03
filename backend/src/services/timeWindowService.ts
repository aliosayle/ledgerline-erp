/**
 * Time-based movement / document windows (RBAC layer C′).
 *
 * Resources: `stock` (stock docs + stock_movements view) | `accounts` (journals/vouchers + account_movements view).
 * NULL days = unlimited. Admin bypasses all windows.
 *
 * View security: list/statement endpoints must not return rows older than view_history_days.
 * Qty / Free / on-hand / running balances that need full history stay computed server-side;
 * only the visible window (+ opening aggregate) is returned.
 */

import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';
import type { EffectiveAccess } from './effectiveAccessService';

export const TIME_WINDOW_RESOURCES = ['stock', 'accounts'] as const;
export type TimeWindowResource = (typeof TIME_WINDOW_RESOURCES)[number];

export type TimeWindowLimits = {
  createBackdateDays: number | null;
  updateMaxAgeDays: number | null;
  viewHistoryDays: number | null;
};

export type TimeWindowRow = TimeWindowLimits & {
  resource: TimeWindowResource;
};

export const UNLIMITED_WINDOWS: TimeWindowLimits = {
  createBackdateDays: null,
  updateMaxAgeDays: null,
  viewHistoryDays: null,
};

/** Ali’s example defaults for restricted stock / cashier roles. */
export const EXAMPLE_STOCK_WINDOWS: TimeWindowLimits = {
  createBackdateDays: 2,
  updateMaxAgeDays: 5,
  viewHistoryDays: 365,
};

export const EXAMPLE_ACCOUNTS_WINDOWS: TimeWindowLimits = {
  createBackdateDays: 2,
  updateMaxAgeDays: 5,
  viewHistoryDays: 365,
};

function parseDays(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function startOfLocalDay(d = new Date()): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function parseDateOnly(input: Date | string | null | undefined): Date | null {
  if (input == null || input === '') return null;
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return null;
    return new Date(input.getFullYear(), input.getMonth(), input.getDate());
  }
  const s = String(input).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Earliest calendar date allowed by a day-count window (inclusive). */
export function cutoffDateFromDays(days: number | null | undefined, now = new Date()): string | null {
  if (days == null) return null;
  const start = startOfLocalDay(now);
  start.setDate(start.getDate() - Math.max(0, Number(days) || 0));
  return ymd(start);
}

export function getTimeWindows(
  access: EffectiveAccess | null | undefined,
  resource: TimeWindowResource
): TimeWindowLimits {
  if (!access || access.isAdmin || access.permissions.has('admin:all')) {
    return { ...UNLIMITED_WINDOWS };
  }
  const hit = (access.timeWindows || []).find((w) => w.resource === resource);
  return hit
    ? {
        createBackdateDays: hit.createBackdateDays,
        updateMaxAgeDays: hit.updateMaxAgeDays,
        viewHistoryDays: hit.viewHistoryDays,
      }
    : { ...UNLIMITED_WINDOWS };
}

export function viewHistoryCutoff(
  access: EffectiveAccess | null | undefined,
  resource: TimeWindowResource,
  now = new Date()
): string | null {
  return cutoffDateFromDays(getTimeWindows(access, resource).viewHistoryDays, now);
}

/** Clamp a client `from` date up to the view cutoff (never widen past cutoff). */
export function clampViewFrom(
  access: EffectiveAccess | null | undefined,
  resource: TimeWindowResource,
  from: string | null | undefined,
  now = new Date()
): { from: string | null; viewFrom: string | null; viewHistoryDays: number | null } {
  const limits = getTimeWindows(access, resource);
  const viewFrom = cutoffDateFromDays(limits.viewHistoryDays, now);
  if (!viewFrom) {
    return { from: from || null, viewFrom: null, viewHistoryDays: limits.viewHistoryDays };
  }
  if (!from) {
    return { from: viewFrom, viewFrom, viewHistoryDays: limits.viewHistoryDays };
  }
  return {
    from: from < viewFrom ? viewFrom : from,
    viewFrom,
    viewHistoryDays: limits.viewHistoryDays,
  };
}

export function timeWindowDeniedError(
  message: string,
  extras?: Record<string, unknown>
): Error & { status: number; code: string } {
  const err: any = new Error(message);
  err.status = 403;
  err.code = 'TIME_WINDOW_DENIED';
  if (extras) Object.assign(err, extras);
  return err;
}

/**
 * Assert create date is not older than create_backdate_days (and not in the future beyond today).
 * Future dates are allowed (scheduled) unless you pass allowFuture=false.
 */
export function assertCreateBackdate(
  access: EffectiveAccess | null | undefined,
  resource: TimeWindowResource,
  entryDate: Date | string | null | undefined,
  opts?: { allowFuture?: boolean; label?: string }
): void {
  const limits = getTimeWindows(access, resource);
  const days = limits.createBackdateDays;
  if (days == null) return;
  const d = parseDateOnly(entryDate) || startOfLocalDay();
  const today = startOfLocalDay();
  if (opts?.allowFuture === false && d.getTime() > today.getTime()) {
    throw timeWindowDeniedError(
      `${opts?.label || 'Entry date'} cannot be in the future`,
      { createBackdateDays: days }
    );
  }
  const earliest = startOfLocalDay();
  earliest.setDate(earliest.getDate() - days);
  if (d.getTime() < earliest.getTime()) {
    throw timeWindowDeniedError(
      `Cannot create with ${opts?.label || 'date'} older than ${days} day(s) (earliest ${ymd(earliest)})`,
      {
        createBackdateDays: days,
        earliestDate: ymd(earliest),
        entryDate: ymd(d),
      }
    );
  }
}

/** Assert an existing entry’s date is within update_max_age_days of today. */
export function assertUpdateMaxAge(
  access: EffectiveAccess | null | undefined,
  resource: TimeWindowResource,
  entryDate: Date | string | null | undefined,
  opts?: { label?: string }
): void {
  const limits = getTimeWindows(access, resource);
  const days = limits.updateMaxAgeDays;
  if (days == null) return;
  const d = parseDateOnly(entryDate);
  if (!d) return;
  const earliest = startOfLocalDay();
  earliest.setDate(earliest.getDate() - days);
  if (d.getTime() < earliest.getTime()) {
    throw timeWindowDeniedError(
      `Cannot update ${opts?.label || 'entry'} older than ${days} day(s) (dated ${ymd(d)})`,
      {
        updateMaxAgeDays: days,
        earliestDate: ymd(earliest),
        entryDate: ymd(d),
      }
    );
  }
}

/** When changing a date on update, both max-age on the old row and backdate on the new date apply. */
export function assertUpdateWithOptionalNewDate(
  access: EffectiveAccess | null | undefined,
  resource: TimeWindowResource,
  existingDate: Date | string | null | undefined,
  newDate: Date | string | null | undefined
): void {
  assertUpdateMaxAge(access, resource, existingDate);
  if (newDate == null || String(newDate).trim() === '') return;
  const existing = parseDateOnly(existingDate);
  const next = parseDateOnly(newDate);
  // Resubmitting the same calendar date (typical form save) must not re-apply create-backdate;
  // that would block note-only edits on docs still inside update_max_age but outside create_backdate.
  const dateChanged =
    !existing || !next || existing.getTime() !== next.getTime();
  if (dateChanged) {
    assertCreateBackdate(access, resource, newDate, { label: 'new date' });
    // Also ensure the new date itself would still be editable under update window
    assertUpdateMaxAge(access, resource, newDate, { label: 'new date' });
  }
}

export function normalizeTimeWindowInput(raw: any): TimeWindowRow | null {
  const resource = String(raw?.resource || '').trim() as TimeWindowResource;
  if (!TIME_WINDOW_RESOURCES.includes(resource)) return null;
  return {
    resource,
    createBackdateDays: parseDays(raw.createBackdateDays ?? raw.create_backdate_days),
    updateMaxAgeDays: parseDays(raw.updateMaxAgeDays ?? raw.update_max_age_days),
    viewHistoryDays: parseDays(raw.viewHistoryDays ?? raw.view_history_days),
  };
}

export async function loadUserTimeWindowRows(userId: string): Promise<TimeWindowRow[]> {
  const rows = await executeQuery<{
    resource: string;
    create_backdate_days: number | null;
    update_max_age_days: number | null;
    view_history_days: number | null;
  }>(
    `SELECT resource, create_backdate_days, update_max_age_days, view_history_days
     FROM user_time_windows WHERE user_id = ?`,
    [userId]
  );
  return rows
    .map((r) => normalizeTimeWindowInput({
      resource: r.resource,
      createBackdateDays: r.create_backdate_days,
      updateMaxAgeDays: r.update_max_age_days,
      viewHistoryDays: r.view_history_days,
    }))
    .filter(Boolean) as TimeWindowRow[];
}

export async function loadRoleTimeWindowRows(roleIds: string[]): Promise<TimeWindowRow[]> {
  if (!roleIds.length) return [];
  const ph = roleIds.map(() => '?').join(',');
  const rows = await executeQuery<{
    resource: string;
    create_backdate_days: number | null;
    update_max_age_days: number | null;
    view_history_days: number | null;
  }>(
    `SELECT resource, create_backdate_days, update_max_age_days, view_history_days
     FROM role_time_windows WHERE role_id IN (${ph})`,
    roleIds
  );
  return rows
    .map((r) => normalizeTimeWindowInput({
      resource: r.resource,
      createBackdateDays: r.create_backdate_days,
      updateMaxAgeDays: r.update_max_age_days,
      viewHistoryDays: r.view_history_days,
    }))
    .filter(Boolean) as TimeWindowRow[];
}

/**
 * Resolve effective windows:
 * - Admin → unlimited
 * - If user has an explicit row for a resource → use it (field null = unlimited)
 * - Else merge role rows: most-restrictive for each field (MIN of set days).
 *   Missing role row / null field → unlimited for that field when merging via MIN
 *   only among defined values; if no defined values → unlimited.
 *
 * Using MIN (restrictive) for role union when multiple roles set numbers — safer for
 * “clerk + auditor” than accidentally opening a year of history. If any contributing
 * role leaves a field null (unlimited) AND another sets a number, the number wins
 * only when we take MIN of defined; nulls are ignored in the MIN. That matches
 * “most restrictive among configured limits”.
 */
export function mergeTimeWindows(
  userRows: TimeWindowRow[],
  roleRows: TimeWindowRow[],
  isAdmin: boolean
): TimeWindowRow[] {
  if (isAdmin) {
    return TIME_WINDOW_RESOURCES.map((resource) => ({
      resource,
      ...UNLIMITED_WINDOWS,
    }));
  }

  const out: TimeWindowRow[] = [];
  for (const resource of TIME_WINDOW_RESOURCES) {
    const userHit = userRows.find((r) => r.resource === resource);
    if (userHit) {
      out.push({ ...userHit });
      continue;
    }
    const roleHits = roleRows.filter((r) => r.resource === resource);
    if (!roleHits.length) {
      out.push({ resource, ...UNLIMITED_WINDOWS });
      continue;
    }
    const minOrNull = (picker: (r: TimeWindowRow) => number | null): number | null => {
      const vals = roleHits.map(picker).filter((v): v is number => v != null);
      if (!vals.length) return null;
      return Math.min(...vals);
    };
    out.push({
      resource,
      createBackdateDays: minOrNull((r) => r.createBackdateDays),
      updateMaxAgeDays: minOrNull((r) => r.updateMaxAgeDays),
      viewHistoryDays: minOrNull((r) => r.viewHistoryDays),
    });
  }
  return out;
}

export async function resolveEffectiveTimeWindows(
  userId: string,
  roleIds: string[],
  isAdmin: boolean
): Promise<TimeWindowRow[]> {
  if (isAdmin) {
    return TIME_WINDOW_RESOURCES.map((resource) => ({
      resource,
      ...UNLIMITED_WINDOWS,
    }));
  }
  const [userRows, roleRows] = await Promise.all([
    loadUserTimeWindowRows(userId),
    loadRoleTimeWindowRows(roleIds),
  ]);
  return mergeTimeWindows(userRows, roleRows, false);
}

/** Copy role time windows onto user for resources the user does not already have. */
export async function copyRoleTimeWindowsOntoUser(userId: string, roleId: string): Promise<void> {
  const roleRows = await loadRoleTimeWindowRows([roleId]);
  if (!roleRows.length) return;
  const existing = await loadUserTimeWindowRows(userId);
  const have = new Set(existing.map((r) => r.resource));
  for (const row of roleRows) {
    if (have.has(row.resource)) continue;
    await executeQuery(
      `INSERT INTO user_time_windows
       (id, user_id, resource, create_backdate_days, update_max_age_days, view_history_days)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        uuidv4(),
        userId,
        row.resource,
        row.createBackdateDays,
        row.updateMaxAgeDays,
        row.viewHistoryDays,
      ]
    );
    have.add(row.resource);
  }
}

export async function replaceUserTimeWindows(
  userId: string,
  rows: Array<Partial<TimeWindowRow> & { resource: string }>
): Promise<void> {
  await executeQuery(`DELETE FROM user_time_windows WHERE user_id = ?`, [userId]);
  for (const raw of rows) {
    const row = normalizeTimeWindowInput(raw);
    if (!row) continue;
    await executeQuery(
      `INSERT INTO user_time_windows
       (id, user_id, resource, create_backdate_days, update_max_age_days, view_history_days)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        uuidv4(),
        userId,
        row.resource,
        row.createBackdateDays,
        row.updateMaxAgeDays,
        row.viewHistoryDays,
      ]
    );
  }
}

export async function replaceRoleTimeWindows(
  roleId: string,
  rows: Array<Partial<TimeWindowRow> & { resource: string }>
): Promise<void> {
  await executeQuery(`DELETE FROM role_time_windows WHERE role_id = ?`, [roleId]);
  for (const raw of rows) {
    const row = normalizeTimeWindowInput(raw);
    if (!row) continue;
    await executeQuery(
      `INSERT INTO role_time_windows
       (id, role_id, resource, create_backdate_days, update_max_age_days, view_history_days)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        uuidv4(),
        roleId,
        row.resource,
        row.createBackdateDays,
        row.updateMaxAgeDays,
        row.viewHistoryDays,
      ]
    );
  }
}

/** Seed role defaults once (idempotent when role already has any time-window row). */
export async function seedRoleTimeWindowIfEmpty(
  roleId: string,
  resource: TimeWindowResource,
  limits: TimeWindowLimits
): Promise<void> {
  const existing = await executeQuerySingle<{ n: number }>(
    `SELECT COUNT(*) AS n FROM role_time_windows WHERE role_id = ? AND resource = ?`,
    [roleId, resource]
  );
  if (existing && Number(existing.n) > 0) return;
  await executeQuery(
    `INSERT INTO role_time_windows
     (id, role_id, resource, create_backdate_days, update_max_age_days, view_history_days)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      uuidv4(),
      roleId,
      resource,
      limits.createBackdateDays,
      limits.updateMaxAgeDays,
      limits.viewHistoryDays,
    ]
  );
}
