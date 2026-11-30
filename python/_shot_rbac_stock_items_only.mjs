import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR = process.argv[2];
const BASE = 'http://127.0.0.1:5174';

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.fill('#username', 'stock_scoped');
  await page.fill('#password', 'Stock123!');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2000);

  // Expand Stock section
  await page.locator('aside, nav').getByText('Stock', { exact: true }).first().click();
  await page.waitForTimeout(600);
  const items = page.getByText('Items', { exact: true });
  if (await items.count()) await items.first().click();
  else await page.locator('aside, nav').getByText('Stock').first().dblclick();
  await page.waitForTimeout(3000);

  // Expect List tab without Statement
  const hasStatement = await page.getByText('Statement', { exact: false }).count();
  console.log('statement_tab_count', hasStatement);

  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-stock-scoped-items.png'),
    fullPage: false,
  });
  await browser.close();
  console.log('OK');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
