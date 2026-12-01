import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';
import { toMysqlDate } from '../utils/mysqlDate';

/** camelCase API ↔ snake_case DB (excluding parent/currency resolvers). */
const ACCOUNT_FIELDS: Record<string, string> = {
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
  priceCategory: 'price_category',
  paymentDays: 'payment_days',
  creditLimit: 'credit_limit',
  discountPct: 'discount_pct',
  specialDiscountPct: 'special_discount_pct',
  startDate: 'start_date',
  endDate: 'end_date',
  defaultJob: 'default_job',
  defaultDepartment: 'default_department',
  refNo: 'ref_no',
  link: 'link',
  regNo: 'reg_no',
  attention: 'attention',
  fax: 'fax',
  transactionType: 'transaction_type',
  bankInfo: 'bank_info',
  defaultBank: 'default_bank',
  autoBillingActive: 'auto_billing_active',
  autoBillingJob: 'auto_billing_job',
  autoBillingLines: 'auto_billing_lines',
  autoBillingContact: 'auto_billing_contact',
  autoBillingBox: 'auto_billing_box',
  autoBillingItem: 'auto_billing_item',
  autoBillingStartDate: 'auto_billing_start_date',
  autoBillingBegCounter: 'auto_billing_beg_counter',
  jobObligatory: 'job_obligatory',
  departObligatory: 'depart_obligatory',
  contactObligatory: 'contact_obligatory',
  description: 'description',
  sortOrder: 'sort_order',
};

const BOOL_FIELDS = new Set([
  'isHeader',
  'isActive',
  'autoBillingActive',
  'jobObligatory',
  'departObligatory',
  'contactObligatory',
]);

const NUM_FIELDS = new Set([
  'level',
  'paymentDays',
  'creditLimit',
  'discountPct',
  'specialDiscountPct',
  'autoBillingBegCounter',
  'sortOrder',
]);

/** MySQL DATE columns — never write raw ISO timestamps. */
const DATE_FIELDS = new Set(['startDate', 'endDate', 'autoBillingStartDate']);

function money(v: any): number {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10000) / 10000;
}

function map(row: any) {
  const debit = row.debit != null || row.movement_debit != null
    ? money(row.debit ?? row.movement_debit)
    : undefined;
  const credit = row.credit != null || row.movement_credit != null
    ? money(row.credit ?? row.movement_credit)
    : undefined;
  const balance =
    debit != null && credit != null
      ? money((row.balance ?? row.movement_balance ?? debit - credit) as number)
      : undefined;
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
    priceCategory: row.price_category || null,
    paymentDays: row.payment_days != null ? Number(row.payment_days) : null,
    creditLimit: row.credit_limit != null ? Number(row.credit_limit) : null,
    discountPct: row.discount_pct != null ? Number(row.discount_pct) : null,
    specialDiscountPct:
      row.special_discount_pct != null ? Number(row.special_discount_pct) : null,
    startDate: row.start_date || null,
    endDate: row.end_date || null,
    defaultJob: row.default_job || null,
    defaultDepartment: row.default_department || null,
    refNo: row.ref_no || null,
    link: row.link || null,
    regNo: row.reg_no || null,
    attention: row.attention || null,
    fax: row.fax || null,
    transactionType: row.transaction_type || null,
    bankInfo: row.bank_info || null,
    defaultBank: row.default_bank || null,
    autoBillingActive: Boolean(row.auto_billing_active),
    autoBillingJob: row.auto_billing_job || null,
    autoBillingLines: row.auto_billing_lines || null,
    autoBillingContact: row.auto_billing_contact || null,
    autoBillingBox: row.auto_billing_box || null,
    autoBillingItem: row.auto_billing_item || null,
    autoBillingStartDate: row.auto_billing_start_date || null,
    autoBillingBegCounter:
      row.auto_billing_beg_counter != null ? Number(row.auto_billing_beg_counter) : null,
    jobObligatory: Boolean(row.job_obligatory),
    departObligatory: Boolean(row.depart_obligatory),
    contactObligatory: Boolean(row.contact_obligatory),
    description: row.description,
    sortOrder: row.sort_order,
    ...(debit != null ? { debit } : {}),
    ...(credit != null ? { credit } : {}),
    ...(balance != null ? { balance } : {}),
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

/** Per-account movement totals — one GROUP BY (covering idx_mv_account_dc). */
async function loadMovementTotalsByAccount(): Promise<
  Map<string, { debit: number; credit: number; balance: number }>
> {
  const rows = await executeQuery<{
    account_id: string;
    debit: number;
    credit: number;
  }>(
    `SELECT account_id,
            COALESCE(SUM(debit), 0) AS debit,
            COALESCE(SUM(credit), 0) AS credit
     FROM account_movements
     WHERE account_id IS NOT NULL
     GROUP BY account_id`
  );
  const mapTotals = new Map<string, { debit: number; credit: number; balance: number }>();
  for (const r of rows) {
    const debit = money(r.debit);
    const credit = money(r.credit);
    mapTotals.set(String(r.account_id), {
      debit,
      credit,
      balance: money(debit - credit),
    });
  }
  return mapTotals;
}

export async function listAccounts(opts?: { allowedAccountIds?: Set<string> | null }) {
  const allowed = opts?.allowedAccountIds;
  if (allowed && allowed.size === 0) return [];

  const scopeParams: string[] = [];
  let scopeSql = '';
  if (allowed) {
    const ids = [...allowed];
    scopeSql = ` WHERE a.id IN (${ids.map(() => '?').join(',')}) `;
    scopeParams.push(...ids);
  }

  // Parallel: CoA rows + one aggregate pass over movements (no N+1).
  const [rows, totals] = await Promise.all([
    executeQuery(`${SELECT_ACCOUNT}${scopeSql} ORDER BY a.code ASC`, scopeParams),
    loadMovementTotalsByAccount(),
  ]);
  return rows.map((row: any) => {
    const t = totals.get(String(row.id));
    return map({
      ...row,
      debit: t?.debit ?? 0,
      credit: t?.credit ?? 0,
      balance: t?.balance ?? 0,
    });
  });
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
  /** Party/line pickers: exclude Header flag and parents with children. */
  postableOnly?: boolean;
  /**
   * Active-only filter. Defaults to true when postableOnly (same rule as posting).
   * Parent CoA pickers pass activeOnly:false to still show inactive parents.
   */
  activeOnly?: boolean;
  /** null = all; empty Set = nothing; Set = allowlist. */
  allowedAccountIds?: Set<string> | null;
}) {
  const allowed = opts.allowedAccountIds;
  if (allowed && allowed.size === 0) return [];

  const limit = Math.min(Math.max(Number(opts.limit) || 40, 1), 100);
  const q = (opts.q || '').trim();
  const excludeId = opts.excludeId || null;
  const postableOnly = Boolean(opts.postableOnly);
  const activeOnly =
    opts.activeOnly !== undefined ? Boolean(opts.activeOnly) : postableOnly;
  const esc = q.replace(/[%_\\]/g, '\\$&');
  const params: any[] = [];
  const where: string[] = [];

  if (excludeId) {
    where.push('a.id <> ?');
    params.push(excludeId);
  }

  if (allowed) {
    const ids = [...allowed];
    where.push(`a.id IN (${ids.map(() => '?').join(',')})`);
    params.push(...ids);
  }

  if (activeOnly) {
    where.push('a.is_active = 1');
  }

  if (postableOnly) {
    where.push('a.is_header = 0');
    where.push('NOT EXISTS (SELECT 1 FROM accounts ch WHERE ch.parent_id = a.id)');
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

  // No query: return a fast top slice. Headers first unless postable-only.
  params.push(limit);
  const order = postableOnly
    ? 'LENGTH(a.code) ASC, a.code ASC'
    : 'a.is_header DESC, LENGTH(a.code) ASC, a.code ASC';
  const rows = await executeQuery(
    `${SELECT_ACCOUNT}
     ${whereSql}
     ORDER BY ${order}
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

function normalizeValue(key: string, value: any) {
  if (value === undefined) return undefined;
  if (value === '' || value === null) {
    if (BOOL_FIELDS.has(key)) return false;
    return null;
  }
  if (DATE_FIELDS.has(key)) return toMysqlDate(value);
  if (BOOL_FIELDS.has(key)) return Boolean(value);
  if (NUM_FIELDS.has(key)) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return value;
}

type AccountWrite = {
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
  priceCategory?: string | null;
  paymentDays?: number | null;
  creditLimit?: number | null;
  discountPct?: number | null;
  specialDiscountPct?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  defaultJob?: string | null;
  defaultDepartment?: string | null;
  refNo?: string | null;
  link?: string | null;
  regNo?: string | null;
  attention?: string | null;
  fax?: string | null;
  transactionType?: string | null;
  bankInfo?: string | null;
  defaultBank?: string | null;
  autoBillingActive?: boolean;
  autoBillingJob?: string | null;
  autoBillingLines?: string | null;
  autoBillingContact?: string | null;
  autoBillingBox?: string | null;
  autoBillingItem?: string | null;
  autoBillingStartDate?: string | null;
  autoBillingBegCounter?: number | null;
  jobObligatory?: boolean;
  departObligatory?: boolean;
  contactObligatory?: boolean;
  description?: string;
  sortOrder?: number;
};

export async function createAccount(data: AccountWrite) {
  const id = uuidv4();
  const parent_id = await resolveParentId(data.parentId, data.parentCode);
  const currency_id = await resolveCurrencyId(data.currencyId, data.currencyCode);

  const extraKeys = Object.keys(ACCOUNT_FIELDS).filter((k) => k !== 'code' && k !== 'name');
  const extraCols = extraKeys.map((k) => ACCOUNT_FIELDS[k]);
  const allCols = ['id', 'code', 'name', 'parent_id', 'currency_id', ...extraCols];
  const values: any[] = [
    id,
    data.code,
    data.name,
    parent_id,
    currency_id,
    ...extraKeys.map((k) => {
      const raw = (data as any)[k];
      if (raw === undefined) {
        if (BOOL_FIELDS.has(k)) return k === 'isActive' ? true : false;
        if (k === 'level') return 1;
        if (k === 'sortOrder') return 0;
        return null;
      }
      return normalizeValue(k, raw);
    }),
  ];

  await executeQuery(
    `INSERT INTO accounts (${allCols.join(', ')})
     VALUES (${allCols.map(() => '?').join(', ')})`,
    values
  );
  const rows = await executeQuery(`${SELECT_ACCOUNT} WHERE a.id = ?`, [id]);
  return map(rows[0]);
}

export async function updateAccount(id: string, data: Partial<AccountWrite>) {
  const fields: string[] = [];
  const params: any[] = [];
  for (const [k, col] of Object.entries(ACCOUNT_FIELDS)) {
    if ((data as any)[k] !== undefined) {
      fields.push(`${col} = ?`);
      params.push(normalizeValue(k, (data as any)[k]));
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

/** Soft-deactivate: persists is_active=0 so pickers/posting reject it. */
export async function setAccountActive(id: string, isActive: boolean) {
  const existing = await getAccountById(id);
  if (!existing) {
    throw Object.assign(new Error('Account not found'), { status: 404 });
  }
  if (Boolean(existing.isActive) === Boolean(isActive)) {
    return existing;
  }
  return updateAccount(id, { isActive: Boolean(isActive) });
}
