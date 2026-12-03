import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT = path.resolve(
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/account-statement'
);
const JE = path.resolve(
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/journal'
);
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(JE, { recursive: true });
const BASE = 'http://127.0.0.1:5174';

async function login(page) {
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2000);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1480, height: 920 } });
  page.setDefaultTimeout(45000);
  await login(page);

  // Columns icon crop (hard refresh)
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.evaluate(() => location.reload(true));
  await page.waitForTimeout(2000);
  const side = page.locator('aside, nav').first();
  let jeBtn = side.locator('button, a').filter({ hasText: /^Journal Entry$/i }).first();
  if (!(await jeBtn.isVisible().catch(() => false))) {
    await side.locator('button, a').filter({ hasText: /^Accounts$/i }).first().click();
    await page.waitForTimeout(400);
    jeBtn = side.locator('button, a').filter({ hasText: /^Journal Entry$/i }).first();
  }
  await jeBtn.click();
  await page.waitForTimeout(2000);
  const newBtn = page.locator('.dx-button').filter({ hasText: /^New$/i }).first();
  if (await newBtn.isVisible().catch(() => false)) {
    await newBtn.click();
    await page.waitForTimeout(2000);
  }
  await page.locator('.atlas-so-cols-btn').first().waitFor({ state: 'visible' });
  const colsBtn = page.locator('.atlas-so-cols-btn').first();
  const cbox = await colsBtn.boundingBox();
  if (cbox) {
    await page.screenshot({
      path: path.join(JE, 'atlas-je-cols-icon-centered.png'),
      clip: {
        x: Math.max(0, cbox.x - 70),
        y: Math.max(0, cbox.y - 14),
        width: 200,
        height: 48,
      },
    });
  }
  const cols = await page.evaluate(() => {
    const btn = document.querySelector('.atlas-so-cols-btn');
    const icon = btn?.querySelector('.dx-icon');
    if (!btn || !icon) return null;
    const br = btn.getBoundingClientRect();
    const ir = icon.getBoundingClientRect();
    return {
      dx: +(ir.left + ir.width / 2 - (br.left + br.width / 2)).toFixed(2),
      dy: +(ir.top + ir.height / 2 - (br.top + br.height / 2)).toFixed(2),
      position: getComputedStyle(btn).position,
    };
  });
  console.log('cols', cols);

  // Account Statement Edit open
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  const search = page.locator('aside input[placeholder*="Search" i]').first();
  await search.fill('Accounts');
  await page.waitForTimeout(400);
  await page.locator('aside').getByText('Accounts', { exact: true }).first().click({ force: true });
  await page.waitForTimeout(3000);
  await page.locator('.dx-datagrid-search-panel input:visible').first().fill('1010001');
  await page.waitForTimeout(1500);
  await page.locator('.dx-data-row:visible').filter({ hasText: '1010001' }).first().dblclick();
  await page.waitForTimeout(5000);

  // Prefer visible ledger edit cells (keep-alive CoA Actions can be aria-hidden=false but not visible)
  const editCell = page.locator('.dx-data-row .dx-command-edit:visible').last();
  await editCell.waitFor({ state: 'visible', timeout: 20000 });
  const ebox = await editCell.boundingBox();
  if (ebox) {
    await page.screenshot({
      path: path.join(OUT, 'atlas-account-statement-edit-crop.png'),
      clip: {
        x: Math.max(0, ebox.x - 140),
        y: Math.max(0, ebox.y - 50),
        width: 220,
        height: 180,
      },
    });
  }
  await editCell.click({ force: true });
  await page.waitForTimeout(4500);
  await page.screenshot({
    path: path.join(OUT, 'atlas-account-statement-edit-open.png'),
    fullPage: false,
  });
  const title = await page.title();
  const tabBits = await page.evaluate(() =>
    Array.from(document.querySelectorAll('button, [role="tab"]'))
      .map((e) => (e.textContent || '').trim())
      .filter((t) => t && t.length < 80)
      .filter((t) => /journal|entry|invoice|payment|receipt|detail|opening|capital/i.test(t))
      .slice(0, 20)
  );
  console.log(JSON.stringify({ title, tabBits }, null, 2));
  await browser.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
