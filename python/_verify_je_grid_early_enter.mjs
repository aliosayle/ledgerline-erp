/** Verify JE Acc # early Enter waits for search then selects (like SO ITEM). */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const MEDIA =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(MEDIA, { recursive: true });

const report = { ok: true, checks: [], at: new Date().toISOString() };
function check(n, p, d = '') {
  report.checks.push({ name: n, pass: !!p, detail: d });
  if (!p) report.ok = false;
  console.log((p ? 'PASS' : 'FAIL') + '  ' + n + (d ? ' — ' + d : ''));
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
page.setDefaultTimeout(45000);

await page.goto('http://127.0.0.1:5174/login', { waitUntil: 'domcontentloaded' });
await page.fill('#username', 'admin');
await page.fill('#password', 'admin123');
await page.click('button[type=submit]');
await page.waitForTimeout(800);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(700);

const side = page.locator('aside, nav').first();
const jeBtn = side.locator('button, a').filter({ hasText: /^Journal Entry$/i }).first();
if (!(await jeBtn.isVisible().catch(() => false))) {
  await side.locator('button, a').filter({ hasText: /^Accounts$/i }).first().click();
  await page.waitForTimeout(400);
}
await jeBtn.click();
await page.waitForSelector('.atlas-je-lines .dx-datagrid-rowsview, .atlas-so-form .dx-datagrid-rowsview', {
  timeout: 25000,
});
await page.waitForTimeout(1200);

const headers = await page.evaluate(() =>
  [...document.querySelectorAll('.atlas-so-form .dx-datagrid-headers .dx-header-row > td')].map(
    (td) => (td.textContent || '').replace(/\+/g, '').trim()
  )
);
const accIdx = headers.findIndex((t) => /^Acc\s*#/i.test(t));
check('acc_col_found', accIdx >= 0, JSON.stringify(headers));
if (accIdx < 0) {
  console.log('FLOW_FAIL je-early-enter');
  fs.writeFileSync(path.join(MEDIA, 'form-grid-je-early-enter-verify.json'), JSON.stringify(report, null, 2));
  await browser.close();
  process.exit(1);
}

// Resolve a real postable account code via API (avoid opening Acc list — that pollutes DX items).
const sampleCode = await page.evaluate(async () => {
  const token =
    localStorage.getItem('token') ||
    localStorage.getItem('access_token') ||
    sessionStorage.getItem('token') ||
    '';
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const tryUrls = [
    '/api/v1/accounts/search?q=101&limit=10&postableOnly=1&scope=transact',
    '/api/v1/accounts/search?limit=20&postableOnly=1&scope=transact',
  ];
  for (const url of tryUrls) {
    try {
      const res = await fetch(url, { headers });
      const j = await res.json();
      const rows = Array.isArray(j) ? j : j.data || j.items || [];
      const hit = rows.find(
        (a) => a?.code && /^[A-Za-z0-9][A-Za-z0-9._-]{2,}$/.test(String(a.code)) && String(a.code) !== '.'
      );
      if (hit?.code) return String(hit.code);
    } catch {
      /* try next */
    }
  }
  return '1010001';
});
check('sample_acc_code', !!sampleCode, sampleCode || 'none');

let delayMs = 650;
await page.route('**/api/**/account**', async (route) => {
  if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
  await route.continue();
});

const rows = () =>
  page.locator(
    '.atlas-je-lines .dx-datagrid-rowsview .dx-data-row, .atlas-so-body .dx-datagrid-rowsview .dx-data-row'
  );
await rows().first().locator(':scope > td').nth(accIdx).dblclick();
await page.waitForTimeout(150);
const typeCode = String(sampleCode);
await page.keyboard.type(typeCode, { delay: 15 });
await page.keyboard.press('Enter'); // early Enter while search pending
await page.waitForTimeout(2200);
delayMs = 0;

const after = await page.evaluate((idx) => {
  const rowsEl = [
    ...document.querySelectorAll(
      '.atlas-je-lines .dx-datagrid-rowsview .dx-data-row, .atlas-so-body .dx-datagrid-rowsview .dx-data-row'
    ),
  ];
  const tds = rowsEl[0]?.querySelectorAll(':scope > td') || [];
  const accText = (tds[idx]?.textContent || '').replace(/\s+/g, ' ').trim();
  const active = document.activeElement;
  const inputVal =
    active && active.matches?.('input.dx-texteditor-input') ? String(active.value) : null;
  const popup = !!document.querySelector(
    '.dx-selectbox-popup-wrapper:not(.dx-state-invisible), .dx-dropdowneditor-overlay:not(.dx-state-invisible)'
  );
  const headers = [
    ...document.querySelectorAll('.atlas-so-form .dx-datagrid-headers .dx-header-row > td'),
  ].map((td) => (td.textContent || '').replace(/\+/g, '').trim());
  const td = active?.closest?.('td');
  const row = active?.closest?.('.dx-data-row');
  let col = -1;
  if (row && td) col = [...row.children].indexOf(td);
  return { accText, inputVal, popup, activeHeader: headers[col] || null };
}, accIdx);

const codeRe = new RegExp(typeCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
check(
  'early_enter_selects_acc',
  codeRe.test(after.accText) || codeRe.test(String(after.inputVal || '')),
  JSON.stringify({ typeCode, ...after })
);
check('acc_cell_not_empty', !!(after.accText || after.inputVal), JSON.stringify(after));

await page.screenshot({
  path: path.join(MEDIA, 'form-grid-je-early-enter-acc.png'),
  fullPage: false,
});

await page.keyboard.press('Enter');
await page.waitForTimeout(550);
const after2 = await page.evaluate((idx) => {
  const rowsEl = [
    ...document.querySelectorAll(
      '.atlas-je-lines .dx-datagrid-rowsview .dx-data-row, .atlas-so-body .dx-datagrid-rowsview .dx-data-row'
    ),
  ];
  const tds = rowsEl[0]?.querySelectorAll(':scope > td') || [];
  const accText = (tds[idx]?.textContent || '').replace(/\s+/g, ' ').trim();
  const active = document.activeElement;
  const headers = [
    ...document.querySelectorAll('.atlas-so-form .dx-datagrid-headers .dx-header-row > td'),
  ].map((td) => (td.textContent || '').replace(/\+/g, '').trim());
  const td = active?.closest?.('td');
  const row = active?.closest?.('.dx-data-row');
  let col = -1;
  if (row && td) col = [...row.children].indexOf(td);
  return { accText, activeHeader: headers[col] || null, col };
}, accIdx);

check('acc_kept_after_second_enter', codeRe.test(after2.accText), JSON.stringify(after2));
check(
  'second_enter_leaves_acc',
  after2.col !== accIdx && !/^Acc\s*#/i.test(String(after2.activeHeader || '')),
  JSON.stringify(after2)
);

fs.writeFileSync(
  path.join(MEDIA, 'form-grid-je-early-enter-verify.json'),
  JSON.stringify(report, null, 2)
);
console.log(report.ok ? 'FLOW_OK je-early-enter' : 'FLOW_FAIL je-early-enter');
await browser.close();
process.exit(report.ok ? 0 : 1);
