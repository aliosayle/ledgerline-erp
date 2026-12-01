import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR =
  process.argv[2] ||
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(OUT_DIR, { recursive: true });
const BASE = 'http://127.0.0.1:5174';
const HASSAN_CODE = '42821510';

async function login(page, username, password) {
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.waitForSelector('#username', { timeout: 20000 });
  await page.fill('#username', username);
  await page.fill('#password', password);
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2200);
  // Hard refresh so latest FE bundle (orthogonal scopes UX) is used
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
}

async function openJammalScopes(page) {
  await page.evaluate(() => {
    const side = document.querySelector('aside') || document.body;
    side.scrollTop = side.scrollHeight;
  });
  await page.waitForTimeout(200);
  if (!(await page.getByText('Users', { exact: true }).count())) {
    await page.getByText('Administration').first().click();
    await page.waitForTimeout(400);
  }
  await page.getByText('Users', { exact: true }).click({ force: true });
  await page.waitForTimeout(1400);
  const row = page.locator('tr:has-text("jammal")');
  if (!(await row.count())) throw new Error('jammal row missing');
  await row.locator('text=Edit access').click();
  await page.waitForTimeout(1000);
  await page.getByText('Scopes', { exact: true }).click();
  await page.waitForTimeout(600);
}

async function openCoA(page) {
  const coa = page.getByText('Chart of Accounts', { exact: true });
  if (!(await coa.count())) {
    await page.getByText('Accounts', { exact: true }).first().click();
    await page.waitForTimeout(500);
  }
  if (await page.getByText('Chart of Accounts', { exact: true }).count()) {
    await page.getByText('Chart of Accounts', { exact: true }).click();
  } else {
    await page.fill('input[placeholder*="Search menu" i]', 'Chart');
    await page.waitForTimeout(400);
    await page.getByText('Chart of Accounts').first().click();
  }
  await page.waitForTimeout(2800);
}

async function openReceipt(page) {
  const receipt = page.getByText('Receipt', { exact: true });
  if (!(await receipt.count())) {
    await page.getByText('Vouchers', { exact: true }).first().click().catch(() => {});
    await page.waitForTimeout(400);
  }
  if (await page.getByText('Receipt', { exact: true }).count()) {
    await page.getByText('Receipt', { exact: true }).click();
  } else {
    await page.fill('input[placeholder*="Search menu" i]', 'Receipt');
    await page.waitForTimeout(400);
    await page.getByText('Receipt').first().click();
  }
  await page.waitForTimeout(1600);
  const newBtn = page.getByRole('button', { name: /new/i }).first();
  if (await newBtn.count()) {
    await newBtn.click();
    await page.waitForTimeout(1000);
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const failures = [];

  // 1) Admin UX: jammal scopes — view All + create/post Selected Hassan
  await login(page, 'admin', 'admin123');
  await openJammalScopes(page);

  const viewCard = page
    .locator('div.border.rounded-md')
    .filter({ hasText: /Accounts — view/ })
    .first();
  const txCard = page
    .locator('div.border.rounded-md')
    .filter({ hasText: /Accounts — create/ })
    .first();

  const viewAll = await viewCard.locator('input[name="scope-account"]').first().isChecked();
  const txSelected = await txCard.locator('input[name="scope-account_transact"]').nth(1).isChecked();
  console.log({ viewAll, txSelected });
  if (!viewAll) failures.push('view scope not All');
  if (!txSelected) failures.push('transact scope not Selected');

  const bodyText = await page.locator('.max-w-xl, .max-w-2xl, [class*="drawer"], aside + *').first().innerText().catch(async () => page.locator('body').innerText());
  if (!/view \(Chart of Accounts\)/i.test(bodyText) && !(await viewCard.count())) {
    failures.push('missing view label');
  }
  // Ensure Hassan chip/row visible — scroll create/post card
  await txCard.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  const hasHassan =
    (await txCard.getByText(HASSAN_CODE).count()) > 0 ||
    (await txCard.getByText(/Hassan Jammal/i).count()) > 0 ||
    (await page.getByText(HASSAN_CODE).count()) > 0;
  console.log('hassan visible', hasHassan);
  if (!hasHassan) {
    // try search to surface selected
    const search = txCard.locator('input[placeholder*="Search accounts" i]');
    if (await search.count()) {
      await search.fill('JAMMAL');
      await page.waitForTimeout(1200);
    }
  }

  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-jammal-scopes-orthogonal.png'),
    fullPage: false,
  });
  await page.locator('button:has-text("Close")').first().click().catch(() => {});

  // 2) jammal CoA — many accounts visible
  await login(page, 'jammal', 'Jammal123!');
  await openCoA(page);
  const rows = await page.locator('.dx-data-row, tr.dx-row').count();
  console.log('coa rows', rows);
  if (rows < 10) failures.push(`CoA too few rows: ${rows}`);
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-jammal-coa-all.png'),
    fullPage: false,
  });

  // 3) jammal Receipt — party search CAPITAL empty; JAMMAL shows Hassan
  await openReceipt(page);
  const party = page
    .locator(
      '.atlas-voucher-dense .atlas-so-party-editor .dx-selectbox, .atlas-so-party-bar .atlas-so-party-editor .dx-selectbox, .atlas-so-party-editor .dx-selectbox'
    )
    .first();
  if (!(await party.count())) {
    // fallback any selectbox near Party
    const field = page.locator('.atlas-so-field', { hasText: /Party|Account/i }).first();
    await field.locator('.dx-selectbox, .dx-dropdowneditor').first().click();
  } else {
    await party.click();
  }
  await page.waitForTimeout(400);
  await page.keyboard.type('CAPITAL', { delay: 30 });
  await page.waitForTimeout(1100);
  const capitalHits = await page.locator('.dx-overlay-wrapper .dx-list-item').count();
  console.log('party CAPITAL hits', capitalHits);
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-jammal-party-capital-empty.png'),
    fullPage: false,
  });
  // clear and search Hassan
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('JAMMAL', { delay: 30 });
  await page.waitForTimeout(1200);
  const jammalHits = await page.locator('.dx-overlay-wrapper .dx-list-item').count();
  const hasHassanHit =
    (await page.locator('.dx-overlay-wrapper .dx-list-item').filter({ hasText: HASSAN_CODE }).count()) >
      0 ||
    (await page.locator('.dx-overlay-wrapper .dx-list-item').filter({ hasText: /Hassan/i }).count()) >
      0;
  console.log({ jammalHits, hasHassanHit });
  if (!hasHassanHit) failures.push('party search missing Hassan');
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-jammal-party-hassan.png'),
    fullPage: false,
  });

  await browser.close();
  if (failures.length) {
    console.error('FAILURES', failures);
    process.exit(1);
  }
  console.log('JAMMAL_SHOTS_OK', OUT_DIR);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
