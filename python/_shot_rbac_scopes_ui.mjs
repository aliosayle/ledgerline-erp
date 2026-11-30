import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR = process.argv[2];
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

async function ensureAdminOpen(page) {
  // Collapse Accounts/Stock so Administration is on-screen.
  await page.evaluate(() => {
    const side = document.querySelector('aside') || document.body;
    side.scrollTop = side.scrollHeight;
  });
  await page.waitForTimeout(200);
  const usersVisible = await page.locator('text=Users').count();
  if (!usersVisible) {
    await page.locator('text=Administration').first().click();
    await page.waitForTimeout(400);
  }
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('*')].find(
      (e) => e.childNodes.length && e.childNodes[0].textContent === 'Users'
    );
    el?.scrollIntoView?.({ block: 'center' });
  });
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  await login(page, 'admin', 'admin123');
  await ensureAdminOpen(page);
  await page.locator('button:has-text("Users"), div:has-text("Users")').filter({ hasText: /^Users$/ }).first().click().catch(async () => {
    await page.getByText('Users', { exact: true }).click({ force: true });
  });
  await page.waitForTimeout(1500);

  const scopedRow = page.locator('tr:has-text("scoped_demo")');
  if (await scopedRow.count()) {
    await scopedRow.locator('text=Edit access').click();
  } else {
    await page.locator('text=Edit access').first().click();
  }
  await page.waitForTimeout(1000);

  await page.getByText('Scopes', { exact: true }).click();
  await page.waitForTimeout(500);

  // Accounts → Selected + search (first Selected radio in drawer)
  await page.locator('.max-w-xl label:has-text("Selected")').first().click();
  await page.waitForTimeout(400);
  const search = page.locator('.max-w-xl input[placeholder*="Search accounts" i]');
  if (await search.count()) {
    await search.fill('101');
    await page.waitForTimeout(1000);
  }
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-scope-picker-accounts.png'),
    fullPage: false,
  });
  await page.locator('button:has-text("Close")').first().click().catch(() => {});

  // Scoped CoA — open Accounts branch then CoA (or direct path via sidebar search)
  await login(page, 'scoped_demo', 'Scoped123!');
  const coa = page.getByText('Chart of Accounts', { exact: true });
  if (!(await coa.count())) {
    await page.getByText('Accounts', { exact: true }).first().click();
    await page.waitForTimeout(500);
  }
  if (await page.getByText('Chart of Accounts', { exact: true }).count()) {
    await page.getByText('Chart of Accounts', { exact: true }).click();
  } else {
    // Fallback: type in menu search
    await page.fill('input[placeholder*="Search menu" i]', 'Chart');
    await page.waitForTimeout(400);
    await page.getByText('Chart of Accounts').first().click();
  }
  await page.waitForTimeout(3000);
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-scoped-coa-filtered.png'),
    fullPage: false,
  });

  // cleanup debug shots
  for (const f of ['_debug-after-login.png', '_debug-admin-section.png']) {
    const p = path.join(OUT_DIR, f);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }

  await browser.close();
  console.log('SCOPE_SHOTS_OK', OUT_DIR);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
