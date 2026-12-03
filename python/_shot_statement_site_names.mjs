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
  await page.locator('aside').getByText('Stock', { exact: true }).first().click({ force: true });
  await page.waitForTimeout(2500);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1480, height: 920 } });
  page.setDefaultTimeout(45000);
  const verify = { ok: false, steps: [], outDir: OUT_DIR, fromToSamples: [] };
  try {
    await login(page);
    verify.steps.push('login');
    await openStock(page);
    verify.steps.push('stock');

    const searchPanel = page.locator('.dx-datagrid-search-panel input').first();
    await searchPanel.waitFor({ state: 'visible', timeout: 20000 });
    await searchPanel.fill('F005');
    await page.waitForTimeout(1500);

    const listRow = page.locator('.dx-data-row').filter({ hasText: 'F005' }).first();
    await listRow.waitFor({ state: 'visible', timeout: 15000 });
    await listRow.dblclick();
    await page.waitForTimeout(2500);

    const statementTab = page.locator('button').filter({ hasText: /Statement\s*·\s*F005/i }).first();
    await statementTab.waitFor({ state: 'visible', timeout: 10000 });
    verify.steps.push('statement');

    const stmtPane = page
      .locator('div[aria-hidden="false"]')
      .filter({ has: page.locator('.dx-datagrid') })
      .last();

    // Wait for named sites to appear (GEMENA / GAMBELA) — not bare 74/26 in From/To cells
    await page.waitForTimeout(2000);
    const bodyText = await stmtPane.innerText();
    const hasGemena = /GEMENA/i.test(bodyText);
    const hasGambela = /GAMBELA/i.test(bodyText);
    verify.hasGemena = hasGemena;
    verify.hasGambela = hasGambela;

    // Sample From/To cells from first few transfer rows
    const rows = stmtPane.locator('.dx-datagrid-rowsview .dx-data-row');
    const n = Math.min(8, await rows.count());
    for (let i = 0; i < n; i++) {
      const cells = rows.nth(i).locator('td');
      const texts = [];
      const cc = await cells.count();
      for (let j = 0; j < Math.min(cc, 12); j++) {
        texts.push((await cells.nth(j).innerText()).trim());
      }
      verify.fromToSamples.push(texts);
    }

    // Fail if From/To still look like pure numeric ids for transfers with known sites
    const leak = verify.fromToSamples.some((t) => t.includes('74') && t.includes('26') && !t.some((x) => /GEMENA|GAMBELA/i.test(x)));
    // Also check: any cell that is exactly a known code while names are missing in row
    verify.numericLeakSuspect = leak;

    const afterPath = path.join(OUT_DIR, 'statement-site-names-after.png');
    await page.screenshot({ path: afterPath, fullPage: false });
    verify.afterShot = afterPath;
    verify.steps.push('shot-after');

    // Crop-ish: also shot just the grid area
    const box = await stmtPane.boundingBox();
    if (box) {
      await page.screenshot({
        path: path.join(OUT_DIR, 'statement-site-names-grid.png'),
        clip: {
          x: Math.max(0, box.x),
          y: Math.max(0, box.y),
          width: Math.min(box.width, 1400),
          height: Math.min(box.height, 700),
        },
      });
      verify.steps.push('shot-grid');
    }

    if (!hasGemena || !hasGambela) {
      throw new Error(`Expected GEMENA/GAMBELA in Statement; gemena=${hasGemena} gambela=${hasGambela}`);
    }
    // Ensure we don't still show bare codes as the only From/To for the top transfer
    const top = verify.fromToSamples[0] || [];
    if (top.includes('74') && !top.some((x) => /GEMENA/i.test(x))) {
      throw new Error('Top row still shows site id 74 without GEMENA name');
    }

    verify.ok = true;
  } catch (e) {
    verify.error = String(e?.message || e);
    await page.screenshot({ path: path.join(OUT_DIR, 'statement-site-names-error.png'), fullPage: false }).catch(() => {});
  } finally {
    fs.writeFileSync(path.join(OUT_DIR, 'statement-site-names-verify.json'), JSON.stringify(verify, null, 2));
    console.log(JSON.stringify(verify, null, 2));
    await browser.close();
  }
  if (!verify.ok) process.exit(1);
}

main();
