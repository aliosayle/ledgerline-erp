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

function mapLedgerRow(row: any) {
  const debit = num(row.debit);
  const credit = num(row.credit);
  const debitLc = num(row.debit_lc);
  const creditLc = num(row.credit_lc);
  return {
    id: String(row.id),
    journalId: String(row.journal_id),
    entryDate: row.entry_date,
    valueDate: row.value_date || null,
    transNo: row.trans_no || null,
    refNo: row.ref_no || null,
    accountCode: row.account_code,
    accountName: row.account_name || null,
    currencyCode: row.currency_code || null,
    net: num(debit - credit),
    netLc: num(debitLc - creditLc),
    debit,
    credit,
    debitLc,
    creditLc,
    exchangeRate: row.exchange_rate != null ? num(row.exchange_rate, 6) : null,
    exchangeRate2: row.exchange_rate2 != null ? num(row.exchange_rate2, 6) : null,
    docType: row.doc_type != null ? Number(row.doc_type) : null,
    docTypeLabel: row.doc_type_label || docTypeLabel(row.doc_type),
    jobId: row.job_id || null,
    jobName: row.job_name || null,
    contactId: row.contact_id || null,
    contactName: row.contact_name || null,
    departmentId: row.mgroup_id || null,
    departmentName: row.department_name || null,
    note: row.note || null,
    note2: row.note2 || null,
    postedBy: row.posted_by || null,
    transactionType: row.transaction_type || null,
    isClosing: Boolean(row.is_closing),
    autoNo: row.auto_no || null,
    qty: row.qty != null ? Number(row.qty) : null,
  };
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
  accountName: 'a.name',
  currencyCode: 'm.currency_code',
  net: '(m.debit - m.credit)',
  netLc: '(m.debit_lc - m.credit_lc)',
  debit: 'm.debit',
  credit: 'm.credit',
  docTypeLabel: 'm.doc_type_label',
  docType: 'm.doc_type',
  postedBy: 'm.posted_by',
  note: 'm.note',
  jobName: 'j.name',
  contactName: 'c.name',
  departmentName: 'd.name',
  transactionType: 'm.transaction_type',
  isClosing: 'm.is_closing',
  journalId: 'm.journal_id',
};

/** Masters may use a different utf8mb4 collation than movement id columns. */
const FROM_JOINS = `
  FROM account_movements m
  LEFT JOIN accounts a ON a.id = m.account_id
  LEFT JOIN jobs j ON j.source_id COLLATE utf8mb4_unicode_ci = m.job_id COLLATE utf8mb4_unicode_ci
  LEFT JOIN contacts c ON c.source_id COLLATE utf8mb4_unicode_ci = m.contact_id COLLATE utf8mb4_unicode_ci
  LEFT JOIN departments d ON d.source_id COLLATE utf8mb4_unicode_ci = m.mgroup_id COLLATE utf8mb4_unicode_ci
`;

function buildWhere(opts: JournalLedgerQuery, optsForCount = false) {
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
    // Count path avoids account-name join unless needed — keep same predicate when joined.
    if (optsForCount) {
      where.push(
        `(m.trans_no LIKE ? OR m.ref_no LIKE ? OR m.note LIKE ? OR m.note2 LIKE ?
          OR m.posted_by LIKE ? OR m.account_code LIKE ?
          OR CAST(m.journal_id AS CHAR) LIKE ? OR m.auto_no LIKE ?
          OR EXISTS (
            SELECT 1 FROM accounts ax
            WHERE ax.id = m.account_id AND ax.name LIKE ?
          ))`
      );
      const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
      params.push(like, like, like, like, like, like, like, like, like);
    } else {
      where.push(
        `(m.trans_no LIKE ? OR m.ref_no LIKE ? OR m.note LIKE ? OR m.note2 LIKE ?
          OR m.posted_by LIKE ? OR m.account_code LIKE ? OR a.name LIKE ?
          OR CAST(m.journal_id AS CHAR) LIKE ? OR m.auto_no LIKE ?)`
      );
      const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
      params.push(like, like, like, like, like, like, like, like, like);
    }
  }

  return {
    whereSql: where.length ? `WHERE ${where.join(' AND ')}` : '',
    params,
  };
}

export async function listJournalLedger(opts: JournalLedgerQuery) {
  await ensureJournalLedgerIndexes();
  const countW = buildWhere(opts, true);
  const listW = buildWhere(opts, false);
  const sortCol = SORTABLE[opts.sortField || ''] || 'm.entry_date';
  const sortDir = opts.sortOrder === 'asc' ? 'ASC' : 'DESC';
  const take = Math.min(Math.max(Number(opts.take) || 100, 1), 5000);
  const skip = Math.max(Number(opts.skip) || 0, 0);

  // Count without master joins (collation-safe + faster).
  const countRow = await executeQuerySingle<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM account_movements m ${countW.whereSql}`,
    countW.params
  );
  const totalCount = Number(countRow?.cnt || 0);

  const rows = await executeQuery(
    `SELECT
       m.id, m.journal_id, m.entry_date, m.value_date, m.trans_no, m.ref_no,
       m.account_code, a.name AS account_name, m.currency_code,
       m.debit, m.credit, m.debit_lc, m.credit_lc,
       m.exchange_rate, m.exchange_rate2,
       m.doc_type, m.doc_type_label,
       m.job_id, j.name AS job_name,
       m.contact_id, c.name AS contact_name,
       m.mgroup_id, d.name AS department_name,
       m.note, m.note2, m.posted_by, m.transaction_type, m.is_closing,
       m.auto_no, m.qty
     ${FROM_JOINS}
     ${listW.whereSql}
     ORDER BY ${sortCol} ${sortDir}, m.id ${sortDir}
     LIMIT ? OFFSET ?`,
    [...listW.params, take, skip]
  );

  return {
    rows: rows.map(mapLedgerRow),
    totalCount,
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
      // Prefer the more frequent label already sorted by c DESC — keep first.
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

  const rows = await executeQuery(
    `SELECT
       m.id, m.journal_id, m.entry_date, m.value_date, m.trans_no, m.ref_no,
       m.account_code, a.name AS account_name, m.currency_code,
       m.debit, m.credit, m.debit_lc, m.credit_lc,
       m.exchange_rate, m.exchange_rate2,
       m.doc_type, m.doc_type_label,
       m.job_id, j.name AS job_name,
       m.contact_id, c.name AS contact_name,
       m.mgroup_id, d.name AS department_name,
       m.note, m.note2, m.posted_by, m.transaction_type, m.is_closing,
       m.auto_no, m.qty
     ${FROM_JOINS}
     WHERE m.journal_id = ?
     ORDER BY m.id ASC`,
    [jid]
  ); // COLLATE on master joins above
  return {
    journalId: String(jid),
    rows: rows.map(mapLedgerRow),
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
