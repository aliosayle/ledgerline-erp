import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR =
  process.argv[2] ||
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(OUT_DIR, { recursive: true });
const BASE = 'http://127.0.0.1:5174';

async function login(page, username, password) {
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.waitForSelector('#username', { timeout: 20000 });
  await page.fill('#username', username);
  await page.fill('#password', password);
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2000);
}

async function openScopesFor(page, username) {
  await page.evaluate(() => {
    const side = document.querySelector('aside') || document.body;
    side.scrollTop = side.scrollHeight;
  });
  await page.waitForTimeout(200);
  if (!(await page.getByText('Users', { exact: true }).count())) {
    await page.getByText('Administration').first().click();
    await page.waitForTimeout(300);
  }
  await page.getByText('Users', { exact: true }).click({ force: true });
  await page.waitForTimeout(1200);
  const row = page.locator(`tr:has-text("${username}")`);
  if (!(await row.count())) throw new Error(`user row ${username} missing`);
  await row.locator('text=Edit access').click();
  await page.waitForTimeout(900);
  await page.getByText('Scopes', { exact: true }).click();
  await page.waitForTimeout(500);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const failures = [];

  await login(page, 'admin', 'admin123');
  await openScopesFor(page, 'scoped_demo');

  // Accounts: All → Selected must stick and show hits
  const accounts = page.locator('div.border:has(> .text-sm:text-is("Accounts"), .text-sm.font-medium:has-text("Accounts"))').first();
  // More reliable: find by label text then parent card
  const acctCard = page.locator('div.border.rounded-md').filter({ hasText: /^Accounts/ }).first();
  await acctCard.locator('label:has-text("Selected")').click();
  await page.waitForTimeout(800);

  const acctSelectedChecked = await acctCard.locator('input[type="radio"][name="scope-account"]').nth(1).isChecked();
  if (!acctSelectedChecked) failures.push('Accounts Selected radio did not stay checked');

  // Wait for hits
  await page.waitForTimeout(600);
  const acctHits = await acctCard.locator('input[type="checkbox"]').count();
  console.log('account hits checkboxes', acctHits);
  if (acctHits < 1) failures.push('Accounts Selected showed no search hits');

  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-scope-selected-accounts.png'),
    fullPage: false,
  });

  // Stock items Selected
  const stockCard = page.locator('div.border.rounded-md').filter({ hasText: /^Stock items/ }).first();
  await stockCard.locator('label:has-text("Selected")').click();
  await page.waitForTimeout(1000);
  const stockChecked = await stockCard.locator('input[name="scope-stock_item"]').nth(1).isChecked();
  if (!stockChecked) failures.push('Stock items Selected radio did not stay checked');
  const stockHits = await stockCard.locator('.max-h-40 input[type="checkbox"]').count();
  console.log('stock hits', stockHits);
  if (stockHits < 1) failures.push('Stock Selected showed no hits');

  // Departments Selected + pick one
  const deptCard = page.locator('div.border.rounded-md').filter({ hasText: /^Departments/ }).first();
  await deptCard.locator('label:has-text("Selected")').click();
  await page.waitForTimeout(1000);
  const deptChecked = await deptCard.locator('input[name="scope-department"]').nth(1).isChecked();
  if (!deptChecked) failures.push('Departments Selected radio did not stay checked');
  const deptBox = deptCard.locator('.max-h-40 input[type="checkbox"]').first();
  if (await deptBox.count()) {
    await deptBox.check();
    await page.waitForTimeout(300);
  }
  const deptSel = await deptCard.locator('text=/\\d+ selected/').textContent();
  console.log('dept selected label', deptSel);

  // Sites Selected
  const siteCard = page.locator('div.border.rounded-md').filter({ hasText: /^Sites/ }).first();
  await siteCard.scrollIntoViewIfNeeded();
  await siteCard.locator('label:has-text("Selected")').click();
  await page.waitForTimeout(1000);
  const siteChecked = await siteCard.locator('input[name="scope-site"]').nth(1).isChecked();
  if (!siteChecked) failures.push('Sites Selected radio did not stay checked');

  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-scope-selected-multi.png'),
    fullPage: false,
  });

  // Toggle Accounts back to All then Selected again (regression of original bug)
  await acctCard.locator('label:has-text("All")').click();
  await page.waitForTimeout(200);
  await acctCard.locator('label:has-text("Selected")').click();
  await page.waitForTimeout(700);
  const again = await acctCard.locator('input[name="scope-account"]').nth(1).isChecked();
  if (!again) failures.push('Accounts Selected failed after All→Selected again');
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-scope-selected-after-all.png'),
    fullPage: false,
  });

  await page.locator('button:has-text("Close")').first().click().catch(() => {});
  await browser.close();

  console.log('SHOTS_OK', OUT_DIR);
  if (failures.length) {
    console.error('FAIL', failures);
    process.exit(1);
  }
  console.log('SELECTED_UI_OK');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
