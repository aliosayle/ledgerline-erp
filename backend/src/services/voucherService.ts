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
    accountId: row.account_id || null,
    accountCode: row.account_code || null,
    accountName: row.account_name || null,
    lineType: row.line_type || null,
    lineDate: row.line_date || null,
    note: row.note || null,
    docNo: row.doc_no || null,
    refNo: row.ref_no || null,
    currencyId: row.currency_id || null,
    currencyCode: row.currency_code || null,
    currRate: row.curr_rate != null ? n(row.curr_rate) : null,
    netAmount: n(row.net_amount),
    paidAmount: n(row.paid_amount),
    amountLc: row.amount_lc != null ? n(row.amount_lc) : null,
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
    cashAccount2Id: row.cash_account_2_id || null,
    cashAccount2Code: row.cash_account_2_code || null,
    currencyId: row.currency_id || null,
    currencyCode: row.currency_code || null,
    currRate: row.curr_rate != null ? n(row.curr_rate) : null,
    rate2: row.rate2 != null ? n(row.rate2) : null,
    currValue: row.curr_value != null ? n(row.curr_value) : null,
    amount: n(row.amount),
    /** Minerva STOTAL1 — financial1 FC in doc currency; defaults to amount when null. */
    amountFin: row.amount_fin != null ? n(row.amount_fin) : null,
    amount2: row.amount2 != null ? n(row.amount2) : null,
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
    /** Link receipt/payment to a Sales Order hub */
    sourceOrderId: row.source_order_id || null,
    sourceId: row.source_id || null,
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
  // Minerva SID2 / STOTAL2 — optional second financial line.
  await ensureColumn(
    'vouchers',
    'cash_account_2_id',
    'cash_account_2_id VARCHAR(36) NULL AFTER cash_account_id'
  );
  await ensureColumn(
    'vouchers',
    'amount_fin',
    'amount_fin DECIMAL(18, 4) NULL AFTER amount'
  );
  await ensureColumn(
    'vouchers',
    'amount2',
    'amount2 DECIMAL(18, 4) NULL AFTER amount_fin'
  );
  await ensureColumn(
    'vouchers',
    'source_order_id',
    'source_order_id VARCHAR(36) NULL'
  );
  await ensureColumn('vouchers', 'source_id', 'source_id VARCHAR(64) NULL');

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
  /** Multi-payment debit lines (Payment / Pay Check): account + amount per row. */
  await ensureColumn(
    'voucher_lines',
    'account_id',
    'account_id VARCHAR(36) NULL AFTER line_no'
  );
  await ensureColumn(
    'voucher_lines',
    'account_code',
    'account_code VARCHAR(32) NULL AFTER account_id'
  );
  await ensureColumn(
    'voucher_lines',
    'curr_rate',
    'curr_rate DECIMAL(18, 6) NULL AFTER currency_id'
  );
  await ensureColumn(
    'voucher_lines',
    'amount_lc',
    'amount_lc DECIMAL(18, 4) NULL AFTER paid_amount'
  );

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
  SELECT v.*, a.name AS party_name, c.code AS currency_code,
         cash.code AS cash_account_code, cash2.code AS cash_account_2_code
  FROM vouchers v
  LEFT JOIN accounts a ON a.id = v.party_account_id
  LEFT JOIN accounts cash ON cash.id = v.cash_account_id
  LEFT JOIN accounts cash2 ON cash2.id = v.cash_account_2_id
  LEFT JOIN currencies c ON c.id = v.currency_id
`;

async function loadLines(voucherId: string) {
  const rows = await executeQuery(
    `SELECT vl.*, c.code AS currency_code, a.name AS account_name
     FROM voucher_lines vl
     LEFT JOIN currencies c ON c.id = vl.currency_id
     LEFT JOIN accounts a ON a.id = vl.account_id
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
      accountId: (l.accountId || l.account_id || '').trim() || null,
      accountCode: (l.accountCode || l.account_code || '').trim() || null,
      lineType: (l.lineType || l.line_type || '').trim() || null,
      lineDate: l.lineDate || l.line_date || null,
      note: l.note || null,
      docNo: l.docNo || l.doc_no || null,
      refNo: l.refNo || l.ref_no || null,
      currencyId: l.currencyId || l.currency_id || null,
      currRate:
        l.currRate != null || l.curr_rate != null
          ? round4(n(l.currRate ?? l.curr_rate))
          : null,
      netAmount: round4(n(l.netAmount ?? l.net_amount)),
      paidAmount: round4(n(l.paidAmount ?? l.paid_amount ?? l.debit ?? l.amount)),
      amountLc:
        l.amountLc != null || l.amount_lc != null
          ? round4(n(l.amountLc ?? l.amount_lc))
          : null,
    }))
    .filter(
      (l) =>
        l.accountId ||
        l.accountCode ||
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
    let accountId = l.accountId;
    let accountCode = l.accountCode;
    if (accountId || accountCode) {
      try {
        const acct = await resolveAccountByIdOrCode({
          id: accountId,
          code: accountCode,
          label: 'Line account',
        });
        accountId = acct.id;
        accountCode = acct.code;
      } catch {
        /* keep raw ids if resolve fails — post will validate */
      }
    }
    await executeQuery(
      `INSERT INTO voucher_lines (
        id, voucher_id, line_no, account_id, account_code, line_type, line_date, note, doc_no, ref_no,
        currency_id, curr_rate, net_amount, paid_amount, amount_lc
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        uuidv4(),
        voucherId,
        i++,
        accountId,
        accountCode,
        l.lineType,
        toMysqlDate(l.lineDate),
        l.note,
        l.docNo,
        l.refNo,
        l.currencyId,
        l.currRate,
        l.netAmount,
        l.paidAmount,
        l.amountLc,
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
  /** null = all; empty = none; Set = party allowlist */
  allowedPartyIds?: Set<string> | null;
}) {
  await ensureVouchersSchema();
  const where: string[] = [];
  const params: any[] = [];
  if (opts.allowedPartyIds) {
    if (!opts.allowedPartyIds.size) {
      return [];
    }
    const ids = [...opts.allowedPartyIds];
    where.push(`v.party_account_id IN (${ids.map(() => '?').join(',')})`);
    params.push(...ids);
  }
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

/**
 * Minerva docs sync historically inserted voucher headers with amount=0 and no
 * voucher_lines. Rebuild amount / cash / debit lines from account_movements so
 * Payment/Receipt forms show Debit and Total correctly while keeping source_id.
 */
async function hydrateFromMovements(row: any, lines: ReturnType<typeof mapLine>[]) {
  const sourceId = row.source_id != null ? String(row.source_id).trim() : '';
  if (!sourceId) return { row, lines };

  const amount = n(row.amount);
  const hasLineAmt = lines.some((l) => n(l.paidAmount) > 0 || n(l.netAmount) > 0);
  const needsAmount = !(amount > 0);
  const needsLines = lines.length === 0 || !hasLineAmt;
  const needsCash = !row.cash_account_id;
  if (!needsAmount && !needsLines && !needsCash) return { row, lines };

  const journalId = row.posted_journal_id != null ? Number(row.posted_journal_id) : 0;
  const mvs = await executeQuery<{
    account_code: string;
    debit: number;
    credit: number;
    debit_lc: number;
    credit_lc: number;
    currency_code: string | null;
    exchange_rate: number | null;
  }>(
    journalId > 0
      ? `SELECT account_code, debit, credit, debit_lc, credit_lc, currency_code, exchange_rate
         FROM account_movements WHERE journal_id = ? ORDER BY id`
      : `SELECT account_code, debit, credit, debit_lc, credit_lc, currency_code, exchange_rate
         FROM account_movements WHERE trans_no = ? ORDER BY id`,
    journalId > 0 ? [journalId] : [sourceId]
  );
  if (!mvs.length) return { row, lines };

  const docType = String(row.doc_type || '');
  const paymentFamily = isPaymentFamily(docType);
  const receiptFamily =
    docType === 'receipt' || docType === 'receipt_cheque' || docType === 'credit_note';

  const isCashCode = (code: string) =>
    code.startsWith('53') || code.startsWith('51') || code.startsWith('57') || code.startsWith('5');

  type Side = { code: string; amt: number; amtLc: number };
  const debitSides: Side[] = [];
  const creditSides: Side[] = [];
  for (const m of mvs) {
    const code = String(m.account_code || '').trim();
    if (!code) continue;
    const d = n(m.debit);
    const c = n(m.credit);
    if (d > 0) debitSides.push({ code, amt: d, amtLc: n(m.debit_lc) });
    if (c > 0) creditSides.push({ code, amt: c, amtLc: n(m.credit_lc) });
  }

  // Payment: debit lines = expense/AP; cash = credit bank. Receipt: opposite.
  const partySides = paymentFamily ? debitSides : receiptFamily ? creditSides : debitSides;
  const cashSides = paymentFamily
    ? creditSides.filter((s) => isCashCode(s.code))
    : debitSides.filter((s) => isCashCode(s.code));
  const cashSide =
    cashSides[0] ||
    (paymentFamily ? creditSides.find((s) => s.code !== row.party_code) : debitSides.find((s) => s.code !== row.party_code));

  const totalAmt = round4(partySides.reduce((s, x) => s + x.amt, 0));
  const totalLc = round4(partySides.reduce((s, x) => s + x.amtLc, 0));
  if (!(totalAmt > 0) && !(amount > 0)) return { row, lines };

  const rate = n(mvs[0]?.exchange_rate, 0) || null;
  const currCode = (mvs[0]?.currency_code || '').toUpperCase() || null;
  let currencyId = row.currency_id || null;
  if (!currencyId && currCode) {
    const cur = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM currencies WHERE UPPER(code)=? OR UPPER(source_code)=? LIMIT 1`,
      [currCode, currCode]
    );
    currencyId = cur?.id || null;
  }

  let cashAccountId = row.cash_account_id || null;
  if (!cashAccountId && cashSide?.code) {
    const cash = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM accounts WHERE code = ? LIMIT 1`,
      [cashSide.code]
    );
    cashAccountId = cash?.id || null;
  }

  const finalAmount = amount > 0 ? amount : totalAmt;
  const finalLc = row.amount_lc != null ? n(row.amount_lc) : totalLc || null;

  // Persist repair so list/edit stay consistent (idempotent).
  await executeQuery(
    `UPDATE vouchers SET
       amount = CASE WHEN amount = 0 THEN ? ELSE amount END,
       amount_lc = COALESCE(amount_lc, ?),
       amount_fin = COALESCE(amount_fin, ?),
       curr_value = COALESCE(curr_value, ?),
       curr_rate = COALESCE(curr_rate, ?),
       currency_id = COALESCE(currency_id, ?),
       cash_account_id = COALESCE(cash_account_id, ?)
     WHERE id = ?`,
    [
      finalAmount,
      finalLc,
      finalAmount,
      finalAmount,
      rate,
      currencyId,
      cashAccountId,
      row.id,
    ]
  );

  let nextLines = lines;
  if (needsLines && paymentFamily && partySides.length) {
    const acctCodes = [...new Set(partySides.map((s) => s.code))];
    const accts = await executeQuery<{ id: string; code: string; name: string }>(
      `SELECT id, code, name FROM accounts WHERE code IN (${acctCodes.map(() => '?').join(',')})`,
      acctCodes
    );
    const byCode = new Map(accts.map((a) => [a.code, a]));
    await executeQuery(`DELETE FROM voucher_lines WHERE voucher_id = ?`, [row.id]);
    nextLines = [];
    let i = 0;
    for (const side of partySides) {
      i += 1;
      const acct = byCode.get(side.code);
      const lineId = uuidv4();
      await executeQuery(
        `INSERT INTO voucher_lines (
          id, voucher_id, line_no, account_id, account_code, line_type, line_date, note,
          currency_id, curr_rate, net_amount, paid_amount, amount_lc
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          lineId,
          row.id,
          i,
          acct?.id || null,
          side.code,
          null,
          row.voucher_date || null,
          row.note || null,
          currencyId,
          rate,
          side.amt,
          side.amt,
          side.amtLc || null,
        ]
      );
      nextLines.push(
        mapLine({
          id: lineId,
          voucher_id: row.id,
          line_no: i,
          account_id: acct?.id || null,
          account_code: side.code,
          account_name: acct?.name || null,
          line_type: null,
          line_date: row.voucher_date || null,
          note: row.note || null,
          doc_no: null,
          ref_no: null,
          currency_id: currencyId,
          currency_code: currCode,
          curr_rate: rate,
          net_amount: side.amt,
          paid_amount: side.amt,
          amount_lc: side.amtLc || null,
        })
      );
    }
  }

  const refreshed = await executeQuery(`${SELECT} WHERE v.id = ? LIMIT 1`, [row.id]);
  return { row: refreshed[0] || row, lines: nextLines.length ? nextLines : await loadLines(row.id) };
}

export async function getVoucherById(id: string) {
  await ensureVouchersSchema();
  const rows = await executeQuery(`${SELECT} WHERE v.id = ? LIMIT 1`, [id]);
  if (!rows[0]) return null;
  const lines = await loadLines(id);
  const hydrated = await hydrateFromMovements(rows[0], lines);
  return map(hydrated.row, hydrated.lines);
}

async function nextDocNo(_prefix: string) {
  const row = await executeQuerySingle<{ m: number | null }>(
    `SELECT MAX(CAST(doc_no AS UNSIGNED)) AS m FROM vouchers WHERE doc_no REGEXP '^[0-9]+$'`
  );
  return String((Number(row?.m) || 100000) + 1);
}

function isPaymentFamily(docType: string) {
  return docType === 'payment' || docType === 'payment_cheque';
}

function linesHaveDebitAccounts(lines: ReturnType<typeof normalizeLines>) {
  return lines.some((l) => Boolean(l.accountId || l.accountCode));
}

export async function createVoucher(data: any, createdBy?: string | null) {
  await ensureVouchersSchema();
  const docType = data.docType as VoucherType;
  if (!VOUCHER_TYPES.includes(docType)) {
    throw Object.assign(new Error('Invalid voucher type'), { status: 400 });
  }
  const lines = normalizeLines(data.lines);
  const multiDebit = isPaymentFamily(docType) && linesHaveDebitAccounts(lines);
  // Multi-payment: party = first debit line (NOT NULL column); cash = paying credit account.
  let partyId = data.partyAccountId;
  let partyCode = data.partyCode;
  if (multiDebit && !(partyId || partyCode)) {
    const first = lines.find((l) => l.accountId || l.accountCode);
    if (first) {
      partyId = first.accountId;
      partyCode = first.accountCode;
    }
  }
  const party = await resolveAccountByIdOrCode({
    id: partyId,
    code: partyCode,
    label: multiDebit ? 'Debit account' : 'Party',
  });
  const id = uuidv4();
  const autoNo = data.autoNo === false || data.autoNo === 0 ? 0 : 1;
  const docNo =
    (data.docNo || '').trim() || (autoNo ? await nextDocNo(META[docType].prefix) : null);
  const money = moneyFields(data);
  const allocated = round4(lines.reduce((s, l) => s + (l.paidAmount || l.netAmount || 0), 0));
  const amount = allocated > 0 && !(data.amount > 0) ? allocated : money.amount;
  const moneyFinal = moneyFields({ ...data, amount });
  if (multiDebit && !data.cashAccountId && !data.cashAccountCode) {
    throw Object.assign(new Error('Select the paying (credit) account'), { status: 400 });
  }
  if (multiDebit && allocated <= 0) {
    throw Object.assign(new Error('Add at least one debit line with amount'), { status: 400 });
  }

  await executeQuery(
    `INSERT INTO vouchers (
      id, doc_type, status, doc_no, ref_no, voucher_date, party_account_id, party_code,
      party_display_name, cash_account_id, cash_account_2_id, currency_id, curr_rate, rate2, curr_value,
      amount, amount_fin, amount2, amount_lc, acc_amount, due_date, auto_no, job, contact, department,
      transaction_type, note, cheque_no, cheque_bank, cheque_due_date, cheque_status, source_order_id, created_by
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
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
      data.cashAccount2Id || null,
      data.currencyId || null,
      moneyFinal.currRate,
      moneyFinal.rate2,
      moneyFinal.currValue,
      moneyFinal.amount,
      data.amountFin != null ? round4(n(data.amountFin)) : null,
      data.amount2 != null ? round4(n(data.amount2)) : null,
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
      data.sourceOrderId || null,
      createdBy || null,
    ]
  );
  await replaceLines(id, lines);
  return getVoucherById(id);
}

/** Undo statement lines for a posted ATLAS voucher and return it to draft. */
async function reversePostedVoucherEffects(
  existing: NonNullable<Awaited<ReturnType<typeof getVoucherById>>>
) {
  // Imported Minerva vouchers keep source_id for trace but are locally editable
  // via reverse + repost (same path as ATLAS-authored vouchers).
  const journalId = Number(existing.postedJournalId);
  if (!Number.isFinite(journalId) || journalId <= 0) {
    throw Object.assign(new Error('Posted voucher has no linked statement id'), { status: 400 });
  }
  const note2 = `atlas:${existing.docType}:${existing.id}`;
  const tagged = await executeQuerySingle<{ c: number }>(
    `SELECT COUNT(*) AS c FROM account_movements WHERE journal_id = ? AND note2 = ?`,
    [journalId, note2]
  );
  if (Number(tagged?.c || 0) > 0) {
    await executeQuery(`DELETE FROM account_movements WHERE journal_id = ? AND note2 = ?`, [
      journalId,
      note2,
    ]);
  } else {
    await executeQuery(`DELETE FROM account_movements WHERE journal_id = ?`, [journalId]);
  }
  await executeQuery(
    `UPDATE vouchers
     SET status='draft', posted_journal_id=NULL, posted_at=NULL, posted_by=NULL
     WHERE id=?`,
    [existing.id]
  );
}

export async function updateVoucher(id: string, data: any) {
  await ensureVouchersSchema();
  let existing = await getVoucherById(id);
  if (!existing) throw Object.assign(new Error('Voucher not found'), { status: 404 });
  if (existing.postedJournalId) {
    await reversePostedVoucherEffects(existing);
    existing = (await getVoucherById(id))!;
  }
  let partyId = existing.partyAccountId;
  let partyCode = existing.partyCode;
  const lines = data.lines !== undefined ? normalizeLines(data.lines) : null;
  const multiDebit =
    isPaymentFamily(existing.docType) &&
    lines != null &&
    linesHaveDebitAccounts(lines);
  if (data.partyAccountId) {
    const party = await resolveAccountByIdOrCode({ id: data.partyAccountId, label: 'Party' });
    partyId = party.id;
    partyCode = party.code;
  } else if (multiDebit) {
    const first = lines!.find((l) => l.accountId || l.accountCode);
    if (first) {
      const party = await resolveAccountByIdOrCode({
        id: first.accountId,
        code: first.accountCode,
        label: 'Debit account',
      });
      partyId = party.id;
      partyCode = party.code;
    }
  }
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
      cash_account_id = ?, cash_account_2_id = ?, currency_id = ?, curr_rate = ?, rate2 = ?, curr_value = ?,
      amount = ?, amount_fin = ?, amount2 = ?, amount_lc = ?, acc_amount = ?, due_date = ?, auto_no = ?,
      job = ?, contact = ?, department = ?, transaction_type = ?,
      note = ?, cheque_no = ?, cheque_bank = ?, cheque_due_date = ?, cheque_status = ?,
      source_order_id = ?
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
      data.cashAccount2Id !== undefined ? data.cashAccount2Id : existing.cashAccount2Id,
      data.currencyId !== undefined ? data.currencyId : existing.currencyId,
      money.currRate,
      money.rate2,
      money.currValue,
      money.amount,
      data.amountFin !== undefined
        ? data.amountFin != null
          ? round4(n(data.amountFin))
          : null
        : existing.amountFin,
      data.amount2 !== undefined
        ? data.amount2 != null
          ? round4(n(data.amount2))
          : null
        : existing.amount2,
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
      data.sourceOrderId !== undefined
        ? data.sourceOrderId
        : (existing as any).sourceOrderId || null,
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

/** Minerva PAYM party FC when doc currency ≠ party SUB.SCURRID. */
function partyFcFromMinervaRules(opts: {
  amount: number;
  docCode: string | null;
  partyCode: string | null;
  currRate: number;
  rate2: number;
  partyExchangeRate: number;
}): number {
  const doc = (opts.docCode || '').toUpperCase();
  const party = (opts.partyCode || '').toUpperCase();
  if (!party || !doc || doc === party) return round4(opts.amount);
  // CDF↔USD specials match PAYMTRIGGER (currid 1/2 + CURRVALLC).
  if (doc === 'CDF' && party === 'USD') {
    const div = opts.rate2 > 0 ? opts.rate2 : opts.partyExchangeRate > 0 ? opts.partyExchangeRate : 1;
    return round4(opts.amount / div);
  }
  if (doc === 'USD' && party === 'CDF') {
    return round4(opts.amount * opts.currRate);
  }
  const partyRate = opts.partyExchangeRate > 0 ? opts.partyExchangeRate : 1;
  return round4((opts.amount * opts.currRate) / partyRate);
}

async function resolveDepartmentMgroupId(department: string | null | undefined): Promise<string | null> {
  const raw = String(department || '').trim();
  if (!raw) return null;
  const row = await executeQuerySingle<{ source_id: string | null; code: string | null; name: string }>(
    `SELECT source_id, code, name FROM departments
     WHERE name = ? OR code = ? OR source_id = ? OR id = ?
     ORDER BY (source_id IS NULL), created_at ASC LIMIT 1`,
    [raw, raw, raw, raw]
  );
  if (!row) return raw.slice(0, 32);
  const sid = row.source_id != null ? String(row.source_id).trim() : '';
  if (sid) return sid.slice(0, 32);
  if (row.code) return String(row.code).slice(0, 32);
  return String(row.name || raw).slice(0, 32);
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
  const amount2 = v.amount2 != null && n(v.amount2) > 0 ? round4(n(v.amount2)) : 0;

  const meta = META[v.docType as VoucherType];
  const debitAccountLines = lines.filter((l: any) => l.accountId || l.accountCode);
  const multiDebit = isPaymentFamily(String(v.docType)) && debitAccountLines.length > 0;

  const cash = await resolveAccountByIdOrCode({
    id: v.cashAccountId,
    code: v.cashAccountCode,
    fallbackCode: meta.defaultCashCode,
    label: multiDebit ? 'Paying (credit) account' : 'Cash/contra',
  });

  const rate =
    v.currRate != null && n(v.currRate) > 0
      ? n(v.currRate)
      : v.rate2 != null && n(v.rate2) > 0
        ? n(v.rate2)
        : 1;
  const rate2 = v.rate2 != null && n(v.rate2) > 0 ? n(v.rate2) : rate;
  const amountLc =
    v.amountLc != null && n(v.amountLc) > 0 ? round4(n(v.amountLc)) : round4(amount * rate);

  type JLine = {
    accountId: string;
    accountCode: string;
    debit: number;
    credit: number;
    debitLc: number;
    creditLc: number;
    note?: string | null;
    refNo?: string | null;
    currencyId?: string | null;
    currencyCode?: string | null;
    exchangeRate?: number | null;
  };
  const journalLines: JLine[] = [];
  const entryDate = toMysqlDate(v.voucherDate) || toMysqlDate(new Date());
  const mgroupId = await resolveDepartmentMgroupId(v.department);
  const txnType = (v.transactionType || '').trim() || null;

  if (multiDebit) {
    // Payment multi-debit: Dr each line account / Cr paying account for total.
    let sumDebit = 0;
    let sumDebitLc = 0;
    for (const raw of debitAccountLines) {
      const acct = await resolveAccountByIdOrCode({
        id: raw.accountId,
        code: raw.accountCode,
        label: 'Debit account',
      });
      const debit = round4(n(raw.paidAmount) || n(raw.netAmount));
      if (debit <= 0) continue;
      const lineRate =
        raw.currRate != null && n(raw.currRate) > 0 ? n(raw.currRate) : rate;
      const debitLc =
        raw.amountLc != null && n(raw.amountLc) > 0
          ? round4(n(raw.amountLc))
          : round4(debit * lineRate);
      sumDebit = round4(sumDebit + debit);
      sumDebitLc = round4(sumDebitLc + debitLc);
      journalLines.push({
        accountId: acct.id,
        accountCode: acct.code,
        debit,
        credit: 0,
        debitLc,
        creditLc: 0,
        note: raw.note || null,
        refNo: raw.refNo || null,
        currencyId: raw.currencyId || v.currencyId,
        currencyCode: raw.currencyCode || v.currencyCode,
        exchangeRate: lineRate,
      });
    }
    if (sumDebit <= 0) {
      throw Object.assign(new Error('Add at least one debit line with amount'), { status: 400 });
    }
    amount = sumDebit;
    journalLines.push({
      accountId: cash.id,
      accountCode: cash.code,
      debit: 0,
      credit: sumDebit,
      debitLc: 0,
      creditLc: sumDebitLc,
      exchangeRate: rate,
    });
    await executeQuery(
      `UPDATE vouchers SET amount = ?, curr_value = COALESCE(curr_value, ?), amount_lc = ?,
        curr_rate = COALESCE(curr_rate, ?), rate2 = COALESCE(rate2, ?),
        cash_account_id = COALESCE(cash_account_id, ?) WHERE id = ?`,
      [amount, amount, sumDebitLc, rate, rate2, cash.id, id]
    );
  } else {
    const party = await resolveAccountByIdOrCode({
      id: v.partyAccountId,
      code: v.partyCode,
      label: 'Party',
    });
    let cash2: { id: string; code: string } | null = null;
    if (amount2 > 0 || v.cashAccount2Id || v.cashAccount2Code) {
      if (!(v.cashAccount2Id || v.cashAccount2Code)) {
        throw Object.assign(new Error('Second financial account required when amount2 > 0'), {
          status: 400,
        });
      }
      cash2 = await resolveAccountByIdOrCode({
        id: v.cashAccount2Id,
        code: v.cashAccount2Code,
        label: 'Cash/contra 2',
      });
      if (amount2 <= 0) {
        throw Object.assign(new Error('amount2 must be > 0 when second financial account is set'), {
          status: 400,
        });
      }
    }

    // Party account currency (Minerva SUB.SCURRID) vs voucher doc currency.
    const partyCurr = await executeQuerySingle<{
      currency_id: string | null;
      currency_code: string | null;
      exchange_rate: number | null;
    }>(
      `SELECT a.currency_id, c.code AS currency_code, c.exchange_rate
       FROM accounts a
       LEFT JOIN currencies c ON c.id = a.currency_id
       WHERE a.id = ? LIMIT 1`,
      [party.id]
    );
    const docCode = (v.currencyCode || '').toUpperCase() || null;
    const partyCode = (partyCurr?.currency_code || '').toUpperCase() || null;
    const partyExRate =
      partyCurr?.exchange_rate != null && Number(partyCurr.exchange_rate) > 0
        ? Number(partyCurr.exchange_rate)
        : 1;

    let finFc1: number;
    if (v.amountFin != null && n(v.amountFin) > 0) {
      finFc1 = round4(n(v.amountFin));
    } else if (amount2 > 0) {
      finFc1 = round4(amount - amount2);
    } else {
      finFc1 = amount;
    }
    if (finFc1 <= 0) {
      throw Object.assign(new Error('Financial amount (STOTAL1) must be > 0'), { status: 400 });
    }
    const finFc2 = amount2;
    const partyFc = partyFcFromMinervaRules({
      amount,
      docCode,
      partyCode,
      currRate: rate,
      rate2,
      partyExchangeRate: partyExRate,
    });
    const partyLc = amountLc;
    const finLc1 = round4(finFc1 * rate);
    const finLc2 = round4(finFc2 * rate);

    await executeQuery(
      `UPDATE vouchers SET amount = ?, curr_value = COALESCE(curr_value, ?), amount_lc = ?,
        curr_rate = COALESCE(curr_rate, ?), rate2 = COALESCE(rate2, ?) WHERE id = ?`,
      [amount, amount, amountLc, rate, rate2, id]
    );

    if (meta.partyDebit) {
      journalLines.push({
        accountId: party.id,
        accountCode: party.code,
        debit: partyFc,
        credit: 0,
        debitLc: partyLc,
        creditLc: 0,
      });
      journalLines.push({
        accountId: cash.id,
        accountCode: cash.code,
        debit: 0,
        credit: finFc1,
        debitLc: 0,
        creditLc: finLc1,
      });
      if (cash2 && finFc2 > 0) {
        journalLines.push({
          accountId: cash2.id,
          accountCode: cash2.code,
          debit: 0,
          credit: finFc2,
          debitLc: 0,
          creditLc: finLc2,
        });
      }
    } else {
      journalLines.push({
        accountId: cash.id,
        accountCode: cash.code,
        debit: finFc1,
        credit: 0,
        debitLc: finLc1,
        creditLc: 0,
      });
      if (cash2 && finFc2 > 0) {
        journalLines.push({
          accountId: cash2.id,
          accountCode: cash2.code,
          debit: finFc2,
          credit: 0,
          debitLc: finLc2,
          creditLc: 0,
        });
      }
      journalLines.push({
        accountId: party.id,
        accountCode: party.code,
        debit: 0,
        credit: partyFc,
        debitLc: 0,
        creditLc: partyLc,
      });
    }
  }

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
    exchangeRate2: rate2,
    postedBy,
    jobId: v.job,
    contactId: v.contact,
    mgroupId,
    transactionType: txnType,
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
