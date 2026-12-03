import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR =
  process.argv[2] ||
  path.resolve(
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/stock-ops'
  );
fs.mkdirSync(OUT_DIR, { recursive: true });
const BASE = 'http://127.0.0.1:5174';

async function login(page) {
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.waitForSelector('#username', { timeout: 20000 });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 20000 });
  await page.waitForTimeout(1500);
}

async function openStockOp(page, label) {
  const search = page.locator('aside input[placeholder*="Search" i]').first();
  await search.fill('');
  await search.fill(label);
  await page.waitForTimeout(600);
  const hit = page.locator('aside a, aside button, aside [role="button"], aside .cursor-pointer, aside *')
    .filter({ hasText: new RegExp(`^${label}$`, 'i') })
    .first();
  // Prefer exact sidebar link text
  const link = page.locator('aside').getByText(label, { exact: true }).first();
  await link.click({ force: true });
  await page.waitForTimeout(2000);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1480, height: 920 } });
  page.setDefaultTimeout(45000);
  const verify = { ok: false, steps: [], outDir: OUT_DIR };
  try {
    await login(page);
    verify.steps.push('login');

    await openStockOp(page, 'Transfer');
    const modal = page.locator('.atlas-stock-op-modal');
    await modal.waitFor({ state: 'visible', timeout: 25000 });
    verify.steps.push('transfer-modal');

    await page.screenshot({
      path: path.join(OUT_DIR, 'atlas-stock-transfer-selects.png'),
      fullPage: false,
    });

    // From Site dropdown
    const fromLabel = modal.locator('label').filter({ hasText: 'From Site' });
    await fromLabel.locator('.dx-dropdowneditor-input-wrapper, .dx-texteditor-input').first().click({ force: true });
    await page.waitForTimeout(400);
    await page.keyboard.type('GEM', { delay: 60 });
    await page.waitForTimeout(1200);
    await page.screenshot({
      path: path.join(OUT_DIR, 'atlas-stock-transfer-site-lookup.png'),
      fullPage: false,
    });
    const gem = page.locator('.dx-overlay-wrapper:visible .dx-list-item').filter({ hasText: /GEMENA/i }).first();
    if (await gem.count()) await gem.click();
    else await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // Depart
    const departLabel = modal.locator('label').filter({ hasText: 'Depart' });
    await departLabel.locator('.dx-dropdowneditor-input-wrapper, .dx-texteditor-input').first().click({ force: true });
    await page.waitForTimeout(400);
    await page.keyboard.type('AST', { delay: 60 });
    await page.waitForTimeout(1000);
    await page.screenshot({
      path: path.join(OUT_DIR, 'atlas-stock-transfer-depart-lookup.png'),
      fullPage: false,
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    // Contact
    const contactLabel = modal.locator('label').filter({ hasText: 'Contact' });
    await contactLabel.locator('.dx-dropdowneditor-input-wrapper, .dx-texteditor-input').first().click({ force: true });
    await page.waitForTimeout(400);
    await page.keyboard.type('ALI', { delay: 60 });
    await page.waitForTimeout(1000);
    await page.screenshot({
      path: path.join(OUT_DIR, 'atlas-stock-transfer-contact-lookup.png'),
      fullPage: false,
    });
    await page.keyboard.press('Escape');

    // Adjust In
    await openStockOp(page, 'Adjust In');
    await page.waitForTimeout(1200);
    const discard = page.getByRole('button', { name: /Discard/i });
    if (await discard.count()) await discard.first().click();
    await page.waitForTimeout(800);
    await page.locator('.atlas-stock-op-modal').waitFor({ state: 'visible', timeout: 15000 });
    await page.screenshot({
      path: path.join(OUT_DIR, 'atlas-stock-adjust-in-selects.png'),
      fullPage: false,
    });
    verify.steps.push('adjust-in-modal');

    verify.ok = true;
    fs.writeFileSync(path.join(OUT_DIR, '_shot_verify.json'), JSON.stringify(verify, null, 2));
    console.log(JSON.stringify(verify, null, 2));
  } catch (e) {
    verify.error = String(e?.stack || e);
    fs.writeFileSync(path.join(OUT_DIR, '_shot_verify.json'), JSON.stringify(verify, null, 2));
    await page.screenshot({ path: path.join(OUT_DIR, 'atlas-stock-ops-error.png'), fullPage: true }).catch(() => {});
    console.error(verify.error);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main();
