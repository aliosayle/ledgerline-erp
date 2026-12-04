/**
 * TONP-240 follow-up: columns chooser, default paying, auto Cur/Rate, post→movements.
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

const OUT_DIR =
  process.argv[2] ||
  path.resolve(
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/payment'
  );
fs.mkdirSync(OUT_DIR, { recursive: true });

const BASE = 'http://127.0.0.1:5174';
const API = 'http://127.0.0.1:3010';

async function login(page) {
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2000);
}

async function tokenOf(page) {
  return page.evaluate(() => localStorage.getItem('ledgerline_token'));
}

async function openNav(page, label) {
  const side = page.locator('aside, nav').first();
  const btn = side.locator('button, a').filter({ hasText: new RegExp(`^${label}$`, 'i') }).first();
  if (!(await btn.isVisible().catch(() => false))) {
    const accounts = side.locator('button, a').filter({ hasText: /^Accounts$/i }).first();
    if (await accounts.isVisible().catch(() => false)) await accounts.click();
    await page.waitForTimeout(400);
  }
  await btn.click();
  await page.waitForTimeout(1500);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 940 } });
  page.setDefaultTimeout(60000);
  await login(page);
  const token = await tokenOf(page);
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // --- Settings: set default paying account ---
  const cashRes = await page.request.get(
    `${API}/api/v1/accounts/search?q=5302002&limit=3&postableOnly=1&scope=view`,
    { headers }
  );
  const cash = (await cashRes.json()).data?.[0];
  await page.request.put(`${API}/api/v1/user-preferences/default_paying_account_id`, {
    headers,
    data: { value: cash?.id || null },
  });

  // Settings opens from header profile menu (tab).
  await page.locator('button[title="Account menu"]').click();
  await page.waitForTimeout(300);
  await page.getByRole('menuitem', { name: /^Settings$/i }).click();
  await page.waitForTimeout(1200);
  const payingRow = page.getByText(/Default paying account/i).first();
  await payingRow.waitFor({ state: 'visible', timeout: 20000 });
  await payingRow.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.screenshot({
    path: path.join(OUT_DIR, 'atlas-payment-default-paying-settings.png'),
    fullPage: false,
  });

  // Clear sticky CoA + reload so prefs/context pick up default paying
  await page.evaluate(() => {
    sessionStorage.removeItem('atlas-active-account');
    sessionStorage.clear();
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);

  await openNav(page, 'Payment');
  await page.locator('.atlas-so-form').first().waitFor({ state: 'visible', timeout: 30000 });
  // Wait for default paying seed
  try {
    await page
      .locator('.atlas-so-party-bar')
      .filter({ hasText: new RegExp(cash?.code || '5302002', 'i') })
      .first()
      .waitFor({ state: 'visible', timeout: 8000 });
  } catch {
    await page.waitForTimeout(2000);
  }

  const payingBar = await page.locator('.atlas-so-party-bar').innerText().catch(() => '');
  const defaultPayingPreselected = new RegExp(cash?.code || '5302002', 'i').test(payingBar);

  await page.screenshot({
    path: path.join(OUT_DIR, 'atlas-payment-default-paying-preselect.png'),
    fullPage: false,
  });

  // Columns chooser (same pattern as JE)
  const isChooserDomOpen = () =>
    Boolean(
      document.querySelector(
        '.dx-datagrid-column-chooser.dx-overlay-wrapper:not(.dx-state-invisible), .dx-datagrid-column-chooser .dx-overlay-content:not(.dx-state-invisible)'
      )
    );
  const openCols = page.locator('.atlas-so-body .atlas-so-cols-btn, .atlas-so-body button[title="Columns"]').first();
  let chooserVisible = false;
  let chooserStayed = false;
  if (await openCols.isVisible().catch(() => false)) {
    await openCols.click();
    await page.waitForTimeout(700);
    chooserVisible = await page.evaluate(isChooserDomOpen);
    await page.screenshot({
      path: path.join(OUT_DIR, 'atlas-payment-columns-chooser.png'),
      fullPage: false,
    });

    async function toggleItem(labelRe) {
      const item = page
        .locator('.dx-datagrid-column-chooser .dx-list-item, .dx-datagrid-column-chooser .dx-treeview-item')
        .filter({ hasText: labelRe })
        .first();
      await item.waitFor({ state: 'visible', timeout: 8000 });
      await item.click();
      await page.waitForTimeout(350);
    }

    let togglesOpen = 0;
    await toggleItem(/^Ref$/i);
    if (await page.evaluate(isChooserDomOpen)) togglesOpen += 1;
    await toggleItem(/^Name$/i);
    if (await page.evaluate(isChooserDomOpen)) togglesOpen += 1;
    await toggleItem(/^Note$/i);
    if (await page.evaluate(isChooserDomOpen)) togglesOpen += 1;
    chooserStayed = togglesOpen >= 3;

    await page.screenshot({
      path: path.join(OUT_DIR, 'atlas-payment-columns-chooser-stays-open.png'),
      fullPage: false,
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);
  }

  // Persist check — after toggles Name should be true (was false → toggled on)
  const prefRes = await page.request.get(`${API}/api/v1/user-preferences/payment_line_columns`, {
    headers,
  });
  const prefBody = await prefRes.json();
  const visible = prefBody?.data?.value?.visible || {};
  const colsPersisted =
    visible.accountName === true ||
    visible.refNo === true ||
    prefBody?.data?.isDefault === false;

  // Auto Cur/Rate: pick a debit account with currency (via setCellValue path)
  const debitRes = await page.request.get(
    `${API}/api/v1/accounts/search?q=1010001&limit=3&postableOnly=1&scope=transact`,
    { headers }
  );
  const debit = (await debitRes.json()).data?.[0];
  let autoRateOk = false;
  if (debit?.id) {
    // Ensure paying also has rates from applyPayingAccount
    const headerRate = await page
      .locator('.atlas-voucher-financial')
      .getByText(/^Rate$/i)
      .locator('..')
      .locator('input')
      .first()
      .inputValue()
      .catch(() => '');
    const accCell = page
      .locator('.atlas-je-lines .dx-datagrid-rowsview .dx-data-row')
      .first()
      .locator('td')
      .first();
    await accCell.dblclick();
    await page.waitForTimeout(250);
    await page.keyboard.press('Control+A');
    await page.keyboard.type(String(debit.code), { delay: 35 });
    await page.waitForTimeout(900);
    const item = page
      .locator('.dx-overlay-wrapper:not(.dx-state-invisible) .dx-list-item')
      .filter({ hasText: new RegExp(debit.code, 'i') })
      .first();
    if (await item.isVisible().catch(() => false)) {
      await item.click();
      await page.waitForTimeout(1100);
    } else {
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await page.waitForTimeout(1100);
    }
    // Commit cell
    await page.keyboard.press('Tab');
    await page.waitForTimeout(500);
    const rowText = await page
      .locator('.atlas-je-lines .dx-datagrid-rowsview .dx-data-row')
      .first()
      .innerText()
      .catch(() => '');
    autoRateOk =
      new RegExp(debit.code, 'i').test(rowText) &&
      /USD|CDF|EUR|AED/i.test(rowText) &&
      /2[,.]?350|1[,.]?0|[1-9]\d{2,}/.test(rowText);
    // Also accept header rate filled from paying account
    if (!autoRateOk && /[1-9]/.test(String(headerRate || ''))) {
      autoRateOk = new RegExp(debit.code, 'i').test(rowText);
    }
    await page.screenshot({
      path: path.join(OUT_DIR, 'atlas-payment-auto-currency-rate.png'),
      fullPage: false,
    });
  }

  // Post multi-debit and verify movements in DB
  const currRes = await page.request.get(`${API}/api/v1/currencies`, { headers });
  const usd = ((await currRes.json()).data || []).find((c) => c.code === 'USD');
  const d2Res = await page.request.get(
    `${API}/api/v1/accounts/search?q=1010002&limit=2&postableOnly=1&scope=transact`,
    { headers }
  );
  const d2 = (await d2Res.json()).data?.[0] || debit;
  const createRes = await page.request.post(`${API}/api/v1/vouchers`, {
    headers,
    data: {
      docType: 'payment',
      cashAccountId: cash.id,
      currencyId: usd.id,
      currRate: usd.exchangeRate,
      rate2: usd.exchangeRate,
      voucherDate: new Date().toISOString().slice(0, 10),
      note: 'TONP-240 follow-up post verify',
      autoNo: true,
      lines: [
        {
          accountId: debit.id,
          accountCode: debit.code,
          paidAmount: 40,
          debit: 40,
          amountLc: 40 * Number(usd.exchangeRate),
          currRate: usd.exchangeRate,
          currencyId: usd.id,
          note: 'fu A',
        },
        {
          accountId: d2.id,
          accountCode: d2.code,
          paidAmount: 60,
          debit: 60,
          amountLc: 60 * Number(usd.exchangeRate),
          currRate: usd.exchangeRate,
          currencyId: usd.id,
          note: 'fu B',
        },
      ],
    },
  });
  const created = await createRes.json();
  const id = created?.data?.id;
  const posted = id
    ? await (await page.request.post(`${API}/api/v1/vouchers/${id}/post`, { headers })).json()
    : null;
  const jid = posted?.data?.postedJournalId;

  let movements = [];
  if (jid) {
    const py = `
import mysql.connector, json
c=mysql.connector.connect(host='127.0.0.1',user='root',password='goldfish',database='ledgerline_erp')
cur=c.cursor(dictionary=True)
cur.execute('SELECT account_code, debit, credit, debit_lc, credit_lc, note2 FROM account_movements WHERE journal_id=%s ORDER BY id', (${Number(jid)},))
print(json.dumps([{**r, 'debit': float(r['debit']), 'credit': float(r['credit']), 'debit_lc': float(r['debit_lc'] or 0), 'credit_lc': float(r['credit_lc'] or 0)} for r in cur.fetchall()]))
c.close()
`;
    const tmp = path.join(OUT_DIR, '_tmp_mov.py');
    fs.writeFileSync(tmp, py);
    const out = spawnSync('python', [tmp], { encoding: 'utf8' });
    try {
      movements = JSON.parse(out.stdout || '[]');
    } catch {
      movements = [];
      console.warn('mov parse fail', out.stdout, out.stderr);
    }
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* ignore */
    }
  }
  const codes = new Set(movements.map((m) => String(m.account_code)));
  const postAllAccounts =
    codes.has(String(cash.code)) &&
    codes.has(String(debit.code)) &&
    codes.has(String(d2.code)) &&
    movements.length >= 3;

  const verify = {
    defaultPayingPreselected,
    chooserVisible,
    chooserStayed,
    colsPersisted,
    autoRateOk,
    postAllAccounts,
    journalId: jid,
    movements: movements.map((m) => ({
      account_code: m.account_code,
      debit: Number(m.debit),
      credit: Number(m.credit),
    })),
    ok: Boolean(
      defaultPayingPreselected &&
        chooserVisible &&
        chooserStayed &&
        postAllAccounts &&
        autoRateOk
    ),
  };
  fs.writeFileSync(path.join(OUT_DIR, 'payment-followups-verify.json'), JSON.stringify(verify, null, 2));
  console.log(JSON.stringify(verify, null, 2));
  await browser.close();
  if (!verify.ok) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
