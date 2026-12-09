/** JE line grid: Enter Acc→Cur; ArrowDown on last row appends + Acc. */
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

const side = page.locator('aside, nav').first();
const jeBtn = side.locator('button, a').filter({ hasText: /^Journal Entry$/i }).first();
if (!(await jeBtn.isVisible().catch(() => false))) {
  await side.locator('button, a').filter({ hasText: /^Accounts$/i }).first().click();
  await page.waitForTimeout(400);
}
await jeBtn.click();
await page.waitForSelector('.atlas-je-lines .dx-datagrid-rowsview', { timeout: 25000 });
await page.waitForTimeout(1000);

const headers = await page.evaluate(() =>
  [...document.querySelectorAll('.atlas-so-form .dx-datagrid-headers .dx-header-row > td')].map(
    (td) => (td.textContent || '').replace(/\+/g, '').trim()
  )
);
const accIdx = headers.findIndex((t) => /^Acc\s*#/i.test(t));
const curIdx = headers.findIndex((t) => /^Cur$/i.test(t));
const noteIdx = headers.findIndex((t) => /^Note$/i.test(t));
const debitIdx = headers.findIndex((t) => /^Debit$/i.test(t));
check('cols', accIdx >= 0 && curIdx >= 0 && (noteIdx >= 0 || debitIdx >= 0), JSON.stringify(headers));

const rows = () => page.locator('.atlas-je-lines .dx-datagrid-rowsview .dx-data-row');
const rowCount = async () => rows().count();

const before = await rowCount();
await rows().first().locator(':scope > td').nth(accIdx).dblclick();
await page.waitForTimeout(200);
await page.keyboard.type('1010001', { delay: 20 });
await page.keyboard.press('Enter');
await page.waitForTimeout(900);
await page.keyboard.press('Enter');
await page.waitForTimeout(450);

const onCur = await page.evaluate(() => {
  const headers = [
    ...document.querySelectorAll('.atlas-so-form .dx-datagrid-headers .dx-header-row > td'),
  ].map((td) => (td.textContent || '').replace(/\+/g, '').trim());
  const ae = document.activeElement;
  const td = ae?.closest?.('td');
  const row = ae?.closest?.('.dx-data-row');
  let col = -1;
  if (row && td) col = [...row.children].indexOf(td);
  return { col, header: headers[col] || null, val: ae && 'value' in ae ? String(ae.value) : null };
});
check('enter_acc_to_cur', onCur.col === curIdx || /^Cur$/i.test(String(onCur.header || '')), JSON.stringify(onCur));

// ArrowDown on lookup opens list — move to Note/Debit (non-lookup) then ArrowDown appends.
await page.keyboard.press('Escape');
await page.waitForTimeout(120);
await page.keyboard.press('Enter'); // Cur → Note
await page.waitForTimeout(350);
const nonLookupIdx = noteIdx >= 0 ? noteIdx : debitIdx;
const onNonLookup = await page.evaluate(() => {
  const headers = [
    ...document.querySelectorAll('.atlas-so-form .dx-datagrid-headers .dx-header-row > td'),
  ].map((td) => (td.textContent || '').replace(/\+/g, '').trim());
  const ae = document.activeElement;
  const td = ae?.closest?.('td');
  const row = ae?.closest?.('.dx-data-row');
  let col = -1;
  if (row && td) col = [...row.children].indexOf(td);
  return { col, header: headers[col] || null };
});
check(
  'enter_cur_to_note_or_debit',
  onNonLookup.col === nonLookupIdx || /^(Note|Debit)$/i.test(String(onNonLookup.header || '')),
  JSON.stringify(onNonLookup)
);

await page.keyboard.press('ArrowDown');
await page.waitForTimeout(600);
const after = await rowCount();
check('arrowdown_appends', after === before + 1, `${before}→${after}`);

const focusAcc = await page.evaluate((idx) => {
  const headers = [
    ...document.querySelectorAll('.atlas-so-form .dx-datagrid-headers .dx-header-row > td'),
  ].map((td) => (td.textContent || '').replace(/\+/g, '').trim());
  const ae = document.activeElement;
  const td = ae?.closest?.('td');
  const row = ae?.closest?.('.dx-data-row');
  let col = -1;
  let rowIdx = -1;
  if (row && td) {
    col = [...row.children].indexOf(td);
    const all = [...document.querySelectorAll('.atlas-je-lines .dx-datagrid-rowsview .dx-data-row')];
    rowIdx = all.indexOf(row);
  }
  return { col, rowIdx, header: headers[col] || null };
}, accIdx);
check(
  'new_row_focus_acc',
  focusAcc.rowIdx === after - 1 && (focusAcc.col === accIdx || /^Acc/i.test(String(focusAcc.header || ''))),
  JSON.stringify(focusAcc)
);

await page.screenshot({ path: path.join(MEDIA, 'form-grid-je-enter-nav.png'), fullPage: false });
fs.writeFileSync(path.join(MEDIA, 'form-grid-je-enter-nav-verify.json'), JSON.stringify(report, null, 2));
console.log(report.ok ? 'FLOW_OK je-enter-nav' : 'FLOW_FAIL je-enter-nav');
await browser.close();
process.exit(report.ok ? 0 : 1);
