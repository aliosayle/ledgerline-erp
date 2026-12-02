import { executeQuery, executeQuerySingle } from '../database/connection';
import { ensureAccountMovementsTable, docTypeLabel } from './accountMovementService';

export type MovementLineInput = {
  accountId: string;
  accountCode: string;
  debit: number;
  credit: number;
  /** Explicit LC override (Minerva dual-currency: party LC = AMOUNT×CURRVAL, not FC×rate). */
  debitLc?: number | null;
  creditLc?: number | null;
  /** Minerva DEBIT2 / CREDIT2 (secondary currency amounts). */
  debit2?: number | null;
  credit2?: number | null;
  qty?: number | null;
  /** Per-line overrides (Journal Entry grid). Fall back to journal header when omitted. */
  currencyId?: string | null;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  exchangeRate2?: number | null;
  jobId?: string | null;
  contactId?: string | null;
  mgroupId?: string | null;
  valueDate?: string | null;
  note?: string | null;
  refNo?: string | null;
};

export type PostJournalInput = {
  docType: number;
  docTypeLabel?: string | null;
  transNo?: string | null;
  refNo?: string | null;
  note?: string | null;
  note2?: string | null;
  entryDate: string;
  valueDate?: string | null;
  currencyId?: string | null;
  currencyCode?: string | null;
  /** Minerva CURRVAL — primary rate stored on movement lines. */
  exchangeRate?: number | null;
  /** Minerva CURRVALLC / Rate 2 — secondary rate on movement lines. */
  exchangeRate2?: number | null;
  postedBy?: string | null;
  jobId?: string | null;
  contactId?: string | null;
  salesmanId?: string | null;
  /** Minerva MGROUPID (department). */
  mgroupId?: string | null;
  /** Minerva YESNO / transaction scope (ALL / NOM / SC). */
  transactionType?: string | null;
  autoNo?: string | null;
  lines: MovementLineInput[];
};

function round4(x: number) {
  return Math.round(x * 10000) / 10000;
}

type AccountRow = {
  id: string;
  code: string;
  name: string;
  is_header: number | boolean;
  is_active: number | boolean;
  has_children: number | boolean;
};

const ACCOUNT_POSTABLE_SELECT = `
  SELECT id, code, name, is_header, is_active,
         EXISTS (SELECT 1 FROM accounts c WHERE c.parent_id = accounts.id) AS has_children
  FROM accounts
`;

/** Main/header = CoA Header flag OR any child accounts (non-postable group). */
export function isMainAccount(row: {
  isHeader?: boolean;
  is_header?: number | boolean;
  hasChildren?: boolean;
  has_children?: number | boolean;
}) {
  return (
    Boolean(row.isHeader ?? row.is_header) || Boolean(row.hasChildren ?? row.has_children)
  );
}

function mainAccountError(label: string, code: string, name: string) {
  return Object.assign(
    new Error(
      `${label} account ${code} (${name}) is a main/header account and cannot be used on transactions`
    ),
    { status: 400, code: 'MAIN_ACCOUNT' }
  );
}

function inactiveAccountError(label: string, code: string, name: string) {
  return Object.assign(
    new Error(
      `${label} account ${code} (${name}) is inactive and cannot be used on transactions`
    ),
    { status: 400, code: 'INACTIVE_ACCOUNT' }
  );
}

/** Reject header/parent or inactive accounts used as party or journal lines. */
export async function assertPostableAccount(opts: {
  id?: string | null;
  code?: string | null;
  label: string;
}) {
  let row: AccountRow | null = null;
  if (opts.id) {
    row = await executeQuerySingle<AccountRow>(
      `${ACCOUNT_POSTABLE_SELECT} WHERE id = ? LIMIT 1`,
      [opts.id]
    );
  }
  if (!row) {
    const code = String(opts.code || '').trim();
    if (code) {
      row = await executeQuerySingle<AccountRow>(
        `${ACCOUNT_POSTABLE_SELECT} WHERE code = ? LIMIT 1`,
        [code]
      );
    }
  }
  if (!row) {
    throw Object.assign(new Error(`${opts.label} account not found`), { status: 400 });
  }
  if (!row.is_active) {
    throw inactiveAccountError(opts.label, row.code, row.name);
  }
  if (isMainAccount(row)) {
    throw mainAccountError(opts.label, row.code, row.name);
  }
  return { id: row.id, code: row.code, name: row.name };
}

export async function resolveAccountByIdOrCode(opts: {
  id?: string | null;
  code?: string | null;
  fallbackCode?: string | null;
  label: string;
  /** Default true — main/header accounts cannot be used on transactions. */
  requirePostable?: boolean;
}) {
  const requirePostable = opts.requirePostable !== false;
  if (requirePostable) {
    const code = String(opts.code || opts.fallbackCode || '').trim() || null;
    if (opts.id || code) {
      return assertPostableAccount({ id: opts.id, code, label: opts.label });
    }
    throw Object.assign(new Error(`${opts.label} account required`), { status: 400 });
  }

  if (opts.id) {
    const byId = await executeQuerySingle<{ id: string; code: string; name: string }>(
      `SELECT id, code, name FROM accounts WHERE id = ? LIMIT 1`,
      [opts.id]
    );
    if (byId) return byId;
  }
  const code = String(opts.code || opts.fallbackCode || '').trim();
  if (!code) {
    throw Object.assign(new Error(`${opts.label} account required`), { status: 400 });
  }
  const byCode = await executeQuerySingle<{ id: string; code: string; name: string }>(
    `SELECT id, code, name FROM accounts WHERE code = ? LIMIT 1`,
    [code]
  );
  if (!byCode) {
    throw Object.assign(new Error(`${opts.label} account ${code} not found`), { status: 400 });
  }
  return byCode;
}

/** Insert a balanced (or intentional) journal into account_movements. Returns journal_id. */
export async function postJournal(input: PostJournalInput): Promise<number> {
  await ensureAccountMovementsTable();
  if (!input.lines.length) {
    throw Object.assign(new Error('Journal has no lines'), { status: 400 });
  }

  const rate =
    input.exchangeRate != null && Number(input.exchangeRate) > 0 ? Number(input.exchangeRate) : 1;
  const rate2 =
    input.exchangeRate2 != null && Number(input.exchangeRate2) > 0
      ? Number(input.exchangeRate2)
      : rate;
  const label =
    input.docTypeLabel || docTypeLabel(input.docType) || `Type ${input.docType}`;
  const who = (input.postedBy || '').slice(0, 100) || null;
  const valueDate = input.valueDate || input.entryDate;
  const txnType = (input.transactionType || '').trim() || null;
  const mgroup = (input.mgroupId || '').trim() || null;
  const salesman = (input.salesmanId || '').trim() || null;

  const maxIds = await executeQuerySingle<{ mj: number | null; mid: number | null }>(
    `SELECT MAX(journal_id) AS mj, MAX(id) AS mid FROM account_movements`
  );
  const journalId = Number(maxIds?.mj || 0) + 1;
  let nextLineId = Number(maxIds?.mid || 0) + 1;

  for (const line of input.lines) {
    await assertPostableAccount({
      id: line.accountId,
      code: line.accountCode,
      label: 'Journal line',
    });
    const debit = round4(Number(line.debit) || 0);
    const credit = round4(Number(line.credit) || 0);
    const lineRate =
      line.exchangeRate != null && Number(line.exchangeRate) > 0
        ? Number(line.exchangeRate)
        : rate;
    const lineRate2 =
      line.exchangeRate2 != null && Number(line.exchangeRate2) > 0
        ? Number(line.exchangeRate2)
        : rate2;
    const debitLc =
      line.debitLc != null && Number.isFinite(Number(line.debitLc))
        ? round4(Number(line.debitLc))
        : round4(debit * lineRate);
    const creditLc =
      line.creditLc != null && Number.isFinite(Number(line.creditLc))
        ? round4(Number(line.creditLc))
        : round4(credit * lineRate);
    const debit2 =
      line.debit2 != null && Number.isFinite(Number(line.debit2))
        ? round4(Number(line.debit2))
        : null;
    const credit2 =
      line.credit2 != null && Number.isFinite(Number(line.credit2))
        ? round4(Number(line.credit2))
        : null;
    const lineValueDate = line.valueDate || valueDate;
    await executeQuery(
      `INSERT INTO account_movements (
        id, journal_id, account_id, account_code, entry_date, value_date,
        doc_type, doc_type_label, trans_no, ref_no, note, note2,
        currency_id, currency_code, exchange_rate, exchange_rate2,
        debit, credit, debit_lc, credit_lc, debit2, credit2, qty,
        posted_by, job_id, contact_id, salesman_id, mgroup_id, transaction_type,
        is_closing, edited, server_at, auto_no
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        nextLineId++,
        journalId,
        line.accountId,
        line.accountCode,
        input.entryDate,
        lineValueDate,
        input.docType,
        label,
        input.transNo || null,
        line.refNo != null ? line.refNo || null : input.refNo || null,
        line.note != null ? line.note || null : input.note || null,
        input.note2 || null,
        line.currencyId || input.currencyId || null,
        line.currencyCode || input.currencyCode || null,
        lineRate,
        lineRate2,
        debit,
        credit,
        debitLc,
        creditLc,
        debit2,
        credit2,
        line.qty != null ? Number(line.qty) : null,
        who,
        line.jobId || input.jobId || null,
        line.contactId || input.contactId || null,
        salesman,
        line.mgroupId || mgroup,
        txnType,
        0,
        null,
        new Date(),
        input.autoNo || null,
      ]
    );
  }

  return journalId;
}

/** @deprecated Prefer applyStockLedger — kept for callers; enforces Free = qty − reserve. */
export async function applyStockQtyDelta(itemCode: string, deltaQty: number) {
  const { applyStockLedger } = await import('./stockLedgerService');
  await applyStockLedger({
    itemCode,
    qtyDelta: deltaQty,
    docFamily: 'stock',
    docType: 'legacy_qty_delta',
  });
}
