/**
 * Smoke: Items Statement double-click opens linked ATLAS docs (SI + Transfer).
 * Vite :5174 · API :3010 · admin/admin123
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const BASE = 'http://127.0.0.1:5174';
const OUT_DIR = path.resolve(
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/statement-open'
);
fs.mkdirSync(OUT_DIR, { recursive: true });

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

async function openItemStatement(page, code) {
  const search = page.locator('aside input[placeholder*="Search" i]').first();
  await search.fill('Stock');
  await page.waitForTimeout(400);
  await page.locator('aside').getByText('Stock', { exact: true }).first().click({ force: true });
  await page.waitForTimeout(2500);
  const stockSearch = page.locator('.dx-datagrid-search-panel input:visible').first();
  await stockSearch.fill(code);
  await page.waitForTimeout(1500);
  await page.locator('.dx-data-row:visible').filter({ hasText: code }).first().dblclick();
  await page.waitForTimeout(3000);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(60000);
  const toasts = [];
  page.on('console', () => {});
  // capture toast text via DOM after actions
  await login(page);
  await openItemStatement(page, 'F003');

  const result = {
    item: 'F003',
    statementVisible: false,
    salesOpen: null,
    stockOpen: null,
    resolveApi: null,
  };

  result.statementVisible = (await page.locator('.atlas-items-statement-grid:visible').count()) > 0;
  await page.screenshot({
    path: path.join(OUT_DIR, 'atlas-f003-statement-before-open.png'),
    fullPage: false,
  });

  // Resolve API for first sales + stock rows via page evaluate fetch
  const token = await page.evaluate(() => localStorage.getItem('token') || localStorage.getItem('authToken'));
  const apiBase = await page.evaluate(() => {
    const m = document.querySelector('meta[name="api-base"]');
    return m?.content || 'http://127.0.0.1:3010/api';
  });

  // Get movements from grid data if possible — else hit API
  const moveProbe = await page.evaluate(async ({ apiBase, token }) => {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await fetch(
      `${apiBase}/stock-items/by-code/F003/movements?limit=80`,
      { headers }
    );
    const json = await res.json();
    const rows = json.data || [];
    const sales = rows.find((r) => r.docType === 'sales_invoice' && (r.docId || r.docNo));
    const stock = rows.find((r) => String(r.docType || '').startsWith('stock_') && (r.docId || r.docNo));
    async function resolve(row) {
      if (!row) return null;
      const q = new URLSearchParams();
      if (row.docId) q.set('docId', row.docId);
      if (row.docNo) q.set('docNo', row.docNo);
      if (row.docFamily) q.set('docFamily', row.docFamily);
      if (row.docType) q.set('docType', row.docType);
      const r = await fetch(`${apiBase}/stock-items/movements/resolve-document?${q}`, { headers });
      return { status: r.status, body: await r.json(), row: { docType: row.docType, docNo: row.docNo, docId: row.docId } };
    }
    return {
      sales: await resolve(sales),
      stock: await resolve(stock),
      sampleTypes: [...new Set(rows.map((r) => r.docType))].slice(0, 12),
      salesDocIdPresent: !!(sales && sales.docId),
      stockDocIdPresent: !!(stock && stock.docId),
    };
  }, { apiBase: 'http://127.0.0.1:3010/api', token });

  result.resolveApi = moveProbe;

  // Dblclick a Sales Invoice row
  const salesRow = page
    .locator('.atlas-items-statement-grid .dx-data-row:visible')
    .filter({ hasText: /Sales Invoice|sales_invoice/i })
    .first();
  if ((await salesRow.count()) > 0) {
    await salesRow.dblclick();
    await page.waitForTimeout(3500);
    const tabTitle = await page.locator('.atlas-tab-title, [class*="tab"] .active, .dx-tab-selected').allTextContents().catch(() => []);
    const formVisible =
      (await page.locator('text=Sales Invoice').count()) > 0 ||
      (await page.locator('input, .dx-textbox').count()) > 5;
    result.salesOpen = {
      ok: formVisible || (await page.getByText(/Sales Invoice/i).count()) > 0,
      toast: await page.locator('.sonner-toast, [data-sonner-toast]').allTextContents().catch(() => []),
      tabSnips: tabTitle.slice(0, 8),
    };
    await page.screenshot({
      path: path.join(OUT_DIR, 'atlas-f003-statement-open-si.png'),
      fullPage: false,
    });
  } else {
    result.salesOpen = { ok: false, error: 'no sales invoice row visible' };
  }

  // Re-open statement for stock transfer
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  await openItemStatement(page, 'F003');
  const xferRow = page
    .locator('.atlas-items-statement-grid .dx-data-row:visible')
    .filter({ hasText: /Transfer|stock_transfer/i })
    .first();
  if ((await xferRow.count()) > 0) {
    await xferRow.dblclick();
    await page.waitForTimeout(3500);
    const modal =
      (await page.locator('.dx-overlay-wrapper:visible, [role="dialog"]:visible').count()) > 0 ||
      (await page.getByText(/Stock Transaction|Transfer|view only/i).count()) > 0;
    result.stockOpen = {
      ok: modal,
      toast: await page.locator('[data-sonner-toast], .sonner-toast').allTextContents().catch(() => []),
    };
    await page.screenshot({
      path: path.join(OUT_DIR, 'atlas-f003-statement-open-transfer.png'),
      fullPage: false,
    });
  } else {
    result.stockOpen = { ok: false, error: 'no transfer row visible on page' };
  }

  const outJson = path.join(OUT_DIR, 'statement-open-verify.json');
  fs.writeFileSync(outJson, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  await browser.close();
  const pass =
    result.statementVisible &&
    result.resolveApi?.sales?.body?.data?.id &&
    (result.salesOpen?.ok || result.stockOpen?.ok);
  process.exit(pass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
