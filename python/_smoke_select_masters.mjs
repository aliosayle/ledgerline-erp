/** Smoke: warehouse CRUD + master lookups + form-facing list endpoints. */
import fs from 'fs';

const API = process.env.ATLAS_API || 'http://127.0.0.1:3010/api/v1';

async function json(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status} ${url} ${JSON.stringify(body)}`);
  return body;
}

const login = await json(`${API}/auth/login`, {
  method: 'POST',
  body: JSON.stringify({ username: 'admin', password: 'admin123' }),
});
const token = login.token || login.data?.token || login.data?.accessToken || login.accessToken;
if (!token) throw new Error(`login failed: ${JSON.stringify(login)}`);
const auth = { Authorization: `Bearer ${token}` };

const counts = {};
for (const k of ['jobs', 'departments', 'contacts', 'transaction_scopes']) {
  const r = await json(`${API}/masters/${k}`, { headers: auth });
  counts[k] = (r.data || []).length;
}
const wh = await json(`${API}/masters/warehouses`, { headers: auth });
counts.warehouses = (wh.data || []).length;
console.log('counts', counts);

const lookups = {};
for (const k of ['jobs', 'departments', 'contacts']) {
  const r = await json(`${API}/lookups/${k}`, { headers: auth });
  lookups[k] = (r.data || []).length;
}
const sites = await json(`${API}/stock-items/sites/search?limit=80`, { headers: auth });
lookups.sites = (sites.data || []).length;
console.log('lookups', lookups);
console.log('site sample', (sites.data || []).slice(0, 3));

const code = `T${Date.now().toString().slice(-6)}`;
const created = await json(`${API}/masters/warehouses`, {
  method: 'POST',
  headers: auth,
  body: JSON.stringify({ code, name: `TEST WH ${code}`, isActive: true, sortOrder: 9999 }),
});
console.log('created warehouse', created.data?.id, created.data?.code, created.data?.name);

const listed = await json(`${API}/masters/warehouses`, { headers: auth });
const found = (listed.data || []).some((r) => r.code === code);
console.log('appears in list', found);

const search = await json(
  `${API}/stock-items/sites/search?q=${encodeURIComponent(code)}&limit=20`,
  { headers: auth }
);
const inSearch = (search.data || []).some((r) => r.code === code);
console.log('appears in site search', inSearch, search.data);

await json(`${API}/masters/warehouses/${created.data.id}`, {
  method: 'DELETE',
  headers: auth,
});
console.log('deleted ok');

const out = {
  counts,
  lookups,
  createAppearsInList: found,
  createAppearsInSearch: inSearch,
  ok: found && inSearch && counts.jobs === 52 && counts.departments === 303 && counts.contacts === 54,
};
fs.writeFileSync(new URL('./_smoke_select_masters.json', import.meta.url), JSON.stringify(out, null, 2));
console.log('DONE', out.ok ? 'PASS' : 'FAIL');
