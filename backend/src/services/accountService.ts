import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';

function map(row: any) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    accountType: row.account_type,
    parentId: row.parent_id,
    currencyId: row.currency_id,
    currencyCode: row.currency_code || null,
    isActive: Boolean(row.is_active),
    description: row.description,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listAccounts() {
  const rows = await executeQuery(
    `SELECT a.*, c.code AS currency_code
     FROM accounts a
     LEFT JOIN currencies c ON c.id = a.currency_id
     ORDER BY a.sort_order ASC, a.code ASC`
  );
  return rows.map(map);
}

export async function createAccount(data: {
  code: string;
  name: string;
  accountType: string;
  parentId?: string | null;
  currencyId?: string | null;
  isActive?: boolean;
  description?: string;
  sortOrder?: number;
}) {
  const id = uuidv4();
  await executeQuery(
    `INSERT INTO accounts (id, code, name, account_type, parent_id, currency_id, is_active, description, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      data.code,
      data.name,
      data.accountType,
      data.parentId || null,
      data.currencyId || null,
      data.isActive ?? true,
      data.description || null,
      data.sortOrder ?? 0,
    ]
  );
  const rows = await executeQuery(
    `SELECT a.*, c.code AS currency_code FROM accounts a
     LEFT JOIN currencies c ON c.id = a.currency_id WHERE a.id = ?`,
    [id]
  );
  return map(rows[0]);
}

export async function updateAccount(
  id: string,
  data: Partial<{
    code: string;
    name: string;
    accountType: string;
    parentId: string | null;
    currencyId: string | null;
    isActive: boolean;
    description: string;
    sortOrder: number;
  }>
) {
  const fields: string[] = [];
  const params: any[] = [];
  const mapField: Record<string, string> = {
    code: 'code',
    name: 'name',
    accountType: 'account_type',
    parentId: 'parent_id',
    currencyId: 'currency_id',
    isActive: 'is_active',
    description: 'description',
    sortOrder: 'sort_order',
  };
  for (const [k, col] of Object.entries(mapField)) {
    if ((data as any)[k] !== undefined) {
      fields.push(`${col} = ?`);
      params.push((data as any)[k]);
    }
  }
  if (fields.length) {
    params.push(id);
    await executeQuery(`UPDATE accounts SET ${fields.join(', ')} WHERE id = ?`, params);
  }
  const rows = await executeQuery(
    `SELECT a.*, c.code AS currency_code FROM accounts a
     LEFT JOIN currencies c ON c.id = a.currency_id WHERE a.id = ?`,
    [id]
  );
  if (!rows[0]) throw new Error('Account not found');
  return map(rows[0]);
}

export async function deleteAccount(id: string) {
  const children = await executeQuerySingle<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM accounts WHERE parent_id = ?`,
    [id]
  );
  if (children && Number(children.cnt) > 0) {
    throw Object.assign(new Error('Account has child accounts'), { status: 400 });
  }
  await executeQuery(`DELETE FROM accounts WHERE id = ?`, [id]);
}
