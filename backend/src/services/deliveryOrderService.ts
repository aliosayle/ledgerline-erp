import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';
import { toMysqlDate } from '../utils/mysqlDate';
import { applyStockLedger } from './stockLedgerService';
import { getSalesOrderById } from './salesOrderService';

export type DeliveryOrderStatus = 'draft' | 'pending_depot' | 'delivered' | 'cancelled';

export type DeliveryOrderLineInput = {
  id?: string;
  lineNo?: number;
  sourceOrderLineId?: string | null;
  itemCode: string;
  description?: string | null;
  qty?: number;
  sortOrder?: number;
};

export type DeliveryOrderWrite = {
  status?: DeliveryOrderStatus;
  docNo?: string | null;
  docDate?: string | null;
  sourceOrderId: string;
  site?: string | null;
  note?: string | null;
  lines?: DeliveryOrderLineInput[];
};

function n(v: unknown, fallback = 0): number {
  const x = Number(v);
  return Number.isFinite(x) ? x : fallback;
}

function round4(x: number) {
  return Math.round(x * 10000) / 10000;
}

function mapLine(row: any) {
  return {
    id: row.id,
    deliveryOrderId: row.delivery_order_id,
    lineNo: Number(row.line_no ?? 1),
    sourceOrderLineId: row.source_order_line_id || null,
    itemCode: row.item_code,
    description: row.description || null,
    qty: n(row.qty),
    sortOrder: Number(row.sort_order ?? 0),
  };
}

function mapHeader(row: any, lines?: any[]) {
  return {
    id: row.id,
    status: row.status as DeliveryOrderStatus,
    docNo: row.doc_no || null,
    docDate: row.doc_date || null,
    sourceOrderId: row.source_order_id,
    sourceOrderDocNo: row.source_order_doc_no || null,
    customerAccountId: row.customer_account_id,
    customerCode: row.customer_code,
    customerName: row.customer_name || null,
    site: row.site || null,
    note: row.note || null,
    postedAt: row.posted_at || null,
    postedBy: row.posted_by || null,
    confirmedAt: row.confirmed_at || null,
    confirmedBy: row.confirmed_by || null,
    createdBy: row.created_by || null,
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

let ensured = false;

export async function ensureDeliveryOrdersSchema() {
  if (ensured) return;
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS delivery_orders (
      id VARCHAR(36) PRIMARY KEY,
      status VARCHAR(24) NOT NULL DEFAULT 'draft',
      doc_no VARCHAR(32) NULL,
      doc_date DATE NULL,
      source_order_id VARCHAR(36) NOT NULL,
      customer_account_id VARCHAR(36) NOT NULL,
      customer_code VARCHAR(32) NOT NULL,
      site VARCHAR(64) NULL,
      note TEXT NULL,
      posted_at DATETIME NULL,
      posted_by VARCHAR(100) NULL,
      confirmed_at DATETIME NULL,
      confirmed_by VARCHAR(100) NULL,
      created_by VARCHAR(36) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_do_status_site (status, site, doc_date),
      INDEX idx_do_source (source_order_id),
      INDEX idx_do_customer (customer_account_id, doc_date),
      INDEX idx_do_doc_no (doc_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS delivery_order_lines (
      id VARCHAR(36) PRIMARY KEY,
      delivery_order_id VARCHAR(36) NOT NULL,
      line_no INT NOT NULL DEFAULT 1,
      source_order_line_id VARCHAR(36) NULL,
      item_code VARCHAR(64) NOT NULL,
      description VARCHAR(500) NULL,
      qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
      sort_order INT NOT NULL DEFAULT 0,
      INDEX idx_dol_order (delivery_order_id, sort_order),
      INDEX idx_dol_item (item_code),
      CONSTRAINT fk_dol_do FOREIGN KEY (delivery_order_id) REFERENCES delivery_orders(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // Seed permissions (idempotent)
  const perms: [string, string, string, string][] = [
    ['delivery_orders:view_list', 'List delivery orders', 'delivery_orders', 'view_list'],
    ['delivery_orders:view_detail', 'Open delivery order', 'delivery_orders', 'view_detail'],
    ['delivery_orders:create', 'Create delivery orders', 'delivery_orders', 'create'],
    ['delivery_orders:edit', 'Edit delivery orders', 'delivery_orders', 'edit'],
    ['delivery_orders:delete', 'Delete delivery orders', 'delivery_orders', 'delete'],
    ['delivery_orders:post', 'Post delivery orders (office → depot)', 'delivery_orders', 'post'],
    ['delivery_orders:confirm', 'Confirm delivery at depot (stock out)', 'delivery_orders', 'confirm'],
  ];
  for (const [name, description, resource, action] of perms) {
    const existing = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM permissions WHERE name = ? LIMIT 1`,
      [name]
    );
    if (!existing) {
      await executeQuery(
        `INSERT INTO permissions (id, name, description, resource, action) VALUES (?, ?, ?, ?, ?)`,
        [uuidv4(), name, description, resource, action]
      );
    }
  }

  ensured = true;
}

const SELECT_HEADER = `
  SELECT d.*,
         so.doc_no AS source_order_doc_no,
         a.name AS customer_name
  FROM delivery_orders d
  LEFT JOIN sales_orders so ON so.id = d.source_order_id
  LEFT JOIN accounts a ON a.id = d.customer_account_id
`;

async function loadLines(deliveryOrderId: string) {
  return executeQuery(
    `SELECT * FROM delivery_order_lines WHERE delivery_order_id = ? ORDER BY sort_order, line_no`,
    [deliveryOrderId]
  );
}

async function replaceLines(deliveryOrderId: string, lines: DeliveryOrderLineInput[]) {
  await executeQuery(`DELETE FROM delivery_order_lines WHERE delivery_order_id = ?`, [
    deliveryOrderId,
  ]);
  let i = 0;
  for (const line of lines) {
    const code = String(line.itemCode || '').trim();
    if (!code) continue;
    i += 1;
    const qty = round4(n(line.qty));
    if (qty <= 0) {
      throw Object.assign(new Error(`Line ${i}: qty must be > 0`), { status: 400 });
    }
    await executeQuery(
      `INSERT INTO delivery_order_lines (
        id, delivery_order_id, line_no, source_order_line_id, item_code, description, qty, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        line.id || uuidv4(),
        deliveryOrderId,
        line.lineNo ?? i,
        line.sourceOrderLineId || null,
        code,
        line.description || null,
        qty,
        line.sortOrder ?? i,
      ]
    );
  }
  if (i === 0) {
    throw Object.assign(new Error('Add at least one line with item and qty'), { status: 400 });
  }
}

async function nextDocNo() {
  const row = await executeQuerySingle<{ c: number }>(
    `SELECT COUNT(*) AS c FROM delivery_orders WHERE doc_no IS NOT NULL`
  );
  const n = Number(row?.c || 0) + 1;
  return `DO${String(n).padStart(6, '0')}`;
}

/** Delivered qty by item_code for a sales order (confirmed DOs only). */
export async function deliveredQtyByItem(sourceOrderId: string): Promise<Map<string, number>> {
  await ensureDeliveryOrdersSchema();
  const rows = await executeQuery<{ item_code: string; qty: number }>(
    `SELECT l.item_code, SUM(l.qty) AS qty
     FROM delivery_order_lines l
     INNER JOIN delivery_orders d ON d.id = l.delivery_order_id
     WHERE d.source_order_id = ? AND d.status = 'delivered'
     GROUP BY l.item_code`,
    [sourceOrderId]
  );
  const map = new Map<string, number>();
  for (const r of rows) {
    map.set(String(r.item_code).trim(), n(r.qty));
  }
  return map;
}

/** Pending + delivered qty (excludes cancelled/draft) for remaining checks. */
export async function committedDeliveryQtyByItem(
  sourceOrderId: string,
  excludeDeliveryId?: string | null
): Promise<Map<string, number>> {
  await ensureDeliveryOrdersSchema();
  const rows = await executeQuery<{ item_code: string; qty: number }>(
    `SELECT l.item_code, SUM(l.qty) AS qty
     FROM delivery_order_lines l
     INNER JOIN delivery_orders d ON d.id = l.delivery_order_id
     WHERE d.source_order_id = ?
       AND d.status IN ('pending_depot', 'delivered')
       AND (? IS NULL OR d.id <> ?)
     GROUP BY l.item_code`,
    [sourceOrderId, excludeDeliveryId || null, excludeDeliveryId || null]
  );
  const map = new Map<string, number>();
  for (const r of rows) {
    map.set(String(r.item_code).trim(), n(r.qty));
  }
  return map;
}

export async function countDeliveredDos(sourceOrderId: string): Promise<number> {
  await ensureDeliveryOrdersSchema();
  const row = await executeQuerySingle<{ c: number }>(
    `SELECT COUNT(*) AS c FROM delivery_orders WHERE source_order_id = ? AND status = 'delivered'`,
    [sourceOrderId]
  );
  return Number(row?.c || 0);
}

async function assertLinesWithinRemaining(
  sourceOrderId: string,
  lines: DeliveryOrderLineInput[],
  excludeDeliveryId?: string | null
) {
  const so = await getSalesOrderById(sourceOrderId);
  if (!so) throw Object.assign(new Error('Sales order not found'), { status: 404 });
  if (so.docType !== 'sales_order') {
    throw Object.assign(new Error('Delivery orders must link to a Sales Order'), { status: 400 });
  }
  const isPosted = Boolean(so.postedAt || so.stockCommitted || so.status === 'confirmed');
  if (!isPosted) {
    throw Object.assign(new Error('Sales order must be posted (confirmed) before delivery'), {
      status: 400,
    });
  }
  if (so.status === 'cancelled') {
    throw Object.assign(new Error('Cannot deliver a cancelled sales order'), { status: 400 });
  }

  const ordered = new Map<string, number>();
  for (const l of so.lines || []) {
    const code = String(l.itemCode || '').trim();
    if (!code) continue;
    ordered.set(code, round4((ordered.get(code) || 0) + n(l.totalQty)));
  }
  const committed = await committedDeliveryQtyByItem(sourceOrderId, excludeDeliveryId);

  for (const line of lines) {
    const code = String(line.itemCode || '').trim();
    if (!code) continue;
    const qty = round4(n(line.qty));
    const max = round4((ordered.get(code) || 0) - (committed.get(code) || 0));
    if (qty > max + 0.0001) {
      throw Object.assign(
        new Error(
          `Item ${code}: qty ${qty} exceeds remaining undelivered ${Math.max(0, max)} on SO ${so.docNo || sourceOrderId}`
        ),
        { status: 400 }
      );
    }
  }
  return so;
}

export async function listDeliveryOrders(opts: {
  sourceOrderId?: string | null;
  status?: string | null;
  site?: string | null;
  pendingOnly?: boolean;
  limit?: number;
}) {
  await ensureDeliveryOrdersSchema();
  const where: string[] = ['1=1'];
  const params: any[] = [];
  if (opts.sourceOrderId) {
    where.push('d.source_order_id = ?');
    params.push(opts.sourceOrderId);
  }
  if (opts.pendingOnly) {
    where.push(`d.status = 'pending_depot'`);
  } else if (opts.status) {
    where.push('d.status = ?');
    params.push(opts.status);
  }
  if (opts.site) {
    where.push('d.site = ?');
    params.push(opts.site);
  }
  const limit = Math.min(Math.max(Number(opts.limit) || 200, 1), 1000);
  const rows = await executeQuery(
    `${SELECT_HEADER} WHERE ${where.join(' AND ')}
     ORDER BY d.doc_date DESC, d.created_at DESC
     LIMIT ${limit}`,
    params
  );
  return rows.map((r) => mapHeader(r));
}

export async function getDeliveryOrderById(id: string) {
  await ensureDeliveryOrdersSchema();
  const row = await executeQuerySingle(`${SELECT_HEADER} WHERE d.id = ? LIMIT 1`, [id]);
  if (!row) return null;
  const lines = await loadLines(id);
  return mapHeader(row, lines);
}

export async function createDeliveryOrder(data: DeliveryOrderWrite, createdBy?: string | null) {
  await ensureDeliveryOrdersSchema();
  if (!data.sourceOrderId) {
    throw Object.assign(new Error('sourceOrderId required'), { status: 400 });
  }
  const lines = data.lines || [];
  const so = await assertLinesWithinRemaining(data.sourceOrderId, lines);
  const site = (data.site || so.warehouse || '').trim() || null;
  if (!site) {
    throw Object.assign(new Error('Site / warehouse required'), { status: 400 });
  }

  const id = uuidv4();
  const docNo = (data.docNo || '').trim() || (await nextDocNo());
  await executeQuery(
    `INSERT INTO delivery_orders (
      id, status, doc_no, doc_date, source_order_id, customer_account_id, customer_code,
      site, note, created_by
    ) VALUES (?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      docNo,
      toMysqlDate(data.docDate) || toMysqlDate(new Date()),
      data.sourceOrderId,
      so.customerAccountId,
      so.customerCode,
      site,
      data.note || null,
      createdBy || null,
    ]
  );
  await replaceLines(id, lines);
  return getDeliveryOrderById(id);
}

export async function updateDeliveryOrder(id: string, data: Partial<DeliveryOrderWrite>) {
  await ensureDeliveryOrdersSchema();
  const existing = await getDeliveryOrderById(id);
  if (!existing) throw Object.assign(new Error('Delivery order not found'), { status: 404 });
  if (existing.status !== 'draft') {
    throw Object.assign(new Error('Only draft delivery orders can be edited'), { status: 400 });
  }

  const sourceOrderId = data.sourceOrderId || existing.sourceOrderId;
  const lines = data.lines !== undefined ? data.lines : existing.lines || [];
  const so = await assertLinesWithinRemaining(sourceOrderId, lines as DeliveryOrderLineInput[], id);
  const site = (data.site !== undefined ? data.site : existing.site) || so.warehouse || null;
  if (!site) {
    throw Object.assign(new Error('Site / warehouse required'), { status: 400 });
  }

  await executeQuery(
    `UPDATE delivery_orders SET
      doc_no = ?, doc_date = ?, source_order_id = ?, customer_account_id = ?, customer_code = ?,
      site = ?, note = ?
     WHERE id = ?`,
    [
      data.docNo !== undefined ? data.docNo : existing.docNo,
      data.docDate !== undefined
        ? toMysqlDate(data.docDate)
        : toMysqlDate(existing.docDate),
      sourceOrderId,
      so.customerAccountId,
      so.customerCode,
      site,
      data.note !== undefined ? data.note : existing.note,
      id,
    ]
  );
  if (data.lines !== undefined) {
    await replaceLines(id, data.lines);
  }
  return getDeliveryOrderById(id);
}

export async function deleteDeliveryOrder(id: string) {
  await ensureDeliveryOrdersSchema();
  const existing = await getDeliveryOrderById(id);
  if (!existing) throw Object.assign(new Error('Delivery order not found'), { status: 404 });
  if (existing.status !== 'draft') {
    throw Object.assign(new Error('Only draft delivery orders can be deleted'), { status: 400 });
  }
  await executeQuery(`DELETE FROM delivery_orders WHERE id = ?`, [id]);
  return { id };
}

/** Office post → pending_depot (notify depot queue). No stock movement. */
export async function postDeliveryOrder(id: string, postedBy?: string | null) {
  await ensureDeliveryOrdersSchema();
  const doc = await getDeliveryOrderById(id);
  if (!doc) throw Object.assign(new Error('Delivery order not found'), { status: 404 });
  if (doc.status === 'pending_depot' || doc.status === 'delivered') return doc;
  if (doc.status === 'cancelled') {
    throw Object.assign(new Error('Cannot post a cancelled delivery order'), { status: 400 });
  }
  if (!doc.site) {
    throw Object.assign(new Error('Site / warehouse required before post'), { status: 400 });
  }
  const lines = (doc.lines || []).filter((l) => String(l.itemCode || '').trim() && n(l.qty) > 0);
  if (!lines.length) {
    throw Object.assign(new Error('Add at least one line before posting'), { status: 400 });
  }
  await assertLinesWithinRemaining(doc.sourceOrderId, lines, id);

  const who = (postedBy || '').slice(0, 100) || null;
  await executeQuery(
    `UPDATE delivery_orders
     SET status = 'pending_depot', posted_at = NOW(), posted_by = ?
     WHERE id = ? AND status = 'draft'`,
    [who, id]
  );
  return getDeliveryOrderById(id);
}

/**
 * Depot confirm → delivered. Stock: qty↓ + reserve↓.
 * This is the only sales path that decreases on-hand when DO flow is used.
 */
export async function confirmDeliveryOrder(id: string, confirmedBy?: string | null) {
  await ensureDeliveryOrdersSchema();
  const doc = await getDeliveryOrderById(id);
  if (!doc) throw Object.assign(new Error('Delivery order not found'), { status: 404 });
  if (doc.status === 'delivered') return doc;
  if (doc.status !== 'pending_depot') {
    throw Object.assign(new Error('Only pending depot delivery orders can be confirmed'), {
      status: 400,
    });
  }
  const lines = (doc.lines || []).filter((l) => String(l.itemCode || '').trim() && n(l.qty) > 0);
  if (!lines.length) {
    throw Object.assign(new Error('No lines to confirm'), { status: 400 });
  }
  await assertLinesWithinRemaining(doc.sourceOrderId, lines, id);

  const who = (confirmedBy || '').slice(0, 100) || null;
  for (const line of lines) {
    const qty = n(line.qty);
    await applyStockLedger({
      itemCode: line.itemCode,
      qtyDelta: -qty,
      reserveDelta: -qty,
      docFamily: 'sales',
      docType: 'delivery_order',
      docId: id,
      docNo: doc.docNo,
      lineId: line.id,
      siteFrom: doc.site,
      note: 'DO depot confirm',
      postedBy: who,
    });
  }

  await executeQuery(
    `UPDATE delivery_orders
     SET status = 'delivered', confirmed_at = NOW(), confirmed_by = ?
     WHERE id = ? AND status = 'pending_depot'`,
    [who, id]
  );

  // Close SO when fully delivered
  try {
    const so = await getSalesOrderById(doc.sourceOrderId);
    if (so?.lines?.length) {
      const delivered = await deliveredQtyByItem(doc.sourceOrderId);
      let fully = true;
      for (const l of so.lines) {
        const code = String(l.itemCode || '').trim();
        if (!code) continue;
        if (round4(delivered.get(code) || 0) + 0.0001 < n(l.totalQty)) {
          fully = false;
          break;
        }
      }
      if (fully) {
        await executeQuery(`UPDATE sales_orders SET closed = 1, status = 'closed' WHERE id = ?`, [
          doc.sourceOrderId,
        ]);
      }
    }
  } catch {
    /* non-fatal */
  }

  return getDeliveryOrderById(id);
}

export async function cancelDeliveryOrder(id: string) {
  await ensureDeliveryOrdersSchema();
  const doc = await getDeliveryOrderById(id);
  if (!doc) throw Object.assign(new Error('Delivery order not found'), { status: 404 });
  if (doc.status === 'delivered') {
    throw Object.assign(new Error('Cannot cancel a delivered order — reverse not implemented'), {
      status: 400,
    });
  }
  if (doc.status === 'cancelled') return doc;
  await executeQuery(`UPDATE delivery_orders SET status = 'cancelled' WHERE id = ?`, [id]);
  return getDeliveryOrderById(id);
}

/** Hub summary for a sales order. */
export async function getSalesOrderFulfillment(sourceOrderId: string) {
  await ensureDeliveryOrdersSchema();
  const so = await getSalesOrderById(sourceOrderId);
  if (!so) return null;
  const dos = await listDeliveryOrders({ sourceOrderId, limit: 100 });
  const deliveredMap = await deliveredQtyByItem(sourceOrderId);
  const committedMap = await committedDeliveryQtyByItem(sourceOrderId);

  const lineSummary = (so.lines || []).map((l) => {
    const code = String(l.itemCode || '').trim();
    const ordered = n(l.totalQty);
    const delivered = n(deliveredMap.get(code) || 0);
    const committed = n(committedMap.get(code) || 0);
    return {
      itemCode: code,
      description: l.description || null,
      ordered,
      delivered,
      pending: round4(Math.max(0, committed - delivered)),
      remaining: round4(Math.max(0, ordered - committed)),
    };
  });

  const receipts = await executeQuery(
    `SELECT id, doc_type, doc_no, voucher_date, amount, status, posted_at
     FROM vouchers
     WHERE source_order_id = ?
     ORDER BY voucher_date DESC, created_at DESC
     LIMIT 50`,
    [sourceOrderId]
  ).catch(() => []);

  const paid = round4(
    (receipts || [])
      .filter((r: any) => r.posted_at && String(r.doc_type || '').startsWith('receipt'))
      .reduce((s: number, r: any) => s + n(r.amount), 0)
  );

  const invoices = await executeQuery(
    `SELECT id, doc_type, doc_no, order_date, net_amt, status, posted_at, source_order_id
     FROM sales_orders
     WHERE source_order_id = ? AND doc_type IN ('sales_invoice', 'sales_return')
     ORDER BY order_date DESC
     LIMIT 50`,
    [sourceOrderId]
  ).catch(() => []);

  return {
    order: so,
    deliveries: dos,
    invoices: (invoices || []).map((r: any) => ({
      id: r.id,
      docType: r.doc_type,
      docNo: r.doc_no,
      orderDate: r.order_date,
      netAmt: n(r.net_amt),
      status: r.status,
      postedAt: r.posted_at,
    })),
    receipts: (receipts || []).map((r: any) => ({
      id: r.id,
      docType: r.doc_type,
      docNo: r.doc_no,
      voucherDate: r.voucher_date,
      amount: n(r.amount),
      status: r.status,
      postedAt: r.posted_at,
    })),
    lineSummary,
    paidAmt: paid,
    openBalance: round4(Math.max(0, n(so.netAmt) - paid)),
  };
}
