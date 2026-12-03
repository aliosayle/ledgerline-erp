import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR =
  process.argv[2] ||
  path.resolve(
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/stock-ops'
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
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 20000 });
  await page.waitForTimeout(1500);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1480, height: 920 } });
  page.setDefaultTimeout(45000);
  const verify = { ok: false, steps: [] };
  try {
    await login(page);
    const search = page.locator('aside input[placeholder*="Search" i]').first();
    await search.fill('Items');
    await page.waitForTimeout(500);
    await page.locator('aside').getByText('Items', { exact: true }).first().click({ force: true });
    await page.waitForTimeout(2500);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);

    await page.locator('.dx-datagrid:visible').first().waitFor({ state: 'visible', timeout: 30000 });
    const gridSearch = page.locator('.dx-datagrid-search-panel input').first();
    if (await gridSearch.count()) {
      await gridSearch.fill('F005');
      await page.waitForTimeout(1500);
    }
    const row = page.locator('.dx-datagrid:visible .dx-data-row').filter({ hasText: /F005/ }).first();
    await row.waitFor({ state: 'visible', timeout: 20000 });
    await row.click({ force: true });
    await page.waitForTimeout(600);

    await page.locator('.accounts-view-tabs').getByText(/Qty Detailed/i).first().click({ force: true });
    await page.waitForTimeout(2000);
    await page.screenshot({
      path: path.join(OUT_DIR, 'atlas-qty-detailed-after-transfer.png'),
      fullPage: false,
    });
    verify.ok = true;
    verify.steps.push('qty-detailed');
    fs.writeFileSync(path.join(OUT_DIR, '_shot_qty_verify.json'), JSON.stringify(verify, null, 2));
    console.log(JSON.stringify(verify));
  } catch (e) {
    verify.error = String(e?.stack || e);
    fs.writeFileSync(path.join(OUT_DIR, '_shot_qty_verify.json'), JSON.stringify(verify, null, 2));
    await page.screenshot({ path: path.join(OUT_DIR, 'atlas-qty-detailed-error.png'), fullPage: true }).catch(() => {});
    console.error(verify.error);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main();
