import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';
import { toMysqlDate } from '../utils/mysqlDate';
import { postJournal, resolveAccountByIdOrCode } from './postingService';
import { applyStockLedger } from './stockLedgerService';

const DOC_TYPES = ['purchase_order', 'purchase_invoice', 'purchase_return'] as const;
export type PurchaseDocType = (typeof DOC_TYPES)[number];

const DEFAULT_PURCHASE_ACCOUNT = '60727000';
const DEFAULT_INPUT_VAT = '4426002';

const META: Record<
  PurchaseDocType,
  { docType: number; prefix: string; label: string; stockSign: 0 | 1 | -1; reverse: boolean }
> = {
  purchase_order: { docType: 13, prefix: 'OR', label: 'Purchase order', stockSign: 0, reverse: false },
  purchase_invoice: { docType: 3, prefix: 'PI', label: 'Purchase invoice', stockSign: 1, reverse: false },
  purchase_return: { docType: 4, prefix: 'RP', label: 'Return purchase', stockSign: -1, reverse: true },
};

function n(v: unknown, f = 0) {
  const x = Number(v);
  return Number.isFinite(x) ? x : f;
}
function round4(x: number) {
  return Math.round(x * 10000) / 10000;
}

function lineTotals(line: any) {
  const qty = n(line.qty);
  const frac = n(line.frac);
  const pack = n(line.pack, 1) || 1;
  let price = n(line.price); // net unit when discount applied
  let d1 = n(line.discountPct);
  const vatPct = n(line.vatPct);
  const totalQty = line.totalQty != null ? n(line.totalQty) : qty * pack + frac;
  const modeRaw = String(line.discountInputMode || '').toLowerCase();
  const mode: 'percent' | 'amount' = modeRaw === 'amount' ? 'amount' : 'percent';
  let onPrice =
    line.onPrice != null && Number.isFinite(Number(line.onPrice)) ? n(line.onPrice) : null;
  let unitAmt =
    line.discountAmt != null && Number.isFinite(Number(line.discountAmt))
      ? Math.max(0, n(line.discountAmt))
      : 0;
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
  return {
    qty,
    frac,
    pack,
    price,
    onPrice,
    d1,
    vatPct,
    totalQty,
    base,
    vatAmt,
    unitAmt,
    discountAmt: unitAmt,
    lineDiscountTotal,
    mode,
    lineTotal: base + vatAmt,
  };
}

function headerTotals(lines: any[]) {
  let subtotal = 0;
  let vat_amt = 0;
  let discount_amt = 0;
  for (const line of lines) {
    const t = lineTotals(line);
    discount_amt += t.lineDiscountTotal;
    subtotal += t.base;
    vat_amt += t.vatAmt;
  }
  return {
    subtotal: round4(subtotal),
    vat_amt: round4(vat_amt),
    discount_amt: round4(discount_amt),
    tax_amt: 0,
    net_amt: round4(subtotal + vat_amt),
  };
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
  const discountAmt =
    storedAmt != null ? storedAmt : round4(price * (pct / 100));
  return {
    id: row.id,
    lineNo: Number(row.line_no ?? 1),
    itemCode: row.item_code,
    description: row.description || null,
    qty: n(row.qty),
    frac: n(row.frac),
    pack: n(row.pack, 1),
    price,
    discountPct: pct,
    discountAmt,
    discountInputMode,
    totalQty: n(row.total_qty),
    vatPct: n(row.vat_pct),
    lineTotal: n(row.line_total),
    warehouse: row.warehouse || null,
    onPrice: row.on_price != null ? n(row.on_price) : null,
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
    supplierAccountId: row.supplier_account_id,
    supplierCode: row.supplier_code,
    supplierName: row.supplier_name || null,
    currencyId: row.currency_id || null,
    currencyCode: row.currency_code || null,
    currRate: row.curr_rate != null ? n(row.curr_rate) : null,
    invAccountId: row.inv_account_id || null,
    invAccountCode: row.inv_account_code || null,
    vatAccountId: row.vat_account_id || null,
    vatAccountCode: row.vat_account_code || null,
    warehouse: row.warehouse || null,
    sourceOrderId: row.source_order_id || null,
    stockCommitted: Boolean(row.stock_committed),
    note: row.note || null,
    subtotal: n(row.subtotal),
    vatAmt: n(row.vat_amt),
    discountAmt: n(row.discount_amt),
    taxAmt: n(row.tax_amt),
    netAmt: n(row.net_amt),
    postedJournalId: row.posted_journal_id != null ? String(row.posted_journal_id) : null,
    postedAt: row.posted_at || null,
    postedBy: row.posted_by || null,
    lines: lines ? lines.map(mapLine) : undefined,
  };
}

let ensured = false;
export async function ensurePurchaseOrdersSchema() {
  if (ensured) return;
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS purchase_orders (
      id VARCHAR(36) PRIMARY KEY,
      doc_type VARCHAR(32) NOT NULL DEFAULT 'purchase_order',
      status VARCHAR(24) NOT NULL DEFAULT 'draft',
      doc_no VARCHAR(32) NULL,
      ref_no VARCHAR(64) NULL,
      order_date DATE NULL,
      due_date DATE NULL,
      supplier_account_id VARCHAR(36) NOT NULL,
      supplier_code VARCHAR(32) NOT NULL,
      currency_id VARCHAR(36) NULL,
      curr_rate DECIMAL(18, 8) NULL,
      inv_account_id VARCHAR(36) NULL,
      vat_account_id VARCHAR(36) NULL,
      warehouse VARCHAR(64) NULL,
      note TEXT NULL,
      subtotal DECIMAL(18, 4) NOT NULL DEFAULT 0,
      vat_amt DECIMAL(18, 4) NOT NULL DEFAULT 0,
      discount_amt DECIMAL(18, 4) NOT NULL DEFAULT 0,
      tax_amt DECIMAL(18, 4) NOT NULL DEFAULT 0,
      net_amt DECIMAL(18, 4) NOT NULL DEFAULT 0,
      posted_journal_id BIGINT NULL,
      posted_at DATETIME NULL,
      posted_by VARCHAR(100) NULL,
      created_by VARCHAR(36) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_po_supplier (supplier_account_id, order_date),
      INDEX idx_po_type (doc_type, status, order_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS purchase_order_lines (
      id VARCHAR(36) PRIMARY KEY,
      purchase_order_id VARCHAR(36) NOT NULL,
      line_no INT NOT NULL DEFAULT 1,
      item_code VARCHAR(64) NOT NULL,
      description VARCHAR(500) NULL,
      qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
      frac DECIMAL(18, 4) NOT NULL DEFAULT 0,
      pack DECIMAL(18, 4) NOT NULL DEFAULT 1,
      price DECIMAL(18, 6) NOT NULL DEFAULT 0,
      discount_pct DECIMAL(8, 4) NOT NULL DEFAULT 0,
      total_qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
      vat_pct DECIMAL(8, 4) NOT NULL DEFAULT 0,
      line_total DECIMAL(18, 4) NOT NULL DEFAULT 0,
      warehouse VARCHAR(64) NULL,
      sort_order INT NOT NULL DEFAULT 0,
      INDEX idx_pol_order (purchase_order_id, sort_order)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  for (const [name, description] of [
    ['purchase_orders:read', 'View purchase documents'],
    ['purchase_orders:write', 'Create/edit purchase documents'],
  ] as const) {
    const existing = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM permissions WHERE name = ? LIMIT 1`,
      [name]
    );
    const pid = existing?.id || uuidv4();
    if (!existing) {
      await executeQuery(
        `INSERT INTO permissions (id, name, description, resource, action) VALUES (?, ?, ?, 'purchase_orders', ?)`,
        [pid, name, description, name.endsWith('read') ? 'read' : 'write']
      );
    }
    await executeQuery(
      `INSERT IGNORE INTO user_permissions (user_id, permission_id, granted_by)
       SELECT u.id, ?, u.id FROM users u WHERE u.role = 'admin'`,
      [pid]
    );
  }
  const cols = await executeQuery(
    `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'purchase_orders'`
  );
  const have = new Set((cols as any[]).map((r) => String(r.c)));
  if (!have.has('source_order_id')) {
    await executeQuery(`ALTER TABLE purchase_orders ADD COLUMN source_order_id VARCHAR(36) NULL`);
  }
  if (!have.has('stock_committed')) {
    await executeQuery(
      `ALTER TABLE purchase_orders ADD COLUMN stock_committed TINYINT(1) NOT NULL DEFAULT 0`
    );
  }
  const lineCols = await executeQuery(
    `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'purchase_order_lines'`
  );
  const lineHave = new Set((lineCols as any[]).map((r) => String(r.c)));
  if (!lineHave.has('discount_amt')) {
    await executeQuery(
      `ALTER TABLE purchase_order_lines ADD COLUMN discount_amt DECIMAL(18, 6) NOT NULL DEFAULT 0 AFTER discount_pct`
    );
  }
  if (!lineHave.has('discount_input_mode')) {
    await executeQuery(
      `ALTER TABLE purchase_order_lines ADD COLUMN discount_input_mode VARCHAR(16) NOT NULL DEFAULT 'percent' AFTER discount_amt`
    );
  }
  if (!lineHave.has('on_price')) {
    await executeQuery(
      `ALTER TABLE purchase_order_lines ADD COLUMN on_price DECIMAL(18, 6) NULL AFTER line_total`
    );
  }
  ensured = true;
}

const SELECT = `
  SELECT po.*, a.name AS supplier_name, c.code AS currency_code,
         inv.code AS inv_account_code, vat.code AS vat_account_code
  FROM purchase_orders po
  LEFT JOIN accounts a ON a.id = po.supplier_account_id
  LEFT JOIN currencies c ON c.id = po.currency_id
  LEFT JOIN accounts inv ON inv.id = po.inv_account_id
  LEFT JOIN accounts vat ON vat.id = po.vat_account_id
`;

export async function listPurchaseOrders(opts: {
  supplierAccountId?: string | null;
  docType?: string | null;
  limit?: number;
}) {
  await ensurePurchaseOrdersSchema();
  const where: string[] = [];
  const params: any[] = [];
  if (opts.supplierAccountId) {
    where.push('po.supplier_account_id = ?');
    params.push(opts.supplierAccountId);
  }
  if (opts.docType) {
    where.push('po.doc_type = ?');
    params.push(opts.docType);
  }
  params.push(Math.min(Math.max(Number(opts.limit) || 200, 1), 1000));
  const rows = await executeQuery(
    `${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY po.order_date DESC, po.created_at DESC LIMIT ?`,
    params
  );
  return rows.map((r) => mapHeader(r));
}

export async function getPurchaseOrderById(id: string) {
  await ensurePurchaseOrdersSchema();
  const rows = await executeQuery(`${SELECT} WHERE po.id = ? LIMIT 1`, [id]);
  if (!rows[0]) return null;
  const lines = await executeQuery(
    `SELECT * FROM purchase_order_lines WHERE purchase_order_id = ? ORDER BY sort_order, line_no`,
    [id]
  );
  return mapHeader(rows[0], lines);
}

async function replaceLines(orderId: string, lines: any[]) {
  await executeQuery(`DELETE FROM purchase_order_lines WHERE purchase_order_id = ?`, [orderId]);
  let i = 0;
  for (const line of lines || []) {
    const code = String(line.itemCode || '').trim();
    if (!code) continue;
    i += 1;
    const t = lineTotals(line);
    await executeQuery(
      `INSERT INTO purchase_order_lines
        (id, purchase_order_id, line_no, item_code, description, qty, frac, pack, price,
         discount_pct, discount_amt, discount_input_mode, total_qty, vat_pct, line_total, on_price, warehouse, sort_order)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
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
        t.unitAmt,
        t.mode,
        t.totalQty,
        t.vatPct,
        t.lineTotal,
        t.onPrice != null ? n(t.onPrice) : null,
        line.warehouse || null,
        line.sortOrder ?? i,
      ]
    );
  }
}

export async function createPurchaseOrder(data: any, createdBy?: string | null) {
  await ensurePurchaseOrdersSchema();
  const docType = (data.docType || 'purchase_order') as PurchaseDocType;
  if (!DOC_TYPES.includes(docType)) throw Object.assign(new Error('Invalid docType'), { status: 400 });
  const supplier = await resolveAccountByIdOrCode({
    id: data.supplierAccountId,
    code: data.supplierCode,
    label: 'Supplier',
  });
  const lines = data.lines || [];
  const totals = headerTotals(lines);
  const id = uuidv4();
  const docNo =
    (data.docNo || '').trim() ||
    String(
      (Number(
        (
          await executeQuerySingle<{ m: number | null }>(
            `SELECT MAX(CAST(doc_no AS UNSIGNED)) AS m FROM purchase_orders WHERE doc_no REGEXP '^[0-9]+$'`
          )
        )?.m
      ) || 100000) + 1
    );
  await executeQuery(
    `INSERT INTO purchase_orders (
      id, doc_type, status, doc_no, ref_no, order_date, due_date,
      supplier_account_id, supplier_code, currency_id, curr_rate,
      inv_account_id, vat_account_id, warehouse, note, source_order_id,
      subtotal, vat_amt, discount_amt, tax_amt, net_amt, created_by
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id,
      docType,
      data.status || 'draft',
      docNo,
      data.refNo || null,
      toMysqlDate(data.orderDate),
      toMysqlDate(data.dueDate),
      supplier.id,
      supplier.code,
      data.currencyId || null,
      data.currRate != null ? n(data.currRate) : null,
      data.invAccountId || null,
      data.vatAccountId || null,
      data.warehouse || null,
      data.note || null,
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
  return getPurchaseOrderById(id);
}

export async function updatePurchaseOrder(id: string, data: any) {
  await ensurePurchaseOrdersSchema();
  const existing = await getPurchaseOrderById(id);
  if (!existing) throw Object.assign(new Error('Not found'), { status: 404 });
  if (existing.postedJournalId && data.lines !== undefined) {
    throw Object.assign(new Error('Posted lines locked'), { status: 400 });
  }
  let supplierId = existing.supplierAccountId;
  let supplierCode = existing.supplierCode;
  if (data.supplierAccountId) {
    const s = await resolveAccountByIdOrCode({ id: data.supplierAccountId, label: 'Supplier' });
    supplierId = s.id;
    supplierCode = s.code;
  }
  const lines = data.lines !== undefined ? data.lines : existing.lines || [];
  const totals = headerTotals(lines);
  await executeQuery(
    `UPDATE purchase_orders SET
      doc_type=?, status=?, doc_no=?, ref_no=?, order_date=?, due_date=?,
      supplier_account_id=?, supplier_code=?, currency_id=?, curr_rate=?,
      inv_account_id=?, vat_account_id=?, warehouse=?, note=?, source_order_id=?,
      subtotal=?, vat_amt=?, discount_amt=?, tax_amt=?, net_amt=?
     WHERE id=?`,
    [
      data.docType ?? existing.docType,
      data.status ?? existing.status,
      data.docNo !== undefined ? data.docNo : existing.docNo,
      data.refNo !== undefined ? data.refNo : existing.refNo,
      data.orderDate !== undefined ? toMysqlDate(data.orderDate) : existing.orderDate,
      data.dueDate !== undefined ? toMysqlDate(data.dueDate) : existing.dueDate,
      supplierId,
      supplierCode,
      data.currencyId !== undefined ? data.currencyId : existing.currencyId,
      data.currRate !== undefined ? data.currRate : existing.currRate,
      data.invAccountId !== undefined ? data.invAccountId : existing.invAccountId,
      data.vatAccountId !== undefined ? data.vatAccountId : existing.vatAccountId,
      data.warehouse !== undefined ? data.warehouse : existing.warehouse,
      data.note !== undefined ? data.note : existing.note,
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
  if (data.lines !== undefined) await replaceLines(id, lines);
  return getPurchaseOrderById(id);
}

export async function deletePurchaseOrder(id: string) {
  await ensurePurchaseOrdersSchema();
  const existing = await getPurchaseOrderById(id);
  if (!existing) return;
  if (existing.postedJournalId) throw Object.assign(new Error('Cannot delete posted doc'), { status: 400 });
  await executeQuery(`DELETE FROM purchase_order_lines WHERE purchase_order_id = ?`, [id]);
  await executeQuery(`DELETE FROM purchase_orders WHERE id = ?`, [id]);
}

export async function postPurchaseOrder(id: string, postedBy?: string | null) {
  await ensurePurchaseOrdersSchema();
  const order = await getPurchaseOrderById(id);
  if (!order) throw Object.assign(new Error('Not found'), { status: 404 });
  if (order.postedJournalId || (order.status === 'confirmed' && (order as any).stockCommitted)) {
    return order;
  }
  const docType = order.docType as PurchaseDocType;
  const meta = META[docType];
  const lines = (order.lines || []).filter((l: any) => String(l.itemCode || '').trim());
  if (!lines.length) throw Object.assign(new Error('Add lines first'), { status: 400 });
  const who = (postedBy || '').slice(0, 100) || null;

  // Purchase Order: commit on-order qty only (no GL statement).
  if (docType === 'purchase_order') {
    for (const line of lines) {
      const qty = n(line.totalQty);
      if (!qty) continue;
      await applyStockLedger({
        itemCode: line.itemCode,
        orderDelta: qty,
        docFamily: 'purchase',
        docType,
        docId: id,
        docNo: order.docNo,
        lineId: line.id,
        note: 'PO on-order',
        postedBy: who,
      });
    }
    await executeQuery(
      `UPDATE purchase_orders SET status='confirmed', stock_committed=1, posted_at=NOW(), posted_by=?
       WHERE id=? AND status <> 'confirmed'`,
      [who, id]
    );
    return getPurchaseOrderById(id);
  }

  const net = round4(n(order.netAmt));
  const subtotal = round4(n(order.subtotal));
  const vatAmt = round4(n(order.vatAmt));
  const supplier = await resolveAccountByIdOrCode({
    id: order.supplierAccountId,
    code: order.supplierCode,
    label: 'Supplier',
  });
  const purch = await resolveAccountByIdOrCode({
    id: order.invAccountId,
    code: order.invAccountCode,
    fallbackCode: DEFAULT_PURCHASE_ACCOUNT,
    label: 'Purchase',
  });
  const vat = await resolveAccountByIdOrCode({
    id: order.vatAccountId,
    code: order.vatAccountCode,
    fallbackCode: DEFAULT_INPUT_VAT,
    label: 'Input VAT',
  });
  const entryDate = toMysqlDate(order.orderDate) || toMysqlDate(new Date());
  const custAmt = net > 0 ? net : round4(subtotal + vatAmt);
  const mvLines = meta.reverse
    ? [
        ...(subtotal > 0
          ? [{ accountId: purch.id, accountCode: purch.code, debit: 0, credit: subtotal }]
          : []),
        ...(vatAmt > 0 ? [{ accountId: vat.id, accountCode: vat.code, debit: 0, credit: vatAmt }] : []),
        { accountId: supplier.id, accountCode: supplier.code, debit: custAmt, credit: 0 },
      ]
    : [
        ...(subtotal > 0
          ? [{ accountId: purch.id, accountCode: purch.code, debit: subtotal, credit: 0 }]
          : []),
        ...(vatAmt > 0 ? [{ accountId: vat.id, accountCode: vat.code, debit: vatAmt, credit: 0 }] : []),
        { accountId: supplier.id, accountCode: supplier.code, debit: 0, credit: custAmt },
      ];

  const journalId = await postJournal({
    docType: meta.docType,
    docTypeLabel: meta.label,
    transNo: `${meta.prefix}${order.docNo || id.slice(0, 8)}`,
    refNo: order.refNo || order.docNo,
    note: order.note,
    note2: `atlas:${docType}:${id}`,
    entryDate: entryDate!,
    currencyId: order.currencyId,
    currencyCode: order.currencyCode,
    exchangeRate: order.currRate,
    postedBy,
    autoNo: order.docNo,
    lines: mvLines,
  });

  if (docType === 'purchase_invoice') {
    const sourceOrderId = (order as any).sourceOrderId as string | null;
    let sourceLines: any[] = [];
    if (sourceOrderId) {
      const src = await getPurchaseOrderById(sourceOrderId);
      sourceLines = src?.lines || [];
    }
    for (const line of lines) {
      const qty = n(line.totalQty);
      if (!qty) continue;
      let orderConsume = 0;
      if (sourceOrderId && sourceLines.length) {
        const match = sourceLines.find(
          (s) => String(s.itemCode || '').trim() === String(line.itemCode || '').trim()
        );
        if (match) orderConsume = Math.min(qty, n(match.totalQty));
      }
      await applyStockLedger({
        itemCode: line.itemCode,
        qtyDelta: qty,
        orderDelta: orderConsume ? -orderConsume : 0,
        docFamily: 'purchase',
        docType,
        docId: id,
        docNo: order.docNo,
        lineId: line.id,
        note: orderConsume ? 'PI consume on-order' : 'PI qty in',
        postedBy: who,
      });
    }
  } else if (docType === 'purchase_return') {
    for (const line of lines) {
      const qty = n(line.totalQty);
      if (!qty) continue;
      await applyStockLedger({
        itemCode: line.itemCode,
        qtyDelta: -qty,
        docFamily: 'purchase',
        docType,
        docId: id,
        docNo: order.docNo,
        lineId: line.id,
        note: 'RP qty out',
        postedBy: who,
      });
    }
  }

  await executeQuery(
    `UPDATE purchase_orders SET status='confirmed', posted_journal_id=?, posted_at=NOW(), posted_by=?,
     stock_committed=1,
     inv_account_id=COALESCE(inv_account_id,?), vat_account_id=COALESCE(vat_account_id,?)
     WHERE id=? AND posted_journal_id IS NULL`,
    [journalId, who, purch.id, vat.id, id]
  );
  return getPurchaseOrderById(id);
}

export async function cancelPurchaseOrder(id: string, cancelledBy?: string | null) {
  await ensurePurchaseOrdersSchema();
  const order = await getPurchaseOrderById(id);
  if (!order) throw Object.assign(new Error('Not found'), { status: 404 });
  if (order.status === 'cancelled') return order;
  if (order.docType !== 'purchase_order') {
    throw Object.assign(new Error('Cancel commitment only for Purchase Orders'), { status: 400 });
  }
  if ((order as any).stockCommitted) {
    for (const line of order.lines || []) {
      const qty = n(line.totalQty);
      if (!qty) continue;
      await applyStockLedger({
        itemCode: line.itemCode,
        orderDelta: -qty,
        docFamily: 'purchase',
        docType: 'purchase_order_cancel',
        docId: id,
        docNo: order.docNo,
        lineId: line.id,
        note: 'PO cancel reverse on-order',
        postedBy: cancelledBy,
      });
    }
  }
  await executeQuery(
    `UPDATE purchase_orders SET status='cancelled', stock_committed=0 WHERE id=?`,
    [id]
  );
  return getPurchaseOrderById(id);
}
