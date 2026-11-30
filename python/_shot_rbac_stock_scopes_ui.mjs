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

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  // Admin: scope picker for stock items
  await login(page, 'admin', 'admin123');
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

  const row = page.locator('tr:has-text("stock_scoped")');
  if (await row.count()) await row.locator('text=Edit access').click();
  else await page.locator('text=Edit access').first().click();
  await page.waitForTimeout(900);
  await page.getByText('Scopes', { exact: true }).click();
  await page.waitForTimeout(400);

  // Stock items Selected + search
  const stockBlock = page.locator('.max-w-xl').locator('div:has-text("Stock items")').first();
  await page.locator('.max-w-xl label:has-text("Selected")').nth(1).click();
  await page.waitForTimeout(400);
  const search = page.locator('input[placeholder*="Search stock" i]');
  if (await search.count()) {
    await search.fill('F00');
    await page.waitForTimeout(1000);
  }
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-stock-scope-picker.png'),
    fullPage: false,
  });
  await page.locator('button:has-text("Close")').first().click().catch(() => {});

  // Scoped user stock list — 1 item, no Statement tab
  await login(page, 'stock_scoped', 'Stock123!');
  await page.getByText('Stock', { exact: true }).first().click();
  await page.waitForTimeout(400);
  if (await page.getByText('Items', { exact: true }).count()) {
    await page.getByText('Items', { exact: true }).click();
  }
  await page.waitForTimeout(2500);
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-stock-scoped-items.png'),
    fullPage: false,
  });

  await browser.close();
  console.log('STOCK_SHOTS_OK', OUT_DIR);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
