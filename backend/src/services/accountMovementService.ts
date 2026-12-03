import { executeQuery, executeQuerySingle } from '../database/connection';

const DOC_TYPE_LABELS: Record<number, string> = {
  1: 'Sales invoice',
  2: 'Return sale',
  3: 'Purchase invoice',
  4: 'Return purchase',
  5: 'Receipt',
  6: 'Receipt check',
  7: 'Credit note',
  8: 'Payment',
  9: 'Pay check',
  10: 'Debit note',
  11: 'Journal',
  12: 'Sales order',
  13: 'Purchase order',
  14: 'Opening / adjustment',
  15: 'AI voucher',
  25: 'Type 25',
};

export function docTypeLabel(atype: number | null | undefined): string | null {
  if (atype == null || Number.isNaN(Number(atype))) return null;
  const n = Number(atype);
  return DOC_TYPE_LABELS[n] || `Type ${n}`;
}

let ensured = false;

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
      INDEX idx_mv_account_dc (account_id, debit, credit),
      INDEX idx_mv_code_date (account_code, entry_date, id),
      INDEX idx_mv_journal (journal_id),
      INDEX idx_mv_trans (trans_no),
      INDEX idx_mv_date (entry_date),
      INDEX idx_mv_doc_type (doc_type)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // Minerva SACCOUNT.CURRVALLC / YESNO parity on movement lines.
  await ensureColumn(
    'account_movements',
    'exchange_rate2',
    'exchange_rate2 DECIMAL(18, 6) NULL AFTER exchange_rate'
  );
  await ensureColumn(
    'account_movements',
    'transaction_type',
    'transaction_type VARCHAR(64) NULL AFTER mgroup_id'
  );
  // Minerva Journals List parity: OTHER (DEBIT2/CREDIT2), Name 2 (SSID),
  // To Site (MYMGROUPID), Site / Vat / Paid / Closing Date (nullable; backfill when known).
  await ensureColumn(
    'account_movements',
    'debit2',
    'debit2 DECIMAL(18, 4) NULL AFTER credit_lc'
  );
  await ensureColumn(
    'account_movements',
    'credit2',
    'credit2 DECIMAL(18, 4) NULL AFTER debit2'
  );
  await ensureColumn(
    'account_movements',
    'account2_code',
    'account2_code VARCHAR(32) NULL AFTER account_code'
  );
  await ensureColumn(
    'account_movements',
    'other_currency_code',
    'other_currency_code VARCHAR(10) NULL AFTER currency_code'
  );
  await ensureColumn(
    'account_movements',
    'to_site_id',
    'to_site_id VARCHAR(32) NULL AFTER mgroup_id'
  );
  await ensureColumn(
    'account_movements',
    'site_code',
    'site_code VARCHAR(32) NULL AFTER to_site_id'
  );
  await ensureColumn(
    'account_movements',
    'vat_amt',
    'vat_amt DECIMAL(18, 4) NULL AFTER qty'
  );
  await ensureColumn(
    'account_movements',
    'is_paid',
    'is_paid TINYINT(1) NULL AFTER is_closing'
  );
  await ensureColumn(
    'account_movements',
    'closing_date',
    'closing_date DATE NULL AFTER is_paid'
  );
  // Covering index for CoA grid debit/credit aggregates (SUM per account).
  await ensureIndex('account_movements', 'idx_mv_account_dc', 'account_id, debit, credit');
  ensured = true;
}

function num(v: any, digits = 4): number {
  const n = Number(v || 0);
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

/** Client list payload — codes only, no internal UUID FKs. */
function mapRow(row: any) {
  const debit = num(row.debit);
  const credit = num(row.credit);
  return {
    id: String(row.id),
    journalId: String(row.journal_id),
    accountCode: row.account_code,
    entryDate: row.entry_date,
    valueDate: row.value_date || null,
    docType: row.doc_type != null ? Number(row.doc_type) : null,
    docTypeLabel: row.doc_type_label || docTypeLabel(row.doc_type),
    transNo: row.trans_no || null,
    refNo: row.ref_no || null,
    note: row.note || null,
    note2: row.note2 || null,
    currencyCode: row.currency_code || null,
    exchangeRate: row.exchange_rate != null ? num(row.exchange_rate, 6) : null,
    exchangeRate2: row.exchange_rate2 != null ? num(row.exchange_rate2, 6) : null,
    debit,
    credit,
    debitLc: num(row.debit_lc),
    creditLc: num(row.credit_lc),
    amount: num(debit - credit),
    qty: row.qty != null ? Number(row.qty) : null,
    postedBy: row.posted_by || null,
    jobId: row.job_id || null,
    contactId: row.contact_id || null,
    mgroupId: row.mgroup_id || null,
    transactionType: row.transaction_type || null,
    isClosing: Boolean(row.is_closing),
    edited: row.edited || null,
    serverAt: row.server_at || null,
    autoNo: row.auto_no || null,
  };
}

export async function resolveAccountScope(
  accountId: string,
  includeChildren: boolean
): Promise<{
  accountIds: string[] | null;
  account: { code: string; name: string; isHeader: boolean } | null;
}> {
  const acct = await executeQuerySingle<{
    id: string;
    code: string;
    name: string;
    is_header: number | boolean;
  }>(`SELECT id, code, name, is_header FROM accounts WHERE id = ? LIMIT 1`, [accountId]);
  if (!acct) return { accountIds: null, account: null };
  const lean = {
    code: acct.code,
    name: acct.name,
    isHeader: Boolean(acct.is_header),
  };
  if (!includeChildren) return { accountIds: [acct.id], account: lean };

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
  return { accountIds: [...ids], account: lean };
}

export type MovementQuery = {
  accountId: string;
  includeChildren?: boolean;
  from?: string | null;
  to?: string | null;
  q?: string | null;
  /** When set, restrict to these movement row ids (e.g. client grid-filtered export). */
  ids?: string[] | null;
  skip?: number;
  take?: number;
  sortField?: string | null;
  sortOrder?: 'asc' | 'desc' | null;
  /** null = no extra filter; empty = deny; Set = intersect with includeChildren expansion. */
  allowedAccountIds?: Set<string> | null;
  /**
   * When true (default for date-bounded views), opening/running balance uses full history
   * before `from`, while rows/summary stay inside the visible window.
   */
  openingFromFullHistory?: boolean;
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

const LIST_COLS = `
  m.id, m.journal_id, m.account_code, m.entry_date, m.value_date,
  m.doc_type, m.doc_type_label, m.trans_no, m.ref_no, m.note, m.note2,
  m.currency_code, m.exchange_rate, m.exchange_rate2,
  m.debit, m.credit, m.debit_lc, m.credit_lc,
  m.qty, m.posted_by, m.job_id, m.contact_id, m.mgroup_id, m.transaction_type,
  m.is_closing, m.edited, m.server_at, m.auto_no
`;

export async function listAccountMovements(opts: MovementQuery) {
  await ensureAccountMovementsTable();
  const scope = await resolveAccountScope(opts.accountId, Boolean(opts.includeChildren));
  if (!scope.accountIds?.length) {
    return {
      rows: [],
      totalCount: 0,
      openingBalance: 0,
      summary: emptySummary(),
      account: null,
    };
  }

  let accountIds = scope.accountIds;
  if (opts.allowedAccountIds) {
    accountIds = accountIds.filter((id) => opts.allowedAccountIds!.has(id));
    if (!accountIds.length) {
      return {
        rows: [],
        totalCount: 0,
        openingBalance: 0,
        summary: emptySummary(),
        account: scope.account,
      };
    }
  }

  const where: string[] = [];
  const params: any[] = [];

  if (accountIds.length === 1) {
    where.push('m.account_id = ?');
    params.push(accountIds[0]);
  } else {
    const ph = accountIds.map(() => '?').join(',');
    where.push(`m.account_id IN (${ph})`);
    params.push(...accountIds);
  }

  if (opts.from) {
    where.push('m.entry_date >= ?');
    params.push(opts.from);
  }
  if (opts.to) {
    where.push('m.entry_date <= ?');
    params.push(opts.to);
  }

  const ids = Array.isArray(opts.ids)
    ? opts.ids.map((id) => String(id || '').trim()).filter(Boolean)
    : [];
  if (ids.length) {
    // Chunk IN lists to stay under typical packet / placeholder limits.
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += 800) chunks.push(ids.slice(i, i + 800));
    const idOr = chunks.map((chunk) => {
      const ph = chunk.map(() => '?').join(',');
      params.push(...chunk);
      return `m.id IN (${ph})`;
    });
    where.push(`(${idOr.join(' OR ')})`);
  }

  const q = (opts.q || '').trim();
  if (q) {
    where.push(
      '(m.trans_no LIKE ? OR m.ref_no LIKE ? OR m.note LIKE ? OR m.note2 LIKE ? OR m.posted_by LIKE ? OR CAST(m.journal_id AS CHAR) LIKE ? OR m.account_code LIKE ?)'
    );
    const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
    params.push(like, like, like, like, like, like, like);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sortCol = SORTABLE[opts.sortField || ''] || 'm.entry_date';
  const sortDir = opts.sortOrder === 'desc' ? 'DESC' : 'ASC';
  const orderSql = `ORDER BY ${sortCol} ${sortDir}, m.id ${sortDir}`;

  // Full-account loads from the UI pass a large take (client-side filter/search).
  const take = Math.min(Math.max(Number(opts.take) || 100, 1), 250_000);
  const skip = Math.max(Number(opts.skip) || 0, 0);

  // One round-trip for count + totals
  const summaryRow = await executeQuerySingle<{
    cnt: number;
    debit: number;
    credit: number;
    debit_lc: number;
    credit_lc: number;
  }>(
    `SELECT
       COUNT(*) AS cnt,
       COALESCE(SUM(m.debit),0) AS debit,
       COALESCE(SUM(m.credit),0) AS credit,
       COALESCE(SUM(m.debit_lc),0) AS debit_lc,
       COALESCE(SUM(m.credit_lc),0) AS credit_lc
     FROM account_movements m ${whereSql}`,
    params
  );
  const totalCount = Number(summaryRow?.cnt || 0);

  const rows = await executeQuery(
    `SELECT ${LIST_COLS}
     FROM account_movements m
     ${whereSql}
     ${orderSql}
     LIMIT ? OFFSET ?`,
    [...params, take, skip]
  );

  let opening = 0;
  const defaultSort =
    (!opts.sortField || opts.sortField === 'entryDate') && (opts.sortOrder || 'asc') === 'asc';
  const useFullHistoryOpening =
    opts.openingFromFullHistory !== false && Boolean(opts.from) && !ids.length;

  if (useFullHistoryOpening) {
    // Full-series opening before the visible window — never returns those rows.
    const openRow = await executeQuerySingle<{ bal: number }>(
      `SELECT COALESCE(SUM(m.debit - m.credit), 0) AS bal
       FROM account_movements m
       WHERE m.account_id IN (${accountIds.map(() => '?').join(',')})
         AND m.entry_date < ?`,
      [...accountIds, opts.from]
    );
    opening = Number(openRow?.bal || 0);
    if (defaultSort && skip > 0) {
      const pageOpen = await executeQuerySingle<{ bal: number }>(
        `SELECT COALESCE(SUM(x.debit - x.credit), 0) AS bal
         FROM (
           SELECT m.debit, m.credit
           FROM account_movements m
           ${whereSql}
           ORDER BY m.entry_date ASC, m.id ASC
           LIMIT ?
         ) x`,
        [...params, skip]
      );
      opening = num(opening + Number(pageOpen?.bal || 0));
    }
  } else if (defaultSort && skip > 0) {
    const openRow = await executeQuerySingle<{ bal: number }>(
      `SELECT COALESCE(SUM(x.debit - x.credit), 0) AS bal
       FROM (
         SELECT m.debit, m.credit
         FROM account_movements m
         ${whereSql}
         ORDER BY m.entry_date ASC, m.id ASC
         LIMIT ?
       ) x`,
      [...params, skip]
    );
    opening = Number(openRow?.bal || 0);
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
    account: scope.account,
    rows: mapped,
    totalCount,
    openingBalance: opening,
    summary: {
      debit,
      credit,
      balance: num(opening + debit - credit),
      periodBalance: num(debit - credit),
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
