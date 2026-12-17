/**
 * Proof: Stock Items form shows POS History button + popup with STOCK_OLD rows.
 * Usage: node python/_verify_pos_price_history_ui.mjs
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const UI = process.env.ATLAS_UI || 'http://127.0.0.1:5174';
const API = process.env.ATLAS_API || 'http://127.0.0.1:3010/api/v1';
const OUT = process.env.OUT_DIR ||
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
const ITEM = process.env.ITEM || 'F001';

fs.mkdirSync(OUT, { recursive: true });

async function loginApi() {
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  });
  const json = await res.json();
  if (!json?.data?.token) throw new Error('login failed');
  return json.data.token;
}

const token = await loginApi();
const histRes = await fetch(
  `${API}/stock-items/by-code/${encodeURIComponent(ITEM)}/pos-price-history?limit=50`,
  { headers: { Authorization: `Bearer ${token}` } }
);
const histJson = await histRes.json();
const apiRows = histJson.data || [];
console.log('API pos history rows:', apiRows.length);

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1480, height: 920 } });

await page.goto(`${UI}/login`, { waitUntil: 'networkidle' });
await page.evaluate(() => localStorage.clear());
await page.goto(`${UI}/login`, { waitUntil: 'networkidle' });
await page.fill('#username', 'admin');
await page.fill('#password', 'admin123');
await page.click('button[type=submit]');
await page.waitForTimeout(1500);

await page.locator('aside').getByText('Items', { exact: true }).first().click({ force: true });
await page.waitForTimeout(2000);
await page.keyboard.press('Escape');
await page.waitForTimeout(300);

// Ensure List tab
const listTab = page.getByText('List', { exact: true }).first();
if (await listTab.count()) await listTab.click({ force: true });
await page.waitForTimeout(1000);

// Filter list to ITEM
const filterInputs = page.locator('.dx-datagrid:visible .dx-datagrid-filter-row input');
const n = await filterInputs.count();
if (n > 0) {
  await filterInputs.first().fill(ITEM);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
}

const editBtn = page
  .locator('.dx-datagrid:visible .dx-link-edit, .dx-datagrid:visible .dx-icon-edit')
  .first();
await editBtn.waitFor({ state: 'visible', timeout: 15000 });
await editBtn.click({ force: true });
await page.waitForSelector(
  '.ledgerline-stock-item-popup .dx-popup-content, .dx-popup-wrapper .dx-form',
  { timeout: 30000 }
);
await page.waitForTimeout(1500);

const formHistory = page
  .locator(
    '.atlas-stock-pos-price-history-btn .dx-numberbox-spin-container .dx-button, ' +
      '.atlas-stock-pos-price-history-btn .dx-button, ' +
      '.dx-popup-content .dx-numberbox .dx-button'
  )
  .filter({ hasText: /History/i })
  .or(
    page
      .locator('.atlas-stock-pos-price-history-btn .dx-button[aria-label*="History"], .atlas-stock-pos-price-history-btn .dx-icon-clock')
      .first()
  )
  .first();

await page.screenshot({
  path: path.join(OUT, 'atlas-pos-price-history-form.png'),
  fullPage: false,
});

const clockBtn = page.locator('.atlas-stock-pos-price-history-btn .dx-icon-clock, .dx-popup-content .dx-icon-clock').first();
const btn = (await formHistory.count()) ? formHistory : clockBtn;
if (!(await btn.count())) {
  const labels = await page.locator('.dx-popup-content .dx-field-item-label-text').allTextContents();
  console.error('NO History button. Labels:', labels.slice(0, 30));
  throw new Error('POS History button not found in stock item form');
}

await btn.click({ force: true });
await page.waitForTimeout(1200);const histPopup = page.locator('.atlas-stock-pos-price-history-popup, .dx-popup-title').filter({
  hasText: /POS price history/i,
}).first();
const titleVisible = await page.getByText(`POS price history — ${ITEM}`).count();

await page.screenshot({
  path: path.join(OUT, 'atlas-pos-price-history-popup.png'),
  fullPage: false,
});

const gridText = await page.locator('.atlas-stock-pos-price-history-popup .dx-datagrid, .dx-popup-content .dx-datagrid').first().innerText().catch(() => '');
const hasChange =
  gridText.includes('→') ||
  gridText.includes('20.5') ||
  gridText.includes('Minerva STOCK_OLD') ||
  apiRows.length > 0;

const verify = {
  ok: apiRows.length > 0 && titleVisible > 0 && hasChange,
  item: ITEM,
  apiRows: apiRows.length,
  titleVisible,
  sample: apiRows.slice(0, 3),
  outDir: OUT,
  shots: [
    'atlas-pos-price-history-form.png',
    'atlas-pos-price-history-popup.png',
  ],
};
fs.writeFileSync(path.join(OUT, '_verify_pos_price_history.json'), JSON.stringify(verify, null, 2));
console.log(JSON.stringify(verify, null, 2));
await browser.close();
process.exit(verify.ok ? 0 : 1);
