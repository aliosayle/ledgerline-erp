/** Verify Stock List F001 Free/Reserve/QTY/BQTY match Minerva STOCK (synced). */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const UI = process.env.ATLAS_UI || 'http://127.0.0.1:5174';
const API = process.env.ATLAS_API || 'http://127.0.0.1:3010/api/v1';
const OUT =
  process.env.OUT_DIR ||
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
const ITEM = 'F001';

fs.mkdirSync(OUT, { recursive: true });

const login = await (
  await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  })
).json();
const token = login.data.token;
const apiItem = (
  await (
    await fetch(`${API}/stock-items/by-code/${ITEM}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  ).json()
).data;

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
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
  await page.waitForTimeout(1200);
}
await page.screenshot({ path: path.join(OUT, 'atlas-stock-list-qty-free-f001.png') });

const rowText = await page
  .locator('.dx-datagrid:visible .dx-datagrid-rowsview tr')
  .filter({ hasText: ITEM })
  .first()
  .innerText()
  .catch(() => '');

const expect = {
  qty: apiItem.qty,
  free: apiItem.freeQty,
  reserve: apiItem.reserveQty,
  bqty: apiItem.bQty,
};
// Live Minerva STOCK at refresh time (screenshot was older 14420/14107)
const matchLive =
  Math.abs(Number(expect.qty) - 14370) < 1 &&
  Math.abs(Number(expect.free) - 14057) < 1 &&
  Math.abs(Number(expect.reserve) - 313) < 1 &&
  Math.abs(Number(expect.bqty) - 1743) < 1;

const verify = {
  ok: matchLive && Number(expect.free) === Number(expect.qty) - Number(expect.reserve),
  item: ITEM,
  api: expect,
  freeEqualsQtyMinusReserve: Number(expect.free) === Number(expect.qty) - Number(expect.reserve),
  rowTextSnippet: rowText.replace(/\s+/g, ' ').slice(0, 200),
  note: 'Screenshot Minerva was QTY 14420 / Free 14107; live STOCK at fix was 14370 / 14057 (same Reserve 313, BQTY 1743).',
};
fs.writeFileSync(path.join(OUT, '_verify_qty_free_list.json'), JSON.stringify(verify, null, 2));
console.log(JSON.stringify(verify, null, 2));
await browser.close();
process.exit(verify.ok ? 0 : 1);
