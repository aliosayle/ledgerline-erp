import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';

let ensured = false;

export async function ensureStockSourcesSchema() {
  if (ensured) return;
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS stock_sources (
      id VARCHAR(36) PRIMARY KEY,
      code VARCHAR(64) NULL,
      name VARCHAR(120) NOT NULL,
      notes TEXT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      source_id VARCHAR(64) NULL,
      source_system VARCHAR(32) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_stock_sources_source (source_system, source_id),
      KEY idx_stock_sources_name (name),
      KEY idx_stock_sources_active (is_active)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

function mapRow(row: any) {
  return {
    id: row.id,
    code: row.code || null,
    name: row.name,
    notes: row.notes || null,
    isActive: row.is_active == null ? true : Boolean(row.is_active),
    sourceId: row.source_id || null,
    sourceSystem: row.source_system || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listStockSources(opts?: { activeOnly?: boolean; q?: string | null }) {
  await ensureStockSourcesSchema();
  const where: string[] = [];
  const params: any[] = [];
  if (opts?.activeOnly) where.push('(is_active = 1 OR is_active IS NULL)');
  if (opts?.q) {
    where.push('(name LIKE ? OR code LIKE ? OR source_id LIKE ?)');
    const like = `%${opts.q}%`;
    params.push(like, like, like);
  }
  const rows = await executeQuery(
    `SELECT * FROM stock_sources
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY name ASC
     LIMIT 1000`,
    params
  );
  return rows.map(mapRow);
}

export async function getStockSourceById(id: string) {
  await ensureStockSourcesSchema();
  const row = await executeQuerySingle(`SELECT * FROM stock_sources WHERE id = ? LIMIT 1`, [id]);
  return row ? mapRow(row) : null;
}

export async function upsertStockSourceFromMinerva(opts: {
  sourceId: string;
  name: string;
  code?: string | null;
}) {
  await ensureStockSourcesSchema();
  const sourceId = String(opts.sourceId || '').trim();
  const name = String(opts.name || '').trim();
  if (!sourceId || !name) return null;
  const existing = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM stock_sources WHERE source_system = 'minerva' AND source_id = ? LIMIT 1`,
    [sourceId]
  );
  if (existing) {
    await executeQuery(
      `UPDATE stock_sources SET name = ?, code = COALESCE(?, code), is_active = 1 WHERE id = ?`,
      [name, opts.code || null, existing.id]
    );
    return getStockSourceById(existing.id);
  }
  const id = uuidv4();
  await executeQuery(
    `INSERT INTO stock_sources (id, code, name, is_active, source_id, source_system)
     VALUES (?,?,?,1,?,'minerva')`,
    [id, opts.code || null, name, sourceId]
  );
  return getStockSourceById(id);
}

export async function createStockSource(data: {
  name?: string | null;
  code?: string | null;
  notes?: string | null;
  isActive?: boolean | number;
  sourceId?: string | null;
}) {
  await ensureStockSourcesSchema();
  const name = String(data.name || '').trim();
  if (!name) throw Object.assign(new Error('Name is required'), { status: 400 });
  const id = uuidv4();
  await executeQuery(
    `INSERT INTO stock_sources (id, code, name, notes, is_active, source_id, source_system)
     VALUES (?,?,?,?,?,?,?)`,
    [
      id,
      data.code != null ? String(data.code).trim() || null : null,
      name,
      data.notes != null ? String(data.notes) : null,
      data.isActive === false || data.isActive === 0 ? 0 : 1,
      data.sourceId != null ? String(data.sourceId).trim() || null : null,
      data.sourceId ? 'atlas' : null,
    ]
  );
  return getStockSourceById(id);
}

export async function updateStockSource(
  id: string,
  data: {
    name?: string | null;
    code?: string | null;
    notes?: string | null;
    isActive?: boolean | number;
  }
) {
  await ensureStockSourcesSchema();
  const existing = await getStockSourceById(id);
  if (!existing) throw Object.assign(new Error('Not found'), { status: 404 });
  const name = data.name !== undefined ? String(data.name || '').trim() : existing.name;
  if (!name) throw Object.assign(new Error('Name is required'), { status: 400 });
  await executeQuery(
    `UPDATE stock_sources SET name = ?, code = ?, notes = ?, is_active = ? WHERE id = ?`,
    [
      name,
      data.code !== undefined ? String(data.code || '').trim() || null : existing.code,
      data.notes !== undefined ? data.notes : existing.notes,
      data.isActive !== undefined
        ? data.isActive === false || data.isActive === 0
          ? 0
          : 1
        : existing.isActive
          ? 1
          : 0,
      id,
    ]
  );
  return getStockSourceById(id);
}

export async function deleteStockSource(id: string) {
  await ensureStockSourcesSchema();
  const existing = await getStockSourceById(id);
  if (!existing) throw Object.assign(new Error('Not found'), { status: 404 });
  await executeQuery(`DELETE FROM stock_sources WHERE id = ?`, [id]);
  return true;
}

/** Lookups for MASDAR select: value = Minerva source_id (or atlas id), label = name. */
export async function listStockSourceLookups(q?: string | null) {
  const rows = await listStockSources({ activeOnly: true, q });
  return rows.map((r) => ({
    id: String(r.sourceId || r.id),
    name: r.name,
    code: r.code,
  }));
}
