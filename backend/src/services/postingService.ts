import { executeQuery, executeQuerySingle } from '../database/connection';
import { ensureAccountMovementsTable, docTypeLabel } from './accountMovementService';

export type MovementLineInput = {
  accountId: string;
  accountCode: string;
  debit: number;
  credit: number;
  qty?: number | null;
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
  exchangeRate?: number | null;
  postedBy?: string | null;
  jobId?: string | null;
  contactId?: string | null;
  autoNo?: string | null;
  lines: MovementLineInput[];
};

function round4(x: number) {
  return Math.round(x * 10000) / 10000;
}

export async function resolveAccountByIdOrCode(opts: {
  id?: string | null;
  code?: string | null;
  fallbackCode?: string | null;
  label: string;
}) {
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
  const label =
    input.docTypeLabel || docTypeLabel(input.docType) || `Type ${input.docType}`;
  const who = (input.postedBy || '').slice(0, 100) || null;
  const valueDate = input.valueDate || input.entryDate;

  const maxIds = await executeQuerySingle<{ mj: number | null; mid: number | null }>(
    `SELECT MAX(journal_id) AS mj, MAX(id) AS mid FROM account_movements`
  );
  const journalId = Number(maxIds?.mj || 0) + 1;
  let nextLineId = Number(maxIds?.mid || 0) + 1;

  for (const line of input.lines) {
    const debit = round4(Number(line.debit) || 0);
    const credit = round4(Number(line.credit) || 0);
    await executeQuery(
      `INSERT INTO account_movements (
        id, journal_id, account_id, account_code, entry_date, value_date,
        doc_type, doc_type_label, trans_no, ref_no, note, note2,
        currency_id, currency_code, exchange_rate,
        debit, credit, debit_lc, credit_lc, qty,
        posted_by, job_id, contact_id, salesman_id, mgroup_id,
        is_closing, edited, server_at, auto_no
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        nextLineId++,
        journalId,
        line.accountId,
        line.accountCode,
        input.entryDate,
        valueDate,
        input.docType,
        label,
        input.transNo || null,
        input.refNo || null,
        input.note || null,
        input.note2 || null,
        input.currencyId || null,
        input.currencyCode || null,
        rate,
        debit,
        credit,
        round4(debit * rate),
        round4(credit * rate),
        line.qty != null ? Number(line.qty) : null,
        who,
        input.jobId || null,
        input.contactId || null,
        null,
        null,
        0,
        null,
        new Date(),
        input.autoNo || null,
      ]
    );
  }

  return journalId;
}

export async function applyStockQtyDelta(itemCode: string, deltaQty: number) {
  const code = String(itemCode || '').trim();
  if (!code || !deltaQty) return;
  await executeQuery(
    `UPDATE stock_items
     SET qty = qty + ?,
         free_qty = GREATEST(0, free_qty + ?)
     WHERE item_code = ?`,
    [deltaQty, deltaQty, code]
  );
}
