/**
 * Proof: Columns icon centered inside button; Account Statement Edit restored.
 * Usage: node python/_shot_cols_icon_stmt_edit.mjs [outRoot]
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_ROOT =
  process.argv[2] ||
  path.resolve(
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp'
  );
const JE_DIR = path.join(OUT_ROOT, 'journal');
const STMT_DIR = path.join(OUT_ROOT, 'account-statement');
fs.mkdirSync(JE_DIR, { recursive: true });
fs.mkdirSync(STMT_DIR, { recursive: true });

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
  let jeBtn = side.locator('button, a').filter({ hasText: /^Journal Entry$/i }).first();
  if (!(await jeBtn.isVisible().catch(() => false))) {
    const accounts = side.locator('button, a').filter({ hasText: /^Accounts$/i }).first();
    if (await accounts.isVisible().catch(() => false)) await accounts.click();
    await page.waitForTimeout(500);
    jeBtn = side.locator('button, a').filter({ hasText: /^Journal Entry$/i }).first();
  }
  await jeBtn.click();
  await page.waitForTimeout(2500);
  // New JE if list
  const newBtn = page.locator('.dx-button').filter({ hasText: /^New$/i }).first();
  if (await newBtn.isVisible().catch(() => false)) {
    await newBtn.click();
    await page.waitForTimeout(2000);
  }
  await page.locator('.atlas-so-cols-btn').first().waitFor({ state: 'visible', timeout: 30000 });
}

async function measureColsIcon(page) {
  return page.evaluate(() => {
    const btn = document.querySelector('.atlas-so-cols-btn');
    if (!btn) return { ok: false, reason: 'no-btn' };
    const icon = btn.querySelector('.atlas-so-cols-icon, .dx-icon, svg');
    if (!icon) return { ok: false, reason: 'no-icon' };
    const br = btn.getBoundingClientRect();
    const ir = icon.getBoundingClientRect();
    const dx = Math.abs(ir.left + ir.width / 2 - (br.left + br.width / 2));
    const dy = Math.abs(ir.top + ir.height / 2 - (br.top + br.height / 2));
    // Button should sit next to + (not mid Acc # cell)
    const head = btn.closest('.atlas-so-col-head');
    const add = head?.querySelector('.atlas-so-add-btn');
    let gapToPlus = null;
    if (add) {
      const ar = add.getBoundingClientRect();
      gapToPlus = Math.round(br.left - ar.right);
    }
    return {
      ok: dx <= 1.5 && dy <= 1.5,
      dx: Number(dx.toFixed(2)),
      dy: Number(dy.toFixed(2)),
      gapToPlus,
      btnW: Math.round(br.width),
      btnH: Math.round(br.height),
      absoluteCenteredOnRow: Boolean(
        head && getComputedStyle(btn).position === 'absolute'
      ),
      iconTag: icon.tagName,
    };
  });
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1480, height: 920 } });
  page.setDefaultTimeout(45000);
  const verify = { ok: false, steps: [] };

  try {
    await login(page);
    verify.steps.push('login');

    // --- Columns icon ---
    await openJournalEntry(page);
    verify.steps.push('je-form');
    const cols = await measureColsIcon(page);
    verify.colsIcon = cols;

    const colsBtn = page.locator('.atlas-so-cols-btn').first();
    const box = await colsBtn.boundingBox();
    if (box) {
      await page.screenshot({
        path: path.join(JE_DIR, 'atlas-je-cols-icon-centered.png'),
        clip: {
          x: Math.max(0, box.x - 80),
          y: Math.max(0, box.y - 12),
          width: Math.min(220, box.x + box.width + 40),
          height: 44,
        },
      });
    }
    await page.screenshot({
      path: path.join(JE_DIR, 'atlas-je-cols-icon-header.png'),
      fullPage: false,
    });
    verify.steps.push('cols-shots');

    // --- Account Statement Edit ---
    await page.goto(BASE + '/', { waitUntil: 'networkidle' });
    await page.waitForTimeout(1000);
    const search = page.locator('aside input[placeholder*="Search" i]').first();
    await search.fill('Accounts');
    await page.waitForTimeout(400);
    await page.locator('aside').getByText('Accounts', { exact: true }).first().click({ force: true });
    await page.waitForTimeout(3000);
    const accSearch = page.locator('.dx-datagrid-search-panel input:visible').first();
    await accSearch.fill('1010001');
    await page.waitForTimeout(1500);
    await page.locator('.dx-data-row:visible').filter({ hasText: '1010001' }).first().dblclick();
    await page.waitForTimeout(4000);
    verify.steps.push('account-statement');

    const editCount = await page
      .locator('div[aria-hidden="false"] .dx-link-edit, div[aria-hidden="false"] .dx-icon-edit')
      .count();
    const lastHeader = await page
      .locator('div[aria-hidden="false"] .dx-datagrid-headers .dx-header-row > td')
      .evaluateAll((tds) => {
        const visible = tds.filter((t) => {
          const r = t.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
        const last = visible[visible.length - 1];
        return {
          count: visible.length,
          lastClass: last?.className || '',
          lastText: (last?.innerText || '').trim().slice(0, 40),
          hasEditCol: visible.some(
            (t) =>
              t.className.includes('dx-command-edit') ||
              t.querySelector?.('.dx-link-edit, .dx-icon-edit')
          ),
        };
      });
    verify.statementEdit = { editCount, lastHeader, editOnRight: editCount > 0 };

    await page.screenshot({
      path: path.join(STMT_DIR, 'atlas-account-statement-edit-column.png'),
      fullPage: false,
    });

    // Click first Edit to open a document tab
    const editLink = page
      .locator('div[aria-hidden="false"] .dx-link-edit, div[aria-hidden="false"] .dx-command-edit .dx-link')
      .first();
    if (await editLink.isVisible().catch(() => false)) {
      await editLink.click();
      await page.waitForTimeout(3500);
      await page.screenshot({
        path: path.join(STMT_DIR, 'atlas-account-statement-edit-open.png'),
        fullPage: false,
      });
      verify.steps.push('edit-open');
    }

    verify.ok = Boolean(cols.ok) && !cols.absoluteCenteredOnRow && editCount > 0;
    fs.writeFileSync(
      path.join(STMT_DIR, 'atlas-cols-icon-stmt-edit-verify.json'),
      JSON.stringify(verify, null, 2)
    );
    fs.writeFileSync(
      path.join(JE_DIR, 'atlas-cols-icon-verify.json'),
      JSON.stringify({ colsIcon: cols }, null, 2)
    );
    console.log(JSON.stringify(verify, null, 2));
  } finally {
    await browser.close();
  }
  if (!verify.ok) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
