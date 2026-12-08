/** Verify Items Statement returns partyName for SI movements. */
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

const report = { ok: true, checks: [], at: new Date().toISOString() };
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

const items = await json(`${API}/stock-items?limit=20`, { headers: auth }).catch(async () =>
  json(`${API}/stock-items`, { headers: auth })
);
const item = (items.data || []).find((r) => r?.itemCode) || items.data?.[0];
check('has_item', !!item?.itemCode, item?.itemCode || '');

const mov = await json(
  `${API}/stock-items/by-code/${encodeURIComponent(item.itemCode)}/movements?limit=50`,
  { headers: auth }
);
const rows = mov.data || mov.rows || [];
check('has_movements', rows.length > 0, String(rows.length));

const withParty = rows.filter((r) => r.partyName || r.partyCode);
const sample = rows.slice(0, 5).map((r) => ({
  docType: r.docType,
  docNo: r.docNo,
  partyCode: r.partyCode,
  partyName: r.partyName,
  partyAccountName: r.partyAccountName,
}));
check(
  'party_fields_present',
  rows.some((r) => 'partyName' in r || 'partyCode' in r),
  JSON.stringify(sample)
);
check(
  'si_or_pi_has_client_text',
  withParty.length > 0 || !rows.some((r) => /sales|purchase/i.test(String(r.docType || ''))),
  `withParty=${withParty.length} sample=${JSON.stringify(withParty.slice(0, 3))}`
);

fs.writeFileSync(`${MEDIA}/items-statement-party-verify.json`, JSON.stringify({ ...report, sample, withParty: withParty.slice(0, 5) }, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);
