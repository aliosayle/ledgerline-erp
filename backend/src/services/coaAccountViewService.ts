import { executeQuery, executeQuerySingle } from '../database/connection';
import { getAccountById } from './accountService';

export type CoaAccountViewId =
  | 'dues'
  | 'items'
  | 'orders'
  | 'open_invoices'
  | 'graph'
  | 'audit';

const ITEM_LIMIT = 25000;

function ymd(value: unknown): string | null {
  if (value == null || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(value);
  return s.length >= 10 ? s.slice(0, 10) : s;
}

function num(value: unknown, digits = 4): number {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function todayYmd(): string {
  return ymd(new Date()) || '';
}

function daysBetween(from: string | null, to: string): number | null {
  if (!from) return null;
  const a = Date.parse(`${from}T00:00:00`);
  const b = Date.parse(`${to}T00:00:00`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86400000);
}

function isCustomer(code: string) {
  return code === '41' || code.startsWith('41');
}

function isSupplier(code: string) {
  return code === '40' || code.startsWith('40');
}

async function loadAccount(accountId: string) {
  const account = await getAccountById(accountId);
  if (!account) return null;
  return {
    id: String(account.id),
    code: String(account.code || ''),
    name: String(account.name || ''),
  };
}

async function listDues(account: { id: string; code: string }) {
  const today = todayYmd();
  const sales = await executeQuery<any>(
    `SELECT id, doc_type, doc_no, order_date, due_date, net_amt, status, customer_code
     FROM sales_orders
     WHERE (customer_account_id = ? OR customer_code = ?)
       AND due_date IS NOT NULL
       AND status <> 'cancelled'
     ORDER BY due_date ASC, order_date ASC`,
    [account.id, account.code]
  );
  const purchases = await executeQuery<any>(
    `SELECT id, doc_type, doc_no, order_date, due_date, net_amt, status, supplier_code
     FROM purchase_orders
     WHERE (supplier_account_id = ? OR supplier_code = ?)
       AND due_date IS NOT NULL
       AND status <> 'cancelled'
     ORDER BY due_date ASC, order_date ASC`,
    [account.id, account.code]
  );
  const rows = [
    ...sales.map((r) => {
      const dueDate = ymd(r.due_date);
      return {
        id: `so-${r.id}`,
        source: 'sales',
        docType: r.doc_type,
        docNo: r.doc_no || null,
        partyCode: r.customer_code || account.code,
        orderDate: ymd(r.order_date),
        dueDate,
        amount: num(r.net_amt),
        status: r.status || null,
        daysPastDue: daysBetween(dueDate, today),
      };
    }),
    ...purchases.map((r) => {
      const dueDate = ymd(r.due_date);
      return {
        id: `po-${r.id}`,
        source: 'purchase',
        docType: r.doc_type,
        docNo: r.doc_no || null,
        partyCode: r.supplier_code || account.code,
        orderDate: ymd(r.order_date),
        dueDate,
        amount: num(r.net_amt),
        status: r.status || null,
        daysPastDue: daysBetween(dueDate, today),
      };
    }),
  ];
  rows.sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')));
  return { rows, totalCount: rows.length };
}

async function listItems(account: { id: string; code: string }) {
  const salesCount = await executeQuerySingle<{ c: number }>(
    `SELECT COUNT(*) AS c
     FROM sales_order_lines sol
     JOIN sales_orders so ON so.id = sol.sales_order_id
     WHERE so.customer_account_id = ? OR so.customer_code = ? OR so.inv_account_id = ?`,
    [account.id, account.code, account.id]
  );
  const purchaseCount = await executeQuerySingle<{ c: number }>(
    `SELECT COUNT(*) AS c
     FROM purchase_order_lines pol
     JOIN purchase_orders po ON po.id = pol.purchase_order_id
     WHERE po.supplier_account_id = ? OR po.supplier_code = ? OR po.inv_account_id = ?`,
    [account.id, account.code, account.id]
  );
  const sales = await executeQuery<any>(
    `SELECT sol.id, so.doc_type, so.doc_no, so.order_date, so.customer_code,
            sol.item_code, sol.description, sol.qty, sol.price, sol.line_total, sol.warehouse
     FROM sales_order_lines sol
     JOIN sales_orders so ON so.id = sol.sales_order_id
     WHERE so.customer_account_id = ? OR so.customer_code = ? OR so.inv_account_id = ?
     ORDER BY so.order_date DESC, so.doc_no DESC, sol.line_no ASC
     LIMIT ?`,
    [account.id, account.code, account.id, ITEM_LIMIT]
  );
  const purchases = await executeQuery<any>(
    `SELECT pol.id, po.doc_type, po.doc_no, po.order_date, po.supplier_code,
            pol.item_code, pol.description, pol.qty, pol.price, pol.line_total, pol.warehouse
     FROM purchase_order_lines pol
     JOIN purchase_orders po ON po.id = pol.purchase_order_id
     WHERE po.supplier_account_id = ? OR po.supplier_code = ? OR po.inv_account_id = ?
     ORDER BY po.order_date DESC, po.doc_no DESC, pol.line_no ASC
     LIMIT ?`,
    [account.id, account.code, account.id, ITEM_LIMIT]
  );
  const rows = [
    ...sales.map((r) => ({
      id: `sol-${r.id}`,
      source: 'sales',
      docType: r.doc_type,
      docNo: r.doc_no || null,
      orderDate: ymd(r.order_date),
      partyCode: r.customer_code || null,
      itemCode: r.item_code || null,
      description: r.description || null,
      qty: num(r.qty),
      price: num(r.price, 6),
      lineTotal: num(r.line_total),
      warehouse: r.warehouse || null,
    })),
    ...purchases.map((r) => ({
      id: `pol-${r.id}`,
      source: 'purchase',
      docType: r.doc_type,
      docNo: r.doc_no || null,
      orderDate: ymd(r.order_date),
      partyCode: r.supplier_code || null,
      itemCode: r.item_code || null,
      description: r.description || null,
      qty: num(r.qty),
      price: num(r.price, 6),
      lineTotal: num(r.line_total),
      warehouse: r.warehouse || null,
    })),
  ];
  const totalCount = Number(salesCount?.c || 0) + Number(purchaseCount?.c || 0);
  return { rows, totalCount, truncated: totalCount > rows.length };
}

async function listOrders(account: { id: string; code: string }) {
  const sales = await executeQuery<any>(
    `SELECT id, doc_type, doc_no, order_date, due_date, net_amt, status, customer_code
     FROM sales_orders
     WHERE (customer_account_id = ? OR customer_code = ?)
       AND doc_type = 'sales_order'
     ORDER BY order_date DESC, doc_no DESC`,
    [account.id, account.code]
  );
  const purchases = await executeQuery<any>(
    `SELECT id, doc_type, doc_no, order_date, due_date, net_amt, status, supplier_code
     FROM purchase_orders
     WHERE (supplier_account_id = ? OR supplier_code = ?)
       AND doc_type = 'purchase_order'
     ORDER BY order_date DESC, doc_no DESC`,
    [account.id, account.code]
  );
  const rows = [
    ...sales.map((r) => ({
      id: `so-${r.id}`,
      source: 'sales',
      docType: r.doc_type,
      docNo: r.doc_no || null,
      partyCode: r.customer_code || account.code,
      partyName: null,
      orderDate: ymd(r.order_date),
      dueDate: ymd(r.due_date),
      amount: num(r.net_amt),
      status: r.status || null,
    })),
    ...purchases.map((r) => ({
      id: `po-${r.id}`,
      source: 'purchase',
      docType: r.doc_type,
      docNo: r.doc_no || null,
      partyCode: r.supplier_code || account.code,
      partyName: null,
      orderDate: ymd(r.order_date),
      dueDate: ymd(r.due_date),
      amount: num(r.net_amt),
      status: r.status || null,
    })),
  ];
  return { rows, totalCount: rows.length };
}

type OpenRow = {
  transNo: string;
  date: string | null;
  dueDate: string | null;
  amount: number;
  remaining: number;
  note: string | null;
};

function applyFifo(
  movements: Array<{
    entry_date: unknown;
    value_date: unknown;
    doc_type: number | null;
    trans_no: string | null;
    debit: unknown;
    credit: unknown;
    note: string | null;
  }>,
  invoiceType: number,
  invoiceSide: 'debit' | 'credit'
) {
  const open: OpenRow[] = [];
  for (const m of movements) {
    const debit = num(m.debit);
    const credit = num(m.credit);
    const invoiceAmt = invoiceSide === 'debit' ? debit : credit;
    const settleAmt = invoiceSide === 'debit' ? credit : debit;
    if (Number(m.doc_type) === invoiceType && invoiceAmt > 0) {
      open.push({
        transNo: String(m.trans_no || ''),
        date: ymd(m.entry_date),
        dueDate: ymd(m.value_date),
        amount: invoiceAmt,
        remaining: invoiceAmt,
        note: m.note || null,
      });
      continue;
    }
    if (settleAmt <= 0) continue;
    let pay = settleAmt;
    while (pay > 0.0001 && open.length) {
      const first = open[0];
      const take = Math.min(first.remaining, pay);
      first.remaining = num(first.remaining - take);
      pay = num(pay - take);
      if (first.remaining <= 0.0001) open.shift();
    }
  }
  return open.filter((r) => r.remaining > 0.0001);
}

async function listOpenInvoices(account: { id: string; code: string }) {
  if (!isCustomer(account.code) && !isSupplier(account.code)) {
    return { rows: [], totalCount: 0 };
  }
  const movements = await executeQuery<any>(
    `SELECT entry_date, value_date, doc_type, trans_no, debit, credit, note
     FROM account_movements
     WHERE account_id = ? OR account_code = ?
     ORDER BY entry_date ASC, id ASC`,
    [account.id, account.code]
  );
  const open = isCustomer(account.code)
    ? applyFifo(movements, 1, 'debit')
    : applyFifo(movements, 3, 'credit');

  const dueByDoc = new Map<string, string | null>();
  if (isCustomer(account.code)) {
    const docs = await executeQuery<any>(
      `SELECT doc_no, due_date FROM sales_orders
       WHERE (customer_account_id = ? OR customer_code = ?) AND doc_no IS NOT NULL`,
      [account.id, account.code]
    );
    for (const d of docs) dueByDoc.set(String(d.doc_no), ymd(d.due_date));
  } else {
    const docs = await executeQuery<any>(
      `SELECT doc_no, due_date FROM purchase_orders
       WHERE (supplier_account_id = ? OR supplier_code = ?) AND doc_no IS NOT NULL`,
      [account.id, account.code]
    );
    for (const d of docs) dueByDoc.set(String(d.doc_no), ymd(d.due_date));
  }

  const rows = open.map((r, idx) => ({
    id: `${r.transNo || 'inv'}-${idx}`,
    docNo: r.transNo || null,
    orderDate: r.date,
    dueDate: dueByDoc.get(r.transNo) || r.dueDate,
    amount: r.amount,
    remaining: r.remaining,
    note: r.note,
  }));
  return { rows, totalCount: rows.length };
}

async function listGraph(account: { id: string; code: string }) {
  const rows = await executeQuery<any>(
    `SELECT DATE_FORMAT(entry_date, '%Y-%m') AS month,
            SUM(debit) AS debit,
            SUM(credit) AS credit
     FROM account_movements
     WHERE account_id = ? OR account_code = ?
     GROUP BY DATE_FORMAT(entry_date, '%Y-%m')
     ORDER BY month ASC`,
    [account.id, account.code]
  );
  let balance = 0;
  const points = rows.map((r) => {
    const debit = num(r.debit);
    const credit = num(r.credit);
    balance = num(balance + debit - credit);
    return {
      month: String(r.month),
      debit,
      credit,
      balance,
    };
  });
  return { rows: points, totalCount: points.length };
}

async function listAudit(account: { id: string; code: string }) {
  const rows = await executeQuery<any>(
    `SELECT id, created_at, username, action, action_category, entity_type,
            entity_id, entity_reference, page, status
     FROM audit_logs
     WHERE entity_id = ?
        OR entity_reference = ?
        OR entity_reference LIKE ?
     ORDER BY created_at DESC
     LIMIT 1000`,
    [account.id, account.code, `%${account.code}%`]
  );
  return {
    rows: rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      username: r.username || null,
      action: r.action || null,
      actionCategory: r.action_category || null,
      entityType: r.entity_type || null,
      entityReference: r.entity_reference || null,
      page: r.page || null,
      status: r.status || null,
    })),
    totalCount: rows.length,
  };
}

export async function getCoaAccountView(accountId: string, view: string) {
  const account = await loadAccount(accountId);
  if (!account) return null;
  const kind = String(view || '') as CoaAccountViewId;
  let payload: { rows: any[]; totalCount: number; truncated?: boolean };
  switch (kind) {
    case 'dues':
      payload = await listDues(account);
      break;
    case 'items':
      payload = await listItems(account);
      break;
    case 'orders':
      payload = await listOrders(account);
      break;
    case 'open_invoices':
      payload = await listOpenInvoices(account);
      break;
    case 'graph':
      payload = await listGraph(account);
      break;
    case 'audit':
      payload = await listAudit(account);
      break;
    default:
      throw Object.assign(new Error('Unknown Chart of Accounts view'), { status: 400 });
  }
  return { account, view: kind, ...payload };
}
