import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';
import { ensureStockSitesSchema } from './stockSiteService';

let ensured = false;

async function ensureStockMovementColumn(column: string, ddl: string) {
  const row = await executeQuerySingle<{ c: number }>(
    `SELECT COUNT(*) AS c FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'stock_movements'
       AND COLUMN_NAME = ?`,
    [column]
  );
  if (!Number(row?.c)) {
    await executeQuery(`ALTER TABLE stock_movements ADD COLUMN ${ddl}`);
  }
}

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
      party_account_code VARCHAR(64) NULL,
      unit_price DECIMAL(18, 6) NULL,
      discount_pct DECIMAL(18, 4) NULL,
      pack_qty DECIMAL(18, 4) NULL,
      vat_pct DECIMAL(18, 4) NULL,
      lot_qty DECIMAL(18, 4) NULL,
      bone VARCHAR(64) NULL,
      inv_auto_no VARCHAR(64) NULL,
      inv_note VARCHAR(500) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_sm_item_moved (item_code, moved_at),
      INDEX idx_sm_doc (doc_family, doc_type, doc_id),
      UNIQUE KEY uq_sm_source_item (source_item_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // Minerva STMOVE parity fields (existing DBs created before these columns).
  await ensureStockMovementColumn(
    'party_account_code',
    'party_account_code VARCHAR(64) NULL AFTER source_item_id'
  );
  await ensureStockMovementColumn('unit_price', 'unit_price DECIMAL(18, 6) NULL AFTER party_account_code');
  await ensureStockMovementColumn('discount_pct', 'discount_pct DECIMAL(18, 4) NULL AFTER unit_price');
  await ensureStockMovementColumn('pack_qty', 'pack_qty DECIMAL(18, 4) NULL AFTER discount_pct');
  await ensureStockMovementColumn('vat_pct', 'vat_pct DECIMAL(18, 4) NULL AFTER pack_qty');
  await ensureStockMovementColumn('lot_qty', 'lot_qty DECIMAL(18, 4) NULL AFTER vat_pct');
  await ensureStockMovementColumn('bone', 'bone VARCHAR(64) NULL AFTER lot_qty');
  await ensureStockMovementColumn('inv_auto_no', 'inv_auto_no VARCHAR(64) NULL AFTER bone');
  await ensureStockMovementColumn('inv_note', 'inv_note VARCHAR(500) NULL AFTER inv_auto_no');
  // Minerva STMOVE.CARTOON → Items Statement "Carton" / running "bal C"
  await ensureStockMovementColumn('carton_qty', 'carton_qty DECIMAL(18, 4) NULL AFTER inv_note');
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

/** Minerva POS often posts SI/PI to clearing GL (SALES $/PURCHASES $); not a real client. */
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

/** Bare POS notes like "VENTE" / "VENTE MARKETING" are categories, not client names. */
function isGenericVenteNote(note: string | null | undefined) {
  const n = String(note || '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!n) return true;
  if (n === 'VENTE' || n === 'VENTE MARKETING') return true;
  if (/^VENTE(\s+MARKETING)?$/.test(n)) return true;
  return false;
}

/**
 * Extract a human client fragment from notes like:
 *   "VENTE / ZIGIDA / 0841…" → "ZIGIDA"
 *   "FACTURE ALI FARHAT…" → keep full note
 */
function clientTextFromDocNote(note: string | null | undefined): string | null {
  const raw = String(note || '').trim();
  if (!raw || isGenericVenteNote(raw)) return null;
  const parts = raw.split('/').map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2 && /^VENTE\b/i.test(parts[0])) {
    const rest = parts.slice(1).filter((p) => p && !/^\d[\d\s./-]*$/.test(p));
    if (rest.length) return rest.join(' / ');
  }
  return raw;
}

const TYPE_LABELS: Record<string, string> = {
  sales_invoice: 'Sales',
  sales_return: 'Sales',
  purchase_invoice: 'Purchase',
  purchase_return: 'Purchase',
  stock_transfer: 'Transfer',
  stock_adjust_in: 'Adjust In',
  stock_adjust_out: 'Adjust Out',
  // Minerva spelling on Items Statement
  stock_opening: 'Begining',
};

/** Site-scoped debit/credit for Only Warehouse (Minerva depot filter). */
function siteScopedQty(
  row: any,
  siteCode: string
): { qtyIn: number; qtyOut: number; qtyDelta: number } {
  const code = String(siteCode || '').trim();
  const from = row.site_from != null ? String(row.site_from).trim() : '';
  const to = row.site_to != null ? String(row.site_to).trim() : '';
  const rawIn = Number(row.qty_in ?? 0);
  const rawOut = Number(row.qty_out ?? 0);
  const rawDelta = Number(row.qty_delta ?? 0);
  const mag = Math.max(Math.abs(rawIn), Math.abs(rawOut), Math.abs(rawDelta));
  const docType = row.doc_type != null ? String(row.doc_type) : '';
  const isTransfer =
    docType === 'stock_transfer' || (rawIn > 0 && rawOut > 0 && Math.abs(rawDelta) < 1e-9);

  if (isTransfer) {
    if (from === code && to !== code) {
      return { qtyIn: 0, qtyOut: mag, qtyDelta: -mag };
    }
    if (to === code && from !== code) {
      return { qtyIn: mag, qtyOut: 0, qtyDelta: mag };
    }
    if (from === code && to === code) {
      return { qtyIn: mag, qtyOut: mag, qtyDelta: 0 };
    }
    return { qtyIn: 0, qtyOut: 0, qtyDelta: 0 };
  }

  if (from === code) {
    return { qtyIn: rawIn, qtyOut: rawOut, qtyDelta: rawDelta };
  }
  if (to === code && !from) {
    return { qtyIn: rawIn, qtyOut: rawOut, qtyDelta: rawDelta };
  }
  if (to === code) {
    return { qtyIn: rawIn || mag, qtyOut: 0, qtyDelta: rawIn || mag };
  }
  return { qtyIn: 0, qtyOut: 0, qtyDelta: 0 };
}

function resolveMovementParty(row: any): {
  partyCode: string | null;
  partyName: string | null;
  partyAccountName: string | null;
} {
  // Minerva Items Statement "Account" = STMOVE.SID → SUB.SNAME (POS cash/client / GENERAL STOCK).
  // Atlas SO.customer is often the GL clearing (7010002 SALES $); do not treat that as Client.
  const moveSid =
    row.party_account_code != null && String(row.party_account_code).trim() !== ''
      ? String(row.party_account_code).trim()
      : null;
  const moveSidName =
    row.move_party_account_name != null ? String(row.move_party_account_name).trim() : '';

  const soCode =
    row.party_code != null && String(row.party_code).trim() !== ''
      ? String(row.party_code).trim()
      : null;
  const ship = row.party_ship_name != null ? String(row.party_ship_name).trim() : '';
  const contact = row.party_contact != null ? String(row.party_contact).trim() : '';
  const acct = row.party_account_name != null ? String(row.party_account_name).trim() : '';
  const docNote = row.party_doc_note != null ? String(row.party_doc_note).trim() : '';
  const noteClient = clientTextFromDocNote(docNote);

  let partyCode: string | null = moveSid || soCode;
  let partyName: string | null = null;
  if (moveSidName) partyName = moveSidName;
  else if (ship) partyName = ship;
  else if (contact) partyName = contact;
  else if (noteClient) partyName = noteClient;
  else if (acct && !isClearingPartyAccount(soCode, acct)) partyName = acct;

  return {
    partyCode,
    partyName,
    partyAccountName: moveSidName || acct || null,
  };
}

function mapStockMovementRow(
  row: any,
  extras?: {
    balance?: number | null;
    cartonBalance?: number | null;
    qtyIn?: number | null;
    qtyOut?: number | null;
    qtyDelta?: number | null;
  }
) {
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
  const invAuto =
    row.inv_auto_no != null && String(row.inv_auto_no).trim() !== ''
      ? String(row.inv_auto_no).trim()
      : '';
  const invNoteRaw =
    row.inv_note != null && String(row.inv_note).trim() !== ''
      ? String(row.inv_note).trim()
      : row.party_doc_note != null && String(row.party_doc_note).trim() !== ''
        ? String(row.party_doc_note).trim()
        : '';
  const invNote = [invAuto, invNoteRaw].filter(Boolean).join(' ').trim() || null;
  const docType = row.doc_type != null ? String(row.doc_type) : '';
  const cartonQty = row.carton_qty != null ? Number(row.carton_qty) : null;
  return {
    id: row.id,
    itemCode: row.item_code,
    movedAt: row.moved_at,
    qtyIn: extras?.qtyIn != null ? extras.qtyIn : Number(row.qty_in ?? 0),
    qtyOut: extras?.qtyOut != null ? extras.qtyOut : Number(row.qty_out ?? 0),
    qtyDelta: extras?.qtyDelta != null ? extras.qtyDelta : Number(row.qty_delta ?? 0),
    reserveDelta: Number(row.reserve_delta ?? 0),
    orderDelta: Number(row.order_delta ?? 0),
    bQtyDelta: Number(row.b_qty_delta ?? 0),
    docFamily: row.doc_family,
    docType,
    typeLabel: TYPE_LABELS[docType] || docType || null,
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
    unitPrice: row.unit_price != null ? Number(row.unit_price) : null,
    discountPct: row.discount_pct != null ? Number(row.discount_pct) : null,
    packQty: row.pack_qty != null ? Number(row.pack_qty) : null,
    vatPct: row.vat_pct != null ? Number(row.vat_pct) : null,
    lotQty: row.lot_qty != null ? Number(row.lot_qty) : null,
    bone: row.bone != null && String(row.bone).trim() !== '' ? String(row.bone).trim() : null,
    cartonQty,
    cartonBalance: extras?.cartonBalance ?? null,
    invAutoNo: invAuto || null,
    invNote,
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
  /** Omit / null / ≤0 = no LIMIT (full history for that item/filter). */
  limit?: number | null;
  /** null = all; empty = none; Set = item_code allowlist */
  allowedItemCodes?: Set<string> | null;
  /** Inclusive lower bound on moved_at (YYYY-MM-DD); from time-window clamp. */
  viewFrom?: string | null;
  /** When true and a single itemCode is set, attach running qty balance. */
  withRunningBalance?: boolean;
  /**
   * Minerva "Only Ware House" — when set, only movements touching this site
   * (site_from OR site_to), with site-scoped Debit/Credit/Bal Qty.
   */
  siteCode?: string | null;
}): Promise<{
  rows: ReturnType<typeof mapStockMovementRow>[];
  meta: {
    viewFrom: string | null;
    openingQty: number | null;
    /** Current on-hand from stock_items (full history aggregate) — never filtered. */
    onHandQty: number | null;
    freeQty: number | null;
    siteCode: string | null;
  };
}> {
  await ensureStockLedgerSchema();
  await ensureStockSitesSchema();
  const siteCode = opts.siteCode ? String(opts.siteCode).trim() : '';
  const where: string[] = [];
  const params: any[] = [];
  if (opts.allowedItemCodes) {
    if (!opts.allowedItemCodes.size) {
      return {
        rows: [],
        meta: {
          viewFrom: opts.viewFrom || null,
          openingQty: null,
          onHandQty: null,
          freeQty: null,
          siteCode: siteCode || null,
        },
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
  if (siteCode) {
    where.push('(m.site_from = ? OR m.site_to = ?)');
    params.push(siteCode, siteCode);
  }

  const itemCode = opts.itemCode ? String(opts.itemCode).trim() : '';
  let openingQty: number | null = null;
  let onHandQty: number | null = null;
  let freeQty: number | null = null;

  if (itemCode) {
    if (siteCode) {
      const siteRow = await executeQuerySingle<{ qty: number }>(
        `SELECT qty FROM stock_item_sites WHERE item_code = ? AND site_code = ? LIMIT 1`,
        [itemCode, siteCode]
      );
      onHandQty = siteRow ? Number(siteRow.qty) || 0 : 0;
      freeQty = onHandQty;
    } else {
      const item = await executeQuerySingle<{ qty: number; free_qty: number }>(
        `SELECT qty, free_qty FROM stock_items WHERE item_code = ? LIMIT 1`,
        [itemCode]
      );
      if (item) {
        onHandQty = Number(item.qty) || 0;
        freeQty = Number(item.free_qty) || 0;
      }
    }
    if (opts.viewFrom && !siteCode) {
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

  // No artificial ceiling (was Math.min(2000,…)). Positive limit → LIMIT n; null/≤0 → full result set.
  const rawLim = opts.limit == null ? null : Number(opts.limit);
  const lim =
    rawLim == null || !Number.isFinite(rawLim) || rawLim <= 0
      ? null
      : Math.max(1, Math.floor(rawLim));
  // Client/Account: prefer STMOVE.SID stored on movement (party_account_code) → accounts.name.
  // SO/PO join remains a fallback (ship/contact/note). Minerva STMOVE often has doc_id NULL —
  // Statement double-click resolves the ATLAS header via /movements/resolve-document (by doc_no).
  const sql = `
    SELECT
      m.*,
      COALESCE(NULLIF(sf.site_name, ''), NULLIF(ipsf.site_name, ''), m.site_from) AS site_from_name,
      COALESCE(NULLIF(st.site_name, ''), NULLIF(ipst.site_name, ''), m.site_to) AS site_to_name,
      ma.name AS move_party_account_name,
      COALESCE(
        so.customer_code, so2.customer_code,
        po.supplier_code, po2.supplier_code
      ) AS party_code,
      COALESCE(
        NULLIF(so.ship_name, ''), NULLIF(so2.ship_name, '')
      ) AS party_ship_name,
      COALESCE(
        NULLIF(so.contact, ''), NULLIF(so2.contact, '')
      ) AS party_contact,
      COALESCE(sa.name, sa2.name, pa.name, pa2.name) AS party_account_name,
      COALESCE(
        NULLIF(so.note, ''), NULLIF(so2.note, ''),
        NULLIF(po.note, ''), NULLIF(po2.note, '')
      ) AS party_doc_note
    FROM stock_movements m
    LEFT JOIN accounts ma ON ma.code = m.party_account_code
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
    LEFT JOIN purchase_orders po
      ON m.doc_family = 'purchase' AND m.doc_id IS NOT NULL AND po.id = m.doc_id
    LEFT JOIN purchase_orders po2
      ON m.doc_family = 'purchase' AND m.doc_id IS NULL AND m.doc_no IS NOT NULL AND po2.doc_no = m.doc_no
    LEFT JOIN accounts pa ON pa.id = po.supplier_account_id
    LEFT JOIN accounts pa2 ON pa2.id = po2.supplier_account_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY m.moved_at DESC, m.created_at DESC
    ${lim != null ? 'LIMIT ?' : ''}
  `;
  if (lim != null) params.push(lim);
  const rows = await executeQuery(sql, params);

  // Precompute site-scoped qty when Only Warehouse is on.
  const scopedById = new Map<string, { qtyIn: number; qtyOut: number; qtyDelta: number }>();
  if (siteCode) {
    for (const row of rows) {
      scopedById.set(row.id, siteScopedQty(row, siteCode));
    }
  }

  // Running Bal Qty (+ bal C) on the returned page.
  // Anchor from current on-hand and walk DESC (newest→oldest) so a LIMIT that truncates
  // the view window still yields correct per-row balances.
  let mapped = rows.map((row: any) => {
    const scoped = scopedById.get(row.id);
    return mapStockMovementRow(row, scoped || undefined);
  });
  if (opts.withRunningBalance && itemCode) {
    const balById = new Map<string, number>();
    const cartonBalById = new Map<string, number>();
    if (onHandQty != null) {
      let running = onHandQty;
      // Carton on-hand is not stored per site yet — bal C walks ASC from 0 on the page.
      for (const row of rows) {
        const scoped = scopedById.get(row.id);
        const delta = scoped ? scoped.qtyDelta : Number(row.qty_delta || 0);
        balById.set(row.id, running);
        running = Math.round((running - delta) * 10000) / 10000;
      }
      // Carton: walk ASC so bal C is cumulative from start of returned page (best-effort).
      const asc = [...rows].reverse();
      let cRun = 0;
      for (const row of asc) {
        const c = row.carton_qty != null ? Number(row.carton_qty) : 0;
        // Site-scope carton: treat like qty delta sign from scoped movement when filtering.
        let cDelta = c;
        if (siteCode) {
          const scoped = scopedById.get(row.id);
          if (scoped && scoped.qtyDelta < 0) cDelta = -Math.abs(c);
          else if (scoped && scoped.qtyDelta > 0) cDelta = Math.abs(c);
          else if (scoped && scoped.qtyDelta === 0 && scoped.qtyOut > 0) cDelta = -Math.abs(c);
        }
        cRun = Math.round((cRun + cDelta) * 10000) / 10000;
        cartonBalById.set(row.id, cRun);
      }
    } else if (openingQty != null) {
      const asc = [...rows].reverse();
      let running = openingQty;
      let cRun = 0;
      for (const row of asc) {
        const scoped = scopedById.get(row.id);
        const delta = scoped ? scoped.qtyDelta : Number(row.qty_delta || 0);
        running = Math.round((running + delta) * 10000) / 10000;
        balById.set(row.id, running);
        const c = row.carton_qty != null ? Number(row.carton_qty) : 0;
        let cDelta = c;
        if (siteCode) {
          if (scoped && scoped.qtyDelta < 0) cDelta = -Math.abs(c);
          else if (scoped && scoped.qtyDelta > 0) cDelta = Math.abs(c);
        }
        cRun = Math.round((cRun + cDelta) * 10000) / 10000;
        cartonBalById.set(row.id, cRun);
      }
    }
    mapped = rows.map((row: any) => {
      const scoped = scopedById.get(row.id);
      return mapStockMovementRow(row, {
        ...(scoped || {}),
        balance: balById.get(row.id) ?? null,
        cartonBalance: cartonBalById.get(row.id) ?? null,
      });
    });
  }

  return {
    rows: mapped,
    meta: {
      viewFrom: opts.viewFrom || null,
      openingQty,
      onHandQty,
      freeQty,
      siteCode: siteCode || null,
    },
  };
}

const STOCK_STATEMENT_DOC_LABELS: Record<string, string> = {
  sales_order: 'Sales Order',
  sales_invoice: 'Sales Invoice',
  sales_return: 'Return Sale',
  purchase_order: 'Order',
  purchase_invoice: 'Purchase Invoice',
  purchase_return: 'Return Purchase',
  stock_adjust_in: 'Adjust In',
  stock_adjust_out: 'Adjust Out',
  stock_opening: 'Opening',
  stock_transfer: 'Transfer',
};

export type ResolvedStockMovementDoc = {
  family: 'sales' | 'purchase' | 'stock';
  docType: string;
  id: string;
  docNo: string | null;
  label: string;
  sourceId: string | null;
  editable: boolean;
};

/** Resolve Statement row → ATLAS form document (doc_id or Minerva doc_no → source_id). */
export async function resolveStockMovementDocument(opts: {
  docId?: string | null;
  docNo?: string | null;
  docFamily?: string | null;
  docType?: string | null;
}): Promise<ResolvedStockMovementDoc | null> {
  await ensureStockLedgerSchema();
  const docId = String(opts.docId || '').trim();
  const docNo = String(opts.docNo || '').trim();
  const family = String(opts.docFamily || '').trim();
  const docType = String(opts.docType || '').trim();

  if (family === 'sales' || (!family && docType.startsWith('sales_'))) {
    const so = await executeQuerySingle<{
      id: string;
      doc_type: string;
      doc_no: string | null;
      source_id: string | null;
    }>(
      `SELECT id, doc_type, doc_no, source_id FROM sales_orders
       WHERE (? <> '' AND id = ?)
          OR (? <> '' AND (source_id = ? OR doc_no = ?))
       ORDER BY (id = ?) DESC, updated_at DESC
       LIMIT 1`,
      [docId, docId, docNo, docNo, docNo, docId]
    );
    if (so) {
      return {
        family: 'sales',
        docType: so.doc_type,
        id: so.id,
        docNo: so.doc_no,
        label: STOCK_STATEMENT_DOC_LABELS[so.doc_type] || so.doc_type,
        sourceId: so.source_id || null,
        editable: true,
      };
    }
  }

  if (family === 'purchase' || (!family && docType.startsWith('purchase_'))) {
    const po = await executeQuerySingle<{
      id: string;
      doc_type: string;
      doc_no: string | null;
      source_id: string | null;
    }>(
      `SELECT id, doc_type, doc_no, source_id FROM purchase_orders
       WHERE (? <> '' AND id = ?)
          OR (? <> '' AND (source_id = ? OR doc_no = ?))
       ORDER BY (id = ?) DESC, updated_at DESC
       LIMIT 1`,
      [docId, docId, docNo, docNo, docNo, docId]
    );
    if (po) {
      return {
        family: 'purchase',
        docType: po.doc_type,
        id: po.id,
        docNo: po.doc_no,
        label: STOCK_STATEMENT_DOC_LABELS[po.doc_type] || po.doc_type,
        sourceId: po.source_id || null,
        editable: true,
      };
    }
  }

  if (
    family === 'stock' ||
    (!family && docType.startsWith('stock_')) ||
    (!family && !docType && (docId || docNo))
  ) {
    const sd = await executeQuerySingle<{
      id: string;
      doc_type: string;
      doc_no: string | null;
      source_id: string | null;
    }>(
      `SELECT id, doc_type, doc_no, source_id FROM stock_documents
       WHERE (? <> '' AND id = ?)
          OR (? <> '' AND (source_id = ? OR doc_no = ?))
       ORDER BY (id = ?) DESC, updated_at DESC
       LIMIT 1`,
      [docId, docId, docNo, docNo, docNo, docId]
    );
    if (sd) {
      return {
        family: 'stock',
        docType: sd.doc_type,
        id: sd.id,
        docNo: sd.doc_no,
        label: STOCK_STATEMENT_DOC_LABELS[sd.doc_type] || sd.doc_type,
        sourceId: sd.source_id || null,
        // Editability is time-window + permission gated on FE/API update, not source_id.
        editable: true,
      };
    }
  }

  return null;
}
