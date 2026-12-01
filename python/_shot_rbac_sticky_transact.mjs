import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR =
  process.argv[2] ||
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(OUT_DIR, { recursive: true });
const BASE = 'http://127.0.0.1:5174';
const HASSAN_CODE = '42821510';
const STORAGE_KEY = 'atlas-active-account';

async function login(page, username, password) {
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.waitForSelector('#username', { timeout: 20000 });
  await page.fill('#username', username);
  await page.fill('#password', password);
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2000);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
}

async function setSticky(page, account) {
  await page.evaluate(
    ({ key, account }) => {
      sessionStorage.setItem(key, JSON.stringify(account));
    },
    { key: STORAGE_KEY, account }
  );
  // Reload so ActiveAccountProvider picks it up
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
}

async function openReceipt(page) {
  if (await page.getByText('Receipt', { exact: true }).count()) {
    await page.getByText('Receipt', { exact: true }).click();
  } else {
    await page.fill('input[placeholder*="Search menu" i]', 'Receipt');
    await page.waitForTimeout(400);
    await page.getByText('Receipt').first().click();
  }
  await page.waitForTimeout(2200);
}

async function partyInputValue(page) {
  return page.evaluate(() => {
    const editors = [
      ...document.querySelectorAll(
        '.atlas-so-party-editor input.dx-texteditor-input, .atlas-voucher-dense .atlas-so-party-editor input'
      ),
    ];
    const input = editors[0] || document.querySelector('.atlas-so-party-bar input.dx-texteditor-input');
    return (input && input.value) || '';
  });
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const failures = [];

  // Resolve a non-Hassan account id via API as jammal (view)
  await login(page, 'jammal', 'Jammal123!');
  const token = await page.evaluate(() => localStorage.getItem('ledgerline_token'));
  const search = await page.evaluate(async (tok) => {
    const res = await fetch(
      'http://127.0.0.1:3010/api/v1/accounts/search?q=CAPITAL&limit=8&postableOnly=1&scope=view',
      { headers: { Authorization: `Bearer ${tok}` } }
    );
    return res.json();
  }, token);
  const other = (search.data || []).find(
    (a) => a.code !== HASSAN_CODE && !a.isHeader && a.id && a.code
  );
  if (!other) throw new Error('no foreign postable account for sticky test');
  console.log('sticky foreign', other.code, other.id);

  await setSticky(page, { id: other.id, code: other.code, name: other.name || other.code });

  // Header should show sticky (view context)
  const headerHas = await page.getByText(other.code).count();
  console.log('header sticky visible', headerHas > 0);

  await openReceipt(page);

  // Banner about view-only
  const banner = page.locator('text=/view-only/i');
  await banner.first().waitFor({ timeout: 8000 }).catch(() => {});
  const bannerOk = (await banner.count()) > 0;
  console.log('banner', bannerOk);
  if (!bannerOk) failures.push('missing view-only banner');

  const partyVal = await partyInputValue(page);
  console.log('party value', partyVal);
  if (partyVal.includes(other.code)) {
    failures.push(`party still preselected with foreign ${other.code}: ${partyVal}`);
  }
  if (partyVal.includes(HASSAN_CODE)) {
    failures.push('unexpected Hassan in party when sticky was foreign');
  }

  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-jammal-sticky-blocked.png'),
    fullPage: false,
  });

  // Hassan sticky SHOULD preselect
  await setSticky(page, {
    id: '4166426e-82b3-46c4-89d3-0f81aa32d714',
    code: HASSAN_CODE,
    name: 'HASSAN ALI ALJAMMAL',
  });
  await openReceipt(page);
  await page.waitForTimeout(1500);
  const partyHassan = await partyInputValue(page);
  console.log('party after Hassan sticky', partyHassan);
  const hassanOk =
    partyHassan.includes(HASSAN_CODE) ||
    (await page.getByText(HASSAN_CODE).count()) > 0;
  if (!hassanOk) failures.push('Hassan sticky did not preselect party');
  const bannerGone = (await page.locator('text=/view-only/i').count()) === 0;
  if (!bannerGone) failures.push('view-only banner still showing for Hassan sticky');

  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-jammal-sticky-hassan-ok.png'),
    fullPage: false,
  });

  await browser.close();
  if (failures.length) {
    console.error('FAILURES', failures);
    process.exit(1);
  }
  console.log('STICKY_SHOTS_OK', OUT_DIR);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
