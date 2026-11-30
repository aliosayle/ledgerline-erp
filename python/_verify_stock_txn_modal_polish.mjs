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

try {
  await login(page);
  await openAdjustIn(page);

  const dialog = page.locator('[role="dialog"]').filter({ hasText: 'Stock Transaction' }).first();
  await dialog.waitFor({ timeout: 10000 });
  await page.waitForSelector('.atlas-stock-op-lines .dx-datagrid-rowsview', { timeout: 10000 });
  await page.waitForTimeout(700);

  const layout = await page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]');
    const lines = dialog?.querySelector('.atlas-stock-op-lines');
    const rowsView = lines?.querySelector('.dx-datagrid-rowsview');
    const headers = [...(lines?.querySelectorAll('.dx-datagrid-headers .dx-header-row > td') || [])].map((td) =>
      (td.textContent || '').replace(/\+/g, '').trim()
    );
    const dr = dialog?.getBoundingClientRect();
    const lr = lines?.getBoundingClientRect();
    const rv = rowsView?.getBoundingClientRect();
    const style = dialog ? getComputedStyle(dialog) : null;
    return {
      modalHeight: dr?.height || 0,
      linesHeight: lr?.height || 0,
      rowsViewHeight: rv?.height || 0,
      linesOverflow: lines ? getComputedStyle(lines).overflow + '/' + getComputedStyle(lines).overflowY : '',
      cssHeight: style?.height || '',
      headers,
      hasDescriptionCol: headers.some((h) => /^Description$/i.test(h)),
      hasItemCol: headers.some((h) => /^Item$/i.test(h)),
    };
  });

  console.log('LAYOUT', JSON.stringify(layout));
  check('modal-taller', layout.modalHeight >= 700, `h=${layout.modalHeight.toFixed(0)}`);
  check('lines-scroll-body', layout.linesHeight >= 280 && layout.rowsViewHeight >= 200, `lines=${layout.linesHeight.toFixed(0)} rowsView=${layout.rowsViewHeight.toFixed(0)}`);
  check('item-col', layout.hasItemCol, JSON.stringify(layout.headers));
  check('no-description-col', !layout.hasDescriptionCol, JSON.stringify(layout.headers));

  const root = '.atlas-stock-op-lines';
  const rows = () => page.locator(`${root} .dx-datagrid-rowsview .dx-data-row`);
  const cell = (r, c) => rows().nth(r).locator(':scope > td').nth(c);
  const itemIdx = layout.headers.findIndex((t) => /^Item$/i.test(t));
  const qtyIdx = layout.headers.findIndex((t) => /^Qty$/i.test(t));
  const fracIdx = layout.headers.findIndex((t) => /^Frac$/i.test(t));

  await cell(0, itemIdx).dblclick();
  await page.waitForTimeout(350);
  await page.keyboard.type('F001');
  await page.waitForTimeout(700);
  const listItem = page.locator('.dx-overlay-wrapper .dx-list-item').filter({ hasText: /F001/i }).first();
  if (await listItem.count()) {
    await listItem.click();
    await page.waitForTimeout(500);
  } else {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
  }
  const itemText = ((await cell(0, itemIdx).textContent()) || '').trim();
  check('combined-item-label', /F001/i.test(itemText) && /—|RIZ|ELEPHANT/i.test(itemText), itemText.slice(0, 80));

  await cell(0, fracIdx).dblclick();
  await page.waitForTimeout(400);

  const border = await page.evaluate((sel) => {
    const cell =
      document.querySelector(`${sel} .dx-datagrid-rowsview .dx-editor-cell.dx-focused`) ||
      document.querySelector(`${sel} .dx-datagrid-rowsview .dx-editor-cell`);
    const editor = cell?.querySelector('.dx-texteditor');
    const overlays = [...document.querySelectorAll(`${sel} .dx-datagrid-focus-overlay`)];
    if (!editor || !cell) return { found: false };
    const es = getComputedStyle(editor);
    const cs = getComputedStyle(cell);
    const borderW =
      parseFloat(es.borderTopWidth) +
      parseFloat(es.borderRightWidth) +
      parseFloat(es.borderBottomWidth) +
      parseFloat(es.borderLeftWidth);
    const overlayVisible = overlays.some((el) => getComputedStyle(el).display !== 'none');
    return {
      found: true,
      cellClass: String(cell.className || ''),
      editorBorderWidthSum: borderW,
      cellBoxShadow: (cs.boxShadow || '').slice(0, 120),
      cellBorderColor: cs.borderRightColor,
      overlayVisible,
      editorH: editor.getBoundingClientRect().height,
      cellH: cell.getBoundingClientRect().height,
    };
  }, root);

  console.log('BORDER', JSON.stringify(border));
  check('no-nested-editor-border', border.found && border.editorBorderWidthSum < 0.5, JSON.stringify(border));
  check('focus-overlay-hidden', !border.overlayVisible, String(border.overlayVisible));
  // Editor fills the cell (no inset “nested” chrome from a short outlined editor).
  check(
    'editor-fills-cell',
    border.found && Math.abs(border.editorH - border.cellH) <= 2,
    `editorH=${border.editorH} cellH=${border.cellH}`
  );

  await page.screenshot({
    path: path.join(OUT, 'stock-txn-modal-polish.png'),
    fullPage: false,
  });
  await dialog.screenshot({ path: path.join(OUT, 'stock-txn-modal-polish-dialog.png') });

  // Arrow: Item → Qty (Description gone)
  await cell(0, itemIdx).dblclick();
  await page.waitForTimeout(250);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(350);
  const afterRight = await page.evaluate((sel) => {
    const ed = document.querySelector(`${sel} .dx-datagrid-rowsview .dx-editor-cell`);
    if (!ed) return null;
    const row = ed.closest('tr');
    const tds = [...(row?.querySelectorAll(':scope > td') || [])];
    return tds.indexOf(ed);
  }, root);
  check('arrow-skips-description', afterRight === qtyIdx, `focusedCol=${afterRight} qtyIdx=${qtyIdx}`);

  await page.screenshot({
    path: path.join(OUT, 'stock-txn-modal-polish-focus.png'),
    fullPage: false,
  });

  console.log('RESULT', JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 2;
} catch (e) {
  console.error('FAIL', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
