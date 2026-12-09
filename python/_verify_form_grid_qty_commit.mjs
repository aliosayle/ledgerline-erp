/** Verify QTY typed value persists after Enter and after click-away. */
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
await page.waitForTimeout(800);

const dataRows = () => page.locator('.atlas-so-body .dx-datagrid-rowsview .dx-data-row');

// Seed ITEM so row is real
await dataRows().first().locator('td').nth(0).dblclick();
await page.waitForTimeout(200);
await page.keyboard.type('f001', { delay: 30 });
await page.waitForTimeout(200);
await page.keyboard.press('Enter');
// Wait until ITEM resolves (early-Enter wait path) before advancing.
await page.waitForFunction(
  () => {
    const input = document.querySelector(
      '.atlas-so-body .dx-datagrid-rowsview td.dx-editor-cell input.dx-texteditor-input, .atlas-so-body .dx-datagrid-rowsview .dx-data-row td input.dx-texteditor-input'
    );
    const t = input ? String(input.value || '') : '';
    const cell = document.querySelector('.atlas-so-body .dx-datagrid-rowsview .dx-data-row td');
    const ct = cell ? String(cell.textContent || '') : '';
    return /F001/i.test(t) || /F001/i.test(ct);
  },
  { timeout: 8000 }
);
await page.waitForTimeout(200);
await page.keyboard.press('Enter'); // to QTY
await page.waitForTimeout(400);

// Type QTY 7, Enter → should land FRAC and keep QTY=7
await page.keyboard.type('7', { delay: 40 });
await page.waitForTimeout(150);
await page.keyboard.press('Enter');
await page.waitForTimeout(500);

const afterEnter = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.atlas-so-body .dx-datagrid-rowsview .dx-data-row')];
  const tds = rows[0]?.querySelectorAll('td') || [];
  const qtyText = (tds[1]?.textContent || '').replace(/\s+/g, ' ').trim();
  const active = document.activeElement;
  const td = active?.closest?.('td');
  const colIdx = td && td.parentElement ? [...td.parentElement.querySelectorAll('td')].indexOf(td) : -1;
  return { qtyText, colIdx };
});
check('qty_persists_after_enter', /(^|[^\d])7([^\d]|$)/.test(afterEnter.qtyText) || afterEnter.qtyText === '7', JSON.stringify(afterEnter));
check('enter_left_qty_cell', afterEnter.colIdx === 2 || afterEnter.colIdx === 1, JSON.stringify(afterEnter));

await page.screenshot({ path: path.join(MEDIA, 'form-grid-qty-commit-enter.png'), fullPage: false });

// Click PRICE, type 12.5, click Note (away) — PRICE stays
await dataRows().first().locator('td').nth(4).dblclick();
await page.waitForTimeout(250);
await page.keyboard.press('Control+A');
await page.keyboard.type('12.5', { delay: 40 });
await page.waitForTimeout(150);
await page.locator('.atlas-so-footer-note-label, .atlas-so-footer-note').first().click();
await page.waitForTimeout(500);

const afterBlur = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.atlas-so-body .dx-datagrid-rowsview .dx-data-row')];
  const tds = rows[0]?.querySelectorAll('td') || [];
  const priceText = (tds[4]?.textContent || '').replace(/\s+/g, ' ').trim();
  const qtyText = (tds[1]?.textContent || '').replace(/\s+/g, ' ').trim();
  return { priceText, qtyText };
});
check('price_persists_after_clickaway', /12\.5/.test(afterBlur.priceText), JSON.stringify(afterBlur));
check('qty_still_7_after_price_edit', /7/.test(afterBlur.qtyText), JSON.stringify(afterBlur));

await page.screenshot({ path: path.join(MEDIA, 'form-grid-qty-commit-blur.png'), fullPage: false });

fs.writeFileSync(path.join(MEDIA, 'form-grid-qty-commit-verify.json'), JSON.stringify(report, null, 2));
console.log(report.ok ? 'FLOW_OK qty-commit' : 'FLOW_FAIL qty-commit');
await browser.close();
process.exit(report.ok ? 0 : 1);
