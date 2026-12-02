import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';

function map(row: any) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    symbol: row.symbol,
    decimalPlaces: row.decimal_places,
    isBase: Boolean(row.is_base),
    isActive: Boolean(row.is_active),
    exchangeRate: Number(row.exchange_rate),
    secondaryRate: row.secondary_rate != null ? Number(row.secondary_rate) : null,
    sourceCode: row.source_code || null,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapHistory(row: any) {
  return {
    id: row.id,
    currencyId: row.currency_id,
    oldRate: row.old_rate != null ? Number(row.old_rate) : null,
    newRate: Number(row.new_rate),
    oldSecondaryRate: row.old_secondary_rate != null ? Number(row.old_secondary_rate) : null,
    newSecondaryRate: row.new_secondary_rate != null ? Number(row.new_secondary_rate) : null,
    changedAt: row.changed_at,
    changedByUserId: row.changed_by_user_id || null,
    changedByUsername: row.changed_by_username || null,
    note: row.note || null,
  };
}

export type RateChangeActor = {
  userId?: string | null;
  username?: string | null;
};

let historyEnsured = false;

export async function ensureCurrencyRateHistoryTable(): Promise<void> {
  if (historyEnsured) return;
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS currency_rate_history (
      id VARCHAR(36) PRIMARY KEY,
      currency_id VARCHAR(36) NOT NULL,
      old_rate DECIMAL(18, 8) NULL,
      new_rate DECIMAL(18, 8) NOT NULL,
      old_secondary_rate DECIMAL(18, 8) NULL,
      new_secondary_rate DECIMAL(18, 8) NULL,
      changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      changed_by_user_id VARCHAR(36) NULL,
      changed_by_username VARCHAR(100) NULL,
      note VARCHAR(500) NULL,
      INDEX idx_crh_currency_changed (currency_id, changed_at, id),
      INDEX idx_crh_changed_at (changed_at),
      CONSTRAINT fk_crh_currency
        FOREIGN KEY (currency_id) REFERENCES currencies(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  const countRow = await executeQuerySingle<{ n: number }>(
    `SELECT COUNT(*) AS n FROM currency_rate_history`
  );
  if (!countRow || Number(countRow.n) === 0) {
    const currencies = await executeQuery(
      `SELECT id, exchange_rate, secondary_rate, created_at, updated_at FROM currencies`
    );
    for (const c of currencies as any[]) {
      await insertRateHistory({
        currencyId: c.id,
        oldRate: null,
        newRate: Number(c.exchange_rate),
        oldSecondaryRate: null,
        newSecondaryRate: c.secondary_rate != null ? Number(c.secondary_rate) : null,
        changedAt: c.updated_at || c.created_at || undefined,
        note: 'Initial rate (seeded)',
      });
    }
  }

  historyEnsured = true;
}

async function insertRateHistory(opts: {
  currencyId: string;
  oldRate: number | null;
  newRate: number;
  oldSecondaryRate?: number | null;
  newSecondaryRate?: number | null;
  changedAt?: Date | string;
  actor?: RateChangeActor;
  note?: string | null;
}) {
  const id = uuidv4();
  await executeQuery(
    `INSERT INTO currency_rate_history
      (id, currency_id, old_rate, new_rate, old_secondary_rate, new_secondary_rate,
       changed_at, changed_by_user_id, changed_by_username, note)
     VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), ?, ?, ?)`,
    [
      id,
      opts.currencyId,
      opts.oldRate,
      opts.newRate,
      opts.oldSecondaryRate ?? null,
      opts.newSecondaryRate ?? null,
      opts.changedAt ?? null,
      opts.actor?.userId || null,
      opts.actor?.username || null,
      opts.note ?? null,
    ]
  );
  return id;
}

function ratesDiffer(a: number | null | undefined, b: number | null | undefined): boolean {
  if (a == null && b == null) return false;
  if (a == null || b == null) return true;
  return Number(a) !== Number(b);
}

export async function listCurrencies() {
  await ensureCurrencyRateHistoryTable();
  const rows = await executeQuery(`SELECT * FROM currencies ORDER BY is_base DESC, code ASC`);
  return rows.map(map);
}

export async function listCurrencyRateHistory(currencyId: string) {
  await ensureCurrencyRateHistoryTable();
  const currency = await executeQuerySingle(`SELECT id FROM currencies WHERE id = ?`, [currencyId]);
  if (!currency) throw new Error('Currency not found');
  const rows = await executeQuery(
    `SELECT * FROM currency_rate_history
     WHERE currency_id = ?
     ORDER BY changed_at DESC, id DESC`,
    [currencyId]
  );
  return rows.map(mapHistory);
}

export async function createCurrency(
  data: {
    code: string;
    name: string;
    symbol?: string;
    decimalPlaces?: number;
    isBase?: boolean;
    isActive?: boolean;
    exchangeRate?: number;
    secondaryRate?: number | null;
    sourceCode?: string | null;
    notes?: string;
  },
  actor?: RateChangeActor
) {
  await ensureCurrencyRateHistoryTable();
  const id = uuidv4();
  if (data.isBase) {
    await executeQuery(`UPDATE currencies SET is_base = FALSE`);
  }
  const exchangeRate = data.exchangeRate ?? 1;
  const secondaryRate = data.secondaryRate ?? null;
  await executeQuery(
    `INSERT INTO currencies
      (id, code, name, symbol, decimal_places, is_base, is_active, exchange_rate, secondary_rate, source_code, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      data.code.toUpperCase(),
      data.name,
      data.symbol || null,
      data.decimalPlaces ?? 2,
      data.isBase ?? false,
      data.isActive ?? true,
      exchangeRate,
      secondaryRate,
      data.sourceCode || null,
      data.notes || null,
    ]
  );
  await insertRateHistory({
    currencyId: id,
    oldRate: null,
    newRate: Number(exchangeRate),
    oldSecondaryRate: null,
    newSecondaryRate: secondaryRate != null ? Number(secondaryRate) : null,
    actor,
    note: 'Created',
  });
  const row = await executeQuerySingle(`SELECT * FROM currencies WHERE id = ?`, [id]);
  return map(row);
}

export async function updateCurrency(
  id: string,
  data: Partial<{
    code: string;
    name: string;
    symbol: string;
    decimalPlaces: number;
    isBase: boolean;
    isActive: boolean;
    exchangeRate: number;
    secondaryRate: number | null;
    sourceCode: string | null;
    notes: string;
  }>,
  actor?: RateChangeActor
) {
  await ensureCurrencyRateHistoryTable();
  const before = await executeQuerySingle(`SELECT * FROM currencies WHERE id = ?`, [id]);
  if (!before) throw new Error('Currency not found');

  if (data.isBase) {
    await executeQuery(`UPDATE currencies SET is_base = FALSE`);
  }
  const fields: string[] = [];
  const params: any[] = [];
  const mapField: Record<string, string> = {
    code: 'code',
    name: 'name',
    symbol: 'symbol',
    decimalPlaces: 'decimal_places',
    isBase: 'is_base',
    isActive: 'is_active',
    exchangeRate: 'exchange_rate',
    secondaryRate: 'secondary_rate',
    sourceCode: 'source_code',
    notes: 'notes',
  };
  for (const [k, col] of Object.entries(mapField)) {
    if ((data as any)[k] !== undefined) {
      fields.push(`${col} = ?`);
      let val = (data as any)[k];
      if (k === 'code' && typeof val === 'string') val = val.toUpperCase();
      params.push(val);
    }
  }
  if (fields.length) {
    params.push(id);
    await executeQuery(`UPDATE currencies SET ${fields.join(', ')} WHERE id = ?`, params);
  }

  const after = await executeQuerySingle(`SELECT * FROM currencies WHERE id = ?`, [id]);
  if (!after) throw new Error('Currency not found');

  const oldRate = Number(before.exchange_rate);
  const newRate = Number(after.exchange_rate);
  const oldSecondary =
    before.secondary_rate != null ? Number(before.secondary_rate) : null;
  const newSecondary =
    after.secondary_rate != null ? Number(after.secondary_rate) : null;

  if (ratesDiffer(oldRate, newRate) || ratesDiffer(oldSecondary, newSecondary)) {
    await insertRateHistory({
      currencyId: id,
      oldRate,
      newRate,
      oldSecondaryRate: oldSecondary,
      newSecondaryRate: newSecondary,
      actor,
    });
  }

  return map(after);
}

export async function deleteCurrency(id: string) {
  await ensureCurrencyRateHistoryTable();
  await executeQuery(`DELETE FROM currencies WHERE id = ?`, [id]);
}
