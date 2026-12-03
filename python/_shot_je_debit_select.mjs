/**
 * Proof: focusing JE Debit selects 0 so typing replaces it.
 * Also confirms Columns still lives in Acc # header (no solo toolbar row).
 * Usage: node python/_shot_je_debit_select.mjs [outDir]
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR =
  process.argv[2] ||
  path.resolve(
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/journal'
  );
fs.mkdirSync(OUT_DIR, { recursive: true });

const BASE = 'http://127.0.0.1:5174';

async function login(page) {
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.waitForSelector('#username', { timeout: 20000 });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2500);
}

async function openJournalEntry(page) {
  const side = page.locator('aside, nav').first();
  const jeBtn = side.locator('button, a').filter({ hasText: /^Journal Entry$/i }).first();
  if (!(await jeBtn.isVisible().catch(() => false))) {
    const accounts = side.locator('button, a').filter({ hasText: /^Accounts$/i }).first();
    if (await accounts.isVisible().catch(() => false)) await accounts.click();
    await page.waitForTimeout(500);
  }
  await jeBtn.click();
  await page.waitForTimeout(2500);
  await page.locator('.atlas-so-form, .atlas-so-host').first().waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('.atlas-so-body .dx-datagrid-headers').first().waitFor({ state: 'visible', timeout: 30000 });
}

async function debitColIndex(page) {
  return page.evaluate(() => {
    const headers = [
      ...document.querySelectorAll('.atlas-so-body .dx-datagrid-headers .dx-header-row > td'),
    ];
    return headers.findIndex((td) => /^Debit(?!\s*LC|\s*2)/i.test((td.textContent || '').replace(/\+/g, '').trim()));
  });
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1680, height: 980 } });
  page.setDefaultTimeout(60000);
  const result = { ok: false, shots: {}, selection: null, columns: null, errors: [] };

  try {
    await login(page);
    await openJournalEntry(page);
    await page.waitForTimeout(800);

    result.columns = await page.evaluate(() => {
      const body = document.querySelector('.atlas-so-body.atlas-je-lines');
      const panel = body?.querySelector('.dx-datagrid-header-panel');
      const colsBtn = body?.querySelector('.atlas-so-cols-btn');
      const headerRow = body?.querySelector('.dx-datagrid-headers .dx-header-row');
      const panelStyle = panel ? getComputedStyle(panel) : null;
      return {
        colsInHeader: !!(colsBtn && headerRow && headerRow.contains(colsBtn)),
        panelDisplay: panelStyle?.display || null,
        panelHeight: panel ? panel.getBoundingClientRect().height : null,
      };
    });

    const dIdx = await debitColIndex(page);
    if (dIdx < 0) throw new Error('Debit column not found');

    const cell = page
      .locator('.atlas-so-body .dx-datagrid-rowsview .dx-data-row')
      .first()
      .locator('> td')
      .nth(dIdx);
    await cell.dblclick();
    await page.waitForTimeout(400);

    const selection = await page.evaluate(() => {
      const input = document.querySelector(
        '.atlas-so-body .dx-datagrid-rowsview input.dx-texteditor-input'
      );
      if (!input) return null;
      const el = input;
      return {
        value: el.value,
        selectionStart: el.selectionStart,
        selectionEnd: el.selectionEnd,
        selected: el.selectionStart === 0 && el.selectionEnd === String(el.value ?? '').length && String(el.value ?? '').length > 0,
        activeTag: document.activeElement?.tagName || null,
      };
    });
    result.selection = selection;

    const shot = path.join(OUT_DIR, 'atlas-je-debit-zero-selected.png');
    await page.screenshot({ path: shot, fullPage: false });
    result.shots.debitSelected = shot;

    // Type to confirm replace (not append)
    await page.keyboard.type('125');
    await page.waitForTimeout(300);
    const afterType = await page.evaluate(() => {
      const input = document.querySelector(
        '.atlas-so-body .dx-datagrid-rowsview input.dx-texteditor-input'
      );
      return input ? input.value : null;
    });
    result.afterType = afterType;
    result.replacedNotAppended = afterType != null && !String(afterType).includes('0125') && /125/.test(String(afterType));

    const typedShot = path.join(OUT_DIR, 'atlas-je-debit-type-replace.png');
    await page.screenshot({ path: typedShot, fullPage: false });
    result.shots.afterType = typedShot;

    result.ok =
      selection?.selected === true &&
      result.replacedNotAppended === true &&
      result.columns?.colsInHeader === true &&
      (result.columns?.panelDisplay === 'none' || (result.columns?.panelHeight ?? 0) < 2);

    fs.writeFileSync(path.join(OUT_DIR, 'je-debit-select-verify.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } catch (e) {
    result.errors.push(String(e?.stack || e));
    const errShot = path.join(OUT_DIR, 'atlas-je-debit-select-error.png');
    await page.screenshot({ path: errShot, fullPage: false }).catch(() => {});
    result.shots.error = errShot;
    fs.writeFileSync(path.join(OUT_DIR, 'je-debit-select-verify.json'), JSON.stringify(result, null, 2));
    console.error(e);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main();
