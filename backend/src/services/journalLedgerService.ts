import { executeQuery, executeQuerySingle } from '../database/connection';
import {
  docTypeLabel,
  ensureAccountMovementsTable,
} from './accountMovementService';

async function ensureIndex(table: string, name: string, columnsSql: string) {
  const row = await executeQuerySingle<{ c: number }>(
    `SELECT COUNT(*) AS c FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
    [table, name]
  );
  if (!Number(row?.c)) {
    try {
      await executeQuery(`CREATE INDEX \`${name}\` ON \`${table}\` (${columnsSql})`);
    } catch {
      /* race / already exists */
    }
  }
}

let indexesReady = false;
let nameMaps: {
  accountsById: Map<string, string>;
  accountsByCode: Map<string, string>;
  jobs: Map<string, string>;
  contacts: Map<string, string>;
  departments: Map<string, string>;
  loadedAt: number;
} | null = null;

const NAME_MAP_TTL_MS = 60_000;

/** Fast indexes for the global Journals grid (date + type filters). */
export async function ensureJournalLedgerIndexes(): Promise<void> {
  await ensureAccountMovementsTable();
  if (indexesReady) return;
  await ensureIndex('account_movements', 'idx_mv_date_id', 'entry_date, id');
  await ensureIndex('account_movements', 'idx_mv_type_date_id', 'doc_type, entry_date, id');
  indexesReady = true;
}

function num(v: any, digits = 4): number {
  const n = Number(v || 0);
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function ymd(v: any): string | null {
  if (v == null || v === '') return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(v);
  return s.length >= 10 ? s.slice(0, 10) : s;
}

async function loadNameMaps(force = false) {
  const now = Date.now();
  if (!force && nameMaps && now - nameMaps.loadedAt < NAME_MAP_TTL_MS) return nameMaps;

  const [accRows, jobRows, contactRows, deptRows] = await Promise.all([
    executeQuery<{ id: string; code: string; name: string }>(
      `SELECT id, code, name FROM accounts`
    ),
    executeQuery<{ source_id: string; name: string }>(
      `SELECT source_id, name FROM jobs WHERE source_id IS NOT NULL AND source_id <> ''`
    ),
    executeQuery<{ source_id: string; name: string }>(
      `SELECT source_id, name FROM contacts WHERE source_id IS NOT NULL AND source_id <> ''`
    ),
    executeQuery<{ source_id: string; name: string }>(
      `SELECT source_id, name FROM departments WHERE source_id IS NOT NULL AND source_id <> ''`
    ),
  ]);

  const accountsById = new Map<string, string>();
  const accountsByCode = new Map<string, string>();
  for (const a of accRows) {
    accountsById.set(String(a.id), a.name);
    if (a.code) accountsByCode.set(String(a.code), a.name);
  }
  const jobs = new Map<string, string>();
  for (const r of jobRows) jobs.set(String(r.source_id), r.name);
  const contacts = new Map<string, string>();
  for (const r of contactRows) contacts.set(String(r.source_id), r.name);
  const departments = new Map<string, string>();
  for (const r of deptRows) departments.set(String(r.source_id), r.name);

  nameMaps = { accountsById, accountsByCode, jobs, contacts, departments, loadedAt: now };
  return nameMaps;
}

function put(out: Record<string, unknown>, key: string, value: unknown) {
  if (value == null || value === '') return;
  out[key] = value;
}

/** Lean Journals grid row — omit nulls; Net replaces debit/credit in the list payload. */
function mapLedgerRow(row: any, maps: NonNullable<typeof nameMaps>) {
  const debit = num(row.debit);
  const credit = num(row.credit);
  const debitLc = num(row.debit_lc);
  const creditLc = num(row.credit_lc);
  const hasOther = row.debit2 != null || row.credit2 != null;
  const debit2 = row.debit2 != null ? num(row.debit2) : 0;
  const credit2 = row.credit2 != null ? num(row.credit2) : 0;
  const accountId = row.account_id ? String(row.account_id) : '';
  const accountCode = row.account_code || null;
  const account2Code = row.account2_code || null;
  const jobId = row.job_id || null;
  const contactId = row.contact_id || null;
  const departmentId = row.mgroup_id || null;
  const toSiteId = row.to_site_id || null;

  const out: Record<string, unknown> = {
    id: String(row.id),
    journalId: String(row.journal_id),
    net: num(debit - credit),
    netLc: num(debitLc - creditLc),
    isClosing: Boolean(row.is_closing),
  };
  put(out, 'siteCode', row.site_code || null);
  put(out, 'entryDate', ymd(row.entry_date));
  put(out, 'valueDate', ymd(row.value_date));
  put(out, 'transNo', row.trans_no || null);
  put(out, 'refNo', row.ref_no || null);
  put(out, 'accountCode', accountCode);
  put(out, 'accountName', (accountId && maps.accountsById.get(accountId)) || null);
  put(out, 'currencyCode', row.currency_code || null);
  if (hasOther) out.other = num(debit2 - credit2);
  if (row.vat_amt != null) out.vatAmt = num(row.vat_amt);
  put(
    out,
    'departmentName',
    departmentId ? maps.departments.get(String(departmentId)) || null : null
  );
  put(out, 'contactName', contactId ? maps.contacts.get(String(contactId)) || null : null);
  put(out, 'jobName', jobId ? maps.jobs.get(String(jobId)) || null : null);
  put(out, 'note', row.note || null);
  if (row.is_paid != null) out.isPaid = Boolean(row.is_paid);
  put(out, 'closingDate', ymd(row.closing_date));
  put(out, 'postedBy', row.posted_by || null);
  put(out, 'transactionType', row.transaction_type || null);
  put(out, 'account2Code', account2Code);
  put(
    out,
    'account2Name',
    account2Code ? maps.accountsByCode.get(String(account2Code)) || null : null
  );
  put(out, 'toSiteName', toSiteId ? maps.departments.get(String(toSiteId)) || null : null);
  put(out, 'otherCurrencyCode', row.other_currency_code || null);
  if (row.doc_type != null) out.docType = Number(row.doc_type);
  put(out, 'docTypeLabel', row.doc_type_label || docTypeLabel(row.doc_type));
  put(out, 'autoNo', row.auto_no || null);
  return out;
}

export type JournalLedgerQuery = {
  from?: string | null;
  to?: string | null;
  docType?: number | null;
  q?: string | null;
  skip?: number;
  take?: number;
  sortField?: string | null;
  sortOrder?: 'asc' | 'desc' | null;
};

const SORTABLE: Record<string, string> = {
  entryDate: 'm.entry_date',
  valueDate: 'm.value_date',
  transNo: 'm.trans_no',
  refNo: 'm.ref_no',
  accountCode: 'm.account_code',
  currencyCode: 'm.currency_code',
  net: '(m.debit - m.credit)',
  other: '(COALESCE(m.debit2,0) - COALESCE(m.credit2,0))',
  netLc: '(m.debit_lc - m.credit_lc)',
  vatAmt: 'm.vat_amt',
  debit: 'm.debit',
  credit: 'm.credit',
  docTypeLabel: 'm.doc_type_label',
  docType: 'm.doc_type',
  postedBy: 'm.posted_by',
  note: 'm.note',
  transactionType: 'm.transaction_type',
  isClosing: 'm.is_closing',
  isPaid: 'm.is_paid',
  closingDate: 'm.closing_date',
  siteCode: 'm.site_code',
  account2Code: 'm.account2_code',
  toSiteId: 'm.to_site_id',
  journalId: 'm.journal_id',
};

const SELECT_COLS = `
  m.id, m.journal_id, m.entry_date, m.value_date, m.trans_no, m.ref_no,
  m.account_id, m.account_code, m.account2_code, m.currency_code, m.other_currency_code,
  m.debit, m.credit, m.debit_lc, m.credit_lc, m.debit2, m.credit2,
  m.exchange_rate, m.exchange_rate2,
  m.doc_type, m.doc_type_label,
  m.job_id, m.contact_id, m.mgroup_id, m.to_site_id, m.site_code,
  m.note, m.note2, m.posted_by, m.transaction_type, m.is_closing, m.is_paid, m.closing_date,
  m.auto_no, m.qty, m.vat_amt
`;

function buildWhere(opts: JournalLedgerQuery) {
  const where: string[] = [];
  const params: any[] = [];

  if (opts.from) {
    where.push('m.entry_date >= ?');
    params.push(opts.from);
  }
  if (opts.to) {
    where.push('m.entry_date <= ?');
    params.push(opts.to);
  }
  if (opts.docType != null && !Number.isNaN(Number(opts.docType))) {
    where.push('m.doc_type = ?');
    params.push(Number(opts.docType));
  }

  const q = (opts.q || '').trim();
  if (q) {
    where.push(
      `(m.trans_no LIKE ? OR m.ref_no LIKE ? OR m.note LIKE ? OR m.note2 LIKE ?
        OR m.posted_by LIKE ? OR m.account_code LIKE ? OR m.account2_code LIKE ?
        OR m.site_code LIKE ? OR CAST(m.journal_id AS CHAR) LIKE ? OR m.auto_no LIKE ?)`
    );
    const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
    params.push(like, like, like, like, like, like, like, like, like, like);
  }

  return {
    whereSql: where.length ? `WHERE ${where.join(' AND ')}` : '',
    params,
  };
}

/** Cap for one-shot Journals grid fetch (client-side paging). */
export const JOURNAL_LEDGER_FULL_TAKE = 250_000;

export async function listJournalLedger(opts: JournalLedgerQuery) {
  await ensureJournalLedgerIndexes();
  const w = buildWhere(opts);
  const sortCol = SORTABLE[opts.sortField || ''] || 'm.entry_date';
  const sortDir = opts.sortOrder === 'asc' ? 'ASC' : 'DESC';
  const take = Math.min(
    Math.max(Number(opts.take) || 100, 1),
    JOURNAL_LEDGER_FULL_TAKE
  );
  const skip = Math.max(Number(opts.skip) || 0, 0);

  // Lean path: no SQL JOINs (collation CONVERT on masters was ~5× slower).
  // Resolve account / job / contact / depart names from in-memory maps.
  const [countRow, rows, maps] = await Promise.all([
    executeQuerySingle<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM account_movements m ${w.whereSql}`,
      w.params
    ),
    executeQuery(
      `SELECT ${SELECT_COLS}
       FROM account_movements m
       ${w.whereSql}
       ORDER BY ${sortCol} ${sortDir}, m.id ${sortDir}
       LIMIT ? OFFSET ?`,
      [...w.params, take, skip]
    ),
    loadNameMaps(),
  ]);

  return {
    rows: rows.map((r) => mapLedgerRow(r, maps)),
    totalCount: Number(countRow?.cnt || 0),
  };
}

export async function listJournalLedgerTypes() {
  await ensureJournalLedgerIndexes();
  const rows = await executeQuery<{ doc_type: number; doc_type_label: string; c: number }>(
    `SELECT doc_type, COALESCE(doc_type_label, '') AS doc_type_label, COUNT(*) AS c
     FROM account_movements
     WHERE doc_type IS NOT NULL
     GROUP BY doc_type, doc_type_label
     ORDER BY c DESC`
  );
  const byType = new Map<number, { docType: number; label: string; count: number }>();
  for (const r of rows) {
    const dt = Number(r.doc_type);
    const label = r.doc_type_label || docTypeLabel(dt) || `Type ${dt}`;
    const prev = byType.get(dt);
    if (prev) {
      prev.count += Number(r.c);
    } else {
      byType.set(dt, { docType: dt, label, count: Number(r.c) });
    }
  }
  return [...byType.values()];
}

export async function getJournalLedgerByJournalId(journalId: string | number) {
  await ensureJournalLedgerIndexes();
  const jid = Number(journalId);
  if (!Number.isFinite(jid)) return { journalId: null, rows: [] as ReturnType<typeof mapLedgerRow>[] };

  const [rows, maps] = await Promise.all([
    executeQuery(
      `SELECT ${SELECT_COLS}
       FROM account_movements m
       WHERE m.journal_id = ?
       ORDER BY m.id ASC`,
      [jid]
    ),
    loadNameMaps(),
  ]);
  return {
    journalId: String(jid),
    rows: rows.map((r) => mapLedgerRow(r, maps)),
  };
}

export type ResolvedJournalDoc = {
  family: 'sales' | 'purchase' | 'voucher' | 'journal';
  docType: string;
  id: string;
  docNo: string | null;
  label: string;
};

const DOC_LABELS: Record<string, string> = {
  sales_order: 'Sales Order',
  sales_invoice: 'Sales Invoice',
  sales_return: 'Return Sale',
  purchase_order: 'Order',
  purchase_invoice: 'Purchase Invoice',
  purchase_return: 'Return Purchase',
  receipt: 'Receipt',
  receipt_cheque: 'Receipt Check',
  credit_note: 'Credit Note',
  payment: 'Payment',
  payment_cheque: 'Pay Check',
  debit_note: 'Debit Note',
  journal_entry: 'Journal Entry',
  opening_entry: 'Opening Entry',
  multi_credit: 'Multi Credit',
  multi_debit: 'Multi Debit',
};

/** Prefer ATLAS document headers linked by posted_journal_id / source_id / doc_no. */
export async function resolveJournalDocument(opts: {
  journalId: string | number;
  transNo?: string | null;
  docType?: number | null;
}): Promise<ResolvedJournalDoc | null> {
  await ensureJournalLedgerIndexes();
  const jid = Number(opts.journalId);
  if (!Number.isFinite(jid)) return null;
  const transNo = (opts.transNo || '').trim();

  const so = await executeQuerySingle<{
    id: string;
    doc_type: string;
    doc_no: string | null;
  }>(
    `SELECT id, doc_type, doc_no FROM sales_orders
     WHERE posted_journal_id = ?
        OR (? <> '' AND (source_id = ? OR doc_no = ? OR CONCAT(
             CASE doc_type
               WHEN 'sales_invoice' THEN 'SI'
               WHEN 'sales_return' THEN 'RS'
               WHEN 'sales_order' THEN 'SO'
               ELSE ''
             END, doc_no) = ?))
     ORDER BY (posted_journal_id = ?) DESC, updated_at DESC
     LIMIT 1`,
    [jid, transNo, transNo, transNo, transNo, jid]
  );
  if (so) {
    return {
      family: 'sales',
      docType: so.doc_type,
      id: so.id,
      docNo: so.doc_no,
      label: DOC_LABELS[so.doc_type] || so.doc_type,
    };
  }

  const po = await executeQuerySingle<{
    id: string;
    doc_type: string;
    doc_no: string | null;
  }>(
    `SELECT id, doc_type, doc_no FROM purchase_orders
     WHERE posted_journal_id = ?
        OR (? <> '' AND (source_id = ? OR doc_no = ? OR CONCAT(
             CASE doc_type
               WHEN 'purchase_invoice' THEN 'PI'
               WHEN 'purchase_return' THEN 'RP'
               WHEN 'purchase_order' THEN 'OR'
               ELSE ''
             END, doc_no) = ?))
     ORDER BY (posted_journal_id = ?) DESC, updated_at DESC
     LIMIT 1`,
    [jid, transNo, transNo, transNo, transNo, jid]
  );
  if (po) {
    return {
      family: 'purchase',
      docType: po.doc_type,
      id: po.id,
      docNo: po.doc_no,
      label: DOC_LABELS[po.doc_type] || po.doc_type,
    };
  }

  const v = await executeQuerySingle<{
    id: string;
    doc_type: string;
    doc_no: string | null;
  }>(
    `SELECT id, doc_type, doc_no FROM vouchers
     WHERE posted_journal_id = ?
        OR (? <> '' AND (source_id = ? OR doc_no = ? OR CONCAT(
             CASE doc_type
               WHEN 'receipt' THEN 'RC'
               WHEN 'receipt_cheque' THEN 'RH'
               WHEN 'credit_note' THEN 'RN'
               WHEN 'payment' THEN 'PC'
               WHEN 'payment_cheque' THEN 'PH'
               WHEN 'debit_note' THEN 'DN'
               ELSE ''
             END, doc_no) = ?))
     ORDER BY (posted_journal_id = ?) DESC, updated_at DESC
     LIMIT 1`,
    [jid, transNo, transNo, transNo, transNo, jid]
  );
  if (v) {
    return {
      family: 'voucher',
      docType: v.doc_type,
      id: v.id,
      docNo: v.doc_no,
      label: DOC_LABELS[v.doc_type] || v.doc_type,
    };
  }

  const gj = await executeQuerySingle<{
    id: string;
    doc_type: string;
    doc_no: string | null;
  }>(
    `SELECT id, doc_type, doc_no FROM gl_journals
     WHERE posted_journal_id = ?
        OR (? <> '' AND (source_id = ? OR doc_no = ?))
     ORDER BY (posted_journal_id = ?) DESC, updated_at DESC
     LIMIT 1`,
    [jid, transNo, transNo, transNo, jid]
  );
  if (gj) {
    return {
      family: 'journal',
      docType: gj.doc_type,
      id: gj.id,
      docNo: gj.doc_no,
      label: DOC_LABELS[gj.doc_type] || gj.doc_type,
    };
  }

  return null;
}
