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
    await page.waitForTimeout(500);
  }
  await page.locator('aside button, aside a').filter({ hasText: /^Adjust In$/ }).first().click();
  await page.waitForTimeout(1100);
}

async function dialog(page) {
  const d = page.locator('[role="dialog"]').filter({ hasText: 'Stock Transaction' }).first();
  await d.waitFor({ timeout: 10000 });
  return d;
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1360, height: 768 } });
page.setDefaultTimeout(25000);

try {
  await login(page);
  await openAdjustIn(page);
  const dlg = await dialog(page);
  await page.waitForSelector('.atlas-stock-op-lines .dx-datagrid-rowsview', { timeout: 10000 });
  await page.waitForTimeout(600);

  const fit = await page.evaluate(() => {
    const host = document.querySelector('.erp-grid-host.relative, .relative.flex.h-full') ||
      document.querySelector('[role="dialog"]')?.parentElement;
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) return null;
    const hr = (host || dialog.parentElement).getBoundingClientRect();
    const dr = dialog.getBoundingClientRect();
    const style = getComputedStyle(dialog);
    return {
      hostH: hr.height,
      hostW: hr.width,
      top: dr.top - hr.top,
      left: dr.left - hr.left,
      bottom: dr.bottom - hr.top,
      right: dr.right - hr.left,
      height: dr.height,
      width: dr.width,
      cssHeight: style.height,
      overflowBottom: dr.bottom > hr.bottom + 1,
      overflowTop: dr.top < hr.top - 1,
      overflowRight: dr.right > hr.right + 1,
      overflowLeft: dr.left < hr.left - 1,
    };
  });
  console.log('FIT', JSON.stringify(fit));
  check('modal-on-screen', fit && !fit.overflowBottom && !fit.overflowTop && !fit.overflowLeft && !fit.overflowRight,
    fit ? `h=${fit.height.toFixed(0)} bottom=${fit.bottom.toFixed(0)} hostH=${fit.hostH.toFixed(0)}` : 'no dialog');
  check('modal-shorter-than-820', fit && fit.height <= 740, fit ? `h=${fit.height.toFixed(0)}` : '');
  check('lines-scroll-body', await page.locator('.atlas-stock-op-lines').evaluate((el) => {
    const rv = el.querySelector('.dx-datagrid-rowsview');
    return el.getBoundingClientRect().height >= 200 && (rv?.getBoundingClientRect().height || 0) >= 140;
  }), '');

  const headers = await page.evaluate(() =>
    [...document.querySelectorAll('.atlas-stock-op-lines .dx-datagrid-headers .dx-header-row > td')].map((td) =>
      (td.textContent || '').replace(/\+/g, '').trim()
    )
  );
  check('item-col', headers.some((h) => /^Item$/i.test(h)), JSON.stringify(headers));
  check('no-description-col', !headers.some((h) => /^Description$/i.test(h)), JSON.stringify(headers));

  await page.screenshot({ path: path.join(OUT, 'stock-txn-modal-viewport-fit.png'), fullPage: false });
  await dlg.screenshot({ path: path.join(OUT, 'stock-txn-modal-viewport-fit-dialog.png') });

  // Pristine Cancel — no confirm
  await page.locator('.atlas-stock-op-modal').getByRole('button', { name: 'Cancel' }).click();
  await page.waitForTimeout(400);
  const gonePristine = (await page.locator('[role="dialog"]').filter({ hasText: 'Stock Transaction' }).count()) === 0;
  const confirmAfterPristine = (await page.locator('[data-atlas-confirm]').count()) === 0;
  check('pristine-cancel-no-prompt', gonePristine && confirmAfterPristine, `gone=${gonePristine} confirmGone=${confirmAfterPristine}`);

  // Re-open, dirty header, Cancel → confirm
  await openAdjustIn(page);
  await dialog(page);
  await page.waitForTimeout(400);
  // Fill Ref.
  const refInput = page.locator('.atlas-stock-op-modal .dx-textbox input').nth(1);
  await refInput.click();
  await refInput.fill('DIRTY-REF');
  await page.waitForTimeout(200);
  await page.locator('.atlas-stock-op-modal').getByRole('button', { name: 'Cancel' }).click();
  await page.waitForTimeout(400);
  const confirmVisible = (await page.locator('[data-atlas-confirm]').count()) > 0;
  check('dirty-cancel-shows-confirm', confirmVisible, '');
  await page.screenshot({ path: path.join(OUT, 'stock-txn-unsaved-close-warn.png'), fullPage: false });

  // Keep editing
  await page.locator('[data-atlas-confirm] [data-action="cancel"]').click();
  await page.waitForTimeout(300);
  const stillOpen = (await page.locator('[role="dialog"]').filter({ hasText: 'Stock Transaction' }).count()) > 0;
  check('keep-editing-stays-open', stillOpen, '');

  // Escape → confirm again
  await page.keyboard.press('Escape');
  await page.waitForTimeout(350);
  check('escape-shows-confirm', (await page.locator('[data-atlas-confirm]').count()) > 0, '');
  await page.locator('[data-atlas-confirm] [data-action="cancel"]').click();
  await page.waitForTimeout(250);

  // Overlay click → confirm
  await page.locator('.absolute.inset-0.bg-slate-900\\/25, .bg-slate-900\\/25').first().click({ position: { x: 4, y: 4 } });
  await page.waitForTimeout(350);
  check('overlay-shows-confirm', (await page.locator('[data-atlas-confirm]').count()) > 0, '');
  // Discard
  await page.locator('[data-atlas-confirm] [data-action="ok"]').click();
  await page.waitForTimeout(400);
  check('discard-closes', (await page.locator('[role="dialog"]').filter({ hasText: 'Stock Transaction' }).count()) === 0, '');

  // Dirty X button
  await openAdjustIn(page);
  await dialog(page);
  await page.waitForTimeout(350);
  await page.locator('.atlas-stock-op-modal .dx-textbox input').nth(1).fill('X-DIRTY');
  await page.waitForTimeout(150);
  await page.locator('.atlas-stock-op-modal button[aria-label="Close"]').click();
  await page.waitForTimeout(350);
  check('x-shows-confirm', (await page.locator('[data-atlas-confirm]').count()) > 0, '');
  await page.locator('[data-atlas-confirm] [data-action="ok"]').click();
  await page.waitForTimeout(350);

  // Nav away with dirty data
  await openAdjustIn(page);
  await dialog(page);
  await page.waitForTimeout(350);
  await page.locator('.atlas-stock-op-modal .dx-textbox input').nth(1).fill('NAV-DIRTY');
  await page.waitForTimeout(150);
  await page.locator('aside button, aside a').filter({ hasText: /^Sales Order$/ }).first().click();
  await page.waitForTimeout(500);
  check('nav-away-shows-confirm', (await page.locator('[data-atlas-confirm]').count()) > 0, '');
  await page.screenshot({ path: path.join(OUT, 'stock-txn-unsaved-nav-warn.png'), fullPage: false });
  await page.locator('[data-atlas-confirm] [data-action="cancel"]').click();
  await page.waitForTimeout(300);
  check('nav-cancel-keeps-modal', (await page.locator('[role="dialog"]').filter({ hasText: 'Stock Transaction' }).count()) > 0, '');

  // Combined item + no double chrome quick check
  const root = '.atlas-stock-op-lines';
  const rows = () => page.locator(`${root} .dx-datagrid-rowsview .dx-data-row`);
  const itemIdx = headers.findIndex((t) => /^Item$/i.test(t));
  const cell = (r, c) => rows().nth(r).locator(':scope > td').nth(c);
  await cell(0, itemIdx).dblclick();
  await page.waitForTimeout(300);
  await page.keyboard.type('F001');
  await page.waitForTimeout(600);
  const listItem = page.locator('.dx-overlay-wrapper .dx-list-item').filter({ hasText: /F001/i }).first();
  if (await listItem.count()) {
    await listItem.click();
    await page.waitForTimeout(400);
  } else {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(350);
  }
  const itemText = ((await cell(0, itemIdx).textContent()) || '').trim();
  check('combined-item-label', /F001/i.test(itemText) && /—|RIZ|ELEPHANT/i.test(itemText), itemText.slice(0, 80));

  await page.screenshot({ path: path.join(OUT, 'stock-txn-fit-warn-final.png'), fullPage: false });

  console.log('RESULT', JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 2;
} catch (e) {
  console.error('FAIL', e);
  process.exitCode = 1;
  try {
    await page.screenshot({ path: path.join(OUT, 'stock-txn-fit-warn-error.png'), fullPage: false });
  } catch {}
} finally {
  await browser.close();
}
