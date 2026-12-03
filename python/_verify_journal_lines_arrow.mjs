/**
 * JE line-grid keyboard nav (fresh atlasLinesNav).
 * Acc # / Tab / arrows / Enter-Down append / Debit select-on-focus.
 */
import { chromium } from 'playwright';
import fs from 'fs';

const OUT =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/journal';
fs.mkdirSync(OUT, { recursive: true });

const report = { ok: true, checks: [], shots: [], headers: [] };
function check(name, pass, detail = '') {
  report.checks.push({ name, pass: !!pass, detail });
  if (!pass) report.ok = false;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

async function caretState(page) {
  return page.evaluate(() => {
    const active = document.activeElement;
    const fallback = document.querySelector(
      '.atlas-so-form .dx-datagrid-rowsview .dx-data-row td.dx-editor-cell.dx-focused input.dx-texteditor-input, .atlas-so-form .dx-datagrid-rowsview .dx-data-row td.dx-editor-cell input.dx-texteditor-input'
    );
    const el =
      active &&
      active.classList?.contains('dx-texteditor-input') &&
      active.closest('.dx-datagrid-rowsview')
        ? active
        : fallback;
    if (!el || el.selectionStart == null) return null;
    const td = el.closest('td');
    const row = el.closest('.dx-data-row');
    const rows = [...document.querySelectorAll('.atlas-so-form .dx-datagrid-rowsview .dx-data-row')];
    const headers = [
      ...document.querySelectorAll('.atlas-so-form .dx-datagrid-headers .dx-header-row > td'),
    ];
    let colIndex = -1;
    if (row && td) colIndex = [...row.querySelectorAll(':scope > td')].indexOf(td);
    const field = colIndex >= 0 ? (headers[colIndex]?.textContent || '').replace(/\+/g, '').trim() : '';
    const start = el.selectionStart;
    const end = el.selectionEnd ?? start;
    const value = String(el.value ?? '');
    return {
      field,
      colIndex,
      rowIndex: rows.indexOf(row),
      value,
      start,
      end,
      allSelected: value.length > 0 && start === 0 && end === value.length,
      atStart: start === end && start === 0,
      atEnd: start === end && start === value.length,
      kind: el.closest('.dx-selectbox')
        ? 'select'
        : el.closest('.dx-numberbox')
          ? 'number'
          : 'text',
      inRowsView: !!el.closest('.dx-datagrid-rowsview'),
    };
  });
}

function headerIndex(headers, re) {
  return headers.findIndex((t) => re.test(t));
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(25000);

try {
  await page.goto('http://127.0.0.1:5174/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(800);
  await page.goto(`http://127.0.0.1:5174/?cb=${Date.now()}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);

  await page.getByText('Journal Entry', { exact: true }).first().click({ timeout: 15000 });
  await page.waitForSelector('.atlas-so-form .dx-datagrid-rowsview', { timeout: 15000 });
  await page.waitForTimeout(1200);

  const rows = () => page.locator('.atlas-so-form .dx-datagrid-rowsview .dx-data-row');
  const headers = await page.evaluate(() =>
    [...document.querySelectorAll('.atlas-so-form .dx-datagrid-headers .dx-header-row > td')].map(
      (td) => (td.textContent || '').replace(/\+/g, '').trim()
    )
  );
  report.headers = headers;
  console.log('HEADERS', JSON.stringify(headers));

  const accIdx = headerIndex(headers, /^Acc\s*#/i);
  const nameIdx = headerIndex(headers, /^Name$/i);
  const curIdx = headerIndex(headers, /^Cur$/i);
  const noteIdx = headerIndex(headers, /^Note$/i);
  const debitIdx = headerIndex(headers, /^Debit$/i);
  const creditIdx = headerIndex(headers, /^Credit$/i);
  const codeIdx = headerIndex(headers, /^Code$/i);
  const colsBtn = await page.locator('.atlas-so-form .atlas-so-cols-btn').count();

  check('acc-hash-col', accIdx === 0, JSON.stringify({ accIdx, headers }));
  check('name-readonly-col', nameIdx > 0, `nameIdx=${nameIdx}`);
  check('no-separate-code-col', codeIdx < 0, `codeIdx=${codeIdx}`);
  check('columns-btn-in-header', colsBtn > 0, `colsBtn=${colsBtn}`);
  check(
    'debit-credit-present',
    debitIdx > accIdx && creditIdx > debitIdx,
    JSON.stringify({ debitIdx, creditIdx, noteIdx, curIdx })
  );

  const cell = (r, c) => rows().nth(r).locator(':scope > td').nth(c);

  // Focus Acc # lookup
  await cell(0, accIdx).dblclick();
  await page.waitForTimeout(400);
  let s = await caretState(page);
  check(
    'start-on-acc-lookup',
    s && s.colIndex === accIdx && s.kind === 'select',
    JSON.stringify(s)
  );

  // → skips Name (read-only) → Cur
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(220);
  s = await caretState(page);
  check(
    'right-skips-name-to-cur',
    s && s.colIndex === curIdx && curIdx > nameIdx,
    JSON.stringify(s)
  );

  // Tab from Cur toward Debit (passes Note / optional REF)
  let guard = 0;
  while (s && s.colIndex !== debitIdx && guard < 12) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(160);
    s = await caretState(page);
    guard += 1;
  }
  check('tab-to-debit', s && s.colIndex === debitIdx && s.kind === 'number', JSON.stringify(s));
  check(
    'debit-select-on-focus',
    s && s.colIndex === debitIdx && (s.allSelected || s.value === '' || s.value === '0' || s.value === '0.00'),
    JSON.stringify(s)
  );

  // Type replaces selected 0
  await page.keyboard.type('12.5');
  await page.waitForTimeout(150);
  s = await caretState(page);
  check('debit-type-replace', s && /12\.?5/.test(String(s.value || '')), JSON.stringify(s));

  // Mid-caret walk stays in Debit
  await page.evaluate(() => {
    const input = document.querySelector(
      '.atlas-so-form .dx-datagrid-rowsview .dx-data-row td.dx-editor-cell input.dx-texteditor-input'
    );
    if (input) {
      input.focus();
      const v = String(input.value || '');
      const mid = Math.max(1, Math.min(v.length - 1, 2));
      input.setSelectionRange(mid, mid);
    }
  });
  await page.waitForTimeout(80);
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(80);
  s = await caretState(page);
  check('debit-caret-walk-left', s && s.colIndex === debitIdx, JSON.stringify(s));

  // Full selection → → leaves to Credit
  await page.keyboard.press('Control+A');
  await page.waitForTimeout(80);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(220);
  s = await caretState(page);
  check(
    'right-to-credit-selected',
    s && s.colIndex === creditIdx && s.kind === 'number',
    JSON.stringify(s)
  );

  // Shift+Tab back to Debit
  await page.keyboard.press('Shift+Tab');
  await page.waitForTimeout(220);
  s = await caretState(page);
  check('shift-tab-to-debit', s && s.colIndex === debitIdx, JSON.stringify(s));

  // ↓ from Debit on last row appends + focuses Acc #
  let beforeCount = await rows().count();
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(700);
  let afterCount = await rows().count();
  s = await caretState(page);
  check(
    'down-from-debit-appends',
    afterCount === beforeCount + 1,
    `before=${beforeCount} after=${afterCount}`
  );
  check(
    'down-from-debit-focus-acc',
    s && s.rowIndex === beforeCount && s.colIndex === accIdx && s.kind === 'select',
    JSON.stringify(s)
  );

  // ↑ returns same column (Acc #)
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(400);
  s = await caretState(page);
  check(
    'up-returns-acc',
    s && s.rowIndex === beforeCount - 1 && s.colIndex === accIdx,
    JSON.stringify(s)
  );

  // Enter from Acc # opens lookup (not append)
  await cell(0, accIdx).dblclick();
  await page.waitForTimeout(300);
  beforeCount = await rows().count();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  const listOpen = await page.evaluate(() => {
    const items = document.querySelectorAll(
      '.dx-overlay-wrapper:not(.dx-state-invisible) .dx-list-item, .dx-selectbox-popup-wrapper:not(.dx-state-invisible) .dx-list-item'
    );
    return items.length > 0;
  });
  afterCount = await rows().count();
  check('enter-opens-acc-lookup', listOpen, `listOpen=${listOpen} rows=${afterCount}`);
  check('enter-on-lookup-no-append', afterCount === beforeCount, `before=${beforeCount} after=${afterCount}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // ↓ from Acc # on last row appends (SO pattern; Enter on non-lookup stays DX column move)
  const last = (await rows().count()) - 1;
  await cell(last, accIdx).dblclick();
  await page.waitForTimeout(350);
  beforeCount = await rows().count();
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(700);
  afterCount = await rows().count();
  s = await caretState(page);
  check(
    'down-from-acc-appends',
    afterCount === beforeCount + 1,
    `before=${beforeCount} after=${afterCount}`
  );
  check(
    'down-from-acc-focus',
    s && s.rowIndex === beforeCount && s.colIndex === accIdx,
    JSON.stringify(s)
  );

  // Rapid Tab hops Acc → Cur → …
  await cell(1, accIdx).dblclick();
  await page.waitForTimeout(300);
  const trail = [];
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(50);
    s = await caretState(page);
    trail.push(s?.field || s?.colIndex);
  }
  check(
    'rapid-tab-hops',
    trail.length === 3 && trail.every((t) => t != null),
    JSON.stringify(trail)
  );

  // Columns + copy-from-above still present (header Columns; + append carries Acc)
  check('columns-control-kept', colsBtn > 0);

  const shot = `${OUT}/je-lines-keyboard-nav.png`;
  await page.screenshot({ path: shot, fullPage: false });
  report.shots.push(shot);
  console.log('SHOT', shot);

  const json = `${OUT}/je-lines-keyboard-nav.json`;
  fs.writeFileSync(json, JSON.stringify(report, null, 2));
  // Also keep legacy path for older docs
  fs.mkdirSync(
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp',
    { recursive: true }
  );
  fs.copyFileSync(shot, 'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/journal-entry-lines-arrow-nav.png');
  fs.writeFileSync(
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/journal-entry-lines-arrow-nav.json',
    JSON.stringify(report, null, 2)
  );

  console.log(report.ok ? 'ALL PASS' : 'SOME FAILED');
  process.exit(report.ok ? 0 : 1);
} catch (err) {
  console.error(err);
  const shot = `${OUT}/je-lines-keyboard-nav-error.png`;
  try {
    await page.screenshot({ path: shot, fullPage: false });
    console.log('ERR_SHOT', shot);
  } catch {
    /* ignore */
  }
  process.exit(1);
} finally {
  await browser.close();
}
