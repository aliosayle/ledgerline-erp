import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';

let ensured = false;

/** UUID / internal key fields — never persist as visible grid columns. */
const HIDDEN_ID_FIELDS = new Set([
  'id',
  'parentId',
  'currencyId',
  'userId',
  'entityId',
  'grantedBy',
]);

export type GridLayoutPayload = {
  dxState?: unknown;
  actionsPinned?: boolean;
  [key: string]: unknown;
};

/** Defense-in-depth: strip UUID columns from stored DX layout state. */
export function sanitizeStoredDxState(state: unknown): unknown {
  if (!state || typeof state !== 'object') return state;
  const next: any = { ...(state as object) };
  if (Array.isArray(next.columns)) {
    next.columns = next.columns
      .filter((c: any) => {
        const field = c?.dataField || c?.name;
        if (!field) return true;
        return !HIDDEN_ID_FIELDS.has(String(field));
      })
      .map((c: any) => {
        const field = String(c?.dataField || c?.name || '');
        // Account code must stay visible if present in a saved layout.
        if (field === 'code') return { ...c, visible: true };
        return c;
      });
  }
  return next;
}

export async function ensureGridLayoutsTable(): Promise<void> {
  if (ensured) return;
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS user_grid_layouts (
      id VARCHAR(36) PRIMARY KEY,
      user_id VARCHAR(36) NOT NULL,
      grid_key VARCHAR(120) NOT NULL,
      layout_json JSON NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_user_grid (user_id, grid_key),
      INDEX idx_grid_layouts_user (user_id),
      CONSTRAINT fk_grid_layouts_user
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

export async function getGridLayout(userId: string, gridKey: string): Promise<GridLayoutPayload | null> {
  await ensureGridLayoutsTable();
  const row = await executeQuerySingle<{ layout_json: any }>(
    `SELECT layout_json FROM user_grid_layouts WHERE user_id = ? AND grid_key = ? LIMIT 1`,
    [userId, gridKey]
  );
  if (!row) return null;
  const raw = row.layout_json;
  if (raw == null) return null;
  let parsed: GridLayoutPayload | null = null;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw) as GridLayoutPayload;
    } catch {
      return null;
    }
  } else {
    parsed = raw as GridLayoutPayload;
  }
  if (!parsed) return null;
  return {
    ...parsed,
    dxState: sanitizeStoredDxState(parsed.dxState),
  };
}

export async function saveGridLayout(
  userId: string,
  gridKey: string,
  layout: GridLayoutPayload
): Promise<GridLayoutPayload> {
  await ensureGridLayoutsTable();
  const safe: GridLayoutPayload = {
    dxState: sanitizeStoredDxState(layout?.dxState ?? null),
    actionsPinned: Boolean(layout?.actionsPinned),
  };
  const existing = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM user_grid_layouts WHERE user_id = ? AND grid_key = ? LIMIT 1`,
    [userId, gridKey]
  );
  const json = JSON.stringify(safe);
  if (existing?.id) {
    await executeQuery(
      `UPDATE user_grid_layouts SET layout_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [json, existing.id]
    );
  } else {
    await executeQuery(
      `INSERT INTO user_grid_layouts (id, user_id, grid_key, layout_json) VALUES (?, ?, ?, ?)`,
      [uuidv4(), userId, gridKey, json]
    );
  }
  return safe;
}

export async function deleteGridLayout(userId: string, gridKey: string): Promise<void> {
  await ensureGridLayoutsTable();
  await executeQuery(`DELETE FROM user_grid_layouts WHERE user_id = ? AND grid_key = ?`, [
    userId,
    gridKey,
  ]);
}
