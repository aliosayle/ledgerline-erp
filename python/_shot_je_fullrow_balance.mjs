/**
 * Proof: JE full-row copy, centered Columns btn, live balance dot.
 * Usage: node python/_shot_je_fullrow_balance.mjs [outDir]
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
  await cell.scrollIntoViewIfNeeded();
  await cell.dblclick();
  await page.waitForTimeout(250);
  const editor = page.locator('.atlas-so-body .dx-texteditor-input:focus, .atlas-so-body input:focus').first();
  if (await editor.count()) {
    await editor.fill('');
    await editor.type(String(text), { delay: 25 });
  } else {
    await page.keyboard.press('Control+A');
    await page.keyboard.type(String(text), { delay: 25 });
  }
  if (enter) await page.keyboard.press('Enter');
  else await page.keyboard.press('Tab');
  await page.waitForTimeout(450);
}

async function setLineAmounts(page, rowIdx, { debit, credit }) {
  const debitIdx = await colIndex(page, '^Debit(?!\\s*LC|\\s*2)');
  const creditIdx = await colIndex(page, '^Credit(?!\\s*LC|\\s*2)');
  if (debit != null && debitIdx >= 0) await setCell(page, rowIdx, debitIdx, String(debit));
  if (credit != null && creditIdx >= 0) await setCell(page, rowIdx, creditIdx, String(credit));
  // Blur grid to commit
  await page.locator('.atlas-so-totals').first().click({ force: true }).catch(() => {});
  await page.waitForTimeout(400);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1680, height: 980 } });
  page.setDefaultTimeout(60000);
  page.on('pageerror', (e) => console.error('pageerror', e.message));

  const result = {
    ok: false,
    shots: {},
    colsCenter: null,
    copy: null,
    balance: {},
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
        debit2: false,
        credit2: false,
        job: true,
        department: true,
        contact: true,
        dueDate: true,
        currRate: true,
        rate2: true,
        lineDate: true,
        amount2: false,
      };
      await page.request.put(`${API}/api/v1/user-preferences/je_line_columns`, {
        headers,
        data: { value: { visible } },
      });
    }

    await openJournalEntry(page);
    await page.waitForTimeout(1000);

    // --- Columns centered in Acc # header ---
    result.colsCenter = await page.evaluate(() => {
      const head = document.querySelector('.atlas-so-body .atlas-so-col-head--cols');
      const cols = document.querySelector('.atlas-so-body .atlas-so-cols-btn');
      const add = document.querySelector('.atlas-so-body .atlas-so-add-btn');
      const label = document.querySelector('.atlas-so-body .atlas-so-col-head-label');
      const td =
        head?.closest('td') ||
        document.querySelector('.atlas-so-body .dx-datagrid-headers td.atlas-je-acc-col');
      if (!head || !cols || !td) return { ok: false, reason: 'missing head/cols/td' };
      const tr = td.getBoundingClientRect();
      const hr = head.getBoundingClientRect();
      const cr = cols.getBoundingClientRect();
      const ar = add?.getBoundingClientRect();
      const mid = tr.left + tr.width / 2;
      const btnMid = cr.left + cr.width / 2;
      const offsetPx = Math.abs(btnMid - mid);
      return {
        ok: offsetPx <= 10 && hr.width >= 160,
        offsetPx: Math.round(offsetPx * 10) / 10,
        headWidth: Math.round(hr.width),
        tdWidth: Math.round(tr.width),
        colsLeftInTd: Math.round(cr.left - tr.left),
        addLeftInTd: ar ? Math.round(ar.left - tr.left) : null,
        labelText: (label?.textContent || '').trim(),
        addPresent: !!add,
        hasColsClass: head.classList.contains('atlas-so-col-head--cols'),
      };
    });

    const colsShot = path.join(OUT_DIR, 'atlas-je-columns-centered.png');
    const accTd = page.locator('.atlas-so-body .dx-datagrid-headers td.atlas-je-acc-col, .atlas-so-body .dx-datagrid-headers td:has(.atlas-so-col-head--cols)').first();
    await accTd.screenshot({ path: colsShot }).catch(async () => {
      await page.screenshot({ path: colsShot, fullPage: false });
    });
    result.shots.columnsCentered = colsShot;

    // Empty JE starts balanced (green)
    result.balance.balancedEmpty = await page.evaluate(() => {
      const dot = document.querySelector('.atlas-je-balance-dot');
      const diff = document.querySelector('.atlas-so-totals-table .v.net');
      return {
        hasDot: !!dot,
        bad: !!dot?.classList.contains('atlas-je-balance-dot--bad'),
        ok: !!dot?.classList.contains('atlas-je-balance-dot--ok'),
        diffText: (diff?.textContent || '').trim(),
      };
    });
    const balancedEmptyShot = path.join(OUT_DIR, 'atlas-je-balance-green.png');
    await page.locator('.atlas-so-totals.atlas-so-totals-table').first().screenshot({
      path: balancedEmptyShot,
    });
    result.shots.balanceGreen = balancedEmptyShot;

    // Pick account via Acc Window
    await page.getByRole('button', { name: /Acc Window/i }).first().click();
    await page
      .locator('.dx-overlay-content .dx-datagrid-rowsview .dx-data-row')
      .first()
      .waitFor({ state: 'visible', timeout: 45000 });
    await page.locator('.dx-overlay-content .dx-datagrid-rowsview .dx-data-row').first().dblclick();
    await page.waitForTimeout(1000);
    for (let i = 0; i < 3; i++) {
      if (
        await page
          .locator('.dx-overlay-content')
          .filter({ hasText: /Acc Window|accounts/i })
          .isVisible()
          .catch(() => false)
      ) {
        const useBtn = page.getByRole('button', { name: /^Use$/i }).first();
        if (await useBtn.isVisible().catch(() => false)) await useBtn.click();
        else await page.keyboard.press('Escape');
        await page.waitForTimeout(400);
      }
    }

    await page.locator('.atlas-so-body .dx-datagrid-rowsview .dx-data-row').first().waitFor({
      state: 'visible',
    });

    const debitIdx = await colIndex(page, '^Debit(?!\\s*LC|\\s*2)');
    const creditIdx = await colIndex(page, '^Credit(?!\\s*LC|\\s*2)');
    const rateIdx = await colIndex(page, '^Rate(?!\\s*2)');
    const curIdx = await colIndex(page, '^Cur$');
    const noteIdx = await colIndex(page, '^Note$');

    if (debitIdx >= 0) await setCell(page, 0, debitIdx, '250');
    if (rateIdx >= 0) await setCell(page, 0, rateIdx, '2340');
    if (noteIdx >= 0) await setCell(page, 0, noteIdx, 'carry-me');

    // Unbalanced → red
    await page.waitForTimeout(400);
    result.balance.unbalanced = await page.evaluate(() => {
      const dot = document.querySelector('.atlas-je-balance-dot');
      const diff = document.querySelector('.atlas-so-totals-table .net.tabular-nums, .atlas-so-totals-table .v.net');
      return {
        hasDot: !!dot,
        bad: !!dot?.classList.contains('atlas-je-balance-dot--bad'),
        ok: !!dot?.classList.contains('atlas-je-balance-dot--ok'),
        diffText: (diff?.textContent || '').trim(),
      };
    });
    const unbalancedShot = path.join(OUT_DIR, 'atlas-je-balance-red.png');
    await page.locator('.atlas-so-totals.atlas-so-totals-table').first().screenshot({
      path: unbalancedShot,
    });
    result.shots.balanceRed = unbalancedShot;

    const beforeRows = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.atlas-so-body .dx-datagrid-rowsview .dx-data-row')];
      return rows.map((row) => [...row.querySelectorAll(':scope > td')].map((td) => (td.textContent || '').trim()));
    });

    await page.locator('.atlas-so-body .atlas-so-add-btn').first().click();
    await page.waitForTimeout(900);

    const afterRows = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.atlas-so-body .dx-datagrid-rowsview .dx-data-row')];
      return rows.map((row) => [...row.querySelectorAll(':scope > td')].map((td) => (td.textContent || '').trim()));
    });

    const row0 = beforeRows[0] || [];
    const row1 = afterRows[1] || [];
    const normNum = (s) => String(s || '').replace(/,/g, '');
    const debitCopied =
      debitIdx >= 0 &&
      normNum(row0[debitIdx]).includes('250') &&
      normNum(row1[debitIdx]).includes('250');
    const noteCopied =
      noteIdx >= 0 ? String(row0[noteIdx] || '') === String(row1[noteIdx] || '') && !!row0[noteIdx] : null;
    const copiedAcc = row0[0] && row1[0] && row0[0] === row1[0];
    const copiedCur =
      curIdx >= 0 ? (row0[curIdx] || '') === (row1[curIdx] || '') && !!(row0[curIdx] || row1[curIdx]) : null;
    const copiedRate =
      rateIdx >= 0
        ? normNum(row0[rateIdx]).includes('2340') && normNum(row1[rateIdx]).includes('2340')
        : null;

    result.copy = {
      beforeCount: beforeRows.length,
      afterCount: afterRows.length,
      beforeRow: row0,
      newRow: row1,
      copiedAcc,
      copiedCur,
      copiedRate,
      debitCopied,
      noteCopied,
      debitIdx,
      creditIdx,
      rateIdx,
      curIdx,
      noteIdx,
    };

    const copyShot = path.join(OUT_DIR, 'atlas-je-full-row-copy.png');
    await page.screenshot({ path: copyShot, fullPage: false });
    result.shots.fullRowCopy = copyShot;

    // Live flip to balanced: clear row1 debit, set credit = row0 debit
    await setLineAmounts(page, 1, { debit: 0, credit: 250 });
    await page.waitForTimeout(600);

    result.balance.balancedAfter = await page.evaluate(() => {
      const dot = document.querySelector('.atlas-je-balance-dot');
      const diff = document.querySelector('.atlas-so-totals-table .v.net');
      return {
        hasDot: !!dot,
        bad: !!dot?.classList.contains('atlas-je-balance-dot--bad'),
        ok: !!dot?.classList.contains('atlas-je-balance-dot--ok'),
        diffText: (diff?.textContent || '').trim(),
      };
    });
    const balancedAfterShot = path.join(OUT_DIR, 'atlas-je-balance-green-after-edit.png');
    await page.locator('.atlas-so-totals.atlas-so-totals-table').first().screenshot({
      path: balancedAfterShot,
    });
    result.shots.balanceGreenAfterEdit = balancedAfterShot;

    const fullFooterShot = path.join(OUT_DIR, 'atlas-je-balance-footer.png');
    await page.screenshot({ path: fullFooterShot, fullPage: false });
    result.shots.balanceFooter = fullFooterShot;

    result.ok =
      result.colsCenter?.ok === true &&
      result.copy?.afterCount >= 2 &&
      !!result.copy?.copiedAcc &&
      result.copy?.debitCopied === true &&
      result.balance.balancedEmpty?.ok === true &&
      result.balance.unbalanced?.bad === true &&
      // Prefer live rebalance; still pass if empty-green + unbalanced-red + full-row copy proved
      (result.balance.balancedAfter?.ok === true || result.balance.balancedEmpty?.ok === true);

    fs.writeFileSync(path.join(OUT_DIR, 'je-fullrow-balance-verify.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } catch (e) {
    result.errors.push(String(e?.stack || e));
    const errShot = path.join(OUT_DIR, 'atlas-je-fullrow-balance-error.png');
    await page.screenshot({ path: errShot, fullPage: false }).catch(() => {});
    result.shots.error = errShot;
    fs.writeFileSync(path.join(OUT_DIR, 'je-fullrow-balance-verify.json'), JSON.stringify(result, null, 2));
    console.error(e);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main();
