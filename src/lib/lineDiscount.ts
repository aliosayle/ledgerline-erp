/**
 * Line Disc% ↔ Disc Amt — discount applies to item (list) price before VAT.
 *
 * PRICE column stores the **net unit price** (after discount).
 * `onPrice` stores the list/gross unit price used as the discount basis.
 * Disc% / Disc Amt stay exact for the side the user typed (no 4.999 churn).
 *
 * VAT / TOTAL: netPrice × totalQty × (1 + vat%).
 * Unit w/VAT: TOTAL / totalQty (all-in unit after discount + VAT).
 */

export type DiscountInputMode = 'percent' | 'amount';

export type LineDiscountFields = {
  qty?: number;
  frac?: number;
  pack?: number;
  /** Net unit price (after discount) — shown in PRICE column. */
  price?: number;
  /**
   * List/gross unit price before discount. When null and discount is 0,
   * `price` is the list price. Set when a discount is applied.
   */
  onPrice?: number | null;
  discountPct?: number;
  /** Legacy second % — folded into Disc% then cleared. */
  discount2Pct?: number;
  /** Unit discount amount off list price; exact when discountInputMode=amount. */
  discountAmt?: number;
  /** Which field the user last edited — keeps that value exact across recalc. */
  discountInputMode?: DiscountInputMode | null;
  vatPct?: number;
  totalQty?: number;
  lineTotal?: number;
  /** All-in unit after discount + VAT (TOTAL / TotalQty). */
  unitPriceWithVat?: number;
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

function listUnitPrice(line: LineDiscountFields): number {
  const on = line.onPrice;
  if (on != null && Number.isFinite(Number(on)) && Number(on) > 0) {
    return Number(on);
  }
  return Number(line.price) || 0;
}

/**
 * Sync Disc% / Disc Amt / PRICE (net) / onPrice (list).
 * - edited `discountPct` → mode=percent; keep % exact; update Disc Amt + PRICE
 * - edited `discountAmt` → mode=amount; keep unit amt exact; update Disc% + PRICE
 * - edited `price` → net PRICE typed; if list (onPrice) exists, back-fill amount mode
 * - otherwise → honor mode; refresh derived side; PRICE stays net
 */
export function syncLineDiscount<T extends LineDiscountFields>(
  line: T,
  edited: 'discountPct' | 'discountAmt' | 'price' | null = null
): T & {
  totalQty: number;
  price: number;
  onPrice: number | null;
  discountPct: number;
  discount2Pct: number;
  discountAmt: number;
  discountInputMode: DiscountInputMode;
  lineBase: number;
  lineDiscountTotal: number;
  lineTotal: number;
  unitPriceWithVat: number;
} {
  const { totalQty } = lineGrossQtyPrice(line);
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

  let list = listUnitPrice(line);
  let net = Number(line.price) || 0;

  // Legacy rows: price was list, discount applied on top, onPrice unset.
  // Migrate once so PRICE becomes net without changing totals.
  // Use folded `pct` (not line.discountPct) so legacy %2 fold is preserved.
  if (
    edited == null &&
    (line.onPrice == null || !Number.isFinite(Number(line.onPrice))) &&
    (pct > 0 || unitAmt > 0) &&
    list > 0
  ) {
    // `price` currently = list; compute net from discount.
    if (mode === 'amount') {
      unitAmt = Math.max(0, unitAmt);
      if (unitAmt > list) unitAmt = round4(list);
      pct = list > 0 ? round4((unitAmt / list) * 100) : 0;
      net = round4(Math.max(0, list - unitAmt));
    } else {
      unitAmt = round4(list * (pct / 100));
      net = round4(list * (1 - pct / 100));
    }
  } else if (edited === 'discountAmt') {
    mode = 'amount';
    // Basis for a new/changed discount is existing list, else current PRICE (still list).
    list =
      line.onPrice != null && Number.isFinite(Number(line.onPrice)) && Number(line.onPrice) > 0
        ? Number(line.onPrice)
        : Number(line.price) || 0;
    unitAmt = Math.max(0, Number(line.discountAmt) || 0);
    if (list > 0 && unitAmt > list) unitAmt = round4(list);
    pct = list > 0 ? round4((unitAmt / list) * 100) : 0;
    net = round4(Math.max(0, list - unitAmt));
  } else if (edited === 'discountPct') {
    mode = 'percent';
    list =
      line.onPrice != null && Number.isFinite(Number(line.onPrice)) && Number(line.onPrice) > 0
        ? Number(line.onPrice)
        : Number(line.price) || 0;
    pct = Number(line.discountPct) || 0;
    if (pct < 0) pct = 0;
    unitAmt = round4(list * (pct / 100));
    net = round4(list * (1 - pct / 100));
  } else if (edited === 'price') {
    net = Math.max(0, Number(line.price) || 0);
    if (line.onPrice != null && Number.isFinite(Number(line.onPrice)) && Number(line.onPrice) > 0) {
      list = Number(line.onPrice);
      if (net > list) {
        // Net above list → treat as new list, clear discount.
        list = net;
        unitAmt = 0;
        pct = 0;
        mode = 'percent';
      } else {
        // Keep list; exact unit discount from PRICE edit.
        mode = 'amount';
        unitAmt = round4(Math.max(0, list - net));
        pct = list > 0 ? round4((unitAmt / list) * 100) : 0;
      }
    } else {
      list = net;
      unitAmt = 0;
      pct = 0;
      mode = 'percent';
    }
  } else if (mode === 'amount') {
    list = listUnitPrice(line);
    unitAmt = Math.max(0, Number(line.discountAmt) || 0);
    if (list > 0 && unitAmt > list) unitAmt = round4(list);
    pct = list > 0 ? round4((unitAmt / list) * 100) : 0;
    net = round4(Math.max(0, list - unitAmt));
  } else {
    list = listUnitPrice(line);
    // Keep folded `pct` when present.
    unitAmt = round4(list * (pct / 100));
    net = round4(list * (1 - pct / 100));
  }

  if (pct < 0) pct = 0;
  if (unitAmt < 0) unitAmt = 0;

  const hasDisc = unitAmt > 0 || pct > 0;
  const onPrice = hasDisc ? round4(list) : null;
  const priceOut = round4(Math.max(0, hasDisc ? net : Number(line.price) || net));

  // PRICE is net when discounted; totals from net unit × qty (discount before VAT).
  const lineBase = round4(priceOut * totalQty);
  const lineDiscountTotal = round4(Math.max(0, (onPrice ?? priceOut) - priceOut) * totalQty);
  const vatPct = Number(line.vatPct) || 0;
  const lineTotal = round4(lineBase + lineBase * (vatPct / 100));
  // All-in unit = TOTAL / qty; when qty is 0, fall back to PRICE × (1 + VAT%).
  const unitPriceWithVat =
    totalQty > 0 ? round4(lineTotal / totalQty) : round4(priceOut * (1 + vatPct / 100));

  return {
    ...line,
    totalQty,
    price: priceOut,
    onPrice,
    discountPct: pct,
    discount2Pct: 0,
    discountAmt: unitAmt,
    discountInputMode: mode,
    lineBase,
    lineDiscountTotal,
    lineTotal,
    unitPriceWithVat,
  };
}
