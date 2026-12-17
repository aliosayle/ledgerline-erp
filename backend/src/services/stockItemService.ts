import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';
import { resolveItemCategoryCodes } from './categoryMasterService';
import {
  ensureStockPosPriceHistorySchema,
  posPricesDiffer,
  recordPosPriceChange,
  type PosPriceChangeActor,
} from './stockPosPriceHistoryService';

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
    priceB: row.price_b != null ? Number(row.price_b) : null,
    priceC: row.price_c != null ? Number(row.price_c) : null,
    priceD: row.price_d != null ? Number(row.price_d) : null,
    priceE: row.price_e != null ? Number(row.price_e) : null,
    priceF: row.price_f != null ? Number(row.price_f) : null,
    price1: row.price_1 != null ? Number(row.price_1) : null,
    price2: row.price_2 != null ? Number(row.price_2) : null,
    price3: row.price_3 != null ? Number(row.price_3) : null,
    price4: row.price_4 != null ? Number(row.price_4) : null,
    oldPrice: row.old_price != null ? Number(row.old_price) : null,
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
    pack1: row.pack_1 != null ? Number(row.pack_1) : null,
    pack2: row.pack_2 != null ? Number(row.pack_2) : null,
    pack3: row.pack_3 != null ? Number(row.pack_3) : null,
    pack4: row.pack_4 != null ? Number(row.pack_4) : null,
    barcode: row.barcode || null,
    barcode2: row.barcode_2 || null,
    barcode3: row.barcode_3 || null,
    barcode4: row.barcode_4 || null,
    costUs: row.cost_us != null ? Number(row.cost_us) : null,
    costLc: row.cost_lc != null ? Number(row.cost_lc) : null,
    bcostUs: row.bcost_us != null ? Number(row.bcost_us) : null,
    bcostLc: row.bcost_lc != null ? Number(row.bcost_lc) : null,
    maxDisc: row.max_disc != null ? Number(row.max_disc) : null,
    salesDisc: row.sales_disc != null ? Number(row.sales_disc) : null,
    purchDisc: row.purch_disc != null ? Number(row.purch_disc) : null,
    gweight: row.gweight != null ? Number(row.gweight) : null,
    nweight: row.nweight != null ? Number(row.nweight) : null,
    volume: row.volume != null ? Number(row.volume) : null,
    vatRaison: row.vat_raison || null,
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
  priceB?: number | null;
  priceC?: number | null;
  priceD?: number | null;
  priceE?: number | null;
  priceF?: number | null;
  price1?: number | null;
  price2?: number | null;
  price3?: number | null;
  price4?: number | null;
  oldPrice?: number | null;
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
  pack1?: number | null;
  pack2?: number | null;
  pack3?: number | null;
  pack4?: number | null;
  barcode?: string | null;
  barcode2?: string | null;
  barcode3?: string | null;
  barcode4?: string | null;
  costUs?: number | null;
  costLc?: number | null;
  bcostUs?: number | null;
  bcostLc?: number | null;
  maxDisc?: number | null;
  salesDisc?: number | null;
  purchDisc?: number | null;
  gweight?: number | null;
  nweight?: number | null;
  volume?: number | null;
  vatRaison?: string | null;
  warehouse?: string | null;
  isActive?: boolean;
};

const COLS = [
  'item_code',
  'description',
  'description2',
  'price',
  'price_a',
  'price_b',
  'price_c',
  'price_d',
  'price_e',
  'price_f',
  'price_1',
  'price_2',
  'price_3',
  'price_4',
  'old_price',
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
  'pack_1',
  'pack_2',
  'pack_3',
  'pack_4',
  'barcode',
  'barcode_2',
  'barcode_3',
  'barcode_4',
  'cost_us',
  'cost_lc',
  'bcost_us',
  'bcost_lc',
  'max_disc',
  'sales_disc',
  'purch_disc',
  'gweight',
  'nweight',
  'volume',
  'vat_raison',
  'warehouse',
  'is_active',
] as const;

const FIELD_MAP: Record<string, string> = {
  itemCode: 'item_code',
  description: 'description',
  description2: 'description2',
  price: 'price',
  priceA: 'price_a',
  priceB: 'price_b',
  priceC: 'price_c',
  priceD: 'price_d',
  priceE: 'price_e',
  priceF: 'price_f',
  price1: 'price_1',
  price2: 'price_2',
  price3: 'price_3',
  price4: 'price_4',
  oldPrice: 'old_price',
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
  pack1: 'pack_1',
  pack2: 'pack_2',
  pack3: 'pack_3',
  pack4: 'pack_4',
  barcode: 'barcode',
  barcode2: 'barcode_2',
  barcode3: 'barcode_3',
  barcode4: 'barcode_4',
  costUs: 'cost_us',
  costLc: 'cost_lc',
  bcostUs: 'bcost_us',
  bcostLc: 'bcost_lc',
  maxDisc: 'max_disc',
  salesDisc: 'sales_disc',
  purchDisc: 'purch_disc',
  gweight: 'gweight',
  nweight: 'nweight',
  volume: 'volume',
  vatRaison: 'vat_raison',
  warehouse: 'warehouse',
  isActive: 'is_active',
};

let ensured = false;

export async function ensureStockItemsSchema() {
  if (ensured) return;
  await ensureStockPosPriceHistorySchema();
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
      ADD COLUMN IF NOT EXISTS subcategory_id CHAR(36) NULL AFTER subcat1_name,
      ADD COLUMN IF NOT EXISTS price_b DECIMAL(18, 6) NULL AFTER price_a,
      ADD COLUMN IF NOT EXISTS price_c DECIMAL(18, 6) NULL AFTER price_b,
      ADD COLUMN IF NOT EXISTS price_d DECIMAL(18, 6) NULL AFTER price_c,
      ADD COLUMN IF NOT EXISTS price_e DECIMAL(18, 6) NULL AFTER price_d,
      ADD COLUMN IF NOT EXISTS price_f DECIMAL(18, 6) NULL AFTER price_e,
      ADD COLUMN IF NOT EXISTS price_1 DECIMAL(18, 6) NULL AFTER price_f,
      ADD COLUMN IF NOT EXISTS price_2 DECIMAL(18, 6) NULL AFTER price_1,
      ADD COLUMN IF NOT EXISTS price_3 DECIMAL(18, 6) NULL AFTER price_2,
      ADD COLUMN IF NOT EXISTS price_4 DECIMAL(18, 6) NULL AFTER price_3,
      ADD COLUMN IF NOT EXISTS old_price DECIMAL(18, 6) NULL AFTER price_4,
      ADD COLUMN IF NOT EXISTS pack_1 DECIMAL(18, 4) NULL AFTER pack,
      ADD COLUMN IF NOT EXISTS pack_2 DECIMAL(18, 4) NULL AFTER pack_1,
      ADD COLUMN IF NOT EXISTS pack_3 DECIMAL(18, 4) NULL AFTER pack_2,
      ADD COLUMN IF NOT EXISTS pack_4 DECIMAL(18, 4) NULL AFTER pack_3,
      ADD COLUMN IF NOT EXISTS barcode_2 VARCHAR(64) NULL AFTER barcode,
      ADD COLUMN IF NOT EXISTS barcode_3 VARCHAR(64) NULL AFTER barcode_2,
      ADD COLUMN IF NOT EXISTS barcode_4 VARCHAR(64) NULL AFTER barcode_3,
      ADD COLUMN IF NOT EXISTS bcost_us DECIMAL(18, 6) NULL AFTER cost_lc,
      ADD COLUMN IF NOT EXISTS bcost_lc DECIMAL(18, 6) NULL AFTER bcost_us,
      ADD COLUMN IF NOT EXISTS max_disc DECIMAL(12, 4) NULL,
      ADD COLUMN IF NOT EXISTS sales_disc DECIMAL(12, 4) NULL,
      ADD COLUMN IF NOT EXISTS purch_disc DECIMAL(12, 4) NULL,
      ADD COLUMN IF NOT EXISTS gweight DECIMAL(18, 4) NULL,
      ADD COLUMN IF NOT EXISTS nweight DECIMAL(18, 4) NULL,
      ADD COLUMN IF NOT EXISTS volume DECIMAL(18, 4) NULL,
      ADD COLUMN IF NOT EXISTS vat_raison VARCHAR(64) NULL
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
    n(data.priceB, null),
    n(data.priceC, null),
    n(data.priceD, null),
    n(data.priceE, null),
    n(data.priceF, null),
    n(data.price1, null),
    n(data.price2, null),
    n(data.price3, null),
    n(data.price4, null),
    n(data.oldPrice, null),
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
    n(data.pack1, null),
    n(data.pack2, null),
    n(data.pack3, null),
    n(data.pack4, null),
    nz(data.barcode, 64),
    nz(data.barcode2, 64),
    nz(data.barcode3, 64),
    nz(data.barcode4, 64),
    n(data.costUs, null),
    n(data.costLc, null),
    n(data.bcostUs, null),
    n(data.bcostLc, null),
    n(data.maxDisc, null),
    n(data.salesDisc, null),
    n(data.purchDisc, null),
    n(data.gweight, null),
    n(data.nweight, null),
    n(data.volume, null),
    nz(data.vatRaison, 64),
    nz(data.warehouse, 64),
    data.isActive === undefined ? true : Boolean(data.isActive),
  ];
}

/**
 * List items with qty/free derived from movement ledger (statement truth),
 * not the editable master cache. Falls back to stock_items.qty when no moves.
 */
export async function listStockItems(opts?: { allowedItemIds?: Set<string> | null }) {
  await ensureStockItemsSchema();
  const allowed = opts?.allowedItemIds;
  if (allowed && allowed.size === 0) return [];
  const params: any[] = [];
  let where = '';
  if (allowed) {
    const ids = [...allowed];
    where = ` WHERE si.id IN (${ids.map(() => '?').join(',')}) `;
    params.push(...ids);
  }
  const rows = await executeQuery(
    `SELECT
        si.*,
        COALESCE(m.move_qty, si.qty) AS qty,
        COALESCE(m.move_reserve, si.reserve_qty) AS reserve_qty,
        COALESCE(m.move_order, si.order_qty) AS order_qty,
        COALESCE(m.move_bqty, si.b_qty) AS b_qty,
        GREATEST(0, COALESCE(m.move_qty, si.qty) - COALESCE(m.move_reserve, si.reserve_qty)) AS free_qty
     FROM stock_items si
     LEFT JOIN (
       SELECT
         item_code,
         SUM(qty_delta) AS move_qty,
         SUM(reserve_delta) AS move_reserve,
         SUM(order_delta) AS move_order,
         SUM(b_qty_delta) AS move_bqty
       FROM stock_movements
       GROUP BY item_code
     ) m ON m.item_code = si.item_code
     ${where}
     ORDER BY si.item_code ASC`,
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
  const rows = await executeQuery(
    `SELECT
        si.*,
        COALESCE(m.move_qty, si.qty) AS qty,
        COALESCE(m.move_reserve, si.reserve_qty) AS reserve_qty,
        COALESCE(m.move_order, si.order_qty) AS order_qty,
        COALESCE(m.move_bqty, si.b_qty) AS b_qty,
        GREATEST(0, COALESCE(m.move_qty, si.qty) - COALESCE(m.move_reserve, si.reserve_qty)) AS free_qty
     FROM stock_items si
     LEFT JOIN (
       SELECT
         item_code,
         SUM(qty_delta) AS move_qty,
         SUM(reserve_delta) AS move_reserve,
         SUM(order_delta) AS move_order,
         SUM(b_qty_delta) AS move_bqty
       FROM stock_movements
       WHERE item_code = ?
       GROUP BY item_code
     ) m ON m.item_code = si.item_code
     WHERE si.item_code = ?
     LIMIT 1`,
    [code, code]
  );
  return rows[0] ? map(rows[0]) : null;
}

export async function getStockItemById(id: string) {
  await ensureStockItemsSchema();
  const rows = await executeQuery(
    `SELECT
        si.*,
        COALESCE(m.move_qty, si.qty) AS qty,
        COALESCE(m.move_reserve, si.reserve_qty) AS reserve_qty,
        COALESCE(m.move_order, si.order_qty) AS order_qty,
        COALESCE(m.move_bqty, si.b_qty) AS b_qty,
        GREATEST(0, COALESCE(m.move_qty, si.qty) - COALESCE(m.move_reserve, si.reserve_qty)) AS free_qty
     FROM stock_items si
     LEFT JOIN (
       SELECT
         sm.item_code,
         SUM(sm.qty_delta) AS move_qty,
         SUM(sm.reserve_delta) AS move_reserve,
         SUM(sm.order_delta) AS move_order,
         SUM(sm.b_qty_delta) AS move_bqty
       FROM stock_movements sm
       INNER JOIN stock_items x ON x.item_code = sm.item_code
       WHERE x.id = ?
       GROUP BY sm.item_code
     ) m ON m.item_code = si.item_code
     WHERE si.id = ?
     LIMIT 1`,
    [id, id]
  );
  return rows[0] ? map(rows[0]) : null;
}

export type StockItemWriteOpts = {
  actor?: PosPriceChangeActor;
  /** Optional note for POS history when price changes. */
  posHistoryNote?: string | null;
};

export async function createStockItem(data: StockItemWrite, opts?: StockItemWriteOpts) {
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
  // New items start at zero balances — qty only moves via stock ledger / imports.
  const vals = valuesFromWrite({
    ...data,
    itemCode: code,
    ...resolved,
    qty: 0,
    freeQty: 0,
    reserveQty: 0,
    orderQty: 0,
    bQty: 0,
  });
  await executeQuery(
    `INSERT INTO stock_items (id, ${COLS.join(', ')}, source_item)
     VALUES (?, ${COLS.map(() => '?').join(', ')}, ?)`,
    [id, ...vals, code]
  );
  const newPrice = data.price == null ? null : Number(data.price);
  if (newPrice != null) {
    await recordPosPriceChange({
      itemCode: code,
      oldPrice: null,
      newPrice,
      actor: opts?.actor,
      note: opts?.posHistoryNote ?? 'Initial POS price',
      force: true,
    });
  }
  return getStockItemById(id);
}

export async function updateStockItem(
  id: string,
  data: Partial<StockItemWrite>,
  opts?: StockItemWriteOpts
) {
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

  const pick = <K extends keyof StockItemWrite>(key: K, fallback: StockItemWrite[K]) =>
    data[key] !== undefined ? data[key]! : fallback;

  const priceChanging =
    data.price !== undefined && posPricesDiffer(existing.price, data.price);
  // When Prix (POS) changes and Old was not explicitly sent, mirror prior POS into old_price.
  const autoOldPrice =
    priceChanging && data.oldPrice === undefined ? existing.price : undefined;

  const merged: StockItemWrite = {
    itemCode: data.itemCode ?? existing.itemCode,
    description: data.description ?? existing.description,
    description2: pick('description2', existing.description2),
    price: pick('price', existing.price),
    priceA: pick('priceA', existing.priceA),
    priceB: pick('priceB', existing.priceB),
    priceC: pick('priceC', existing.priceC),
    priceD: pick('priceD', existing.priceD),
    priceE: pick('priceE', existing.priceE),
    priceF: pick('priceF', existing.priceF),
    price1: pick('price1', existing.price1),
    price2: pick('price2', existing.price2),
    price3: pick('price3', existing.price3),
    price4: pick('price4', existing.price4),
    oldPrice:
      autoOldPrice !== undefined ? autoOldPrice : pick('oldPrice', existing.oldPrice),
    profitPct: pick('profitPct', existing.profitPct),
    // Balance fields are ledger-owned (stock_movements). Form/API must not overwrite them.
    freeQty: existing.freeQty,
    reserveQty: existing.reserveQty,
    qty: existing.qty,
    vatPct: pick('vatPct', existing.vatPct),
    orderQty: existing.orderQty,
    bQty: existing.bQty,
    salesUnit: pick('salesUnit', existing.salesUnit),
    categoryCode: pick('categoryCode', existing.categoryCode),
    categoryName: pick('categoryName', existing.categoryName),
    categoryId: pick('categoryId', (existing as any).categoryId),
    subcat1: pick('subcat1', existing.subcat1),
    subcat1Name: pick('subcat1Name', existing.subcat1Name),
    subcategoryId: pick('subcategoryId', (existing as any).subcategoryId),
    subcat2: pick('subcat2', existing.subcat2),
    supplierCode: pick('supplierCode', existing.supplierCode),
    supplierName: pick('supplierName', existing.supplierName),
    minStock: pick('minStock', existing.minStock),
    maxStock: pick('maxStock', existing.maxStock),
    stockType: pick('stockType', existing.stockType),
    masdar: pick('masdar', existing.masdar),
    pack: pick('pack', existing.pack),
    pack1: pick('pack1', existing.pack1),
    pack2: pick('pack2', existing.pack2),
    pack3: pick('pack3', existing.pack3),
    pack4: pick('pack4', existing.pack4),
    barcode: pick('barcode', existing.barcode),
    barcode2: pick('barcode2', existing.barcode2),
    barcode3: pick('barcode3', existing.barcode3),
    barcode4: pick('barcode4', existing.barcode4),
    costUs: pick('costUs', existing.costUs),
    costLc: pick('costLc', existing.costLc),
    bcostUs: pick('bcostUs', existing.bcostUs),
    bcostLc: pick('bcostLc', existing.bcostLc),
    maxDisc: pick('maxDisc', existing.maxDisc),
    salesDisc: pick('salesDisc', existing.salesDisc),
    purchDisc: pick('purchDisc', existing.purchDisc),
    gweight: pick('gweight', existing.gweight),
    nweight: pick('nweight', existing.nweight),
    volume: pick('volume', existing.volume),
    vatRaison: pick('vatRaison', existing.vatRaison),
    warehouse: pick('warehouse', existing.warehouse),
    isActive: pick('isActive', existing.isActive),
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

  if (priceChanging) {
    await recordPosPriceChange({
      itemCode: String(merged.itemCode),
      oldPrice: existing.price,
      newPrice: merged.price,
      actor: opts?.actor,
      note: opts?.posHistoryNote ?? null,
    });
  }

  void FIELD_MAP;
  return getStockItemById(id);
}

export async function deleteStockItem(id: string) {
  await ensureStockItemsSchema();
  await executeQuery(`DELETE FROM stock_items WHERE id = ?`, [id]);
}

/** Upsert by item_code for Minerva import. */
export async function upsertStockItemFromImport(
  data: StockItemWrite & { sourceItem?: string },
  opts?: StockItemWriteOpts
) {
  await ensureStockItemsSchema();
  const code = String(data.itemCode || '').trim();
  if (!code) return null;
  const importOpts: StockItemWriteOpts = {
    actor: opts?.actor ?? { username: 'minerva' },
    posHistoryNote: opts?.posHistoryNote ?? 'Minerva STOCK sync',
  };
  const existing = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM stock_items WHERE item_code = ? LIMIT 1`,
    [code]
  );
  if (existing) {
    return updateStockItem(existing.id, data, importOpts);
  }
  const id = uuidv4();
  const vals = valuesFromWrite({ ...data, itemCode: code });
  await executeQuery(
    `INSERT INTO stock_items (id, ${COLS.join(', ')}, source_item)
     VALUES (?, ${COLS.map(() => '?').join(', ')}, ?)`,
    [id, ...vals, data.sourceItem || code]
  );
  const newPrice = data.price == null ? null : Number(data.price);
  if (newPrice != null) {
    await recordPosPriceChange({
      itemCode: code,
      oldPrice: null,
      newPrice,
      actor: importOpts.actor,
      note: importOpts.posHistoryNote ?? 'Initial POS price',
      force: true,
    });
  }
  return getStockItemById(id);
}
