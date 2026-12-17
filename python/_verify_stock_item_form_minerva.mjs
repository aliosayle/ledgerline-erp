/**
 * Proof: Stock Item form is 3-column Minerva-like; On hand read-only; History on Pos price.
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const UI = process.env.ATLAS_UI || 'http://127.0.0.1:5174';
const API = process.env.ATLAS_API || 'http://127.0.0.1:3010/api/v1';
const OUT =
  process.env.OUT_DIR ||
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/stock-item-form';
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
const itemRes = await fetch(`${API}/stock-items/by-code/${encodeURIComponent(ITEM)}`, {
  headers: { Authorization: `Bearer ${token}` },
});
const itemJson = await itemRes.json();
const apiQty = itemJson?.data?.qty;

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1500, height: 960 } });
await page.goto(`${UI}/login`, { waitUntil: 'networkidle' });
await page.evaluate(() => localStorage.clear());
await page.goto(`${UI}/login`, { waitUntil: 'networkidle' });
await page.fill('#username', 'admin');
await page.fill('#password', 'admin123');
await page.click('button[type=submit]');
await page.waitForTimeout(1500);

await page.locator('aside').getByText('Items', { exact: true }).first().click({ force: true });
await page.waitForTimeout(1800);
await page.keyboard.press('Escape');
const listTab = page.getByText('List', { exact: true }).first();
if (await listTab.count()) await listTab.click({ force: true });
await page.waitForTimeout(800);

const filterInputs = page.locator('.dx-datagrid:visible .dx-datagrid-filter-row input');
if (await filterInputs.count()) {
  await filterInputs.first().fill(ITEM);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1000);
}

await page
  .locator('.dx-datagrid:visible .dx-link-edit, .dx-datagrid:visible .dx-icon-edit')
  .first()
  .click({ force: true });
await page.waitForSelector('.ledgerline-stock-item-popup .dx-form', { timeout: 30000 });
await page.waitForTimeout(1200);

const labels = await page.locator('.ledgerline-stock-item-popup .dx-field-item-label-text').allTextContents();
const captions = await page.locator('.ledgerline-stock-item-popup .dx-form-group-caption').allTextContents();
const hasOnHand = labels.some((t) => /on hand/i.test(t));
const hasPos = labels.some((t) => /pos price/i.test(t));
const noReserve = !labels.some((t) => /^reserve$/i.test(t.trim()));
const noOrderQty = !labels.some((t) => /orderqty/i.test(t));
const threeGroups =
  captions.some((c) => /identity/i.test(c)) &&
  captions.some((c) => /inv\.?\s*prices|cost/i.test(c)) &&
  captions.some((c) => /pos|physical/i.test(c));

const onHandInput = page.locator('.atlas-stock-qty-readonly input, .atlas-stock-qty-readonly .dx-texteditor-input').first();
const onHandReadonly =
  (await onHandInput.count()) === 0
    ? false
    : (await onHandInput.getAttribute('readonly')) != null ||
      (await onHandInput.getAttribute('aria-readonly')) === 'true' ||
      (await page.locator('.atlas-stock-qty-readonly .dx-state-readonly').count()) > 0;

await page.screenshot({ path: path.join(OUT, 'atlas-stock-item-form-minerva.png'), fullPage: false });

// History still works
const clock = page.locator('.atlas-stock-pos-price-history-btn .dx-icon-clock, .atlas-stock-pos-price-history-btn .dx-button').first();
let historyOk = false;
if (await clock.count()) {
  await clock.click({ force: true });
  await page.waitForTimeout(900);
  historyOk = (await page.getByText(`POS price history — ${ITEM}`).count()) > 0;
  await page.screenshot({ path: path.join(OUT, 'atlas-stock-item-form-pos-history.png'), fullPage: false });
}

const verify = {
  ok: Boolean(threeGroups && hasOnHand && hasPos && noReserve && noOrderQty && onHandReadonly && historyOk),
  item: ITEM,
  apiQty,
  threeGroups,
  hasOnHand,
  hasPos,
  noReserve,
  noOrderQty,
  onHandReadonly,
  historyOk,
  captions,
  labels: labels.slice(0, 40),
  outDir: OUT,
};
fs.writeFileSync(path.join(OUT, '_verify_stock_item_form_minerva.json'), JSON.stringify(verify, null, 2));
console.log(JSON.stringify(verify, null, 2));
await browser.close();
process.exit(verify.ok ? 0 : 1);
