/**
 * TONP-240 — Accounts → Payment multi-debit form screenshots + light UI verify.
 * Usage: node python/_shot_payment_multi_debit.mjs [outDir]
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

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
  await page.waitForSelector('#username', { timeout: 20000 });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2000);
}

async function openPayment(page) {
  const side = page.locator('aside, nav').first();
  const payBtn = side.locator('button, a').filter({ hasText: /^Payment$/i }).first();
  if (!(await payBtn.isVisible().catch(() => false))) {
    const accounts = side.locator('button, a').filter({ hasText: /^Accounts$/i }).first();
    if (await accounts.isVisible().catch(() => false)) await accounts.click();
    await page.waitForTimeout(400);
  }
  await payBtn.click();
  await page.waitForTimeout(1800);
  await page.locator('.atlas-voucher-shell, .atlas-so-form').first().waitFor({
    state: 'visible',
    timeout: 30000,
  });
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 940 } });
  page.setDefaultTimeout(60000);

  await login(page);
  await openPayment(page);

  // Ensure voucher pane (not JE tab)
  const voucherTab = page.locator('.atlas-voucher-tab').filter({ hasText: /^Voucher$/i }).first();
  if (await voucherTab.isVisible().catch(() => false)) {
    await voucherTab.click();
    await page.waitForTimeout(400);
  }

  // If list mode, click New
  const newBtn = page.getByRole('button', { name: /^New$/i }).first();
  if (await newBtn.isVisible().catch(() => false)) {
    await newBtn.click();
    await page.waitForTimeout(1200);
  }

  await page.locator('.atlas-so-form').first().waitFor({ state: 'visible', timeout: 20000 });

  const payingLabel = await page
    .getByText(/Paying Account/i)
    .first()
    .isVisible()
    .catch(() => false);
  const debitHeader = await page
    .locator('.atlas-je-lines .dx-datagrid-headers, .atlas-so-body .dx-datagrid-headers')
    .filter({ hasText: /Acc #|Debit/i })
    .first()
    .isVisible()
    .catch(() => false);
  const noAllocType = !(await page
    .locator('.atlas-so-body .dx-datagrid-headers')
    .filter({ hasText: /^Type$/ })
    .first()
    .isVisible()
    .catch(() => false));

  const formShot = path.join(OUT_DIR, 'atlas-payment-multi-debit-form.png');
  await page.screenshot({ path: formShot, fullPage: false });

  // Seed two debit lines via API then open list → edit latest smoke voucher if present
  const token = await page.evaluate(() => {
    const direct = localStorage.getItem('ledgerline_token');
    if (direct && direct.length > 20) return direct;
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
  });
  console.log('token?', Boolean(token));

  let postedShot = null;
  let verifyApi = null;
  if (token) {
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const [cashRes, debitRes, currRes] = await Promise.all([
      page.request.get(`${API}/api/v1/accounts/search?q=5302002&limit=3&postableOnly=1&scope=view`, {
        headers,
      }),
      page.request.get(
        `${API}/api/v1/accounts/search?q=101000&limit=5&postableOnly=1&scope=transact`,
        { headers }
      ),
      page.request.get(`${API}/api/v1/currencies`, { headers }),
    ]);
    const cash = (await cashRes.json()).data?.[0];
    const debits = (await debitRes.json()).data || [];
    const usd = ((await currRes.json()).data || []).find((c) => c.code === 'USD');
    const d1 = debits[0];
    const d2 = debits[1] || debits[0];
    if (cash && d1 && usd) {
      const createRes = await page.request.post(`${API}/api/v1/vouchers`, {
        headers,
        data: {
          docType: 'payment',
          cashAccountId: cash.id,
          currencyId: usd.id,
          currRate: usd.exchangeRate,
          rate2: usd.exchangeRate,
          voucherDate: new Date().toISOString().slice(0, 10),
          note: 'TONP-240 shot multi-debit',
          autoNo: true,
          lines: [
            {
              accountId: d1.id,
              accountCode: d1.code,
              paidAmount: 75,
              debit: 75,
              amountLc: 75 * Number(usd.exchangeRate || 1),
              currRate: usd.exchangeRate,
              currencyId: usd.id,
              note: 'shot A',
            },
            {
              accountId: d2.id,
              accountCode: d2.code,
              paidAmount: 25,
              debit: 25,
              amountLc: 25 * Number(usd.exchangeRate || 1),
              currRate: usd.exchangeRate,
              currencyId: usd.id,
              note: 'shot B',
            },
          ],
        },
      });
      const created = await createRes.json();
      console.log('create status', createRes.status(), created?.success, created?.error || created?.message);
      const id = created?.data?.id;
      if (id) {
        const postRes = await page.request.post(`${API}/api/v1/vouchers/${id}/post`, { headers });
        const posted = await postRes.json();
        console.log('post status', postRes.status(), posted?.success, posted?.data?.postedJournalId);
        verifyApi = {
          id,
          amount: posted?.data?.amount,
          amountLc: posted?.data?.amountLc,
          cashAccountCode: posted?.data?.cashAccountCode,
          partyCode: posted?.data?.partyCode,
          lines: (posted?.data?.lines || created?.data?.lines || []).map((l) => ({
            accountCode: l.accountCode,
            paidAmount: l.paidAmount,
          })),
          postedJournalId: posted?.data?.postedJournalId,
        };

        // Open voucher by fetching into form via list filter on note
        const cancel = page.getByRole('button', { name: /^Cancel$/i }).first();
        if (await cancel.isVisible().catch(() => false)) {
          await cancel.click();
          await page.waitForTimeout(800);
        }
        await openPayment(page);
        const listCancel = page.getByRole('button', { name: /^Cancel$/i }).first();
        if (await listCancel.isVisible().catch(() => false)) {
          await listCancel.click();
          await page.waitForTimeout(600);
        }
        await page.waitForTimeout(1000);
        // Prefer row containing our doc / amount 100
        const row = page
          .locator('.erp-grid-host .dx-datagrid-rowsview .dx-data-row, .dx-datagrid-rowsview .dx-data-row')
          .filter({ hasText: /100\.00|TONP-240|shot multi/i })
          .first();
        const fallback = page.locator('.erp-grid-host .dx-datagrid-rowsview .dx-data-row').first();
        const target = (await row.isVisible().catch(() => false)) ? row : fallback;
        if (await target.isVisible().catch(() => false)) {
          await target.dblclick();
          await page.waitForTimeout(1800);
          postedShot = path.join(OUT_DIR, 'atlas-payment-multi-debit-posted.png');
          await page.screenshot({ path: postedShot, fullPage: false });
        } else {
          console.warn('no list row to open');
        }
      }
    } else {
      console.warn('missing cash/debit/usd', { cash: !!cash, d1: !!d1, usd: !!usd });
    }
  } else {
    console.warn('no auth token in localStorage');
  }

  // Keyboard: append line with ArrowDown on last Acc#
  let keyboardOk = false;
  try {
    const formVisible = await page.locator('.atlas-so-form').first().isVisible();
    if (formVisible && !postedShot) {
      // stay on new form
    } else if (!formVisible) {
      const newB = page.getByRole('button', { name: /^New$/i }).first();
      if (await newB.isVisible().catch(() => false)) {
        await newB.click();
        await page.waitForTimeout(1000);
      }
    }
    const rowsBefore = await page.locator('.atlas-je-lines .dx-datagrid-rowsview .dx-data-row').count();
    const firstAcc = page
      .locator('.atlas-je-lines .dx-datagrid-rowsview .dx-data-row')
      .first()
      .locator('td')
      .first();
    if (await firstAcc.isVisible().catch(() => false)) {
      await firstAcc.click();
      await page.waitForTimeout(200);
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(700);
      const rowsAfter = await page
        .locator('.atlas-je-lines .dx-datagrid-rowsview .dx-data-row')
        .count();
      keyboardOk = rowsAfter > rowsBefore;
      const kbShot = path.join(OUT_DIR, 'atlas-payment-multi-debit-keyboard-append.png');
      await page.screenshot({ path: kbShot, fullPage: false });
    }
  } catch (e) {
    console.warn('keyboard check skipped', e?.message || e);
  }

  const verify = {
    payingLabel,
    debitHeader,
    allocationGridGone: noAllocType,
    keyboardAppend: keyboardOk,
    formShot,
    postedShot,
    api: verifyApi,
    ok: Boolean(payingLabel && debitHeader && verifyApi?.postedJournalId),
  };
  fs.writeFileSync(path.join(OUT_DIR, 'payment-multi-debit-verify.json'), JSON.stringify(verify, null, 2));
  console.log(JSON.stringify(verify, null, 2));

  await browser.close();
  if (!verify.ok) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
