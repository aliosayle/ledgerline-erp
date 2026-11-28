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

async function shot(page, name) {
  const p = path.join(MEDIA, name);
  await page.screenshot({ path: p, fullPage: false });
  console.log('shot', p);
  return p;
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
page.setDefaultTimeout(45000);

await page.goto('http://127.0.0.1:5174/login', { waitUntil: 'domcontentloaded' });
await page.fill('#username', 'admin');
await page.fill('#password', 'admin123');
await page.click('button[type="submit"]');
await page.waitForTimeout(900);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);

// Clear any leftover session active account
await page.evaluate(() => sessionStorage.removeItem('atlas-active-account'));
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(700);

await page.locator('.atlas-sidebar, aside, nav').getByText('Chart of Accounts', { exact: true }).first().click();
await page.waitForSelector('.dx-data-row', { timeout: 45000 });
await page.waitForTimeout(800);

// Prefer a real customer-like code over the "." root row (grid search only — not sidebar)
const search = page.locator('.erp-grid-host .dx-datagrid-search-panel input, .dx-datagrid .dx-datagrid-search-panel input').first();
if ((await search.count()) > 0) {
  await search.fill('411');
  await page.waitForTimeout(1200);
}
const rows = page.locator('.dx-datagrid-rowsview .dx-data-row');
const rowCount = await rows.count();
let clicked = false;
for (let i = 0; i < Math.min(rowCount, 40); i++) {
  const code = (
    await rows.nth(i).locator('td').first().innerText()
  )
    .replace(/\s+/g, ' ')
    .trim();
  if (code && code !== '.' && /411|4\d{2}/.test(code)) {
    await rows.nth(i).click();
    clicked = true;
    break;
  }
}
if (!clicked) {
  for (let i = 0; i < Math.min(rowCount, 40); i++) {
    const code = (await rows.nth(i).locator('td').first().innerText()).trim();
    if (code && code !== '.') {
      await rows.nth(i).click();
      clicked = true;
      break;
    }
  }
}
if (!clicked) await rows.first().click();
await page.waitForTimeout(500);

const selected = await page.evaluate(() => {
  const row = document.querySelector('.dx-datagrid-rowsview .dx-data-row.dx-selection');
  if (!row) return null;
  const cells = [...row.querySelectorAll('td')].map((td) =>
    (td.textContent || '').replace(/\s+/g, ' ').trim()
  );
  const chip = document.querySelector('header')?.textContent || '';
  return { cells: cells.slice(0, 4), chip, storage: sessionStorage.getItem('atlas-active-account') };
});
check('coa-row-selected', !!selected?.cells?.length, JSON.stringify(selected?.cells));
check('header-chip-visible', /Account:/i.test(selected?.chip || ''), selected?.chip?.slice(0, 120));
check('session-stored', !!selected?.storage, selected?.storage?.slice(0, 120));
await shot(page, 'account-preselect-coa-chip.png');

const stored = selected?.storage ? JSON.parse(selected.storage) : null;
const expectCode = stored?.code || '';

// Open Sales Order from sidebar
await page.getByText('Sales Order', { exact: true }).first().click();
await page.waitForSelector('.atlas-so-form, .atlas-so-host', { timeout: 25000 });
await page.waitForTimeout(1200);

const soFilled = await page.evaluate((code) => {
  const host = document.querySelector('.atlas-so-form, .atlas-so-host');
  const text = host?.textContent || '';
  const inputs = [...document.querySelectorAll('.atlas-so-form input.dx-texteditor-input')].map(
    (el) => (el.value || '').trim()
  );
  const storage = sessionStorage.getItem('atlas-active-account');
  const header = document.querySelector('header')?.textContent || '';
  return {
    hasCodeInForm: code ? text.includes(code) || inputs.some((v) => v.includes(code)) : false,
    inputs: inputs.slice(0, 8),
    headerHasChip: /Account:/i.test(header),
    storage,
  };
}, expectCode);
check('so-account-prefilled', soFilled.hasCodeInForm, JSON.stringify(soFilled));
await shot(page, 'account-preselect-so-filled.png');

// Clear via chip ×
const clearBtn = page.locator('header button[aria-label="Clear active account"]');
check('clear-btn-present', (await clearBtn.count()) > 0);
if ((await clearBtn.count()) > 0) {
  await clearBtn.click();
  await page.waitForTimeout(400);
}
const afterClear = await page.evaluate(() => ({
  storage: sessionStorage.getItem('atlas-active-account'),
  header: document.querySelector('header')?.textContent || '',
}));
check('cleared-storage', !afterClear.storage, afterClear.storage || 'null');
check('cleared-chip', !/Account:/i.test(afterClear.header), afterClear.header.slice(0, 80));
await shot(page, 'account-preselect-cleared.png');

// Remount Sales Order — should be blank
await page.getByText('Sales Order', { exact: true }).first().click();
await page.waitForTimeout(1200);
const soBlank = await page.evaluate((code) => {
  const host = document.querySelector('.atlas-so-form, .atlas-so-host');
  const text = host?.textContent || '';
  // Account SelectBox empty display (placeholder / empty value)
  const accountEditors = [...document.querySelectorAll('.atlas-so-form .dx-selectbox input.dx-texteditor-input')];
  const firstVal = accountEditors[0]?.value?.trim() || '';
  return {
    firstAccountInput: firstVal,
    stillHasCode: code ? text.includes(code) && firstVal.includes(code) : false,
    textSnippet: text.slice(0, 200),
  };
}, expectCode);
check(
  'so-blank-after-clear',
  !soBlank.firstAccountInput || !expectCode || !soBlank.firstAccountInput.includes(expectCode),
  JSON.stringify(soBlank)
);
await shot(page, 'account-preselect-so-blank.png');

fs.writeFileSync(
  path.join(MEDIA, 'account-preselect-smoke.json'),
  JSON.stringify(report, null, 2)
);
console.log(JSON.stringify(report, null, 2));
await browser.close();
process.exit(report.ok ? 0 : 1);
