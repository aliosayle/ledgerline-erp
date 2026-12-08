/** Verify Job/Contact/Depart/Warehouse dropdown arrow click stays open. */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR = path.resolve(
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/masters'
);
fs.mkdirSync(OUT_DIR, { recursive: true });
const BASE = process.env.ATLAS_FE || 'http://127.0.0.1:5174';

async function login(page) {
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2500);
}

async function openNav(page, label) {
  const btn = page
    .locator('aside button, aside a')
    .filter({ hasText: new RegExp(`^${label}$`, 'i') })
    .first();
  await btn.scrollIntoViewIfNeeded();
  await btn.click();
  await page.waitForTimeout(2000);
}

async function clickArrowNearLabel(page, label) {
  const labelEl = page.getByText(label, { exact: true }).first();
  await labelEl.waitFor({ state: 'visible', timeout: 15000 });
  const box = await labelEl.boundingBox();
  if (!box) throw new Error(`no bbox for ${label}`);
  const count = await page.locator('.dx-selectbox:visible').count();
  for (let i = 0; i < count; i++) {
    const el = page.locator('.dx-selectbox:visible').nth(i);
    const b = await el.boundingBox();
    if (!b || Math.abs(b.y - box.y) > 20) continue;
    const arrow = el.locator('.dx-dropdowneditor-button, .dx-dropdowneditor-icon').first();
    await arrow.click({ force: true });
    await page.waitForTimeout(700);
    return true;
  }
  throw new Error(`no select near ${label}`);
}

async function listVisible(page) {
  return page.locator('.dx-overlay-wrapper .dx-list, .dx-dropdownlist-popup-wrapper .dx-list').first().isVisible();
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await login(page);
  await openNav(page, 'Sales Order');
  await page.waitForTimeout(2000);

  const results = {};
  for (const label of ['Job', 'Contact', 'Ware House', 'Depart.']) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await clickArrowNearLabel(page, label);
    const open = await listVisible(page);
    results[label] = open;
    await page.screenshot({
      path: path.join(OUT_DIR, `so-arrow-${label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-open.png`),
      fullPage: false,
    });
    // second check after short wait — must stay open
    await page.waitForTimeout(500);
    results[`${label}__stayed`] = await listVisible(page);
  }

  fs.writeFileSync(
    path.join(OUT_DIR, 'select-arrow-stay-verify.json'),
    JSON.stringify({ results, ok: Object.values(results).every(Boolean) }, null, 2)
  );
  console.log(results);
  console.log(Object.values(results).every(Boolean) ? 'PASS' : 'FAIL');
  await browser.close();
  if (!Object.values(results).every(Boolean)) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
