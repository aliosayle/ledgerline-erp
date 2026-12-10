/**
 * Verify CoA: `/` focuses external page search; typing keeps focus through grid filter refresh.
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
  // Prefer sidebar click; fall back to direct nav registry path if present.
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
  await page.waitForSelector('input[data-erp-page-search]', { timeout: 30000 });
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.setDefaultTimeout(60000);
  const result = {
    ok: false,
    slashFocus: false,
    typedWhileFiltering: false,
    caretPreserved: false,
    intentionalBlurNotStolen: false,
    lineEditorNotHijacked: null,
    activeTag: null,
    value: null,
    errors: [],
  };

  try {
    await login(page);
    await openCoA(page);
    await page.waitForTimeout(800);

    // Click away from search so `/` has work to do.
    await page.locator('.dx-datagrid-rowsview').click({ position: { x: 40, y: 40 } });
    await page.waitForTimeout(200);

    await page.keyboard.press('/');
    await page.waitForTimeout(200);
    const afterSlash = await page.evaluate(() => {
      const el = document.activeElement;
      return {
        isSearch: !!(el && el.matches?.('input[data-erp-page-search]')),
        tag: el?.tagName || null,
        value: el instanceof HTMLInputElement ? el.value : null,
      };
    });
    result.slashFocus = afterSlash.isSearch;
    result.activeTag = afterSlash.tag;

    // Type a query that will filter/remount-ish; focus must stay on external search.
    await page.keyboard.type('7010', { delay: 40 });
    await page.waitForTimeout(600);
    const duringType = await page.evaluate(() => {
      const el = document.activeElement;
      const search = document.querySelector('input[data-erp-page-search]');
      return {
        isSearch: el === search,
        value: search instanceof HTMLInputElement ? search.value : null,
        selStart: search instanceof HTMLInputElement ? search.selectionStart : null,
        selEnd: search instanceof HTMLInputElement ? search.selectionEnd : null,
      };
    });
    result.typedWhileFiltering = duringType.isSearch && String(duringType.value || '').includes('7010');
    result.value = duringType.value;
    result.caretPreserved =
      duringType.isSearch &&
      duringType.selStart === String(duringType.value || '').length &&
      duringType.selEnd === String(duringType.value || '').length;

    // Intentional blur: click a toolbar button area / grid; focus must NOT jump back.
    await page.locator('.dx-datagrid-rowsview').click({ position: { x: 80, y: 80 } });
    await page.waitForTimeout(400);
    const afterBlur = await page.evaluate(() => {
      const el = document.activeElement;
      const search = document.querySelector('input[data-erp-page-search]');
      return { stole: el === search };
    });
    result.intentionalBlurNotStolen = !afterBlur.stole;

    await page.screenshot({
      path: path.join(OUT_DIR, 'slash-grid-search-coa.png'),
      fullPage: false,
    });

    result.ok =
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
