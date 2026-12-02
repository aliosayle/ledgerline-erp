import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR =
  process.argv[2] ||
  path.resolve(
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp'
  );
fs.mkdirSync(OUT_DIR, { recursive: true });

const BASE = 'http://127.0.0.1:5174';
const API = 'http://127.0.0.1:3010/api';

async function login(page) {
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.waitForSelector('#username', { timeout: 20000 });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2500);
}

async function openStockItems(page) {
  const itemsLink = page.locator('aside, nav').getByText('Items', { exact: true });
  if (await itemsLink.count()) {
    await itemsLink.first().click();
  } else {
    // Section may be collapsed — expand then open Items (dblclick opens parent).
    await page.locator('aside, nav').getByText('Stock', { exact: true }).first().dblclick();
  }
  await page.waitForTimeout(2000);
  const cancel = page.getByRole('button', { name: /^Cancel$/i });
  if (await cancel.count()) {
    await cancel.first().click({ force: true });
    await page.waitForTimeout(400);
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(60000);
  const verify = { ok: false, steps: [] };

  try {
    await login(page);
    verify.steps.push('login');

    // API smoke via page token
    verify.tokenHint = await page.evaluate(() => {
      const v = localStorage.getItem('ledgerline_token');
      return v ? { k: 'ledgerline_token', v: v.slice(0, 40) } : null;
    });

    await openStockItems(page);
    // Dismiss any Customize / flyout overlays left over from nav expand.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      document.querySelectorAll('.absolute.inset-0.z-40').forEach((el) => {
        el.style.pointerEvents = 'none';
        el.style.display = 'none';
      });
    });
    await page.waitForSelector('.accounts-view-tabs', { timeout: 30000 });
    await page.locator('.dx-datagrid:visible .dx-data-row').first().waitFor({ state: 'visible', timeout: 45000 });
    verify.steps.push('list');

    // Select F001 if present else first row
    const f001 = page.locator('.dx-datagrid:visible .dx-data-row').filter({ hasText: /F001/ }).first();
    if (await f001.count()) {
      await f001.click({ force: true });
    } else {
      await page.locator('.dx-datagrid:visible .dx-data-row').first().click({ force: true });
    }
    await page.waitForTimeout(500);

    // Open edit popup for form screenshot
    const editBtn = page.locator('.dx-datagrid:visible .dx-link-edit, .dx-datagrid:visible .dx-icon-edit').first();
    if (await editBtn.count()) {
      await editBtn.click();
      await page.waitForTimeout(1200);
      await page.screenshot({
        path: path.join(OUT_DIR, 'stock-item-form-minerva-fields.png'),
        fullPage: false,
      });
      verify.steps.push('form-shot');
      // Close DevExtreme edit popup (Cancel / Esc)
      const cancelEdit = page.locator('.dx-popup-wrapper .dx-button').filter({ hasText: /^Cancel$/i });
      if (await cancelEdit.count()) {
        await cancelEdit.first().click({ force: true });
      } else {
        await page.keyboard.press('Escape');
      }
      await page.waitForTimeout(600);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
    }

    // Site Prices tab
    const pricesTab = page.locator('.accounts-view-tabs button').filter({ hasText: /Site Prices/i }).first();
    await pricesTab.click();
    await page.waitForTimeout(1500);
    await page.locator('.dx-datagrid:visible .dx-data-row').first().waitFor({ state: 'visible', timeout: 45000 });
    await page.screenshot({
      path: path.join(OUT_DIR, 'stock-item-site-prices.png'),
      fullPage: false,
    });
    verify.steps.push('site-prices-shot');

    // Open history for first site row
    const histBtn = page.locator('.dx-datagrid:visible .dx-command-edit .dx-icon-clock, .dx-datagrid:visible .dx-link .dx-icon-clock, .dx-datagrid:visible [aria-label="Price history"]').first();
    if (await histBtn.count()) {
      await histBtn.click();
    } else {
      // toolbar History
      await page.locator('.dx-datagrid:visible .dx-toolbar .dx-icon-clock').first().click();
    }
    await page.waitForTimeout(1200);
    await page.screenshot({
      path: path.join(OUT_DIR, 'stock-item-site-price-history.png'),
      fullPage: false,
    });
    verify.steps.push('history-shot');

    // API checks with cookie/token from storage
    const apiToken = await page.evaluate(() => localStorage.getItem('ledgerline_token') || '');

    if (apiToken) {
      const r1 = await page.request.get(`${API}/stock-items/by-code/F001/site-prices`, {
        headers: { Authorization: `Bearer ${apiToken}` },
      });
      const j1 = await r1.json();
      verify.apiSitePrices = { status: r1.status(), count: (j1.data || []).length, sample: (j1.data || []).slice(0, 2) };
      const r2 = await page.request.get(`${API}/stock-items/by-code/F001/site-price-history?limit=5`, {
        headers: { Authorization: `Bearer ${apiToken}` },
      });
      const j2 = await r2.json();
      verify.apiHistory = { status: r2.status(), count: (j2.data || []).length };
      const r3 = await page.request.get(`${API}/stock-items/by-code/F001`, {
        headers: { Authorization: `Bearer ${apiToken}` },
      });
      const j3 = await r3.json();
      verify.apiItem = {
        status: r3.status(),
        price: j3.data?.price,
        priceA: j3.data?.priceA,
        priceB: j3.data?.priceB,
        oldPrice: j3.data?.oldPrice,
      };
    } else {
      verify.apiSkipped = 'no token in localStorage';
    }

    verify.ok = true;
  } catch (e) {
    verify.ok = false;
    verify.error = String(e);
    await page.screenshot({ path: path.join(OUT_DIR, 'stock-item-site-prices-error.png'), fullPage: false }).catch(() => {});
  }

  fs.writeFileSync(path.join(OUT_DIR, 'stock-item-minerva-fields-verify.json'), JSON.stringify(verify, null, 2));
  console.log(JSON.stringify(verify, null, 2));
  await browser.close();
  if (!verify.ok) process.exit(1);
}

main();
