/**
 * JE line column chooser + copy-from-row-above screenshots.
 * Usage: node python/_shot_je_columns_copy.mjs [outDir]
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
const API = 'http://127.0.0.1:3010';

function tokenFromStorage() {
  for (const k of Object.keys(localStorage)) {
    const v = localStorage.getItem(k);
    if (!v) continue;
    try {
      const p = JSON.parse(v);
      if (p?.token) return p.token;
      if (p?.accessToken) return p.accessToken;
    } catch {
      if (k.toLowerCase().includes('token') && v.length > 20) return v;
    }
  }
  return null;
}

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

async function colIndex(page, captionRe) {
  return page.evaluate((reSrc) => {
    const re = new RegExp(reSrc, 'i');
    const headers = [
      ...document.querySelectorAll('.atlas-so-body .dx-datagrid-headers .dx-header-row > td'),
    ];
    return headers.findIndex((td) => re.test((td.textContent || '').replace(/\+/g, '').trim()));
  }, captionRe);
}

async function setCell(page, rowIdx, colIdx, text, { enter = true } = {}) {
  const cell = page
    .locator('.atlas-so-body .dx-datagrid-rowsview .dx-data-row')
    .nth(rowIdx)
    .locator('> td')
    .nth(colIdx);
  await cell.dblclick();
  await page.waitForTimeout(200);
  await page.keyboard.press('Control+A');
  await page.keyboard.type(String(text), { delay: 20 });
  if (enter) await page.keyboard.press('Enter');
  await page.waitForTimeout(350);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1680, height: 980 } });
  page.setDefaultTimeout(60000);
  page.on('pageerror', (e) => console.error('pageerror', e.message));

  const result = {
    ok: false,
    shots: {},
    columnsVisible: [],
    chooserItems: [],
    copy: null,
    pref: null,
    missingColumns: [],
    errors: [],
  };

  try {
    await login(page);

    const token = await page.evaluate(tokenFromStorage);
    const headers = token
      ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
      : null;

    if (headers) {
      const visible = {
        accountId: true,
        accountName: true,
        currencyCode: true,
        note: true,
        refNo: true,
        debit: true,
        credit: true,
        debitLc: true,
        creditLc: true,
        debit2: true,
        credit2: true,
        job: true,
        department: true,
        contact: true,
        dueDate: true,
        currRate: true,
        rate2: true,
        lineDate: true,
        amount2: true,
      };
      const put = await page.request.put(`${API}/api/v1/user-preferences/je_line_columns`, {
        headers,
        data: { value: { visible } },
      });
      const get = await page.request.get(`${API}/api/v1/user-preferences/je_line_columns`, { headers });
      result.pref = { put: put.status(), get: get.status(), value: (await get.json())?.data?.value };
    }

    await openJournalEntry(page);
    await page.waitForTimeout(1000);

    // Pick account via Acc Window
    await page.getByRole('button', { name: /Acc Window/i }).first().click();
    await page
      .locator('.dx-overlay-content .dx-datagrid-rowsview .dx-data-row')
      .first()
      .waitFor({ state: 'visible', timeout: 45000 });
    await page.locator('.dx-overlay-content .dx-datagrid-rowsview .dx-data-row').first().dblclick();
    await page.waitForTimeout(1000);
    // Ensure modal closed
    for (let i = 0; i < 3; i++) {
      if (await page.locator('.dx-overlay-content').filter({ hasText: /Acc Window|accounts/i }).isVisible().catch(() => false)) {
        const useBtn = page.getByRole('button', { name: /^Use$/i }).first();
        if (await useBtn.isVisible().catch(() => false)) await useBtn.click();
        else await page.keyboard.press('Escape');
        await page.waitForTimeout(400);
      }
    }

    await page.locator('.atlas-so-body .dx-datagrid-rowsview .dx-data-row').first().waitFor({ state: 'visible' });

    const debitIdx = await colIndex(page, '^Debit(?!\\s*LC|\\s*2)');
    const rateIdx = await colIndex(page, '^Rate(?!\\s*2)');
    const curIdx = await colIndex(page, '^Cur$');

    if (debitIdx >= 0) await setCell(page, 0, debitIdx, '250');
    if (rateIdx >= 0) await setCell(page, 0, rateIdx, '2340');

    const beforeRows = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.atlas-so-body .dx-datagrid-rowsview .dx-data-row')];
      return rows.map((row) => [...row.querySelectorAll(':scope > td')].map((td) => (td.textContent || '').trim()));
    });
    result.columnsVisible = await page.evaluate(() =>
      [...document.querySelectorAll('.atlas-so-body .dx-datagrid-headers .dx-header-row > td')]
        .map((td) => (td.textContent || '').replace(/\+/g, '').trim())
        .filter(Boolean)
    );

    const beforeShot = path.join(OUT_DIR, 'atlas-je-line-before-add.png');
    await page.screenshot({ path: beforeShot, fullPage: false });
    result.shots.beforeAdd = beforeShot;

    // Add line via Acc # header +
    const addBtn = page.locator('.atlas-so-body .atlas-so-add-btn, .atlas-so-body [title="Add line"]').first();
    await addBtn.click();
    await page.waitForTimeout(900);

    const afterRows = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.atlas-so-body .dx-datagrid-rowsview .dx-data-row')];
      return rows.map((row) => [...row.querySelectorAll(':scope > td')].map((td) => (td.textContent || '').trim()));
    });

    const row0 = beforeRows[0] || [];
    const row1 = afterRows[1] || [];
    const copiedAcc = row0[0] && row1[0] && row0[0] === row1[0];
    const copiedCur =
      curIdx >= 0 ? (row0[curIdx] || '') === (row1[curIdx] || '') && !!(row0[curIdx] || row1[curIdx]) : null;
    const normNum = (s) => String(s || '').replace(/,/g, '');
    const copiedRate =
      rateIdx >= 0
        ? normNum(row0[rateIdx]).includes('2340') && normNum(row1[rateIdx]).includes('2340')
        : null;
    const copiedDate =
      row0[17] && row1[17] ? String(row0[17]) === String(row1[17]) : null;
    const debitNotCopied =
      debitIdx >= 0
        ? /^(0(\.0+)?|\s*)$/.test(String(row1[debitIdx] || '').replace(/,/g, '')) ||
          String(row1[debitIdx] || '') !== String(row0[debitIdx] || '')
        : null;

    result.copy = {
      beforeCount: beforeRows.length,
      afterCount: afterRows.length,
      beforeRow: row0,
      newRow: row1,
      copiedAcc,
      copiedCur,
      copiedRate,
      copiedDate,
      debitNotCopied,
      debitIdx,
      rateIdx,
      curIdx,
    };

    const afterShot = path.join(OUT_DIR, 'atlas-je-line-copy-from-above.png');
    await page.screenshot({ path: afterShot, fullPage: false });
    result.shots.copyFromAbove = afterShot;

    // No dedicated DX header-panel strip for Columns
    const headerPanelVisible = await page
      .locator('.atlas-so-body.atlas-je-lines .dx-datagrid-header-panel')
      .first()
      .evaluate((el) => {
        const s = getComputedStyle(el);
        return s.display !== 'none' && s.height !== '0px' && el.getBoundingClientRect().height > 2;
      })
      .catch(() => false);
    result.headerPanelConsumesRow = headerPanelVisible;

    // Column chooser — Acc # header chrome (next to +)
    const colBtn = page.locator('.atlas-so-body .atlas-so-cols-btn, .atlas-so-body [title="Columns"]').first();
    await colBtn.waitFor({ state: 'visible', timeout: 10000 });
    await colBtn.click();
    await page.waitForTimeout(900);

    const chooserVisible = await page
      .locator('.dx-overlay-wrapper.dx-datagrid-column-chooser, .dx-datagrid-column-chooser')
      .first()
      .isVisible()
      .catch(() => false);
    const labels = await page.evaluate(() => {
      const root =
        document.querySelector('.dx-overlay-wrapper.dx-datagrid-column-chooser') ||
        document.querySelector('.dx-datagrid-column-chooser');
      if (!root) return [];
      return [...root.querySelectorAll('.dx-treeview-item, .dx-list-item, .dx-item')]
        .map((el) => (el.textContent || '').trim())
        .filter((t) => t && t.length < 40 && t !== 'Select All');
    });
    result.chooserItems = [...new Set(labels)];
    result.chooserVisible = chooserVisible;

    const chooserShot = path.join(OUT_DIR, 'atlas-je-column-chooser.png');
    await page.screenshot({ path: chooserShot, fullPage: false });
    result.shots.columnChooser = chooserShot;

    const want = [
      'Acc #',
      'Name',
      'Cur',
      'Note',
      'REF',
      'Debit',
      'Credit',
      'Debit LC',
      'Credit LC',
      'Debit 2',
      'Credit 2',
      'Job',
      'Depart',
      'Contact',
      'Due',
      'Rate',
      'Rate 2',
      'Date',
      'Amount 2',
    ];
    const hay = [...result.chooserItems, ...result.columnsVisible].join(' | ');
    result.missingColumns = want.filter((w) => !hay.toLowerCase().includes(w.toLowerCase()));
    result.ok =
      result.missingColumns.length === 0 &&
      afterRows.length >= 2 &&
      !!copiedAcc &&
      debitNotCopied !== false &&
      result.chooserItems.filter((t) => t !== 'Columns').length >= 14 &&
      result.headerPanelConsumesRow === false;

    fs.writeFileSync(path.join(OUT_DIR, 'je-columns-copy-verify.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } catch (e) {
    result.errors.push(String(e?.stack || e));
    const errShot = path.join(OUT_DIR, 'atlas-je-columns-error.png');
    await page.screenshot({ path: errShot, fullPage: false }).catch(() => {});
    result.shots.error = errShot;
    fs.writeFileSync(path.join(OUT_DIR, 'je-columns-copy-verify.json'), JSON.stringify(result, null, 2));
    console.error(e);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main();
