/**
 * Verify CoA: `/` focuses toolbar SearchPanel; typing keeps focus through filter;
 * search stays in the DX toolbar (no sibling page-search row).
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const BASE = process.env.ATLAS_FE || 'http://127.0.0.1:5174';
const OUT_DIR =
  process.argv[2] ||
  path.resolve(
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp'
  );
fs.mkdirSync(OUT_DIR, { recursive: true });

async function login(page) {
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2500);
}

async function openCoA(page) {
  const link = page.locator('text=Chart of Accounts').first();
  if (await link.count()) {
    await link.click();
  } else {
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button, a, span')].find((el) =>
        /Chart of Accounts/i.test(el.textContent || '')
      );
      btn?.click();
    });
  }
  await page.waitForSelector('.dx-datagrid-search-panel .dx-texteditor-input', {
    timeout: 30000,
  });
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.setDefaultTimeout(60000);
  const result = {
    ok: false,
    toolbarSearchPresent: false,
    noExternalPageSearchRow: false,
    slashFocus: false,
    typedWhileFiltering: false,
    caretPreserved: false,
    intentionalBlurNotStolen: false,
    value: null,
    errors: [],
  };

  try {
    await login(page);
    // Hard-refresh so latest HMR/bundle is loaded.
    await page.goto(BASE + '/dashboard', { waitUntil: 'networkidle' });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    await openCoA(page);
    await page.waitForTimeout(800);

    result.toolbarSearchPresent = (await page.locator('.dx-datagrid-search-panel .dx-texteditor-input').count()) > 0;
    result.noExternalPageSearchRow =
      (await page.locator('input[data-erp-page-search], .erp-page-search').count()) === 0;

    const rowsView = page.locator('.erp-grid-host:not([hidden]) .dx-datagrid-rowsview').first();
    await rowsView.click({ position: { x: 40, y: 40 } });
    await page.waitForTimeout(200);

    await page.keyboard.press('/');
    await page.waitForTimeout(200);
    const afterSlash = await page.evaluate(() => {
      const el = document.activeElement;
      return {
        isSearch: !!(el && el.closest?.('.dx-datagrid-search-panel')),
        value: el instanceof HTMLInputElement ? el.value : null,
      };
    });
    result.slashFocus = afterSlash.isSearch;

    await page.keyboard.type('7010', { delay: 40 });
    await page.waitForTimeout(700);
    const duringType = await page.evaluate(() => {
      const el = document.activeElement;
      const search = document.querySelector(
        '.dx-datagrid-search-panel .dx-texteditor-input'
      );
      return {
        isSearch: el === search,
        value: search instanceof HTMLInputElement ? search.value : null,
        selStart: search instanceof HTMLInputElement ? search.selectionStart : null,
        selEnd: search instanceof HTMLInputElement ? search.selectionEnd : null,
      };
    });
    result.typedWhileFiltering =
      duringType.isSearch && String(duringType.value || '').includes('7010');
    result.value = duringType.value;
    result.caretPreserved =
      duringType.isSearch &&
      duringType.selStart === String(duringType.value || '').length &&
      duringType.selEnd === String(duringType.value || '').length;

    await rowsView.click({ position: { x: 80, y: 80 } });
    await page.waitForTimeout(400);
    const afterBlur = await page.evaluate(() => {
      const el = document.activeElement;
      return { stole: !!(el && el.closest?.('.dx-datagrid-search-panel')) };
    });
    result.intentionalBlurNotStolen = !afterBlur.stole;

    await page.screenshot({
      path: path.join(OUT_DIR, 'slash-grid-search-coa.png'),
      fullPage: false,
    });

    result.ok =
      result.toolbarSearchPresent &&
      result.noExternalPageSearchRow &&
      result.slashFocus &&
      result.typedWhileFiltering &&
      result.caretPreserved &&
      result.intentionalBlurNotStolen;
  } catch (e) {
    result.errors.push(String(e?.stack || e));
  }

  fs.writeFileSync(
    path.join(OUT_DIR, 'slash-grid-search-verify.json'),
    JSON.stringify(result, null, 2)
  );
  console.log(JSON.stringify(result, null, 2));
  await browser.close();
  process.exit(result.ok ? 0 : 1);
}

main();
