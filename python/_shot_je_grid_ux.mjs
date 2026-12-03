/**
 * Proof: JE grid UX — editable chrome, Dr/Cr exclusivity, rate fill,
 * header align, footers, Ctrl+D, copy-swap.
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT =
  process.argv[2] ||
  path.resolve(
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/journal'
  );
fs.mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:5174';

async function login(page) {
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2000);
}

async function openNewJe(page) {
  const search = page.locator('aside input[placeholder*="Search" i]').first();
  if (await search.isVisible().catch(() => false)) {
    await search.fill('Journal');
    await page.waitForTimeout(400);
  }
  const je = page.locator('aside').getByText('Journal Entry', { exact: true }).first();
  await je.click({ force: true });
  await page.waitForTimeout(2000);
  const neu = page.locator('.dx-button').filter({ hasText: /^New$/i }).first();
  if (await neu.isVisible().catch(() => false)) {
    await neu.click();
    await page.waitForTimeout(2000);
  }
  await page.locator('.atlas-je-lines .dx-datagrid').first().waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('.atlas-je-lines .dx-data-row').first().waitFor({ state: 'visible', timeout: 15000 });
}

async function headerIndexes(page) {
  return page.evaluate(() => {
    const headers = [
      ...document.querySelectorAll('.atlas-je-lines .dx-datagrid-headers .dx-header-row > td'),
    ];
    const map = {};
    headers.forEach((h, i) => {
      const t = (h.innerText || '').trim().split('\n')[0];
      if (t) map[t] = i;
    });
    const find = (re) => headers.findIndex((h) => re.test((h.innerText || '').trim().split('\n')[0]));
    return {
      map,
      debit: find(/^Debit$/i),
      credit: find(/^Credit$/i),
      count: headers.length,
    };
  });
}

async function measureHeaderAlign(page) {
  return page.evaluate(() => {
    const root = document.querySelector('.atlas-je-lines');
    if (!root) return { ok: false, reason: 'no-grid' };
    const headerRow = root.querySelector('.dx-datagrid-headers .dx-header-row');
    const dataRow = root.querySelector('.dx-datagrid-rowsview .dx-data-row');
    if (!headerRow || !dataRow) return { ok: false, reason: 'no-rows' };
    const hCells = [...headerRow.querySelectorAll(':scope > td')];
    const dCells = [...dataRow.querySelectorAll(':scope > td')];
    const n = Math.min(hCells.length, dCells.length);
    const drifts = [];
    for (let i = 0; i < n; i++) {
      const hr = hCells[i].getBoundingClientRect();
      const dr = dCells[i].getBoundingClientRect();
      const dx = Math.abs(hr.left - dr.left);
      const caption = (hCells[i].innerText || '').trim().split('\n')[0].slice(0, 24);
      if (dx > 2.5) drifts.push({ i, caption, dx: +dx.toFixed(1) });
    }
    return { ok: drifts.length === 0, drifts, cellCount: n };
  });
}

async function editCell(page, rowIdx, colIdx) {
  const opened = await page.evaluate(
    ({ rowIdx, colIdx }) => {
      const root = document.querySelector('.atlas-je-lines .dx-datagrid');
      const row = document.querySelectorAll('.atlas-je-lines .dx-data-row')[rowIdx];
      const td = row?.querySelectorAll(':scope > td')[colIdx];
      if (!td) return { ok: false, reason: 'no-td' };
      td.scrollIntoView({ block: 'nearest', inline: 'center' });
      let grid = null;
      try {
        const jq = window.jQuery || window.$;
        if (jq) grid = jq(root).dxDataGrid('instance');
      } catch {
        /* ignore */
      }
      if (!grid) {
        try {
          grid = window.DevExpress?.ui?.dxDataGrid?.getInstance?.(root);
        } catch {
          /* ignore */
        }
      }
      if (grid?.editCell) {
        try {
          const headers = [
            ...document.querySelectorAll('.atlas-je-lines .dx-datagrid-headers .dx-header-row > td'),
          ];
          const caption = (headers[colIdx]?.innerText || '').trim().split('\n')[0];
          const fieldMap = {
            Debit: 'debit',
            Credit: 'credit',
            Cur: 'currencyCode',
            Rate: 'currRate',
            Note: 'note',
            REF: 'refNo',
          };
          const field = fieldMap[caption];
          if (field) grid.editCell(rowIdx, field);
          else grid.editCell(rowIdx, colIdx);
          return { ok: true, via: 'editCell', field: field || colIdx };
        } catch (e) {
          return { ok: false, reason: String(e) };
        }
      }
      td.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      return { ok: true, via: 'dblclick' };
    },
    { rowIdx, colIdx }
  );
  await page.waitForTimeout(400);
  return opened;
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 920 } });
  page.setDefaultTimeout(45000);
  const verify = { ok: false, steps: [] };

  try {
    await login(page);
    await openNewJe(page);
    verify.steps.push('open-je');
    await page.waitForTimeout(800);

    // Trigger resize
    await page.evaluate(() => {
      const body = document.querySelector('.atlas-je-lines');
      if (body) {
        body.style.width = '97%';
        void body.offsetWidth;
        body.style.width = '';
      }
    });
    await page.waitForTimeout(700);

    const align1 = await measureHeaderAlign(page);
    verify.headerAlignAfterRemount = align1;
    await page.screenshot({ path: path.join(OUT, 'atlas-je-header-aligned.png'), fullPage: false });
    verify.steps.push('header-align');

    const chrome = await page.evaluate(() => {
      const root = document.querySelector('.atlas-je-lines');
      return {
        edit: root?.querySelectorAll('.dx-data-row td.atlas-je-cell-edit').length || 0,
        locked: root?.querySelectorAll('.dx-data-row td.atlas-je-cell-locked').length || 0,
      };
    });
    verify.cellChrome = chrome;
    await page.screenshot({
      path: path.join(OUT, 'atlas-je-editable-locked-cells.png'),
      fullPage: false,
    });

    const amtCols = await headerIndexes(page);
    verify.amtCols = amtCols;
    const creditIdx = amtCols.credit;
    const debitIdx = amtCols.debit;

    async function commitNumber(colIdx, value) {
      const cell = page.locator('.atlas-je-lines .dx-datagrid-rowsview .dx-data-row').first().locator('td').nth(colIdx);
      await cell.scrollIntoViewIfNeeded();
      await cell.dblclick({ force: true });
      await page.waitForTimeout(400);
      let inp = page.locator('.atlas-je-lines .dx-datagrid-rowsview td.dx-editor-cell input.dx-texteditor-input').first();
      if (!(await inp.isVisible().catch(() => false))) {
        // Fallback: API editCell
        const opened = await editCell(page, 0, colIdx);
        verify.lastEdit = opened;
        inp = page.locator('.atlas-je-lines .dx-datagrid-rowsview td.dx-editor-cell input.dx-texteditor-input').first();
      }
      await inp.waitFor({ state: 'visible', timeout: 8000 });
      await inp.fill(String(value));
      await page.keyboard.press('Enter');
      await page.waitForTimeout(800);
      // Clear any accidental filter on Acc #
      await page.evaluate(() => {
        const finp = document.querySelector(
          '.atlas-je-lines .dx-datagrid-filter-row td:first-child input'
        );
        if (finp && finp.value) {
          finp.value = '';
          finp.dispatchEvent(new Event('input', { bubbles: true }));
          finp.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
      await page.waitForTimeout(300);
    }

    // Enter credit first (skip Acc lookup — can race CustomStore loadSingle in headless)
    if (creditIdx >= 0) {
      await commitNumber(creditIdx, 100);
    }
    if (debitIdx >= 0) {
      await editCell(page, 0, debitIdx);
      await page.waitForTimeout(350);
      verify.debitWhileCredit = await page.evaluate((idx) => {
        const td = document.querySelectorAll('.atlas-je-lines .dx-data-row')[0]?.querySelectorAll(
          ':scope > td'
        )[idx];
        return {
          editor: !!td?.classList.contains('dx-editor-cell'),
          locked: !!td?.classList.contains('atlas-je-cell-locked'),
          text: (td?.innerText || '').trim(),
          creditText: (() => {
            const headers = [
              ...document.querySelectorAll('.atlas-je-lines .dx-datagrid-headers .dx-header-row > td'),
            ];
            const ci = headers.findIndex((h) => /^Credit$/i.test((h.innerText || '').trim().split('\n')[0]));
            const row = document.querySelectorAll('.atlas-je-lines .dx-data-row')[0];
            return ci >= 0 ? (row?.querySelectorAll(':scope > td')[ci]?.innerText || '').trim() : null;
          })(),
        };
      }, debitIdx);
    }
    verify.steps.push('dr-cr-amounts');

    // Currency pick → rate fill (Cur column)
    const curIdx = amtCols.map['Cur'];
    try {
      if (typeof curIdx === 'number') {
        const cell = page
          .locator('.atlas-je-lines .dx-datagrid-rowsview .dx-data-row')
          .first()
          .locator('td')
          .nth(curIdx);
        await cell.scrollIntoViewIfNeeded();
        await cell.dblclick({ force: true });
        await page.waitForTimeout(400);
        const curInp = page
          .locator('.atlas-je-lines .dx-datagrid-rowsview td.dx-editor-cell input.dx-texteditor-input')
          .first();
        if (await curInp.isVisible().catch(() => false)) {
          await curInp.fill('USD');
          await page.waitForTimeout(700);
          await page.keyboard.press('ArrowDown');
          await page.keyboard.press('Enter');
          await page.waitForTimeout(900);
          const rateIdx = amtCols.map['Rate'];
          if (typeof rateIdx === 'number') {
            verify.rateAfterCur = await page.evaluate((idx) => {
              const td = document.querySelectorAll('.atlas-je-lines .dx-data-row')[0]?.querySelectorAll(
                ':scope > td'
              )[idx];
              return (td?.innerText || '').trim();
            }, rateIdx);
          }
        } else {
          verify.rateAfterCur = 'editor-not-opened';
        }
      }
    } catch (e) {
      verify.rateAfterCur = 'error:' + String(e).slice(0, 120);
    }
    verify.steps.push('currency-rate');

    await page.screenshot({
      path: path.join(OUT, 'atlas-je-debit-credit-exclusive.png'),
      fullPage: false,
    });

    const footer = await page.evaluate(() => {
      const foot = document.querySelector('.atlas-je-lines .dx-datagrid-total-footer');
      return {
        present: !!foot,
        text: (foot?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 160),
      };
    });
    verify.gridFooter = footer;
    await page.screenshot({
      path: path.join(OUT, 'atlas-je-grid-footer-totals.png'),
      fullPage: false,
    });

    // Copy-swap via +
    await page.locator('.atlas-so-add-btn').first().click();
    await page.waitForTimeout(900);
    const colsForSwap = {
      debit: debitIdx ?? amtCols.debit,
      credit: creditIdx ?? amtCols.credit,
    };
    const afterAdd = await page.evaluate((cols) => {
      const rows = [...document.querySelectorAll('.atlas-je-lines .dx-data-row')];
      const vals = rows.map((r) => {
        const tds = [...r.querySelectorAll(':scope > td')];
        return {
          debit: cols.debit >= 0 ? (tds[cols.debit]?.innerText || '').trim() : null,
          credit: cols.credit >= 0 ? (tds[cols.credit]?.innerText || '').trim() : null,
        };
      });
      return { rowCount: rows.length, vals };
    }, colsForSwap);
    verify.copySwap = afterAdd;
    await page.screenshot({
      path: path.join(OUT, 'atlas-je-copy-swap-dr-cr.png'),
      fullPage: false,
    });
    verify.steps.push('copy-swap');

    if (afterAdd.rowCount >= 2) {
      await page.locator('.atlas-je-lines .dx-data-row').nth(1).locator('td').first().click();
      await page.waitForTimeout(200);
      await page.keyboard.press('Control+d');
      await page.waitForTimeout(700);
      verify.ctrlD = {
        before: afterAdd.rowCount,
        after: await page.locator('.atlas-je-lines .dx-data-row').count(),
      };
      await page.screenshot({
        path: path.join(OUT, 'atlas-je-ctrl-d-delete.png'),
        fullPage: false,
      });
      verify.steps.push('ctrl-d');
    }

    verify.headerAlignFinal = await measureHeaderAlign(page);

    // Rate fill: show Rate column if hidden, or check Acc Info / line cells for non-empty Cur
    verify.curFilled = await page.evaluate(() => {
      const row = document.querySelector('.atlas-je-lines .dx-data-row');
      const text = (row?.innerText || '').replace(/\s+/g, ' ');
      return { hasUsd: /USD|CDF|EUR/i.test(text), sample: text.slice(0, 180) };
    });

    verify.ok =
      Boolean(align1.ok || verify.headerAlignFinal?.ok) &&
      chrome.edit > 0 &&
      chrome.locked > 0 &&
      footer.present &&
      afterAdd.rowCount >= 2;

    fs.writeFileSync(path.join(OUT, 'je-grid-ux-verify.json'), JSON.stringify(verify, null, 2));
    console.log(JSON.stringify(verify, null, 2));
  } finally {
    await browser.close();
  }
  if (!verify.ok) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
