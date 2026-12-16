/** Proof: ATLAS Items Statement Minerva look — toolbar warehouse (no checkbox). */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT = path.resolve(
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/items-statement'
);
fs.mkdirSync(OUT, { recursive: true });
const BASE = process.env.ATLAS_UI || 'http://127.0.0.1:5174';
const API = process.env.ATLAS_API || 'http://127.0.0.1:3010/api/v1';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });

await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
await page.evaluate(() => {
  localStorage.clear();
  sessionStorage.clear();
});
await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
await page.waitForSelector('#username', { timeout: 20000 });
await page.fill('#username', 'admin');
await page.fill('#password', 'admin123');
await page.click('button[type="submit"]');
await page.waitForTimeout(2500);

await page.locator('aside').getByText(/^Items$/i).first().click();
await page.waitForTimeout(3500);

const listTab = page.locator('.accounts-view-tabs button').filter({ hasText: /^List$/i }).first();
if (await listTab.isVisible().catch(() => false)) await listTab.click();
await page.waitForTimeout(1000);

const search = page.locator('.dx-datagrid-search-panel input').first();
await search.waitFor({ timeout: 30000 });
await search.fill('F003');
await page.waitForTimeout(1500);

const row = page.locator('.dx-datagrid:visible .dx-data-row').filter({ hasText: 'F003' }).first();
await row.waitFor({ timeout: 20000 });
await row.dblclick();
await page.waitForTimeout(3500);

await page.locator('.accounts-view-tabs button').filter({ hasText: /Statement/i }).first().click();
await page.waitForTimeout(2500);

// No separate Only Ware House row — depot lives in Statement toolbar
const onlyLabelCount = await page.getByText('Only Ware House', { exact: true }).count();
const toolbarSelect = page.locator('.atlas-items-statement-grid .dx-selectbox').first();
await toolbarSelect.waitFor({ state: 'attached', timeout: 15000 });
await toolbarSelect.scrollIntoViewIfNeeded().catch(() => {});

await page.screenshot({ path: path.join(OUT, 'atlas-f003-statement-all.png'), fullPage: false });

const pink = await page.locator('.atlas-stmt-row-sales').count();
const green = await page.locator('.atlas-stmt-row-transfer').count();
console.log('tones', { pink, green, onlyLabelCount });

// Select DEPOT BOSINGA from toolbar SelectBox
await toolbarSelect.click();
await page.waitForTimeout(500);
const visibleInput = toolbarSelect.locator('input:not([type=hidden])').first();
if (await visibleInput.count()) {
  await visibleInput.fill('BOSINGA');
} else {
  await page.keyboard.type('BOSINGA', { delay: 40 });
}
await page.waitForTimeout(1000);
const opt = page.locator('.dx-overlay-wrapper .dx-list-item').filter({ hasText: /BOSINGA/i }).first();
if (await opt.count()) await opt.click();
else await page.keyboard.press('Enter');
await page.waitForTimeout(3000);

await page.screenshot({
  path: path.join(OUT, 'atlas-f003-only-warehouse-bosinga.png'),
  fullPage: false,
});

const greenAfter = await page.locator('.atlas-stmt-row-transfer').count();
const salesAfter = await page.locator('.atlas-stmt-row-sales').count();
const rowCount = await page.locator('.atlas-items-statement-grid .dx-data-row').count();
const siteText = await toolbarSelect.innerText().catch(() => '');
console.log('after warehouse', { rowCount, greenAfter, salesAfter, siteText, onlyLabelCount });

// Clear warehouse → all sites again
const clearBtn = toolbarSelect.locator('.dx-clear-button-area, .dx-icon-clear').first();
if (await clearBtn.count()) {
  await clearBtn.click({ force: true });
  await page.waitForTimeout(2500);
}
await page.screenshot({
  path: path.join(OUT, 'atlas-f003-warehouse-cleared-all.png'),
  fullPage: false,
});
const afterClear = await page.locator('.atlas-items-statement-grid .dx-data-row').count();
const salesAfterClear = await page.locator('.atlas-stmt-row-sales').count();

const login = await (
  await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  })
).json();
const token = login.token || login.data?.token || login.data?.accessToken || login.accessToken;
const wh = await (
  await fetch(`${API}/stock-items/by-code/F003/movements?limit=50&siteCode=102`, {
    headers: { Authorization: `Bearer ${token}` },
  })
).json();

const verify = {
  at: new Date().toISOString(),
  onlyWareHouseLabelPresent: onlyLabelCount > 0,
  toolbarWarehouseSelect: true,
  tonesBefore: { sales: pink, transfer: green },
  afterBosinga: { rowCount, greenAfter, salesAfter, siteText },
  afterClear: { rowCount: afterClear, salesAfterClear },
  apiWh102Count: (wh.data || []).length,
  hardRefreshNote: 'At http://127.0.0.1:5174 (or LAN :5174) press Ctrl+Shift+R so HMR/CSS reload cleanly.',
};
fs.writeFileSync(path.join(OUT, 'atlas-f003-statement-verify.json'), JSON.stringify(verify, null, 2));
console.log('wrote', OUT, verify);
await browser.close();
