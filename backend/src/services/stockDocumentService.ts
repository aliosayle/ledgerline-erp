import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';
import { toMysqlDate } from '../utils/mysqlDate';
import { postJournal, resolveAccountByIdOrCode } from './postingService';
import {
  applyStockLedger,
  ensureStockLedgerSchema,
  recomputeFreeQty,
} from './stockLedgerService';
import {
  applySiteQtyDelta,
  ensureStockSitesSchema,
  resolveSiteCode,
  resolveSiteDisplayName,
} from './stockSiteService';

async function normalizeDocSites(data: {
  siteFrom?: string | null;
  siteTo?: string | null;
}): Promise<{ siteFrom: string | null; siteTo: string | null }> {
  const rawFrom = data.siteFrom != null ? String(data.siteFrom).trim() : '';
  const rawTo = data.siteTo != null ? String(data.siteTo).trim() : '';
  let siteFrom: string | null = null;
  let siteTo: string | null = null;
  if (rawFrom) {
    siteFrom = await resolveSiteCode(rawFrom);
    if (!siteFrom) {
      throw Object.assign(new Error(`Unknown From Site "${rawFrom}" — pick a site from the list`), {
        status: 400,
      });
    }
  }
  if (rawTo) {
    siteTo = await resolveSiteCode(rawTo);
    if (!siteTo) {
      throw Object.assign(new Error(`Unknown To Site "${rawTo}" — pick a site from the list`), {
        status: 400,
      });
    }
  }
  return { siteFrom, siteTo };
}

export const STOCK_DOC_TYPES = [
  'stock_adjust_in',
  'stock_adjust_out',
  'stock_opening',
  'stock_transfer',
] as const;
export type StockDocType = (typeof STOCK_DOC_TYPES)[number];

/** Minerva SID 3700001 GENERAL STOCK + CoA leaf counterparts (not header parents). */
export const STOCK_GL = {
  inventoryCode: '3700001',
  inventoryName: 'GENERAL STOCK',
  /** Adjust In/Out P&L counterpart — leaf under 6031 */
  varianceCode: '60371000',
  varianceName: 'VARIATION STOCKS MSES KIN',
  /** Opening Qty equity counterpart — leaf under 12 / 121 */
  openingEquityCode: '1210001',
  openingEquityName: 'BROUGHT FORWARD',
} as const;

const META: Record<
  StockDocType,
  {
    label: string;
    prefix: string;
    qtySign: 0 | 1 | -1;
    setsBQty?: boolean;
    isTransfer?: boolean;
    glDocType?: number;
    postsGl?: boolean;
  }
> = {
  stock_adjust_in: { label: 'Adjust In', prefix: 'AI', qtySign: 1, glDocType: 15, postsGl: true },
  stock_adjust_out: { label: 'Adjust Out', prefix: 'AO', qtySign: -1, glDocType: 14, postsGl: true },
  stock_opening: { label: 'Opening Qty', prefix: 'OQ', qtySign: 1, setsBQty: true, glDocType: 23, postsGl: true },
  stock_transfer: { label: 'Transfer', prefix: 'AT', qtySign: 0, isTransfer: true, postsGl: false },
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
  await ensureStockSitesSchema();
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
      posted_journal_id BIGINT NULL,
      created_by VARCHAR(36) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_sd_type_status (doc_type, status, doc_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await ensureColumn('stock_documents', 'posted_journal_id', 'posted_journal_id BIGINT NULL');
  await ensureColumn('stock_documents', 'source_id', 'source_id VARCHAR(64) NULL');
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
    description: row.description || row.stock_description || null,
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
    postedJournalId: row.posted_journal_id != null ? String(row.posted_journal_id) : null,
    sourceId: row.source_id || null,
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

/** Build / persist stock_document_lines from linked stock_movements (Minerva headers). */
async function hydrateStockDocumentLinesFromMovements(doc: {
  id: string;
  source_id?: string | null;
  doc_no?: string | null;
  site_from?: string | null;
  site_to?: string | null;
}) {
  const src = String(doc.source_id || doc.doc_no || '').trim();
  const moveRows = await executeQuery<{
    item_code: string;
    qty: number;
    warehouse: string | null;
    note: string | null;
  }>(
    `SELECT
       m.item_code,
       ROUND(GREATEST(SUM(m.qty_in), SUM(m.qty_out)), 4) AS qty,
       COALESCE(
         NULLIF(MAX(m.site_from), ''),
         NULLIF(MAX(m.site_to), ''),
         ?
       ) AS warehouse,
       MAX(NULLIF(m.note, '')) AS note
     FROM stock_movements m
     WHERE m.doc_id = ?
        OR (? <> '' AND m.doc_family = 'stock' AND m.doc_no = ?)
     GROUP BY m.item_code
     ORDER BY MIN(m.moved_at), m.item_code`,
    [doc.site_from || doc.site_to || null, doc.id, src, src]
  );
  if (!moveRows.length) return [] as any[];

  let i = 0;
  const inserted: any[] = [];
  for (const row of moveRows) {
    const code = String(row.item_code || '').trim();
    if (!code) continue;
    i += 1;
    const lineId = uuidv4();
    const qty = Math.abs(Number(row.qty) || 0);
    await executeQuery(
      `INSERT INTO stock_document_lines
       (id, stock_document_id, line_no, item_code, description, qty, warehouse, note, sort_order)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [
        lineId,
        doc.id,
        i,
        code,
        null,
        qty,
        row.warehouse || doc.site_from || doc.site_to || null,
        row.note || null,
        i,
      ]
    );
    inserted.push({
      id: lineId,
      line_no: i,
      item_code: code,
      description: null,
      qty,
      warehouse: row.warehouse || doc.site_from || doc.site_to || null,
      note: row.note || null,
      sort_order: i,
    });
  }
  return inserted;
}

export async function getStockDocumentById(id: string) {
  await ensureStockDocumentsSchema();
  const rows = await executeQuery(`SELECT * FROM stock_documents WHERE id = ? LIMIT 1`, [id]);
  if (!rows[0]) return null;
  let lines = await executeQuery(
    `SELECT sdl.*,
            si.description AS stock_description
     FROM stock_document_lines sdl
     LEFT JOIN stock_items si ON si.item_code = sdl.item_code
     WHERE sdl.stock_document_id = ?
     ORDER BY sdl.sort_order, sdl.line_no`,
    [id]
  );
  // Minerva stock headers were imported without lines — hydrate from STMOVE-linked movements.
  if (!lines.length && (rows[0].source_id || rows[0].doc_no)) {
    lines = await hydrateStockDocumentLinesFromMovements(rows[0]);
    // Re-read with stock_items join so ITEM shows code — name like SI.
    if (lines.length) {
      lines = await executeQuery(
        `SELECT sdl.*,
                si.description AS stock_description
         FROM stock_document_lines sdl
         LEFT JOIN stock_items si ON si.item_code = sdl.item_code
         WHERE sdl.stock_document_id = ?
         ORDER BY sdl.sort_order, sdl.line_no`,
        [id]
      );
    }
  }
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
  const sites = await normalizeDocSites({
    siteFrom: data.siteFrom,
    siteTo: data.siteTo,
  });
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
      sites.siteFrom,
      sites.siteTo,
      data.note || null,
      createdBy || null,
    ]
  );
  if (data.lines?.length) await replaceLines(id, data.lines);
  return getStockDocumentById(id);
}

/**
 * Undo ledger / site / GL effects of a posted stock document and return it to draft.
 * Minerva imports keep source_id for trace; movements may link by doc_no only.
 */
async function reversePostedStockEffects(
  doc: NonNullable<Awaited<ReturnType<typeof getStockDocumentById>>>
) {
  const docType = doc.docType as StockDocType;
  const meta = META[docType];
  if (!meta) {
    throw Object.assign(new Error('Invalid doc type'), { status: 400 });
  }

  const nos = Array.from(
    new Set([doc.docNo, doc.sourceId].map((s) => String(s || '').trim()).filter(Boolean))
  );
  const moveParams: any[] = [doc.id];
  let moveWhere = 'doc_id = ?';
  if (nos.length) {
    moveWhere += ` OR (COALESCE(doc_id, '') = '' AND doc_no IN (${nos.map(() => '?').join(',')}))`;
    moveParams.push(...nos);
  }

  const aggregates = await executeQuery<{
    item_code: string;
    qd: number;
    rd: number;
    od: number;
    bd: number;
  }>(
    `SELECT item_code,
            COALESCE(SUM(qty_delta), 0) AS qd,
            COALESCE(SUM(reserve_delta), 0) AS rd,
            COALESCE(SUM(order_delta), 0) AS od,
            COALESCE(SUM(b_qty_delta), 0) AS bd
     FROM stock_movements
     WHERE ${moveWhere}
     GROUP BY item_code`,
    moveParams
  );

  if (!aggregates.length) {
    throw Object.assign(
      new Error('Posted document has no linked movements to reverse — cannot edit safely'),
      { status: 400 }
    );
  }

  for (const row of aggregates) {
    const code = String(row.item_code || '').trim();
    if (!code) continue;
    await executeQuery(
      `UPDATE stock_items SET
         qty = qty - ?,
         reserve_qty = GREATEST(0, reserve_qty - ?),
         order_qty = GREATEST(0, order_qty - ?),
         b_qty = b_qty - ?
       WHERE item_code = ?`,
      [n(row.qd), n(row.rd), n(row.od), n(row.bd), code]
    );
  }

  for (const line of doc.lines || []) {
    const qty = n(line.qty);
    if (qty <= 0) continue;
    if (meta.isTransfer) {
      if (doc.siteFrom) await applySiteQtyDelta(line.itemCode, String(doc.siteFrom), qty);
      if (doc.siteTo) await applySiteQtyDelta(line.itemCode, String(doc.siteTo), -qty);
    } else {
      const site = String(doc.siteFrom || line.warehouse || '').trim();
      if (site) await applySiteQtyDelta(line.itemCode, site, -meta.qtySign * qty);
    }
  }

  await executeQuery(`DELETE FROM stock_movements WHERE ${moveWhere}`, moveParams);

  if (doc.postedJournalId) {
    const journalId = Number(doc.postedJournalId);
    if (Number.isFinite(journalId) && journalId > 0) {
      await executeQuery(`DELETE FROM account_movements WHERE journal_id = ?`, [journalId]);
    }
  }

  await executeQuery(
    `UPDATE stock_documents
     SET status='draft', posted_at=NULL, posted_by=NULL, posted_journal_id=NULL
     WHERE id=?`,
    [doc.id]
  );

  for (const row of aggregates) {
    const code = String(row.item_code || '').trim();
    if (code) await recomputeFreeQty(code);
  }
}

export async function updateStockDocument(
  id: string,
  data: Partial<StockDocumentWrite>,
  opts?: { postedBy?: string | null }
) {
  await ensureStockDocumentsSchema();
  const existing = await getStockDocumentById(id);
  if (!existing) throw Object.assign(new Error('Not found'), { status: 404 });

  const wasPosted = existing.status === 'confirmed' || Boolean(existing.postedAt);
  if (wasPosted) {
    await reversePostedStockEffects(existing);
  } else if (existing.status !== 'draft') {
    throw Object.assign(new Error('Only draft or posted documents can be edited'), { status: 400 });
  }

  const nextFrom = data.siteFrom !== undefined ? data.siteFrom : existing.siteFrom;
  const nextTo = data.siteTo !== undefined ? data.siteTo : existing.siteTo;
  const sites = await normalizeDocSites({ siteFrom: nextFrom, siteTo: nextTo });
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
      sites.siteFrom,
      sites.siteTo,
      data.note !== undefined ? data.note : existing.note,
      id,
    ]
  );
  if (data.lines) await replaceLines(id, data.lines);

  if (wasPosted) {
    return postStockDocument(id, opts?.postedBy);
  }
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

async function lineUnitValue(itemCode: string) {
  const row = await executeQuerySingle<{ price: number }>(
    `SELECT price FROM stock_items WHERE item_code = ? LIMIT 1`,
    [itemCode]
  );
  const p = Number(row?.price);
  return Number.isFinite(p) && p > 0 ? p : 0;
}

/**
 * Post stock document: ledger + site balances + GL for Adjust/Opening.
 *
 * GL mapping (documented):
 * - Inventory asset: 3700001 GENERAL STOCK (Minerva SID)
 * - Adjust In:  Dr 3700001 / Cr 6031  (amount = qty × item price)
 * - Adjust Out: Dr 6031 / Cr 3700001
 * - Opening:    Dr 3700001 / Cr 12 REPORT A NOUVEAU
 * - Transfer:   no GL (company inventory net 0; sites only)
 */
export async function postStockDocument(id: string, postedBy?: string | null) {
  await ensureStockDocumentsSchema();
  const doc = await getStockDocumentById(id);
  if (!doc) throw Object.assign(new Error('Not found'), { status: 404 });
  if (doc.status === 'confirmed' || doc.postedAt) return doc;
  const docType = doc.docType as StockDocType;
  const meta = META[docType];
  if (!meta) throw Object.assign(new Error('Invalid doc type'), { status: 400 });

  // Re-resolve in case older drafts stored site names as free text
  const sites = await normalizeDocSites({ siteFrom: doc.siteFrom, siteTo: doc.siteTo });
  if (sites.siteFrom !== doc.siteFrom || sites.siteTo !== doc.siteTo) {
    await executeQuery(`UPDATE stock_documents SET site_from = ?, site_to = ? WHERE id = ?`, [
      sites.siteFrom,
      sites.siteTo,
      id,
    ]);
    doc.siteFrom = sites.siteFrom;
    doc.siteTo = sites.siteTo;
  }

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

  const who = (postedBy || '').slice(0, 100) || null;
  let journalId: number | null = null;
  const transferNote = meta.isTransfer
    ? `Transfer ${(await resolveSiteDisplayName(doc.siteFrom)) || doc.siteFrom}→${
        (await resolveSiteDisplayName(doc.siteTo)) || doc.siteTo
      }`
    : null;

  if (meta.postsGl) {
    const inv = await resolveAccountByIdOrCode({
      code: STOCK_GL.inventoryCode,
      label: 'Inventory (GENERAL STOCK)',
    });
    const contraCode =
      docType === 'stock_opening' ? STOCK_GL.openingEquityCode : STOCK_GL.varianceCode;
    const contra = await resolveAccountByIdOrCode({
      code: contraCode,
      label: docType === 'stock_opening' ? 'Opening equity' : 'Stock variance',
    });

    let amount = 0;
    for (const line of lines) {
      amount += n(line.qty) * (await lineUnitValue(line.itemCode));
    }
    amount = Math.round(amount * 10000) / 10000;

    if (amount > 0) {
      const entryDate = toMysqlDate(doc.docDate) || toMysqlDate(new Date())!;
      const mvLines =
        meta.qtySign >= 0
          ? [
              { accountId: inv.id, accountCode: inv.code, debit: amount, credit: 0 },
              { accountId: contra.id, accountCode: contra.code, debit: 0, credit: amount },
            ]
          : [
              { accountId: contra.id, accountCode: contra.code, debit: amount, credit: 0 },
              { accountId: inv.id, accountCode: inv.code, debit: 0, credit: amount },
            ];
      journalId = await postJournal({
        docType: meta.glDocType || 14,
        docTypeLabel: meta.label,
        transNo: `${meta.prefix}${doc.docNo || id.slice(0, 8)}`,
        refNo: doc.docNo,
        note: doc.note || `${meta.label} ${doc.docNo || ''}`,
        note2: `atlas:${docType}:${id}`,
        entryDate,
        postedBy: who,
        autoNo: doc.docNo,
        lines: mvLines,
      });
    }
  }

  for (const line of lines) {
    const qty = n(line.qty);
    if (meta.isTransfer) {
      // Minerva FTYPE 22: DEBITQTY=CREDITQTY → company QTY unchanged; SITE→TSITE only.
      await applyStockLedger({
        itemCode: line.itemCode,
        qtyDelta: 0,
        qtyIn: qty,
        qtyOut: qty,
        forceMovement: true,
        docFamily: 'stock',
        docType: 'stock_transfer',
        docId: id,
        docNo: doc.docNo,
        lineId: line.id,
        siteFrom: doc.siteFrom,
        siteTo: doc.siteTo,
        note: transferNote || `Transfer ${doc.siteFrom}→${doc.siteTo}`,
        postedBy: who,
      });
      await applySiteQtyDelta(line.itemCode, String(doc.siteFrom), -qty);
      await applySiteQtyDelta(line.itemCode, String(doc.siteTo), qty);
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
      postedBy: who,
    });

    // Optional site bump when site_from or line warehouse set
    const site = String(doc.siteFrom || line.warehouse || '').trim();
    if (site) {
      await applySiteQtyDelta(line.itemCode, site, meta.qtySign * qty);
    }
  }

  await executeQuery(
    `UPDATE stock_documents SET status='confirmed', posted_at=NOW(), posted_by=?, posted_journal_id=?
     WHERE id=? AND posted_at IS NULL`,
    [who, journalId, id]
  );
  return getStockDocumentById(id);
}
