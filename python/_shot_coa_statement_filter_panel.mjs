import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/coa-statement';
const BASE = 'http://127.0.0.1:5174';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1500, height: 960 } });
page.setDefaultTimeout(90000);

await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
await page.evaluate(() => localStorage.clear());
await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
await page.fill('#username', 'admin');
await page.fill('#password', 'admin123');
await page.click('button[type="submit"]');
await page.waitForTimeout(2000);

await page.getByText('Chart of Accounts', { exact: true }).first().click();
await page.waitForTimeout(2000);

const search = page.locator('.dx-datagrid-search-panel input').first();
await search.waitFor({ state: 'visible' });
await search.fill('42821451');
await page.waitForTimeout(1500);

await page.locator('.dx-data-row').filter({ hasText: '42821451' }).first().dblclick();
// Wait for ledger host + either rows or loading text
await page.waitForTimeout(2000);
await page.screenshot({ path: path.join(OUT, '_debug-ledger-open.png') });

const deadline = Date.now() + 90000;
while (Date.now() < deadline) {
  const info = await page.evaluate(() => {
    const hosts = [...document.querySelectorAll('.erp-grid-host')];
    return hosts.map((h) => ({
      text: (h.innerText || '').slice(0, 180).replace(/\s+/g, ' '),
      rows: h.querySelectorAll('.dx-data-row').length,
      filters: h.querySelectorAll('.dx-datagrid-filter-row').length,
      panel: h.querySelector('.dx-datagrid-filter-panel-text')?.textContent || null,
    }));
  });
  console.log('hosts', JSON.stringify(info));
  if (info.some((h) => h.rows > 0)) break;
  await page.waitForTimeout(2000);
}

const ledger = page.locator('.erp-grid-host').filter({ has: page.locator('.dx-data-row') }).last();
await ledger.waitFor({ state: 'visible', timeout: 10000 });

const headerTexts = await ledger.locator('.dx-datagrid-headers .dx-header-row > td').allTextContents();
const typeIdx = headerTexts.findIndex((h) => /^Type$/i.test((h || '').trim()));
console.log('typeIdx', typeIdx, headerTexts.map((h) => h.trim()));

const typeCell = ledger.locator('.dx-datagrid-filter-row > td').nth(typeIdx);
await typeCell.locator('input.dx-texteditor-input').fill('Payment');
await typeCell.locator('input.dx-texteditor-input').press('Enter');
await page.waitForTimeout(1500);

const panelText = await ledger.locator('.dx-datagrid-filter-panel-text').textContent().catch(() => null);
console.log('panelText', panelText);

await page.screenshot({ path: path.join(OUT, 'account-statement-filter-panel.png'), fullPage: false });
// Crop-ish: also capture bottom filter panel area
const box = await ledger.boundingBox();
if (box) {
  await page.screenshot({
    path: path.join(OUT, 'account-statement-filter-panel-closeup.png'),
    clip: {
      x: Math.max(0, box.x),
      y: Math.max(0, box.y + box.height - 220),
      width: Math.min(box.width, 1400),
      height: 220,
    },
  });
}

fs.writeFileSync(
  path.join(OUT, 'account-statement-filters-verify.json'),
  JSON.stringify(
    {
      panelText: (panelText || '').replace(/\s+/g, ' ').trim(),
      typeIdx,
      headers: headerTexts.map((h) => h.trim()),
      note: 'Filter row Type=Payment; PDF filterNote uses panel text or humanized combined filter',
    },
    null,
    2
  )
);

await browser.close();
console.log('OK');
