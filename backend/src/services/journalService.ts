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

function mapLine(row: any) {
  return {
    id: row.id,
    lineNo: Number(row.line_no ?? 1),
    accountId: row.account_id,
    accountCode: row.account_code,
    accountName: row.account_name || null,
    debit: n(row.debit),
    credit: n(row.credit),
    note: row.note || null,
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
    note: row.note || null,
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
  SELECT j.*, ctrl.code AS control_account_code
  FROM gl_journals j
  LEFT JOIN accounts ctrl ON ctrl.id = j.control_account_id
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

async function replaceLines(journalId: string, lines: any[]) {
  await executeQuery(`DELETE FROM gl_journal_lines WHERE journal_id = ?`, [journalId]);
  let i = 0;
  for (const line of lines || []) {
    const acct = await resolveAccountByIdOrCode({
      id: line.accountId,
      code: line.accountCode,
      label: 'Line account',
    });
    i += 1;
    await executeQuery(
      `INSERT INTO gl_journal_lines (id, journal_id, line_no, account_id, account_code, debit, credit, note)
       VALUES (?,?,?,?,?,?,?,?)`,
      [
        line.id || uuidv4(),
        journalId,
        line.lineNo ?? i,
        acct.id,
        acct.code,
        round4(n(line.debit)),
        round4(n(line.credit)),
        line.note || null,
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
  await executeQuery(
    `INSERT INTO gl_journals (id, doc_type, entry_mode, status, doc_no, journal_date, control_account_id, note, created_by)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [
      id,
      docType,
      data.entryMode || docType,
      data.status || 'draft',
      docNo,
      toMysqlDate(data.journalDate),
      data.controlAccountId || null,
      data.note || null,
      createdBy || null,
    ]
  );
  await replaceLines(id, data.lines || []);
  return getJournalById(id);
}

export async function updateJournal(id: string, data: any) {
  await ensureJournalsSchema();
  const existing = await getJournalById(id);
  if (!existing) throw Object.assign(new Error('Not found'), { status: 404 });
  if (existing.postedJournalId) throw Object.assign(new Error('Posted journal locked'), { status: 400 });
  await executeQuery(
    `UPDATE gl_journals SET status=?, doc_no=?, journal_date=?, control_account_id=?, note=? WHERE id=?`,
    [
      data.status ?? existing.status,
      data.docNo !== undefined ? data.docNo : existing.docNo,
      data.journalDate !== undefined ? toMysqlDate(data.journalDate) : existing.journalDate,
      data.controlAccountId !== undefined ? data.controlAccountId : existing.controlAccountId,
      data.note !== undefined ? data.note : existing.note,
      id,
    ]
  );
  if (data.lines !== undefined) await replaceLines(id, data.lines);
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
        },
      ];
    }
  }

  const totalD = round4(lines.reduce((s, l) => s + n(l.debit), 0));
  const totalC = round4(lines.reduce((s, l) => s + n(l.credit), 0));
  if (Math.abs(totalD - totalC) > 0.0001) {
    throw Object.assign(new Error(`Journal not balanced (D ${totalD} ≠ C ${totalC})`), { status: 400 });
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
    postedBy,
    autoNo: j.docNo,
    lines: lines.map((l) => ({
      accountId: l.accountId,
      accountCode: l.accountCode,
      debit: n(l.debit),
      credit: n(l.credit),
    })),
  });

  await executeQuery(
    `UPDATE gl_journals SET status='confirmed', posted_journal_id=?, posted_at=NOW(), posted_by=?
     WHERE id=? AND posted_journal_id IS NULL`,
    [journalId, (postedBy || '').slice(0, 100) || null, id]
  );
  return getJournalById(id);
}
