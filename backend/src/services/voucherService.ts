import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';
import { toMysqlDate } from '../utils/mysqlDate';
import { postJournal, resolveAccountByIdOrCode } from './postingService';

const VOUCHER_TYPES = [
  'receipt',
  'receipt_cheque',
  'payment',
  'payment_cheque',
  'credit_note',
  'debit_note',
] as const;
const STATUSES = ['draft', 'confirmed', 'cancelled', 'closed'] as const;

export type VoucherType = (typeof VOUCHER_TYPES)[number];

const META: Record<
  VoucherType,
  { docType: number; prefix: string; label: string; partyDebit: boolean; defaultCashCode: string }
> = {
  receipt: { docType: 5, prefix: 'RC', label: 'Receipt', partyDebit: false, defaultCashCode: '53020014' },
  receipt_cheque: {
    docType: 6,
    prefix: 'RH',
    label: 'Receipt check',
    partyDebit: false,
    defaultCashCode: '5110001',
  },
  payment: { docType: 8, prefix: 'PC', label: 'Payment', partyDebit: true, defaultCashCode: '53020014' },
  payment_cheque: {
    docType: 9,
    prefix: 'PH',
    label: 'Pay check',
    partyDebit: true,
    defaultCashCode: '5110001',
  },
  credit_note: { docType: 7, prefix: 'RN', label: 'Credit note', partyDebit: false, defaultCashCode: '70900010' },
  debit_note: { docType: 10, prefix: 'PN', label: 'Debit note', partyDebit: true, defaultCashCode: '60900010' },
};

function n(v: unknown, fallback = 0) {
  const x = Number(v);
  return Number.isFinite(x) ? x : fallback;
}
function round4(x: number) {
  return Math.round(x * 10000) / 10000;
}

function map(row: any) {
  return {
    id: row.id,
    docType: row.doc_type,
    status: row.status,
    docNo: row.doc_no || null,
    refNo: row.ref_no || null,
    voucherDate: row.voucher_date || null,
    partyAccountId: row.party_account_id,
    partyCode: row.party_code,
    partyName: row.party_name || null,
    cashAccountId: row.cash_account_id || null,
    cashAccountCode: row.cash_account_code || null,
    currencyId: row.currency_id || null,
    currencyCode: row.currency_code || null,
    currRate: row.curr_rate != null ? n(row.curr_rate) : null,
    amount: n(row.amount),
    note: row.note || null,
    chequeNo: row.cheque_no || null,
    chequeBank: row.cheque_bank || null,
    chequeDueDate: row.cheque_due_date || null,
    chequeStatus: row.cheque_status || null,
    postedJournalId: row.posted_journal_id != null ? String(row.posted_journal_id) : null,
    postedAt: row.posted_at || null,
    postedBy: row.posted_by || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

let ensured = false;
export async function ensureVouchersSchema() {
  if (ensured) return;
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS vouchers (
      id VARCHAR(36) PRIMARY KEY,
      doc_type VARCHAR(32) NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'draft',
      doc_no VARCHAR(32) NULL,
      ref_no VARCHAR(64) NULL,
      voucher_date DATE NULL,
      party_account_id VARCHAR(36) NOT NULL,
      party_code VARCHAR(32) NOT NULL,
      cash_account_id VARCHAR(36) NULL,
      currency_id VARCHAR(36) NULL,
      curr_rate DECIMAL(18, 8) NULL,
      amount DECIMAL(18, 4) NOT NULL DEFAULT 0,
      note TEXT NULL,
      cheque_no VARCHAR(64) NULL,
      cheque_bank VARCHAR(128) NULL,
      cheque_due_date DATE NULL,
      cheque_status VARCHAR(24) NULL,
      posted_journal_id BIGINT NULL,
      posted_at DATETIME NULL,
      posted_by VARCHAR(100) NULL,
      created_by VARCHAR(36) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_v_party (party_account_id, voucher_date),
      INDEX idx_v_type (doc_type, status, voucher_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  for (const [name, description] of [
    ['vouchers:read', 'View vouchers'],
    ['vouchers:write', 'Create/edit vouchers'],
  ] as const) {
    const existing = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM permissions WHERE name = ? LIMIT 1`,
      [name]
    );
    const pid = existing?.id || uuidv4();
    if (!existing) {
      await executeQuery(
        `INSERT INTO permissions (id, name, description, resource, action) VALUES (?, ?, ?, 'vouchers', ?)`,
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
  SELECT v.*, a.name AS party_name, c.code AS currency_code, cash.code AS cash_account_code
  FROM vouchers v
  LEFT JOIN accounts a ON a.id = v.party_account_id
  LEFT JOIN accounts cash ON cash.id = v.cash_account_id
  LEFT JOIN currencies c ON c.id = v.currency_id
`;

export async function listVouchers(opts: {
  partyAccountId?: string | null;
  docType?: string | null;
  limit?: number;
}) {
  await ensureVouchersSchema();
  const where: string[] = [];
  const params: any[] = [];
  if (opts.partyAccountId) {
    where.push('v.party_account_id = ?');
    params.push(opts.partyAccountId);
  }
  if (opts.docType) {
    where.push('v.doc_type = ?');
    params.push(opts.docType);
  }
  const limit = Math.min(Math.max(Number(opts.limit) || 200, 1), 1000);
  params.push(limit);
  const rows = await executeQuery(
    `${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY v.voucher_date DESC, v.created_at DESC LIMIT ?`,
    params
  );
  return rows.map(map);
}

export async function getVoucherById(id: string) {
  await ensureVouchersSchema();
  const rows = await executeQuery(`${SELECT} WHERE v.id = ? LIMIT 1`, [id]);
  return rows[0] ? map(rows[0]) : null;
}

async function nextDocNo(prefix: string) {
  const row = await executeQuerySingle<{ m: number | null }>(
    `SELECT MAX(CAST(doc_no AS UNSIGNED)) AS m FROM vouchers WHERE doc_no REGEXP '^[0-9]+$'`
  );
  return String((Number(row?.m) || 100000) + 1);
}

export async function createVoucher(data: any, createdBy?: string | null) {
  await ensureVouchersSchema();
  const docType = data.docType as VoucherType;
  if (!VOUCHER_TYPES.includes(docType)) {
    throw Object.assign(new Error('Invalid voucher type'), { status: 400 });
  }
  const party = await resolveAccountByIdOrCode({
    id: data.partyAccountId,
    code: data.partyCode,
    label: 'Party',
  });
  const id = uuidv4();
  const docNo = (data.docNo || '').trim() || (await nextDocNo(META[docType].prefix));
  await executeQuery(
    `INSERT INTO vouchers (
      id, doc_type, status, doc_no, ref_no, voucher_date, party_account_id, party_code,
      cash_account_id, currency_id, curr_rate, amount, note,
      cheque_no, cheque_bank, cheque_due_date, cheque_status, created_by
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id,
      docType,
      data.status || 'draft',
      docNo,
      data.refNo || null,
      toMysqlDate(data.voucherDate),
      party.id,
      party.code,
      data.cashAccountId || null,
      data.currencyId || null,
      data.currRate != null ? n(data.currRate) : null,
      round4(n(data.amount)),
      data.note || null,
      data.chequeNo || null,
      data.chequeBank || null,
      toMysqlDate(data.chequeDueDate),
      data.chequeStatus || null,
      createdBy || null,
    ]
  );
  return getVoucherById(id);
}

export async function updateVoucher(id: string, data: any) {
  await ensureVouchersSchema();
  const existing = await getVoucherById(id);
  if (!existing) throw Object.assign(new Error('Voucher not found'), { status: 404 });
  if (existing.postedJournalId) {
    throw Object.assign(new Error('Posted voucher is locked'), { status: 400 });
  }
  let partyId = existing.partyAccountId;
  let partyCode = existing.partyCode;
  if (data.partyAccountId) {
    const party = await resolveAccountByIdOrCode({ id: data.partyAccountId, label: 'Party' });
    partyId = party.id;
    partyCode = party.code;
  }
  await executeQuery(
    `UPDATE vouchers SET
      status = ?, doc_no = ?, ref_no = ?, voucher_date = ?,
      party_account_id = ?, party_code = ?, cash_account_id = ?, currency_id = ?, curr_rate = ?,
      amount = ?, note = ?, cheque_no = ?, cheque_bank = ?, cheque_due_date = ?, cheque_status = ?
     WHERE id = ?`,
    [
      data.status ?? existing.status,
      data.docNo !== undefined ? data.docNo : existing.docNo,
      data.refNo !== undefined ? data.refNo : existing.refNo,
      data.voucherDate !== undefined ? toMysqlDate(data.voucherDate) : existing.voucherDate,
      partyId,
      partyCode,
      data.cashAccountId !== undefined ? data.cashAccountId : existing.cashAccountId,
      data.currencyId !== undefined ? data.currencyId : existing.currencyId,
      data.currRate !== undefined ? data.currRate : existing.currRate,
      data.amount !== undefined ? round4(n(data.amount)) : existing.amount,
      data.note !== undefined ? data.note : existing.note,
      data.chequeNo !== undefined ? data.chequeNo : existing.chequeNo,
      data.chequeBank !== undefined ? data.chequeBank : existing.chequeBank,
      data.chequeDueDate !== undefined ? toMysqlDate(data.chequeDueDate) : existing.chequeDueDate,
      data.chequeStatus !== undefined ? data.chequeStatus : existing.chequeStatus,
      id,
    ]
  );
  return getVoucherById(id);
}

export async function deleteVoucher(id: string) {
  await ensureVouchersSchema();
  const existing = await getVoucherById(id);
  if (!existing) return;
  if (existing.postedJournalId) {
    throw Object.assign(new Error('Cannot delete a posted voucher'), { status: 400 });
  }
  await executeQuery(`DELETE FROM vouchers WHERE id = ?`, [id]);
}

export async function postVoucher(id: string, postedBy?: string | null) {
  await ensureVouchersSchema();
  const v = await getVoucherById(id);
  if (!v) throw Object.assign(new Error('Voucher not found'), { status: 404 });
  if (v.postedJournalId) return v;
  const amount = round4(n(v.amount));
  if (amount <= 0) throw Object.assign(new Error('Amount must be > 0'), { status: 400 });

  const meta = META[v.docType as VoucherType];
  const party = await resolveAccountByIdOrCode({
    id: v.partyAccountId,
    code: v.partyCode,
    label: 'Party',
  });
  const cash = await resolveAccountByIdOrCode({
    id: v.cashAccountId,
    code: v.cashAccountCode,
    fallbackCode: meta.defaultCashCode,
    label: 'Cash/contra',
  });

  const entryDate = toMysqlDate(v.voucherDate) || toMysqlDate(new Date());
  const lines = meta.partyDebit
    ? [
        { accountId: party.id, accountCode: party.code, debit: amount, credit: 0 },
        { accountId: cash.id, accountCode: cash.code, debit: 0, credit: amount },
      ]
    : [
        { accountId: cash.id, accountCode: cash.code, debit: amount, credit: 0 },
        { accountId: party.id, accountCode: party.code, debit: 0, credit: amount },
      ];

  const journalId = await postJournal({
    docType: meta.docType,
    docTypeLabel: meta.label,
    transNo: `${meta.prefix}${v.docNo || id.slice(0, 8)}`,
    refNo: v.refNo || v.docNo,
    note: v.note,
    note2: `atlas:${v.docType}:${id}`,
    entryDate: entryDate!,
    currencyId: v.currencyId,
    currencyCode: v.currencyCode,
    exchangeRate: v.currRate,
    postedBy,
    autoNo: v.docNo,
    lines,
  });

  await executeQuery(
    `UPDATE vouchers SET status='confirmed', posted_journal_id=?, posted_at=NOW(), posted_by=?,
     cash_account_id=COALESCE(cash_account_id, ?) WHERE id=? AND posted_journal_id IS NULL`,
    [journalId, (postedBy || '').slice(0, 100) || null, cash.id, id]
  );
  return getVoucherById(id);
}
