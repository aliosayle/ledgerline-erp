/** UI: Disc% / Amt update PRICE to net; keep exact 5; TOTAL = net×qty before VAT. */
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
const priceIdx = headers.findIndex((h) => /^price$/i.test(h));
const discPctIdx = headers.findIndex((h) => /disc%/i.test(h));
const discAmtIdx = headers.findIndex((h) => /disc\s*amt/i.test(h));
const totalIdx = headers.findIndex((h) => /^total$/i.test(h));
check('cols', priceIdx >= 0 && discPctIdx >= 0 && discAmtIdx >= 0, JSON.stringify(headers));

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

async function readRow() {
  return page.evaluate(
    (idxs) => {
      const tds = [
        ...(document
          .querySelectorAll('.atlas-so-body .dx-datagrid-rowsview .dx-data-row')[0]
          ?.querySelectorAll('td') || []),
      ];
      const t = (i) => (tds[i]?.textContent || '').replace(/\s+/g, ' ').trim();
      return { price: t(idxs.price), pct: t(idxs.pct), amt: t(idxs.amt), total: t(idxs.total) };
    },
    { price: priceIdx, pct: discPctIdx, amt: discAmtIdx, total: totalIdx }
  );
}

await setCell(1, '2'); // QTY
await setCell(priceIdx, '100');
await setCell(discAmtIdx, '5');
const afterAmt = await readRow();
check('amt5_stays', /^5(\.0+)?$/.test(afterAmt.amt) || afterAmt.amt === '5', JSON.stringify(afterAmt));
check('price_net_95_after_amt', /95/.test(afterAmt.price), JSON.stringify(afterAmt));
check('total_190_after_amt', /190/.test(afterAmt.total), JSON.stringify(afterAmt));
await page.screenshot({ path: path.join(MEDIA, 'line-discount-accuracy-amt5.png'), fullPage: false });

await setCell(priceIdx, '100'); // reset list
await setCell(discPctIdx, '5');
const afterPct = await readRow();
check('pct5_stays', /^5(\.0+)?$/.test(afterPct.pct) || afterPct.pct === '5', JSON.stringify(afterPct));
check('price_net_95_after_pct', /95/.test(afterPct.price), JSON.stringify(afterPct));
check('total_190_after_pct', /190/.test(afterPct.total), JSON.stringify(afterPct));
await page.screenshot({ path: path.join(MEDIA, 'line-discount-accuracy-pct5.png'), fullPage: false });

fs.writeFileSync(
  path.join(MEDIA, 'line-discount-accuracy-ui-verify.json'),
  JSON.stringify({ ...report, afterAmt, afterPct }, null, 2)
);
console.log(JSON.stringify(report, null, 2));
await browser.close();
process.exit(report.ok ? 0 : 1);
