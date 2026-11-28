/** Line Disc% ↔ Discount amount sync for sales/purchase item grids. */

export type LineDiscountFields = {
  qty?: number;
  frac?: number;
  pack?: number;
  price?: number;
  discountPct?: number;
  /** Legacy second % — folded into Disc% then cleared. */
  discount2Pct?: number;
  discountAmt?: number;
  vatPct?: number;
  totalQty?: number;
  lineTotal?: number;
};

function round4(x: number) {
  return Math.round(x * 10000) / 10000;
}

export function lineGrossQtyPrice(line: LineDiscountFields) {
  const qty = Number(line.qty) || 0;
  const frac = Number(line.frac) || 0;
  const pack = Number(line.pack) || 1;
  const totalQty = qty * pack + frac;
  const price = Number(line.price) || 0;
  return { totalQty, price, gross: totalQty * price };
}

/**
 * Keep Disc% and Discount amount in sync.
 * - edited `discountPct` → amount = gross × % / 100
 * - edited `discountAmt` → % = amount / gross × 100
 * - otherwise (qty/price change) → keep % as source of truth, refresh amount
 * Legacy `discount2Pct` is folded into a single equivalent % once.
 */
export function syncLineDiscount<T extends LineDiscountFields>(
  line: T,
  edited: 'discountPct' | 'discountAmt' | null = null
): T & { totalQty: number; discountPct: number; discount2Pct: number; discountAmt: number; lineTotal: number } {
  const { totalQty, gross } = lineGrossQtyPrice(line);
  let pct = Number(line.discountPct) || 0;
  const d2 = Number(line.discount2Pct) || 0;

  if (d2 && edited == null) {
    pct = round4(100 * (1 - (1 - pct / 100) * (1 - d2 / 100)));
  }

  let discountAmt = Number(line.discountAmt);
  if (edited === 'discountAmt') {
    discountAmt = Math.max(0, Number(line.discountAmt) || 0);
    pct = gross > 0 ? round4((discountAmt / gross) * 100) : 0;
  } else {
    if (edited === 'discountPct') pct = Number(line.discountPct) || 0;
    discountAmt = round4(gross * (pct / 100));
  }

  if (pct < 0) pct = 0;
  if (discountAmt < 0) discountAmt = 0;
  if (gross > 0 && discountAmt > gross) {
    discountAmt = round4(gross);
    pct = 100;
  }

  const base = Math.max(0, gross - discountAmt);
  const vatPct = Number(line.vatPct) || 0;
  const lineTotal = round4(base + base * (vatPct / 100));

  return {
    ...line,
    totalQty,
    discountPct: pct,
    discount2Pct: 0,
    discountAmt,
    lineTotal,
  };
}
