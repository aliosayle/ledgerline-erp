import { syncLineDiscount } from '../src/lib/lineDiscount';

function check(name: string, ok: boolean, detail?: unknown) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail != null ? ' — ' + JSON.stringify(detail) : ''));
  if (!ok) process.exitCode = 1;
}

const base = { qty: 1, frac: 0, pack: 1, price: 100, vatPct: 0 };

const a = syncLineDiscount({ ...base, discountPct: 50 }, 'discountPct');
check('pct50_amt50', a.discountAmt === 50 && a.discountPct === 50, a);

const b = syncLineDiscount({ ...base, discountAmt: 25 }, 'discountAmt');
check('amt25_pct25', b.discountPct === 25 && b.discountAmt === 25, b);

const c = syncLineDiscount({ ...base, discountPct: 50, discountAmt: 50, qty: 2 }, null);
check('qty2_keeps_pct_amt100', c.discountPct === 50 && c.discountAmt === 100 && c.totalQty === 2, c);

const d = syncLineDiscount({ ...base, discountPct: 10, discount2Pct: 10 }, null);
check('fold_legacy_pct2', Math.abs(d.discountPct - 19) < 0.001 && d.discount2Pct === 0, d);

const e = syncLineDiscount({ ...base, discountPct: 50 }, 'discountPct');
check('lineTotal_after_50pct', e.lineTotal === 50, e);

console.log(process.exitCode ? 'FAILED' : 'OK');
