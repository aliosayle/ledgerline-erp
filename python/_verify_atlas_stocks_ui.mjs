import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const MEDIA =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(MEDIA, { recursive: true });

async function shot(page, name) {
  const p = path.join(MEDIA, `stocks-${name}.png`);
  await page.screenshot({ path: p, fullPage: false });
  console.log('SHOT', p);
}

async function login(page) {
  await page.goto('http://127.0.0.1:5174/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(1200);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
page.setDefaultTimeout(30000);
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));

try {
  await login(page);

  // Clear any menu search
  const menuSearch = page.locator('input[placeholder*="Search menu"]').first();
  if (await menuSearch.count()) await menuSearch.fill('');

  // Expand Stock section via chevron / label
  const stockRow = page.locator('aside, .atlas-sidebar, nav').locator('div, button, a').filter({ hasText: /^Stock$/ }).first();
  await stockRow.click();
  await page.waitForTimeout(600);

  // Click Items child if present, else Stock again
  const items = page.locator('aside, .atlas-sidebar, nav').getByText('Items', { exact: true }).first();
  if (await items.count()) await items.click();
  else await page.locator('aside, .atlas-sidebar, nav').getByText('Stock', { exact: true }).first().click();
  await page.waitForTimeout(1800);
  await shot(page, 'list');

  // Expand stock ops visible
  await shot(page, 'sidebar-ops');

  // Select first data row then Statement
  const row = page.locator('.dx-data-row').first();
  if (await row.count()) {
    await row.click();
    await page.waitForTimeout(400);
  }
  const stmt = page.locator('button').filter({ hasText: /Statement/i }).first();
  if (await stmt.count()) {
    await stmt.click();
    await page.waitForTimeout(1500);
    await shot(page, 'statement');
  } else {
    console.log('NO STATEMENT BUTTON');
  }

  // Adjust In via sidebar
  const adj = page.locator('aside, .atlas-sidebar, nav').getByText('Adjust In', { exact: true }).first();
  if (await adj.count()) await adj.click();
  else await page.goto('http://127.0.0.1:5174/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  // If still dashboard, open via programmatic tab is hard — click Stock children
  if (!(await page.locator('text=Adjust In').nth(1).count())) {
    await page.locator('aside, .atlas-sidebar, nav').getByText('Adjust In', { exact: true }).click({ force: true }).catch(() => {});
  }
  await page.waitForTimeout(1200);
  await shot(page, 'adjust-in');

  const opening = page.locator('aside, .atlas-sidebar, nav').getByText('Opening Qty', { exact: true }).first();
  if (await opening.count()) await opening.click();
  await page.waitForTimeout(1200);
  await shot(page, 'opening');

  // Back to items — show F001 reserve via grid search (not menu search)
  const itemsLink = page.locator('aside, .atlas-sidebar, nav').getByText('Items', { exact: true }).first();
  if (await itemsLink.count()) await itemsLink.click();
  await page.waitForTimeout(1500);
  const gridSearch = page.locator('.dx-datagrid-search-panel input').first();
  if (await gridSearch.count()) {
    await gridSearch.fill('F001');
    await page.waitForTimeout(1000);
  }
  await shot(page, 'reserve-f001');

  console.log('UI VERIFY OK');
} catch (e) {
  console.error('FAIL', e);
  await shot(page, 'error');
  process.exitCode = 1;
} finally {
  await browser.close();
}
