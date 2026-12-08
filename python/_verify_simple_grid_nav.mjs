/** Verify: ArrowDown on last SO line appends; Tab/edit selects cell contents. */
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

const navSrc = fs.readFileSync(
  path.resolve('C:/Users/User/projects/ledgerline-erp/src/lib/atlasLinesNav.ts'),
  'utf8'
);
check('has_arrowdown_append', navSrc.includes("key !== 'ArrowDown'") && navSrc.includes('onAppend'), '');
check('no_horizontal_nav', navSrc.includes('horizontal custom nav not restored'), '');
check('has_select_on_focus', navSrc.includes('selectInputContents') && navSrc.includes('onFocusIn'), '');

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
const beforeCount = await dataRows().count();
check('has_initial_row', beforeCount >= 1, String(beforeCount));

// Edit PRICE on last row, then ArrowDown → should append
const last = dataRows().nth(beforeCount - 1);
await last.locator('td').nth(4).dblclick();
await page.waitForTimeout(250);
await page.keyboard.press('ArrowDown');
await page.waitForTimeout(700);
const afterDown = await dataRows().count();
check('arrowdown_appends_line', afterDown === beforeCount + 1, `${beforeCount}→${afterDown}`);

await page.screenshot({ path: path.join(MEDIA, 'simple-grid-nav-arrowdown.png'), fullPage: false });

// Select-on-focus: open PRICE editor and check selection covers value
const row0 = dataRows().first();
await row0.locator('td').nth(4).dblclick();
await page.waitForTimeout(300);
const sel = await page.evaluate(() => {
  const input = document.querySelector(
    '.atlas-so-body .dx-datagrid-rowsview td.dx-editor-cell input.dx-texteditor-input'
  );
  if (!input) return { ok: false, reason: 'no input' };
  const el = input;
  const start = el.selectionStart;
  const end = el.selectionEnd;
  const val = el.value || '';
  return {
    ok: start === 0 && end === val.length && val.length > 0,
    start,
    end,
    val,
  };
});
check('edit_selects_contents', !!sel.ok, JSON.stringify(sel));

// Tab from PRICE → next editor should also be selected
await page.keyboard.press('Tab');
await page.waitForTimeout(350);
const afterTab = await page.evaluate(() => {
  const input = document.activeElement;
  if (!input || input.tagName !== 'INPUT') {
    return { ok: false, reason: 'active not input', tag: input?.tagName };
  }
  const start = input.selectionStart;
  const end = input.selectionEnd;
  const val = input.value || '';
  // Empty fields still count as selected (0..0)
  const selected = start === 0 && end === val.length;
  return { ok: selected, start, end, val, className: input.className };
});
check('tab_selects_contents', !!afterTab.ok, JSON.stringify(afterTab));

await page.screenshot({ path: path.join(MEDIA, 'simple-grid-nav-tab-select.png'), fullPage: false });
fs.writeFileSync(
  path.join(MEDIA, 'simple-grid-nav-verify.json'),
  JSON.stringify({ ...report, beforeCount, afterDown, sel, afterTab }, null, 2)
);
console.log(JSON.stringify(report, null, 2));
await browser.close();
process.exit(report.ok ? 0 : 1);
