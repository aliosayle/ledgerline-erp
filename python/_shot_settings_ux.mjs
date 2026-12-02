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
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.waitForSelector('#username', { timeout: 20000 });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2500);

  const side = page.locator('aside').first();
  await side.waitFor({ state: 'visible', timeout: 15000 });

  // Settings must NOT be in sidebar; Customize must replace Sign out
  const settingsInSide = await side
    .locator('button')
    .filter({ hasText: /^Settings$/i })
    .count();
  const signOutInSide = await side
    .locator('button')
    .filter({ hasText: /^Sign out$/i })
    .count();
  const customizeBtn = side.locator('button').filter({ hasText: /^Customize$/i }).first();
  await customizeBtn.waitFor({ state: 'visible', timeout: 10000 });

  // Header profile menu → Settings
  const profileBtn = page.locator('header button[title="Account menu"]').first();
  await profileBtn.waitFor({ state: 'visible', timeout: 10000 });
  await profileBtn.click();
  await page.waitForTimeout(400);
  const menuShot = path.join(OUT_DIR, 'atlas-settings-profile-menu.png');
  await page.screenshot({ path: menuShot, fullPage: false });

  await page.locator('[role="menu"] button').filter({ hasText: /^Settings$/i }).first().click();
  await page.waitForTimeout(1500);
  await page.getByText('Forms & documents', { exact: false }).first().waitFor({ state: 'visible', timeout: 15000 });
  const settingsShot = path.join(OUT_DIR, 'atlas-user-settings.png');
  await page.screenshot({ path: settingsShot, fullPage: false });

  // Customize modal
  await customizeBtn.click();
  await page.waitForTimeout(600);
  await page.getByText('Customize sidebar', { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });
  const customizeShot = path.join(OUT_DIR, 'atlas-sidebar-customize.png');
  await page.screenshot({ path: customizeShot, fullPage: false });

  // Persist a hide (Currencies) then verify
  const currRow = page.locator('div').filter({ hasText: /^Currencies$/ }).filter({ has: page.locator('button', { hasText: /Shown|Hidden/ }) }).first();
  // Prefer the row that has the Shown/Hidden control
  const rows = page.locator('.fixed .max-h-\\[min\\(60vh\\,420px\\)\\] > div, .fixed [class*="max-h"] > div');
  // Click Shown on Currencies via evaluate for stability
  await page.evaluate(() => {
    const labels = [...document.querySelectorAll('span')].filter((el) =>
      /^Currencies$/.test((el.textContent || '').trim())
    );
    for (const lab of labels) {
      const row = lab.closest('div');
      const btn = row?.querySelector('button');
      const hideBtn = [...(row?.querySelectorAll('button') || [])].find((b) =>
        /Shown|Hidden/i.test(b.textContent || '')
      );
      if (hideBtn && /Shown/i.test(hideBtn.textContent || '')) {
        hideBtn.click();
        return;
      }
    }
  });
  await page.waitForTimeout(300);
  await page.locator('button').filter({ hasText: /^Save$/i }).last().click();
  await page.waitForTimeout(1200);

  const currenciesStillVisible = await side
    .locator('button')
    .filter({ hasText: /^Currencies$/i })
    .first()
    .isVisible()
    .catch(() => false);

  // Reset layout so we don't leave admin prefs dirty
  await customizeBtn.click();
  await page.waitForTimeout(500);
  await page.locator('button').filter({ hasText: /^Reset$/i }).first().click();
  await page.waitForTimeout(200);
  await page.locator('button').filter({ hasText: /^Save$/i }).last().click();
  await page.waitForTimeout(1000);

  const verify = {
    settingsInSidebar: settingsInSide,
    signOutInSidebar: signOutInSide,
    customizeVisible: true,
    currenciesHiddenAfterSave: !currenciesStillVisible,
    screenshots: {
      profileMenu: menuShot,
      settings: settingsShot,
      customize: customizeShot,
    },
    consoleErrors: errors.slice(0, 20),
  };
  const verifyPath = path.join(OUT_DIR, 'atlas-settings-ux-verify.json');
  fs.writeFileSync(verifyPath, JSON.stringify(verify, null, 2));
  console.log(JSON.stringify(verify, null, 2));

  await browser.close();
  if (settingsInSide > 0 || signOutInSide > 0) process.exitCode = 2;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
