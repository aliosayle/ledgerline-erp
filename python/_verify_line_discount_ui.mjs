/** UI: Disc Amt 5 and Disc% 5 stay exact (no 4.999 churn); totals = price*(1-d)*qty. */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const MEDIA =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(MEDIA, { recursive: true });

const report = { ok: true, checks: [], at: new Date().toISOString() };
function check(n, p, d = '') {
  report.checks.push({ name: n, pass: !!p, detail: d });
  if (!p) report.ok = false;
  console.log((p ? 'PASS' : 'FAIL') + '  ' + n + (d ? ' — ' + d : ''));
}

function cellText(tds, idx) {
  return (tds[idx]?.textContent || '').replace(/\s+/g, ' ').trim();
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
const discPctIdx = headers.findIndex((h) => /disc%/i.test(h));
const discAmtIdx = headers.findIndex((h) => /disc\s*amt/i.test(h));
const totalIdx = headers.findIndex((h) => /^total$/i.test(h));
check('has_disc_cols', discPctIdx >= 0 && discAmtIdx >= 0, JSON.stringify({ headers, discPctIdx, discAmtIdx, totalIdx }));

const row = page.locator('.atlas-so-body .dx-datagrid-rowsview .dx-data-row').first();

async function setCell(colIdx, value) {
  await row.locator('td').nth(colIdx).dblclick();
  await page.waitForTimeout(200);
  const editor = page.locator('.atlas-so-body .dx-datagrid-rowsview input.dx-texteditor-input').first();
  await editor.click({ clickCount: 3 });
  await page.keyboard.type(String(value), { delay: 35 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
}

async function readDisc() {
  return page.evaluate(
    (idxs) => {
      const tds = [
        ...(document
          .querySelectorAll('.atlas-so-body .dx-datagrid-rowsview .dx-data-row')[0]
          ?.querySelectorAll('td') || []),
      ];
      return {
        pct: (tds[idxs.pct]?.textContent || '').replace(/\s+/g, ' ').trim(),
        amt: (tds[idxs.amt]?.textContent || '').replace(/\s+/g, ' ').trim(),
        total: idxs.total >= 0 ? (tds[idxs.total]?.textContent || '').replace(/\s+/g, ' ').trim() : '',
      };
    },
    { pct: discPctIdx, amt: discAmtIdx, total: totalIdx }
  );
}

// PRICE 100, QTY likely already 1 — set price then amount 5
await setCell(4, '100'); // PRICE
const afterPrice = await readDisc();

await setCell(discAmtIdx, '5');
const afterAmt5 = await readDisc();
check('amt5_stays_5', /^5(\.0+)?$/.test(afterAmt5.amt) || afterAmt5.amt === '5', JSON.stringify(afterAmt5));
check('amt5_not_4_999', !/4\.999/.test(afterAmt5.amt) && !/4\.99$/.test(afterAmt5.amt), JSON.stringify(afterAmt5));

// Change qty to 2 via QTY col (index 1) — amount mode must keep unit amt 5; total 190
await setCell(1, '2');
const afterQty2Amt = await readDisc();
check('amt5_survives_qty2', /^5(\.0+)?$/.test(afterQty2Amt.amt) || afterQty2Amt.amt === '5', JSON.stringify(afterQty2Amt));
check(
  'amt5_total_190',
  /190/.test(afterQty2Amt.total) || afterQty2Amt.total.includes('190'),
  JSON.stringify(afterQty2Amt)
);

await page.screenshot({ path: path.join(MEDIA, 'line-discount-accuracy-amt5.png'), fullPage: false });

// Switch to percent 5 — must stay 5
await setCell(discPctIdx, '5');
const afterPct5 = await readDisc();
check('pct5_stays_5', /^5(\.0+)?$/.test(afterPct5.pct) || afterPct5.pct === '5', JSON.stringify(afterPct5));
check('pct5_not_churn', !/4\.999/.test(afterPct5.pct) && !/4\.99$/.test(afterPct5.pct), JSON.stringify(afterPct5));
check(
  'pct5_total_190',
  /190/.test(afterPct5.total) || afterPct5.total.includes('190'),
  JSON.stringify(afterPct5)
);

await page.screenshot({ path: path.join(MEDIA, 'line-discount-accuracy-pct5.png'), fullPage: false });

fs.writeFileSync(path.join(MEDIA, 'line-discount-accuracy-ui-verify.json'), JSON.stringify({ ...report, afterPrice, afterAmt5, afterQty2Amt, afterPct5 }, null, 2));
console.log(JSON.stringify(report, null, 2));
await browser.close();
process.exit(report.ok ? 0 : 1);
