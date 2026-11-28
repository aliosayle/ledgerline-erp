import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const MEDIA =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(MEDIA, { recursive: true });

const report = { ok: true, checks: [] };
function check(n, p, d = '') {
  report.checks.push({ name: n, pass: !!p, detail: d });
  if (!p) report.ok = false;
  console.log((p ? 'PASS' : 'FAIL') + '  ' + n + (d ? ' — ' + d : ''));
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
page.setDefaultTimeout(45000);

await page.goto('http://127.0.0.1:5174/login', { waitUntil: 'domcontentloaded' });
await page.fill('#username', 'admin');
await page.fill('#password', 'admin123');
await page.click('button[type=submit]');
await page.waitForTimeout(800);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(700);

await page.getByText('Sales Order', { exact: true }).first().click();
await page.waitForSelector('.atlas-so-form', { timeout: 25000 });
await page.waitForTimeout(900);

const headers = await page.evaluate(() =>
  [...document.querySelectorAll('.atlas-so-body .dx-header-row .dx-datagrid-text-content')].map((el) =>
    (el.textContent || '').trim()
  )
);
check('has_disc_pct', headers.some((h) => /disc%/i.test(h)), JSON.stringify(headers));
check('has_disc_amt', headers.some((h) => /disc\s*amt/i.test(h)), JSON.stringify(headers));
check('no_pct2', !headers.some((h) => h === '%2' || /^%2$/i.test(h)), JSON.stringify(headers));

// Set price 100, disc% 50 → expect disc amt 50
const row = page.locator('.atlas-so-body .dx-datagrid-rowsview .dx-data-row').first();
const priceCell = row.locator('td').nth(4); // ITEM,QTY,FRAC,PACK,PRICE
await priceCell.dblclick();
await page.waitForTimeout(200);
await page.keyboard.type('100', { delay: 30 });
await page.keyboard.press('Enter');
await page.waitForTimeout(300);

const discPctIdx = headers.findIndex((h) => /disc%/i.test(h));
const discAmtIdx = headers.findIndex((h) => /disc\s*amt/i.test(h));
check('col_indexes', discPctIdx >= 0 && discAmtIdx >= 0, `${discPctIdx},${discAmtIdx}`);

if (discPctIdx >= 0) {
  await row.locator('td').nth(discPctIdx).dblclick();
  await page.waitForTimeout(200);
  await page.keyboard.type('50', { delay: 30 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
}

const afterPct = await page.evaluate((idxs) => {
  const tds = [...document.querySelectorAll('.atlas-so-body .dx-datagrid-rowsview .dx-data-row')[0]?.querySelectorAll('td') || []];
  return {
    pct: (tds[idxs.pct]?.textContent || '').replace(/\s+/g, ' ').trim(),
    amt: (tds[idxs.amt]?.textContent || '').replace(/\s+/g, ' ').trim(),
  };
}, { pct: discPctIdx, amt: discAmtIdx });
check(
  'pct50_shows_amt50',
  /50/.test(afterPct.pct) && /50/.test(afterPct.amt),
  JSON.stringify(afterPct)
);

if (discAmtIdx >= 0) {
  await row.locator('td').nth(discAmtIdx).dblclick();
  await page.waitForTimeout(300);
  const editor = page.locator('.atlas-so-body .dx-datagrid-rowsview input.dx-texteditor-input').first();
  await editor.click({ clickCount: 3 });
  await page.keyboard.type('25', { delay: 40 });
  await page.keyboard.press('Tab');
  await page.waitForTimeout(600);
}

const afterAmt = await page.evaluate((idxs) => {
  const tds = [...document.querySelectorAll('.atlas-so-body .dx-datagrid-rowsview .dx-data-row')[0]?.querySelectorAll('td') || []];
  return {
    cells: tds.slice(0, 10).map((td) => (td.textContent || '').replace(/\s+/g, ' ').trim()),
    pct: (tds[idxs.pct]?.textContent || '').replace(/\s+/g, ' ').trim(),
    amt: (tds[idxs.amt]?.textContent || '').replace(/\s+/g, ' ').trim(),
  };
}, { pct: discPctIdx, amt: discAmtIdx });
check(
  'amt25_shows_pct25',
  /25/.test(afterAmt.pct) && /25/.test(afterAmt.amt),
  JSON.stringify(afterAmt)
);

await page.screenshot({ path: path.join(MEDIA, 'line-discount-amt.png'), fullPage: false });
fs.writeFileSync(path.join(MEDIA, 'line-discount-amt-smoke.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await browser.close();
process.exit(report.ok ? 0 : 1);
