import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';

export type PriceChangeActor = {
  userId?: string | null;
  username?: string | null;
};

let ensured = false;

export async function ensureStockSitePricesSchema() {
  if (ensured) return;

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS stock_intprice_sites (
      id VARCHAR(36) PRIMARY KEY,
      site_code VARCHAR(64) NOT NULL,
      site_name VARCHAR(100) NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      sort_order INT NOT NULL DEFAULT 0,
      source VARCHAR(32) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_sis_site_code (site_code),
      UNIQUE KEY uq_sis_site_name (site_name),
      INDEX idx_sis_active_sort (is_active, sort_order, site_name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS stock_site_prices (
      id VARCHAR(36) PRIMARY KEY,
      item_code VARCHAR(64) NOT NULL,
      site_code VARCHAR(64) NOT NULL,
      price DECIMAL(18, 6) NOT NULL DEFAULT 0,
      note VARCHAR(500) NULL,
      updated_by_user_id VARCHAR(36) NULL,
      updated_by_username VARCHAR(100) NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_ssp_item_site (item_code, site_code),
      INDEX idx_ssp_site (site_code),
      INDEX idx_ssp_item (item_code)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS stock_site_price_history (
      id VARCHAR(36) PRIMARY KEY,
      item_code VARCHAR(64) NOT NULL,
      site_code VARCHAR(64) NOT NULL,
      old_price DECIMAL(18, 6) NULL,
      new_price DECIMAL(18, 6) NOT NULL,
      changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      changed_by_user_id VARCHAR(36) NULL,
      changed_by_username VARCHAR(100) NULL,
      note VARCHAR(500) NULL,
      INDEX idx_ssph_item_site_changed (item_code, site_code, changed_at, id),
      INDEX idx_ssph_changed_at (changed_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  ensured = true;
}

function n(v: unknown, fallback: number | null = null): number | null {
  if (v === undefined || v === null || v === '') return fallback;
  const x = Number(v);
  return Number.isFinite(x) ? x : fallback;
}

function mapSite(row: any) {
  return {
    id: row.id,
    siteCode: row.site_code,
    siteName: row.site_name,
    isActive: Boolean(row.is_active),
    sortOrder: Number(row.sort_order ?? 0),
    source: row.source || null,
  };
}

function mapPrice(row: any) {
  return {
    id: row.id,
    itemCode: row.item_code,
    siteCode: row.site_code,
    siteName: row.site_name || null,
    price: Number(row.price ?? 0),
    note: row.note || null,
    updatedByUserId: row.updated_by_user_id || null,
    updatedByUsername: row.updated_by_username || null,
    updatedAt: row.updated_at,
    createdAt: row.created_at,
  };
}

function mapHistory(row: any) {
  return {
    id: row.id,
    itemCode: row.item_code,
    siteCode: row.site_code,
    siteName: row.site_name || null,
    oldPrice: row.old_price != null ? Number(row.old_price) : null,
    newPrice: Number(row.new_price),
    changedAt: row.changed_at,
    changedByUserId: row.changed_by_user_id || null,
    changedByUsername: row.changed_by_username || null,
    note: row.note || null,
  };
}

function pricesDiffer(a: number | null | undefined, b: number | null | undefined): boolean {
  if (a == null && b == null) return false;
  if (a == null || b == null) return true;
  return Number(a) !== Number(b);
}

export async function listIntpriceSites(opts?: { activeOnly?: boolean }) {
  await ensureStockSitePricesSchema();
  const where = opts?.activeOnly ? ' WHERE is_active = 1' : '';
  const rows = await executeQuery(
    `SELECT * FROM stock_intprice_sites${where} ORDER BY sort_order ASC, site_name ASC`
  );
  return rows.map(mapSite);
}

export async function upsertIntpriceSite(data: {
  siteCode: string;
  siteName: string;
  isActive?: boolean;
  sortOrder?: number;
  source?: string | null;
}) {
  await ensureStockSitePricesSchema();
  const code = String(data.siteCode || '').trim();
  const name = String(data.siteName || '').trim();
  if (!code || !name) throw Object.assign(new Error('siteCode and siteName required'), { status: 400 });
  const existing = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM stock_intprice_sites WHERE site_code = ? OR site_name = ? LIMIT 1`,
    [code, name]
  );
  if (existing) {
    await executeQuery(
      `UPDATE stock_intprice_sites SET
        site_code = ?, site_name = ?,
        is_active = COALESCE(?, is_active),
        sort_order = COALESCE(?, sort_order),
        source = COALESCE(?, source)
       WHERE id = ?`,
      [
        code,
        name,
        data.isActive === undefined ? null : Boolean(data.isActive),
        data.sortOrder ?? null,
        data.source ?? null,
        existing.id,
      ]
    );
    return existing.id;
  }
  const id = uuidv4();
  await executeQuery(
    `INSERT INTO stock_intprice_sites (id, site_code, site_name, is_active, sort_order, source)
     VALUES (?,?,?,?,?,?)`,
    [
      id,
      code,
      name,
      data.isActive === undefined ? true : Boolean(data.isActive),
      data.sortOrder ?? 0,
      data.source ?? 'atlas',
    ]
  );
  return id;
}

export async function listItemSitePrices(
  itemCode: string,
  opts?: { allowedSiteCodes?: Set<string> | null }
) {
  await ensureStockSitePricesSchema();
  const code = String(itemCode || '').trim();
  if (!code) return [];
  const allowed = opts?.allowedSiteCodes;
  if (allowed !== undefined && allowed !== null && !allowed.size) return [];

  // Left-join master sites so every configured place appears even if no price yet.
  const rows = await executeQuery(
    `SELECT
        COALESCE(p.id, CONCAT('virt-', s.site_code)) AS id,
        ? AS item_code,
        s.site_code,
        s.site_name,
        COALESCE(p.price, 0) AS price,
        p.note,
        p.updated_by_user_id,
        p.updated_by_username,
        p.updated_at,
        p.created_at,
        CASE WHEN p.id IS NULL THEN 0 ELSE 1 END AS has_row
     FROM stock_intprice_sites s
     LEFT JOIN stock_site_prices p
       ON p.site_code = s.site_code AND p.item_code = ?
     WHERE s.is_active = 1
     ORDER BY s.sort_order ASC, s.site_name ASC`,
    [code, code]
  );

  // Also include orphan prices whose site is not in the master (legacy / free-typed)
  const orphans = await executeQuery(
    `SELECT p.*, NULL AS site_name, 1 AS has_row
     FROM stock_site_prices p
     LEFT JOIN stock_intprice_sites s ON s.site_code = p.site_code
     WHERE p.item_code = ? AND s.id IS NULL
     ORDER BY p.site_code`,
    [code]
  );

  let mapped = [...rows, ...orphans].map(mapPrice);
  if (allowed) {
    mapped = mapped.filter((r) => allowed.has(String(r.siteCode || '').trim()));
  }
  return mapped;
}

async function insertHistory(opts: {
  itemCode: string;
  siteCode: string;
  oldPrice: number | null;
  newPrice: number;
  actor?: PriceChangeActor;
  note?: string | null;
  changedAt?: Date | string | null;
}) {
  const id = uuidv4();
  await executeQuery(
    `INSERT INTO stock_site_price_history
      (id, item_code, site_code, old_price, new_price, changed_at,
       changed_by_user_id, changed_by_username, note)
     VALUES (?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), ?, ?, ?)`,
    [
      id,
      opts.itemCode,
      opts.siteCode,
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

export async function upsertItemSitePrice(
  opts: {
    itemCode: string;
    siteCode: string;
    price: number;
    note?: string | null;
    /** When true, always append history even if price unchanged (import seed). */
    forceHistory?: boolean;
    historyNote?: string | null;
    changedAt?: Date | string | null;
  },
  actor?: PriceChangeActor
) {
  await ensureStockSitePricesSchema();
  const item = String(opts.itemCode || '').trim();
  const site = String(opts.siteCode || '').trim();
  if (!item || !site) {
    throw Object.assign(new Error('itemCode and siteCode required'), { status: 400 });
  }
  const itemExists = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM stock_items WHERE item_code = ? LIMIT 1`,
    [item]
  );
  if (!itemExists) {
    throw Object.assign(new Error('Stock item not found'), { status: 404 });
  }

  const newPrice = n(opts.price, 0) ?? 0;
  const existing = await executeQuerySingle<{ id: string; price: number }>(
    `SELECT id, price FROM stock_site_prices WHERE item_code = ? AND site_code = ? LIMIT 1`,
    [item, site]
  );

  const oldPrice = existing ? Number(existing.price) : null;
  const changed = pricesDiffer(oldPrice, newPrice);

  if (existing) {
    await executeQuery(
      `UPDATE stock_site_prices SET
         price = ?,
         note = COALESCE(?, note),
         updated_by_user_id = ?,
         updated_by_username = ?
       WHERE id = ?`,
      [
        newPrice,
        opts.note ?? null,
        actor?.userId || null,
        actor?.username || null,
        existing.id,
      ]
    );
  } else {
    const id = uuidv4();
    await executeQuery(
      `INSERT INTO stock_site_prices
        (id, item_code, site_code, price, note, updated_by_user_id, updated_by_username)
       VALUES (?,?,?,?,?,?,?)`,
      [
        id,
        item,
        site,
        newPrice,
        opts.note ?? null,
        actor?.userId || null,
        actor?.username || null,
      ]
    );
  }

  if (changed || opts.forceHistory) {
    await insertHistory({
      itemCode: item,
      siteCode: site,
      oldPrice,
      newPrice,
      actor,
      note: opts.historyNote ?? opts.note ?? (oldPrice == null ? 'Initial site price' : null),
      changedAt: opts.changedAt,
    });
  }

  const rows = await listItemSitePrices(item);
  return rows.find((r) => r.siteCode === site) || null;
}

export async function listItemSitePriceHistory(
  itemCode: string,
  opts?: { siteCode?: string | null; limit?: number; allowedSiteCodes?: Set<string> | null }
) {
  await ensureStockSitePricesSchema();
  const code = String(itemCode || '').trim();
  if (!code) return [];
  const allowed = opts?.allowedSiteCodes;
  if (allowed !== undefined && allowed !== null && !allowed.size) return [];

  const lim = Math.min(2000, Math.max(1, Number(opts?.limit) || 500));
  const params: any[] = [code];
  let siteFilter = '';
  if (opts?.siteCode) {
    siteFilter = ' AND h.site_code = ?';
    params.push(String(opts.siteCode).trim());
  }

  const rows = await executeQuery(
    `SELECT h.*, s.site_name
     FROM stock_site_price_history h
     LEFT JOIN stock_intprice_sites s ON s.site_code = h.site_code
     WHERE h.item_code = ?${siteFilter}
     ORDER BY h.changed_at DESC, h.id DESC
     LIMIT ?`,
    [...params, lim]
  );

  let mapped = rows.map(mapHistory);
  if (allowed) {
    mapped = mapped.filter((r) => allowed.has(String(r.siteCode || '').trim()));
  }
  return mapped;
}
