/**
 * Proof: JE Columns lives in Acc # header chrome (no solo toolbar row).
 * Usage: node python/_shot_je_cols_in_header.mjs [outDir]
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR =
  process.argv[2] ||
  path.resolve(
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/journal'
  );
fs.mkdirSync(OUT_DIR, { recursive: true });

const BASE = 'http://127.0.0.1:5174';

async function login(page) {
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.waitForSelector('#username', { timeout: 20000 });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2500);
}

async function openJournalEntry(page) {
  const side = page.locator('aside, nav').first();
  const jeBtn = side.locator('button, a').filter({ hasText: /^Journal Entry$/i }).first();
  if (!(await jeBtn.isVisible().catch(() => false))) {
    const accounts = side.locator('button, a').filter({ hasText: /^Accounts$/i }).first();
    if (await accounts.isVisible().catch(() => false)) await accounts.click();
    await page.waitForTimeout(500);
  }
  await jeBtn.click();
  await page.waitForTimeout(2500);
  await page.locator('.atlas-so-form, .atlas-so-host').first().waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('.atlas-so-body .dx-datagrid-headers').first().waitFor({ state: 'visible', timeout: 30000 });
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1680, height: 980 } });
  page.setDefaultTimeout(60000);
  const result = { ok: false, shots: {}, metrics: {}, errors: [] };

  try {
    await login(page);
    await openJournalEntry(page);
    await page.waitForTimeout(800);

    const metrics = await page.evaluate(() => {
      const body = document.querySelector('.atlas-so-body.atlas-je-lines');
      const panel = body?.querySelector('.dx-datagrid-header-panel');
      const colsBtn = body?.querySelector('.atlas-so-cols-btn');
      const addBtn = body?.querySelector('.atlas-so-add-btn');
      const headerRow = body?.querySelector('.dx-datagrid-headers .dx-header-row');
      const panelStyle = panel ? getComputedStyle(panel) : null;
      const panelH = panel ? panel.getBoundingClientRect().height : null;
      const colsInHeader =
        !!colsBtn &&
        !!headerRow &&
        headerRow.contains(colsBtn);
      const addInHeader =
        !!addBtn &&
        !!headerRow &&
        headerRow.contains(addBtn);
      return {
        panelDisplay: panelStyle?.display || null,
        panelHeight: panelH,
        colsInHeader,
        addInHeader,
        colsTitle: colsBtn?.getAttribute('title') || null,
      };
    });
    result.metrics = metrics;

    const closedShot = path.join(OUT_DIR, 'atlas-je-columns-in-header.png');
    await page.screenshot({ path: closedShot, fullPage: false });
    result.shots.closed = closedShot;

    await page.locator('.atlas-so-body .atlas-so-cols-btn').first().click();
    await page.waitForTimeout(700);
    const openShot = path.join(OUT_DIR, 'atlas-je-column-chooser.png');
    await page.screenshot({ path: openShot, fullPage: false });
    result.shots.chooserOpen = openShot;

    result.ok =
      metrics.colsInHeader === true &&
      metrics.addInHeader === true &&
      (metrics.panelDisplay === 'none' || !metrics.panelHeight || metrics.panelHeight < 2);

    fs.writeFileSync(path.join(OUT_DIR, 'je-cols-in-header-verify.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } catch (e) {
    result.errors.push(String(e?.stack || e));
    const errShot = path.join(OUT_DIR, 'atlas-je-cols-header-error.png');
    await page.screenshot({ path: errShot, fullPage: false }).catch(() => {});
    result.shots.error = errShot;
    fs.writeFileSync(path.join(OUT_DIR, 'je-cols-in-header-verify.json'), JSON.stringify(result, null, 2));
    console.error(e);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main();
