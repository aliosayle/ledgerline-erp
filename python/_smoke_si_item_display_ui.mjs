/**
 * Prove SI ITEM column shows "CODE — name". Prefer SI17172228AMM on F001 statement.
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const BASE = 'http://127.0.0.1:5174';
const OUT = path.resolve(
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/statement-open'
);
fs.mkdirSync(OUT, { recursive: true });

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(60000);

  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2500);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(800);

  await page.locator('aside input[placeholder*="Search" i]').first().fill('Stock');
  await page.waitForTimeout(400);
  await page.locator('aside').getByText('Stock', { exact: true }).first().click({ force: true });
  await page.waitForTimeout(2500);
  await page.locator('.dx-datagrid-search-panel input:visible').first().fill('F001');
  await page.waitForTimeout(1200);
  await page.locator('.dx-data-row:visible').filter({ hasText: 'F001' }).first().dblclick();
  await page.waitForTimeout(4000);

  let row = page
    .locator('.atlas-items-statement-grid .dx-data-row:visible')
    .filter({ hasText: 'SI17172228AMM' });
  if (!(await row.count())) {
    row = page.locator('.atlas-items-statement-grid .dx-data-row:visible').filter({ hasText: /Sales/ });
  }
  await row.first().dblclick();
  await page.waitForTimeout(5000);

  const ui = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.atlas-so-form .dx-datagrid-rowsview .dx-data-row')];
    const itemTexts = rows
      .map((r) => {
        const tds = [...r.querySelectorAll('td')].map((td) => (td.textContent || '').trim());
        return tds.find((t) => /^F\d+/.test(t)) || '';
      })
      .filter(Boolean);
    return {
      itemTexts: itemTexts.slice(0, 8),
      named: itemTexts.filter((t) => t.includes('—')).slice(0, 8),
      accountHint: (document.body.innerText.match(/\d+\s*—\s*[^\n]{3,40}/) || [])[0] || null,
    };
  });

  const shot = path.join(OUT, 'atlas-si-item-code-name.png');
  await page.screenshot({ path: shot, fullPage: false });
  console.log(JSON.stringify({ ui, shot }, null, 2));
  await browser.close();
  process.exit(ui.named.length >= 1 ? 0 : 2);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
