import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR =
  process.argv[2] ||
  path.resolve(
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/stock-qty-detailed'
  );
fs.mkdirSync(OUT_DIR, { recursive: true });

const BASE = 'http://127.0.0.1:5174';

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

async function dismissOverlays(page) {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    document.querySelectorAll('.absolute.inset-0.z-40').forEach((el) => {
      el.style.pointerEvents = 'none';
      el.style.display = 'none';
    });
  });
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(60000);
  const verify = { ok: false, steps: [], outDir: OUT_DIR };

  try {
    await login(page);
    verify.steps.push('login');

    await openStockItems(page);
    await dismissOverlays(page);
    await page.waitForSelector('.accounts-view-tabs', { timeout: 30000 });
    await page.locator('.dx-datagrid:visible .dx-data-row').first().waitFor({ state: 'visible', timeout: 45000 });
    verify.steps.push('list');

    // Prefer F001 for form (screenshot before used F001); F005 for qty detailed
    const f001 = page.locator('.dx-datagrid:visible .dx-data-row').filter({ hasText: /^F001\b|\bF001\b/ }).first();
    if (await f001.count()) {
      await f001.click({ force: true });
    } else {
      await page.locator('.dx-datagrid:visible .dx-data-row').first().click({ force: true });
    }
    await page.waitForTimeout(500);

    const editBtn = page.locator('.dx-datagrid:visible .dx-link-edit, .dx-datagrid:visible .dx-icon-edit').first();
    await editBtn.click();
    await page.waitForTimeout(1400);
    // Hard-ish wait for densified popup
    await page.waitForSelector('.ledgerline-stock-item-popup .dx-popup-content, .dx-popup-wrapper .dx-form', {
      timeout: 15000,
    });
    await page.screenshot({
      path: path.join(OUT_DIR, 'stock-item-form-dense.png'),
      fullPage: false,
    });
    verify.steps.push('form-dense');

    // Measure whether Identity + List prices fit without scrolling the popup content
    const scrollInfo = await page.evaluate(() => {
      const popup =
        document.querySelector('.ledgerline-stock-item-popup .dx-popup-content') ||
        document.querySelector('.dx-popup-wrapper .dx-popup-content');
      if (!popup) return { found: false };
      const scrollable =
        popup.querySelector('.dx-scrollable-container') ||
        popup.querySelector('.dx-scrollview-content')?.parentElement ||
        popup;
      return {
        found: true,
        clientHeight: scrollable.clientHeight,
        scrollHeight: scrollable.scrollHeight,
        needsScroll: scrollable.scrollHeight > scrollable.clientHeight + 4,
        popupClass: popup.closest('.dx-overlay-wrapper')?.className || '',
      };
    });
    verify.scrollInfo = scrollInfo;

    const cancelEdit = page.locator('.dx-popup-wrapper .dx-button').filter({ hasText: /^Cancel$/i });
    if (await cancelEdit.count()) {
      await cancelEdit.first().click({ force: true });
    } else {
      await page.keyboard.press('Escape');
    }
    await page.waitForTimeout(600);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);

    // Select F005 for Qty Detailed
    const search = page.locator('.dx-datagrid:visible .dx-datagrid-search-panel input, .dx-datagrid:visible input[aria-label="Search in the data grid"]').first();
    if (await search.count()) {
      await search.fill('F005');
      await page.waitForTimeout(900);
    }
    const f005 = page.locator('.dx-datagrid:visible .dx-data-row').filter({ hasText: /F005/ }).first();
    if (await f005.count()) {
      await f005.click({ force: true });
    } else {
      await page.locator('.dx-datagrid:visible .dx-data-row').first().click({ force: true });
    }
    await page.waitForTimeout(500);
    verify.steps.push('selected-item');

    const qtyTab = page.locator('.accounts-view-tabs button').filter({ hasText: /Qty Detailed/i }).first();
    await qtyTab.click();
    await page.waitForTimeout(1800);
    await page.locator('.dx-datagrid:visible .dx-data-row').first().waitFor({ state: 'visible', timeout: 45000 });
    await page.screenshot({
      path: path.join(OUT_DIR, 'stock-qty-detailed-after.png'),
      fullPage: false,
    });
    verify.steps.push('qty-detailed');

    const rowTexts = await page.locator('.dx-datagrid:visible .dx-data-row').evaluateAll((rows) =>
      rows.slice(0, 12).map((r) => r.innerText.replace(/\s+/g, ' ').trim())
    );
    verify.sampleRows = rowTexts;
    const footer = await page.locator('.dx-datagrid:visible .dx-datagrid-total-footer, .dx-datagrid:visible .dx-datagrid-summary-item').allTextContents();
    verify.footer = footer;

    verify.ok = verify.steps.includes('form-dense') && verify.steps.includes('qty-detailed');
  } catch (e) {
    verify.error = String(e);
    await page.screenshot({
      path: path.join(OUT_DIR, 'stock-qty-detailed-error.png'),
      fullPage: false,
    }).catch(() => {});
  } finally {
    fs.writeFileSync(path.join(OUT_DIR, '_shot_verify.json'), JSON.stringify(verify, null, 2));
    await browser.close();
    console.log(JSON.stringify(verify, null, 2));
  }
}

main();
