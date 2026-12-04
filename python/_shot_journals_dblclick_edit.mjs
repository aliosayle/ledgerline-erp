/**
 * Journals list dblclick: editable when journals:edit; view-only without.
 * Usage: node python/_shot_journals_dblclick_edit.mjs [outDir]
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

async function login(page, user = 'admin', pass = 'admin123') {
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.waitForSelector('#username', { timeout: 20000 });
  await page.fill('#username', user);
  await page.fill('#password', pass);
  await page.click('button[type="submit"]');
  await page.waitForTimeout(3000);
}

async function openJournalsList(page) {
  const btn = page.locator('aside').getByText('Journals', { exact: true }).first();
  await btn.waitFor({ state: 'visible', timeout: 20000 });
  await btn.click();
  await page.waitForTimeout(2500);
  await page.locator('.erp-grid-host .dx-datagrid').first().waitFor({ state: 'visible', timeout: 60000 });
}

async function formState(page) {
  return page.evaluate(() => {
    const host = document.querySelector('.atlas-so-form, .atlas-so-host');
    const details = document.querySelector('.erp-grid-host');
    const statusInput = [...document.querySelectorAll('.atlas-so-form input, .atlas-so-host input')].find(
      (el) => /posted|draft|view only/i.test(el.value || '')
    );
    const save = [...document.querySelectorAll('button')].find((b) =>
      /^(Save|Posted)$/i.test((b.textContent || '').trim())
    );
    const tabTitles = [...document.querySelectorAll('[class*="tab"]')].map((t) =>
      (t.textContent || '').trim().slice(0, 80)
    );
    const titleHasViewOnly = tabTitles.some((t) => /view only/i.test(t));
    const bodyText = (document.body?.innerText || '').slice(0, 500);
    return {
      hasJeForm: !!host?.querySelector?.('.atlas-so-footer, .atlas-je-header') || !!document.querySelector('.atlas-je-header'),
      statusValue: statusInput?.value || null,
      saveText: save ? (save.textContent || '').trim() : null,
      saveDisabled: save ? save.disabled : null,
      titleHasViewOnly,
      hasJournalDetailsChrome: /Journal\s+\d+/i.test(bodyText) && !document.querySelector('.atlas-je-header'),
      editingAllowed: !!document.querySelector('.atlas-je-cell-edit'),
    };
  });
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1680, height: 980 } });
  page.setDefaultTimeout(90000);
  page.on('pageerror', (e) => console.error('pageerror', e.message));

  const result = {
    ok: false,
    seeded: null,
    withEdit: null,
    shots: {},
    errors: [],
  };

  try {
    await login(page);
    const token = await page.evaluate(tokenFromStorage);
    if (!token) throw new Error('no token');
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    // Seed a posted ATLAS JE so Journals list can resolve it.
    const accountsRes = await page.request.get(`${API}/accounts?search=42821451&limit=5`, { headers });
    const accountsBody = await accountsRes.json().catch(() => null);
    const acct =
      (accountsBody?.data || accountsBody?.items || []).find((a) => String(a.code).includes('42821451')) ||
      (accountsBody?.data || [])[0];
    if (!acct?.id) throw new Error('account not found');

    const note = `dblclick-edit-${Date.now()}`;
    const createRes = await page.request.post(`${API}/journals`, {
      headers,
      data: {
        docType: 'journal_entry',
        entryMode: 'journal_entry',
        journalDate: '2026-12-04',
        note,
        autoExchange: true,
        lines: [
          {
            lineNo: 1,
            accountId: acct.id,
            accountCode: acct.code,
            debit: 50,
            credit: 0,
            currRate: 2340,
            debitLc: 117000,
            creditLc: 0,
          },
          {
            lineNo: 2,
            accountId: acct.id,
            accountCode: acct.code,
            debit: 0,
            credit: 50,
            currRate: 2340,
            debitLc: 0,
            creditLc: 117000,
          },
        ],
      },
    });
    const created = await createRes.json().catch(() => null);
    if (!createRes.ok() || !created?.data?.id) {
      throw new Error(`create failed ${createRes.status()} ${JSON.stringify(created)}`);
    }
    const postRes = await page.request.post(`${API}/journals/${created.data.id}/post`, { headers });
    const posted = await postRes.json().catch(() => null);
    if (!postRes.ok() || !posted?.data?.postedJournalId) {
      throw new Error(`post failed ${postRes.status()} ${JSON.stringify(posted)}`);
    }
    result.seeded = {
      id: created.data.id,
      postedJournalId: posted.data.postedJournalId,
      note,
    };

    await openJournalsList(page);

    // Narrow date filter to today and search note
    const search = page
      .locator('.erp-grid-host .dx-datagrid-search-panel input, .dx-datagrid-search-panel .dx-texteditor-input')
      .first();
    if (await search.isVisible().catch(() => false)) {
      await search.fill(note);
      await page.waitForTimeout(1200);
    }

    const row = page.locator('.erp-grid-host .dx-datagrid-rowsview .dx-data-row').first();
    await row.waitFor({ state: 'visible', timeout: 30000 });
    await row.dblclick();
    await page.waitForTimeout(2500);

    result.withEdit = await formState(page);
    const editableShot = path.join(OUT_DIR, 'atlas-journals-dblclick-editable.png');
    await page.screenshot({ path: editableShot, fullPage: false });
    result.shots.editable = editableShot;

    // Admin has journals:edit → JE form editable (Save enabled, not view-only details).
    const editOk =
      result.withEdit.hasJeForm === true &&
      result.withEdit.saveText === 'Save' &&
      result.withEdit.saveDisabled === false &&
      result.withEdit.titleHasViewOnly === false;

    // API: PUT on posted JE must succeed (reverse) then re-post.
    const putRes = await page.request.put(`${API}/journals/${created.data.id}`, {
      headers,
      data: {
        note: note + '-edited',
        autoExchange: true,
        lines: [
          {
            lineNo: 1,
            accountId: acct.id,
            accountCode: acct.code,
            debit: 55,
            credit: 0,
            currRate: 2340,
            debitLc: 128700,
            creditLc: 0,
          },
          {
            lineNo: 2,
            accountId: acct.id,
            accountCode: acct.code,
            debit: 0,
            credit: 55,
            currRate: 2340,
            debitLc: 0,
            creditLc: 128700,
          },
        ],
      },
    });
    const putBody = await putRes.json().catch(() => null);
    const afterPutPosted = putBody?.data?.postedJournalId;
    let repostOk = false;
    if (putRes.ok() && !afterPutPosted) {
      const repost = await page.request.post(`${API}/journals/${created.data.id}/post`, { headers });
      const repostBody = await repost.json().catch(() => null);
      repostOk = repost.ok() && Boolean(repostBody?.data?.postedJournalId);
      result.apiEdit = { putOk: true, afterPutPosted, repostOk, repostId: repostBody?.data?.postedJournalId };
    } else {
      result.apiEdit = { putOk: putRes.ok(), status: putRes.status(), body: putBody };
    }

    result.ok = Boolean(editOk && result.apiEdit?.putOk && repostOk);
    fs.writeFileSync(path.join(OUT_DIR, 'journals-dblclick-edit-verify.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } catch (e) {
    result.errors.push(String(e?.stack || e));
    const errShot = path.join(OUT_DIR, 'atlas-journals-dblclick-edit-error.png');
    try {
      await page.screenshot({ path: errShot, fullPage: false });
      result.shots.error = errShot;
    } catch {
      /* ignore */
    }
    fs.writeFileSync(path.join(OUT_DIR, 'journals-dblclick-edit-verify.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main();
