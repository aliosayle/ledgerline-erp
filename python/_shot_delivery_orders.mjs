import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const STORE =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files';
const OUT_DIR = path.join(STORE, 'media/atlas-erp/delivery');
fs.mkdirSync(OUT_DIR, { recursive: true });

const BASE = process.env.ATLAS_UI || 'http://127.0.0.1:5174';

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(60000);

  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.waitForSelector('#username');
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2500);

  // Expand Accounts if needed — Delivery Order is under Accounts ▾ Invoice
  const accountsBtn = page.getByRole('button', { name: /^Accounts$/i }).or(
    page.locator('nav, aside').getByText('Accounts', { exact: true }).first()
  );
  // Click sidebar link text
  const clickSide = async (label) => {
    const link = page.locator('aside, .atlas-sidebar, nav').getByText(label, { exact: true }).first();
    await link.click({ timeout: 15000 });
    await page.waitForTimeout(1800);
  };

  // Ensure Accounts section open
  try {
    await page.locator('aside, .atlas-sidebar, nav').getByText('Delivery Order', { exact: true }).first().waitFor({ timeout: 5000 });
  } catch {
    await page.locator('aside, .atlas-sidebar, nav').getByText('Accounts', { exact: true }).first().click();
    await page.waitForTimeout(600);
  }

  await clickSide('Delivery Order');
  const doForm = path.join(OUT_DIR, 'delivery-order-form.png');
  await page.screenshot({ path: doForm, fullPage: false });
  console.log('wrote', doForm);

  await clickSide('Pending Depot');
  const pending = path.join(OUT_DIR, 'pending-depot-queue.png');
  await page.screenshot({ path: pending, fullPage: false });
  console.log('wrote', pending);

  // Stock ▾ Pending Depot if visible
  try {
    const stock = page.locator('aside, .atlas-sidebar, nav').getByText('Stock', { exact: true }).first();
    await stock.click();
    await page.waitForTimeout(500);
    const pend2 = page.locator('aside, .atlas-sidebar, nav').getByText('Pending Depot', { exact: true });
    const n = await pend2.count();
    if (n > 1) await pend2.nth(1).click();
    else await pend2.first().click();
    await page.waitForTimeout(1500);
  } catch (e) {
    console.log('stock pending skip', e.message);
  }
  const stockPending = path.join(OUT_DIR, 'stock-pending-depot.png');
  await page.screenshot({ path: stockPending, fullPage: false });
  console.log('wrote', stockPending);

  await clickSide('Sales Order');
  const soForm = path.join(OUT_DIR, 'sales-order-form-reserve.png');
  await page.screenshot({ path: soForm, fullPage: false });
  console.log('wrote', soForm);

  await browser.close();
  console.log('SHOTS_OK', OUT_DIR);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
