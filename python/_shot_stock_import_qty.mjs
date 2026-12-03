import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR =
  process.argv[2] ||
  path.resolve(
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/stock-import'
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
  await page.waitForTimeout(3000);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1480, height: 920 } });
  page.setDefaultTimeout(45000);
  const verify = { ok: false, steps: [], sampleRows: [], footer: [] };
  try {
    await login(page);
    verify.steps.push('login');

    // Double-click Stock branch → opens Items grid (Sidebar onDoubleClick → openLink)
    const stockBtn = page.locator('button').filter({ hasText: /^Stock$/ }).first();
    await stockBtn.scrollIntoViewIfNeeded();
    await stockBtn.dblclick({ force: true });
    await page.waitForTimeout(3000);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    verify.steps.push('stock-dblclick');

    await page.locator('.dx-datagrid:visible').first().waitFor({ state: 'visible', timeout: 30000 });
    const gridSearch = page.locator('.dx-datagrid-search-panel input').first();
    if (await gridSearch.count()) {
      await gridSearch.fill('F005');
      await page.waitForTimeout(1500);
    }
    const row = page.locator('.dx-datagrid:visible .dx-data-row').filter({ hasText: /F005/ }).first();
    await row.waitFor({ state: 'visible', timeout: 25000 });
    await row.click({ force: true });
    await page.waitForTimeout(600);
    verify.steps.push('selected-f005');

    await page.locator('.accounts-view-tabs').getByText(/Qty Detailed/i).first().click({ force: true });
    await page.waitForTimeout(2200);
    await page.locator('.dx-datagrid:visible .dx-data-row').first().waitFor({
      state: 'visible',
      timeout: 30000,
    });
    await page.screenshot({
      path: path.join(OUT_DIR, 'atlas-qty-detailed-f005-after-import.png'),
      fullPage: false,
    });
    verify.sampleRows = await page.locator('.dx-datagrid:visible .dx-data-row').evaluateAll((rows) =>
      rows.slice(0, 12).map((r) => r.innerText.replace(/\s+/g, ' ').trim())
    );
    verify.footer = await page
      .locator(
        '.dx-datagrid:visible .dx-datagrid-total-footer, .dx-datagrid:visible .dx-datagrid-summary-item'
      )
      .allTextContents();
    verify.has1273 = /1273/.test(
      (verify.sampleRows.join(' ') + ' ' + verify.footer.join(' ')).replace(/,/g, '')
    );
    verify.ok = verify.sampleRows.length >= 8;
    verify.steps.push('qty-detailed');
    fs.writeFileSync(path.join(OUT_DIR, 'verify-f005.json'), JSON.stringify(verify, null, 2));
    console.log(JSON.stringify(verify, null, 2));
  } catch (e) {
    verify.error = String(e?.stack || e);
    fs.writeFileSync(path.join(OUT_DIR, 'verify-f005.json'), JSON.stringify(verify, null, 2));
    await page
      .screenshot({ path: path.join(OUT_DIR, 'stock-import-error.png'), fullPage: true })
      .catch(() => {});
    console.error(verify.error);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main();
