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

export async function listCurrencies() {
  const rows = await executeQuery(`SELECT * FROM currencies ORDER BY is_base DESC, code ASC`);
  return rows.map(map);
}

export async function createCurrency(data: {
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
}) {
  const id = uuidv4();
  if (data.isBase) {
    await executeQuery(`UPDATE currencies SET is_base = FALSE`);
  }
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
      data.exchangeRate ?? 1,
      data.secondaryRate ?? null,
      data.sourceCode || null,
      data.notes || null,
    ]
  );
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
  }>
) {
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
  const row = await executeQuerySingle(`SELECT * FROM currencies WHERE id = ?`, [id]);
  if (!row) throw new Error('Currency not found');
  return map(row);
}

export async function deleteCurrency(id: string) {
  await executeQuery(`DELETE FROM currencies WHERE id = ?`, [id]);
}
