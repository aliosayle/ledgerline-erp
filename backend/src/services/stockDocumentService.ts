import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';
import { toMysqlDate } from '../utils/mysqlDate';
import { applyStockLedger, ensureStockLedgerSchema } from './stockLedgerService';

export const STOCK_DOC_TYPES = [
  'stock_adjust_in',
  'stock_adjust_out',
  'stock_opening',
  'stock_transfer',
] as const;
export type StockDocType = (typeof STOCK_DOC_TYPES)[number];

const META: Record<
  StockDocType,
  { label: string; prefix: string; qtySign: 0 | 1 | -1; setsBQty?: boolean; isTransfer?: boolean }
> = {
  stock_adjust_in: { label: 'Adjust In', prefix: 'AI', qtySign: 1 },
  stock_adjust_out: { label: 'Adjust Out', prefix: 'AO', qtySign: -1 },
  stock_opening: { label: 'Opening Qty', prefix: 'OQ', qtySign: 1, setsBQty: true },
  stock_transfer: { label: 'Transfer', prefix: 'AT', qtySign: 0, isTransfer: true },
};

let ensured = false;

async function ensureColumn(table: string, column: string, ddl: string) {
  const row = await executeQuerySingle<{ c: number }>(
    `SELECT COUNT(*) AS c FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  if (!row || Number(row.c) === 0) {
    await executeQuery(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}

export async function ensureStockDocumentsSchema() {
  if (ensured) return;
  await ensureStockLedgerSchema();
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS stock_documents (
      id VARCHAR(36) PRIMARY KEY,
      doc_type VARCHAR(32) NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'draft',
      doc_no VARCHAR(32) NULL,
      doc_date DATE NULL,
      site_from VARCHAR(64) NULL,
      site_to VARCHAR(64) NULL,
      note TEXT NULL,
      posted_at DATETIME NULL,
      posted_by VARCHAR(100) NULL,
      created_by VARCHAR(36) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_sd_type_status (doc_type, status, doc_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS stock_document_lines (
      id VARCHAR(36) PRIMARY KEY,
      stock_document_id VARCHAR(36) NOT NULL,
      line_no INT NOT NULL DEFAULT 1,
      item_code VARCHAR(64) NOT NULL,
      description VARCHAR(500) NULL,
      qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
      warehouse VARCHAR(64) NULL,
      note VARCHAR(500) NULL,
      sort_order INT NOT NULL DEFAULT 0,
      INDEX idx_sdl_doc (stock_document_id, sort_order),
      INDEX idx_sdl_item (item_code)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  for (const [name, description] of [
    ['stock:read', 'View stock items', 'stock', 'read'],
    ['stock:write', 'Manage stock items', 'stock', 'write'],
  ] as const) {
    const existing = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM permissions WHERE name = ? LIMIT 1`,
      [name]
    );
    const pid = existing?.id || uuidv4();
    if (!existing) {
      await executeQuery(
        `INSERT INTO permissions (id, name, description, resource, action) VALUES (?, ?, ?, ?, ?)`,
        [pid, name, description, 'stock', name.endsWith('read') ? 'read' : 'write']
      );
    }
    await executeQuery(
      `INSERT IGNORE INTO user_permissions (user_id, permission_id, granted_by)
       SELECT u.id, ?, u.id FROM users u WHERE u.role = 'admin'`,
      [pid]
    );
  }
  void ensureColumn;
  ensured = true;
}

function n(v: unknown, f = 0) {
  const x = Number(v);
  return Number.isFinite(x) ? x : f;
}

function mapLine(row: any) {
  return {
    id: row.id,
    lineNo: Number(row.line_no ?? 1),
    itemCode: row.item_code,
    description: row.description || null,
    qty: n(row.qty),
    warehouse: row.warehouse || null,
    note: row.note || null,
    sortOrder: Number(row.sort_order ?? 0),
  };
}

function mapHeader(row: any, lines?: any[]) {
  return {
    id: row.id,
    docType: row.doc_type,
    status: row.status,
    docNo: row.doc_no || null,
    docDate: row.doc_date || null,
    siteFrom: row.site_from || null,
    siteTo: row.site_to || null,
    note: row.note || null,
    postedAt: row.posted_at || null,
    postedBy: row.posted_by || null,
    createdBy: row.created_by || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lines: lines ? lines.map(mapLine) : undefined,
  };
}

async function nextDocNo(prefix: string) {
  const row = await executeQuerySingle<{ m: number | null }>(
    `SELECT MAX(CAST(SUBSTRING(doc_no, ?) AS UNSIGNED)) AS m
     FROM stock_documents WHERE doc_no LIKE ?`,
    [prefix.length + 1, `${prefix}%`]
  );
  const next = Number(row?.m || 0) + 1;
  return `${prefix}${String(next).padStart(6, '0')}`;
}

async function replaceLines(docId: string, lines: any[]) {
  await executeQuery(`DELETE FROM stock_document_lines WHERE stock_document_id = ?`, [docId]);
  let i = 0;
  for (const line of lines) {
    const code = String(line.itemCode || '').trim();
    if (!code) continue;
    i += 1;
    await executeQuery(
      `INSERT INTO stock_document_lines
       (id, stock_document_id, line_no, item_code, description, qty, warehouse, note, sort_order)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [
        uuidv4(),
        docId,
        i,
        code,
        line.description || null,
        n(line.qty),
        line.warehouse || null,
        line.note || null,
        i,
      ]
    );
  }
}

export async function listStockDocuments(opts: { docType?: string | null; limit?: number }) {
  await ensureStockDocumentsSchema();
  const where: string[] = [];
  const params: any[] = [];
  if (opts.docType) {
    where.push('doc_type = ?');
    params.push(opts.docType);
  }
  const lim = Math.min(500, Math.max(1, Number(opts.limit) || 100));
  const rows = await executeQuery(
    `SELECT * FROM stock_documents
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY doc_date DESC, created_at DESC
     LIMIT ?`,
    [...params, lim]
  );
  return rows.map((r: any) => mapHeader(r));
}

export async function getStockDocumentById(id: string) {
  await ensureStockDocumentsSchema();
  const rows = await executeQuery(`SELECT * FROM stock_documents WHERE id = ? LIMIT 1`, [id]);
  if (!rows[0]) return null;
  const lines = await executeQuery(
    `SELECT * FROM stock_document_lines WHERE stock_document_id = ? ORDER BY sort_order, line_no`,
    [id]
  );
  return mapHeader(rows[0], lines);
}

export type StockDocumentWrite = {
  docType: StockDocType;
  docNo?: string | null;
  docDate?: string | null;
  siteFrom?: string | null;
  siteTo?: string | null;
  note?: string | null;
  lines?: Array<{
    itemCode: string;
    description?: string | null;
    qty?: number;
    warehouse?: string | null;
    note?: string | null;
  }>;
};

export async function createStockDocument(data: StockDocumentWrite, createdBy?: string | null) {
  await ensureStockDocumentsSchema();
  const docType = data.docType;
  if (!STOCK_DOC_TYPES.includes(docType)) {
    throw Object.assign(new Error('Invalid stock document type'), { status: 400 });
  }
  const meta = META[docType];
  const id = uuidv4();
  const docNo = data.docNo || (await nextDocNo(meta.prefix));
  await executeQuery(
    `INSERT INTO stock_documents
     (id, doc_type, status, doc_no, doc_date, site_from, site_to, note, created_by)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [
      id,
      docType,
      'draft',
      docNo,
      toMysqlDate(data.docDate) || toMysqlDate(new Date()),
      data.siteFrom || null,
      data.siteTo || null,
      data.note || null,
      createdBy || null,
    ]
  );
  if (data.lines?.length) await replaceLines(id, data.lines);
  return getStockDocumentById(id);
}

export async function updateStockDocument(id: string, data: Partial<StockDocumentWrite>) {
  await ensureStockDocumentsSchema();
  const existing = await getStockDocumentById(id);
  if (!existing) throw Object.assign(new Error('Not found'), { status: 404 });
  if (existing.status !== 'draft') {
    throw Object.assign(new Error('Only draft documents can be edited'), { status: 400 });
  }
  await executeQuery(
    `UPDATE stock_documents SET
      doc_no = COALESCE(?, doc_no),
      doc_date = COALESCE(?, doc_date),
      site_from = ?,
      site_to = ?,
      note = ?
     WHERE id = ?`,
    [
      data.docNo ?? null,
      data.docDate ? toMysqlDate(data.docDate) : null,
      data.siteFrom !== undefined ? data.siteFrom : existing.siteFrom,
      data.siteTo !== undefined ? data.siteTo : existing.siteTo,
      data.note !== undefined ? data.note : existing.note,
      id,
    ]
  );
  if (data.lines) await replaceLines(id, data.lines);
  return getStockDocumentById(id);
}

export async function deleteStockDocument(id: string) {
  await ensureStockDocumentsSchema();
  const existing = await getStockDocumentById(id);
  if (!existing) return;
  if (existing.status !== 'draft') {
    throw Object.assign(new Error('Cannot delete posted document'), { status: 400 });
  }
  await executeQuery(`DELETE FROM stock_document_lines WHERE stock_document_id = ?`, [id]);
  await executeQuery(`DELETE FROM stock_documents WHERE id = ?`, [id]);
}

/** Post stock document — stock ledger only (GL deferred). */
export async function postStockDocument(id: string, postedBy?: string | null) {
  await ensureStockDocumentsSchema();
  const doc = await getStockDocumentById(id);
  if (!doc) throw Object.assign(new Error('Not found'), { status: 404 });
  if (doc.status === 'confirmed' || doc.postedAt) return doc;
  const docType = doc.docType as StockDocType;
  const meta = META[docType];
  if (!meta) throw Object.assign(new Error('Invalid doc type'), { status: 400 });

  if (meta.isTransfer) {
    if (!doc.siteFrom || !doc.siteTo) {
      throw Object.assign(new Error('Transfer requires site From and To'), { status: 400 });
    }
    if (String(doc.siteFrom).trim() === String(doc.siteTo).trim()) {
      throw Object.assign(new Error('Transfer sites must differ'), { status: 400 });
    }
  }

  const lines = (doc.lines || []).filter((l) => String(l.itemCode || '').trim() && n(l.qty) > 0);
  if (!lines.length) throw Object.assign(new Error('Add at least one line with qty'), { status: 400 });

  for (const line of lines) {
    const qty = n(line.qty);
    if (meta.isTransfer) {
      // Company qty net 0: paired out/in rows (site-level balances deferred to Phase 6).
      await applyStockLedger({
        itemCode: line.itemCode,
        qtyDelta: -qty,
        docFamily: 'stock',
        docType: 'stock_transfer_out',
        docId: id,
        docNo: doc.docNo,
        lineId: line.id,
        siteFrom: doc.siteFrom,
        siteTo: doc.siteTo,
        note: `Transfer out ${doc.siteFrom}→${doc.siteTo}`,
        postedBy,
      });
      await applyStockLedger({
        itemCode: line.itemCode,
        qtyDelta: qty,
        docFamily: 'stock',
        docType: 'stock_transfer_in',
        docId: id,
        docNo: doc.docNo,
        lineId: line.id,
        siteFrom: doc.siteFrom,
        siteTo: doc.siteTo,
        note: `Transfer in ${doc.siteFrom}→${doc.siteTo}`,
        postedBy,
      });
      continue;
    }

    await applyStockLedger({
      itemCode: line.itemCode,
      qtyDelta: meta.qtySign * qty,
      bQtyDelta: meta.setsBQty ? qty : 0,
      docFamily: 'stock',
      docType,
      docId: id,
      docNo: doc.docNo,
      lineId: line.id,
      siteFrom: doc.siteFrom,
      siteTo: doc.siteTo,
      note: doc.note,
      postedBy,
    });
  }

  await executeQuery(
    `UPDATE stock_documents SET status='confirmed', posted_at=NOW(), posted_by=? WHERE id=? AND posted_at IS NULL`,
    [(postedBy || '').slice(0, 100) || null, id]
  );
  return getStockDocumentById(id);
}
