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
  await page.waitForTimeout(800);
}

async function ensureStockExpanded(page) {
  const items = page.locator('aside').getByText('Items', { exact: true });
  if (await items.count()) return;
  const stockBtn = page.locator('aside button').filter({ hasText: /^Stock$/ }).first();
  await stockBtn.dblclick();
  await page.waitForTimeout(700);
  if (!(await items.count())) {
    await stockBtn.click();
    await page.waitForTimeout(400);
  }
}

async function openOp(page, label) {
  await ensureStockExpanded(page);
  await page.locator('aside button, aside a').filter({ hasText: new RegExp(`^${label}$`) }).first().click();
  await page.waitForTimeout(1200);
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
page.setDefaultTimeout(30000);

try {
  await login(page);
  const menuSearch = page.locator('input[placeholder*="Search menu"]').first();
  if (await menuSearch.count()) await menuSearch.fill('');

  // Open Items first so grid is underneath
  await openOp(page, 'Items');
  await page.waitForTimeout(1000);

  for (const [label, shotName] of [
    ['Transfer', 'transfer-modal'],
    ['Adjust In', 'adjust-in-modal'],
    ['Adjust Out', 'adjust-out-modal'],
    ['Opening Qty', 'opening-modal'],
  ]) {
    await openOp(page, label);
    // Wait for dialog title
    await page.locator('[role="dialog"]').filter({ hasText: 'Stock Transaction' }).first().waitFor({ timeout: 5000 });
    await page.waitForTimeout(600);
    // Drag a bit to prove title-bar drag
    const title = page.locator('[role="dialog"] >> text=Stock Transaction').first();
    const box = await title.boundingBox();
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 30, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(300);
    }
    await shot(page, shotName);
    // Close via X
    await page.locator('[role="dialog"] button[aria-label="Close"]').first().click();
    await page.waitForTimeout(400);
  }

  console.log('MODAL UI VERIFY OK');
} catch (e) {
  console.error('FAIL', e);
  await shot(page, 'modal-error');
  process.exitCode = 1;
} finally {
  await browser.close();
}
