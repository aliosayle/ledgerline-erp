/** Line Disc% ↔ unit Disc Amt sync — discount applies to item price, then × qty. */

export type DiscountInputMode = 'percent' | 'amount';

export type LineDiscountFields = {
  qty?: number;
  frac?: number;
  pack?: number;
  price?: number;
  discountPct?: number;
  /** Legacy second % — folded into Disc% then cleared. */
  discount2Pct?: number;
  /**
   * Unit discount amount (off item price), not line-total discount.
   * lineBase = (price - discountAmt) * totalQty  when mode=amount
   *         = price * (1 - pct/100) * totalQty   when mode=percent
   */
  discountAmt?: number;
  /** Which field the user last edited — keeps that value exact across recalc. */
  discountInputMode?: DiscountInputMode | null;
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
 * Keep Disc% and unit Disc Amt in sync without float churn on the user-entered side.
 * - edited `discountPct` → mode=percent; keep % exact; unitAmt = round4(price × % / 100)
 * - edited `discountAmt` → mode=amount; keep unit amt exact; % = display-only from price
 * - otherwise → honor `discountInputMode` (default percent); refresh the derived side
 * Legacy `discount2Pct` is folded into a single equivalent % once.
 *
 * Totals: unitNet = price after discount; lineBase = unitNet × totalQty (= price×(1-d)×qty).
 */
export function syncLineDiscount<T extends LineDiscountFields>(
  line: T,
  edited: 'discountPct' | 'discountAmt' | null = null
): T & {
  totalQty: number;
  discountPct: number;
  discount2Pct: number;
  discountAmt: number;
  discountInputMode: DiscountInputMode;
  lineBase: number;
  lineDiscountTotal: number;
  lineTotal: number;
} {
  const { totalQty, price } = lineGrossQtyPrice(line);
  let pct = Number(line.discountPct) || 0;
  const d2 = Number(line.discount2Pct) || 0;

  let mode: DiscountInputMode =
    line.discountInputMode === 'amount' || line.discountInputMode === 'percent'
      ? line.discountInputMode
      : 'percent';

  // Fold legacy compound %2 into Disc% once (before mode branch).
  if (d2 && edited == null && mode === 'percent') {
    pct = round4(100 * (1 - (1 - pct / 100) * (1 - d2 / 100)));
  }

  let unitAmt = Number(line.discountAmt);
  if (!Number.isFinite(unitAmt)) unitAmt = 0;

  if (edited === 'discountAmt') {
    mode = 'amount';
    unitAmt = Math.max(0, Number(line.discountAmt) || 0);
    pct = price > 0 ? round4((unitAmt / price) * 100) : 0;
  } else if (edited === 'discountPct') {
    mode = 'percent';
    pct = Number(line.discountPct) || 0;
    unitAmt = round4(price * (pct / 100));
  } else if (mode === 'amount') {
    unitAmt = Math.max(0, Number(line.discountAmt) || 0);
    pct = price > 0 ? round4((unitAmt / price) * 100) : 0;
  } else {
    // percent mode, including after legacy %2 fold — keep `pct` as-is
    unitAmt = round4(price * (pct / 100));
  }

  if (pct < 0) pct = 0;
  if (unitAmt < 0) unitAmt = 0;
  if (price > 0 && unitAmt > price) {
    unitAmt = round4(price);
    pct = 100;
  }

  // Apply discount to unit price, then × qty (Ali: price*(1-d)*qty).
  // Prefer exact arithmetic from the authoritative side for the line base.
  const lineBase =
    mode === 'amount'
      ? round4(Math.max(0, price - unitAmt) * totalQty)
      : round4(price * (1 - pct / 100) * totalQty);
  const lineDiscountTotal = round4(Math.max(0, price * totalQty - lineBase));

  const vatPct = Number(line.vatPct) || 0;
  const lineTotal = round4(lineBase + lineBase * (vatPct / 100));

  return {
    ...line,
    totalQty,
    discountPct: pct,
    discount2Pct: 0,
    discountAmt: unitAmt,
    discountInputMode: mode,
    lineBase,
    lineDiscountTotal,
    lineTotal,
  };
}
