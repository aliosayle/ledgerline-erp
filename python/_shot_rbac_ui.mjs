import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR = process.argv[2] || path.resolve('..', 'media', 'atlas-erp');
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

async function openSettingsLink(page, label) {
  // Expand settings if needed
  const settingsBtn = page.locator('text=Settings').first();
  if (await settingsBtn.count()) {
    await settingsBtn.click().catch(() => {});
  }
  await page.locator(`nav >> text=${label}`).first().click();
  await page.waitForTimeout(1200);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  // Admin: Roles page
  await login(page, 'admin', 'admin123');
  await openSettingsLink(page, 'Roles');
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-roles-page.png'),
    fullPage: false,
  });

  // Users + Access drawer
  await openSettingsLink(page, 'Users');
  await page.waitForTimeout(800);
  const accessBtn = page.locator('text=Edit access').first();
  await accessBtn.click();
  await page.waitForTimeout(1000);
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-user-access-drawer.png'),
    fullPage: false,
  });
  // Matrix tab
  await page.locator('text=Pages & verbs').click();
  await page.waitForTimeout(600);
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-user-access-matrix.png'),
    fullPage: false,
  });
  await page.locator('text=Close').first().click().catch(() => {});

  // Cashier sidebar proof
  await login(page, 'cashier_demo', 'Cashier123!');
  await page.waitForTimeout(1200);
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-cashier-sidebar.png'),
    fullPage: false,
  });

  await browser.close();
  console.log('SHOTS_OK', OUT_DIR);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
