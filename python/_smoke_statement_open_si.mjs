/**
 * Hard-refresh smoke: Items Statement dblclick Sales → opens SI form.
 * Type column shows Minerva label "Sales" (not "Sales Invoice").
 * Vite :5174 · API :3010/api/v1 · admin/admin123 · item F003
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const BASE = 'http://127.0.0.1:5174';
const API = 'http://127.0.0.1:3010/api/v1';
const OUT = path.resolve(
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/statement-open'
);
fs.mkdirSync(OUT, { recursive: true });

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

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(60000);

  await login(page);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);

  const search = page.locator('aside input[placeholder*="Search" i]').first();
  await search.fill('Stock');
  await page.waitForTimeout(500);
  await page.locator('aside').getByText('Stock', { exact: true }).first().click({ force: true });
  await page.waitForTimeout(3000);

  const stockSearch = page.locator('.dx-datagrid-search-panel input:visible').first();
  await stockSearch.fill('F003');
  await page.waitForTimeout(1500);
  await page.locator('.dx-data-row:visible').filter({ hasText: 'F003' }).first().dblclick();
  await page.waitForTimeout(4000);

  const result = {
    statementVisible: (await page.locator('.atlas-items-statement-grid:visible').count()) > 0,
    resolve: null,
    dblclick: null,
    shot: null,
  };

  result.resolve = await page.evaluate(async (api) => {
    const token = localStorage.getItem('ledgerline_token') || '';
    const headers = { Authorization: `Bearer ${token}` };
    const moves = await fetch(`${api}/stock-items/by-code/F003/movements?limit=40`, { headers }).then((r) =>
      r.json()
    );
    const si = (moves.data || []).find((r) => r.docType === 'sales_invoice' && r.docNo);
    if (!si) return { ok: false, error: 'no SI row from API' };
    const q = new URLSearchParams({
      docNo: si.docNo,
      docFamily: 'sales',
      docType: 'sales_invoice',
    });
    const resolved = await fetch(`${api}/stock-items/movements/resolve-document?${q}`, { headers }).then((r) =>
      r.json()
    );
    return {
      ok: !!resolved?.data?.id,
      siDocNo: si.docNo,
      resolved: resolved.data,
      toastGateWouldHaveFired: !si.docId,
    };
  }, API);

  await page.screenshot({ path: path.join(OUT, 'atlas-f003-statement-before-si-open.png'), fullPage: false });

  // Type caption is "Sales" for sales_invoice
  const salesRows = page.locator('.atlas-items-statement-grid .dx-data-row:visible').filter({ hasText: /Sales/ });
  const nSales = await salesRows.count();
  if (!nSales) {
    // Dump visible cell text for debug
    const sample = await page.locator('.atlas-items-statement-grid .dx-data-row:visible').first().innerText().catch(() => '');
    result.dblclick = { ok: false, error: 'no Sales rows', sample };
  } else {
    const row = salesRows.first();
    await row.dblclick();
    await page.waitForTimeout(5000);

    const toastTexts = await page
      .locator('[data-sonner-toast], li[data-sonner-toast], [data-sonner-toaster] [data-sonner-toast]')
      .allTextContents()
      .catch(() => []);
    const blocked = toastTexts.some((t) =>
      /Only Transfer|no linked ATLAS|imported history/i.test(String(t))
    );

    // New shell tab / SI form chrome
    const pageText = await page.locator('body').innerText();
    const hasSiChrome =
      /Sales Invoice/i.test(pageText) ||
      new RegExp(result.resolve?.siDocNo || 'SI\\d+', 'i').test(pageText);

    // Prefer detecting a new tab title containing Sales Invoice / doc no
    const tabHits = await page.evaluate((docNo) => {
      const nodes = [...document.querySelectorAll('*')];
      return nodes
        .map((n) => (n.childNodes.length === 1 && n.textContent ? n.textContent.trim() : ''))
        .filter((t) => t && (/Sales Invoice/i.test(t) || (docNo && t.includes(docNo))))
        .slice(0, 12);
    }, result.resolve?.siDocNo || '');

    result.dblclick = {
      ok: !blocked && (hasSiChrome || tabHits.length > 0),
      blocked,
      toastTexts: toastTexts.slice(0, 8),
      tabHits,
      hasSiChrome,
      salesRows: nSales,
    };
    const shot = path.join(OUT, 'atlas-f003-statement-open-si.png');
    await page.screenshot({ path: shot, fullPage: false });
    result.shot = shot;
  }

  const outJson = path.join(OUT, 'statement-open-si-verify.json');
  fs.writeFileSync(outJson, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  await browser.close();
  process.exit(result.statementVisible && result.resolve?.ok && result.dblclick?.ok ? 0 : 2);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
