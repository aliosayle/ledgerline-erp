import { syncLineDiscount } from '../src/lib/lineDiscount';

function check(name: string, ok: boolean, detail?: unknown) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail != null ? ' — ' + JSON.stringify(detail) : ''));
  if (!ok) process.exitCode = 1;
}

const base = { qty: 2, frac: 0, pack: 1, price: 100, vatPct: 0 };

// Percent mode: keep % exact; unit amt derived; line = price*(1-d)*qty
const a = syncLineDiscount({ ...base, discountPct: 5 }, 'discountPct');
check('pct5_stays_5', a.discountPct === 5 && a.discountInputMode === 'percent', a);
check('pct5_unit_amt_5', a.discountAmt === 5, a);
check('pct5_line_base_190', a.lineBase === 190 && a.lineTotal === 190, a);
check('pct5_formula', Math.abs(a.lineBase - base.price * (1 - 0.05) * base.qty) < 1e-9, a.lineBase);

// Amount mode: keep unit amt exact (no 4.999 churn)
const b = syncLineDiscount({ ...base, discountAmt: 5 }, 'discountAmt');
check('amt5_stays_5', b.discountAmt === 5 && b.discountInputMode === 'amount', b);
check('amt5_line_base_190', b.lineBase === 190, b);

// Round-trip: amount mode then qty/price recalc must NOT rewrite amount
const c0 = syncLineDiscount({ ...base, discountAmt: 5 }, 'discountAmt');
const c1 = syncLineDiscount({ ...c0, qty: 3 }, null);
check('amt5_survives_qty_change', c1.discountAmt === 5 && c1.discountInputMode === 'amount', c1);
check('amt5_qty3_base_285', c1.lineBase === 285, c1);

// Awkward float: amount that would churn if rewritten via %
const d0 = syncLineDiscount({ qty: 1, pack: 1, frac: 0, price: 33.33, discountAmt: 5, vatPct: 0 }, 'discountAmt');
const d1 = syncLineDiscount({ ...d0 }, null);
check('amt5_no_churn_on_33_33', d1.discountAmt === 5, d1);

// Percent mode survives qty change; amt refreshed from %
const e0 = syncLineDiscount({ ...base, discountPct: 5 }, 'discountPct');
const e1 = syncLineDiscount({ ...e0, qty: 4 }, null);
check('pct5_survives_qty', e1.discountPct === 5 && e1.discountAmt === 5, e1);
check('pct5_qty4_base_380', e1.lineBase === 380, e1);

// Legacy fold
const f = syncLineDiscount({ ...base, discountPct: 10, discount2Pct: 10 }, null);
check('fold_legacy_pct2', Math.abs(f.discountPct - 19) < 0.001 && f.discount2Pct === 0, f);

console.log(process.exitCode ? 'FAILED' : 'OK');
