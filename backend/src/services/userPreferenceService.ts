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
]);

/** Defaults when no row exists for the user. */
export const PREF_DEFAULTS: Record<string, unknown> = {
  coa_hide_main_accounts: true,
  je_line_columns: {
    visible: {
      accountId: true,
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
};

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
  const existing = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM user_preferences WHERE user_id = ? AND pref_key = ? LIMIT 1`,
    [userId, prefKey]
  );
  const json = JSON.stringify(value);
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
  return { key: prefKey, value, isDefault: false };
}
