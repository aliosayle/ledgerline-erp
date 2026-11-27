import { executeQuery } from '../database/connection';

const KINDS = ['jobs', 'contacts', 'departments', 'transaction_types'] as const;
export type LookupKind = (typeof KINDS)[number];

const COL: Record<LookupKind, string> = {
  jobs: 'job',
  contacts: 'contact',
  departments: 'department',
  transaction_types: 'transaction_type',
};

function isKind(v: string): v is LookupKind {
  return (KINDS as readonly string[]).includes(v);
}

/**
 * Distinct values already stored on ATLAS documents.
 * Minerva JOB/CONTACT/MGROUP master CSVs are not in the ETL dump — no fake hardcodes.
 */
export async function listLookupValues(kind: string, q?: string | null) {
  if (!isKind(kind)) {
    throw Object.assign(new Error('Unknown lookup kind'), { status: 400 });
  }

  const col = COL[kind];
  const needle = String(q || '').trim();
  const params: any[] = [];
  const filter = needle ? 'AND t.v LIKE ?' : '';
  if (needle) params.push(`%${needle}%`);

  const parts = [
    `SELECT TRIM(${col}) AS v FROM vouchers WHERE ${col} IS NOT NULL AND TRIM(${col}) <> ''`,
    `SELECT TRIM(${col}) AS v FROM sales_orders WHERE ${col} IS NOT NULL AND TRIM(${col}) <> ''`,
  ];
  if (col === 'contact') {
    parts.push(
      `SELECT TRIM(contact) AS v FROM accounts WHERE contact IS NOT NULL AND TRIM(contact) <> ''`
    );
  }

  const rows = await executeQuery<{ value: string }>(
    `SELECT DISTINCT t.v AS value FROM (${parts.join(' UNION ')}) t
     WHERE t.v IS NOT NULL AND t.v <> '' ${filter}
     ORDER BY t.v ASC
     LIMIT 200`,
    params
  );
  return rows.map((r) => ({ id: r.value, name: r.value }));
}

export { KINDS };
