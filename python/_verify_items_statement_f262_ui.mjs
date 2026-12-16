/** UI shot: Items Statement F262 after Client/Minerva parity fix. */
import { chromium } from 'playwright';
import fs from 'fs';

const MEDIA =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(MEDIA, { recursive: true });
const API = process.env.ATLAS_API || 'http://127.0.0.1:3010/api/v1';

async function json(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status} ${url} ${JSON.stringify(body)}`);
  return body;
}

const pageErrors = [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
page.on('pageerror', (e) => pageErrors.push(String(e?.message || e)));

const login = await json(`${API}/auth/login`, {
  method: 'POST',
  body: JSON.stringify({ username: 'admin', password: 'admin123' }),
});
const token = login.token || login.data?.token || login.data?.accessToken || login.accessToken;

await page.goto('http://127.0.0.1:5174/login', { waitUntil: 'domcontentloaded' });
await page.evaluate((t) => {
  localStorage.setItem('token', t);
  localStorage.setItem('accessToken', t);
}, token);
await page.fill('#username', 'admin');
await page.fill('#password', 'admin123');
await page.click('button[type=submit]');
await page.waitForTimeout(1200);

await page.getByText('Items', { exact: true }).first().click();
await page.waitForTimeout(2000);

// Use list search panel (not sidebar)
const listSearch = page.locator('.dx-datagrid-search-panel input').first();
await listSearch.click({ clickCount: 3 });
await listSearch.fill('F262');
await page.keyboard.press('Enter');
await page.waitForTimeout(2000);

const f262row = page.locator('.dx-datagrid-rowsview .dx-data-row').filter({ hasText: /^F262\b|F262/ }).first();
await f262row.waitFor({ timeout: 10000 });
await f262row.dblclick();
await page.waitForTimeout(2500);

// Force Statement tab if needed
const stmtTab = page.getByText(/Statement\s*·\s*F262/i).first();
if (await stmtTab.count()) await stmtTab.click();
else await page.getByText(/Statement/i).first().click().catch(() => {});
await page.waitForTimeout(2500);

const tabText = await page.locator('.dx-tab, [role=tab], button, a').allTextContents();
const bodyText = await page.evaluate(() => document.body?.innerText || '');
const headers = await page.evaluate(() =>
  [...document.querySelectorAll('.dx-header-row .dx-datagrid-text-content')]
    .map((el) => (el.textContent || '').trim())
    .filter(Boolean)
);

const hasF262Tab = /Statement\s*·\s*F262/i.test(bodyText) || tabText.some((t) => /F262/i.test(t));
const hasCaisse = /CAISSE/i.test(bodyText);
const hasClientCol = headers.some((h) => /^Client$/i.test(h));
const hasDebit = headers.some((h) => /^Debit$/i.test(h));

await page.screenshot({ path: `${MEDIA}/items-statement-f262-client-fixed.png`, fullPage: false });
const report = {
  ok: pageErrors.length === 0 && hasF262Tab && hasCaisse && hasClientCol && hasDebit,
  pageErrors,
  hasF262Tab,
  hasCaisse,
  hasClientCol,
  hasDebit,
  headers: [...new Set(headers)].slice(0, 40),
};
fs.writeFileSync(`${MEDIA}/items-statement-f262-ui-verify.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await browser.close();
process.exit(report.ok ? 0 : 1);
