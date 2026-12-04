import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';

let ensured = false;

/** Allow-listed preference keys (prevents arbitrary key spam). */
export const ALLOWED_PREF_KEYS = new Set([
  /** Chart of Accounts: hide header/parent (main) accounts. Default true (Minerva-like). */
  'coa_hide_main_accounts',
  /**
   * Journal Entry lines grid: which optional columns are visible.
   * Value shape: { visible: Record<string, boolean> }
   */
  'je_line_columns',
  /**
   * Payment / Pay Check debit lines grid columns.
   * Value shape: { visible: Record<string, boolean> }
   */
  'payment_line_columns',
  /** Currency id preselected on JE Curr 2 and blank document currency fields. */
  'default_currency_id',
  /** Default paying (credit) account on Payment / Pay Check New. */
  'default_paying_account_id',
  /** Account statement / movements: include child/sub-accounts by default. */
  'statement_include_children',
  /** Journal Entry header transaction type default (e.g. ALL / NOM / master id). */
  'default_transaction_type',
  /** Default DataGrid page size across ErpGridChrome grids. */
  'default_page_size',
  /** DateBox / date column display format (DevExtreme). */
  'date_display_format',
  /**
   * Sidebar layout: top-level section order + hidden paths.
   * Value shape: { order: string[]; hidden: string[] }
   */
  'sidebar_nav',
]);

/** Defaults when no row exists for the user. */
export const PREF_DEFAULTS: Record<string, unknown> = {
  coa_hide_main_accounts: true,
  je_line_columns: {
    visible: {
      accountId: true,
      /** Name already shown in Acc # — off by default. */
      accountName: false,
      currencyCode: true,
      note: true,
      refNo: false,
      debit: true,
      credit: true,
      debitLc: true,
      creditLc: true,
      debit2: false,
      credit2: false,
      job: false,
      department: false,
      contact: false,
      dueDate: false,
      currRate: false,
      rate2: false,
      lineDate: false,
      amount2: false,
    },
  },
  payment_line_columns: {
    visible: {
      accountId: true,
      accountName: false,
      note: true,
      refNo: false,
      currencyId: true,
      currRate: true,
      debit: true,
      amountLc: true,
    },
  },
  default_currency_id: null,
  default_paying_account_id: null,
  statement_include_children: false,
  default_transaction_type: 'ALL',
  default_page_size: 25,
  date_display_format: 'dd/MM/yyyy',
  sidebar_nav: { order: [], hidden: [] },
};

const PAGE_SIZE_ALLOWED = new Set([25, 50, 100, 200, 500]);
const DATE_FORMAT_ALLOWED = new Set(['dd/MM/yyyy', 'yyyy-MM-dd', 'MM/dd/yyyy']);

/** Normalize / validate preference values before persist. */
export function normalizePrefValue(prefKey: string, value: unknown): unknown {
  switch (prefKey) {
    case 'coa_hide_main_accounts':
    case 'statement_include_children':
      return Boolean(value);
    case 'default_currency_id':
    case 'default_paying_account_id': {
      if (value == null || value === '') return null;
      return String(value).slice(0, 36);
    }
    case 'payment_line_columns': {
      const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
      const src =
        raw.visible && typeof raw.visible === 'object'
          ? (raw.visible as Record<string, unknown>)
          : (raw as Record<string, unknown>);
      const defaults =
        ((PREF_DEFAULTS.payment_line_columns as { visible?: Record<string, boolean> })?.visible) ||
        {};
      const visible: Record<string, boolean> = { ...defaults };
      for (const [k, v] of Object.entries(src)) {
        if (k === 'visible') continue;
        if (typeof v === 'boolean') visible[k] = v;
      }
      return { visible };
    }
    case 'default_transaction_type': {
      const s = String(value ?? 'ALL').trim().slice(0, 64);
      return s || 'ALL';
    }
    case 'default_page_size': {
      const n = Number(value);
      if (PAGE_SIZE_ALLOWED.has(n)) return n;
      return 25;
    }
    case 'date_display_format': {
      const s = String(value ?? 'dd/MM/yyyy');
      return DATE_FORMAT_ALLOWED.has(s) ? s : 'dd/MM/yyyy';
    }
    case 'sidebar_nav': {
      const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
      const order = Array.isArray(raw.order)
        ? raw.order.map((p) => String(p).slice(0, 120)).filter(Boolean).slice(0, 48)
        : [];
      const hidden = Array.isArray(raw.hidden)
        ? raw.hidden.map((p) => String(p).slice(0, 120)).filter(Boolean).slice(0, 48)
        : [];
      return { order, hidden };
    }
    case 'je_line_columns': {
      const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
      const src =
        raw.visible && typeof raw.visible === 'object'
          ? (raw.visible as Record<string, unknown>)
          : (raw as Record<string, unknown>);
      const defaults =
        ((PREF_DEFAULTS.je_line_columns as { visible?: Record<string, boolean> })?.visible) || {};
      const visible: Record<string, boolean> = { ...defaults };
      for (const [k, v] of Object.entries(src)) {
        if (k === 'visible') continue;
        if (typeof v === 'boolean') visible[k] = v;
      }
      return { visible };
    }
    default:
      return value;
  }
}

export async function listUserPreferences(
  userId: string
): Promise<Array<{ key: string; value: unknown; isDefault: boolean }>> {
  const keys = [...ALLOWED_PREF_KEYS];
  const out: Array<{ key: string; value: unknown; isDefault: boolean }> = [];
  for (const key of keys) {
    out.push(await getUserPreference(userId, key));
  }
  return out;
}

export async function ensureUserPreferencesTable(): Promise<void> {
  if (ensured) return;
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS user_preferences (
      id VARCHAR(36) PRIMARY KEY,
      user_id VARCHAR(36) NOT NULL,
      pref_key VARCHAR(120) NOT NULL,
      pref_value JSON NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_user_pref (user_id, pref_key),
      INDEX idx_user_prefs_user (user_id),
      CONSTRAINT fk_user_prefs_user
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

function parsePrefValue(raw: unknown): unknown {
  if (raw == null) return null;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

export async function getUserPreference(
  userId: string,
  prefKey: string
): Promise<{ key: string; value: unknown; isDefault: boolean }> {
  await ensureUserPreferencesTable();
  const row = await executeQuerySingle<{ pref_value: unknown }>(
    `SELECT pref_value FROM user_preferences WHERE user_id = ? AND pref_key = ? LIMIT 1`,
    [userId, prefKey]
  );
  if (!row) {
    return {
      key: prefKey,
      value: PREF_DEFAULTS[prefKey] ?? null,
      isDefault: true,
    };
  }
  return {
    key: prefKey,
    value: parsePrefValue(row.pref_value),
    isDefault: false,
  };
}

export async function setUserPreference(
  userId: string,
  prefKey: string,
  value: unknown
): Promise<{ key: string; value: unknown; isDefault: boolean }> {
  await ensureUserPreferencesTable();
  const normalized = normalizePrefValue(prefKey, value);
  const existing = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM user_preferences WHERE user_id = ? AND pref_key = ? LIMIT 1`,
    [userId, prefKey]
  );
  const json = JSON.stringify(normalized);
  if (existing?.id) {
    await executeQuery(
      `UPDATE user_preferences SET pref_value = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [json, existing.id]
    );
  } else {
    await executeQuery(
      `INSERT INTO user_preferences (id, user_id, pref_key, pref_value) VALUES (?, ?, ?, ?)`,
      [uuidv4(), userId, prefKey, json]
    );
  }
  return { key: prefKey, value: normalized, isDefault: false };
}
