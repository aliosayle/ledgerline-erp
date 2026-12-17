import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';

export type PosPriceChangeActor = {
  userId?: string | null;
  username?: string | null;
};

let ensured = false;

export async function ensureStockPosPriceHistorySchema() {
  if (ensured) return;
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS stock_pos_price_history (
      id VARCHAR(36) PRIMARY KEY,
      item_code VARCHAR(64) NOT NULL,
      old_price DECIMAL(18, 6) NULL,
      new_price DECIMAL(18, 6) NOT NULL,
      changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      changed_by_user_id VARCHAR(36) NULL,
      changed_by_username VARCHAR(100) NULL,
      note VARCHAR(500) NULL,
      INDEX idx_spph_item_changed (item_code, changed_at, id),
      INDEX idx_spph_changed_at (changed_at),
      INDEX idx_spph_note (note(191))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

function mapHistory(row: any) {
  return {
    id: row.id,
    itemCode: row.item_code,
    oldPrice: row.old_price != null ? Number(row.old_price) : null,
    newPrice: Number(row.new_price),
    changedAt: row.changed_at,
    changedByUserId: row.changed_by_user_id || null,
    changedByUsername: row.changed_by_username || null,
    note: row.note || null,
  };
}

export function posPricesDiffer(
  a: number | null | undefined,
  b: number | null | undefined
): boolean {
  if (a == null && b == null) return false;
  if (a == null || b == null) return true;
  return Number(a) !== Number(b);
}

export async function insertPosPriceHistory(opts: {
  itemCode: string;
  oldPrice: number | null;
  newPrice: number;
  actor?: PosPriceChangeActor;
  note?: string | null;
  changedAt?: Date | string | null;
}) {
  await ensureStockPosPriceHistorySchema();
  const item = String(opts.itemCode || '').trim();
  if (!item) throw Object.assign(new Error('itemCode required'), { status: 400 });
  const id = uuidv4();
  await executeQuery(
    `INSERT INTO stock_pos_price_history
      (id, item_code, old_price, new_price, changed_at,
       changed_by_user_id, changed_by_username, note)
     VALUES (?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), ?, ?, ?)`,
    [
      id,
      item,
      opts.oldPrice,
      opts.newPrice,
      opts.changedAt ?? null,
      opts.actor?.userId || null,
      opts.actor?.username || null,
      opts.note ?? null,
    ]
  );
  return id;
}

/** Append history when POS price changes (no-op if unchanged unless force). */
export async function recordPosPriceChange(opts: {
  itemCode: string;
  oldPrice: number | null | undefined;
  newPrice: number | null | undefined;
  actor?: PosPriceChangeActor;
  note?: string | null;
  changedAt?: Date | string | null;
  /** When true, append even if prices match (import seed). */
  force?: boolean;
}) {
  const oldP = opts.oldPrice == null ? null : Number(opts.oldPrice);
  const newP = opts.newPrice == null ? null : Number(opts.newPrice);
  if (newP == null) return null;
  if (!opts.force && !posPricesDiffer(oldP, newP)) return null;
  return insertPosPriceHistory({
    itemCode: opts.itemCode,
    oldPrice: oldP,
    newPrice: newP,
    actor: opts.actor,
    note:
      opts.note ??
      (oldP == null ? 'Initial POS price' : null),
    changedAt: opts.changedAt,
  });
}

export async function listItemPosPriceHistory(
  itemCode: string,
  opts?: { limit?: number }
) {
  await ensureStockPosPriceHistorySchema();
  const code = String(itemCode || '').trim();
  if (!code) return [];
  const lim = Math.min(2000, Math.max(1, Number(opts?.limit) || 500));
  const rows = await executeQuery(
    `SELECT *
     FROM stock_pos_price_history
     WHERE item_code = ?
     ORDER BY changed_at DESC, id DESC
     LIMIT ?`,
    [code, lim]
  );
  return rows.map(mapHistory);
}

export async function hasMinervaStockOldImport(itemCode?: string | null) {
  await ensureStockPosPriceHistorySchema();
  const code = itemCode ? String(itemCode).trim() : '';
  if (code) {
    const row = await executeQuerySingle<{ n: number }>(
      `SELECT COUNT(*) AS n FROM stock_pos_price_history
       WHERE item_code = ? AND note LIKE 'Minerva STOCK_OLD%'`,
      [code]
    );
    return Number(row?.n || 0) > 0;
  }
  const row = await executeQuerySingle<{ n: number }>(
    `SELECT COUNT(*) AS n FROM stock_pos_price_history
     WHERE note LIKE 'Minerva STOCK_OLD%'`
  );
  return Number(row?.n || 0) > 0;
}
