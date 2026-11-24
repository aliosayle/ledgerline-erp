import { executeQuery, executeQuerySingle } from '../database/connection';

const DOC_TYPE_LABELS: Record<number, string> = {
  1: 'Sales invoice',
  3: 'Purchase invoice',
  5: 'Receipt',
  6: 'Receipt (RH)',
  7: 'Return',
  8: 'Payment',
  9: 'Payment (PH)',
  10: 'Type 10',
  11: 'Journal',
  14: 'Adjustment',
  15: 'AI voucher',
  25: 'Type 25',
};

export function docTypeLabel(atype: number | null | undefined): string | null {
  if (atype == null || Number.isNaN(Number(atype))) return null;
  const n = Number(atype);
  return DOC_TYPE_LABELS[n] || `Type ${n}`;
}

let ensured = false;

export async function ensureAccountMovementsTable(): Promise<void> {
  if (ensured) return;
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS account_movements (
      id BIGINT PRIMARY KEY,
      journal_id BIGINT NOT NULL,
      account_id VARCHAR(36) NULL,
      account_code VARCHAR(32) NOT NULL,
      entry_date DATE NOT NULL,
      value_date DATE NULL,
      doc_type SMALLINT NULL,
      doc_type_label VARCHAR(48) NULL,
      trans_no VARCHAR(64) NULL,
      ref_no VARCHAR(64) NULL,
      note VARCHAR(500) NULL,
      note2 VARCHAR(500) NULL,
      currency_id VARCHAR(36) NULL,
      currency_code VARCHAR(10) NULL,
      exchange_rate DECIMAL(18, 6) NULL,
      debit DECIMAL(18, 4) NOT NULL DEFAULT 0,
      credit DECIMAL(18, 4) NOT NULL DEFAULT 0,
      debit_lc DECIMAL(18, 4) NOT NULL DEFAULT 0,
      credit_lc DECIMAL(18, 4) NOT NULL DEFAULT 0,
      qty DECIMAL(18, 4) NULL,
      posted_by VARCHAR(100) NULL,
      job_id VARCHAR(32) NULL,
      contact_id VARCHAR(32) NULL,
      salesman_id VARCHAR(32) NULL,
      mgroup_id VARCHAR(32) NULL,
      is_closing TINYINT(1) NOT NULL DEFAULT 0,
      edited VARCHAR(20) NULL,
      server_at DATETIME NULL,
      auto_no VARCHAR(32) NULL,
      imported_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_mv_account_date (account_id, entry_date, id),
      INDEX idx_mv_code_date (account_code, entry_date, id),
      INDEX idx_mv_journal (journal_id),
      INDEX idx_mv_trans (trans_no),
      INDEX idx_mv_date (entry_date),
      INDEX idx_mv_doc_type (doc_type)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

function num(v: any, digits = 4): number {
  const n = Number(v || 0);
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function mapRow(row: any) {
  const debit = num(row.debit);
  const credit = num(row.credit);
  return {
    id: String(row.id),
    journalId: String(row.journal_id),
    accountId: row.account_id || null,
    accountCode: row.account_code,
    entryDate: row.entry_date,
    valueDate: row.value_date || null,
    docType: row.doc_type != null ? Number(row.doc_type) : null,
    docTypeLabel: row.doc_type_label || docTypeLabel(row.doc_type),
    transNo: row.trans_no || null,
    refNo: row.ref_no || null,
    note: row.note || null,
    note2: row.note2 || null,
    currencyId: row.currency_id || null,
    currencyCode: row.currency_code || null,
    exchangeRate: row.exchange_rate != null ? num(row.exchange_rate, 6) : null,
    debit,
    credit,
    debitLc: num(row.debit_lc),
    creditLc: num(row.credit_lc),
    amount: num(debit - credit),
    qty: row.qty != null ? Number(row.qty) : null,
    postedBy: row.posted_by || null,
    jobId: row.job_id || null,
    contactId: row.contact_id || null,
    salesmanId: row.salesman_id || null,
    mgroupId: row.mgroup_id || null,
    isClosing: Boolean(row.is_closing),
    edited: row.edited || null,
    serverAt: row.server_at || null,
    autoNo: row.auto_no || null,
  };
}

async function resolveAccountScope(
  accountId: string,
  includeChildren: boolean
): Promise<{ accountIds: string[] | null; accountCode: string | null }> {
  const acct = await executeQuerySingle<{ id: string; code: string }>(
    `SELECT id, code FROM accounts WHERE id = ? LIMIT 1`,
    [accountId]
  );
  if (!acct) return { accountIds: null, accountCode: null };
  if (!includeChildren) return { accountIds: [acct.id], accountCode: acct.code };

  // Descendants via parent_id tree (breadth-first). Cap to avoid runaway on root.
  const ids = new Set<string>([acct.id]);
  let frontier = [acct.id];
  while (frontier.length) {
    const placeholders = frontier.map(() => '?').join(',');
    const kids = await executeQuery<{ id: string }>(
      `SELECT id FROM accounts WHERE parent_id IN (${placeholders})`,
      frontier
    );
    frontier = [];
    for (const k of kids) {
      if (!ids.has(k.id)) {
        ids.add(k.id);
        frontier.push(k.id);
      }
    }
    if (ids.size > 8000) break;
  }
  return { accountIds: [...ids], accountCode: acct.code };
}

export type MovementQuery = {
  accountId: string;
  includeChildren?: boolean;
  from?: string | null;
  to?: string | null;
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
  journalId: 'm.journal_id',
  debit: 'm.debit',
  credit: 'm.credit',
  debitLc: 'm.debit_lc',
  creditLc: 'm.credit_lc',
  docTypeLabel: 'm.doc_type_label',
  currencyCode: 'm.currency_code',
  postedBy: 'm.posted_by',
  note: 'm.note',
  accountCode: 'm.account_code',
};

export async function listAccountMovements(opts: MovementQuery) {
  await ensureAccountMovementsTable();
  const scope = await resolveAccountScope(opts.accountId, Boolean(opts.includeChildren));
  if (!scope.accountIds?.length) {
    return { rows: [], totalCount: 0, summary: emptySummary() };
  }

  const where: string[] = [];
  const params: any[] = [];

  if (scope.accountIds.length === 1) {
    where.push('m.account_id = ?');
    params.push(scope.accountIds[0]);
  } else {
    const ph = scope.accountIds.map(() => '?').join(',');
    where.push(`m.account_id IN (${ph})`);
    params.push(...scope.accountIds);
  }

  if (opts.from) {
    where.push('m.entry_date >= ?');
    params.push(opts.from);
  }
  if (opts.to) {
    where.push('m.entry_date <= ?');
    params.push(opts.to);
  }

  const q = (opts.q || '').trim();
  if (q) {
    where.push(
      '(m.trans_no LIKE ? OR m.ref_no LIKE ? OR m.note LIKE ? OR m.note2 LIKE ? OR m.posted_by LIKE ? OR m.journal_id LIKE ? OR m.account_code LIKE ?)'
    );
    const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
    params.push(like, like, like, like, like, like, like);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sortCol = SORTABLE[opts.sortField || ''] || 'm.entry_date';
  const sortDir = opts.sortOrder === 'desc' ? 'DESC' : 'ASC';
  // Stable secondary sort for running-balance friendliness
  const orderSql = `ORDER BY ${sortCol} ${sortDir}, m.id ${sortDir}`;

  const take = Math.min(Math.max(Number(opts.take) || 100, 1), 1000);
  const skip = Math.max(Number(opts.skip) || 0, 0);

  const countRow = await executeQuerySingle<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM account_movements m ${whereSql}`,
    params
  );
  const totalCount = Number(countRow?.cnt || 0);

  const summaryRow = await executeQuerySingle<{
    debit: number;
    credit: number;
    debit_lc: number;
    credit_lc: number;
  }>(
    `SELECT
       COALESCE(SUM(m.debit),0) AS debit,
       COALESCE(SUM(m.credit),0) AS credit,
       COALESCE(SUM(m.debit_lc),0) AS debit_lc,
       COALESCE(SUM(m.credit_lc),0) AS credit_lc
     FROM account_movements m ${whereSql}`,
    params
  );

  const rows = await executeQuery(
    `SELECT m.*
     FROM account_movements m
     ${whereSql}
     ${orderSql}
     LIMIT ? OFFSET ?`,
    [...params, take, skip]
  );

  // Opening balance before this page (same filters, rows before skip in default date order)
  // For ERP UX: compute running balance only when sorted by entryDate ascending.
  let opening = 0;
  const defaultSort =
    (!opts.sortField || opts.sortField === 'entryDate') && (opts.sortOrder || 'asc') === 'asc';
  if (defaultSort && skip > 0) {
    const openRow = await executeQuerySingle<{ bal: number }>(
      `SELECT COALESCE(SUM(m.debit - m.credit), 0) AS bal
       FROM (
         SELECT m.debit, m.credit
         FROM account_movements m
         ${whereSql}
         ORDER BY m.entry_date ASC, m.id ASC
         LIMIT ?
       ) m`,
      [...params, skip]
    );
    opening = Number(openRow?.bal || 0);
  } else if (defaultSort) {
    // balance before first page = sum of all before first date? For page 0, opening = 0 within filter
    // (filter already defines the window — opening is start of filtered set)
    opening = 0;
  }

  let running = num(opening);
  const mapped = rows.map((r) => {
    const m = mapRow(r);
    if (defaultSort) {
      running = num(running + m.amount);
      return { ...m, balance: running };
    }
    return { ...m, balance: null as number | null };
  });

  const debit = num(summaryRow?.debit);
  const credit = num(summaryRow?.credit);
  const debitLc = num(summaryRow?.debit_lc);
  const creditLc = num(summaryRow?.credit_lc);
  return {
    rows: mapped,
    totalCount,
    summary: {
      debit,
      credit,
      balance: num(debit - credit),
      debitLc,
      creditLc,
      balanceLc: num(debitLc - creditLc),
      count: totalCount,
    },
  };
}

function emptySummary() {
  return {
    debit: 0,
    credit: 0,
    balance: 0,
    debitLc: 0,
    creditLc: 0,
    balanceLc: 0,
    count: 0,
  };
}

export async function getMovementStats() {
  await ensureAccountMovementsTable();
  const row = await executeQuerySingle<{
    cnt: number;
    min_d: string | null;
    max_d: string | null;
  }>(
    `SELECT COUNT(*) AS cnt, MIN(entry_date) AS min_d, MAX(entry_date) AS max_d FROM account_movements`
  );
  return {
    count: Number(row?.cnt || 0),
    from: row?.min_d || null,
    to: row?.max_d || null,
  };
}
