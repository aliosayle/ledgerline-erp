import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(OUT, { recursive: true });

const report = { ok: true, checks: [] };
function check(name, pass, detail = '') {
  report.checks.push({ name, pass: !!pass, detail });
  if (!pass) report.ok = false;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

async function login(page) {
  await page.goto('http://127.0.0.1:5174/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(800);
  await page.goto(`http://127.0.0.1:5174/?cb=${Date.now()}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
}

async function openAdjustIn(page) {
  // Do not click the Stock parent — it toggles the section closed.
  const items = page.locator('aside button, aside a').filter({ hasText: /^Items$/ }).first();
  if (await items.count()) {
    await items.click();
    await page.waitForTimeout(700);
  }
  await page.locator('aside button, aside a').filter({ hasText: /^Adjust In$/ }).first().click();
  await page.waitForTimeout(1200);
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1480, height: 960 } });
page.setDefaultTimeout(25000);

page.on('dialog', async (d) => {
  check('no-native-confirm', false, d.message());
  await d.dismiss();
});

try {
  await login(page);
  await openAdjustIn(page);

  const dialog = page.locator('[role="dialog"]').filter({ hasText: 'Stock Transaction' }).first();
  await dialog.waitFor({ timeout: 10000 });
  await page.waitForSelector('.atlas-stock-op-lines .dx-datagrid-rowsview', { timeout: 10000 });
  await page.waitForTimeout(600);

  const root = '.atlas-stock-op-lines';
  const rows = () => page.locator(`${root} .dx-datagrid-rowsview .dx-data-row`);
  const cell = (r, c) => rows().nth(r).locator(':scope > td').nth(c);
  const deleteBtn = (r) =>
    rows()
      .nth(r)
      .locator('.dx-link-delete, .dx-icon-trash, a[title*="Delete"], .dx-command-edit-with-icons .dx-link')
      .last();

  const headers = await page.evaluate((sel) =>
    [...document.querySelectorAll(`${sel} .dx-datagrid-headers .dx-header-row > td`)].map((td) =>
      (td.textContent || '').replace(/\+/g, '').trim()
    ),
    root
  );
  const itemIdx = headers.findIndex((t) => /^Item$/i.test(t));
  const qtyIdx = headers.findIndex((t) => /^Qty$/i.test(t));
  const fracIdx = headers.findIndex((t) => /^Frac$/i.test(t));
  console.log('HEADERS', JSON.stringify({ headers, itemIdx, qtyIdx, fracIdx }));
  check('cols', itemIdx >= 0 && qtyIdx > itemIdx && fracIdx > qtyIdx, JSON.stringify({ itemIdx, qtyIdx, fracIdx }));

  // Pick a real item on row 0 (type code — avoids dx List pull-to-refresh stub)
  await cell(0, itemIdx).dblclick();
  await page.waitForTimeout(350);
  await page.keyboard.type('F001');
  await page.waitForTimeout(700);
  const listItem = page
    .locator('.dx-overlay-wrapper .dx-list-item')
    .filter({ hasText: /F001/i })
    .first();
  if (await listItem.count()) {
    await listItem.click();
    await page.waitForTimeout(500);
  } else {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
  }
  const itemText = ((await cell(0, itemIdx).textContent()) || '').trim();
  check('item-selected', /F001/i.test(itemText), itemText.slice(0, 60));

  // Fill qty so horizontal hops have a value
  await cell(0, qtyIdx).dblclick();
  await page.waitForTimeout(250);
  await page.keyboard.type('12');
  await page.waitForTimeout(200);

  // ↓ appends a blank row
  const before = await rows().count();
  await cell(0, qtyIdx).dblclick();
  await page.waitForTimeout(250);
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(500);
  const afterDown = await rows().count();
  check('arrow-down-appends', afterDown > before, JSON.stringify({ before, afterDown }));

  // ↑ returns to previous row (re-focus via cell if editor briefly lost)
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(350);
  let activeRow = await page.evaluate((sel) => {
    const el = document.activeElement;
    const row = el?.closest?.('.dx-data-row');
    const all = [...document.querySelectorAll(`${sel} .dx-datagrid-rowsview .dx-data-row`)];
    return row ? all.indexOf(row) : -1;
  }, root);
  if (activeRow < 0) {
    await cell(0, qtyIdx).dblclick();
    await page.waitForTimeout(250);
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(300);
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(350);
    activeRow = await page.evaluate((sel) => {
      const el = document.activeElement;
      const row = el?.closest?.('.dx-data-row');
      const all = [...document.querySelectorAll(`${sel} .dx-datagrid-rowsview .dx-data-row`)];
      return row ? all.indexOf(row) : -1;
    }, root);
  }
  check('arrow-up-returns', activeRow === 0, String(activeRow));

  // → from QTY should land on FRAC
  await cell(0, qtyIdx).dblclick();
  await page.waitForTimeout(250);
  await page.keyboard.press('End');
  await page.waitForTimeout(80);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(350);
  const hopped = await page.evaluate((sel) => {
    const el = document.activeElement;
    if (!el?.classList?.contains('dx-texteditor-input')) return null;
    const td = el.closest('td');
    const row = el.closest('.dx-data-row');
    const col = row ? [...row.querySelectorAll(':scope > td')].indexOf(td) : -1;
    const headers = [
      ...document.querySelectorAll(`${sel} .dx-datagrid-headers .dx-header-row > td`),
    ].map((t) => (t.textContent || '').replace(/\+/g, '').trim());
    return { col, field: headers[col] || '', value: String(el.value ?? '') };
  }, root);
  check('arrow-right-to-frac', /^Frac$/i.test(hopped?.field || ''), JSON.stringify(hopped));

  // Rapid ←/→ stress on qty/frac
  await cell(0, qtyIdx).dblclick();
  await page.waitForTimeout(200);
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(25);
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(25);
  }
  await page.waitForTimeout(200);
  const afterSpam = await page.evaluate((sel) => {
    const el = document.activeElement;
    const td = el?.closest?.('td');
    const row = el?.closest?.('.dx-data-row');
    const col = row && td ? [...row.querySelectorAll(':scope > td')].indexOf(td) : -1;
    const headers = [
      ...document.querySelectorAll(`${sel} .dx-datagrid-headers .dx-header-row > td`),
    ].map((t) => (t.textContent || '').replace(/\+/g, '').trim());
    return { col, field: headers[col] || '', inGrid: !!el?.closest?.(sel) };
  }, root);
  check('rapid-hops-stay-on-line', afterSpam.inGrid && afterSpam.col >= 0, JSON.stringify(afterSpam));

  await page.screenshot({ path: path.join(OUT, 'stock-items-lines-arrow-nav.png'), fullPage: false });

  // Leave edit mode before delete clicks
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // Blank line deletes immediately
  const mid = await rows().count();
  if (mid < 2) {
    await cell(0, qtyIdx).dblclick();
    await page.waitForTimeout(200);
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
  }
  const blankRow = (await rows().count()) - 1;
  await deleteBtn(blankRow).click({ force: true });
  await page.waitForTimeout(400);
  const dialogAfterBlank = await page.locator('.atlas-confirm-overlay').count();
  check('blank-no-dialog', dialogAfterBlank === 0, String(dialogAfterBlank));

  // Content line shows in-app confirm
  const contentBefore = ((await cell(0, itemIdx).textContent()) || '').trim();
  check('row0-still-has-item', /F001/i.test(contentBefore), contentBefore.slice(0, 60));
  await deleteBtn(0).click({ force: true });
  await page.waitForSelector('.atlas-confirm-overlay', { timeout: 5000 });
  const msg = await page.locator('.atlas-confirm-message').textContent();
  check('content-inapp-confirm', /Delete this line\?/i.test(msg || ''), msg || '');
  await page.screenshot({ path: path.join(OUT, 'stock-items-lines-delete-confirm.png'), fullPage: false });
  await page.locator('.atlas-confirm-cancel').click();
  await page.waitForTimeout(300);
  const kept = await rows().count();
  check('cancel-keeps-line', kept >= 1, String(kept));

  console.log('REPORT', JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 2;
} catch (e) {
  console.error('FAIL', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
