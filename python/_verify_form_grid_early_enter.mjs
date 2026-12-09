/** Verify Enter before ITEM search finishes still selects F001. */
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

// Slow the stock search so Enter races ahead of results.
await page.route('**/api/**/stock**', async (route) => {
  await new Promise((r) => setTimeout(r, 600));
  await route.continue();
});
await page.route('**/stock-items/**', async (route) => {
  await new Promise((r) => setTimeout(r, 600));
  await route.continue();
});

await dataRows().first().locator('td').nth(0).dblclick();
await page.waitForTimeout(150);
// Type fast and Enter immediately — do not wait for popup items.
await page.keyboard.type('f001', { delay: 15 });
await page.keyboard.press('Enter'); // early Enter while search pending
await page.waitForTimeout(1800);

const after = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.atlas-so-body .dx-datagrid-rowsview .dx-data-row')];
  const tds = rows[0]?.querySelectorAll('td') || [];
  const itemText = (tds[0]?.textContent || '').replace(/\s+/g, ' ').trim();
  const active = document.activeElement;
  const inputVal =
    active && active.matches?.('input.dx-texteditor-input') ? String(active.value) : null;
  const popup = !!document.querySelector(
    '.dx-selectbox-popup-wrapper:not(.dx-state-invisible), .dx-dropdowneditor-overlay:not(.dx-state-invisible)'
  );
  return { itemText, inputVal, popup };
});

check(
  'early_enter_selects_f001',
  /F001/i.test(after.itemText) || /F001/i.test(String(after.inputVal || '')),
  JSON.stringify(after)
);
check('cell_not_empty', !!(after.itemText || after.inputVal), JSON.stringify(after));

await page.screenshot({ path: path.join(MEDIA, 'form-grid-early-enter-item.png'), fullPage: false });

// Second Enter should advance to QTY with F001 kept.
await page.keyboard.press('Enter');
await page.waitForTimeout(450);
const after2 = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.atlas-so-body .dx-datagrid-rowsview .dx-data-row')];
  const tds = rows[0]?.querySelectorAll('td') || [];
  const itemText = (tds[0]?.textContent || '').replace(/\s+/g, ' ').trim();
  const active = document.activeElement;
  const td = active?.closest?.('td');
  const colIdx = td && td.parentElement ? [...td.parentElement.querySelectorAll('td')].indexOf(td) : -1;
  return { itemText, colIdx };
});
check('f001_kept_after_second_enter', /F001/i.test(after2.itemText), JSON.stringify(after2));
check('second_enter_to_qty', after2.colIdx === 1, JSON.stringify(after2));

fs.writeFileSync(path.join(MEDIA, 'form-grid-early-enter-verify.json'), JSON.stringify(report, null, 2));
console.log(report.ok ? 'FLOW_OK early-enter-item' : 'FLOW_FAIL early-enter-item');
await browser.close();
process.exit(report.ok ? 0 : 1);
