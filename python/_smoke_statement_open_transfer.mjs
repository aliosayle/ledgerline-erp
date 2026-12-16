/**
 * Smoke: Statement Transfer row → StockOpModal view-only with lines.
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const BASE = 'http://127.0.0.1:5174';
const OUT = path.resolve(
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/statement-open'
);
fs.mkdirSync(OUT, { recursive: true });

async function login(page) {
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.waitForSelector('#username', { timeout: 20000 });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2500);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(60000);
  await login(page);
  await page.reload({ waitUntil: 'networkidle' });

  const search = page.locator('aside input[placeholder*="Search" i]').first();
  await search.fill('Stock');
  await page.waitForTimeout(400);
  await page.locator('aside').getByText('Stock', { exact: true }).first().click({ force: true });
  await page.waitForTimeout(2500);
  await page.locator('.dx-datagrid-search-panel input:visible').first().fill('F003');
  await page.waitForTimeout(1200);
  await page.locator('.dx-data-row:visible').filter({ hasText: 'F003' }).first().dblclick();
  await page.waitForTimeout(3500);

  const xfer = page
    .locator('.atlas-items-statement-grid .dx-data-row:visible')
    .filter({ hasText: /Transfer/i })
    .first();
  const result = { ok: false, toast: [], modal: false };
  if ((await xfer.count()) === 0) {
    result.error = 'no Transfer row';
  } else {
    await xfer.dblclick();
    await page.waitForTimeout(4500);
    result.toast = await page.locator('[data-sonner-toast]').allTextContents().catch(() => []);
    const body = await page.locator('body').innerText();
    result.modal =
      /Stock Transaction|view only|Transfer/i.test(body) &&
      !/no linked ATLAS|Only Transfer \/ Adjust/i.test(result.toast.join(' '));
    // view-only toast is OK
    const blocked = result.toast.some((t) => /no linked ATLAS|Document has no lines/i.test(t));
    result.ok = result.modal && !blocked;
    await page.screenshot({ path: path.join(OUT, 'atlas-f003-statement-open-transfer.png'), fullPage: false });
  }
  fs.writeFileSync(path.join(OUT, 'statement-open-transfer-verify.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  await browser.close();
  process.exit(result.ok ? 0 : 2);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
