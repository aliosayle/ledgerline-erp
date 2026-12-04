/**
 * Block JE Save when LC Diff ≠ 0 (FC may be 0).
 * Seed draft via API → open from JE list → verify Save disabled + red Diff LC.
 * Usage: node python/_shot_je_lc_diff_block.mjs [outDir]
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
const API = 'http://127.0.0.1:3010/api/v1';
const NOTE = `lc-diff-block-${Date.now()}`;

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
  await page.waitForTimeout(3000);
}

async function openJournalEntry(page) {
  const jeBtn = page.locator('aside').getByText('Journal Entry', { exact: true }).first();
  await jeBtn.waitFor({ state: 'visible', timeout: 20000 });
  await jeBtn.click();
  await page.waitForTimeout(2500);
  await page.locator('.atlas-so-form, .atlas-so-host, .erp-grid-host').first().waitFor({
    state: 'visible',
    timeout: 30000,
  });
}

async function footerState(page) {
  return page.evaluate(() => {
    const totals = document.querySelector('.atlas-so-totals');
    const text = (totals?.textContent || '').replace(/\s+/g, ' ').trim();
    const save = [...document.querySelectorAll('button')].find((b) =>
      /^Save$/i.test((b.textContent || '').trim())
    );
    const dot = document.querySelector('.atlas-je-balance-dot');
    const diffLabel = document.querySelector('.atlas-je-balance-label')?.textContent || '';
    const net = document.querySelector('.atlas-so-totals .v.net');
    const netClass = net?.className || '';
    return {
      text,
      saveDisabled: save ? save.disabled : null,
      saveVisible: !!save,
      dotBad: !!dot?.classList.contains('atlas-je-balance-dot--bad'),
      dotOk: !!dot?.classList.contains('atlas-je-balance-dot--ok'),
      diffLabel: diffLabel.replace(/\s+/g, ' ').trim(),
      netClass,
      netText: (net?.textContent || '').trim(),
      netRed: /text-red/.test(netClass),
    };
  });
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1680, height: 980 } });
  page.setDefaultTimeout(60000);
  page.on('pageerror', (e) => console.error('pageerror', e.message));

  const result = {
    ok: false,
    journalId: null,
    ui: null,
    apiBlocked: null,
    shots: {},
    errors: [],
  };

  try {
    await login(page);
    const token = await page.evaluate(tokenFromStorage);
    if (!token) throw new Error('no token');
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    await page.request.put(`${API}/user-preferences/je_line_columns`, {
      headers,
      data: {
        value: {
          visible: {
            accountId: true,
            accountName: false,
            currencyCode: true,
            note: true,
            refNo: false,
            debit: true,
            credit: true,
            debitLc: true,
            creditLc: true,
            debit2: false,
            credit2: false,
            job: false,
            department: false,
            contact: false,
            dueDate: false,
            currRate: true,
            rate2: false,
            lineDate: false,
            amount2: false,
          },
        },
      },
    });

    const accountsRes = await page.request.get(`${API}/accounts?search=42821451&limit=5`, { headers });
    const accountsBody = await accountsRes.json().catch(() => null);
    const acct =
      (accountsBody?.data || accountsBody?.items || []).find((a) => String(a.code).includes('42821451')) ||
      (accountsBody?.data || [])[0];
    if (!acct?.id) throw new Error('account 42821451 not found');

    const createRes = await page.request.post(`${API}/journals`, {
      headers,
      data: {
        docType: 'journal_entry',
        entryMode: 'journal_entry',
        journalDate: '2026-12-04',
        note: NOTE,
        autoExchange: false,
        lines: [
          {
            lineNo: 1,
            accountId: acct.id,
            accountCode: acct.code,
            currencyCode: 'USD',
            debit: 200,
            credit: 0,
            currRate: 2340,
            debitLc: 468000,
            creditLc: 0,
          },
          {
            lineNo: 2,
            accountId: acct.id,
            accountCode: acct.code,
            currencyCode: 'USD',
            debit: 0,
            credit: 200,
            currRate: 2006,
            debitLc: 0,
            creditLc: 401200,
          },
        ],
      },
    });
    const created = await createRes.json().catch(() => null);
    if (!createRes.ok() || !created?.data?.id) {
      throw new Error(`create failed: ${createRes.status()} ${JSON.stringify(created)}`);
    }
    result.journalId = created.data.id;

    const postRes = await page.request.post(`${API}/journals/${result.journalId}/post`, { headers });
    const postBody = await postRes.json().catch(() => null);
    result.apiBlocked = {
      ok: !postRes.ok() && postRes.status() === 400,
      status: postRes.status(),
      error: postBody?.error || postBody?.message || JSON.stringify(postBody),
    };

    await openJournalEntry(page);

    // New form → Cancel → list of drafts
    const cancel = page.locator('button').filter({ hasText: /^Cancel$/i }).first();
    if (await cancel.isVisible().catch(() => false)) {
      await cancel.click();
      await page.waitForTimeout(1500);
    }

    await page.locator('.erp-grid-host .dx-datagrid').first().waitFor({ state: 'visible', timeout: 30000 });

    // Search / find our note in the list
    const search = page.locator('.erp-grid-host .dx-datagrid-search-panel input, .dx-datagrid-search-panel .dx-texteditor-input').first();
    if (await search.isVisible().catch(() => false)) {
      await search.fill(NOTE);
      await page.waitForTimeout(1000);
    }

    // Prefer dblclick row containing note; fallback filter by id substring
    let opened = false;
    const noteCell = page.locator('.erp-grid-host .dx-datagrid-rowsview .dx-data-row').filter({ hasText: NOTE }).first();
    if (await noteCell.isVisible().catch(() => false)) {
      await noteCell.dblclick();
      opened = true;
    } else {
      const idShort = String(result.journalId).slice(0, 8);
      const idRow = page.locator('.erp-grid-host .dx-datagrid-rowsview .dx-data-row').filter({ hasText: idShort }).first();
      if (await idRow.isVisible().catch(() => false)) {
        await idRow.dblclick();
        opened = true;
      }
    }
    if (!opened) {
      // Reload list data: click refresh if present, else open first draft row after API get
      const refresh = page.locator('.erp-grid-host .dx-datagrid-header-panel .dx-button').filter({ hasText: /refresh|Reload/i }).first();
      if (await refresh.isVisible().catch(() => false)) await refresh.click();
      await page.waitForTimeout(1500);
      const any = page.locator('.erp-grid-host .dx-datagrid-rowsview .dx-data-row').filter({ hasText: NOTE }).first();
      if (await any.isVisible().catch(() => false)) {
        await any.dblclick();
        opened = true;
      }
    }
    if (!opened) throw new Error(`draft ${NOTE} not found in JE list`);

    await page.locator('.atlas-so-form, .atlas-so-host').first().waitFor({ state: 'visible', timeout: 30000 });
    await page.locator('.atlas-so-totals').first().waitFor({ state: 'visible', timeout: 30000 });
    await page.waitForTimeout(1000);

    result.ui = await footerState(page);
    const unbalancedShot = path.join(OUT_DIR, 'atlas-je-lc-diff-save-blocked.png');
    await page.screenshot({ path: unbalancedShot, fullPage: false });
    result.shots.blocked = unbalancedShot;

    const diffNum = Math.abs(Number(String(result.ui?.netText || '').replace(/[^\d.-]/g, '')) || 0);
    const uiOk =
      result.ui?.saveDisabled === true &&
      result.ui?.dotBad === true &&
      result.ui?.netRed === true &&
      /LC/i.test(result.ui?.diffLabel || '') &&
      Math.abs(diffNum - 66800) < 1;

    result.ok = Boolean(uiOk && result.apiBlocked?.ok);
    fs.writeFileSync(path.join(OUT_DIR, 'je-lc-diff-block-verify.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } catch (e) {
    result.errors.push(String(e?.stack || e));
    const errShot = path.join(OUT_DIR, 'atlas-je-lc-diff-block-error.png');
    try {
      await page.screenshot({ path: errShot, fullPage: false });
      result.shots.error = errShot;
    } catch {
      /* ignore */
    }
    fs.writeFileSync(path.join(OUT_DIR, 'je-lc-diff-block-verify.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main();
