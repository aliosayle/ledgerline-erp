import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';

let ensured = false;

export async function ensureStockSitesSchema() {
  if (ensured) return;
  // Fresh installs: UUID PK + site_code as unique Minerva business key.
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS stock_sites (
      id VARCHAR(36) NOT NULL,
      site_code VARCHAR(64) NOT NULL,
      site_name VARCHAR(120) NOT NULL,
      warehouse_code VARCHAR(32) NULL,
      source VARCHAR(32) NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      sort_order INT NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_stock_sites_code (site_code),
      UNIQUE KEY uq_stock_sites_name (site_name),
      INDEX idx_stock_sites_active_sort (is_active, sort_order, site_name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // Legacy: site_code was the PK (Minerva code). Promote to UUID PK; keep site_code unique.
  try {
    const idCols = await executeQuery<{ COLUMN_NAME: string }>(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'stock_sites'
         AND COLUMN_NAME = 'id'`
    );
    if (!idCols.length) {
      await executeQuery(`ALTER TABLE stock_sites ADD COLUMN id VARCHAR(36) NULL FIRST`);
      const rows = await executeQuery<{ site_code: string }>(
        `SELECT site_code FROM stock_sites WHERE id IS NULL OR id = ''`
      );
      for (const r of rows) {
        await executeQuery(`UPDATE stock_sites SET id = ? WHERE site_code = ? AND (id IS NULL OR id = '')`, [
          uuidv4(),
          r.site_code,
        ]);
      }
      await executeQuery(`ALTER TABLE stock_sites MODIFY COLUMN id VARCHAR(36) NOT NULL`);
      // Drop old PK on site_code, then PK(id) + unique(site_code)
      try {
        await executeQuery(`ALTER TABLE stock_sites DROP PRIMARY KEY`);
      } catch {
        /* already migrated / no PK */
      }
      await executeQuery(`ALTER TABLE stock_sites ADD PRIMARY KEY (id)`);
      try {
        await executeQuery(`ALTER TABLE stock_sites ADD UNIQUE KEY uq_stock_sites_code (site_code)`);
      } catch {
        /* unique already present */
      }
    }
  } catch {
    /* ignore race / privilege — next boot retries */
  }
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS stock_item_sites (
      id VARCHAR(36) PRIMARY KEY,
      item_code VARCHAR(64) NOT NULL,
      site_code VARCHAR(64) NOT NULL,
      sub_item VARCHAR(64) NOT NULL DEFAULT '-',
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
  // Older DBs created without sub_item
  try {
    const cols = await executeQuery<{ COLUMN_NAME: string }>(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'stock_item_sites'
         AND COLUMN_NAME = 'sub_item'`
    );
    if (!cols.length) {
      await executeQuery(
        `ALTER TABLE stock_item_sites
         ADD COLUMN sub_item VARCHAR(64) NOT NULL DEFAULT '-' AFTER site_code`
      );
    }
  } catch {
    /* ignore race / privilege */
  }
  ensured = true;
}

function round4(x: number) {
  return Math.round(x * 10000) / 10000;
}

/**
 * Resolve a typed/selected site value to a canonical site_code.
 * Accepts code or site_name (case-insensitive) from stock_sites / stock_intprice_sites.
 * Returns null when blank or unknown — callers should not invent orphan name-as-code rows.
 */
export async function resolveSiteCode(raw: string | null | undefined): Promise<string | null> {
  await ensureStockSitesSchema();
  const s = String(raw || '').trim();
  if (!s) return null;

  const byCode = await executeQuerySingle<{ site_code: string }>(
    `SELECT site_code FROM stock_sites WHERE site_code = ? LIMIT 1`,
    [s]
  );
  if (byCode?.site_code) return String(byCode.site_code);

  const byName = await executeQuerySingle<{ site_code: string }>(
    `SELECT site_code FROM stock_sites WHERE UPPER(TRIM(site_name)) = UPPER(?) LIMIT 1`,
    [s]
  );
  if (byName?.site_code) return String(byName.site_code);

  const byIpCode = await executeQuerySingle<{ site_code: string }>(
    `SELECT site_code FROM stock_intprice_sites WHERE site_code = ? LIMIT 1`,
    [s]
  );
  if (byIpCode?.site_code) return String(byIpCode.site_code);

  const byIpName = await executeQuerySingle<{ site_code: string }>(
    `SELECT site_code FROM stock_intprice_sites WHERE UPPER(TRIM(site_name)) = UPPER(?) LIMIT 1`,
    [s]
  );
  if (byIpName?.site_code) return String(byIpName.site_code);

  // Numeric/code already present on balances (legacy DETSTOCK codes without master row)
  const byBal = await executeQuerySingle<{ site_code: string }>(
    `SELECT site_code FROM stock_item_sites WHERE site_code = ? LIMIT 1`,
    [s]
  );
  if (byBal?.site_code) return String(byBal.site_code);

  return null;
}

/**
 * Display label for a stored site_from/site_to value (usually Minerva site_code).
 * Prefers stock_sites.site_name, then stock_intprice_sites, else the raw code/name.
 */
export async function resolveSiteDisplayName(raw: string | null | undefined): Promise<string | null> {
  const s = String(raw || '').trim();
  if (!s) return null;
  await ensureStockSitesSchema();
  const byCode = await executeQuerySingle<{ site_name: string }>(
    `SELECT site_name FROM stock_sites WHERE site_code = ? LIMIT 1`,
    [s]
  );
  if (byCode?.site_name) return String(byCode.site_name);
  const byIp = await executeQuerySingle<{ site_name: string }>(
    `SELECT site_name FROM stock_intprice_sites WHERE site_code = ? LIMIT 1`,
    [s]
  );
  if (byIp?.site_name) return String(byIp.site_name);
  return s;
}

/** Upsert site row and apply qty delta. Creates site with 0 if missing. */
export async function applySiteQtyDelta(itemCode: string, siteCode: string, qtyDelta: number) {
  await ensureStockSitesSchema();
  const item = String(itemCode || '').trim();
  const resolved = await resolveSiteCode(siteCode);
  const site = resolved || String(siteCode || '').trim();
  if (!item || !site || !qtyDelta) return null;
  // Refuse to create new orphan rows keyed by free-text names
  if (!resolved && /[A-Za-z]/.test(site) && !/^\d/.test(site)) {
    throw Object.assign(new Error(`Unknown site "${siteCode}" — pick a site from the list`), {
      status: 400,
    });
  }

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
    `INSERT INTO stock_item_sites (id, item_code, site_code, sub_item, qty) VALUES (?,?,?,?,?)`,
    [id, item, site, '-', round4(qtyDelta)]
  );
  return id;
}

export type ListItemSitesOpts = {
  allowedSiteCodes?: Set<string> | null;
  /** When true (default), omit zero on-hand rows — Minerva Qty Detailed style. */
  nonzeroOnly?: boolean;
};

/**
 * Qty Detailed rows for an item.
 * Balances live in stock_item_sites (Minerva SITES parity; maintained by stock docs).
 * Site labels prefer stock_sites, then stock_intprice_sites, then the raw code.
 */
export async function listItemSites(itemCode: string, opts?: ListItemSitesOpts) {
  await ensureStockSitesSchema();
  const code = String(itemCode || '').trim();
  if (!code) return [];
  const allowed = opts?.allowedSiteCodes;
  if (allowed !== undefined && allowed !== null && !allowed.size) return [];
  const nonzeroOnly = opts?.nonzeroOnly !== false;

  const rows = await executeQuery(
    `SELECT
       sis.*,
       COALESCE(NULLIF(ss.site_name, ''), NULLIF(ips.site_name, ''), sis.site_code) AS site_name,
       COALESCE(ss.sort_order, ips.sort_order, 9999) AS site_sort
     FROM stock_item_sites sis
     LEFT JOIN stock_sites ss ON ss.site_code = sis.site_code
     LEFT JOIN stock_intprice_sites ips ON ips.site_code = sis.site_code
     WHERE sis.item_code = ?
     ORDER BY site_sort ASC, site_name ASC, sis.site_code ASC`,
    [code]
  );

  let mapped = rows.map((r: any) => ({
    id: r.id,
    itemCode: r.item_code,
    siteCode: r.site_code,
    siteName: r.site_name || r.site_code,
    subItem: r.sub_item != null && String(r.sub_item).trim() !== '' ? String(r.sub_item) : '-',
    qty: Number(r.qty ?? 0),
    onHand: Number(r.qty ?? 0),
    minQty: r.min_qty != null ? Number(r.min_qty) : null,
    maxQty: r.max_qty != null ? Number(r.max_qty) : null,
    note: r.note || null,
    updatedAt: r.updated_at,
  }));

  if (allowed) {
    mapped = mapped.filter((r) => allowed.has(String(r.siteCode || '').trim()));
  }
  if (nonzeroOnly) {
    mapped = mapped.filter((r) => Math.abs(Number(r.qty) || 0) > 1e-9);
  }
  return mapped;
}

/** Distinct site codes for scope picker / lookups. */
export async function listDistinctSiteCodes(q?: string | null, limit = 80) {
  await ensureStockSitesSchema();
  const needle = String(q || '').trim();
  const lim = Math.min(200, Math.max(1, Number(limit) || 80));
  const params: any[] = [];
  let filter = 'WHERE (is_active = 1 OR is_active IS NULL)';
  if (needle) {
    filter += ' AND (site_code LIKE ? OR site_name LIKE ?)';
    params.push(`%${needle}%`, `%${needle}%`);
  }
  // Prefer named master; fall back to codes seen on balances
  const named = await executeQuery<{ site_code: string; site_name: string }>(
    `SELECT site_code, site_name FROM stock_sites ${filter}
     ORDER BY sort_order ASC, site_name ASC LIMIT ?`,
    [...params, lim]
  );
  if (named.length) {
    return named.map((r) => ({
      id: r.site_code,
      code: r.site_code,
      name: r.site_name || r.site_code,
    }));
  }
  const rows = await executeQuery<{ site_code: string }>(
    `SELECT DISTINCT site_code FROM stock_item_sites ${
      needle ? 'WHERE site_code LIKE ?' : ''
    } ORDER BY site_code ASC LIMIT ?`,
    needle ? [`%${needle}%`, lim] : [lim]
  );
  return rows
    .map((r) => String(r.site_code || '').trim())
    .filter(Boolean)
    // Skip legacy name-as-code orphans (e.g. "GEMENA" typed as free text)
    .filter((code) => !/[A-Za-z]/.test(code) || /^\d/.test(code))
    .map((code) => ({ id: code, code, name: code }));
}

/** Pending transfers: posted transfer movements with site_from/to for an item. */
export async function listPendingTransfers(itemCode?: string | null, limit = 200) {
  await ensureStockSitesSchema();
  const where = [`m.doc_type IN ('stock_transfer','stock_transfer_out','stock_transfer_in')`];
  const params: any[] = [];
  if (itemCode) {
    where.push('m.item_code = ?');
    params.push(String(itemCode).trim());
  }
  const lim = Math.min(2000, Math.max(1, Number(limit) || 200));
  const rows = await executeQuery(
    `SELECT
       m.*,
       COALESCE(NULLIF(sf.site_name, ''), NULLIF(ipsf.site_name, ''), m.site_from) AS site_from_name,
       COALESCE(NULLIF(st.site_name, ''), NULLIF(ipst.site_name, ''), m.site_to) AS site_to_name
     FROM stock_movements m
     LEFT JOIN stock_sites sf ON sf.site_code = m.site_from
     LEFT JOIN stock_sites st ON st.site_code = m.site_to
     LEFT JOIN stock_intprice_sites ipsf ON ipsf.site_code = m.site_from
     LEFT JOIN stock_intprice_sites ipst ON ipst.site_code = m.site_to
     WHERE ${where.join(' AND ')}
     ORDER BY m.moved_at DESC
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
    siteFromCode: row.site_from || null,
    siteToCode: row.site_to || null,
    siteFrom: row.site_from_name || row.site_from,
    siteTo: row.site_to_name || row.site_to,
    note: row.note,
  }));
}

export async function upsertSiteRow(opts: {
  itemCode: string;
  siteCode: string;
  qty?: number;
  subItem?: string | null;
  minQty?: number | null;
  maxQty?: number | null;
  note?: string | null;
}) {
  await ensureStockSitesSchema();
  const item = String(opts.itemCode || '').trim();
  const site = String(opts.siteCode || '').trim();
  if (!item || !site) return null;
  const sub =
    opts.subItem != null && String(opts.subItem).trim() !== ''
      ? String(opts.subItem).trim()
      : '-';
  const existing = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM stock_item_sites WHERE item_code = ? AND site_code = ? LIMIT 1`,
    [item, site]
  );
  if (existing) {
    await executeQuery(
      `UPDATE stock_item_sites SET
        qty = COALESCE(?, qty),
        sub_item = COALESCE(?, sub_item),
        min_qty = COALESCE(?, min_qty),
        max_qty = COALESCE(?, max_qty),
        note = COALESCE(?, note)
       WHERE id = ?`,
      [
        opts.qty != null ? round4(opts.qty) : null,
        sub,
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
    `INSERT INTO stock_item_sites (id, item_code, site_code, sub_item, qty, min_qty, max_qty, note)
     VALUES (?,?,?,?,?,?,?,?)`,
    [
      id,
      item,
      site,
      sub,
      round4(Number(opts.qty) || 0),
      opts.minQty ?? null,
      opts.maxQty ?? null,
      opts.note ?? null,
    ]
  );
  return id;
}

function mapWarehouseRow(row: any) {
  return {
    id: row.id,
    code: row.site_code,
    name: row.site_name,
    warehouseCode: row.warehouse_code || null,
    source: row.source || null,
    isActive: row.is_active == null ? true : Boolean(row.is_active),
    sortOrder: row.sort_order != null ? Number(row.sort_order) : 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Full warehouse/site master list for manage page. */
export async function listWarehouseMasters(opts?: { activeOnly?: boolean }) {
  await ensureStockSitesSchema();
  const activeOnly = opts?.activeOnly === true;
  const rows = await executeQuery(
    `SELECT id, site_code, site_name, warehouse_code, source, is_active, sort_order, created_at, updated_at
     FROM stock_sites
     ${activeOnly ? 'WHERE is_active = 1 OR is_active IS NULL' : ''}
     ORDER BY sort_order ASC, site_name ASC`
  );
  return rows.map(mapWarehouseRow);
}

export async function getWarehouseMasterById(id: string) {
  await ensureStockSitesSchema();
  const row = await executeQuerySingle(
    `SELECT id, site_code, site_name, warehouse_code, source, is_active, sort_order, created_at, updated_at
     FROM stock_sites WHERE id = ? LIMIT 1`,
    [id]
  );
  return row ? mapWarehouseRow(row) : null;
}

export async function createWarehouseMaster(data: {
  code?: string | null;
  name?: string | null;
  warehouseCode?: string | null;
  source?: string | null;
  isActive?: boolean | number;
  sortOrder?: number | null;
}) {
  await ensureStockSitesSchema();
  const code = String(data.code || '').trim();
  const name = String(data.name || '').trim();
  if (!code) throw Object.assign(new Error('Code is required'), { status: 400 });
  if (!name) throw Object.assign(new Error('Name is required'), { status: 400 });
  const dupCode = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM stock_sites WHERE site_code = ? LIMIT 1`,
    [code]
  );
  if (dupCode) throw Object.assign(new Error('Code already exists'), { status: 400 });
  const dupName = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM stock_sites WHERE UPPER(TRIM(site_name)) = UPPER(?) LIMIT 1`,
    [name]
  );
  if (dupName) throw Object.assign(new Error('Name already exists'), { status: 400 });
  const id = uuidv4();
  const isActive = data.isActive !== false && data.isActive !== 0;
  const sortOrder = data.sortOrder != null ? Number(data.sortOrder) || 0 : 0;
  const source = data.source != null ? String(data.source).trim() || null : 'atlas';
  const warehouseCode =
    data.warehouseCode != null && String(data.warehouseCode).trim()
      ? String(data.warehouseCode).trim()
      : null;
  await executeQuery(
    `INSERT INTO stock_sites
      (id, site_code, site_name, warehouse_code, source, is_active, sort_order)
     VALUES (?,?,?,?,?,?,?)`,
    [id, code, name, warehouseCode, source, isActive ? 1 : 0, sortOrder]
  );
  return getWarehouseMasterById(id);
}

export async function updateWarehouseMaster(
  id: string,
  data: {
    code?: string | null;
    name?: string | null;
    warehouseCode?: string | null;
    source?: string | null;
    isActive?: boolean | number;
    sortOrder?: number | null;
  }
) {
  await ensureStockSitesSchema();
  const existing = await getWarehouseMasterById(id);
  if (!existing) throw Object.assign(new Error('Not found'), { status: 404 });
  const code =
    data.code !== undefined ? String(data.code || '').trim() : String(existing.code || '').trim();
  const name =
    data.name !== undefined ? String(data.name || '').trim() : String(existing.name || '').trim();
  if (!code) throw Object.assign(new Error('Code is required'), { status: 400 });
  if (!name) throw Object.assign(new Error('Name is required'), { status: 400 });
  const dupCode = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM stock_sites WHERE site_code = ? AND id <> ? LIMIT 1`,
    [code, id]
  );
  if (dupCode) throw Object.assign(new Error('Code already exists'), { status: 400 });
  const dupName = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM stock_sites WHERE UPPER(TRIM(site_name)) = UPPER(?) AND id <> ? LIMIT 1`,
    [name, id]
  );
  if (dupName) throw Object.assign(new Error('Name already exists'), { status: 400 });
  const isActive =
    data.isActive !== undefined
      ? data.isActive !== false && data.isActive !== 0
      : existing.isActive;
  const sortOrder =
    data.sortOrder !== undefined ? Number(data.sortOrder) || 0 : existing.sortOrder;
  const warehouseCode =
    data.warehouseCode !== undefined
      ? String(data.warehouseCode || '').trim() || null
      : existing.warehouseCode;
  const source =
    data.source !== undefined ? String(data.source || '').trim() || null : existing.source;
  await executeQuery(
    `UPDATE stock_sites SET
       site_code = ?, site_name = ?, warehouse_code = ?, source = ?, is_active = ?, sort_order = ?
     WHERE id = ?`,
    [code, name, warehouseCode, source, isActive ? 1 : 0, sortOrder, id]
  );
  return getWarehouseMasterById(id);
}

export async function deleteWarehouseMaster(id: string) {
  await ensureStockSitesSchema();
  const existing = await getWarehouseMasterById(id);
  if (!existing) throw Object.assign(new Error('Not found'), { status: 404 });
  await executeQuery(`DELETE FROM stock_sites WHERE id = ?`, [id]);
  return true;
}
