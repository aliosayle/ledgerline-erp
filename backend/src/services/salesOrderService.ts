import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';
import { toMysqlDate } from '../utils/mysqlDate';
import { assertPostableAccount, postJournal, resolveAccountByIdOrCode } from './postingService';
import { applyStockLedger } from './stockLedgerService';

/** Posted = has journal, or legacy reserve-only SO (posted_at / stock_committed) from the DO-era. */
export function isSalesDocPosted(order: {
  postedJournalId?: string | null;
  postedAt?: string | null;
  stockCommitted?: boolean;
  status?: string | null;
}): boolean {
  if (order.postedJournalId || order.postedAt) return true;
  if (order.stockCommitted && (order.status === 'confirmed' || order.status === 'closed')) {
    return true;
  }
  return false;
}

/** Minerva-aligned default sales / VAT CoA when SO header leaves them blank. */
const DEFAULT_SALES_ACCOUNT_CODE = '7010002';
const DEFAULT_VAT_ACCOUNT_CODE = '4427002';

const DOC_TYPES = ['sales_order', 'sales_invoice', 'sales_return'] as const;
const STATUSES = ['draft', 'confirmed', 'cancelled', 'closed'] as const;

export type SalesDocType = (typeof DOC_TYPES)[number];
export type SalesOrderStatus = (typeof STATUSES)[number];

/** Movement ATYPE-aligned codes (Minerva). Sales order uses FO-like 12. */
const MOVEMENT_BY_DOC: Record<
  SalesDocType,
  { docType: number; prefix: string; label: string; stockSign: 0 | 1 | -1; reverse: boolean }
> = {
  sales_order: { docType: 12, prefix: 'SO', label: 'Sales order', stockSign: 0, reverse: false },
  sales_invoice: { docType: 1, prefix: 'SI', label: 'Sales invoice', stockSign: -1, reverse: false },
  sales_return: { docType: 2, prefix: 'RS', label: 'Return sale', stockSign: 1, reverse: true },
};

export type SalesOrderLineInput = {
  id?: string;
  lineNo?: number;
  itemCode: string;
  description?: string | null;
  qty?: number;
  frac?: number;
  pack?: number;
  price?: number;
  discountPct?: number;
  discount2Pct?: number;
  /** Unit discount off item price; kept exact when discountInputMode=amount. */
  discountAmt?: number;
  discountInputMode?: 'percent' | 'amount' | null;
  totalQty?: number;
  vatPct?: number;
  lineTotal?: number;
  warehouse?: string | null;
  onPrice?: number | null;
  extraNote?: string | null;
  sortOrder?: number;
};

export type SalesOrderWrite = {
  docType?: SalesDocType;
  status?: SalesOrderStatus;
  docNo?: string | null;
  refNo?: string | null;
  orderDate?: string | null;
  dueDate?: string | null;
  customerAccountId: string;
  currencyId?: string | null;
  currRate?: number | null;
  rate2?: number | null;
  job?: string | null;
  contact?: string | null;
  department?: string | null;
  address?: string | null;
  phone?: string | null;
  warehouse?: string | null;
  priceCategory?: string | null;
  shipName?: string | null;
  invAccountId?: string | null;
  vatAccountId?: string | null;
  transactionType?: string | null;
  orderNo?: string | null;
  overCostPct?: number | null;
  note?: string | null;
  extraNote?: string | null;
  toPrint?: boolean;
  closed?: boolean;
  /** Link SI → SO so post consumes reserve_qty */
  sourceOrderId?: string | null;
  lines?: SalesOrderLineInput[];
};

function n(v: unknown, fallback = 0): number {
  const x = Number(v);
  return Number.isFinite(x) ? x : fallback;
}

function lineTotals(line: SalesOrderLineInput) {
  const qty = n(line.qty);
  const frac = n(line.frac);
  const pack = n(line.pack, 1) || 1;
  let price = n(line.price); // net unit (after discount) when discount applied
  let d1 = n(line.discountPct);
  const d2Legacy = n(line.discount2Pct);
  // UI dropped %2 — fold legacy compound into a single Disc%.
  if (d2Legacy) {
    d1 = round4(100 * (1 - (1 - d1 / 100) * (1 - d2Legacy / 100)));
  }
  const vatPct = n(line.vatPct);
  const totalQty = line.totalQty != null ? n(line.totalQty) : qty * pack + frac;
  const modeRaw = String((line as any).discountInputMode || '').toLowerCase();
  const mode: 'percent' | 'amount' = modeRaw === 'amount' ? 'amount' : 'percent';
  let onPrice =
    line.onPrice != null && Number.isFinite(Number(line.onPrice)) ? n(line.onPrice) : null;
  // discountAmt = UNIT discount off list (onPrice); PRICE column is net.
  let unitAmt =
    line.discountAmt != null && Number.isFinite(Number(line.discountAmt))
      ? Math.max(0, n(line.discountAmt))
      : 0;
  // Legacy: price was list + discount on top, onPrice unset.
  if ((d1 > 0 || unitAmt > 0) && (onPrice == null || onPrice <= 0)) {
    onPrice = price;
    if (mode === 'amount') {
      if (unitAmt > onPrice) unitAmt = round4(onPrice);
      d1 = onPrice > 0 ? round4((unitAmt / onPrice) * 100) : 0;
      price = round4(Math.max(0, onPrice - unitAmt));
    } else {
      unitAmt = round4(onPrice * (d1 / 100));
      price = round4(onPrice * (1 - d1 / 100));
    }
  } else if (onPrice != null && onPrice > 0 && (d1 > 0 || unitAmt > 0)) {
    if (mode === 'amount') {
      if (unitAmt > onPrice) unitAmt = round4(onPrice);
      d1 = onPrice > 0 ? round4((unitAmt / onPrice) * 100) : 0;
      price = round4(Math.max(0, onPrice - unitAmt));
    } else {
      unitAmt = round4(onPrice * (d1 / 100));
      price = round4(onPrice * (1 - d1 / 100));
    }
  } else {
    unitAmt = 0;
    d1 = 0;
    onPrice = null;
  }
  const base = round4(price * totalQty);
  const lineDiscountTotal = round4(Math.max(0, unitAmt) * totalQty);
  const vatAmt = base * (vatPct / 100);
  const lineTotal = line.lineTotal != null ? n(line.lineTotal) : base + vatAmt;
  return {
    qty,
    frac,
    pack,
    price,
    onPrice,
    d1,
    d2: 0,
    vatPct,
    totalQty,
    lineTotal,
    vatAmt,
    base,
    unitAmt,
    discountAmt: unitAmt,
    lineDiscountTotal,
    mode,
  };
}

function headerTotals(lines: SalesOrderLineInput[]) {
  let subtotal = 0;
  let vat_amt = 0;
  let discount_amt = 0;
  for (const line of lines) {
    const t = lineTotals(line);
    discount_amt += t.lineDiscountTotal;
    subtotal += t.base;
    vat_amt += t.vatAmt;
  }
  const tax_amt = 0;
  const net_amt = subtotal + vat_amt + tax_amt;
  return {
    subtotal: round4(subtotal),
    vat_amt: round4(vat_amt),
    discount_amt: round4(discount_amt),
    tax_amt: round4(tax_amt),
    net_amt: round4(net_amt),
  };
}

function round4(x: number) {
  return Math.round(x * 10000) / 10000;
}

function mapLine(row: any) {
  const price = n(row.price);
  const pct = n(row.discount_pct);
  const modeRaw = String(row.discount_input_mode || '').toLowerCase();
  const discountInputMode: 'percent' | 'amount' =
    modeRaw === 'amount' ? 'amount' : 'percent';
  const storedAmt =
    row.discount_amt != null && Number.isFinite(Number(row.discount_amt))
      ? n(row.discount_amt)
      : null;
  // Prefer persisted unit amt; else derive from % × price (legacy rows).
  const discountAmt =
    storedAmt != null ? storedAmt : round4(price * (pct / 100));
  return {
    id: row.id,
    salesOrderId: row.sales_order_id,
    lineNo: Number(row.line_no ?? 1),
    itemCode: row.item_code,
    description: row.description || null,
    qty: n(row.qty),
    frac: n(row.frac),
    pack: n(row.pack, 1),
    price,
    discountPct: pct,
    discount2Pct: n(row.discount2_pct),
    discountAmt,
    discountInputMode,
    totalQty: n(row.total_qty),
    vatPct: n(row.vat_pct),
    lineTotal: n(row.line_total),
    warehouse: row.warehouse || null,
    onPrice: row.on_price != null ? n(row.on_price) : null,
    extraNote: row.extra_note || null,
    sortOrder: Number(row.sort_order ?? 0),
  };
}

function mapHeader(row: any, lines?: any[]) {
  return {
    id: row.id,
    docType: row.doc_type,
    status: row.status,
    docNo: row.doc_no || null,
    refNo: row.ref_no || null,
    orderDate: row.order_date || null,
    dueDate: row.due_date || null,
    customerAccountId: row.customer_account_id,
    customerCode: row.customer_code,
    customerName: row.customer_name || null,
    currencyId: row.currency_id || null,
    currencyCode: row.currency_code || null,
    currRate: row.curr_rate != null ? n(row.curr_rate) : null,
    rate2: row.rate2 != null ? n(row.rate2) : null,
    job: row.job || null,
    contact: row.contact || null,
    department: row.department || null,
    address: row.address || null,
    phone: row.phone || null,
    warehouse: row.warehouse || null,
    priceCategory: row.price_category || null,
    shipName: row.ship_name || null,
    invAccountId: row.inv_account_id || null,
    invAccountCode: row.inv_account_code || null,
    vatAccountId: row.vat_account_id || null,
    vatAccountCode: row.vat_account_code || null,
    transactionType: row.transaction_type || null,
    orderNo: row.order_no || null,
    overCostPct: row.over_cost_pct != null ? n(row.over_cost_pct) : null,
    note: row.note || null,
    extraNote: row.extra_note || null,
    toPrint: Boolean(row.to_print),
    closed: Boolean(row.closed),
    subtotal: n(row.subtotal),
    vatAmt: n(row.vat_amt),
    discountAmt: n(row.discount_amt),
    taxAmt: n(row.tax_amt),
    netAmt: n(row.net_amt),
    postedJournalId: row.posted_journal_id != null ? String(row.posted_journal_id) : null,
    postedAt: row.posted_at || null,
    postedBy: row.posted_by || null,
    sourceOrderId: row.source_order_id || null,
    sourceId: row.source_id || null,
    stockCommitted: Boolean(row.stock_committed),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lines: lines ? lines.map(mapLine) : undefined,
  };
}

async function ensureColumn(table: string, column: string, ddlFragment: string) {
  const row = await executeQuerySingle<{ c: number }>(
    `SELECT COUNT(*) AS c FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  if (!Number(row?.c)) {
    await executeQuery(`ALTER TABLE \`${table}\` ADD COLUMN ${ddlFragment}`);
  }
}

const SELECT_HEADER = `
  SELECT so.*,
         a.name AS customer_name,
         c.code AS currency_code,
         inv.code AS inv_account_code,
         vat.code AS vat_account_code
  FROM sales_orders so
  LEFT JOIN accounts a ON a.id = so.customer_account_id
  LEFT JOIN currencies c ON c.id = so.currency_id
  LEFT JOIN accounts inv ON inv.id = so.inv_account_id
  LEFT JOIN accounts vat ON vat.id = so.vat_account_id
`;

let ensured = false;

export async function ensureSalesOrdersSchema() {
  if (ensured) return;
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS sales_doc_types (
      code VARCHAR(32) PRIMARY KEY,
      label VARCHAR(64) NOT NULL,
      sort_order INT NOT NULL DEFAULT 0,
      is_active BOOLEAN NOT NULL DEFAULT TRUE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await executeQuery(`
    INSERT IGNORE INTO sales_doc_types (code, label, sort_order) VALUES
      ('sales_order', 'Sales Order', 10),
      ('sales_invoice', 'Sales Invoice', 20),
      ('sales_return', 'Return Sale', 30)
  `);
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS sales_orders (
      id VARCHAR(36) PRIMARY KEY,
      doc_type VARCHAR(32) NOT NULL DEFAULT 'sales_order',
      status VARCHAR(24) NOT NULL DEFAULT 'draft',
      doc_no VARCHAR(32) NULL,
      ref_no VARCHAR(64) NULL,
      order_date DATE NULL,
      due_date DATE NULL,
      customer_account_id VARCHAR(36) NOT NULL,
      customer_code VARCHAR(32) NOT NULL,
      currency_id VARCHAR(36) NULL,
      curr_rate DECIMAL(18, 8) NULL,
      rate2 DECIMAL(18, 8) NULL,
      job VARCHAR(64) NULL,
      contact VARCHAR(255) NULL,
      department VARCHAR(100) NULL,
      address VARCHAR(500) NULL,
      phone VARCHAR(50) NULL,
      warehouse VARCHAR(64) NULL,
      price_category VARCHAR(64) NULL,
      ship_name VARCHAR(255) NULL,
      inv_account_id VARCHAR(36) NULL,
      vat_account_id VARCHAR(36) NULL,
      transaction_type VARCHAR(64) NULL,
      order_no VARCHAR(64) NULL,
      over_cost_pct DECIMAL(8, 4) NULL,
      note TEXT NULL,
      extra_note TEXT NULL,
      to_print BOOLEAN NOT NULL DEFAULT FALSE,
      closed BOOLEAN NOT NULL DEFAULT FALSE,
      subtotal DECIMAL(18, 4) NOT NULL DEFAULT 0,
      vat_amt DECIMAL(18, 4) NOT NULL DEFAULT 0,
      discount_amt DECIMAL(18, 4) NOT NULL DEFAULT 0,
      tax_amt DECIMAL(18, 4) NOT NULL DEFAULT 0,
      net_amt DECIMAL(18, 4) NOT NULL DEFAULT 0,
      source_id VARCHAR(64) NULL,
      source_ftype SMALLINT NULL,
      created_by VARCHAR(36) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_so_source (source_id),
      INDEX idx_so_doc_type_status (doc_type, status, order_date),
      INDEX idx_so_customer (customer_account_id, order_date),
      INDEX idx_so_customer_code (customer_code),
      INDEX idx_so_doc_no (doc_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS sales_order_lines (
      id VARCHAR(36) PRIMARY KEY,
      sales_order_id VARCHAR(36) NOT NULL,
      line_no INT NOT NULL DEFAULT 1,
      item_code VARCHAR(64) NOT NULL,
      description VARCHAR(500) NULL,
      qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
      frac DECIMAL(18, 4) NOT NULL DEFAULT 0,
      pack DECIMAL(18, 4) NOT NULL DEFAULT 1,
      price DECIMAL(18, 6) NOT NULL DEFAULT 0,
      discount_pct DECIMAL(8, 4) NOT NULL DEFAULT 0,
      discount2_pct DECIMAL(8, 4) NOT NULL DEFAULT 0,
      total_qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
      vat_pct DECIMAL(8, 4) NOT NULL DEFAULT 0,
      line_total DECIMAL(18, 4) NOT NULL DEFAULT 0,
      warehouse VARCHAR(64) NULL,
      on_price DECIMAL(18, 6) NULL,
      extra_note VARCHAR(500) NULL,
      source_id VARCHAR(64) NULL,
      sort_order INT NOT NULL DEFAULT 0,
      INDEX idx_sol_order (sales_order_id, sort_order),
      INDEX idx_sol_item (item_code)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumn('sales_orders', 'posted_journal_id', 'posted_journal_id BIGINT NULL');
  await ensureColumn('sales_orders', 'posted_at', 'posted_at DATETIME NULL');
  await ensureColumn('sales_orders', 'posted_by', 'posted_by VARCHAR(100) NULL');
  await ensureColumn('sales_orders', 'source_order_id', 'source_order_id VARCHAR(36) NULL');
  // source_delivery_id may still exist from the reverted DO pipeline; leave column if present.
  await ensureColumn(
    'sales_orders',
    'stock_committed',
    'stock_committed TINYINT(1) NOT NULL DEFAULT 0'
  );
  // Unit discount amt + which side the user entered (percent|amount).
  await ensureColumn(
    'sales_order_lines',
    'discount_amt',
    'discount_amt DECIMAL(18, 6) NOT NULL DEFAULT 0 AFTER discount2_pct'
  );
  await ensureColumn(
    'sales_order_lines',
    'discount_input_mode',
    "discount_input_mode VARCHAR(16) NOT NULL DEFAULT 'percent' AFTER discount_amt"
  );

  // Permissions (idempotent)
  const perms = [
    ['sales_orders:read', 'View sales orders', 'sales_orders', 'read'],
    ['sales_orders:write', 'Create/edit sales orders', 'sales_orders', 'write'],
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
    // Grant to admins
    await executeQuery(
      `INSERT IGNORE INTO user_permissions (user_id, permission_id, granted_by)
       SELECT u.id, ?, u.id FROM users u WHERE u.role = 'admin'`,
      [pid]
    );
  }
  ensured = true;
}

async function resolveCustomer(accountId: string) {
  return assertPostableAccount({ id: accountId, label: 'Customer' });
}

async function nextDocNo(): Promise<string> {
  const row = await executeQuerySingle<{ m: number | null }>(
    `SELECT MAX(CAST(doc_no AS UNSIGNED)) AS m FROM sales_orders WHERE doc_no REGEXP '^[0-9]+$'`
  );
  const next = (Number(row?.m) || 100000) + 1;
  return String(next);
}

export async function listSalesOrders(opts: {
  customerAccountId?: string | null;
  customerCode?: string | null;
  docType?: string | null;
  status?: string | null;
  limit?: number;
}) {
  await ensureSalesOrdersSchema();
  const where: string[] = [];
  const params: any[] = [];
  if (opts.customerAccountId) {
    where.push('so.customer_account_id = ?');
    params.push(opts.customerAccountId);
  }
  if (opts.customerCode) {
    where.push('so.customer_code = ?');
    params.push(opts.customerCode);
  }
  if (opts.docType) {
    where.push('so.doc_type = ?');
    params.push(opts.docType);
  }
  if (opts.status) {
    where.push('so.status = ?');
    params.push(opts.status);
  }
  const limit = Math.min(Math.max(Number(opts.limit) || 200, 1), 1000);
  params.push(limit);
  const sql = `${SELECT_HEADER}
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY so.order_date DESC, so.created_at DESC
    LIMIT ?`;
  const rows = await executeQuery(sql, params);
  return rows.map((r) => mapHeader(r));
}

export async function getSalesOrderById(id: string) {
  await ensureSalesOrdersSchema();
  const rows = await executeQuery(`${SELECT_HEADER} WHERE so.id = ? LIMIT 1`, [id]);
  if (!rows[0]) return null;
  const lines = await executeQuery(
    `SELECT * FROM sales_order_lines WHERE sales_order_id = ? ORDER BY sort_order ASC, line_no ASC`,
    [id]
  );
  return mapHeader(rows[0], lines);
}

async function replaceLines(orderId: string, lines: SalesOrderLineInput[]) {
  await executeQuery(`DELETE FROM sales_order_lines WHERE sales_order_id = ?`, [orderId]);
  let i = 0;
  for (const line of lines) {
    i += 1;
    const code = String(line.itemCode || '').trim();
    if (!code) continue;
    const t = lineTotals(line);
    await executeQuery(
      `INSERT INTO sales_order_lines
        (id, sales_order_id, line_no, item_code, description, qty, frac, pack, price,
         discount_pct, discount2_pct, discount_amt, discount_input_mode,
         total_qty, vat_pct, line_total, warehouse, on_price, extra_note, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        line.id || uuidv4(),
        orderId,
        line.lineNo ?? i,
        code,
        line.description || null,
        t.qty,
        t.frac,
        t.pack,
        t.price,
        t.d1,
        t.d2,
        t.unitAmt,
        t.mode,
        t.totalQty,
        t.vatPct,
        t.lineTotal,
        line.warehouse || null,
        t.onPrice != null ? n(t.onPrice) : null,
        line.extraNote || null,
        line.sortOrder ?? i,
      ]
    );
  }
}

export async function createSalesOrder(data: SalesOrderWrite, createdBy?: string | null) {
  await ensureSalesOrdersSchema();
  if (!data.customerAccountId) {
    throw Object.assign(new Error('customerAccountId required'), { status: 400 });
  }
  const customer = await resolveCustomer(data.customerAccountId);
  const docType = (data.docType || 'sales_order') as SalesDocType;
  if (!DOC_TYPES.includes(docType)) {
    throw Object.assign(new Error('Invalid docType'), { status: 400 });
  }
  const status = (data.status || 'draft') as SalesOrderStatus;
  if (!STATUSES.includes(status)) {
    throw Object.assign(new Error('Invalid status'), { status: 400 });
  }
  const lines = data.lines || [];
  const totals = headerTotals(lines);
  const id = uuidv4();
  const docNo = (data.docNo || '').trim() || (await nextDocNo());

  await executeQuery(
    `INSERT INTO sales_orders (
      id, doc_type, status, doc_no, ref_no, order_date, due_date,
      customer_account_id, customer_code, currency_id, curr_rate, rate2,
      job, contact, department, address, phone, warehouse, price_category, ship_name,
      inv_account_id, vat_account_id, transaction_type, order_no, over_cost_pct,
      note, extra_note, to_print, closed, source_order_id,
      subtotal, vat_amt, discount_amt, tax_amt, net_amt, created_by
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id,
      docType,
      status,
      docNo,
      data.refNo || null,
      toMysqlDate(data.orderDate),
      toMysqlDate(data.dueDate),
      customer.id,
      customer.code,
      data.currencyId || null,
      data.currRate != null ? n(data.currRate) : null,
      data.rate2 != null ? n(data.rate2) : null,
      data.job || null,
      data.contact || null,
      data.department || null,
      data.address || null,
      data.phone || null,
      data.warehouse || null,
      data.priceCategory || null,
      data.shipName || null,
      data.invAccountId || null,
      data.vatAccountId || null,
      data.transactionType || null,
      data.orderNo || null,
      data.overCostPct != null ? n(data.overCostPct) : null,
      data.note || null,
      data.extraNote || null,
      Boolean(data.toPrint),
      Boolean(data.closed),
      data.sourceOrderId || null,
      totals.subtotal,
      totals.vat_amt,
      totals.discount_amt,
      totals.tax_amt,
      totals.net_amt,
      createdBy || null,
    ]
  );
  await replaceLines(id, lines);
  return getSalesOrderById(id);
}

/**
 * Undo GL + stock effects of a posted ATLAS sales doc and return it to draft
 * so update + re-post can run (same idea as JE / stock document edit).
 */
async function reversePostedSalesEffects(
  existing: NonNullable<Awaited<ReturnType<typeof getSalesOrderById>>>
) {
  if ((existing as any).sourceId) {
    throw Object.assign(
      new Error('Imported Minerva sales documents are history-only and cannot be edited'),
      { status: 400 }
    );
  }
  const docType = (existing.docType || 'sales_order') as SalesDocType;
  const aggregates = await executeQuery<{
    item_code: string;
    qd: number;
    rd: number;
  }>(
    `SELECT item_code,
            COALESCE(SUM(qty_delta), 0) AS qd,
            COALESCE(SUM(reserve_delta), 0) AS rd
     FROM stock_movements
     WHERE doc_id = ?
     GROUP BY item_code`,
    [existing.id]
  );
  for (const row of aggregates) {
    const code = String(row.item_code || '').trim();
    if (!code) continue;
    await executeQuery(
      `UPDATE stock_items SET
         qty = qty - ?,
         reserve_qty = GREATEST(0, reserve_qty - ?)
       WHERE item_code = ?`,
      [n(row.qd), n(row.rd), code]
    );
  }
  if (aggregates.length) {
    await executeQuery(`DELETE FROM stock_movements WHERE doc_id = ?`, [existing.id]);
    for (const row of aggregates) {
      const code = String(row.item_code || '').trim();
      if (!code) continue;
      await executeQuery(
        `UPDATE stock_items SET free_qty = GREATEST(0, qty - reserve_qty) WHERE item_code = ?`,
        [code]
      );
    }
  }

  const journalId = Number(existing.postedJournalId);
  if (Number.isFinite(journalId) && journalId > 0) {
    const note2 = `atlas:${docType}:${existing.id}`;
    const tagged = await executeQuerySingle<{ c: number }>(
      `SELECT COUNT(*) AS c FROM account_movements WHERE journal_id = ? AND note2 = ?`,
      [journalId, note2]
    );
    if (Number(tagged?.c || 0) > 0) {
      await executeQuery(`DELETE FROM account_movements WHERE journal_id = ? AND note2 = ?`, [
        journalId,
        note2,
      ]);
    } else {
      await executeQuery(`DELETE FROM account_movements WHERE journal_id = ?`, [journalId]);
    }
  }

  await executeQuery(
    `UPDATE sales_orders
     SET status = 'draft',
         posted_journal_id = NULL,
         posted_at = NULL,
         posted_by = NULL,
         stock_committed = 0
     WHERE id = ?`,
    [existing.id]
  );
}

export async function updateSalesOrder(id: string, data: Partial<SalesOrderWrite>) {
  await ensureSalesOrdersSchema();
  let existing = await getSalesOrderById(id);
  if (!existing) throw Object.assign(new Error('Sales order not found'), { status: 404 });
  if (isSalesDocPosted(existing)) {
    await reversePostedSalesEffects(existing);
    existing = (await getSalesOrderById(id))!;
  }

  let customerId = existing.customerAccountId;
  let customerCode = existing.customerCode;
  if (data.customerAccountId) {
    const customer = await resolveCustomer(data.customerAccountId);
    customerId = customer.id;
    customerCode = customer.code;
  }

  const lines = data.lines !== undefined ? data.lines : existing.lines || [];
  const totals = headerTotals(lines);

  if (data.docType && !DOC_TYPES.includes(data.docType as SalesDocType)) {
    throw Object.assign(new Error('Invalid docType'), { status: 400 });
  }
  if (data.status && !STATUSES.includes(data.status as SalesOrderStatus)) {
    throw Object.assign(new Error('Invalid status'), { status: 400 });
  }

  await executeQuery(
    `UPDATE sales_orders SET
      doc_type = ?, status = ?, doc_no = ?, ref_no = ?, order_date = ?, due_date = ?,
      customer_account_id = ?, customer_code = ?, currency_id = ?, curr_rate = ?, rate2 = ?,
      job = ?, contact = ?, department = ?, address = ?, phone = ?, warehouse = ?,
      price_category = ?, ship_name = ?, inv_account_id = ?, vat_account_id = ?,
      transaction_type = ?, order_no = ?, over_cost_pct = ?, note = ?, extra_note = ?,
      to_print = ?, closed = ?,
      source_order_id = ?,
      subtotal = ?, vat_amt = ?, discount_amt = ?, tax_amt = ?, net_amt = ?
     WHERE id = ?`,
    [
      data.docType ?? existing.docType,
      data.status ?? existing.status,
      data.docNo !== undefined ? data.docNo : existing.docNo,
      data.refNo !== undefined ? data.refNo : existing.refNo,
      data.orderDate !== undefined ? toMysqlDate(data.orderDate) : existing.orderDate,
      data.dueDate !== undefined ? toMysqlDate(data.dueDate) : existing.dueDate,
      customerId,
      customerCode,
      data.currencyId !== undefined ? data.currencyId : existing.currencyId,
      data.currRate !== undefined ? (data.currRate != null ? n(data.currRate) : null) : existing.currRate,
      data.rate2 !== undefined ? (data.rate2 != null ? n(data.rate2) : null) : existing.rate2,
      data.job !== undefined ? data.job : existing.job,
      data.contact !== undefined ? data.contact : existing.contact,
      data.department !== undefined ? data.department : existing.department,
      data.address !== undefined ? data.address : existing.address,
      data.phone !== undefined ? data.phone : existing.phone,
      data.warehouse !== undefined ? data.warehouse : existing.warehouse,
      data.priceCategory !== undefined ? data.priceCategory : existing.priceCategory,
      data.shipName !== undefined ? data.shipName : existing.shipName,
      data.invAccountId !== undefined ? data.invAccountId : existing.invAccountId,
      data.vatAccountId !== undefined ? data.vatAccountId : existing.vatAccountId,
      data.transactionType !== undefined ? data.transactionType : existing.transactionType,
      data.orderNo !== undefined ? data.orderNo : existing.orderNo,
      data.overCostPct !== undefined
        ? data.overCostPct != null
          ? n(data.overCostPct)
          : null
        : existing.overCostPct,
      data.note !== undefined ? data.note : existing.note,
      data.extraNote !== undefined ? data.extraNote : existing.extraNote,
      data.toPrint !== undefined ? Boolean(data.toPrint) : existing.toPrint,
      data.closed !== undefined ? Boolean(data.closed) : existing.closed,
      data.sourceOrderId !== undefined
        ? data.sourceOrderId
        : (existing as any).sourceOrderId || null,
      totals.subtotal,
      totals.vat_amt,
      totals.discount_amt,
      totals.tax_amt,
      totals.net_amt,
      id,
    ]
  );

  if (data.lines !== undefined) {
    await replaceLines(id, lines);
  }
  return getSalesOrderById(id);
}

export async function deleteSalesOrder(id: string) {
  await ensureSalesOrdersSchema();
  const existing = await getSalesOrderById(id);
  if (!existing) return;
  if (isSalesDocPosted(existing)) {
    throw Object.assign(new Error('Cannot delete a posted sales order'), { status: 400 });
  }
  await executeQuery(`DELETE FROM sales_orders WHERE id = ?`, [id]);
}

/**
 * Post a sales document to account_movements (Minerva-simple).
 * Invoice/order: Cr sales, Cr VAT, Dr customer.
 * Return: reverse (Dr sales, Dr VAT, Cr customer).
 * SO reserves; SI always qty-out (+ reserve consume if linked SO); RS qty-in.
 */
export async function postSalesOrder(id: string, postedBy?: string | null) {
  await ensureSalesOrdersSchema();

  const order = await getSalesOrderById(id);
  if (!order) throw Object.assign(new Error('Sales document not found'), { status: 404 });
  if (order.status === 'cancelled') {
    throw Object.assign(new Error('Cannot post a cancelled document'), { status: 400 });
  }
  if (isSalesDocPosted(order)) {
    return order;
  }

  const docType = (order.docType || 'sales_order') as SalesDocType;
  const meta = MOVEMENT_BY_DOC[docType] || MOVEMENT_BY_DOC.sales_order;

  const lines = (order.lines || []).filter((l) => String(l.itemCode || '').trim());
  if (!lines.length) {
    throw Object.assign(new Error('Add at least one line before posting'), { status: 400 });
  }

  const net = round4(n(order.netAmt));
  const subtotal = round4(n(order.subtotal));
  const vatAmt = round4(n(order.vatAmt));
  if (net <= 0 && subtotal <= 0) {
    throw Object.assign(new Error('Nothing to post — net amount is zero'), { status: 400 });
  }

  const customer = await resolveAccountByIdOrCode({
    id: order.customerAccountId,
    code: order.customerCode,
    fallbackCode: order.customerCode,
    label: 'Customer',
  });
  const salesAcct = await resolveAccountByIdOrCode({
    id: order.invAccountId,
    code: order.invAccountCode,
    fallbackCode: DEFAULT_SALES_ACCOUNT_CODE,
    label: 'Sales (Inv Acc)',
  });
  const vatAcct = await resolveAccountByIdOrCode({
    id: order.vatAccountId,
    code: order.vatAccountCode,
    fallbackCode: DEFAULT_VAT_ACCOUNT_CODE,
    label: 'VAT',
  });

  const entryDate = toMysqlDate(order.orderDate) || toMysqlDate(new Date());
  const valueDate = toMysqlDate(order.dueDate) || entryDate;
  const rate = order.currRate != null && Number(order.currRate) > 0 ? n(order.currRate) : 1;
  const transNo = `${meta.prefix}${order.docNo || id.slice(0, 8)}`;
  const refNo = order.refNo || order.docNo || null;
  const noteRaw = (order.note || `${meta.label} ${order.docNo || ''}`).trim();
  const note = noteRaw ? noteRaw.slice(0, 500) : null;
  const note2 = `atlas:${docType}:${id}`.slice(0, 500);
  const who = (postedBy || '').slice(0, 100) || null;
  const custAmt = net > 0 ? net : round4(subtotal + vatAmt);

  const mvLines = [];
  if (meta.reverse) {
    if (subtotal > 0) {
      mvLines.push({
        accountId: salesAcct.id,
        accountCode: salesAcct.code,
        debit: subtotal,
        credit: 0,
      });
    }
    if (vatAmt > 0) {
      mvLines.push({
        accountId: vatAcct.id,
        accountCode: vatAcct.code,
        debit: vatAmt,
        credit: 0,
      });
    }
    mvLines.push({
      accountId: customer.id,
      accountCode: customer.code,
      debit: 0,
      credit: custAmt,
    });
  } else {
    if (subtotal > 0) {
      mvLines.push({
        accountId: salesAcct.id,
        accountCode: salesAcct.code,
        debit: 0,
        credit: subtotal,
      });
    }
    if (vatAmt > 0) {
      mvLines.push({
        accountId: vatAcct.id,
        accountCode: vatAcct.code,
        debit: 0,
        credit: vatAmt,
      });
    }
    mvLines.push({
      accountId: customer.id,
      accountCode: customer.code,
      debit: custAmt,
      credit: 0,
    });
  }

  const journalId = await postJournal({
    docType: meta.docType,
    docTypeLabel: meta.label,
    transNo,
    refNo,
    note,
    note2,
    entryDate: entryDate!,
    valueDate,
    currencyId: order.currencyId,
    currencyCode: order.currencyCode,
    exchangeRate: rate,
    postedBy: who,
    jobId: order.job,
    contactId: order.contact,
    autoNo: order.docNo,
    lines: mvLines,
  });

  let stockCommitted = 0;
  if (docType === 'sales_order') {
    for (const line of lines) {
      const qty = n(line.totalQty);
      if (!qty) continue;
      await applyStockLedger({
        itemCode: line.itemCode,
        reserveDelta: qty,
        docFamily: 'sales',
        docType,
        docId: id,
        docNo: order.docNo,
        lineId: line.id,
        note: 'SO reserve',
        postedBy: who,
      });
    }
    stockCommitted = 1;
  } else if (docType === 'sales_invoice') {
    const sourceOrderId = (order as any).sourceOrderId as string | null;
    let sourceLines: any[] = [];
    if (sourceOrderId) {
      const src = await getSalesOrderById(sourceOrderId);
      sourceLines = src?.lines || [];
    }
    for (const line of lines) {
      const qty = n(line.totalQty);
      if (!qty) continue;
      let reserveConsume = 0;
      if (sourceOrderId && sourceLines.length) {
        const match = sourceLines.find(
          (s) => String(s.itemCode || '').trim() === String(line.itemCode || '').trim()
        );
        if (match) reserveConsume = Math.min(qty, n(match.totalQty));
      }
      await applyStockLedger({
        itemCode: line.itemCode,
        qtyDelta: -qty,
        reserveDelta: reserveConsume ? -reserveConsume : 0,
        docFamily: 'sales',
        docType,
        docId: id,
        docNo: order.docNo,
        lineId: line.id,
        note: reserveConsume ? 'SI consume reserve' : 'SI qty out',
        postedBy: who,
      });
    }
    stockCommitted = 1;
  } else if (docType === 'sales_return') {
    for (const line of lines) {
      const qty = n(line.totalQty);
      if (!qty) continue;
      await applyStockLedger({
        itemCode: line.itemCode,
        qtyDelta: qty,
        docFamily: 'sales',
        docType,
        docId: id,
        docNo: order.docNo,
        lineId: line.id,
        note: 'RS qty in',
        postedBy: who,
      });
    }
    stockCommitted = 1;
  }

  await executeQuery(
    `UPDATE sales_orders
     SET status = 'confirmed',
         posted_journal_id = ?,
         posted_at = NOW(),
         posted_by = ?,
         stock_committed = ?,
         inv_account_id = COALESCE(inv_account_id, ?),
         vat_account_id = COALESCE(vat_account_id, ?)
     WHERE id = ? AND posted_journal_id IS NULL`,
    [journalId, who, stockCommitted, salesAcct.id, vatAcct.id, id]
  );

  return getSalesOrderById(id);
}

/** Cancel confirmed SO: reverse reserve if stock_committed. */
export async function cancelSalesOrder(id: string, cancelledBy?: string | null) {
  await ensureSalesOrdersSchema();
  const order = await getSalesOrderById(id);
  if (!order) throw Object.assign(new Error('Sales document not found'), { status: 404 });
  if (order.status === 'cancelled') return order;
  const docType = (order.docType || 'sales_order') as SalesDocType;
  if (docType !== 'sales_order') {
    throw Object.assign(new Error('Cancel stock commitment only supported for Sales Orders'), {
      status: 400,
    });
  }
  if ((order as any).stockCommitted) {
    for (const line of order.lines || []) {
      const qty = n(line.totalQty);
      if (!qty) continue;
      await applyStockLedger({
        itemCode: line.itemCode,
        reserveDelta: -qty,
        docFamily: 'sales',
        docType: 'sales_order_cancel',
        docId: id,
        docNo: order.docNo,
        lineId: line.id,
        note: 'SO cancel reverse reserve',
        postedBy: cancelledBy,
      });
    }
  }
  await executeQuery(
    `UPDATE sales_orders SET status='cancelled', stock_committed=0 WHERE id=?`,
    [id]
  );
  return getSalesOrderById(id);
}
