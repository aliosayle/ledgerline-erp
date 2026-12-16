/** Proof: ATLAS Items Statement Minerva look (F003 + Only Warehouse Bosinga). */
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

const stmtTab = page.locator('.accounts-view-tabs button').filter({ hasText: /Statement/i }).first();
await stmtTab.click();
await page.waitForTimeout(2500);

await page.screenshot({ path: path.join(OUT, 'atlas-f003-statement-all.png'), fullPage: false });

// Headers check
const headers = await page.locator('.atlas-items-statement-grid .dx-header-row td, .atlas-items-statement-grid .dx-header-row .dx-datagrid-text-content').allTextContents();
console.log('headers', headers.map((h) => h.trim()).filter(Boolean));

const pink = await page.locator('.atlas-stmt-row-sales').count();
const green = await page.locator('.atlas-stmt-row-transfer').count();
console.log('tones sales/transfer', pink, green);

// Enable Only Ware House → DEPOT BOSINGA via session + full reload
await page.evaluate(() => {
  sessionStorage.setItem(
    'ledgerline-stock-statement-only-warehouse',
    JSON.stringify({ only: true, siteCode: '102' })
  );
  // Keep nav ids so Statement reopens on F003 after reload
  const ids = sessionStorage.getItem('ledgerline-stock-statement-nav-ids');
  console.log('nav ids', ids);
});
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(2500);
await page.locator('aside').getByText(/^Items$/i).first().click();
await page.waitForTimeout(3000);
// Ensure F003 selected: search + dblclick again
const listTab2 = page.locator('.accounts-view-tabs button').filter({ hasText: /^List$/i }).first();
if (await listTab2.isVisible().catch(() => false)) await listTab2.click();
await page.waitForTimeout(800);
const search2 = page.locator('.dx-datagrid-search-panel input').first();
await search2.fill('F003');
await page.waitForTimeout(1200);
await page.locator('.dx-datagrid:visible .dx-data-row').filter({ hasText: 'F003' }).first().dblclick();
await page.waitForTimeout(3500);

const onlyText = page.getByText('Only Ware House', { exact: true });
await onlyText.waitFor({ timeout: 10000 });
const filterRow = onlyText.locator('xpath=ancestor::div[contains(@class,\"flex\")][1]');
const aria = await filterRow.locator('.dx-checkbox').first().getAttribute('aria-checked');
const siteText = await filterRow.locator('.dx-selectbox').innerText().catch(() => '');
console.log('after reload filter', { aria, siteText });
await page.screenshot({ path: path.join(OUT, 'atlas-f003-only-warehouse-bosinga.png'), fullPage: false });

await page.screenshot({ path: path.join(OUT, 'atlas-f003-only-warehouse-bosinga.png'), fullPage: false });

const greenAfter = await page.locator('.atlas-stmt-row-transfer').count();
const salesAfter = await page.locator('.atlas-stmt-row-sales').count();
const rowCount = await page.locator('.atlas-items-statement-grid .dx-data-row').count();
console.log('after filter rows/tones', { rowCount, greenAfter, salesAfter });

// API cross-check
const login = await (await fetch(`${API}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'admin123' }),
})).json();
const token = login.token || login.data?.token || login.data?.accessToken || login.accessToken;
const wh = await (await fetch(`${API}/stock-items/by-code/F003/movements?limit=50&siteCode=102`, {
  headers: { Authorization: `Bearer ${token}` },
})).json();

const verify = {
  at: new Date().toISOString(),
  headers: headers.map((h) => h.trim()).filter(Boolean),
  tonesBefore: { sales: pink, transfer: green },
  afterFilter: { rowCount, greenAfter, salesAfter },
  apiWh102: (wh.data || []).map((r) => ({
    typeLabel: r.typeLabel,
    qtyIn: r.qtyIn,
    qtyOut: r.qtyOut,
    balance: r.balance,
    siteFrom: r.siteFrom,
    siteTo: r.siteTo,
    cartonQty: r.cartonQty,
  })),
};
fs.writeFileSync(path.join(OUT, 'atlas-f003-statement-verify.json'), JSON.stringify(verify, null, 2));
console.log('wrote', OUT);
await browser.close();
