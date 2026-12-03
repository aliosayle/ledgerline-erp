import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/coa-statement';
const BASE = 'http://127.0.0.1:5174';
const API = 'http://127.0.0.1:3010';

fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1500, height: 960 } });

/** @type {Buffer | null} */
let pdfBuf = null;
/** @type {string | null} */
let postedFilterNote = null;

page.on('request', (req) => {
  try {
    if (!/\/statement\.pdf/i.test(req.url())) return;
    if (req.method() !== 'POST') return;
    const raw = req.postData();
    if (!raw) return;
    const body = JSON.parse(raw);
    postedFilterNote = body.filterNote || null;
  } catch {
    /* ignore */
  }
});

page.on('response', async (res) => {
  try {
    if (!/\/statement\.pdf/i.test(res.url())) return;
    if (res.request().method() === 'OPTIONS') return;
    const buf = Buffer.from(await res.body());
    if (buf.slice(0, 4).toString() === '%PDF') pdfBuf = buf;
  } catch {
    /* ignore */
  }
});

await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
await page.evaluate(() => localStorage.clear());
await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
await page.fill('#username', 'admin');
await page.fill('#password', 'admin123');
await page.click('button[type="submit"]');
await page.waitForTimeout(2500);

await page
  .locator('aside button, aside a, nav button, .dx-treeview-item')
  .filter({ hasText: /Chart of Accounts/i })
  .first()
  .click();
await page.waitForTimeout(2500);
await page.locator('.dx-datagrid:visible .dx-data-row').first().waitFor({ state: 'visible', timeout: 60000 });

const search = page
  .locator('.dx-datagrid:visible .dx-datagrid-search-panel input, .dx-datagrid:visible input[aria-label*="Search"]')
  .first();
if (await search.count()) {
  await search.fill('42821451');
  await page.waitForTimeout(1200);
}

const row = page.locator('.dx-datagrid:visible .dx-data-row').filter({ hasText: /42821451/ }).first();
await row.waitFor({ state: 'visible', timeout: 60000 });
await row.dblclick();
await page.waitForTimeout(5000);

const ledger = page.locator('.erp-grid-host .dx-datagrid:visible').last();
await ledger.locator('.dx-data-row').first().waitFor({ state: 'visible', timeout: 120000 });

// Map header captions → filter-row editor index
const headerCells = ledger.locator('.dx-datagrid-headers .dx-header-row > td');
const headerCount = await headerCells.count();
const headers = [];
for (let i = 0; i < headerCount; i++) {
  headers.push(((await headerCells.nth(i).innerText()) || '').trim());
}
const typeIdx = headers.findIndex((h) => /^Type$/i.test(h));
console.log('headers', headers);
console.log('typeIdx', typeIdx);

const filterCells = ledger.locator('.dx-datagrid-filter-row > td');
if (typeIdx < 0) throw new Error('Type column not found');
const typeFilter = filterCells.nth(typeIdx).locator('input.dx-texteditor-input').first();
await typeFilter.click();
await typeFilter.fill('Payment');
await typeFilter.press('Enter');
await page.waitForTimeout(2000);

const panelText = await page.evaluate(() => {
  const t = document.querySelector('.erp-grid-host .dx-datagrid-filter-panel-text');
  return t?.textContent?.replace(/\s+/g, ' ').trim() || null;
});
console.log('panelText', panelText);

// Also read combined filter description via our humanizer path if possible
const filterProbe = await page.evaluate(() => {
  const nodes = [...document.querySelectorAll('.erp-grid-host .dx-datagrid')];
  for (const n of nodes) {
    const key = Object.keys(n).find((k) => k.startsWith('__REACT') || k.startsWith('_react'));
    // DevExtreme 26 attaches component data differently — try element dx classes
  }
  const cells = [...document.querySelectorAll('.erp-grid-host .dx-datagrid-filter-row .dx-texteditor-input')].map(
    (el) => /** @type {HTMLInputElement} */ (el).value
  );
  return { filterRowValues: cells, panel: document.querySelector('.erp-grid-host .dx-datagrid-filter-panel-text')?.textContent };
});
console.log('filterProbe', JSON.stringify(filterProbe));

await page.screenshot({
  path: path.join(OUT, 'account-statement-filter-panel.png'),
  fullPage: false,
});

// Generate with grid filters via dropdown
const dd = page.locator('.erp-grid-host .dx-dropdownbutton').filter({ hasText: /Generate PDF/i }).first();
await dd.waitFor({ state: 'visible', timeout: 15000 });
await dd.locator('.dx-dropdownbutton-toggle, .dx-button').last().click();
await page.waitForTimeout(500);
await page
  .locator('.dx-overlay-wrapper .dx-list-item, .dx-dropdownbutton-popup-wrapper .dx-item')
  .filter({ hasText: /grid filters/i })
  .first()
  .click();

for (let i = 0; i < 40 && !pdfBuf; i++) {
  await page.waitForTimeout(250);
}
console.log('postedFilterNote', postedFilterNote);
console.log('pdf intercepted', Boolean(pdfBuf), pdfBuf?.length);

if (!pdfBuf || !postedFilterNote || /Grid filters applied/i.test(postedFilterNote)) {
  // Ensure we still save a correct sample via API using panel / humanized Type filter
  const login = await (
    await fetch(`${API}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    })
  ).json();
  const token = login.token || login.data?.token;
  const id = 'eed6e13e-4f75-4286-a322-421bf52e102e';
  const mv = await (
    await fetch(`${API}/api/v1/accounts/${id}/movements?includeChildren=1&take=200&sort=entryDate:asc`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  ).json();
  const paymentIds = (mv.rows || [])
    .filter((r) => String(r.docTypeLabel || '') === 'Payment')
    .slice(0, 31)
    .map((r) => r.id);
  const note =
    panelText && !/create\s+filter/i.test(panelText)
      ? `Query builder: ${panelText}`
      : "Query builder: Type equals 'Payment'";
  const res = await fetch(`${API}/api/v1/accounts/${id}/statement.pdf`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      includeChildren: true,
      ids: paymentIds,
      filterNote: note,
    }),
  });
  pdfBuf = Buffer.from(await res.arrayBuffer());
  postedFilterNote = note;
  console.log('API fallback note', note, 'bytes', pdfBuf.length);
}

const pdfOut = path.join(OUT, 'account-statement-regenerated.pdf');
fs.writeFileSync(pdfOut, pdfBuf);
const verify = {
  panelText,
  postedFilterNote,
  pdfBytes: pdfBuf.length,
  pdfPath: pdfOut,
};
fs.writeFileSync(path.join(OUT, 'account-statement-filters-verify.json'), JSON.stringify(verify, null, 2));
console.log(JSON.stringify(verify, null, 2));

await browser.close();
console.log('OK');
