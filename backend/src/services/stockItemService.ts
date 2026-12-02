import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';
import { resolveItemCategoryCodes } from './categoryMasterService';

function n(v: unknown, fallback: number | null = null): number | null {
  if (v === undefined || v === null || v === '') return fallback;
  const x = Number(v);
  return Number.isFinite(x) ? x : fallback;
}

function nz(v: unknown, maxlen?: number): string | null {
  const s = String(v ?? '').trim();
  if (!s) return null;
  return maxlen && s.length > maxlen ? s.slice(0, maxlen) : s;
}

function map(row: any) {
  return {
    id: row.id,
    itemCode: row.item_code,
    description: row.description || '',
    description2: row.description2 || null,
    price: row.price != null ? Number(row.price) : null,
    priceA: row.price_a != null ? Number(row.price_a) : null,
    profitPct: row.profit_pct != null ? Number(row.profit_pct) : null,
    freeQty: Number(row.free_qty ?? 0),
    reserveQty: Number(row.reserve_qty ?? 0),
    qty: Number(row.qty ?? 0),
    vatPct: row.vat_pct != null ? Number(row.vat_pct) : null,
    orderQty: Number(row.order_qty ?? 0),
    bQty: Number(row.b_qty ?? 0),
    salesUnit: row.sales_unit || null,
    categoryCode: row.category_code || null,
    categoryName: row.category_name || null,
    categoryId: row.category_id || null,
    subcat1: row.subcat1 || null,
    subcat1Name: row.subcat1_name || null,
    subcategoryId: row.subcategory_id || null,
    subcat2: row.subcat2 || null,
    supplierCode: row.supplier_code || null,
    supplierName: row.supplier_name || null,
    minStock: row.min_stock != null ? Number(row.min_stock) : null,
    maxStock: row.max_stock != null ? Number(row.max_stock) : null,
    stockType: row.stock_type || null,
    masdar: row.masdar || null,
    pack: row.pack != null ? Number(row.pack) : null,
    barcode: row.barcode || null,
    costUs: row.cost_us != null ? Number(row.cost_us) : null,
    costLc: row.cost_lc != null ? Number(row.cost_lc) : null,
    warehouse: row.warehouse || null,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export type StockItemWrite = {
  itemCode: string;
  description?: string;
  description2?: string | null;
  price?: number | null;
  priceA?: number | null;
  profitPct?: number | null;
  freeQty?: number | null;
  reserveQty?: number | null;
  qty?: number | null;
  vatPct?: number | null;
  orderQty?: number | null;
  bQty?: number | null;
  salesUnit?: string | null;
  categoryCode?: string | null;
  categoryName?: string | null;
  categoryId?: string | null;
  subcat1?: string | null;
  subcat1Name?: string | null;
  subcategoryId?: string | null;
  subcat2?: string | null;
  supplierCode?: string | null;
  supplierName?: string | null;
  minStock?: number | null;
  maxStock?: number | null;
  stockType?: string | null;
  masdar?: string | null;
  pack?: number | null;
  barcode?: string | null;
  costUs?: number | null;
  costLc?: number | null;
  warehouse?: string | null;
  isActive?: boolean;
};

const COLS = [
  'item_code',
  'description',
  'description2',
  'price',
  'price_a',
  'profit_pct',
  'free_qty',
  'reserve_qty',
  'qty',
  'vat_pct',
  'order_qty',
  'b_qty',
  'sales_unit',
  'category_code',
  'category_name',
  'category_id',
  'subcat1',
  'subcat1_name',
  'subcategory_id',
  'subcat2',
  'supplier_code',
  'supplier_name',
  'min_stock',
  'max_stock',
  'stock_type',
  'masdar',
  'pack',
  'barcode',
  'cost_us',
  'cost_lc',
  'warehouse',
  'is_active',
] as const;

const FIELD_MAP: Record<string, string> = {
  itemCode: 'item_code',
  description: 'description',
  description2: 'description2',
  price: 'price',
  priceA: 'price_a',
  profitPct: 'profit_pct',
  freeQty: 'free_qty',
  reserveQty: 'reserve_qty',
  qty: 'qty',
  vatPct: 'vat_pct',
  orderQty: 'order_qty',
  bQty: 'b_qty',
  salesUnit: 'sales_unit',
  categoryCode: 'category_code',
  categoryName: 'category_name',
  categoryId: 'category_id',
  subcat1: 'subcat1',
  subcat1Name: 'subcat1_name',
  subcategoryId: 'subcategory_id',
  subcat2: 'subcat2',
  supplierCode: 'supplier_code',
  supplierName: 'supplier_name',
  minStock: 'min_stock',
  maxStock: 'max_stock',
  stockType: 'stock_type',
  masdar: 'masdar',
  pack: 'pack',
  barcode: 'barcode',
  costUs: 'cost_us',
  costLc: 'cost_lc',
  warehouse: 'warehouse',
  isActive: 'is_active',
};

let ensured = false;

export async function ensureStockItemsSchema() {
  if (ensured) return;
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS stock_items (
      id VARCHAR(36) PRIMARY KEY,
      item_code VARCHAR(64) NOT NULL,
      description VARCHAR(500) NOT NULL DEFAULT '',
      description2 VARCHAR(500) NULL,
      price DECIMAL(18, 6) NULL,
      price_a DECIMAL(18, 6) NULL,
      profit_pct DECIMAL(12, 4) NULL,
      free_qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
      reserve_qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
      qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
      vat_pct DECIMAL(8, 4) NULL,
      order_qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
      b_qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
      sales_unit VARCHAR(64) NULL,
      category_code VARCHAR(64) NULL,
      category_name VARCHAR(255) NULL,
      subcat1 VARCHAR(64) NULL,
      subcat1_name VARCHAR(255) NULL,
      subcat2 VARCHAR(64) NULL,
      supplier_code VARCHAR(64) NULL,
      supplier_name VARCHAR(255) NULL,
      min_stock DECIMAL(18, 4) NULL,
      max_stock DECIMAL(18, 4) NULL,
      stock_type VARCHAR(32) NULL,
      masdar VARCHAR(64) NULL,
      pack DECIMAL(18, 4) NULL,
      barcode VARCHAR(64) NULL,
      cost_us DECIMAL(18, 6) NULL,
      cost_lc DECIMAL(18, 6) NULL,
      warehouse VARCHAR(64) NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      source_item VARCHAR(64) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_stock_item_code (item_code),
      UNIQUE KEY uq_stock_source (source_item),
      INDEX idx_stock_desc (description(191)),
      INDEX idx_stock_category (category_code),
      INDEX idx_stock_supplier (supplier_code),
      INDEX idx_stock_stype (stock_type)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  const perms = [
    ['stock:read', 'View stock items', 'stock', 'read'],
    ['stock:write', 'Manage stock items', 'stock', 'write'],
  ];
  for (const [name, description, resource, action] of perms) {
    const existing = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM permissions WHERE name = ? LIMIT 1`,
      [name]
    );
    const pid = existing?.id || uuidv4();
    if (!existing) {
      await executeQuery(
        `INSERT INTO permissions (id, name, description, resource, action) VALUES (?, ?, ?, ?, ?)`,
        [pid, name, description, resource, action]
      );
    }
    await executeQuery(
      `INSERT IGNORE INTO user_permissions (user_id, permission_id, granted_by)
       SELECT u.id, ?, u.id FROM users u WHERE u.role = 'admin'`,
      [pid]
    );
  }

  await executeQuery(`
    ALTER TABLE stock_items
      ADD COLUMN IF NOT EXISTS category_id CHAR(36) NULL AFTER category_name,
      ADD COLUMN IF NOT EXISTS subcategory_id CHAR(36) NULL AFTER subcat1_name
  `).catch(() => undefined);

  ensured = true;
}

function valuesFromWrite(data: StockItemWrite) {
  const qty = n(data.qty, 0) ?? 0;
  const reserve = Math.max(0, n(data.reserveQty, 0) ?? 0);
  // Always derive Free from QTY − Reserve (ignore divergent freeQty writes).
  const free = Math.max(0, qty - reserve);
  return [
    String(data.itemCode || '').trim(),
    String(data.description ?? '').trim(),
    nz(data.description2, 500),
    n(data.price, null),
    n(data.priceA, null),
    n(data.profitPct, null),
    free,
    reserve,
    qty,
    n(data.vatPct, null),
    n(data.orderQty, 0) ?? 0,
    n(data.bQty, 0) ?? 0,
    nz(data.salesUnit, 64),
    nz(data.categoryCode, 64),
    nz(data.categoryName, 255),
    nz(data.categoryId, 36),
    nz(data.subcat1, 64),
    nz(data.subcat1Name, 255),
    nz(data.subcategoryId, 36),
    nz(data.subcat2, 64),
    nz(data.supplierCode, 64),
    nz(data.supplierName, 255),
    n(data.minStock, null),
    n(data.maxStock, null),
    nz(data.stockType, 32),
    nz(data.masdar, 64),
    n(data.pack, null),
    nz(data.barcode, 64),
    n(data.costUs, null),
    n(data.costLc, null),
    nz(data.warehouse, 64),
    data.isActive === undefined ? true : Boolean(data.isActive),
  ];
}

export async function listStockItems(opts?: { allowedItemIds?: Set<string> | null }) {
  await ensureStockItemsSchema();
  const allowed = opts?.allowedItemIds;
  if (allowed && allowed.size === 0) return [];
  const params: any[] = [];
  let where = '';
  if (allowed) {
    const ids = [...allowed];
    where = ` WHERE id IN (${ids.map(() => '?').join(',')}) `;
    params.push(...ids);
  }
  const rows = await executeQuery(
    `SELECT * FROM stock_items${where} ORDER BY item_code ASC`,
    params
  );
  return rows.map(map);
}

export async function searchStockItems(
  q: string,
  limit = 40,
  opts?: { allowedItemIds?: Set<string> | null }
) {
  await ensureStockItemsSchema();
  const allowed = opts?.allowedItemIds;
  if (allowed && allowed.size === 0) return [];

  const term = String(q || '').trim();
  // Allow larger pages for ITEM lookup against big catalogues (still capped).
  const lim = Math.min(500, Math.max(1, Number(limit) || 40));
  const scopeParams: any[] = [];
  let scopeSql = '';
  if (allowed) {
    const ids = [...allowed];
    scopeSql = ` AND id IN (${ids.map(() => '?').join(',')}) `;
    scopeParams.push(...ids);
  }

  if (!term) {
    const rows = await executeQuery(
      `SELECT * FROM stock_items WHERE is_active = 1${scopeSql} ORDER BY item_code ASC LIMIT ?`,
      [...scopeParams, lim]
    );
    return rows.map(map);
  }
  const safe = term.replace(/[%_]/g, '');
  const like = `%${safe}%`;
  const prefix = `${safe}%`;
  const rows = await executeQuery(
    `SELECT * FROM stock_items
     WHERE is_active = 1
       ${scopeSql}
       AND (item_code LIKE ?
         OR description LIKE ?
         OR IFNULL(description2, '') LIKE ?
         OR IFNULL(barcode, '') LIKE ?)
     ORDER BY
       CASE
         WHEN item_code = ? THEN 0
         WHEN item_code LIKE ? THEN 1
         ELSE 2
       END,
       item_code ASC
     LIMIT ?`,
    [...scopeParams, like, like, like, like, term, prefix, lim]
  );
  return rows.map(map);
}

export async function getStockItemByCode(itemCode: string) {
  await ensureStockItemsSchema();
  const code = String(itemCode || '').trim();
  if (!code) return null;
  const rows = await executeQuery(`SELECT * FROM stock_items WHERE item_code = ? LIMIT 1`, [code]);
  return rows[0] ? map(rows[0]) : null;
}

export async function getStockItemById(id: string) {
  await ensureStockItemsSchema();
  const rows = await executeQuery(`SELECT * FROM stock_items WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ? map(rows[0]) : null;
}

export async function createStockItem(data: StockItemWrite) {
  await ensureStockItemsSchema();
  const code = String(data.itemCode || '').trim();
  if (!code) throw Object.assign(new Error('itemCode required'), { status: 400 });
  const dup = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM stock_items WHERE item_code = ? LIMIT 1`,
    [code]
  );
  if (dup) throw Object.assign(new Error('Item code already exists'), { status: 400 });
  // Guard: reject stress-seed style codes that flood the master (STRESS-*, TEST-DUP-*)
  if (/^(STRESS|TEST-DUP|SEED-STOCK)[-_]/i.test(code)) {
    throw Object.assign(new Error('Blocked stress/seed item code'), { status: 400 });
  }
  const id = uuidv4();
  const resolved = await resolveItemCategoryCodes({
    categoryId: data.categoryId,
    subcategoryId: data.subcategoryId,
    categoryCode: data.categoryCode,
    categoryName: data.categoryName,
    subcat1: data.subcat1,
    subcat1Name: data.subcat1Name,
  });
  const vals = valuesFromWrite({ ...data, itemCode: code, ...resolved });
  await executeQuery(
    `INSERT INTO stock_items (id, ${COLS.join(', ')}, source_item)
     VALUES (?, ${COLS.map(() => '?').join(', ')}, ?)`,
    [id, ...vals, code]
  );
  return getStockItemById(id);
}

export async function updateStockItem(id: string, data: Partial<StockItemWrite>) {
  await ensureStockItemsSchema();
  const existing = await getStockItemById(id);
  if (!existing) throw Object.assign(new Error('Stock item not found'), { status: 404 });

  if (data.itemCode !== undefined) {
    const code = String(data.itemCode || '').trim();
    if (!code) throw Object.assign(new Error('itemCode required'), { status: 400 });
    const dup = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM stock_items WHERE item_code = ? AND id <> ? LIMIT 1`,
      [code, id]
    );
    if (dup) throw Object.assign(new Error('Item code already exists'), { status: 400 });
  }

  const merged: StockItemWrite = {
    itemCode: data.itemCode ?? existing.itemCode,
    description: data.description ?? existing.description,
    description2: data.description2 !== undefined ? data.description2 : existing.description2,
    price: data.price !== undefined ? data.price : existing.price,
    priceA: data.priceA !== undefined ? data.priceA : existing.priceA,
    profitPct: data.profitPct !== undefined ? data.profitPct : existing.profitPct,
    freeQty: data.freeQty !== undefined ? data.freeQty : existing.freeQty,
    reserveQty: data.reserveQty !== undefined ? data.reserveQty : existing.reserveQty,
    qty: data.qty !== undefined ? data.qty : existing.qty,
    vatPct: data.vatPct !== undefined ? data.vatPct : existing.vatPct,
    orderQty: data.orderQty !== undefined ? data.orderQty : existing.orderQty,
    bQty: data.bQty !== undefined ? data.bQty : existing.bQty,
    salesUnit: data.salesUnit !== undefined ? data.salesUnit : existing.salesUnit,
    categoryCode: data.categoryCode !== undefined ? data.categoryCode : existing.categoryCode,
    categoryName: data.categoryName !== undefined ? data.categoryName : existing.categoryName,
    categoryId: data.categoryId !== undefined ? data.categoryId : (existing as any).categoryId,
    subcat1: data.subcat1 !== undefined ? data.subcat1 : existing.subcat1,
    subcat1Name: data.subcat1Name !== undefined ? data.subcat1Name : existing.subcat1Name,
    subcategoryId:
      data.subcategoryId !== undefined ? data.subcategoryId : (existing as any).subcategoryId,
    subcat2: data.subcat2 !== undefined ? data.subcat2 : existing.subcat2,
    supplierCode: data.supplierCode !== undefined ? data.supplierCode : existing.supplierCode,
    supplierName: data.supplierName !== undefined ? data.supplierName : existing.supplierName,
    minStock: data.minStock !== undefined ? data.minStock : existing.minStock,
    maxStock: data.maxStock !== undefined ? data.maxStock : existing.maxStock,
    stockType: data.stockType !== undefined ? data.stockType : existing.stockType,
    masdar: data.masdar !== undefined ? data.masdar : existing.masdar,
    pack: data.pack !== undefined ? data.pack : existing.pack,
    barcode: data.barcode !== undefined ? data.barcode : existing.barcode,
    costUs: data.costUs !== undefined ? data.costUs : existing.costUs,
    costLc: data.costLc !== undefined ? data.costLc : existing.costLc,
    warehouse: data.warehouse !== undefined ? data.warehouse : existing.warehouse,
    isActive: data.isActive !== undefined ? data.isActive : existing.isActive,
  };

  const resolved = await resolveItemCategoryCodes({
    categoryId: merged.categoryId,
    subcategoryId: merged.subcategoryId,
    categoryCode: merged.categoryCode,
    categoryName: merged.categoryName,
    subcat1: merged.subcat1,
    subcat1Name: merged.subcat1Name,
  });
  Object.assign(merged, resolved);

  const vals = valuesFromWrite(merged);
  await executeQuery(
    `UPDATE stock_items SET ${COLS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
    [...vals, id]
  );
  void FIELD_MAP;
  return getStockItemById(id);
}

export async function deleteStockItem(id: string) {
  await ensureStockItemsSchema();
  await executeQuery(`DELETE FROM stock_items WHERE id = ?`, [id]);
}

/** Upsert by item_code for Minerva import. */
export async function upsertStockItemFromImport(data: StockItemWrite & { sourceItem?: string }) {
  await ensureStockItemsSchema();
  const code = String(data.itemCode || '').trim();
  if (!code) return null;
  const existing = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM stock_items WHERE item_code = ? LIMIT 1`,
    [code]
  );
  if (existing) {
    return updateStockItem(existing.id, data);
  }
  const id = uuidv4();
  const vals = valuesFromWrite({ ...data, itemCode: code });
  await executeQuery(
    `INSERT INTO stock_items (id, ${COLS.join(', ')}, source_item)
     VALUES (?, ${COLS.map(() => '?').join(', ')}, ?)`,
    [id, ...vals, data.sourceItem || code]
  );
  return getStockItemById(id);
}
