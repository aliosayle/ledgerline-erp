import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const MEDIA =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(MEDIA, { recursive: true });

async function shot(page, name) {
  const p = path.join(MEDIA, `stocks-full-${name}.png`);
  await page.screenshot({ path: p, fullPage: false });
  console.log('SHOT', p);
}

async function login(page) {
  await page.goto('http://127.0.0.1:5174/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(1500);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
}

async function ensureStockExpanded(page) {
  const items = page.locator('aside').getByText('Items', { exact: true });
  if (await items.count()) return;
  // Stock starts open; if closed, one click expands. Prefer double-click → opens Items.
  const stockBtn = page.locator('aside button').filter({ hasText: /^Stock$/ }).first();
  await stockBtn.dblclick();
  await page.waitForTimeout(800);
  if (!(await items.count())) {
    await stockBtn.click();
    await page.waitForTimeout(500);
  }
}

async function openStockChild(page, label) {
  await ensureStockExpanded(page);
  const link = page.locator('aside button, aside a').filter({ hasText: new RegExp(`^${label}$`) }).first();
  await link.click();
  await page.waitForTimeout(1400);
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
page.setDefaultTimeout(30000);
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));

try {
  await login(page);

  const menuSearch = page.locator('input[placeholder*="Search menu"]').first();
  if (await menuSearch.count()) await menuSearch.fill('');

  await openStockChild(page, 'Items');
  await shot(page, 'list');
  await shot(page, 'sidebar-ops');

  // Select F001
  const gridSearch = page.locator('.dx-datagrid-search-panel input').first();
  if (await gridSearch.count()) {
    await gridSearch.fill('F001');
    await page.waitForTimeout(1200);
  }
  const row = page.locator('.dx-data-row').first();
  if (await row.count()) await row.click();
  await page.waitForTimeout(500);
  await shot(page, 'reserve-f001');

  for (const [label, name] of [
    ['Statement', 'statement'],
    ['Qty Detailed', 'qty-detailed'],
    ['Pending Transfer', 'pending-transfer'],
  ]) {
    const btn = page.locator('.erp-grid-host button, button').filter({ hasText: new RegExp(`^${label}`) }).first();
    if (!(await btn.count())) {
      // fallback: any button containing label
      const b2 = page.locator('button').filter({ hasText: new RegExp(label, 'i') }).first();
      if (await b2.count()) await b2.click();
      else {
        console.log('MISSING TAB', label);
        continue;
      }
    } else {
      await btn.click();
    }
    await page.waitForTimeout(1300);
    await shot(page, name);
  }

  for (const [label, name] of [
    ['Adjust In', 'adjust-in'],
    ['Adjust Out', 'adjust-out'],
    ['Opening Qty', 'opening'],
    ['Transfer', 'transfer'],
  ]) {
    await openStockChild(page, label);
    await shot(page, name);
  }

  // Sales Invoice — From SO field
  const si = page.locator('aside button, aside a').filter({ hasText: /^Sales Invoice$/ }).first();
  if (await si.count()) {
    await si.click();
    await page.waitForTimeout(1500);
    // New if needed
    const newBtn = page.locator('button').filter({ hasText: /^New$/i }).first();
    if (await newBtn.count()) {
      await newBtn.click();
      await page.waitForTimeout(1000);
    }
    await shot(page, 'si-from-so');
  }

  // Purchase Invoice — From PO
  const pi = page.locator('aside button, aside a').filter({ hasText: /^Purchase Invoice$/ }).first();
  if (await pi.count()) {
    await pi.click();
    await page.waitForTimeout(1500);
    const newBtn = page.locator('button').filter({ hasText: /^New$/i }).first();
    if (await newBtn.count()) {
      await newBtn.click();
      await page.waitForTimeout(1000);
    }
    await shot(page, 'pi-from-po');
  }

  console.log('UI FULL VERIFY OK');
} catch (e) {
  console.error('FAIL', e);
  await shot(page, 'error');
  process.exitCode = 1;
} finally {
  await browser.close();
}
