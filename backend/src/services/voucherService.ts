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
function round8(x: number) {
  return Math.round(x * 1e8) / 1e8;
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

function mapLine(row: any) {
  return {
    id: row.id,
    voucherId: row.voucher_id,
    lineNo: n(row.line_no, 1) || 1,
    lineType: row.line_type || null,
    lineDate: row.line_date || null,
    note: row.note || null,
    docNo: row.doc_no || null,
    refNo: row.ref_no || null,
    currencyId: row.currency_id || null,
    currencyCode: row.currency_code || null,
    netAmount: n(row.net_amount),
    paidAmount: n(row.paid_amount),
  };
}

function map(row: any, lines?: any[]) {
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
    partyDisplayName: row.party_display_name || null,
    cashAccountId: row.cash_account_id || null,
    cashAccountCode: row.cash_account_code || null,
    currencyId: row.currency_id || null,
    currencyCode: row.currency_code || null,
    currRate: row.curr_rate != null ? n(row.curr_rate) : null,
    rate2: row.rate2 != null ? n(row.rate2) : null,
    currValue: row.curr_value != null ? n(row.curr_value) : null,
    amount: n(row.amount),
    amountLc: row.amount_lc != null ? n(row.amount_lc) : null,
    accAmount: row.acc_amount != null ? n(row.acc_amount) : null,
    dueDate: row.due_date || null,
    autoNo: row.auto_no == null ? true : Boolean(Number(row.auto_no)),
    job: row.job || null,
    contact: row.contact || null,
    department: row.department || null,
    transactionType: row.transaction_type || null,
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
    // `lines` already mapped by loadLines — do not mapLine again.
    lines: lines || undefined,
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

  await ensureColumn('vouchers', 'rate2', 'rate2 DECIMAL(18, 8) NULL AFTER curr_rate');
  await ensureColumn('vouchers', 'curr_value', 'curr_value DECIMAL(18, 4) NULL AFTER rate2');
  await ensureColumn('vouchers', 'amount_lc', 'amount_lc DECIMAL(18, 4) NULL AFTER amount');
  await ensureColumn('vouchers', 'acc_amount', 'acc_amount DECIMAL(18, 4) NULL AFTER amount_lc');
  await ensureColumn('vouchers', 'due_date', 'due_date DATE NULL AFTER acc_amount');
  await ensureColumn('vouchers', 'auto_no', 'auto_no TINYINT(1) NOT NULL DEFAULT 1 AFTER due_date');
  await ensureColumn('vouchers', 'job', 'job VARCHAR(64) NULL AFTER auto_no');
  await ensureColumn('vouchers', 'contact', 'contact VARCHAR(255) NULL AFTER job');
  await ensureColumn('vouchers', 'department', 'department VARCHAR(100) NULL AFTER contact');
  await ensureColumn(
    'vouchers',
    'transaction_type',
    'transaction_type VARCHAR(64) NULL AFTER department'
  );
  await ensureColumn(
    'vouchers',
    'party_display_name',
    'party_display_name VARCHAR(255) NULL AFTER party_code'
  );

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS voucher_lines (
      id VARCHAR(36) PRIMARY KEY,
      voucher_id VARCHAR(36) NOT NULL,
      line_no INT NOT NULL DEFAULT 1,
      line_type VARCHAR(64) NULL,
      line_date DATE NULL,
      note TEXT NULL,
      doc_no VARCHAR(64) NULL,
      ref_no VARCHAR(64) NULL,
      currency_id VARCHAR(36) NULL,
      net_amount DECIMAL(18, 4) NOT NULL DEFAULT 0,
      paid_amount DECIMAL(18, 4) NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_vl_voucher (voucher_id, line_no),
      CONSTRAINT fk_vl_voucher FOREIGN KEY (voucher_id) REFERENCES vouchers(id) ON DELETE CASCADE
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

async function loadLines(voucherId: string) {
  const rows = await executeQuery(
    `SELECT vl.*, c.code AS currency_code
     FROM voucher_lines vl
     LEFT JOIN currencies c ON c.id = vl.currency_id
     WHERE vl.voucher_id = ?
     ORDER BY vl.line_no ASC`,
    [voucherId]
  );
  return rows.map(mapLine);
}

function normalizeLines(raw: any[] | null | undefined) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((l, i) => ({
      lineNo: n(l.lineNo ?? l.line_no, i + 1) || i + 1,
      lineType: (l.lineType || l.line_type || '').trim() || null,
      lineDate: l.lineDate || l.line_date || null,
      note: l.note || null,
      docNo: l.docNo || l.doc_no || null,
      refNo: l.refNo || l.ref_no || null,
      currencyId: l.currencyId || l.currency_id || null,
      netAmount: round4(n(l.netAmount ?? l.net_amount)),
      paidAmount: round4(n(l.paidAmount ?? l.paid_amount)),
    }))
    .filter(
      (l) =>
        l.lineType ||
        l.note ||
        l.docNo ||
        l.refNo ||
        l.netAmount ||
        l.paidAmount ||
        l.currencyId ||
        l.lineDate
    );
}

async function replaceLines(voucherId: string, lines: ReturnType<typeof normalizeLines>) {
  await executeQuery(`DELETE FROM voucher_lines WHERE voucher_id = ?`, [voucherId]);
  let i = 1;
  for (const l of lines) {
    await executeQuery(
      `INSERT INTO voucher_lines (
        id, voucher_id, line_no, line_type, line_date, note, doc_no, ref_no,
        currency_id, net_amount, paid_amount
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        uuidv4(),
        voucherId,
        i++,
        l.lineType,
        toMysqlDate(l.lineDate),
        l.note,
        l.docNo,
        l.refNo,
        l.currencyId,
        l.netAmount,
        l.paidAmount,
      ]
    );
  }
}

/** Derive Curr. Value / Rate / IN LC like Minerva CURRVAL + LC columns. */
function moneyFields(data: any, existing?: any) {
  const amount = round4(n(data.amount !== undefined ? data.amount : existing?.amount));
  let currRate =
    data.currRate !== undefined
      ? data.currRate != null
        ? n(data.currRate)
        : null
      : existing?.currRate ?? null;
  let rate2 =
    data.rate2 !== undefined
      ? data.rate2 != null
        ? n(data.rate2)
        : null
      : existing?.rate2 ?? null;
  if ((currRate == null || currRate <= 0) && rate2 != null && rate2 > 0) currRate = rate2;
  if ((rate2 == null || rate2 <= 0) && currRate != null && currRate > 0) rate2 = currRate;

  let currValue =
    data.currValue !== undefined
      ? data.currValue != null
        ? round4(n(data.currValue))
        : null
      : existing?.currValue ?? null;
  if (currValue == null || currValue === 0) currValue = amount;

  const rateForLc = currRate != null && currRate > 0 ? currRate : rate2 != null && rate2 > 0 ? rate2 : 1;
  let amountLc =
    data.amountLc !== undefined
      ? data.amountLc != null
        ? round4(n(data.amountLc))
        : null
      : existing?.amountLc ?? null;
  if (amountLc == null || (data.amount !== undefined && data.amountLc === undefined)) {
    amountLc = round4(amount * rateForLc);
  }

  return {
    amount,
    currRate: currRate != null ? round8(currRate) : null,
    rate2: rate2 != null ? round8(rate2) : null,
    currValue,
    amountLc,
  };
}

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
  return rows.map((r: any) => map(r));
}

export async function getVoucherById(id: string) {
  await ensureVouchersSchema();
  const rows = await executeQuery(`${SELECT} WHERE v.id = ? LIMIT 1`, [id]);
  if (!rows[0]) return null;
  const lines = await loadLines(id);
  return map(rows[0], lines);
}

async function nextDocNo(_prefix: string) {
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
  const autoNo = data.autoNo === false || data.autoNo === 0 ? 0 : 1;
  const docNo =
    (data.docNo || '').trim() || (autoNo ? await nextDocNo(META[docType].prefix) : null);
  const money = moneyFields(data);
  const lines = normalizeLines(data.lines);
  const allocated = round4(lines.reduce((s, l) => s + (l.paidAmount || l.netAmount || 0), 0));
  const amount = allocated > 0 && !(data.amount > 0) ? allocated : money.amount;
  const moneyFinal = moneyFields({ ...data, amount });

  await executeQuery(
    `INSERT INTO vouchers (
      id, doc_type, status, doc_no, ref_no, voucher_date, party_account_id, party_code,
      party_display_name, cash_account_id, currency_id, curr_rate, rate2, curr_value,
      amount, amount_lc, acc_amount, due_date, auto_no, job, contact, department,
      transaction_type, note, cheque_no, cheque_bank, cheque_due_date, cheque_status, created_by
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id,
      docType,
      data.status || 'draft',
      docNo,
      data.refNo || null,
      toMysqlDate(data.voucherDate),
      party.id,
      party.code,
      data.partyDisplayName || null,
      data.cashAccountId || null,
      data.currencyId || null,
      moneyFinal.currRate,
      moneyFinal.rate2,
      moneyFinal.currValue,
      moneyFinal.amount,
      moneyFinal.amountLc,
      data.accAmount != null ? round4(n(data.accAmount)) : null,
      toMysqlDate(data.dueDate),
      autoNo,
      data.job || null,
      data.contact || null,
      data.department || null,
      data.transactionType || null,
      data.note || null,
      data.chequeNo || null,
      data.chequeBank || null,
      toMysqlDate(data.chequeDueDate),
      data.chequeStatus || null,
      createdBy || null,
    ]
  );
  await replaceLines(id, lines);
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

  const lines = data.lines !== undefined ? normalizeLines(data.lines) : null;
  const allocated =
    lines != null ? round4(lines.reduce((s, l) => s + (l.paidAmount || l.netAmount || 0), 0)) : 0;
  const amountInput =
    data.amount !== undefined
      ? data.amount
      : allocated > 0
        ? allocated
        : existing.amount;
  const money = moneyFields({ ...data, amount: amountInput }, existing);
  const autoNo =
    data.autoNo !== undefined
      ? data.autoNo === false || data.autoNo === 0
        ? 0
        : 1
      : existing.autoNo
        ? 1
        : 0;

  await executeQuery(
    `UPDATE vouchers SET
      status = ?, doc_no = ?, ref_no = ?, voucher_date = ?,
      party_account_id = ?, party_code = ?, party_display_name = ?,
      cash_account_id = ?, currency_id = ?, curr_rate = ?, rate2 = ?, curr_value = ?,
      amount = ?, amount_lc = ?, acc_amount = ?, due_date = ?, auto_no = ?,
      job = ?, contact = ?, department = ?, transaction_type = ?,
      note = ?, cheque_no = ?, cheque_bank = ?, cheque_due_date = ?, cheque_status = ?
     WHERE id = ?`,
    [
      data.status ?? existing.status,
      data.docNo !== undefined ? data.docNo : existing.docNo,
      data.refNo !== undefined ? data.refNo : existing.refNo,
      data.voucherDate !== undefined ? toMysqlDate(data.voucherDate) : existing.voucherDate,
      partyId,
      partyCode,
      data.partyDisplayName !== undefined ? data.partyDisplayName : existing.partyDisplayName,
      data.cashAccountId !== undefined ? data.cashAccountId : existing.cashAccountId,
      data.currencyId !== undefined ? data.currencyId : existing.currencyId,
      money.currRate,
      money.rate2,
      money.currValue,
      money.amount,
      money.amountLc,
      data.accAmount !== undefined
        ? data.accAmount != null
          ? round4(n(data.accAmount))
          : null
        : existing.accAmount,
      data.dueDate !== undefined ? toMysqlDate(data.dueDate) : existing.dueDate,
      autoNo,
      data.job !== undefined ? data.job : existing.job,
      data.contact !== undefined ? data.contact : existing.contact,
      data.department !== undefined ? data.department : existing.department,
      data.transactionType !== undefined ? data.transactionType : existing.transactionType,
      data.note !== undefined ? data.note : existing.note,
      data.chequeNo !== undefined ? data.chequeNo : existing.chequeNo,
      data.chequeBank !== undefined ? data.chequeBank : existing.chequeBank,
      data.chequeDueDate !== undefined ? toMysqlDate(data.chequeDueDate) : existing.chequeDueDate,
      data.chequeStatus !== undefined ? data.chequeStatus : existing.chequeStatus,
      id,
    ]
  );
  if (lines != null) await replaceLines(id, lines);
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

  const lines = v.lines || [];
  const allocated = round4(lines.reduce((s, l) => s + (Number(l.paidAmount) || Number(l.netAmount) || 0), 0));
  let amount = round4(n(v.amount));
  if (allocated > 0) amount = allocated;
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

  const rate =
    v.currRate != null && n(v.currRate) > 0
      ? n(v.currRate)
      : v.rate2 != null && n(v.rate2) > 0
        ? n(v.rate2)
        : 1;
  const amountLc = v.amountLc != null && n(v.amountLc) > 0 ? round4(n(v.amountLc)) : round4(amount * rate);

  // Keep header in sync with what we post (Minerva CURRVAL / LC).
  await executeQuery(
    `UPDATE vouchers SET amount = ?, curr_value = COALESCE(curr_value, ?), amount_lc = ?,
      curr_rate = COALESCE(curr_rate, ?), rate2 = COALESCE(rate2, ?) WHERE id = ?`,
    [amount, amount, amountLc, rate, rate, id]
  );

  const entryDate = toMysqlDate(v.voucherDate) || toMysqlDate(new Date());
  const journalLines = meta.partyDebit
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
    exchangeRate: rate,
    postedBy,
    jobId: v.job,
    contactId: v.contact,
    autoNo: v.docNo,
    lines: journalLines,
  });

  await executeQuery(
    `UPDATE vouchers SET status='confirmed', posted_journal_id=?, posted_at=NOW(), posted_by=?,
     cash_account_id=COALESCE(cash_account_id, ?) WHERE id=? AND posted_journal_id IS NULL`,
    [journalId, (postedBy || '').slice(0, 100) || null, cash.id, id]
  );
  return getVoucherById(id);
}

// silence unused (statuses reserved for future filters)
void STATUSES;
