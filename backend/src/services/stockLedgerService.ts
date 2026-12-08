import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';
import { ensureStockSitesSchema } from './stockSiteService';

let ensured = false;

export async function ensureStockLedgerSchema() {
  if (ensured) return;
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS stock_movements (
      id VARCHAR(36) PRIMARY KEY,
      item_code VARCHAR(64) NOT NULL,
      moved_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      qty_in DECIMAL(18, 4) NOT NULL DEFAULT 0,
      qty_out DECIMAL(18, 4) NOT NULL DEFAULT 0,
      qty_delta DECIMAL(18, 4) NOT NULL DEFAULT 0,
      reserve_delta DECIMAL(18, 4) NOT NULL DEFAULT 0,
      order_delta DECIMAL(18, 4) NOT NULL DEFAULT 0,
      b_qty_delta DECIMAL(18, 4) NOT NULL DEFAULT 0,
      doc_family VARCHAR(24) NOT NULL DEFAULT 'stock',
      doc_type VARCHAR(32) NOT NULL,
      doc_id VARCHAR(36) NULL,
      doc_no VARCHAR(64) NULL,
      line_id VARCHAR(36) NULL,
      site_from VARCHAR(64) NULL,
      site_to VARCHAR(64) NULL,
      note VARCHAR(500) NULL,
      posted_by VARCHAR(100) NULL,
      source_item_id VARCHAR(64) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_sm_item_moved (item_code, moved_at),
      INDEX idx_sm_doc (doc_family, doc_type, doc_id),
      UNIQUE KEY uq_sm_source_item (source_item_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

export type StockLedgerApply = {
  itemCode: string;
  qtyDelta?: number;
  reserveDelta?: number;
  orderDelta?: number;
  bQtyDelta?: number;
  /**
   * Explicit in/out for statement when company qty is unchanged
   * (Minerva transfer: DEBITQTY=CREDITQTY → QTY Δ0).
   */
  qtyIn?: number | null;
  qtyOut?: number | null;
  /** Insert a movement even when all balance deltas are 0. */
  forceMovement?: boolean;
  docFamily: 'sales' | 'purchase' | 'stock';
  docType: string;
  docId?: string | null;
  docNo?: string | null;
  lineId?: string | null;
  siteFrom?: string | null;
  siteTo?: string | null;
  note?: string | null;
  postedBy?: string | null;
  sourceItemId?: string | null;
  movedAt?: Date | string | null;
};

function round4(x: number) {
  return Math.round(x * 10000) / 10000;
}

/** Apply balance deltas and append a stock_movements row. Free = max(0, qty − reserve). */
export async function applyStockLedger(input: StockLedgerApply) {
  await ensureStockLedgerSchema();
  const code = String(input.itemCode || '').trim();
  if (!code) return null;

  const qtyDelta = round4(Number(input.qtyDelta) || 0);
  const reserveDelta = round4(Number(input.reserveDelta) || 0);
  const orderDelta = round4(Number(input.orderDelta) || 0);
  const bQtyDelta = round4(Number(input.bQtyDelta) || 0);
  const forceMovement = Boolean(input.forceMovement);
  if (!qtyDelta && !reserveDelta && !orderDelta && !bQtyDelta && !forceMovement) return null;

  if (input.sourceItemId) {
    const existing = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM stock_movements WHERE source_item_id = ? LIMIT 1`,
      [input.sourceItemId]
    );
    if (existing) return existing.id;
  }

  const row = await executeQuerySingle<{
    qty: number;
    reserve_qty: number;
    order_qty: number;
    b_qty: number;
  }>(`SELECT qty, reserve_qty, order_qty, b_qty FROM stock_items WHERE item_code = ? LIMIT 1`, [code]);
  if (!row) {
    throw Object.assign(new Error(`Stock item ${code} not found`), { status: 400 });
  }

  const qty = round4(Number(row.qty) + qtyDelta);
  const reserve = Math.max(0, round4(Number(row.reserve_qty) + reserveDelta));
  const orderQty = Math.max(0, round4(Number(row.order_qty) + orderDelta));
  const bQty = round4(Number(row.b_qty) + bQtyDelta);
  const free = Math.max(0, round4(qty - reserve));

  if (qtyDelta || reserveDelta || orderDelta || bQtyDelta) {
    await executeQuery(
      `UPDATE stock_items
       SET qty = ?, reserve_qty = ?, order_qty = ?, b_qty = ?, free_qty = ?
       WHERE item_code = ?`,
      [qty, reserve, orderQty, bQty, free, code]
    );
  }

  const id = uuidv4();
  const qtyIn =
    input.qtyIn != null && Number.isFinite(Number(input.qtyIn))
      ? round4(Math.max(0, Number(input.qtyIn)))
      : qtyDelta > 0
        ? qtyDelta
        : 0;
  const qtyOut =
    input.qtyOut != null && Number.isFinite(Number(input.qtyOut))
      ? round4(Math.max(0, Number(input.qtyOut)))
      : qtyDelta < 0
        ? -qtyDelta
        : 0;
  await executeQuery(
    `INSERT INTO stock_movements (
      id, item_code, moved_at, qty_in, qty_out, qty_delta, reserve_delta, order_delta, b_qty_delta,
      doc_family, doc_type, doc_id, doc_no, line_id, site_from, site_to, note, posted_by, source_item_id
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id,
      code,
      input.movedAt ? new Date(input.movedAt) : new Date(),
      qtyIn,
      qtyOut,
      qtyDelta,
      reserveDelta,
      orderDelta,
      bQtyDelta,
      input.docFamily,
      input.docType,
      input.docId || null,
      input.docNo || null,
      input.lineId || null,
      input.siteFrom || null,
      input.siteTo || null,
      input.note ? String(input.note).slice(0, 500) : null,
      input.postedBy ? String(input.postedBy).slice(0, 100) : null,
      input.sourceItemId || null,
    ]
  );
  return id;
}

/** Recompute free_qty = max(0, qty − reserve_qty) for one or all items. */
export async function recomputeFreeQty(itemCode?: string) {
  if (itemCode) {
    await executeQuery(
      `UPDATE stock_items SET free_qty = GREATEST(0, qty - reserve_qty) WHERE item_code = ?`,
      [String(itemCode).trim()]
    );
    return;
  }
  await executeQuery(`UPDATE stock_items SET free_qty = GREATEST(0, qty - reserve_qty)`);
}

/** Minerva POS often posts SI/PI to clearing GL (SALES $/PURCHASES $); client text is on the doc note. */
function isClearingPartyAccount(code: string | null | undefined, name: string | null | undefined) {
  const c = String(code || '').trim().toUpperCase();
  const n = String(name || '').trim().toUpperCase();
  if (!c && !n) return false;
  if (/^7010/.test(c) || /^6011/.test(c)) return true;
  if (n === 'SALES $' || n === 'SALES LC' || n.startsWith('SALES ') || n.startsWith('PURCHASE')) {
    return true;
  }
  return false;
}

function resolveMovementParty(row: any): {
  partyCode: string | null;
  partyName: string | null;
  partyAccountName: string | null;
} {
  const partyCode = row.party_code != null && String(row.party_code).trim() !== ''
    ? String(row.party_code).trim()
    : null;
  const ship = row.party_ship_name != null ? String(row.party_ship_name).trim() : '';
  const contact = row.party_contact != null ? String(row.party_contact).trim() : '';
  const acct = row.party_account_name != null ? String(row.party_account_name).trim() : '';
  const docNote = row.party_doc_note != null ? String(row.party_doc_note).trim() : '';

  let partyName: string | null = null;
  if (ship) partyName = ship;
  else if (contact) partyName = contact;
  else if (isClearingPartyAccount(partyCode, acct) && docNote) partyName = docNote;
  else if (acct) partyName = acct;
  else if (docNote) partyName = docNote;

  return {
    partyCode,
    partyName,
    partyAccountName: acct || null,
  };
}

function mapStockMovementRow(row: any, extras?: { balance?: number | null }) {
  const fromCode = row.site_from ?? null;
  const toCode = row.site_to ?? null;
  // Prefer joined site_name (stock_sites / stock_intprice_sites); fall back to stored code.
  const fromLabel = row.site_from_name != null && String(row.site_from_name).trim() !== ''
    ? String(row.site_from_name)
    : fromCode;
  const toLabel = row.site_to_name != null && String(row.site_to_name).trim() !== ''
    ? String(row.site_to_name)
    : toCode;
  const party = resolveMovementParty(row);
  return {
    id: row.id,
    itemCode: row.item_code,
    movedAt: row.moved_at,
    qtyIn: Number(row.qty_in ?? 0),
    qtyOut: Number(row.qty_out ?? 0),
    qtyDelta: Number(row.qty_delta ?? 0),
    reserveDelta: Number(row.reserve_delta ?? 0),
    orderDelta: Number(row.order_delta ?? 0),
    bQtyDelta: Number(row.b_qty_delta ?? 0),
    docFamily: row.doc_family,
    docType: row.doc_type,
    docId: row.doc_id,
    docNo: row.doc_no,
    lineId: row.line_id,
    siteFromCode: fromCode,
    siteToCode: toCode,
    siteFrom: fromLabel,
    siteTo: toLabel,
    partyCode: party.partyCode,
    partyName: party.partyName,
    partyAccountName: party.partyAccountName,
    note: row.note,
    postedBy: row.posted_by,
    sourceItemId: row.source_item_id,
    createdAt: row.created_at,
    balance: extras?.balance ?? null,
  };
}

/**
 * List stock movements. When viewFrom is set, rows before that date are never returned.
 * Opening qty before the window is computed from the full series (qty_delta sum) so
 * running balances in the visible window stay correct without leaking old rows.
 */
export async function listStockMovements(opts: {
  itemCode?: string | null;
  docId?: string | null;
  limit?: number;
  /** null = all; empty = none; Set = item_code allowlist */
  allowedItemCodes?: Set<string> | null;
  /** Inclusive lower bound on moved_at (YYYY-MM-DD); from time-window clamp. */
  viewFrom?: string | null;
  /** When true and a single itemCode is set, attach running qty balance. */
  withRunningBalance?: boolean;
}): Promise<{
  rows: ReturnType<typeof mapStockMovementRow>[];
  meta: {
    viewFrom: string | null;
    openingQty: number | null;
    /** Current on-hand from stock_items (full history aggregate) — never filtered. */
    onHandQty: number | null;
    freeQty: number | null;
  };
}> {
  await ensureStockLedgerSchema();
  await ensureStockSitesSchema();
  const where: string[] = [];
  const params: any[] = [];
  if (opts.allowedItemCodes) {
    if (!opts.allowedItemCodes.size) {
      return {
        rows: [],
        meta: { viewFrom: opts.viewFrom || null, openingQty: null, onHandQty: null, freeQty: null },
      };
    }
    const codes = [...opts.allowedItemCodes];
    where.push(`m.item_code IN (${codes.map(() => '?').join(',')})`);
    params.push(...codes);
  }
  if (opts.itemCode) {
    where.push('m.item_code = ?');
    params.push(String(opts.itemCode).trim());
  }
  if (opts.docId) {
    where.push('m.doc_id = ?');
    params.push(opts.docId);
  }
  if (opts.viewFrom) {
    where.push('m.moved_at >= ?');
    params.push(opts.viewFrom);
  }

  const itemCode = opts.itemCode ? String(opts.itemCode).trim() : '';
  let openingQty: number | null = null;
  let onHandQty: number | null = null;
  let freeQty: number | null = null;

  if (itemCode) {
    const item = await executeQuerySingle<{ qty: number; free_qty: number }>(
      `SELECT qty, free_qty FROM stock_items WHERE item_code = ? LIMIT 1`,
      [itemCode]
    );
    if (item) {
      onHandQty = Number(item.qty) || 0;
      freeQty = Number(item.free_qty) || 0;
    }
    if (opts.viewFrom) {
      const openRow = await executeQuerySingle<{ bal: number }>(
        `SELECT COALESCE(SUM(qty_delta), 0) AS bal
         FROM stock_movements
         WHERE item_code = ? AND moved_at < ?`,
        [itemCode, opts.viewFrom]
      );
      openingQty = Number(openRow?.bal || 0);
    } else {
      openingQty = 0;
    }
  }

  const lim = Math.min(2000, Math.max(1, Number(opts.limit) || 200));
  // Party/client: join SO/DO/PO by doc_id when present, else by doc_no (Minerva STMOVE has doc_id NULL).
  const sql = `
    SELECT
      m.*,
      COALESCE(NULLIF(sf.site_name, ''), NULLIF(ipsf.site_name, ''), m.site_from) AS site_from_name,
      COALESCE(NULLIF(st.site_name, ''), NULLIF(ipst.site_name, ''), m.site_to) AS site_to_name,
      COALESCE(
        so.customer_code, so2.customer_code,
        d.customer_code, d2.customer_code,
        po.supplier_code, po2.supplier_code
      ) AS party_code,
      COALESCE(
        NULLIF(so.ship_name, ''), NULLIF(so2.ship_name, '')
      ) AS party_ship_name,
      COALESCE(
        NULLIF(so.contact, ''), NULLIF(so2.contact, '')
      ) AS party_contact,
      COALESCE(sa.name, sa2.name, da.name, da2.name, pa.name, pa2.name) AS party_account_name,
      COALESCE(
        NULLIF(so.note, ''), NULLIF(so2.note, ''),
        NULLIF(po.note, ''), NULLIF(po2.note, ''),
        NULLIF(d.note, ''), NULLIF(d2.note, '')
      ) AS party_doc_note
    FROM stock_movements m
    LEFT JOIN stock_sites sf ON sf.site_code = m.site_from
    LEFT JOIN stock_sites st ON st.site_code = m.site_to
    LEFT JOIN stock_intprice_sites ipsf ON ipsf.site_code = m.site_from
    LEFT JOIN stock_intprice_sites ipst ON ipst.site_code = m.site_to
    LEFT JOIN sales_orders so
      ON m.doc_family = 'sales' AND m.doc_id IS NOT NULL AND so.id = m.doc_id
    LEFT JOIN sales_orders so2
      ON m.doc_family = 'sales' AND m.doc_id IS NULL AND m.doc_no IS NOT NULL AND so2.doc_no = m.doc_no
    LEFT JOIN accounts sa ON sa.id = so.customer_account_id
    LEFT JOIN accounts sa2 ON sa2.id = so2.customer_account_id
    LEFT JOIN delivery_orders d
      ON m.doc_family = 'sales'
      AND m.doc_type IN ('delivery_order', 'depot_order')
      AND m.doc_id IS NOT NULL AND d.id = m.doc_id
    LEFT JOIN delivery_orders d2
      ON m.doc_family = 'sales'
      AND m.doc_type IN ('delivery_order', 'depot_order')
      AND m.doc_id IS NULL AND m.doc_no IS NOT NULL AND d2.doc_no = m.doc_no
    LEFT JOIN accounts da ON da.id = d.customer_account_id
    LEFT JOIN accounts da2 ON da2.id = d2.customer_account_id
    LEFT JOIN purchase_orders po
      ON m.doc_family = 'purchase' AND m.doc_id IS NOT NULL AND po.id = m.doc_id
    LEFT JOIN purchase_orders po2
      ON m.doc_family = 'purchase' AND m.doc_id IS NULL AND m.doc_no IS NOT NULL AND po2.doc_no = m.doc_no
    LEFT JOIN accounts pa ON pa.id = po.supplier_account_id
    LEFT JOIN accounts pa2 ON pa2.id = po2.supplier_account_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY m.moved_at DESC, m.created_at DESC
    LIMIT ?
  `;
  params.push(lim);
  const rows = await executeQuery(sql, params);

  // Running balance on the returned page.
  // Anchor from current on-hand and walk DESC (newest→oldest) so a LIMIT that truncates
  // the view window still yields correct per-row balances. Opening qty remains the
  // full-history aggregate before viewFrom for the statement header.
  let mapped = rows.map((row: any) => mapStockMovementRow(row));
  if (opts.withRunningBalance && itemCode) {
    const balById = new Map<string, number>();
    if (onHandQty != null) {
      let running = onHandQty;
      for (const row of rows) {
        // rows are DESC: balance after this movement = running, then step back
        balById.set(row.id, running);
        running = Math.round((running - Number(row.qty_delta || 0)) * 10000) / 10000;
      }
    } else if (openingQty != null) {
      const asc = [...rows].reverse();
      let running = openingQty;
      for (const row of asc) {
        running = Math.round((running + Number(row.qty_delta || 0)) * 10000) / 10000;
        balById.set(row.id, running);
      }
    }
    mapped = rows.map((row: any) =>
      mapStockMovementRow(row, { balance: balById.get(row.id) ?? null })
    );
  }

  return {
    rows: mapped,
    meta: {
      viewFrom: opts.viewFrom || null,
      openingQty,
      onHandQty,
      freeQty,
    },
  };
}
