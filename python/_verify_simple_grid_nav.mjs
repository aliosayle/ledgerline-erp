/** Verify: ITEM ↓ opens list; mid-grid ↓ moves below (no spin); last ↓ appends; Tab select. */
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

// Seed two rows: set PRICE on row0, ArrowDown from last should append later.
await dataRows().first().locator('td').nth(4).dblclick();
await page.waitForTimeout(200);
await page.keyboard.type('10', { delay: 30 });
await page.keyboard.press('Enter');
await page.waitForTimeout(300);

// From last row PRICE, ArrowDown → append (1→2)
let count = await dataRows().count();
await dataRows().nth(count - 1).locator('td').nth(4).dblclick();
await page.waitForTimeout(200);
await page.keyboard.press('ArrowDown');
await page.waitForTimeout(700);
const afterAppend = await dataRows().count();
check('last_row_arrowdown_appends', afterAppend === count + 1, `${count}→${afterAppend}`);

await page.screenshot({ path: path.join(MEDIA, 'simple-grid-nav-arrowdown.png'), fullPage: false });

// Mid-grid: on row0 PRICE=10, ArrowDown should move to row1 same col — value stays 10
await dataRows().first().locator('td').nth(4).dblclick();
await page.waitForTimeout(250);
const priceBefore = await page.evaluate(() => {
  const input = document.querySelector(
    '.atlas-so-body .dx-datagrid-rowsview td.dx-editor-cell input.dx-texteditor-input'
  );
  return input ? String(input.value) : '';
});
await page.keyboard.press('ArrowDown');
await page.waitForTimeout(500);

const mid = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.atlas-so-body .dx-datagrid-rowsview .dx-data-row')];
  const row0Price = (rows[0]?.querySelectorAll('td')?.[4]?.textContent || '').replace(/\s+/g, ' ').trim();
  const focusedTd = document.querySelector('.atlas-so-body .dx-datagrid-rowsview td.dx-focused, .atlas-so-body .dx-datagrid-rowsview td.dx-editor-cell');
  const tr = focusedTd?.closest('tr');
  const rowIdx = tr && rows.indexOf(tr);
  const colIdx = focusedTd && tr ? [...tr.querySelectorAll('td')].indexOf(focusedTd) : -1;
  const active = document.activeElement;
  const editingVal =
    active && active.matches?.('input.dx-texteditor-input') ? String(active.value) : null;
  return { row0Price, rowIdx, colIdx, editingVal, priceBefore: null };
});
mid.priceBefore = priceBefore;
check(
  'mid_arrowdown_does_not_spin_price',
  !/^9(\.0+)?$/.test(String(mid.row0Price)) && /10/.test(String(mid.row0Price)),
  JSON.stringify(mid)
);
check(
  'mid_arrowdown_moves_to_row_below',
  mid.rowIdx === 1 && (mid.colIdx === 4 || mid.colIdx === -1 || mid.editingVal != null),
  JSON.stringify(mid)
);

await page.screenshot({ path: path.join(MEDIA, 'simple-grid-nav-mid-down.png'), fullPage: false });

// ITEM column: ArrowDown opens dropdown (do not append)
const beforeItem = await dataRows().count();
await dataRows().first().locator('td').nth(0).dblclick();
await page.waitForTimeout(350);
await page.keyboard.press('ArrowDown');
await page.waitForTimeout(500);
const itemOpen = await page.evaluate(() => {
  const popup = document.querySelector(
    '.dx-selectbox-popup-wrapper:not(.dx-state-invisible), .dx-overlay-wrapper.dx-selectbox-popup-wrapper:not(.dx-state-invisible), .dx-dropdowneditor-overlay:not(.dx-state-invisible)'
  );
  return { open: !!popup };
});
const afterItem = await dataRows().count();
check('item_arrowdown_opens_list', itemOpen.open, JSON.stringify(itemOpen));
check('item_arrowdown_no_append', afterItem === beforeItem, `${beforeItem}→${afterItem}`);

await page.screenshot({ path: path.join(MEDIA, 'simple-grid-nav-item-open.png'), fullPage: false });
await page.keyboard.press('Escape');
await page.waitForTimeout(200);

// Tab select-all
await dataRows().first().locator('td').nth(4).dblclick();
await page.waitForTimeout(250);
const sel = await page.evaluate(() => {
  const input = document.activeElement;
  if (!input || input.tagName !== 'INPUT') return { ok: false };
  return {
    ok: input.selectionStart === 0 && input.selectionEnd === (input.value || '').length,
    start: input.selectionStart,
    end: input.selectionEnd,
    val: input.value,
  };
});
check('edit_selects_contents', !!sel.ok, JSON.stringify(sel));
await page.keyboard.press('Tab');
await page.waitForTimeout(300);
const afterTab = await page.evaluate(() => {
  const input = document.activeElement;
  if (!input || input.tagName !== 'INPUT') return { ok: false, tag: input?.tagName };
  const val = input.value || '';
  return {
    ok: input.selectionStart === 0 && input.selectionEnd === val.length,
    start: input.selectionStart,
    end: input.selectionEnd,
    val,
  };
});
check('tab_selects_contents', !!afterTab.ok, JSON.stringify(afterTab));

await page.screenshot({ path: path.join(MEDIA, 'simple-grid-nav-tab-select.png'), fullPage: false });
fs.writeFileSync(
  path.join(MEDIA, 'simple-grid-nav-verify.json'),
  JSON.stringify({ ...report, mid, itemOpen, sel, afterTab }, null, 2)
);
console.log(JSON.stringify(report, null, 2));
await browser.close();
process.exit(report.ok ? 0 : 1);
