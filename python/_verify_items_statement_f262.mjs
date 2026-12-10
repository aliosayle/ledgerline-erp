/** Verify Items Statement F262 Client = POS account names (not VENTE / 7010002). */
import fs from 'fs';

const MEDIA =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(MEDIA, { recursive: true });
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

const report = {
  ok: true,
  itemCode: 'F262',
  checks: [],
  at: new Date().toISOString(),
};
function check(n, p, d = '') {
  report.checks.push({ name: n, pass: !!p, detail: d });
  if (!p) report.ok = false;
  console.log((p ? 'PASS' : 'FAIL') + '  ' + n + (d ? ' — ' + d : ''));
}

const login = await json(`${API}/auth/login`, {
  method: 'POST',
  body: JSON.stringify({ username: 'admin', password: 'admin123' }),
});
const token = login.token || login.data?.token || login.data?.accessToken || login.accessToken;
const auth = { Authorization: `Bearer ${token}` };

const mov = await json(
  `${API}/stock-items/by-code/F262/movements?limit=50`,
  { headers: auth }
);
const rows = mov.data || mov.rows || [];
check('has_movements', rows.length > 0, String(rows.length));

const sales = rows.filter((r) => String(r.docType || '').includes('sales'));
const sample = rows.map((r) => ({
  docType: r.docType,
  typeLabel: r.typeLabel,
  docNo: r.docNo,
  partyCode: r.partyCode,
  partyName: r.partyName,
  unitPrice: r.unitPrice,
  discountPct: r.discountPct,
  packQty: r.packQty,
  vatPct: r.vatPct,
  balance: r.balance,
  invNote: r.invNote,
  siteFrom: r.siteFrom,
  siteTo: r.siteTo,
}));

const badVente = sales.filter((r) => {
  const n = String(r.partyName || '').trim().toUpperCase();
  return n === 'VENTE' || n === 'VENTE MARKETING' || n === 'SALES $';
});
const badCode = sales.filter((r) => String(r.partyCode || '') === '7010002');
const goodNames = sales.filter((r) => /CAISSE|GENERAL/i.test(String(r.partyName || '')));

check('no_vente_as_client', badVente.length === 0, JSON.stringify(badVente.map((r) => r.partyName)));
check('no_clearing_party_code', badCode.length === 0, JSON.stringify(badCode.map((r) => r.docNo)));
check('sales_have_caisse_names', goodNames.length === sales.length && sales.length > 0, `good=${goodNames.length}/${sales.length}`);
check(
  'minerva_fields_present',
  rows.every((r) => 'unitPrice' in r && 'invNote' in r && 'typeLabel' in r && 'balance' in r),
  'unitPrice/invNote/typeLabel/balance'
);
check(
  'adjust_general_stock',
  rows
    .filter((r) => /adjust|opening|transfer/i.test(String(r.docType || '')))
    .every((r) => !r.partyName || /GENERAL STOCK/i.test(String(r.partyName))),
  ''
);

fs.writeFileSync(
  `${MEDIA}/items-statement-f262-verify.json`,
  JSON.stringify({ ...report, sample }, null, 2)
);
console.log(JSON.stringify({ ok: report.ok, salesSample: sample.filter((s) => /sales/i.test(s.docType)).slice(0, 5) }, null, 2));
process.exit(report.ok ? 0 : 1);
