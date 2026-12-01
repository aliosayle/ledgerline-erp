import { chromium } from 'playwright';
import fs from 'fs';

const OUT =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(OUT, { recursive: true });

const report = { ok: true, checks: [], shots: [] };
function check(name, pass, detail = '') {
  report.checks.push({ name, pass: !!pass, detail });
  if (!pass) report.ok = false;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

async function caretState(page) {
  return page.evaluate(() => {
    const active = document.activeElement;
    const fallback = document.querySelector(
      '.atlas-so-form .dx-datagrid-rowsview .dx-data-row .dx-editor-cell input.dx-texteditor-input'
    );
    const el =
      active && active.classList?.contains('dx-texteditor-input') && active.closest('.dx-datagrid-rowsview')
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
      kind: el.closest('.dx-selectbox') ? 'select' : el.closest('.dx-numberbox') ? 'number' : 'text',
      inRowsView: !!el.closest('.dx-datagrid-rowsview'),
    };
  });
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

  // Open Journal Entry from sidebar ops
  const je = page.getByText('Journal Entry', { exact: true }).first();
  await je.click({ timeout: 15000 });
  await page.waitForSelector('.atlas-so-form .dx-datagrid-rowsview', { timeout: 15000 });
  await page.waitForTimeout(1200);

  const rows = () => page.locator('.atlas-so-form .dx-datagrid-rowsview .dx-data-row');
  const headers = await page.evaluate(() =>
    [...document.querySelectorAll('.atlas-so-form .dx-datagrid-headers .dx-header-row > td')].map((td) =>
      (td.textContent || '').replace(/\+/g, '').trim()
    )
  );
  console.log('HEADERS', JSON.stringify(headers));

  const accountIdx = headers.findIndex((t) => /^Account$/i.test(t));
  const debitIdx = headers.findIndex((t) => /^Debit$/i.test(t));
  const creditIdx = headers.findIndex((t) => /^Credit$/i.test(t));
  const noteIdx = headers.findIndex((t) => /^Note$/i.test(t));
  const codeIdx = headers.findIndex((t) => /^Code$/i.test(t));

  check('combined-account-col', accountIdx === 0, JSON.stringify({ accountIdx, headers }));
  check('no-separate-code-col', codeIdx < 0, `codeIdx=${codeIdx}`);
  check('debit-credit-note', debitIdx > 0 && creditIdx > debitIdx && noteIdx > creditIdx, JSON.stringify({ debitIdx, creditIdx, noteIdx }));

  const cell = (r, c) => rows().nth(r).locator(':scope > td').nth(c);

  // Focus Account (lookup) on row 0
  await cell(0, accountIdx).dblclick();
  await page.waitForTimeout(400);
  let s = await caretState(page);
  check('start-on-account-lookup', s && s.colIndex === accountIdx && s.kind === 'select', JSON.stringify(s));

  // → to Debit (caret at start)
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(180);
  s = await caretState(page);
  check('right-to-debit-start', s && s.colIndex === debitIdx && s.kind === 'number' && s.atStart, JSON.stringify(s));

  // Type amount; NumberBox may select-all — force mid caret then walk (SO same)
  await page.keyboard.type('12.5');
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const input = document.querySelector(
      '.atlas-so-form .dx-datagrid-rowsview .dx-data-row .dx-editor-cell input.dx-texteditor-input'
    );
    if (input) {
      input.focus();
      const v = String(input.value || '');
      const mid = Math.max(1, Math.min(v.length - 1, 2));
      input.setSelectionRange(mid, mid);
    }
  });
  await page.waitForTimeout(80);
  s = await caretState(page);
  check('debit-mid-caret', s && s.colIndex === debitIdx && !s.atStart && !s.atEnd, JSON.stringify(s));
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(80);
  s = await caretState(page);
  check('debit-caret-walk-left', s && s.colIndex === debitIdx && !s.atStart, JSON.stringify(s));

  // Full selection on Debit: first → leaves to Credit (no wasted collapse-only press)
  await page.keyboard.press('Control+A');
  await page.waitForTimeout(80);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(220);
  s = await caretState(page);
  check('right-to-credit-start', s && s.colIndex === creditIdx && s.atStart, JSON.stringify(s));

  // ← back to Debit at end
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(220);
  s = await caretState(page);
  check('left-to-debit-end', s && s.colIndex === debitIdx && s.atEnd, JSON.stringify(s));

  // ← from Debit start to Account (lookup)
  await page.evaluate(() => {
    const input = document.querySelector(
      '.atlas-so-form .dx-datagrid-rowsview .dx-data-row .dx-editor-cell input.dx-texteditor-input'
    );
    if (input) {
      input.focus();
      input.setSelectionRange(0, 0);
    }
  });
  await page.waitForTimeout(80);
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(220);
  s = await caretState(page);
  check('left-to-account-lookup', s && s.colIndex === accountIdx && s.kind === 'select', JSON.stringify(s));

  // ↓ appends from Debit (numeric) and from Account (lookup) — match SO ITEM behavior
  await cell(0, debitIdx).dblclick();
  await page.waitForTimeout(300);
  let beforeCount = await rows().count();
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(700);
  let afterCount = await rows().count();
  s = await caretState(page);
  check('down-from-debit-appends', afterCount === beforeCount + 1, `before=${beforeCount} after=${afterCount}`);
  check(
    'down-from-debit-focus-account',
    s && s.rowIndex === beforeCount && s.colIndex === accountIdx && s.kind === 'select',
    JSON.stringify(s)
  );

  // ↑ returns to previous row same column (Account)
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(400);
  s = await caretState(page);
  check('up-returns-account', s && s.rowIndex === beforeCount - 1 && s.colIndex === accountIdx, JSON.stringify(s));

  // Fresh Account focus then ↓ from last row appends again
  const last = (await rows().count()) - 1;
  await cell(last, accountIdx).dblclick();
  await page.waitForTimeout(350);
  beforeCount = await rows().count();
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(700);
  afterCount = await rows().count();
  s = await caretState(page);
  check('down-from-account-appends', afterCount === beforeCount + 1, `before=${beforeCount} after=${afterCount}`);
  check(
    'down-from-account-focus',
    s && s.rowIndex === beforeCount && s.colIndex === accountIdx && s.kind === 'select',
    JSON.stringify(s)
  );

  // Rapid horizontal hops on empty row 1 — Ctrl+A before each leave so "0" defaults don't walk
  await cell(1, accountIdx).dblclick();
  await page.waitForTimeout(300);
  const trail = [];
  for (const expectCol of [debitIdx, creditIdx, noteIdx]) {
    await page.keyboard.press('Control+A');
    await page.waitForTimeout(20);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(45);
    s = await caretState(page);
    trail.push(s?.colIndex);
    if (s?.colIndex !== expectCol) break;
  }
  check(
    'rapid-right-hops',
    trail[0] === debitIdx && trail[1] === creditIdx && trail[2] === noteIdx,
    JSON.stringify(trail)
  );

  // Seed an account so the combined Code — Name cell is visible in the shot
  await cell(0, accountIdx).dblclick();
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(700);
  let listItem = page.locator('.dx-overlay-wrapper .dx-list-item, .dx-selectbox-popup-wrapper .dx-list-item').first();
  if (!(await listItem.count())) {
    await page.keyboard.type('411');
    await page.waitForTimeout(800);
    listItem = page.locator('.dx-overlay-wrapper .dx-list-item, .dx-selectbox-popup-wrapper .dx-list-item').first();
  }
  if (await listItem.count()) {
    const picked = (await listItem.innerText()).trim();
    await listItem.click();
    await page.waitForTimeout(500);
    // Commit by moving to Debit (Escape cancels Lookup edits)
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(400);
    await cell(0, creditIdx).click();
    await page.waitForTimeout(350);
    const displayText = (await cell(0, accountIdx).innerText()).trim();
    check(
      'combined-code-name-display',
      /—/.test(displayText) || (displayText.length > 0 && !/^\+?$/.test(displayText)),
      JSON.stringify({ displayText, picked })
    );
  } else {
    check('combined-code-name-display', false, 'no lookup items');
  }

  const shot = `${OUT}/journal-entry-lines-arrow-nav.png`;
  await page.screenshot({ path: shot, fullPage: false });
  report.shots.push(shot);
  console.log('SHOT', shot);

  fs.writeFileSync(`${OUT}/journal-entry-lines-arrow-nav.json`, JSON.stringify(report, null, 2));
  console.log(report.ok ? 'ALL PASS' : 'SOME FAILED');
  process.exit(report.ok ? 0 : 1);
} catch (err) {
  console.error(err);
  const shot = `${OUT}/journal-entry-lines-arrow-nav-error.png`;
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
