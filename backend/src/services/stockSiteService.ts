import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';

let ensured = false;

export async function ensureStockSitesSchema() {
  if (ensured) return;
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS stock_item_sites (
      id VARCHAR(36) PRIMARY KEY,
      item_code VARCHAR(64) NOT NULL,
      site_code VARCHAR(64) NOT NULL,
      qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
      min_qty DECIMAL(18, 4) NULL,
      max_qty DECIMAL(18, 4) NULL,
      note VARCHAR(500) NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_sis_item_site (item_code, site_code),
      INDEX idx_sis_site (site_code),
      INDEX idx_sis_item (item_code)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

function round4(x: number) {
  return Math.round(x * 10000) / 10000;
}

/** Upsert site row and apply qty delta. Creates site with 0 if missing. */
export async function applySiteQtyDelta(itemCode: string, siteCode: string, qtyDelta: number) {
  await ensureStockSitesSchema();
  const item = String(itemCode || '').trim();
  const site = String(siteCode || '').trim();
  if (!item || !site || !qtyDelta) return null;

  const existing = await executeQuerySingle<{ id: string; qty: number }>(
    `SELECT id, qty FROM stock_item_sites WHERE item_code = ? AND site_code = ? LIMIT 1`,
    [item, site]
  );
  if (existing) {
    const next = round4(Number(existing.qty) + qtyDelta);
    await executeQuery(`UPDATE stock_item_sites SET qty = ? WHERE id = ?`, [next, existing.id]);
    return existing.id;
  }
  const id = uuidv4();
  await executeQuery(
    `INSERT INTO stock_item_sites (id, item_code, site_code, qty) VALUES (?,?,?,?)`,
    [id, item, site, round4(qtyDelta)]
  );
  return id;
}

export async function listItemSites(
  itemCode: string,
  opts?: { allowedSiteCodes?: Set<string> | null }
) {
  await ensureStockSitesSchema();
  const code = String(itemCode || '').trim();
  if (!code) return [];
  const allowed = opts?.allowedSiteCodes;
  if (allowed !== undefined && allowed !== null && !allowed.size) return [];
  const rows = await executeQuery(
    `SELECT * FROM stock_item_sites WHERE item_code = ? ORDER BY site_code`,
    [code]
  );
  let mapped = rows.map((r: any) => ({
    id: r.id,
    itemCode: r.item_code,
    siteCode: r.site_code,
    qty: Number(r.qty ?? 0),
    minQty: r.min_qty != null ? Number(r.min_qty) : null,
    maxQty: r.max_qty != null ? Number(r.max_qty) : null,
    note: r.note || null,
    updatedAt: r.updated_at,
  }));
  if (allowed) {
    mapped = mapped.filter((r) => allowed.has(String(r.siteCode || '').trim()));
  }
  return mapped;
}

/** Distinct site codes for scope picker / lookups. */
export async function listDistinctSiteCodes(q?: string | null, limit = 80) {
  await ensureStockSitesSchema();
  const needle = String(q || '').trim();
  const lim = Math.min(200, Math.max(1, Number(limit) || 80));
  const params: any[] = [];
  let filter = '';
  if (needle) {
    filter = 'WHERE site_code LIKE ?';
    params.push(`%${needle}%`);
  }
  const rows = await executeQuery<{ site_code: string }>(
    `SELECT DISTINCT site_code FROM stock_item_sites ${filter}
     ORDER BY site_code ASC LIMIT ?`,
    [...params, lim]
  );
  return rows
    .map((r) => String(r.site_code || '').trim())
    .filter(Boolean)
    .map((code) => ({ id: code, code, name: code }));
}

/** Pending transfers: posted transfer movements with site_from/to for an item. */
export async function listPendingTransfers(itemCode?: string | null, limit = 200) {
  const where = [`doc_type IN ('stock_transfer','stock_transfer_out','stock_transfer_in')`];
  const params: any[] = [];
  if (itemCode) {
    where.push('item_code = ?');
    params.push(String(itemCode).trim());
  }
  const lim = Math.min(2000, Math.max(1, Number(limit) || 200));
  const rows = await executeQuery(
    `SELECT * FROM stock_movements
     WHERE ${where.join(' AND ')}
     ORDER BY moved_at DESC
     LIMIT ?`,
    [...params, lim]
  );
  return rows.map((row: any) => ({
    id: row.id,
    itemCode: row.item_code,
    movedAt: row.moved_at,
    qtyIn: Number(row.qty_in ?? 0),
    qtyOut: Number(row.qty_out ?? 0),
    qtyDelta: Number(row.qty_delta ?? 0),
    docType: row.doc_type,
    docNo: row.doc_no,
    siteFrom: row.site_from,
    siteTo: row.site_to,
    note: row.note,
  }));
}

export async function upsertSiteRow(opts: {
  itemCode: string;
  siteCode: string;
  qty?: number;
  minQty?: number | null;
  maxQty?: number | null;
  note?: string | null;
}) {
  await ensureStockSitesSchema();
  const item = String(opts.itemCode || '').trim();
  const site = String(opts.siteCode || '').trim();
  if (!item || !site) return null;
  const existing = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM stock_item_sites WHERE item_code = ? AND site_code = ? LIMIT 1`,
    [item, site]
  );
  if (existing) {
    await executeQuery(
      `UPDATE stock_item_sites SET
        qty = COALESCE(?, qty),
        min_qty = COALESCE(?, min_qty),
        max_qty = COALESCE(?, max_qty),
        note = COALESCE(?, note)
       WHERE id = ?`,
      [
        opts.qty != null ? round4(opts.qty) : null,
        opts.minQty ?? null,
        opts.maxQty ?? null,
        opts.note ?? null,
        existing.id,
      ]
    );
    return existing.id;
  }
  const id = uuidv4();
  await executeQuery(
    `INSERT INTO stock_item_sites (id, item_code, site_code, qty, min_qty, max_qty, note)
     VALUES (?,?,?,?,?,?,?)`,
    [
      id,
      item,
      site,
      round4(Number(opts.qty) || 0),
      opts.minQty ?? null,
      opts.maxQty ?? null,
      opts.note ?? null,
    ]
  );
  return id;
}
