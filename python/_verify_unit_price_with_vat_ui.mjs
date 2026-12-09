/** UI: Unit w/VAT column = TOTAL / TotalQty after Disc + VAT. */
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
await page.reload({ waitUntil: 'domcontentloaded' }); // hard refresh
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
const discAmtIdx = headers.findIndex((h) => /disc\s*amt/i.test(h));
const vatIdx = headers.findIndex((h) => /^vat$/i.test(h));
const totalIdx = headers.findIndex((h) => /^total$/i.test(h));
const unitIdx = headers.findIndex((h) => /unit\s*w\/?vat/i.test(h));
check('has_unit_w_vat_col', unitIdx >= 0, JSON.stringify(headers));
check('cols_present', priceIdx >= 0 && discAmtIdx >= 0 && vatIdx >= 0 && totalIdx >= 0, JSON.stringify(headers));

const row = page.locator('.atlas-so-body .dx-datagrid-rowsview .dx-data-row').first();

async function setCell(colIdx, value) {
  await row.locator('td').nth(colIdx).dblclick();
  await page.waitForTimeout(200);
  const editor = page.locator('.atlas-so-body .dx-datagrid-rowsview input.dx-texteditor-input').first();
  await editor.click({ clickCount: 3 });
  await page.keyboard.type(String(value), { delay: 35 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(450);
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
      return {
        price: t(idxs.price),
        amt: t(idxs.amt),
        vat: t(idxs.vat),
        total: t(idxs.total),
        unit: t(idxs.unit),
      };
    },
    { price: priceIdx, amt: discAmtIdx, vat: vatIdx, total: totalIdx, unit: unitIdx }
  );
}

// QTY is typically col 1 after ITEM
await setCell(1, '2');
await setCell(priceIdx, '100');
await setCell(discAmtIdx, '5'); // PRICE → 95 net
await setCell(vatIdx, '16');
const after = await readRow();

const expectedUnit = 95 * 1.16; // 110.2
const expectedTotal = expectedUnit * 2; // 220.4
const unitNum = Number(String(after.unit).replace(/,/g, ''));
const totalNum = Number(String(after.total).replace(/,/g, ''));
check('price_net_95', /95/.test(after.price), JSON.stringify(after));
check('unit_w_vat_110_2', Math.abs(unitNum - expectedUnit) < 0.02, JSON.stringify(after));
check('total_220_4', Math.abs(totalNum - expectedTotal) < 0.02, JSON.stringify(after));
check(
  'unit_equals_total_over_qty',
  Math.abs(unitNum - totalNum / 2) < 0.02,
  JSON.stringify({ unitNum, totalNum })
);

await page.screenshot({ path: path.join(MEDIA, 'unit-price-with-vat-so.png'), fullPage: false });

fs.writeFileSync(
  path.join(MEDIA, 'unit-price-with-vat-verify.json'),
  JSON.stringify({ ...report, headers, after, expectedUnit, expectedTotal }, null, 2)
);
console.log(JSON.stringify(report, null, 2));
await browser.close();
process.exit(report.ok ? 0 : 1);
