import { syncLineDiscount } from '../src/lib/lineDiscount';

function check(name: string, ok: boolean, detail?: unknown) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail != null ? ' — ' + JSON.stringify(detail) : ''));
  if (!ok) process.exitCode = 1;
}

const base = { qty: 2, frac: 0, pack: 1, price: 100, vatPct: 0 };

// Percent mode: keep % exact; PRICE becomes net 95; line = 95*qty
const a = syncLineDiscount({ ...base, discountPct: 5 }, 'discountPct');
check('pct5_stays_5', a.discountPct === 5 && a.discountInputMode === 'percent', a);
check('pct5_unit_amt_5', a.discountAmt === 5, a);
check('pct5_price_net_95', a.price === 95 && a.onPrice === 100, a);
check('pct5_line_base_190', a.lineBase === 190 && a.lineTotal === 190, a);
check('pct5_formula', Math.abs(a.lineBase - 95 * base.qty) < 1e-9, a.lineBase);

// Amount mode: keep unit amt exact; PRICE net
const b = syncLineDiscount({ ...base, discountAmt: 5 }, 'discountAmt');
check('amt5_stays_5', b.discountAmt === 5 && b.discountInputMode === 'amount', b);
check('amt5_price_net_95', b.price === 95 && b.onPrice === 100, b);
check('amt5_line_base_190', b.lineBase === 190, b);

// Round-trip: amount mode then qty change must NOT rewrite amount; PRICE stays net
const c0 = syncLineDiscount({ ...base, discountAmt: 5 }, 'discountAmt');
const c1 = syncLineDiscount({ ...c0, qty: 3 }, null);
check('amt5_survives_qty_change', c1.discountAmt === 5 && c1.discountInputMode === 'amount', c1);
check('amt5_price_stays_95', c1.price === 95 && c1.onPrice === 100, c1);
check('amt5_qty3_base_285', c1.lineBase === 285, c1);

// Awkward float: amount that would churn if rewritten via %
const d0 = syncLineDiscount({ qty: 1, pack: 1, frac: 0, price: 33.33, discountAmt: 5, vatPct: 0 }, 'discountAmt');
const d1 = syncLineDiscount({ ...d0 }, null);
check('amt5_no_churn_on_33_33', d1.discountAmt === 5 && d1.price === 28.33, d1);

// Percent mode survives qty; PRICE stays net
const e0 = syncLineDiscount({ ...base, discountPct: 5 }, 'discountPct');
const e1 = syncLineDiscount({ ...e0, qty: 4 }, null);
check('pct5_survives_qty', e1.discountPct === 5 && e1.discountAmt === 5 && e1.price === 95, e1);
check('pct5_qty4_base_380', e1.lineBase === 380, e1);

// VAT on discounted unit
const v = syncLineDiscount({ qty: 2, pack: 1, frac: 0, price: 100, discountPct: 10, vatPct: 16 }, 'discountPct');
check('vat_on_net', v.price === 90 && Math.abs(v.lineTotal - 90 * 2 * 1.16) < 0.01, v);
check(
  'unit_w_vat_equals_total_over_qty',
  Math.abs(v.unitPriceWithVat - v.lineTotal / v.totalQty) < 1e-9 &&
    Math.abs(v.unitPriceWithVat - 90 * 1.16) < 0.01,
  { unitPriceWithVat: v.unitPriceWithVat, lineTotal: v.lineTotal, totalQty: v.totalQty }
);
const z = syncLineDiscount({ qty: 0, pack: 1, frac: 0, price: 100, discountPct: 10, vatPct: 16 }, 'discountPct');
check(
  'unit_w_vat_zero_qty_fallback',
  Math.abs(z.unitPriceWithVat - 90 * 1.16) < 0.01,
  z
);

// Legacy fold
const f = syncLineDiscount({ ...base, discountPct: 10, discount2Pct: 10 }, null);
check('fold_legacy_pct2', Math.abs(f.discountPct - 19) < 0.001 && f.discount2Pct === 0 && f.price < 100, f);

console.log(process.exitCode ? 'FAILED' : 'OK');
