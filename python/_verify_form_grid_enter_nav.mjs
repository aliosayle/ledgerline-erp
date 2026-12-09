/** Verify Enter Tab-like cell flow + ArrowDown append on Sales Order lines. */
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
await page.waitForTimeout(900);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(800);
await page.getByText('Sales Order', { exact: true }).first().click();
await page.waitForSelector('.atlas-so-form', { timeout: 25000 });
await page.waitForTimeout(900);

const dataRows = () => page.locator('.atlas-so-body .dx-datagrid-rowsview .dx-data-row');

async function activeField() {
  return page.evaluate(() => {
    const active = document.activeElement;
    const td = active?.closest?.('td');
    const tr = td?.closest?.('tr');
    const rows = [...document.querySelectorAll('.atlas-so-body .dx-datagrid-rowsview .dx-data-row')];
    const rowIdx = tr && rows.includes(tr) ? rows.indexOf(tr) : -1;
    const colIdx = td && tr ? [...tr.querySelectorAll('td')].indexOf(td) : -1;
    const headerCells = [
      ...document.querySelectorAll(
        '.atlas-so-body .dx-datagrid-headers .dx-header-row td, .atlas-so-body .dx-datagrid-headers .dx-header-row th'
      ),
    ];
    const caption = (headerCells[colIdx]?.textContent || '').replace(/\s+/g, ' ').trim();
    const val =
      active && active.matches?.('input.dx-texteditor-input') ? String(active.value) : null;
    const popup = !!document.querySelector(
      '.dx-selectbox-popup-wrapper:not(.dx-state-invisible), .dx-overlay-wrapper.dx-selectbox-popup-wrapper:not(.dx-state-invisible), .dx-dropdowneditor-overlay:not(.dx-state-invisible)'
    );
    return { rowIdx, colIdx, caption, val, popup };
  });
}

// --- 1) ITEM: type f001, Enter selects product and closes list ---
await dataRows().first().locator('td').nth(0).dblclick();
await page.waitForTimeout(250);
await page.keyboard.type('f001', { delay: 40 });
await page.waitForTimeout(600);
await page.keyboard.press('ArrowDown'); // ensure highlight in list if needed
await page.waitForTimeout(250);
let beforeSelect = await activeField();
check('item_list_open_after_type', beforeSelect.popup || beforeSelect.colIdx === 0, JSON.stringify(beforeSelect));
await page.keyboard.press('Enter');
await page.waitForTimeout(500);
let afterSelect = await activeField();
check('enter_selects_closes_list', !afterSelect.popup, JSON.stringify(afterSelect));
check(
  'still_on_item_or_ready',
  afterSelect.colIdx === 0 || /F001|ITEM/i.test(String(afterSelect.caption + afterSelect.val)),
  JSON.stringify(afterSelect)
);
await page.screenshot({ path: path.join(MEDIA, 'form-grid-enter-item-select.png'), fullPage: false });

// --- 2) Enter again → QTY ---
await page.keyboard.press('Enter');
await page.waitForTimeout(450);
let onQty = await activeField();
check(
  'enter_moves_to_qty',
  onQty.colIdx === 1 || /QTY/i.test(onQty.caption),
  JSON.stringify(onQty)
);

// --- 3) Further Enter → FRAC then PACK ---
await page.keyboard.press('Enter');
await page.waitForTimeout(350);
let onFrac = await activeField();
check(
  'enter_moves_to_frac',
  onFrac.colIdx === 2 || /FRAC/i.test(onFrac.caption),
  JSON.stringify(onFrac)
);
await page.keyboard.press('Enter');
await page.waitForTimeout(350);
let onPack = await activeField();
check(
  'enter_moves_to_pack',
  onPack.colIdx === 3 || /PACK/i.test(onPack.caption),
  JSON.stringify(onPack)
);
await page.screenshot({ path: path.join(MEDIA, 'form-grid-enter-row-flow.png'), fullPage: false });

// --- 4) From PRICE (col 4), ArrowDown on last row → append + ITEM ---
const countBefore = await dataRows().count();
await dataRows().nth(countBefore - 1).locator('td').nth(4).dblclick();
await page.waitForTimeout(250);
await page.keyboard.press('ArrowDown');
await page.waitForTimeout(700);
const countAfter = await dataRows().count();
check('arrowdown_appends_line', countAfter === countBefore + 1, `${countBefore}→${countAfter}`);
let onNewItem = await activeField();
check(
  'new_row_focus_item',
  onNewItem.rowIdx === countAfter - 1 &&
    (onNewItem.colIdx === 0 || /ITEM/i.test(onNewItem.caption)),
  JSON.stringify(onNewItem)
);
await page.screenshot({ path: path.join(MEDIA, 'form-grid-enter-arrowdown-append.png'), fullPage: false });

fs.writeFileSync(path.join(MEDIA, 'form-grid-enter-nav-verify.json'), JSON.stringify(report, null, 2));
console.log(report.ok ? 'FLOW_OK form-grid-enter-nav' : 'FLOW_FAIL form-grid-enter-nav');
await browser.close();
process.exit(report.ok ? 0 : 1);
