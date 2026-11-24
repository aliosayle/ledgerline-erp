import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';

function map(row: any) {
  return {
    // `id` is required for authenticated mutations; never shown in grids/exports.
    id: row.id,
    code: row.code,
    name: row.name,
    parentId: row.parent_id,
    parentCode: row.parent_code || null,
    parentName: row.parent_name || null,
    currencyId: row.currency_id,
    currencyCode: row.currency_code || null,
    level: Number(row.level ?? 1),
    isHeader: Boolean(row.is_header),
    isActive: Boolean(row.is_active),
    controlType: row.control_type || null,
    contact: row.contact || null,
    phone: row.phone || null,
    email: row.email || null,
    address: row.address || null,
    category: row.category || null,
    description: row.description,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Picker/search payload — minimal fields only. */
function mapPicker(row: any) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    isHeader: Boolean(row.is_header),
  };
}

const SELECT_ACCOUNT = `
  SELECT a.*,
         c.code AS currency_code,
         p.code AS parent_code,
         p.name AS parent_name
  FROM accounts a
  LEFT JOIN currencies c ON c.id = a.currency_id
  LEFT JOIN accounts p ON p.id = a.parent_id
`;

export async function listAccounts() {
  const rows = await executeQuery(
    `${SELECT_ACCOUNT}
     ORDER BY a.code ASC`
  );
  return rows.map(map);
}

export async function getAccountById(id: string) {
  const rows = await executeQuery(`${SELECT_ACCOUNT} WHERE a.id = ? LIMIT 1`, [id]);
  return rows[0] ? map(rows[0]) : null;
}

/** Lightweight server search for parent pickers — never returns the full CoA. */
export async function searchAccounts(opts: {
  q?: string;
  limit?: number;
  excludeId?: string | null;
}) {
  const limit = Math.min(Math.max(Number(opts.limit) || 40, 1), 100);
  const q = (opts.q || '').trim();
  const excludeId = opts.excludeId || null;
  const esc = q.replace(/[%_\\]/g, '\\$&');
  const params: any[] = [];
  const where: string[] = [];

  if (excludeId) {
    where.push('a.id <> ?');
    params.push(excludeId);
  }

  if (q) {
    where.push('(a.code LIKE ? OR a.name LIKE ?)');
    params.push(`${esc}%`, `%${esc}%`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  // Prefer exact / prefix code matches when searching
  if (q) {
    params.push(q, `${esc}%`, limit);
    const rows = await executeQuery(
      `${SELECT_ACCOUNT}
       ${whereSql}
       ORDER BY
         CASE WHEN a.code = ? THEN 0 WHEN a.code LIKE ? THEN 1 ELSE 2 END,
         LENGTH(a.code),
         a.code ASC
       LIMIT ?`,
      params
    );
    return rows.map(mapPicker);
  }

  // No query: return a fast top slice (headers first, then short codes) for open/focus.
  params.push(limit);
  const rows = await executeQuery(
    `${SELECT_ACCOUNT}
     ${whereSql}
     ORDER BY a.is_header DESC, LENGTH(a.code) ASC, a.code ASC
     LIMIT ?`,
    params
  );
  return rows.map(mapPicker);
}

async function resolveParentId(
  parentId?: string | null,
  parentCode?: string | null
): Promise<string | null> {
  if (parentId) return parentId;
  const code = (parentCode || '').trim();
  if (!code) return null;
  const row = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM accounts WHERE code = ? LIMIT 1`,
    [code]
  );
  return row?.id || null;
}

async function resolveCurrencyId(
  currencyId?: string | null,
  currencyCode?: string | null
): Promise<string | null> {
  if (currencyId) return currencyId;
  const code = (currencyCode || '').trim();
  if (!code) return null;
  const row = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM currencies WHERE code = ? LIMIT 1`,
    [code]
  );
  return row?.id || null;
}

export async function createAccount(data: {
  code: string;
  name: string;
  parentId?: string | null;
  parentCode?: string | null;
  currencyId?: string | null;
  currencyCode?: string | null;
  level?: number;
  isHeader?: boolean;
  isActive?: boolean;
  controlType?: string | null;
  contact?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  category?: string | null;
  description?: string;
  sortOrder?: number;
}) {
  const id = uuidv4();
  const parent_id = await resolveParentId(data.parentId, data.parentCode);
  const currency_id = await resolveCurrencyId(data.currencyId, data.currencyCode);
  await executeQuery(
    `INSERT INTO accounts
      (id, code, name, parent_id, currency_id, level, is_header, is_active,
       control_type, contact, phone, email, address, category, description, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      data.code,
      data.name,
      parent_id,
      currency_id,
      data.level ?? 1,
      data.isHeader ?? false,
      data.isActive ?? true,
      data.controlType || null,
      data.contact || null,
      data.phone || null,
      data.email || null,
      data.address || null,
      data.category || null,
      data.description || null,
      data.sortOrder ?? 0,
    ]
  );
  const rows = await executeQuery(`${SELECT_ACCOUNT} WHERE a.id = ?`, [id]);
  return map(rows[0]);
}

export async function updateAccount(
  id: string,
  data: Partial<{
    code: string;
    name: string;
    parentId: string | null;
    parentCode: string | null;
    currencyId: string | null;
    currencyCode: string | null;
    level: number;
    isHeader: boolean;
    isActive: boolean;
    controlType: string | null;
    contact: string | null;
    phone: string | null;
    email: string | null;
    address: string | null;
    category: string | null;
    description: string;
    sortOrder: number;
  }>
) {
  const fields: string[] = [];
  const params: any[] = [];
  const mapField: Record<string, string> = {
    code: 'code',
    name: 'name',
    level: 'level',
    isHeader: 'is_header',
    isActive: 'is_active',
    controlType: 'control_type',
    contact: 'contact',
    phone: 'phone',
    email: 'email',
    address: 'address',
    category: 'category',
    description: 'description',
    sortOrder: 'sort_order',
  };
  for (const [k, col] of Object.entries(mapField)) {
    if ((data as any)[k] !== undefined) {
      fields.push(`${col} = ?`);
      params.push((data as any)[k]);
    }
  }
  if (data.parentId !== undefined || data.parentCode !== undefined) {
    fields.push('parent_id = ?');
    params.push(await resolveParentId(data.parentId, data.parentCode));
  }
  if (data.currencyId !== undefined || data.currencyCode !== undefined) {
    fields.push('currency_id = ?');
    params.push(await resolveCurrencyId(data.currencyId, data.currencyCode));
  }
  if (fields.length) {
    params.push(id);
    await executeQuery(`UPDATE accounts SET ${fields.join(', ')} WHERE id = ?`, params);
  }
  const rows = await executeQuery(`${SELECT_ACCOUNT} WHERE a.id = ?`, [id]);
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
