import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR =
  process.argv[2] ||
  path.resolve(
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp'
  );
fs.mkdirSync(OUT_DIR, { recursive: true });

const BASE = 'http://127.0.0.1:5174';

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
  page.setDefaultTimeout(60000);

  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.waitForSelector('#username', { timeout: 20000 });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2500);

  const profileBtn = page.locator('header button[title="Account menu"]').first();
  await profileBtn.waitFor({ state: 'visible', timeout: 15000 });
  await profileBtn.click();
  await page.waitForTimeout(300);
  await page.locator('[role="menu"] button').filter({ hasText: /^Settings$/i }).first().click();
  await page.waitForTimeout(1500);
  await page.getByText('Forms & documents', { exact: false }).first().waitFor({ state: 'visible', timeout: 15000 });

  const settingsShot = path.join(OUT_DIR, 'atlas-user-settings.png');
  await page.screenshot({ path: settingsShot, fullPage: false });

  const metrics = await page.evaluate(() => {
    const main = document.querySelector('main');
    const grid = [...document.querySelectorAll('main .grid')].find((el) =>
      /Forms\s*&\s*documents/i.test(el.textContent || '')
    );
    const mainBox = main?.getBoundingClientRect();
    const gridBox = grid?.getBoundingClientRect();
    return {
      mainWidth: mainBox ? Math.round(mainBox.width) : null,
      gridWidth: gridBox ? Math.round(gridBox.width) : null,
      gapLeft: mainBox && gridBox ? Math.round(gridBox.left - mainBox.left) : null,
      gapRight: mainBox && gridBox ? Math.round(mainBox.right - gridBox.right) : null,
      cols: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : null,
    };
  });

  console.log(JSON.stringify({ settingsShot, metrics }, null, 2));
  await browser.close();
  if (metrics.gapLeft != null && metrics.gapLeft > 8) process.exitCode = 2;
  if (metrics.gapRight != null && metrics.gapRight > 8) process.exitCode = 2;
  if (metrics.gridWidth != null && metrics.mainWidth != null && metrics.gridWidth < metrics.mainWidth - 8) {
    process.exitCode = 2;
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
