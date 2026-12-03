/**
 * TONP-237: Columns chooser truly stays open (no close/reopen flicker),
 * Name hidden by default, je_line_columns persists.
 * Usage: node python/_shot_je_cols_chooser_persist.mjs [outDir]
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

async function headerCaptions(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('.atlas-so-body .dx-datagrid-headers .dx-header-row > td')].map((td) =>
      (td.textContent || '').replace(/\+/g, '').trim()
    )
  );
}

function isChooserDomOpen() {
  return Boolean(
    document.querySelector(
      '.dx-datagrid-column-chooser.dx-overlay-wrapper:not(.dx-state-invisible), .dx-datagrid-column-chooser .dx-overlay-content:not(.dx-state-invisible)'
    )
  );
}

async function chooserOpen(page) {
  return page.evaluate(isChooserDomOpen);
}

async function startFlickerWatch(page) {
  await page.evaluate(() => {
    window.__jeChooserFlicker = { samples: 0, closedSamples: 0, closedOnce: false };
    if (window.__jeChooserTimer) clearInterval(window.__jeChooserTimer);
    window.__jeChooserTimer = setInterval(() => {
      const open = Boolean(
        document.querySelector(
          '.dx-datagrid-column-chooser.dx-overlay-wrapper:not(.dx-state-invisible), .dx-datagrid-column-chooser .dx-overlay-content:not(.dx-state-invisible)'
        )
      );
      window.__jeChooserFlicker.samples += 1;
      if (!open) {
        window.__jeChooserFlicker.closedSamples += 1;
        window.__jeChooserFlicker.closedOnce = true;
      }
    }, 16);
  });
}

async function stopFlickerWatch(page) {
  return page.evaluate(() => {
    if (window.__jeChooserTimer) clearInterval(window.__jeChooserTimer);
    window.__jeChooserTimer = null;
    return window.__jeChooserFlicker || { samples: 0, closedSamples: 0, closedOnce: true };
  });
}

async function toggleChooserItem(page, labelRe) {
  const item = page
    .locator('.dx-datagrid-column-chooser .dx-list-item, .dx-datagrid-column-chooser .dx-treeview-item')
    .filter({ hasText: labelRe })
    .first();
  await item.waitFor({ state: 'visible', timeout: 10000 });
  await item.click();
  await page.waitForTimeout(350);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1680, height: 980 } });
  page.setDefaultTimeout(60000);
  page.on('pageerror', (e) => console.error('pageerror', e.message));

  const result = {
    ok: false,
    nameHiddenByDefault: false,
    chooserStayedOpen: false,
    noFlicker: false,
    flicker: null,
    togglesWhileOpen: 0,
    prefAfterToggle: null,
    prefAfterReload: null,
    persistOk: false,
    shots: {},
    errors: [],
  };

  try {
    await login(page);
    const token = await page.evaluate(tokenFromStorage);
    if (!token) throw new Error('No auth token after login');
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    const defaults = {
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
      currRate: false,
      rate2: false,
      lineDate: false,
      amount2: false,
    };
    const putRes = await page.request.put(`${API}/user-preferences/je_line_columns`, {
      headers,
      data: { value: { visible: defaults } },
    });
    if (!putRes.ok()) {
      throw new Error(`pref reset failed: ${putRes.status()} ${await putRes.text()}`);
    }

    await openJournalEntry(page);
    await page.waitForTimeout(900);

    const captions0 = await headerCaptions(page);
    result.nameHiddenByDefault = !captions0.some((c) => /^name$/i.test(c));

    const closedShot = path.join(OUT_DIR, 'atlas-je-cols-name-hidden-default.png');
    await page.screenshot({ path: closedShot, fullPage: false });
    result.shots.nameHidden = closedShot;

    await page.locator('.atlas-so-body .atlas-so-cols-btn').first().click();
    await page.waitForTimeout(700);
    if (!(await chooserOpen(page))) throw new Error('chooser did not open');

    await startFlickerWatch(page);

    await toggleChooserItem(page, /^REF$/i);
    if (await chooserOpen(page)) result.togglesWhileOpen += 1;

    await toggleChooserItem(page, /^Job$/i);
    if (await chooserOpen(page)) result.togglesWhileOpen += 1;

    await toggleChooserItem(page, /^Name$/i);
    if (await chooserOpen(page)) result.togglesWhileOpen += 1;

    await page.waitForTimeout(200);
    result.flicker = await stopFlickerWatch(page);
    result.noFlicker = result.flicker.closedOnce === false && result.flicker.closedSamples === 0;
    result.chooserStayedOpen = result.togglesWhileOpen >= 3 && result.noFlicker;

    const openShot = path.join(OUT_DIR, 'atlas-je-cols-chooser-stays-open.png');
    await page.screenshot({ path: openShot, fullPage: false });
    result.shots.chooserOpen = openShot;

    await page.waitForTimeout(800);

    async function fetchPref() {
      const r = await page.request.get(`${API}/user-preferences/je_line_columns`, { headers });
      const body = await r.json().catch(() => null);
      return body?.data?.value || body?.value || body;
    }

    result.prefAfterToggle = await fetchPref();
    const vis = result.prefAfterToggle?.visible || result.prefAfterToggle || {};
    const persistShapeOk =
      vis &&
      typeof vis === 'object' &&
      vis.accountName === true &&
      vis.refNo === true &&
      vis.job === true;

    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    await openJournalEntry(page);
    await page.waitForTimeout(1000);

    const captions1 = await headerCaptions(page);
    result.prefAfterReload = await fetchPref();
    const restored =
      captions1.some((c) => /^name$/i.test(c)) &&
      captions1.some((c) => /^ref$/i.test(c)) &&
      captions1.some((c) => /^job$/i.test(c));

    result.persistOk = Boolean(persistShapeOk && restored);

    const reloadShot = path.join(OUT_DIR, 'atlas-je-cols-prefs-restored.png');
    await page.screenshot({ path: reloadShot, fullPage: false });
    result.shots.restored = reloadShot;

    result.ok =
      result.nameHiddenByDefault && result.chooserStayedOpen && result.noFlicker && result.persistOk;
    fs.writeFileSync(path.join(OUT_DIR, 'je-cols-chooser-persist-verify.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } catch (e) {
    result.errors.push(String(e?.stack || e));
    try {
      result.flicker = await stopFlickerWatch(page);
    } catch {
      /* ignore */
    }
    const errShot = path.join(OUT_DIR, 'atlas-je-cols-chooser-persist-error.png');
    try {
      await page.screenshot({ path: errShot, fullPage: false });
      result.shots.error = errShot;
    } catch {
      /* ignore */
    }
    fs.writeFileSync(path.join(OUT_DIR, 'je-cols-chooser-persist-verify.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main();
