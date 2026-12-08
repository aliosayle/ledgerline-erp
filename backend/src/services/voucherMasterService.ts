import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';

export type MasterKind = 'jobs' | 'departments' | 'contacts' | 'transaction_scopes';

const TABLES: Record<MasterKind, string> = {
  jobs: 'jobs',
  departments: 'departments',
  contacts: 'contacts',
  transaction_scopes: 'transaction_scopes',
};

function mapRow(kind: MasterKind, row: any) {
  const base = {
    id: row.id,
    code: row.code || null,
    name: row.name,
    notes: row.notes || null,
    isActive: Boolean(row.is_active),
    sourceId: row.source_id != null ? String(row.source_id) : null,
    sourceSystem: row.source_system || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (kind === 'jobs') {
    return {
      ...base,
      budgetIncome: row.budget_income != null ? Number(row.budget_income) : null,
      budgetExpense: row.budget_expense != null ? Number(row.budget_expense) : null,
      startDate: row.start_date || null,
      endDate: row.end_date || null,
      perc: row.perc != null ? Number(row.perc) : null,
    };
  }
  if (kind === 'departments') {
    return {
      ...base,
      budgetIncome: row.budget_income != null ? Number(row.budget_income) : null,
      budgetExpense: row.budget_expense != null ? Number(row.budget_expense) : null,
      perc: row.perc != null ? Number(row.perc) : null,
      cat1: row.cat1 || null,
      cat2: row.cat2 || null,
      cat3: row.cat3 || null,
    };
  }
  if (kind === 'contacts') {
    return {
      ...base,
      company: row.company || null,
      jobDescr: row.job_descr || null,
      workPhone: row.work_phone || null,
      homePhone: row.home_phone || null,
      cell: row.cell || null,
      email: row.email || null,
      address1: row.address1 || null,
      address2: row.address2 || null,
      fax: row.fax || null,
      poBox: row.po_box || null,
    };
  }
  return base;
}

let ensured = false;

export async function ensureVoucherMastersSchema() {
  if (ensured) return;

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS jobs (
      id CHAR(36) PRIMARY KEY,
      code VARCHAR(64) NULL,
      name VARCHAR(255) NOT NULL,
      notes VARCHAR(500) NULL,
      budget_income DECIMAL(18,4) NULL,
      budget_expense DECIMAL(18,4) NULL,
      start_date DATE NULL,
      end_date DATE NULL,
      perc DECIMAL(18,4) NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      source_id VARCHAR(64) NULL,
      source_system VARCHAR(32) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_jobs_source (source_system, source_id),
      KEY idx_jobs_name (name),
      KEY idx_jobs_active (is_active)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS departments (
      id CHAR(36) PRIMARY KEY,
      code VARCHAR(64) NULL,
      name VARCHAR(255) NOT NULL,
      notes VARCHAR(500) NULL,
      budget_income DECIMAL(18,4) NULL,
      budget_expense DECIMAL(18,4) NULL,
      perc DECIMAL(18,4) NULL,
      cat1 VARCHAR(100) NULL,
      cat2 VARCHAR(100) NULL,
      cat3 VARCHAR(100) NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      source_id VARCHAR(64) NULL,
      source_system VARCHAR(32) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_departments_source (source_system, source_id),
      KEY idx_departments_name (name),
      KEY idx_departments_active (is_active)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS contacts (
      id CHAR(36) PRIMARY KEY,
      code VARCHAR(64) NULL,
      name VARCHAR(255) NOT NULL,
      company VARCHAR(255) NULL,
      job_descr VARCHAR(255) NULL,
      work_phone VARCHAR(64) NULL,
      home_phone VARCHAR(64) NULL,
      cell VARCHAR(64) NULL,
      email VARCHAR(255) NULL,
      address1 VARCHAR(255) NULL,
      address2 VARCHAR(255) NULL,
      fax VARCHAR(64) NULL,
      po_box VARCHAR(64) NULL,
      notes VARCHAR(500) NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      source_id VARCHAR(64) NULL,
      source_system VARCHAR(32) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_contacts_source (source_system, source_id),
      KEY idx_contacts_name (name),
      KEY idx_contacts_active (is_active)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS transaction_scopes (
      id CHAR(36) PRIMARY KEY,
      code VARCHAR(64) NOT NULL,
      name VARCHAR(255) NOT NULL,
      notes VARCHAR(500) NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      source_id VARCHAR(64) NULL,
      source_system VARCHAR(32) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_txn_scopes_code (code),
      KEY idx_txn_scopes_active (is_active)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  // Unique non-null codes for jobs/departments/contacts (MySQL allows multiple NULLs).
  // Empty strings are normalized to NULL so Minerva blanks do not collide.
  for (const [table, indexName] of [
    ['jobs', 'uq_jobs_code'],
    ['departments', 'uq_departments_code'],
    ['contacts', 'uq_contacts_code'],
  ] as const) {
    await executeQuery(
      `UPDATE ${table} SET code = NULL WHERE code IS NOT NULL AND TRIM(code) = ''`
    );
    const hasIdx = await executeQuerySingle<{ ok: number }>(
      `SELECT 1 AS ok FROM information_schema.statistics
       WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?
       LIMIT 1`,
      [table, indexName]
    );
    if (!hasIdx) {
      await executeQuery(`ALTER TABLE ${table} ADD UNIQUE KEY ${indexName} (code)`);
    }
  }

  // Permissions (idempotent)
  for (const [name, description, resource, action] of [
    ['masters:read', 'Read voucher masters', 'masters', 'read'],
    ['masters:write', 'Write voucher masters', 'masters', 'write'],
  ] as const) {
    const existing = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM permissions WHERE name = ?`,
      [name]
    );
    const pid = existing?.id || uuidv4();
    if (!existing) {
      await executeQuery(
        `INSERT INTO permissions (id, name, description, resource, action) VALUES (?, ?, ?, ?, ?)`,
        [pid, name, description, resource, action]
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

function isKind(v: string): v is MasterKind {
  return v in TABLES;
}

/** Empty / whitespace → null so UNIQUE(code) allows many blank Minerva rows. */
function normalizeMasterCode(raw: unknown): string | null {
  if (raw == null) return null;
  const code = String(raw).trim();
  return code ? code : null;
}

async function assertUniqueMasterCode(
  kind: MasterKind,
  code: string | null,
  excludeId?: string | null
) {
  if (!code) return;
  const table = TABLES[kind];
  const row = excludeId
    ? await executeQuerySingle<{ id: string }>(
        `SELECT id FROM ${table} WHERE code = ? AND id <> ? LIMIT 1`,
        [code, excludeId]
      )
    : await executeQuerySingle<{ id: string }>(
        `SELECT id FROM ${table} WHERE code = ? LIMIT 1`,
        [code]
      );
  if (row) {
    throw Object.assign(new Error('Code already exists'), { status: 400 });
  }
}

function rethrowDuplicateCode(err: any): never {
  if (err?.status) throw err;
  const msg = String(err?.sqlMessage || err?.message || '');
  if (err?.code === 'ER_DUP_ENTRY' || err?.errno === 1062) {
    if (/code/i.test(msg) || /uq_.*_code/i.test(msg)) {
      throw Object.assign(new Error('Code already exists'), { status: 400 });
    }
  }
  throw err;
}

export async function listMasters(
  kind: string,
  opts?: { allowedIds?: Set<string> | null }
) {
  if (!isKind(kind)) throw Object.assign(new Error('Unknown master kind'), { status: 400 });
  await ensureVoucherMastersSchema();
  const table = TABLES[kind];
  const allowedIds = opts?.allowedIds;
  if (allowedIds !== undefined && allowedIds !== null) {
    if (!allowedIds.size) return [];
    const ids = [...allowedIds];
    const rows = await executeQuery(
      `SELECT * FROM ${table} WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY name ASC`,
      ids
    );
    return rows.map((r) => mapRow(kind, r));
  }
  const rows = await executeQuery(`SELECT * FROM ${table} ORDER BY name ASC`);
  return rows.map((r) => mapRow(kind, r));
}

export async function getMasterById(kind: string, id: string) {
  if (!isKind(kind)) throw Object.assign(new Error('Unknown master kind'), { status: 400 });
  await ensureVoucherMastersSchema();
  const table = TABLES[kind];
  const row = await executeQuerySingle(`SELECT * FROM ${table} WHERE id = ? LIMIT 1`, [id]);
  return row ? mapRow(kind, row) : null;
}

export async function listMasterLookup(
  kind: MasterKind,
  q?: string | null,
  opts?: { allowedNames?: Set<string> | null }
) {
  await ensureVoucherMastersSchema();
  const table = TABLES[kind];
  const needle = String(q || '').trim();
  const params: any[] = [];
  let filter = '';
  if (needle) {
    filter = 'AND (name LIKE ? OR code LIKE ?)';
    params.push(`%${needle}%`, `%${needle}%`);
  }
  const allowedNames = opts?.allowedNames;
  if (allowedNames !== undefined && allowedNames !== null && !allowedNames.size) {
    return [];
  }
  // Keep room for full Minerva masters (e.g. MGROUP ~300) plus local adds.
  const limit = 1000;
  if (kind === 'transaction_scopes') {
    const rows = await executeQuery<{ code: string; name: string }>(
      `SELECT code, name FROM ${table}
       WHERE is_active = 1 ${filter}
       ORDER BY code ASC LIMIT ${limit}`,
      params
    );
    let out = rows.map((r) => ({ id: r.code, name: r.name || r.code }));
    if (allowedNames) {
      out = out.filter((r) => allowedNames.has(r.id) || allowedNames.has(r.name));
    }
    return out;
  }
  const rows = await executeQuery<{ name: string }>(
    `SELECT name FROM ${table}
     WHERE is_active = 1 AND name IS NOT NULL AND TRIM(name) <> '' ${filter}
     ORDER BY name ASC LIMIT ${limit}`,
    params
  );
  let out = rows.map((r) => ({ id: r.name, name: r.name }));
  if (allowedNames) {
    out = out.filter((r) => allowedNames.has(r.name));
  }
  return out;
}

export async function createMaster(kind: string, data: any) {
  if (!isKind(kind)) throw Object.assign(new Error('Unknown master kind'), { status: 400 });
  await ensureVoucherMastersSchema();
  const id = uuidv4();
  const name = String(data.name || data.code || '').trim();
  if (!name) throw Object.assign(new Error('Name is required'), { status: 400 });
  const notes = data.notes || null;
  const isActive = data.isActive !== false && data.isActive !== 0;
  const sourceId = data.sourceId != null ? String(data.sourceId) : null;
  const sourceSystem = data.sourceSystem || null;

  try {
    if (kind === 'transaction_scopes') {
      const scopeCode = String(data.code || name).trim().toUpperCase();
      if (!scopeCode) throw Object.assign(new Error('Code is required'), { status: 400 });
      await assertUniqueMasterCode(kind, scopeCode);
      await executeQuery(
        `INSERT INTO transaction_scopes
          (id, code, name, notes, is_active, source_id, source_system)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, scopeCode, name, notes, isActive, sourceId, sourceSystem]
      );
    } else {
      const code = normalizeMasterCode(data.code);
      await assertUniqueMasterCode(kind, code);
      if (kind === 'jobs') {
        await executeQuery(
          `INSERT INTO jobs
            (id, code, name, notes, budget_income, budget_expense, start_date, end_date, perc,
             is_active, source_id, source_system)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            code,
            name,
            notes,
            data.budgetIncome ?? null,
            data.budgetExpense ?? null,
            data.startDate || null,
            data.endDate || null,
            data.perc ?? null,
            isActive,
            sourceId,
            sourceSystem,
          ]
        );
      } else if (kind === 'departments') {
        await executeQuery(
          `INSERT INTO departments
            (id, code, name, notes, budget_income, budget_expense, perc, cat1, cat2, cat3,
             is_active, source_id, source_system)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            code,
            name,
            notes,
            data.budgetIncome ?? null,
            data.budgetExpense ?? null,
            data.perc ?? null,
            data.cat1 || null,
            data.cat2 || null,
            data.cat3 || null,
            isActive,
            sourceId,
            sourceSystem,
          ]
        );
      } else {
        await executeQuery(
          `INSERT INTO contacts
            (id, code, name, company, job_descr, work_phone, home_phone, cell, email,
             address1, address2, fax, po_box, notes, is_active, source_id, source_system)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            code,
            name,
            data.company || null,
            data.jobDescr || null,
            data.workPhone || null,
            data.homePhone || null,
            data.cell || null,
            data.email || null,
            data.address1 || null,
            data.address2 || null,
            data.fax || null,
            data.poBox || null,
            notes,
            isActive,
            sourceId,
            sourceSystem,
          ]
        );
      }
    }
  } catch (err) {
    rethrowDuplicateCode(err);
  }

  const row = await executeQuerySingle(`SELECT * FROM ${TABLES[kind]} WHERE id = ?`, [id]);
  return mapRow(kind, row);
}

export async function updateMaster(kind: string, id: string, data: any) {
  if (!isKind(kind)) throw Object.assign(new Error('Unknown master kind'), { status: 400 });
  await ensureVoucherMastersSchema();
  const table = TABLES[kind];
  const existing = await executeQuerySingle(`SELECT * FROM ${table} WHERE id = ?`, [id]);
  if (!existing) throw Object.assign(new Error('Not found'), { status: 404 });

  const fieldMap: Record<string, string> = {
    code: 'code',
    name: 'name',
    notes: 'notes',
    isActive: 'is_active',
    sourceId: 'source_id',
    sourceSystem: 'source_system',
    budgetIncome: 'budget_income',
    budgetExpense: 'budget_expense',
    startDate: 'start_date',
    endDate: 'end_date',
    perc: 'perc',
    cat1: 'cat1',
    cat2: 'cat2',
    cat3: 'cat3',
    company: 'company',
    jobDescr: 'job_descr',
    workPhone: 'work_phone',
    homePhone: 'home_phone',
    cell: 'cell',
    email: 'email',
    address1: 'address1',
    address2: 'address2',
    fax: 'fax',
    poBox: 'po_box',
  };

  const fields: string[] = [];
  const params: any[] = [];
  for (const [k, col] of Object.entries(fieldMap)) {
    if (data[k] !== undefined) {
      fields.push(`${col} = ?`);
      let val = data[k];
      if (k === 'code') {
        if (kind === 'transaction_scopes') {
          val = String(val || '').trim().toUpperCase();
          if (!val) throw Object.assign(new Error('Code is required'), { status: 400 });
        } else {
          val = normalizeMasterCode(val);
        }
        await assertUniqueMasterCode(kind, val, id);
      }
      if (k === 'isActive') val = val ? 1 : 0;
      params.push(val);
    }
  }
  if (fields.length) {
    params.push(id);
    try {
      await executeQuery(`UPDATE ${table} SET ${fields.join(', ')} WHERE id = ?`, params);
    } catch (err) {
      rethrowDuplicateCode(err);
    }
  }
  const row = await executeQuerySingle(`SELECT * FROM ${table} WHERE id = ?`, [id]);
  return mapRow(kind, row);
}

export async function deleteMaster(kind: string, id: string) {
  if (!isKind(kind)) throw Object.assign(new Error('Unknown master kind'), { status: 400 });
  await ensureVoucherMastersSchema();
  await executeQuery(`DELETE FROM ${TABLES[kind]} WHERE id = ?`, [id]);
}

export async function upsertMasterBySource(
  kind: MasterKind,
  data: {
    sourceId: string;
    name: string;
    code?: string | null;
    notes?: string | null;
    sourceSystem?: string;
    extra?: Record<string, any>;
  }
) {
  await ensureVoucherMastersSchema();
  const table = TABLES[kind];
  const sourceSystem = data.sourceSystem || 'minerva';
  const existing = await executeQuerySingle(
    `SELECT id FROM ${table} WHERE source_system = ? AND source_id = ?`,
    [sourceSystem, String(data.sourceId)]
  );
  const payload = {
    name: data.name,
    code: data.code ?? String(data.sourceId),
    notes: data.notes ?? null,
    sourceId: String(data.sourceId),
    sourceSystem,
    isActive: true,
    ...(data.extra || {}),
  };
  if (existing) {
    return updateMaster(kind, existing.id, payload);
  }
  return createMaster(kind, payload);
}

export { TABLES, isKind };
