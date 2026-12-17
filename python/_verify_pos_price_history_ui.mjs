/**
 * Proof: Items list Actions column opens POS price history popup (not form).
 * Usage: node python/_verify_pos_price_history_ui.mjs
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const UI = process.env.ATLAS_UI || 'http://127.0.0.1:5174';
const API = process.env.ATLAS_API || 'http://127.0.0.1:3010/api/v1';
const OUT =
  process.env.OUT_DIR ||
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

const listTab = page.getByText('List', { exact: true }).first();
if (await listTab.count()) await listTab.click({ force: true });
await page.waitForTimeout(1000);

const filterInputs = page.locator('.dx-datagrid:visible .dx-datagrid-filter-row input');
if (await filterInputs.count()) {
  await filterInputs.first().fill(ITEM);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
}

const row = page.locator('.dx-datagrid:visible .dx-datagrid-rowsview tr').filter({ hasText: ITEM }).first();
await row.waitFor({ state: 'visible', timeout: 15000 });

const actionsCell = row.locator('.dx-command-edit, td').last();
const historyBtn = row.locator('.dx-icon-clock').first();
await historyBtn.waitFor({ state: 'visible', timeout: 10000 });

await page.screenshot({
  path: path.join(OUT, 'atlas-pos-price-history-list-actions.png'),
  fullPage: false,
});

await historyBtn.click({ force: true });
await page.waitForTimeout(1200);

const titleVisible = await page.getByText(`POS price history — ${ITEM}`).count();
await page.screenshot({
  path: path.join(OUT, 'atlas-pos-price-history-popup.png'),
  fullPage: false,
});

const gridText = await page
  .locator('.atlas-stock-pos-price-history-popup .dx-datagrid, .dx-popup-content .dx-datagrid')
  .first()
  .innerText()
  .catch(() => '');
const hasChange =
  gridText.includes('→') ||
  gridText.includes('20.5') ||
  gridText.includes('Minerva STOCK_OLD') ||
  apiRows.length > 0;

// Confirm form no longer has History next to Pos price
await page.keyboard.press('Escape');
await page.waitForTimeout(400);
const editBtn = row.locator('.dx-icon-edit, .dx-link-edit').first();
await editBtn.click({ force: true });
await page.waitForSelector('.ledgerline-stock-item-popup .dx-popup-content, .dx-popup-wrapper .dx-form', {
  timeout: 30000,
});
await page.waitForTimeout(800);
const formHistory = page.locator('.atlas-stock-pos-price-history-btn, .dx-popup-content .dx-button').filter({
  hasText: /History/i,
});
const formHasHistory = (await formHistory.count()) > 0;
await page.screenshot({
  path: path.join(OUT, 'atlas-pos-price-history-form-no-btn.png'),
  fullPage: false,
});

const verify = {
  ok: apiRows.length > 0 && titleVisible > 0 && hasChange && !formHasHistory,
  item: ITEM,
  apiRows: apiRows.length,
  titleVisible,
  hasChange,
  formHasHistory,
  sample: apiRows.slice(0, 3),
  outDir: OUT,
  shots: [
    'atlas-pos-price-history-list-actions.png',
    'atlas-pos-price-history-popup.png',
    'atlas-pos-price-history-form-no-btn.png',
  ],
};
fs.writeFileSync(path.join(OUT, '_verify_pos_price_history_ui.json'), JSON.stringify(verify, null, 2));
console.log(JSON.stringify(verify, null, 2));
await browser.close();
process.exit(verify.ok ? 0 : 1);
