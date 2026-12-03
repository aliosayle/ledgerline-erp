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

async function openStock(page) {
  const search = page.locator('aside input[placeholder*="Search" i]').first();
  await search.fill('Stock');
  await page.waitForTimeout(500);
  const link = page.locator('aside').getByText('Stock', { exact: true }).first();
  await link.click({ force: true });
  await page.waitForTimeout(2500);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1480, height: 920 } });
  page.setDefaultTimeout(45000);
  const verify = { ok: false, steps: [], outDir: OUT_DIR };
  try {
    await login(page);
    verify.steps.push('login');

    await openStock(page);
    verify.steps.push('stock-page');

    // Filter list to F005 and select the row
    const searchPanel = page.locator('.dx-datagrid-search-panel input').first();
    await searchPanel.waitFor({ state: 'visible', timeout: 20000 });
    await searchPanel.fill('F005');
    await page.waitForTimeout(1500);

    const row = page.locator('.dx-data-row').filter({ hasText: 'F005' }).first();
    await row.waitFor({ state: 'visible', timeout: 15000 });
    await row.click();
    await page.waitForTimeout(800);
    verify.steps.push('select-F005');

    const statementTab = page.locator('button').filter({ hasText: /Statement/i }).first();
    await statementTab.click();
    await page.waitForTimeout(2000);
    verify.steps.push('statement-tab');

    await page.screenshot({
      path: path.join(OUT_DIR, 'atlas-stock-statement-grid.png'),
      fullPage: false,
    });

    // Statement pane is the visible (non-hidden) grid — dblclick a transfer row
    const stmtPane = page.locator('div[aria-hidden="false"]').filter({
      has: page.locator('.dx-datagrid'),
    }).last();
    const transferRow = stmtPane
      .locator('.dx-datagrid-rowsview .dx-data-row')
      .filter({ hasText: /stock_transfer/i })
      .first();
    if (await transferRow.count()) {
      await transferRow.scrollIntoViewIfNeeded();
      await transferRow.dblclick();
    } else {
      const anyRow = stmtPane.locator('.dx-datagrid-rowsview .dx-data-row').first();
      await anyRow.dblclick();
    }
    await page.waitForTimeout(2500);

    const modal = page.locator('.atlas-stock-op-modal');
    await modal.waitFor({ state: 'visible', timeout: 20000 });
    verify.steps.push('edit-modal');

    await page.screenshot({
      path: path.join(OUT_DIR, 'atlas-stock-statement-edit-modal.png'),
      fullPage: false,
    });

    const title = await modal.locator('.text-sm.font-semibold').first().innerText();
    verify.title = title;

    // Confirm Auto No is populated (not "(on save)")
    const autoNo = await modal.locator('label').filter({ hasText: 'Auto No' })
      .locator('input').inputValue();
    verify.autoNo = autoNo;

    await page.screenshot({
      path: path.join(OUT_DIR, 'atlas-stock-statement-edit-header.png'),
      fullPage: false,
      clip: { x: 0, y: 40, width: 1480, height: 420 },
    });

    verify.ok = Boolean(autoNo && autoNo !== '(on save)');
  } catch (e) {
    verify.error = String(e?.stack || e);
    await page.screenshot({
      path: path.join(OUT_DIR, 'atlas-stock-statement-edit-error.png'),
      fullPage: false,
    }).catch(() => {});
  } finally {
    fs.writeFileSync(
      path.join(OUT_DIR, 'atlas-stock-statement-edit-verify.json'),
      JSON.stringify(verify, null, 2)
    );
    await browser.close();
    console.log(JSON.stringify(verify, null, 2));
    if (!verify.ok) process.exit(1);
  }
}

await main();
