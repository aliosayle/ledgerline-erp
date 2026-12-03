/**
 * JE line-grid keyboard nav (atlasLinesNav polish).
 * Enter opens Cur/Acc lookups; Tab/arrows land once (no wrong-cell flash);
 * Debit select-on-focus without fighting typed digits.
 */
import { chromium } from 'playwright';
import fs from 'fs';

const OUT =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/journal';
fs.mkdirSync(OUT, { recursive: true });

const report = { ok: true, checks: [], shots: [], headers: [], flash: [] };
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

async function listOpen(page) {
  return page.evaluate(() => {
    const items = document.querySelectorAll(
      '.dx-overlay-wrapper:not(.dx-state-invisible) .dx-list-item, .dx-selectbox-popup-wrapper:not(.dx-state-invisible) .dx-list-item'
    );
    const vh = window.innerHeight || 800;
    for (const item of items) {
      const r = item.getBoundingClientRect();
      if (r.width > 8 && r.height > 8 && r.bottom > 0 && r.top < vh) return true;
    }
    return false;
  });
}

async function startFocusTrail(page) {
  await page.evaluate(() => {
    window.__navTrail = [];
    window.__navMo?.disconnect?.();
    clearInterval(window.__navPoll);
    const headersOf = () =>
      [...document.querySelectorAll('.atlas-so-form .dx-datagrid-headers .dx-header-row > td')].map(
        (t) => (t.textContent || '').replace(/\+/g, '').trim()
      );
    const sample = () => {
      const ae = document.activeElement;
      const td = ae?.closest?.('td');
      const row = ae?.closest?.('.dx-data-row');
      const hs = headersOf();
      let col = -1;
      if (row && td) col = [...row.children].indexOf(td);
      const focused = document.querySelector(
        '.atlas-so-form .dx-datagrid-rowsview td.dx-focused'
      );
      const frow = focused?.closest?.('.dx-data-row');
      let fcol = -1;
      if (frow && focused) fcol = [...frow.children].indexOf(focused);
      return {
        t: performance.now(),
        active: hs[col] || null,
        focused: hs[fcol] || null,
        listOpen: !!document.querySelector(
          '.dx-overlay-wrapper:not(.dx-state-invisible) .dx-list-item'
        ),
      };
    };
    window.__navTrail.push(sample());
    const mo = new MutationObserver(() => window.__navTrail.push(sample()));
    mo.observe(document.body, { subtree: true, attributes: true, childList: true });
    window.__navMo = mo;
    window.__navPoll = setInterval(() => window.__navTrail.push(sample()), 12);
  });
}

async function stopFocusTrail(page) {
  return page.evaluate(() => {
    clearInterval(window.__navPoll);
    window.__navMo?.disconnect?.();
    const raw = window.__navTrail || [];
    const uniq = [];
    for (const f of raw) {
      const key = `${f.active}|${f.focused}|${f.listOpen}`;
      if (!uniq.length || uniq[uniq.length - 1].key !== key) uniq.push({ key, ...f });
    }
    return uniq;
  });
}

/** Wrong-cell flash: a third column briefly between from→to (ignore null/BODY). */
function flashColumns(trail, fromName, toName) {
  const named = trail
    .map((t) => t.active || t.focused)
    .filter((n) => n && n !== fromName && n !== toName);
  return [...new Set(named)];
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
  const jobIdx = headerIndex(headers, /^Job$/i);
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

  // → skips Name (read-only) → Cur, no wrong-cell flash
  await startFocusTrail(page);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(280);
  const rightTrail = await stopFocusTrail(page);
  report.flash.push({ name: 'right-acc-to-cur', trail: rightTrail });
  s = await caretState(page);
  check(
    'right-skips-name-to-cur',
    s && s.colIndex === curIdx && curIdx > nameIdx,
    JSON.stringify(s)
  );
  const rightFlash = flashColumns(rightTrail, 'Acc #', 'Cur');
  check(
    'right-no-wrong-cell-flash',
    rightFlash.length === 0,
    JSON.stringify({ rightFlash, trail: rightTrail.map((t) => t.key) })
  );

  // Enter on Cur opens lookup (not moveFocus / not append)
  async function focusLookupClosed(r, c) {
    await cell(r, c).dblclick();
    await page.waitForTimeout(200);
    for (let i = 0; i < 4; i++) {
      if (!(await listOpen(page))) break;
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
    }
    // Focus the editor input without a second click (click can reopen SelectBox).
    await page.evaluate(() => {
      const input = document.querySelector(
        '.atlas-so-form .dx-datagrid-rowsview td.dx-editor-cell input.dx-texteditor-input'
      );
      input?.focus();
    });
    await page.waitForTimeout(80);
    if (await listOpen(page)) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
    }
  }

  await focusLookupClosed(0, curIdx);
  check('cur-list-closed-before-enter', !(await listOpen(page)));
  let beforeCount = await rows().count();
  await startFocusTrail(page);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(450);
  const enterCurTrail = await stopFocusTrail(page);
  report.flash.push({ name: 'enter-cur', trail: enterCurTrail });
  const curOpen = await listOpen(page);
  const afterEnterCur = await caretState(page);
  const afterCount = await rows().count();
  check('enter-opens-cur-lookup', curOpen, `listOpen=${curOpen}`);
  check(
    'enter-cur-stays-on-cur',
    afterEnterCur && afterEnterCur.colIndex === curIdx,
    JSON.stringify(afterEnterCur)
  );
  check('enter-cur-no-append', afterCount === beforeCount, `before=${beforeCount} after=${afterCount}`);
  const enterCurFlash = flashColumns(enterCurTrail, 'Cur', 'Cur');
  check(
    'enter-cur-no-wrong-cell-flash',
    enterCurFlash.length === 0 &&
      !enterCurTrail.some((t) => (t.active && t.active !== 'Cur') || (t.focused && t.focused !== 'Cur')),
    JSON.stringify({ enterCurFlash, trail: enterCurTrail.map((t) => t.key) })
  );
  await page.keyboard.press('Escape');
  await page.waitForTimeout(120);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(120);

  // Tab from Cur toward Debit — re-land via Acc→Cur so popup focus is cleared
  await cell(0, accIdx).dblclick();
  await page.waitForTimeout(250);
  if (await listOpen(page)) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(120);
  }
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(220);
  s = await caretState(page);
  check('reland-cur-before-tab', s && s.colIndex === curIdx, JSON.stringify(s));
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

  // Type replaces selected 0 (select-on-focus must not fight)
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
  beforeCount = await rows().count();
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(700);
  let afterDown = await rows().count();
  s = await caretState(page);
  check(
    'down-from-debit-appends',
    afterDown === beforeCount + 1,
    `before=${beforeCount} after=${afterDown}`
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
  await focusLookupClosed(0, accIdx);
  beforeCount = await rows().count();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  check('enter-opens-acc-lookup', await listOpen(page), 'listOpen');
  afterDown = await rows().count();
  check('enter-on-lookup-no-append', afterDown === beforeCount, `before=${beforeCount} after=${afterDown}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // Enter on Job opens lookup when column visible
  if (jobIdx >= 0) {
    await focusLookupClosed(0, jobIdx);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(450);
    check('enter-opens-job-lookup', await listOpen(page), 'listOpen');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
  } else {
    check('enter-opens-job-lookup', true, 'job column hidden — skipped');
  }

  // ↓ from Acc # on last row appends (SO pattern)
  const last = (await rows().count()) - 1;
  await focusLookupClosed(last, accIdx);
  beforeCount = await rows().count();
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(700);
  afterDown = await rows().count();
  s = await caretState(page);
  check(
    'down-from-acc-appends',
    afterDown === beforeCount + 1,
    `before=${beforeCount} after=${afterDown}`
  );
  check(
    'down-from-acc-focus',
    s && s.rowIndex === beforeCount && s.colIndex === accIdx,
    JSON.stringify(s)
  );

  // Rapid Tab hops Acc → Cur → Note (no skip)
  await focusLookupClosed(1, accIdx);
  const trail = [];
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(120);
    s = await caretState(page);
    trail.push(s?.field || s?.colIndex);
  }
  check(
    'rapid-tab-hops',
    trail.length === 3 &&
      trail[0] === 'Cur' &&
      trail[1] === 'Note' &&
      (trail[2] === 'REF' || trail[2] === 'Debit'),
    JSON.stringify(trail)
  );

  check('columns-control-kept', colsBtn > 0);

  const shot = `${OUT}/je-lines-keyboard-nav.png`;
  await page.screenshot({ path: shot, fullPage: false });
  report.shots.push(shot);
  console.log('SHOT', shot);

  // Extra shot with Cur list open
  await focusLookupClosed(0, curIdx);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  const shotCur = `${OUT}/je-lines-enter-cur-open.png`;
  await page.screenshot({ path: shotCur, fullPage: false });
  report.shots.push(shotCur);
  console.log('SHOT', shotCur);

  const json = `${OUT}/je-lines-keyboard-nav.json`;
  fs.writeFileSync(json, JSON.stringify(report, null, 2));
  fs.mkdirSync(
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp',
    { recursive: true }
  );
  fs.copyFileSync(
    shot,
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/journal-entry-lines-arrow-nav.png'
  );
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
