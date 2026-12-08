/** API verify: Disc Amt mode persists exact unit amount through save/reload. */
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

const OUT_DIR = path.resolve(
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp'
);
fs.mkdirSync(OUT_DIR, { recursive: true });
const API = process.env.ATLAS_API || 'http://127.0.0.1:3010/api/v1';

async function json(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status} ${url} ${JSON.stringify(body)}`);
  return body;
}

const unit = spawnSync('npx', ['--yes', 'tsx', 'python/_smoke_line_discount.ts'], {
  cwd: path.resolve('C:/Users/User/projects/ledgerline-erp'),
  encoding: 'utf8',
  shell: true,
});
console.log(unit.stdout || '');
if (unit.stderr) console.error(unit.stderr);
const unitOk = unit.status === 0;

const cases = [{ name: 'unit_smoke', ok: unitOk, detail: { exit: unit.status } }];

let apiOk = false;
let apiDetail = null;
try {
  const login = await json(`${API}/auth/login`, {
    method: 'POST',
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  });
  const token =
    login.token || login.data?.token || login.data?.accessToken || login.accessToken;
  const auth = { Authorization: `Bearer ${token}` };
  const accounts = await json(`${API}/accounts`, { headers: auth });
  const acct = (accounts.data || []).find((a) => a?.id && !a.isHeader) || accounts.data?.[0];
  const stock = await json(`${API}/stock-items?limit=20`, { headers: auth }).catch(async () => {
    const r = await json(`${API}/stock-items`, { headers: auth });
    return r;
  });
  const item = (stock.data || []).find((s) => s?.itemCode);
  if (!acct?.id || !item?.itemCode) throw new Error('missing account/item');

  const created = await json(`${API}/sales-orders`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      docType: 'sales_order',
      status: 'draft',
      customerAccountId: acct.id,
      lines: [
        {
          lineNo: 1,
          itemCode: item.itemCode,
          description: item.description || item.itemCode,
          qty: 2,
          frac: 0,
          pack: 1,
          price: 100,
          discountPct: 15.0015,
          discountAmt: 5,
          discountInputMode: 'amount',
          vatPct: 0,
        },
      ],
    }),
  });
  const id = created.data?.id;
  const loaded = await json(`${API}/sales-orders/${id}`, { headers: auth });
  const line = (loaded.data?.lines || [])[0];
  apiOk =
    Number(line?.discountAmt) === 5 &&
    String(line?.discountInputMode) === 'amount' &&
    Math.abs(Number(line?.price) - 95) < 0.0001 &&
    Math.abs(Number(line?.onPrice) - 100) < 0.0001 &&
    Math.abs(Number(line?.lineTotal) - 190) < 0.0001;
  apiDetail = {
    id,
    discountAmt: line?.discountAmt,
    discountPct: line?.discountPct,
    discountInputMode: line?.discountInputMode,
    price: line?.price,
    onPrice: line?.onPrice,
    lineTotal: line?.lineTotal,
    expect: { discountAmt: 5, mode: 'amount', price: 95, onPrice: 100, lineTotal: 190 },
  };
  await json(`${API}/sales-orders/${id}`, { method: 'DELETE', headers: auth }).catch(() => {});
  console.log((apiOk ? 'PASS' : 'FAIL') + '  api_persist_amt5', apiDetail);
} catch (e) {
  apiDetail = String(e?.message || e);
  console.log('FAIL  api_persist_amt5', apiDetail);
}
cases.push({ name: 'api_persist_amt5', ok: apiOk, detail: apiDetail });

const out = { cases, ok: cases.every((c) => c.ok), at: new Date().toISOString() };
fs.writeFileSync(path.join(OUT_DIR, 'line-discount-accuracy-verify.json'), JSON.stringify(out, null, 2));
console.log(out.ok ? 'DONE PASS' : 'DONE FAIL');
process.exit(out.ok ? 0 : 1);
