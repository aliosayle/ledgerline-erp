import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';
import { toMysqlDate } from '../utils/mysqlDate';
import { postJournal, resolveAccountByIdOrCode } from './postingService';

const DOC_TYPES = ['journal_entry', 'opening_entry', 'multi_credit', 'multi_debit'] as const;
export type JournalDocType = (typeof DOC_TYPES)[number];

const META: Record<JournalDocType, { docType: number; prefix: string; label: string }> = {
  journal_entry: { docType: 11, prefix: 'JE', label: 'Journal' },
  opening_entry: { docType: 14, prefix: 'OE', label: 'Opening entry' },
  multi_credit: { docType: 11, prefix: 'MC', label: 'Multi credit' },
  multi_debit: { docType: 11, prefix: 'MD', label: 'Multi debit' },
};

function n(v: unknown, f = 0) {
  const x = Number(v);
  return Number.isFinite(x) ? x : f;
}
function round4(x: number) {
  return Math.round(x * 10000) / 10000;
}
function round6(x: number) {
  return Math.round(x * 1000000) / 1000000;
}
function strOrNull(v: unknown) {
  const s = String(v ?? '').trim();
  return s || null;
}

async function ensureColumn(table: string, column: string, ddlFragment: string) {
  const row = await executeQuerySingle<{ c: number }>(
    `SELECT COUNT(*) AS c FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  if (!row || Number(row.c) === 0) {
    await executeQuery(`ALTER TABLE \`${table}\` ADD COLUMN ${ddlFragment}`);
  }
}

function mapLine(row: any) {
  return {
    id: row.id,
    lineNo: Number(row.line_no ?? 1),
    accountId: row.account_id,
    accountCode: row.account_code,
    accountName: row.account_name || null,
    currencyId: row.currency_id || null,
    currencyCode: row.currency_code || null,
    currRate: row.curr_rate != null ? n(row.curr_rate) : null,
    rate2: row.rate2 != null ? n(row.rate2) : null,
    debit: n(row.debit),
    credit: n(row.credit),
    debitLc: row.debit_lc != null ? n(row.debit_lc) : null,
    creditLc: row.credit_lc != null ? n(row.credit_lc) : null,
    debit2: row.debit2 != null ? n(row.debit2) : null,
    credit2: row.credit2 != null ? n(row.credit2) : null,
    amount2: row.amount2 != null ? n(row.amount2) : null,
    refNo: row.ref_no || null,
    note: row.note || null,
    job: row.job || null,
    contact: row.contact || null,
    department: row.department || null,
    dueDate: row.due_date || null,
    lineDate: row.line_date || null,
  };
}

function mapHeader(row: any, lines?: any[]) {
  return {
    id: row.id,
    docType: row.doc_type,
    entryMode: row.entry_mode || row.doc_type,
    status: row.status,
    docNo: row.doc_no || null,
    journalDate: row.journal_date || null,
    controlAccountId: row.control_account_id || null,
    controlAccountCode: row.control_account_code || null,
    controlAccountName: row.control_account_name || null,
    note: row.note || null,
    job: row.job || null,
    transactionType: row.transaction_type || 'ALL',
    currency2Id: row.currency2_id || null,
    currency2Code: row.currency2_code || null,
    autoExchange: row.auto_exchange == null ? true : Boolean(Number(row.auto_exchange)),
    currRate: row.curr_rate != null ? n(row.curr_rate) : null,
    rate2: row.rate2 != null ? n(row.rate2) : null,
    postedJournalId: row.posted_journal_id != null ? String(row.posted_journal_id) : null,
    postedAt: row.posted_at || null,
    postedBy: row.posted_by || null,
    lines: lines ? lines.map(mapLine) : undefined,
  };
}

let ensured = false;
export async function ensureJournalsSchema() {
  if (ensured) return;
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS gl_journals (
      id VARCHAR(36) PRIMARY KEY,
      doc_type VARCHAR(32) NOT NULL DEFAULT 'journal_entry',
      entry_mode VARCHAR(32) NOT NULL DEFAULT 'journal_entry',
      status VARCHAR(24) NOT NULL DEFAULT 'draft',
      doc_no VARCHAR(32) NULL,
      journal_date DATE NULL,
      control_account_id VARCHAR(36) NULL,
      note TEXT NULL,
      posted_journal_id BIGINT NULL,
      posted_at DATETIME NULL,
      posted_by VARCHAR(100) NULL,
      created_by VARCHAR(36) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_gj_type (doc_type, status, journal_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS gl_journal_lines (
      id VARCHAR(36) PRIMARY KEY,
      journal_id VARCHAR(36) NOT NULL,
      line_no INT NOT NULL DEFAULT 1,
      account_id VARCHAR(36) NOT NULL,
      account_code VARCHAR(32) NOT NULL,
      debit DECIMAL(18, 4) NOT NULL DEFAULT 0,
      credit DECIMAL(18, 4) NOT NULL DEFAULT 0,
      note VARCHAR(500) NULL,
      INDEX idx_gjl_j (journal_id, line_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // Header: Minerva JOURNAL-ish + form chrome (Job / YESNO / Curr2 / Auto Exchange / rates).
  await ensureColumn('gl_journals', 'job', 'job VARCHAR(64) NULL AFTER note');
  await ensureColumn(
    'gl_journals',
    'transaction_type',
    "transaction_type VARCHAR(16) NULL DEFAULT 'ALL' AFTER job"
  );
  await ensureColumn(
    'gl_journals',
    'currency2_id',
    'currency2_id VARCHAR(36) NULL AFTER transaction_type'
  );
  await ensureColumn(
    'gl_journals',
    'auto_exchange',
    'auto_exchange TINYINT(1) NOT NULL DEFAULT 1 AFTER currency2_id'
  );
  await ensureColumn('gl_journals', 'curr_rate', 'curr_rate DECIMAL(18, 8) NULL AFTER auto_exchange');
  await ensureColumn('gl_journals', 'rate2', 'rate2 DECIMAL(18, 8) NULL AFTER curr_rate');

  // Lines: Minerva SACCOUNT ATYPE 11 fields used on the JE grid.
  await ensureColumn('gl_journal_lines', 'ref_no', 'ref_no VARCHAR(64) NULL AFTER note');
  await ensureColumn(
    'gl_journal_lines',
    'currency_id',
    'currency_id VARCHAR(36) NULL AFTER ref_no'
  );
  await ensureColumn(
    'gl_journal_lines',
    'currency_code',
    'currency_code VARCHAR(16) NULL AFTER currency_id'
  );
  await ensureColumn(
    'gl_journal_lines',
    'curr_rate',
    'curr_rate DECIMAL(18, 8) NULL AFTER currency_code'
  );
  await ensureColumn('gl_journal_lines', 'rate2', 'rate2 DECIMAL(18, 8) NULL AFTER curr_rate');
  await ensureColumn('gl_journal_lines', 'debit_lc', 'debit_lc DECIMAL(18, 4) NULL AFTER rate2');
  await ensureColumn(
    'gl_journal_lines',
    'credit_lc',
    'credit_lc DECIMAL(18, 4) NULL AFTER debit_lc'
  );
  await ensureColumn('gl_journal_lines', 'debit2', 'debit2 DECIMAL(18, 4) NULL AFTER credit_lc');
  await ensureColumn('gl_journal_lines', 'credit2', 'credit2 DECIMAL(18, 4) NULL AFTER debit2');
  await ensureColumn('gl_journal_lines', 'amount2', 'amount2 DECIMAL(18, 4) NULL AFTER credit2');
  await ensureColumn('gl_journal_lines', 'job', 'job VARCHAR(64) NULL AFTER amount2');
  await ensureColumn('gl_journal_lines', 'contact', 'contact VARCHAR(255) NULL AFTER job');
  await ensureColumn(
    'gl_journal_lines',
    'department',
    'department VARCHAR(100) NULL AFTER contact'
  );
  await ensureColumn('gl_journal_lines', 'due_date', 'due_date DATE NULL AFTER department');
  await ensureColumn('gl_journal_lines', 'line_date', 'line_date DATE NULL AFTER due_date');

  for (const [name, description] of [
    ['journals:read', 'View journals'],
    ['journals:write', 'Create/edit journals'],
  ] as const) {
    const existing = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM permissions WHERE name = ? LIMIT 1`,
      [name]
    );
    const pid = existing?.id || uuidv4();
    if (!existing) {
      await executeQuery(
        `INSERT INTO permissions (id, name, description, resource, action) VALUES (?, ?, ?, 'journals', ?)`,
        [pid, name, description, name.endsWith('read') ? 'read' : 'write']
      );
    }
    await executeQuery(
      `INSERT IGNORE INTO user_permissions (user_id, permission_id, granted_by)
       SELECT u.id, ?, u.id FROM users u WHERE u.role = 'admin'`,
      [pid]
    );
  }
  ensured = true;
}

const SELECT = `
  SELECT j.*,
         ctrl.code AS control_account_code,
         ctrl.name AS control_account_name,
         c2.code AS currency2_code
  FROM gl_journals j
  LEFT JOIN accounts ctrl ON ctrl.id = j.control_account_id
  LEFT JOIN currencies c2 ON c2.id = j.currency2_id
`;

export async function listJournals(opts: { docType?: string | null; limit?: number }) {
  await ensureJournalsSchema();
  const where: string[] = [];
  const params: any[] = [];
  if (opts.docType) {
    where.push('j.doc_type = ?');
    params.push(opts.docType);
  }
  params.push(Math.min(Math.max(Number(opts.limit) || 200, 1), 1000));
  const rows = await executeQuery(
    `${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY j.journal_date DESC, j.created_at DESC LIMIT ?`,
    params
  );
  return rows.map((r) => mapHeader(r));
}

export async function getJournalById(id: string) {
  await ensureJournalsSchema();
  const rows = await executeQuery(`${SELECT} WHERE j.id = ? LIMIT 1`, [id]);
  if (!rows[0]) return null;
  const lines = await executeQuery(
    `SELECT l.*, a.name AS account_name FROM gl_journal_lines l
     LEFT JOIN accounts a ON a.id = l.account_id
     WHERE l.journal_id = ? ORDER BY l.line_no`,
    [id]
  );
  return mapHeader(rows[0], lines);
}

function recomputeLineAmounts(line: any, autoExchange: boolean) {
  const debit = round4(n(line.debit));
  const credit = round4(n(line.credit));
  const rate =
    line.currRate != null && n(line.currRate) > 0
      ? n(line.currRate)
      : line.rate2 != null && n(line.rate2) > 0
        ? n(line.rate2)
        : 1;
  const rate2 = line.rate2 != null && n(line.rate2) > 0 ? n(line.rate2) : rate;
  let debitLc =
    line.debitLc != null && Number.isFinite(Number(line.debitLc))
      ? round4(n(line.debitLc))
      : null;
  let creditLc =
    line.creditLc != null && Number.isFinite(Number(line.creditLc))
      ? round4(n(line.creditLc))
      : null;
  let debit2 =
    line.debit2 != null && Number.isFinite(Number(line.debit2)) ? round4(n(line.debit2)) : null;
  let credit2 =
    line.credit2 != null && Number.isFinite(Number(line.credit2)) ? round4(n(line.credit2)) : null;
  if (autoExchange) {
    debitLc = round4(debit * rate);
    creditLc = round4(credit * rate);
    // Secondary amounts: FC × (rate / rate2) when rate2 present, else FC.
    const fx2 = rate2 > 0 ? rate / rate2 : 1;
    debit2 = round4(debit * fx2);
    credit2 = round4(credit * fx2);
  } else {
    if (debitLc == null) debitLc = round4(debit * rate);
    if (creditLc == null) creditLc = round4(credit * rate);
    if (debit2 == null) debit2 = debit;
    if (credit2 == null) credit2 = credit;
  }
  const amount2 = round4(n(line.amount2) || debit2 - credit2);
  return {
    debit,
    credit,
    currRate: round6(rate),
    rate2: round6(rate2),
    debitLc,
    creditLc,
    debit2,
    credit2,
    amount2,
  };
}

async function replaceLines(journalId: string, lines: any[], autoExchange: boolean) {
  await executeQuery(`DELETE FROM gl_journal_lines WHERE journal_id = ?`, [journalId]);
  let i = 0;
  for (const line of lines || []) {
    const acct = await resolveAccountByIdOrCode({
      id: line.accountId,
      code: line.accountCode,
      label: 'Line account',
    });
    i += 1;
    const amounts = recomputeLineAmounts(line, autoExchange);
    await executeQuery(
      `INSERT INTO gl_journal_lines (
        id, journal_id, line_no, account_id, account_code,
        debit, credit, note, ref_no, currency_id, currency_code,
        curr_rate, rate2, debit_lc, credit_lc, debit2, credit2, amount2,
        job, contact, department, due_date, line_date
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        line.id || uuidv4(),
        journalId,
        line.lineNo ?? i,
        acct.id,
        acct.code,
        amounts.debit,
        amounts.credit,
        strOrNull(line.note),
        strOrNull(line.refNo),
        strOrNull(line.currencyId),
        strOrNull(line.currencyCode),
        amounts.currRate,
        amounts.rate2,
        amounts.debitLc,
        amounts.creditLc,
        amounts.debit2,
        amounts.credit2,
        amounts.amount2,
        strOrNull(line.job),
        strOrNull(line.contact),
        strOrNull(line.department),
        toMysqlDate(line.dueDate) || null,
        toMysqlDate(line.lineDate) || null,
      ]
    );
  }
}

export async function createJournal(data: any, createdBy?: string | null) {
  await ensureJournalsSchema();
  const docType = (data.docType || 'journal_entry') as JournalDocType;
  if (!DOC_TYPES.includes(docType)) throw Object.assign(new Error('Invalid docType'), { status: 400 });
  const id = uuidv4();
  const docNo =
    (data.docNo || '').trim() ||
    String(
      (Number(
        (
          await executeQuerySingle<{ m: number | null }>(
            `SELECT MAX(CAST(doc_no AS UNSIGNED)) AS m FROM gl_journals WHERE doc_no REGEXP '^[0-9]+$'`
          )
        )?.m
      ) || 100000) + 1
    );
  const autoExchange = data.autoExchange == null ? true : Boolean(data.autoExchange);
  await executeQuery(
    `INSERT INTO gl_journals (
      id, doc_type, entry_mode, status, doc_no, journal_date, control_account_id, note,
      job, transaction_type, currency2_id, auto_exchange, curr_rate, rate2, created_by
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id,
      docType,
      data.entryMode || docType,
      data.status || 'draft',
      docNo,
      toMysqlDate(data.journalDate),
      data.controlAccountId || null,
      data.note || null,
      strOrNull(data.job),
      strOrNull(data.transactionType) || 'ALL',
      strOrNull(data.currency2Id),
      autoExchange ? 1 : 0,
      data.currRate != null ? n(data.currRate) : null,
      data.rate2 != null ? n(data.rate2) : null,
      createdBy || null,
    ]
  );
  await replaceLines(id, data.lines || [], autoExchange);
  return getJournalById(id);
}

/**
 * Undo statement lines for a posted ATLAS JE and return the header to draft
 * so update + re-post can run (same idea as stock document edit).
 */
async function reversePostedJournalEffects(
  existing: NonNullable<Awaited<ReturnType<typeof getJournalById>>>
) {
  const journalId = Number(existing.postedJournalId);
  if (!Number.isFinite(journalId) || journalId <= 0) {
    throw Object.assign(new Error('Posted journal has no linked statement id'), { status: 400 });
  }
  // Prefer ATLAS-tagged movements; fall back to journal_id match for older posts.
  const tagged = await executeQuerySingle<{ c: number }>(
    `SELECT COUNT(*) AS c FROM account_movements
     WHERE journal_id = ? AND note2 = ?`,
    [journalId, `atlas:${existing.docType}:${existing.id}`]
  );
  if (Number(tagged?.c || 0) > 0) {
    await executeQuery(`DELETE FROM account_movements WHERE journal_id = ? AND note2 = ?`, [
      journalId,
      `atlas:${existing.docType}:${existing.id}`,
    ]);
  } else {
    await executeQuery(`DELETE FROM account_movements WHERE journal_id = ?`, [journalId]);
  }
  await executeQuery(
    `UPDATE gl_journals
     SET status='draft', posted_journal_id=NULL, posted_at=NULL, posted_by=NULL
     WHERE id=?`,
    [existing.id]
  );
}

export async function updateJournal(id: string, data: any) {
  await ensureJournalsSchema();
  const existing = await getJournalById(id);
  if (!existing) throw Object.assign(new Error('Not found'), { status: 404 });
  if (existing.postedJournalId) {
    await reversePostedJournalEffects(existing);
  }
  const autoExchange =
    data.autoExchange != null ? Boolean(data.autoExchange) : Boolean(existing.autoExchange);
  await executeQuery(
    `UPDATE gl_journals SET
      status=?, doc_no=?, journal_date=?, control_account_id=?, note=?,
      job=?, transaction_type=?, currency2_id=?, auto_exchange=?, curr_rate=?, rate2=?
     WHERE id=?`,
    [
      data.status ?? 'draft',
      data.docNo !== undefined ? data.docNo : existing.docNo,
      data.journalDate !== undefined ? toMysqlDate(data.journalDate) : existing.journalDate,
      data.controlAccountId !== undefined ? data.controlAccountId : existing.controlAccountId,
      data.note !== undefined ? data.note : existing.note,
      data.job !== undefined ? strOrNull(data.job) : existing.job,
      data.transactionType !== undefined
        ? strOrNull(data.transactionType) || 'ALL'
        : existing.transactionType || 'ALL',
      data.currency2Id !== undefined ? strOrNull(data.currency2Id) : existing.currency2Id,
      autoExchange ? 1 : 0,
      data.currRate !== undefined
        ? data.currRate != null
          ? n(data.currRate)
          : null
        : existing.currRate,
      data.rate2 !== undefined ? (data.rate2 != null ? n(data.rate2) : null) : existing.rate2,
      id,
    ]
  );
  if (data.lines !== undefined) await replaceLines(id, data.lines, autoExchange);
  return getJournalById(id);
}

export async function deleteJournal(id: string) {
  await ensureJournalsSchema();
  const existing = await getJournalById(id);
  if (!existing) return;
  if (existing.postedJournalId) throw Object.assign(new Error('Cannot delete posted journal'), { status: 400 });
  await executeQuery(`DELETE FROM gl_journal_lines WHERE journal_id = ?`, [id]);
  await executeQuery(`DELETE FROM gl_journals WHERE id = ?`, [id]);
}

export async function postGlJournal(id: string, postedBy?: string | null) {
  await ensureJournalsSchema();
  const j = await getJournalById(id);
  if (!j) throw Object.assign(new Error('Not found'), { status: 404 });
  if (j.postedJournalId) return j;

  let lines = [...(j.lines || [])];
  const docType = j.docType as JournalDocType;
  const meta = META[docType];

  // Multi modes: auto-balance control account
  if ((docType === 'multi_credit' || docType === 'multi_debit') && j.controlAccountId) {
    const ctrl = await resolveAccountByIdOrCode({ id: j.controlAccountId, label: 'Control' });
    const sumCredit = round4(lines.reduce((s, l) => s + n(l.credit), 0));
    const sumDebit = round4(lines.reduce((s, l) => s + n(l.debit), 0));
    if (docType === 'multi_credit' && sumCredit > 0) {
      lines = [
        ...lines,
        {
          accountId: ctrl.id,
          accountCode: ctrl.code,
          debit: sumCredit,
          credit: 0,
          note: 'Control',
          currencyId: null,
          currRate: j.currRate,
          rate2: j.rate2,
        },
      ];
    } else if (docType === 'multi_debit' && sumDebit > 0) {
      lines = [
        ...lines,
        {
          accountId: ctrl.id,
          accountCode: ctrl.code,
          debit: 0,
          credit: sumDebit,
          note: 'Control',
          currencyId: null,
          currRate: j.currRate,
          rate2: j.rate2,
        },
      ];
    }
  }

  const totalD = round4(lines.reduce((s, l) => s + n(l.debit), 0));
  const totalC = round4(lines.reduce((s, l) => s + n(l.credit), 0));
  if (Math.abs(totalD - totalC) > 0.0001) {
    throw Object.assign(new Error(`Journal not balanced (D ${totalD} ≠ C ${totalC})`), { status: 400 });
  }
  // Journal Entry / Opening: LC must balance too (different FX rates can zero FC Diff but leave LC Diff).
  if (docType === 'journal_entry' || docType === 'opening_entry') {
    const totalDLc = round4(lines.reduce((s, l) => s + n(l.debitLc), 0));
    const totalCLc = round4(lines.reduce((s, l) => s + n(l.creditLc), 0));
    if (Math.abs(totalDLc - totalCLc) > 0.01) {
      throw Object.assign(
        new Error(`Journal LC not balanced (Debit LC ${totalDLc} ≠ Credit LC ${totalCLc})`),
        { status: 400 }
      );
    }
  }
  if (totalD <= 0) throw Object.assign(new Error('Nothing to post'), { status: 400 });

  const entryDate = toMysqlDate(j.journalDate) || toMysqlDate(new Date());
  const journalId = await postJournal({
    docType: meta.docType,
    docTypeLabel: meta.label,
    transNo: `${meta.prefix}${j.docNo || id.slice(0, 8)}`,
    note: j.note,
    note2: `atlas:${docType}:${id}`,
    entryDate: entryDate!,
    currencyId: j.currency2Id || null,
    currencyCode: j.currency2Code || null,
    exchangeRate: j.currRate,
    exchangeRate2: j.rate2,
    postedBy,
    jobId: j.job,
    transactionType: j.transactionType || 'ALL',
    autoNo: j.docNo,
    lines: lines.map((l) => ({
      accountId: l.accountId,
      accountCode: l.accountCode,
      debit: n(l.debit),
      credit: n(l.credit),
      debitLc: l.debitLc,
      creditLc: l.creditLc,
      debit2: l.debit2,
      credit2: l.credit2,
      currencyId: l.currencyId,
      currencyCode: l.currencyCode,
      exchangeRate: l.currRate,
      exchangeRate2: l.rate2,
      jobId: l.job,
      contactId: l.contact,
      mgroupId: l.department,
      valueDate: l.dueDate || undefined,
      note: l.note,
      refNo: l.refNo,
    })),
  });

  await executeQuery(
    `UPDATE gl_journals SET status='confirmed', posted_journal_id=?, posted_at=NOW(), posted_by=?
     WHERE id=? AND posted_journal_id IS NULL`,
    [journalId, (postedBy || '').slice(0, 100) || null, id]
  );
  return getJournalById(id);
}
