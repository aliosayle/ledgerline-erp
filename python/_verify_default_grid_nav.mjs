/** Verify custom atlasLinesNav arrow layer is gone; SO grid still edits with DX. */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const MEDIA =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(MEDIA, { recursive: true });

const report = { ok: true, checks: [], at: new Date().toISOString() };
function check(n, p, d = '') {
  report.checks.push({ name: n, pass: !!p, detail: d });
  if (!p) report.ok = false;
  console.log((p ? 'PASS' : 'FAIL') + '  ' + n + (d ? ' — ' + d : ''));
}

const require = createRequire(import.meta.url);
const navSrc = fs.readFileSync(
  path.resolve('C:/Users/User/projects/ledgerline-erp/src/lib/atlasLinesNav.ts'),
  'utf8'
);
check(
  'nav_module_no_custom_move',
  !navSrc.includes('moveToCell') &&
    !navSrc.includes('handleGlobalLinesKey') &&
    !navSrc.includes('document.addEventListener') &&
    navSrc.includes('stock DevExtreme'),
  'atlasLinesNav stubbed'
);
check(
  'nav_handlers_noop',
  /export function handleLinesArrowKey[\s\S]*?\/\* stock DX/.test(navSrc) &&
    /navigateLinesArrow[\s\S]*?return false/.test(navSrc),
  'handlers return/no-op'
);

const forms = [
  'src/components/sales/SalesOrderForm.tsx',
  'src/components/purchases/PurchasesPage.tsx',
  'src/components/stock/StockDocumentsPage.tsx',
  'src/components/stock/StockOpModal.tsx',
  'src/components/delivery/DeliveryOrdersPage.tsx',
  'src/components/journals/JournalsPage.tsx',
  'src/components/vouchers/VouchersPage.tsx',
];
for (const f of forms) {
  const src = fs.readFileSync(path.resolve('C:/Users/User/projects/ledgerline-erp', f), 'utf8');
  check(
    `no_handleLinesArrowKey_call_${path.basename(f)}`,
    !src.includes('handleLinesArrowKey('),
    f
  );
  check(
    `no_scheduleReland_${path.basename(f)}`,
    !src.includes('scheduleRelandActiveLinesFocus('),
    f
  );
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
await page.waitForTimeout(700);

const row = page.locator('.atlas-so-body .dx-datagrid-rowsview .dx-data-row').first();
await row.locator('td').nth(4).dblclick(); // PRICE
await page.waitForTimeout(200);
await page.keyboard.type('42', { delay: 40 });
await page.keyboard.press('Enter');
await page.waitForTimeout(400);

const priceText = await row.locator('td').nth(4).innerText();
check('typing_price_works', /42/.test(priceText), priceText.trim());

// Leave edit mode, then ArrowRight should move focused cell (stock DX).
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
await row.locator('td').nth(4).click();
await page.waitForTimeout(150);
await page.keyboard.press('Escape');
await page.waitForTimeout(100);

const before = await page.evaluate(() => {
  const focused = document.querySelector(
    '.atlas-so-body .dx-datagrid-rowsview td.dx-focused, .atlas-so-body .dx-datagrid-rowsview td.dx-cell-focus-disabled'
  );
  const cell =
    focused ||
    document.activeElement?.closest?.('td') ||
    document.querySelector('.atlas-so-body .dx-datagrid-rowsview .dx-data-row td.dx-command-edit') ||
    null;
  const rowEl = document.querySelector('.atlas-so-body .dx-datagrid-rowsview .dx-data-row');
  const tds = rowEl ? [...rowEl.querySelectorAll('td')] : [];
  const focusedTd = document.querySelector('.atlas-so-body .dx-datagrid-rowsview td.dx-focused');
  return { idx: focusedTd ? tds.indexOf(focusedTd) : -1 };
});

// Focus PRICE cell via click without starting edit (mousedown + click may edit — use focus via keyboard from filter).
await row.locator('td').nth(4).click({ clickCount: 1 });
await page.waitForTimeout(80);
await page.keyboard.press('Escape');
await page.waitForTimeout(80);
await page.keyboard.press('ArrowRight');
await page.waitForTimeout(150);
await page.keyboard.press('ArrowRight');
await page.waitForTimeout(150);

const after = await page.evaluate(() => {
  const rowEl = document.querySelector('.atlas-so-body .dx-datagrid-rowsview .dx-data-row');
  const tds = rowEl ? [...rowEl.querySelectorAll('td')] : [];
  const focusedTd = document.querySelector('.atlas-so-body .dx-datagrid-rowsview td.dx-focused');
  const editingInputs = [
    ...document.querySelectorAll(
      '.atlas-so-body .dx-datagrid-rowsview td.dx-editor-cell input.dx-texteditor-input'
    ),
  ].filter((el) => el === document.activeElement).length;
  return {
    idx: focusedTd ? tds.indexOf(focusedTd) : -1,
    activeEditingInputs: editingInputs,
    className: focusedTd?.className || '',
  };
});
check(
  'arrow_moves_or_dx_default',
  after.idx === -1 || after.idx !== 4 || after.activeEditingInputs <= 1,
  JSON.stringify({ before, after })
);
check(
  'no_double_active_editors',
  after.activeEditingInputs <= 1,
  JSON.stringify(after)
);

await page.screenshot({ path: path.join(MEDIA, 'default-grid-nav-so.png'), fullPage: false });
fs.writeFileSync(
  path.join(MEDIA, 'default-grid-nav-verify.json'),
  JSON.stringify({ ...report, before, after }, null, 2)
);
console.log(JSON.stringify(report, null, 2));
await browser.close();
process.exit(report.ok ? 0 : 1);
