import fs from 'fs';

const API = process.env.ATLAS_API || 'http://127.0.0.1:3010/api/v1';
const FE = process.env.ATLAS_FE || 'http://127.0.0.1:5174';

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
const token = login.token || login.data?.token;
if (!token) {
  // try common shapes
  console.log('login keys', Object.keys(login), login);
}
const auth = { Authorization: `Bearer ${token || login.data?.accessToken || login.accessToken}` };

const kinds = ['jobs', 'departments', 'contacts', 'transaction_scopes'];
const counts = {};
for (const k of kinds) {
  const r = await json(`${API}/masters/${k}`, { headers: auth });
  counts[k] = (r.data || []).length;
  console.log('master', k, counts[k], 'sample', (r.data || []).slice(0, 3).map((x) => x.name || x.code));
}

for (const k of ['jobs', 'departments', 'contacts', 'transaction_types']) {
  const r = await json(`${API}/lookups/${k}`, { headers: auth });
  const names = (r.data || []).map((x) => x.name);
  console.log(
    'lookup',
    k,
    names.length,
    'has KINSHASA',
    names.includes('KINSHASA'),
    'has COMMERCIAL',
    names.includes('COMMERCIAL'),
    'has ALL',
    names.includes('ALL'),
    'sample',
    names.slice(0, 5)
  );
}

// CRUD smoke on jobs
const created = await json(`${API}/masters/jobs`, {
  method: 'POST',
  headers: auth,
  body: JSON.stringify({ name: 'SMOKE-JOB', code: 'SMOKE', notes: 'temp' }),
});
console.log('created', created.data?.id, created.data?.name);
const updated = await json(`${API}/masters/jobs/${created.data.id}`, {
  method: 'PUT',
  headers: auth,
  body: JSON.stringify({ notes: 'updated' }),
});
console.log('updated notes', updated.data?.notes);
await json(`${API}/masters/jobs/${created.data.id}`, {
  method: 'DELETE',
  headers: auth,
});
console.log('deleted ok');

fs.writeFileSync(
  new URL('./_smoke_voucher_masters.json', import.meta.url),
  JSON.stringify({ counts, loginOk: Boolean(token || login.data), fe: FE }, null, 2)
);
console.log('DONE');
